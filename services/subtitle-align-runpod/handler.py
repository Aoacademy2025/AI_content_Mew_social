"""Stateless RunPod Serverless GPU worker for Thai CTC forced subtitle alignment.

Model attribution: VISTEC/AIResearch, airesearch/wav2vec2-large-xlsr-53-th,
revision 3155938c549b23eee16b1d4b55dcb161b7fe4bcf, CC-BY-SA-4.0,
https://huggingface.co/airesearch/wav2vec2-large-xlsr-53-th.
See THIRD_PARTY_NOTICES.md and MODEL_MANIFEST.json.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import io
import json
import logging
import os
import threading
import time
import unicodedata
from math import gcd
from pathlib import Path
from typing import Any, Sequence

import numpy as np

MODEL = "airesearch/wav2vec2-large-xlsr-53-th"
REVISION = "3155938c549b23eee16b1d4b55dcb161b7fe4bcf"
VERSION = "thai-ctc-v1"
EXPECTED_MODEL_MANIFEST_SHA256 = (
    "5fd4ecd7b56734832e19d5e44c0ab200935b10dfcc9952f57c5b2418ef01fe0e"
)

MAX_DURATION_SEC = 480
MAX_AUDIO_BYTES = 40_000_000
MAX_AUDIO_BASE64_CHARS = 54_000_000
MAX_CHARACTERS = 12_000
MAX_CELLS = 400_000_000
DEFAULT_BATCH_WINDOWS = 8

LOGGER = logging.getLogger("subtitle_align_runpod")
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
logging.getLogger().setLevel(logging.INFO)

ALIGNMENT_LOCK = threading.Lock()
_RUNTIME_LOCK = threading.Lock()
_ALIGNER: Any = None


class AlignError(Exception):
    """Privacy-safe error carrying only a fixed diagnostic code."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def elapsed_ms(started: float) -> int:
    return max(0, round((time.monotonic() - started) * 1000))


def audio_length_bucket(duration_ms: int) -> str:
    if duration_ms < 30_000:
        return "lt_30s"
    if duration_ms < 120_000:
        return "30_119s"
    if duration_ms < 240_000:
        return "120_239s"
    if duration_ms <= 360_000:
        return "240_360s"
    return "gt_360s"


def utf16_len(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def _job_fingerprint(job: Any) -> str:
    raw = "unknown"
    if isinstance(job, dict) and isinstance(job.get("id"), (str, int)):
        raw = str(job["id"])
    return hashlib.sha256(raw.encode("utf-8", errors="replace")).hexdigest()[:12]


def source_tokens(
    text: str,
    vocab: dict[str, int],
    spoken_spans: list[dict[str, Any]] | None = None,
) -> tuple[list[int], list[tuple[int, int]]]:
    """Map spoken-Thai CTC labels onto exact JS UTF-16 display offsets."""
    if spoken_spans is not None:
        if not isinstance(spoken_spans, list):
            raise AlignError("invalid_spoken_spans")
        if spoken_spans:
            tokens: list[int] = []
            spans: list[tuple[int, int]] = []
            limit = utf16_len(text)
            previous_end = 0
            for item in spoken_spans:
                if not isinstance(item, dict):
                    raise AlignError("invalid_spoken_spans")
                start_char = item.get("startChar")
                end_char = item.get("endChar")
                spoken_thai = item.get("spokenThai")
                if (
                    not isinstance(start_char, int)
                    or isinstance(start_char, bool)
                    or not isinstance(end_char, int)
                    or isinstance(end_char, bool)
                    or not isinstance(spoken_thai, str)
                    or not (0 <= start_char < end_char <= limit)
                    or start_char < previous_end
                ):
                    raise AlignError("invalid_spoken_spans")
                previous_end = end_char
                for char in spoken_thai:
                    if (
                        unicodedata.category(char)[0] in "LMN"
                        and char in vocab
                        and char not in "ฯๆ"
                    ):
                        tokens.append(vocab[char])
                        spans.append((start_char, end_char))
            if len(tokens) > MAX_CHARACTERS:
                raise AlignError("text_size_invalid")
            return tokens, spans

    tokens, spans = [], []
    offset = 0
    for char in text:
        size = len(char.encode("utf-16-le")) // 2
        if unicodedata.category(char)[0] in "LMN" and char in vocab and char not in "ฯๆ":
            tokens.append(vocab[char])
            spans.append((offset, offset + size))
        offset += size
    return tokens, spans


def viterbi(
    log_probs: np.ndarray,
    tokens: list[int],
    blank: int,
    delimiter: int,
) -> list[list[int]]:
    """Exact CTC Viterbi path with blank-separated repeats."""
    if not tokens or log_probs.ndim != 2:
        raise AlignError("empty_alignment")
    labels = np.full(2 * len(tokens) + 1, blank, dtype=np.int32)
    labels[1::2] = tokens
    states = len(labels)
    if len(log_probs) * states > MAX_CELLS:
        raise AlignError("alignment_size_limit")
    prior = np.full(states, -np.inf, dtype=np.float32)
    prior[0] = 0
    decisions = np.zeros((len(log_probs), states), dtype=np.uint8)
    jumps = np.zeros(states, dtype=bool)
    jumps[2:] = (labels[2:] != blank) & (labels[2:] != labels[:-2])
    acoustic = log_probs.copy()
    acoustic[:, blank] = np.logaddexp(acoustic[:, blank], acoustic[:, delimiter])
    for index, frame in enumerate(acoustic):
        one = np.concatenate(([-np.inf], prior[:-1]))
        two = np.concatenate(([-np.inf, -np.inf], prior[:-2]))
        two[~jumps] = -np.inf
        scores = np.stack((prior, one, two))
        decisions[index] = np.argmax(scores, axis=0)
        prior = np.max(scores, axis=0) + frame[labels]
    state = states - 1 if prior[-1] > prior[-2] else states - 2
    if not np.isfinite(prior[state]):
        raise AlignError("unreachable_alignment")
    frames: list[list[int]] = [[] for _ in tokens]
    for index in range(len(acoustic) - 1, -1, -1):
        if state % 2:
            frames[(state - 1) // 2].append(index)
        state -= int(decisions[index, state])
    if any(not item for item in frames):
        raise AlignError("incomplete_alignment")
    return [list(reversed(item)) for item in frames]


def conv_output_frames(
    sample_count: int,
    conv_kernel: Sequence[int],
    conv_stride: Sequence[int],
) -> int:
    frames = int(sample_count)
    for kernel, step in zip(conv_kernel, conv_stride):
        frames = (frames - int(kernel)) // int(step) + 1
    return max(0, frames)


def batched_window_bounds(
    audio_samples: int,
    interior_samples: int = 20 * 16_000,
    context_samples: int = 32_000,
) -> list[tuple[int, int, int, int]]:
    """Return `(start, interior_end, low, high)` 20s windows with 2s bilateral context."""
    windows: list[tuple[int, int, int, int]] = []
    for start in range(0, audio_samples, interior_samples):
        interior_end = min(audio_samples, start + interior_samples)
        low = max(0, start - context_samples)
        high = min(audio_samples, interior_end + context_samples)
        windows.append((start, interior_end, low, high))
    return windows


def verify_model_manifest(
    manifest_path: Path,
    models_root: Path,
    *,
    verify_weights_sha256: bool = False,
) -> Path:
    if not manifest_path.is_file():
        raise RuntimeError("MODEL_MANIFEST.json is missing")
    raw_manifest = manifest_path.read_bytes()
    if hashlib.sha256(raw_manifest).hexdigest() != EXPECTED_MODEL_MANIFEST_SHA256:
        raise RuntimeError("MODEL_MANIFEST.json SHA-256 mismatch")
    manifest = json.loads(raw_manifest.decode("utf-8"))
    if (
        manifest.get("model_id") != MODEL
        or manifest.get("source_revision") != REVISION
        or manifest.get("runtime_network") != "forbidden"
    ):
        raise RuntimeError("MODEL_MANIFEST.json identity mismatch")
    artifacts = manifest.get("artifacts")
    if not isinstance(artifacts, list) or not artifacts:
        raise RuntimeError("MODEL_MANIFEST.json has no artifacts")
    for artifact in artifacts:
        rel_path = artifact["path"]
        file_path = models_root / rel_path
        if not file_path.is_file():
            raise RuntimeError(f"missing model artifact: {rel_path}")
        size = file_path.stat().st_size
        if size != artifact["size"]:
            raise RuntimeError(f"size mismatch for {rel_path}")
        if verify_weights_sha256 or size <= 1_000_000:
            digest = hashlib.sha256()
            with file_path.open("rb") as handle:
                while chunk := handle.read(1024 * 1024):
                    digest.update(chunk)
            if digest.hexdigest() != artifact["sha256"]:
                raise RuntimeError(f"sha256 mismatch for {rel_path}")
    return models_root / "wav2vec2-large-xlsr-53-th"


def _read_pcm16_wav_fallback(data: bytes) -> tuple[np.ndarray, int]:
    import wave

    try:
        with wave.open(io.BytesIO(data), "rb") as wav:
            channels = wav.getnchannels()
            sampwidth = wav.getsampwidth()
            rate = wav.getframerate()
            frames = wav.getnframes()
            if sampwidth != 2 or channels < 1 or channels > 2 or frames <= 0:
                raise AlignError("audio_format_invalid")
            raw = wav.readframes(frames)
    except AlignError:
        raise
    except Exception as exc:
        raise AlignError("audio_format_invalid") from exc
    pcm = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if len(pcm) % channels != 0:
        raise AlignError("audio_format_invalid")
    return pcm.reshape(-1, channels), rate


def _read_soundfile_bounded(sf: Any, data: bytes) -> tuple[np.ndarray, int]:
    """Decode audio with soundfile, falling back to bounded chunked reads for
    unseekable FLAC streams whose STREAMINFO `total_samples` is 0 (`SF_COUNT_MAX`)."""
    try:
        return sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    except ValueError:
        with sf.SoundFile(io.BytesIO(data)) as handle:
            rate = int(handle.samplerate)
            channels = int(handle.channels)
            if not 8_000 <= rate <= 96_000 or channels < 1 or channels > 2:
                raise AlignError("audio_format_invalid")
            max_frames = int(MAX_DURATION_SEC * rate)
            chunks: list[np.ndarray] = []
            read_frames = 0
            while True:
                block = handle.read(65_536, dtype="float32", always_2d=True)
                if block.shape[0] == 0:
                    break
                read_frames += block.shape[0]
                if read_frames > max_frames:
                    raise AlignError("audio_format_invalid")
                chunks.append(block)
            if not chunks:
                raise AlignError("audio_format_invalid")
            return np.concatenate(chunks, axis=0), rate


def read_audio_bytes(data: bytes) -> np.ndarray:
    try:
        import soundfile as sf

        try:
            audio, rate = _read_soundfile_bounded(sf, data)
        except AlignError:
            raise
        except Exception as exc:
            raise AlignError("audio_format_invalid") from exc
    except ImportError:
        audio, rate = _read_pcm16_wav_fallback(data)

    if (
        not 8_000 <= rate <= 96_000
        or audio.ndim != 2
        or audio.shape[1] < 1
        or audio.shape[1] > 2
        or audio.shape[0] == 0
        or audio.shape[0] / rate > MAX_DURATION_SEC
    ):
        raise AlignError("audio_format_invalid")
    mono = audio.mean(axis=1, dtype=np.float32)
    if rate != 16_000:
        from scipy.signal import resample_poly

        divisor = gcd(rate, 16_000)
        mono = resample_poly(mono, 16_000 // divisor, rate // divisor).astype(np.float32)
    if not (0.1 <= len(mono) / 16_000 <= MAX_DURATION_SEC) or not np.isfinite(mono).all():
        raise AlignError("audio_duration_invalid")
    return mono


class GpuSubtitleAligner:
    def __init__(
        self,
        *,
        manifest_path: Path | None = None,
        models_root: Path | None = None,
        batch_windows: int = DEFAULT_BATCH_WINDOWS,
        require_cuda: bool = True,
    ):
        if os.environ.get("HF_HUB_OFFLINE") != "1" or os.environ.get("TRANSFORMERS_OFFLINE") != "1":
            raise RuntimeError("HF_HUB_OFFLINE=1 and TRANSFORMERS_OFFLINE=1 are required")
        import torch
        from transformers import AutoModelForCTC, AutoProcessor

        if require_cuda and not torch.cuda.is_available():
            raise RuntimeError("CUDA GPU is required for subtitle-align-runpod")
        resolved_manifest = manifest_path or Path(
            os.environ.get("SUBTITLE_ALIGN_MANIFEST_PATH", "/app/MODEL_MANIFEST.json")
        )
        resolved_models_root = models_root or Path(
            os.environ.get("SUBTITLE_ALIGN_MODELS_ROOT", "/opt/models")
        )
        model_dir = verify_model_manifest(resolved_manifest, resolved_models_root)
        self.torch = torch
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.dtype = torch.float16 if self.device.type == "cuda" else torch.float32
        self.batch_windows = max(1, min(16, int(batch_windows)))
        self.processor = AutoProcessor.from_pretrained(str(model_dir), local_files_only=True)
        self.model = (
            AutoModelForCTC.from_pretrained(
                str(model_dir),
                local_files_only=True,
                torch_dtype=self.dtype,
            )
            .to(self.device)
            .eval()
        )
        self.vocab = self.processor.tokenizer.get_vocab()

    def emissions(self, audio: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        stride = int(np.prod(self.model.config.conv_stride))
        receptive, accumulated_stride = 1, 1
        for kernel, step in zip(self.model.config.conv_kernel, self.model.config.conv_stride):
            receptive += (kernel - 1) * accumulated_stride
            accumulated_stride *= step

        windows = batched_window_bounds(len(audio))
        clocks: list[np.ndarray] = []
        all_emissions: list[np.ndarray] = []

        with self.torch.inference_mode():
            for batch_start in range(0, len(windows), self.batch_windows):
                batch = windows[batch_start : batch_start + self.batch_windows]
                slices = [audio[low:high] for (_, _, low, high) in batch]
                same_length = len({len(segment) for segment in slices}) == 1
                encoded = self.processor(
                    slices,
                    sampling_rate=16_000,
                    return_tensors="pt",
                    padding=not same_length,
                    return_attention_mask=not same_length,
                )
                input_values = encoded.input_values.to(device=self.device, dtype=self.dtype)
                model_kwargs: dict[str, Any] = {"input_values": input_values}
                if not same_length and "attention_mask" in encoded:
                    model_kwargs["attention_mask"] = encoded.attention_mask.to(device=self.device)
                logits = self.model(**model_kwargs).logits.float().log_softmax(-1).cpu().numpy()

                for idx, (start, interior_end, low, high) in enumerate(batch):
                    valid = min(
                        logits.shape[1],
                        conv_output_frames(
                            high - low,
                            self.model.config.conv_kernel,
                            self.model.config.conv_stride,
                        ),
                    )
                    window_log = logits[idx, :valid]
                    centres = low + np.arange(len(window_log)) * stride + receptive / 2
                    selected = (centres >= start) & (centres < interior_end)
                    clocks.append(centres[selected] / 16_000)
                    all_emissions.append(window_log[selected])

        return np.concatenate(clocks), np.concatenate(all_emissions)

    def align(
        self,
        audio: np.ndarray,
        text: str,
        phase_timings: dict[str, int],
        spoken_spans: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        if not 0.1 <= len(audio) / 16_000 <= MAX_DURATION_SEC or not np.isfinite(audio).all():
            raise AlignError("audio_duration_invalid")
        if not text or len(text) > MAX_CHARACTERS:
            raise AlignError("text_size_invalid")
        tokens, spans = source_tokens(text, self.vocab, spoken_spans=spoken_spans)
        if not tokens:
            raise AlignError("unsupported_text")

        emissions_started = time.monotonic()
        times, log = self.emissions(audio)
        phase_timings["emissions"] = elapsed_ms(emissions_started)

        alignment_started = time.monotonic()
        frames = viterbi(log, tokens, self.model.config.pad_token_id, self.vocab["|"])
        audio_duration_ms = round(len(audio) / 16)
        characters = [
            {
                "startChar": spans[index][0],
                "endChar": spans[index][1],
                "startMs": max(0, int((round(times[item[0]] * 16_000) - 160 + 8) // 16)),
                "endMs": min(
                    audio_duration_ms,
                    int((round(times[item[-1]] * 16_000) + 160 + 8) // 16),
                ),
                "confidence": round(float(np.exp(np.max(log[item, tokens[index]]))), 6),
            }
            for index, item in enumerate(frames)
        ]
        phase_timings["alignment"] = elapsed_ms(alignment_started)
        return {
            "version": VERSION,
            "modelRevision": REVISION,
            "audioDurationMs": audio_duration_ms,
            "characters": characters,
        }


def _default_aligner() -> GpuSubtitleAligner:
    global _ALIGNER
    if _ALIGNER is None:
        with _RUNTIME_LOCK:
            if _ALIGNER is None:
                _ALIGNER = GpuSubtitleAligner()
    return _ALIGNER


def parse_request(payload: Any) -> tuple[bytes, str, str, list[dict[str, Any]] | None]:
    if not isinstance(payload, dict):
        raise AlignError("invalid_payload")
    audio_b64 = payload.get("audio_base64")
    if not isinstance(audio_b64, str) or not audio_b64 or len(audio_b64) > MAX_AUDIO_BASE64_CHARS:
        raise AlignError("audio_base64_invalid")
    try:
        audio_bytes = base64.b64decode(audio_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AlignError("audio_base64_invalid") from exc
    if not audio_bytes or len(audio_bytes) > MAX_AUDIO_BYTES:
        raise AlignError("audio_size_limit")

    audio_digest = hashlib.sha256(audio_bytes).hexdigest()
    declared_sha = payload.get("audio_sha256")
    if declared_sha is not None:
        if not isinstance(declared_sha, str) or declared_sha.lower() != audio_digest:
            raise AlignError("audio_hash_mismatch")

    text = payload.get("text")
    if not isinstance(text, str) or not text.strip() or len(text) > MAX_CHARACTERS:
        raise AlignError("text_size_invalid")

    spoken_spans = (
        payload.get("spoken_spans")
        if "spoken_spans" in payload
        else payload.get("spokenSpans")
    )
    if spoken_spans is not None and not isinstance(spoken_spans, list):
        raise AlignError("invalid_spoken_spans")

    return audio_bytes, audio_digest, text, spoken_spans


def handle_job(job: Any, *, aligner: Any = None) -> dict[str, Any]:
    started = time.monotonic()
    fingerprint = _job_fingerprint(job)
    try:
        payload = job.get("input") if isinstance(job, dict) else None
        audio_bytes, audio_digest, text, spoken_spans = parse_request(payload)
        phase_timings: dict[str, int] = {"modelLoad": 0}

        decode_started = time.monotonic()
        audio = read_audio_bytes(audio_bytes)
        phase_timings["audioDecode"] = elapsed_ms(decode_started)

        lock_started = time.monotonic()
        with ALIGNMENT_LOCK:
            phase_timings["lockWait"] = elapsed_ms(lock_started)
            load_started = time.monotonic()
            selected_aligner = aligner or _default_aligner()
            phase_timings["modelLoad"] = elapsed_ms(load_started)
            result = selected_aligner.align(
                audio,
                text,
                phase_timings,
                spoken_spans=spoken_spans,
            )

        bucket = audio_length_bucket(result["audioDurationMs"])
        total_ms = elapsed_ms(started)
        result.update(
            audioHash=audio_digest,
            textHash=hashlib.sha256(text.encode("utf-8")).hexdigest(),
            durationMs=total_ms,
            phaseTimingsMs=phase_timings,
            diagnostics={
                "phaseTimingsMs": phase_timings,
                "audioLengthBucket": bucket,
            },
        )
        LOGGER.info(
            "alignment_completed job=%s bucket=%s duration_ms=%d",
            fingerprint,
            bucket,
            total_ms,
        )
        return result
    except AlignError as error:
        LOGGER.info("alignment_rejected job=%s code=%s", fingerprint, error.code)
        return {"error": error.code}
    except Exception:
        LOGGER.error("alignment_failed job=%s code=internal_error", fingerprint)
        return {"error": "internal_error"}


handler = handle_job


def assert_release_env(environ: dict[str, str] | os._Environ[str] = os.environ) -> None:
    """Guard enforced BEFORE importing `runpod` so SDK DEBUG logs never echo scripts."""
    if environ.get("RUNPOD_LOG_LEVEL") != "INFO":
        raise RuntimeError("RUNPOD_LOG_LEVEL=INFO is required before importing runpod")
    if environ.get("HF_HUB_OFFLINE") != "1" or environ.get("TRANSFORMERS_OFFLINE") != "1":
        raise RuntimeError("HF_HUB_OFFLINE=1 and TRANSFORMERS_OFFLINE=1 are required")


if __name__ == "__main__":
    assert_release_env()
    if os.environ.get("SUBTITLE_ALIGN_EAGER_LOAD", "1") == "1":
        _default_aligner()
    import runpod

    runpod.serverless.start({"handler": handler})
