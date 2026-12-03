"""Thai CTC acoustic clock. Original text never leaves this process.

Model attribution: VISTEC/AIResearch, airesearch/wav2vec2-large-xlsr-53-th,
CC-BY-SA-4.0, https://huggingface.co/airesearch/wav2vec2-large-xlsr-53-th.
Weights are not redistributed here. See README.md for qualification limits.
"""
# HERO_ACOUSTIC_DAEMON_V1
from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import time
import unicodedata
from pathlib import Path

import numpy as np

MODEL = "airesearch/wav2vec2-large-xlsr-53-th"
REVISION = "3155938c549b23eee16b1d4b55dcb161b7fe4bcf"
VERSION = "thai-ctc-v1"
MAX_DURATION = 480
MAX_CHARACTERS = 12_000
MAX_CELLS = 400_000_000
PHASES = {"lockWait", "modelLoad", "audioDecode", "emissions", "alignment"}


def announce_phase(phase: str):
    """Emit one fixed progress code for parent-side timeout attribution."""
    if phase in PHASES:
        print(f"HERO_ACOUSTIC_PHASE={phase}", file=sys.stderr, flush=True)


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


def source_tokens(text: str, vocab: dict[str, int], spoken_spans: list[dict] | None = None):
    """Map acoustic labels back to exact JS UTF-16 offsets; never normalize display text."""
    if spoken_spans is not None:
        if not isinstance(spoken_spans, list):
            raise ValueError("invalid_spoken_spans")
        if spoken_spans:
            tokens, spans = [], []
            limit = utf16_len(text)
            previous_end = 0
            for item in spoken_spans:
                if not isinstance(item, dict):
                    raise ValueError("invalid_spoken_spans")
                start_char = item.get("startChar")
                end_char = item.get("endChar")
                spoken_thai = item.get("spokenThai")
                if (not isinstance(start_char, int) or isinstance(start_char, bool)
                        or not isinstance(end_char, int) or isinstance(end_char, bool)
                        or not isinstance(spoken_thai, str)
                        or not (0 <= start_char < end_char <= limit)
                        or start_char < previous_end):
                    raise ValueError("invalid_spoken_spans")
                previous_end = end_char
                for char in spoken_thai:
                    if (unicodedata.category(char)[0] in "LMN" and char in vocab
                            and char not in "ฯๆ"):
                        tokens.append(vocab[char])
                        spans.append((start_char, end_char))
            if len(tokens) > MAX_CHARACTERS:
                raise ValueError("text_size_invalid")
            return tokens, spans
    tokens, spans = [], []
    offset = 0
    for char in text:
        size = len(char.encode("utf-16-le")) // 2
        if (unicodedata.category(char)[0] in "LMN" and char in vocab
                and char not in "ฯๆ"):
            tokens.append(vocab[char])
            spans.append((offset, offset + size))
        offset += size
    return tokens, spans


def viterbi(log_probs: np.ndarray, tokens: list[int], blank: int, delimiter: int):
    """CTC path with blank-separated repeats. Return frames per original label."""
    if not tokens or log_probs.ndim != 2:
        raise ValueError("empty_alignment")
    labels = np.full(2 * len(tokens) + 1, blank, dtype=np.int32)
    labels[1::2] = tokens
    states = len(labels)
    if len(log_probs) * states > MAX_CELLS:
        raise ValueError("alignment_size_limit")
    prior = np.full(states, -np.inf, dtype=np.float32)
    prior[0] = 0
    decisions = np.zeros((len(log_probs), states), dtype=np.uint8)
    jumps = np.zeros(states, dtype=bool)
    jumps[2:] = (labels[2:] != blank) & (labels[2:] != labels[:-2])
    acoustic = log_probs.copy()
    # Word delimiters carry no source character: either delimiter or blank may
    # separate Thai letters. They must never become a guessed word boundary.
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
        raise ValueError("unreachable_alignment")
    frames = [[] for _ in tokens]
    for index in range(len(acoustic) - 1, -1, -1):
        if state % 2:
            frames[(state - 1) // 2].append(index)
        state -= int(decisions[index, state])
    if any(not item for item in frames):
        raise ValueError("incomplete_alignment")
    return [list(reversed(item)) for item in frames]


class Aligner:
    def __init__(self, threads: int = 2, download: bool = False):
        import torch
        from transformers import AutoModelForCTC, AutoProcessor
        torch.set_num_threads(max(1, min(4, threads)))
        self.torch = torch
        self.processor = AutoProcessor.from_pretrained(
            MODEL, revision=REVISION, local_files_only=not download)
        self.model = AutoModelForCTC.from_pretrained(
            MODEL, revision=REVISION, local_files_only=not download).eval()
        self.vocab = self.processor.tokenizer.get_vocab()

    def emissions(self, audio: np.ndarray):
        clocks, emissions = [], []
        # Twenty-second interiors, two seconds of context each side. Exact
        # convolution stride/receptive-field geometry avoids cumulative offsets.
        stride = int(np.prod(self.model.config.conv_stride))
        receptive, accumulated_stride = 1, 1
        for kernel, step in zip(self.model.config.conv_kernel, self.model.config.conv_stride):
            receptive += (kernel - 1) * accumulated_stride
            accumulated_stride *= step
        with self.torch.inference_mode():
            for start in range(0, len(audio), 20 * 16_000):
                low, high = max(0, start - 32_000), min(len(audio), start + 22 * 16_000)
                inputs = self.processor(audio[low:high], sampling_rate=16_000, return_tensors="pt")
                log = self.model(**inputs).logits[0].log_softmax(-1).numpy()
                centres = low + np.arange(len(log)) * stride + receptive / 2
                selected = (centres >= start) & (centres < min(len(audio), start + 20 * 16_000))
                clocks.append(centres[selected] / 16_000)
                emissions.append(log[selected])
        return np.concatenate(clocks), np.concatenate(emissions)

    def align(self, audio: np.ndarray, text: str, phase_timings: dict[str, int],
              spoken_spans: list[dict] | None = None):
        if not 0.1 <= len(audio) / 16_000 <= MAX_DURATION or not np.isfinite(audio).all():
            raise ValueError("audio_duration_invalid")
        if not text or len(text) > MAX_CHARACTERS:
            raise ValueError("text_size_invalid")
        tokens, spans = source_tokens(text, self.vocab, spoken_spans=spoken_spans)
        if not tokens:
            raise ValueError("unsupported_text")
        announce_phase("emissions")
        phase_started = time.monotonic()
        times, log = self.emissions(audio)
        phase_timings["emissions"] = elapsed_ms(phase_started)
        announce_phase("alignment")
        phase_started = time.monotonic()
        frames = viterbi(log, tokens, self.model.config.pad_token_id, self.vocab["|"])
        characters = []
        for index, item in enumerate(frames):
            characters.append({
                "startChar": spans[index][0], "endChar": spans[index][1],
                "startMs": max(0, int((round(times[item[0]] * 16000) - 160 + 8) // 16)),
                "endMs": min(round(len(audio) / 16), int((round(times[item[-1]] * 16000) + 160 + 8) // 16)),
                "confidence": round(float(np.exp(np.max(log[item, tokens[index]]))), 6),
            })
        phase_timings["alignment"] = elapsed_ms(phase_started)
        return {"version": VERSION, "modelRevision": REVISION,
                "audioDurationMs": round(len(audio) / 16), "characters": characters}


def align_request(aligner, audio: np.ndarray, request: dict, phase_timings: dict[str, int]):
    text = request["text"]
    spoken_spans = (request.get("spoken_spans")
                    if "spoken_spans" in request else request.get("spokenSpans"))
    return aligner.align(audio, text, phase_timings, spoken_spans=spoken_spans)


def read_audio(data: bytes):
    import soundfile as sf
    from scipy.signal import resample_poly
    from math import gcd
    audio, rate = sf.read(io.BytesIO(data), dtype="float32", always_2d=True)
    if not 8000 <= rate <= 96000 or audio.shape[1] > 2 or len(audio) / rate > MAX_DURATION:
        raise ValueError("audio_format_invalid")
    audio = audio.mean(axis=1)
    if rate != 16000:
        divisor = gcd(rate, 16000)
        audio = resample_poly(audio, 16000 // divisor, rate // divisor).astype(np.float32)
    return audio


class _AlignerInitError(RuntimeError):
    """Fatal daemon error when local CTC weights cannot be initialized."""


def _validate_and_read_request(raw: bytes) -> tuple[dict, bytes, str, str]:
    request = json.loads(raw)
    if not isinstance(request, dict):
        raise ValueError("invalid_request")
    audio_path = Path(request["audioPath"])
    if audio_path.suffix.lower() != ".wav" or audio_path.stat().st_size > 40_000_000:
        raise ValueError("audio_format_invalid")
    data = audio_path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if digest != request["audioHash"]:
        raise ValueError("audio_changed")
    text = request["text"]
    if not isinstance(text, str):
        raise ValueError("text_size_invalid")
    return request, data, digest, text


def run_daemon(stdin_buffer=None, stdout_stream=None):
    import fcntl

    in_buf = stdin_buffer if stdin_buffer is not None else sys.stdin.buffer
    out = stdout_stream if stdout_stream is not None else sys.stdout
    try:
        os.nice(10)
    except (AttributeError, OSError):
        pass

    aligner = None
    unavailable_line = json.dumps({"error": "acoustic_alignment_unavailable"}, separators=(",", ":"))
    while True:
        raw = in_buf.readline(512_001)
        if not raw:
            return
        started = time.monotonic()
        payload = raw.rstrip(b"\r\n")
        if len(payload) > 512_000 or (len(raw) > 512_000 and not raw.endswith(b"\n")):
            if not raw.endswith(b"\n"):
                while True:
                    chunk = in_buf.readline(65_536)
                    if not chunk or chunk.endswith(b"\n"):
                        break
            print(unavailable_line, file=out, flush=True)
            continue
        try:
            request, data, digest, text = _validate_and_read_request(payload)
            phase_timings: dict[str, int] = {}
            lock_root = Path(os.environ.get("SUBTITLE_ACOUSTIC_CACHE_DIR", "/tmp/heroai-subtitle-alignment"))
            lock_root.mkdir(mode=0o700, parents=True, exist_ok=True)
            with (lock_root / "worker.lock").open("a") as lock:
                announce_phase("lockWait")
                phase_started = time.monotonic()
                fcntl.flock(lock, fcntl.LOCK_EX)
                try:
                    phase_timings["lockWait"] = elapsed_ms(phase_started)
                    if aligner is None:
                        announce_phase("modelLoad")
                        phase_started = time.monotonic()
                        try:
                            aligner = Aligner(threads=int(os.environ.get("SUBTITLE_ACOUSTIC_THREADS", "2")))
                        except Exception as exc:
                            raise _AlignerInitError() from exc
                        phase_timings["modelLoad"] = elapsed_ms(phase_started)
                    else:
                        phase_timings["modelLoad"] = 0
                    announce_phase("audioDecode")
                    phase_started = time.monotonic()
                    audio = read_audio(data)
                    phase_timings["audioDecode"] = elapsed_ms(phase_started)
                    result = align_request(aligner, audio, request, phase_timings)
                finally:
                    fcntl.flock(lock, fcntl.LOCK_UN)
            result.update(
                audioHash=digest,
                textHash=hashlib.sha256(text.encode()).hexdigest(),
                durationMs=elapsed_ms(started),
                diagnostics={
                    "phaseTimingsMs": phase_timings,
                    "audioLengthBucket": audio_length_bucket(result["audioDurationMs"]),
                },
            )
            print(json.dumps(result, separators=(",", ":")), file=out, flush=True)
        except _AlignerInitError:
            raise
        except Exception:
            print(unavailable_line, file=out, flush=True)


def main():
    if sys.argv[1:] == ["--download-model"]:
        Aligner(download=True)
        print(json.dumps({"status": "ready", "modelRevision": REVISION}))
        return
    if sys.argv[1:] == ["--daemon"]:
        run_daemon()
        return
    started = time.monotonic()
    raw = sys.stdin.buffer.read(512_001)
    if len(raw) > 512_000:
        raise ValueError("request_size_limit")
    request, data, digest, text = _validate_and_read_request(raw)
    phase_timings = {}
    # Cross-process lock BEFORE loading weights bounds RSS and CPU when several
    # orchestrations arrive together. Parent wall-clock timeout also covers wait.
    import fcntl
    lock_root = Path(os.environ.get("SUBTITLE_ACOUSTIC_CACHE_DIR", "/tmp/heroai-subtitle-alignment"))
    lock_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (lock_root / "worker.lock").open("a") as lock:
        announce_phase("lockWait")
        phase_started = time.monotonic()
        fcntl.flock(lock, fcntl.LOCK_EX)
        phase_timings["lockWait"] = elapsed_ms(phase_started)
        try:
            os.nice(10)
        except (AttributeError, OSError):
            pass
        announce_phase("modelLoad")
        phase_started = time.monotonic()
        aligner = Aligner(threads=int(os.environ.get("SUBTITLE_ACOUSTIC_THREADS", "2")))
        phase_timings["modelLoad"] = elapsed_ms(phase_started)
        announce_phase("audioDecode")
        phase_started = time.monotonic()
        audio = read_audio(data)
        phase_timings["audioDecode"] = elapsed_ms(phase_started)
        result = align_request(aligner, audio, request, phase_timings)
    result.update(audioHash=digest, textHash=hashlib.sha256(text.encode()).hexdigest(),
                  durationMs=elapsed_ms(started), diagnostics={
                      "phaseTimingsMs": phase_timings,
                      "audioLengthBucket": audio_length_bucket(result["audioDurationMs"]),
                  })
    print(json.dumps(result, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Neither input, filename, provider output nor library exception is safe
        # for telemetry. The parent records a fixed failure code and completes.
        print(json.dumps({"error": "acoustic_alignment_unavailable"}), flush=True)
        sys.exit(1)
