from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

from handler import (
    EXPECTED_MODEL_MANIFEST_SHA256,
    MAX_CELLS,
    MAX_DURATION_SEC,
    REVISION,
    VERSION,
    assert_release_env,
    audio_length_bucket,
    batched_window_bounds,
    conv_output_frames,
    handle_job,
    verify_model_manifest,
)


def _pcm16_wav_bytes(duration_sec: float = 1.0, sample_rate: int = 16_000) -> bytes:
    frames = int(round(duration_sec * sample_rate))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        wav.writeframes(bytes(frames * 2))
    return buf.getvalue()


class _FakeConfig:
    pad_token_id = 12


class _FakeModel:
    config = _FakeConfig()


class _StubGpuAligner:
    def __init__(self):
        self.vocab = {"ป": 0, "ี": 1, "ส": 2, "อ": 3, "ง": 4, "เ": 5, "ไ": 6, "|": 11}
        self.model = _FakeModel()

    def align(self, audio: np.ndarray, text: str, phase_timings: dict[str, int], spoken_spans=None):
        from handler import GpuSubtitleAligner

        return GpuSubtitleAligner.align(self, audio, text, phase_timings, spoken_spans=spoken_spans)

    def emissions(self, audio: np.ndarray):
        frame_count = max(20, len(audio) // 320)
        probs = np.full((frame_count, 13), 1e-4, dtype=np.float32)
        probs[:, 12] = 0.994
        schedule = [(2, 0), (4, 1), (7, 2), (9, 3), (11, 4), (14, 5), (16, 3), (18, 6), (19, 3)]
        for frame, token in schedule:
            if frame < frame_count:
                probs[frame] = 1e-4
                probs[frame, token] = 0.994
        times = (np.arange(frame_count, dtype=np.float64) * 320 + 160) / 16_000
        return times, np.log(probs)


class RunpodHandlerTests(unittest.TestCase):
    def test_release_env_requires_info_log_level_and_offline_flags(self):
        with self.assertRaises(RuntimeError):
            assert_release_env({"RUNPOD_LOG_LEVEL": "DEBUG", "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"})
        with self.assertRaises(RuntimeError):
            assert_release_env({"RUNPOD_LOG_LEVEL": "INFO", "HF_HUB_OFFLINE": "0", "TRANSFORMERS_OFFLINE": "1"})
        assert_release_env({"RUNPOD_LOG_LEVEL": "INFO", "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"})

    def test_checked_in_model_manifest_sha256_matches_handler_constant(self):
        manifest_path = Path(__file__).resolve().parent / "MODEL_MANIFEST.json"
        digest = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
        self.assertEqual(digest, EXPECTED_MODEL_MANIFEST_SHA256)
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest["source_revision"], REVISION)
        self.assertEqual(manifest["license"], "CC-BY-SA-4.0")

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(RuntimeError):
                verify_model_manifest(manifest_path, Path(tmp))

    def test_batched_window_geometry_matches_unbatched_centres(self):
        conv_kernel = [10, 3, 3, 3, 3, 2, 2]
        conv_stride = [5, 2, 2, 2, 2, 2, 2]
        stride = int(np.prod(conv_stride))
        receptive, acc = 1, 1
        for k, s in zip(conv_kernel, conv_stride):
            receptive += (k - 1) * acc
            acc *= s
        total_samples = 45 * 16_000
        windows = batched_window_bounds(total_samples)
        self.assertEqual(len(windows), 3)
        selected_centres = []
        for start, interior_end, low, high in windows:
            valid = conv_output_frames(high - low, conv_kernel, conv_stride)
            centres = low + np.arange(valid) * stride + receptive / 2
            selected = (centres >= start) & (centres < interior_end)
            selected_centres.append(centres[selected])
        merged = np.concatenate(selected_centres)
        self.assertTrue(np.all(np.diff(merged) == stride))

    def test_handle_job_returns_acoustic_engine_contract_and_leaks_zero_text(self):
        wav = _pcm16_wav_bytes(1.0)
        secret_text = "ปี 2 SECRET_SCRIPT AI"
        records: list[str] = []

        class _Capture(logging.Handler):
            def emit(self, record: logging.LogRecord) -> None:
                records.append(self.format(record))

        capture = _Capture()
        logger = logging.getLogger("subtitle_align_runpod")
        logger.addHandler(capture)
        try:
            response = handle_job(
                {
                    "id": "job-123",
                    "input": {
                        "audio_base64": base64.b64encode(wav).decode("ascii"),
                        "audio_sha256": hashlib.sha256(wav).hexdigest(),
                        "text": secret_text,
                        "spoken_spans": [
                            {"startChar": 0, "endChar": 2, "spokenThai": "ปี"},
                            {"startChar": 3, "endChar": 4, "spokenThai": "สอง"},
                            {"startChar": 19, "endChar": 21, "spokenThai": "เอไอ"},
                        ],
                    },
                },
                aligner=_StubGpuAligner(),
            )
            bad_response = handle_job(
                {
                    "id": "job-456",
                    "input": {
                        "audio_base64": base64.b64encode(wav).decode("ascii"),
                        "audio_sha256": "0" * 64,
                        "text": secret_text,
                    },
                },
                aligner=_StubGpuAligner(),
            )
        finally:
            logger.removeHandler(capture)

        self.assertEqual(response["version"], VERSION)
        self.assertEqual(response["modelRevision"], REVISION)
        self.assertEqual(response["audioDurationMs"], 1000)
        self.assertEqual(len(response["characters"]), 9)
        self.assertIn("emissions", response["phaseTimingsMs"])
        self.assertIn("alignment", response["phaseTimingsMs"])
        self.assertEqual(bad_response, {"error": "audio_hash_mismatch"})

        combined_logs = "\n".join(records)
        self.assertNotIn("SECRET_SCRIPT", combined_logs)
        self.assertNotIn("SECRET_SCRIPT", json.dumps(response))
        self.assertNotIn("SECRET_SCRIPT", json.dumps(bad_response))
        self.assertNotIn("job-123", combined_logs)

    def test_duration_cap_supports_398s_and_rejects_above_480s(self):
        self.assertEqual(MAX_DURATION_SEC, 480)
        self.assertGreaterEqual(MAX_CELLS, 400_000_000)
        self.assertEqual(audio_length_bucket(360_000), "240_360s")
        self.assertEqual(audio_length_bucket(398_000), "gt_360s")
        self.assertEqual(audio_length_bucket(480_000), "gt_360s")

        # 398s at 16kHz mono PCM16 = ~12.7 MB WAV (avoids scipy dependency in offline CI)
        wav_398s = _pcm16_wav_bytes(398.0, sample_rate=16_000)
        response_398s = handle_job(
            {
                "id": "job-398s",
                "input": {
                    "audio_base64": base64.b64encode(wav_398s).decode("ascii"),
                    "audio_sha256": hashlib.sha256(wav_398s).hexdigest(),
                    "text": "ปี",
                },
            },
            aligner=_StubGpuAligner(),
        )
        self.assertEqual(response_398s["audioDurationMs"], 398_000)
        self.assertEqual(response_398s["diagnostics"]["audioLengthBucket"], "gt_360s")
        self.assertEqual(len(response_398s["characters"]), 2)

        wav_481s = _pcm16_wav_bytes(481.0, sample_rate=16_000)
        response_481s = handle_job(
            {
                "id": "job-481s",
                "input": {
                    "audio_base64": base64.b64encode(wav_481s).decode("ascii"),
                    "audio_sha256": hashlib.sha256(wav_481s).hexdigest(),
                    "text": "ปี",
                },
            },
            aligner=_StubGpuAligner(),
        )
        self.assertEqual(response_481s, {"error": "audio_format_invalid"})

    def test_soundfile_bounded_chunked_fallback_decodes_unknown_length_stream_and_caps_duration(self):
        from handler import AlignError, _read_soundfile_bounded

        class _FakeSoundFile:
            def __init__(self, chunks, samplerate=16_000, channels=1):
                self._chunks = list(chunks)
                self.samplerate = samplerate
                self.channels = channels

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self, frames, dtype="float32", always_2d=True):
                if not self._chunks:
                    return np.zeros((0, self.channels), dtype=np.float32)
                return self._chunks.pop(0)

        class _FakeSfModule:
            def __init__(self, chunks):
                self._chunks = chunks

            def read(self, *_args, **_kwargs):
                raise ValueError("array is too big")

            def SoundFile(self, _bio):
                return _FakeSoundFile(self._chunks)

        ok_sf = _FakeSfModule([
            np.ones((16_000, 1), dtype=np.float32) * 0.25,
            np.ones((8_000, 1), dtype=np.float32) * 0.5,
        ])
        audio, rate = _read_soundfile_bounded(ok_sf, b"fake-flac")
        self.assertEqual(rate, 16_000)
        self.assertEqual(audio.shape, (24_000, 1))

        too_long_sf = _FakeSfModule([
            np.zeros((16_000 * 300, 1), dtype=np.float32),
            np.zeros((16_000 * 200, 1), dtype=np.float32),
        ])
        with self.assertRaises(AlignError) as ctx:
            _read_soundfile_bounded(too_long_sf, b"fake-too-long")
        self.assertEqual(ctx.exception.code, "audio_format_invalid")


if __name__ == "__main__":
    unittest.main()
