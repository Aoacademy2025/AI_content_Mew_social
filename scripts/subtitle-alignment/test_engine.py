import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock
import numpy as np

_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import engine
from engine import (
    MAX_CELLS,
    MAX_DURATION,
    _AlignerInitError,
    align_request,
    audio_length_bucket,
    run_daemon,
    source_tokens,
    utf16_len,
    viterbi,
)


class _FakeModelConfig:
    pad_token_id = 12


class _FakeModel:
    config = _FakeModelConfig()


class _StubAligner:
    def __init__(self, vocab: dict[str, int]):
        self.vocab = vocab
        self.model = _FakeModel()

    def emissions(self, audio: np.ndarray):
        frame_count = max(1, len(audio) // 320)
        times = (np.arange(frame_count, dtype=np.float64) * 320 + 160) / 16_000
        probs = np.full((frame_count, self.model.config.pad_token_id + 1), 1e-4, dtype=np.float32)
        probs[:, self.model.config.pad_token_id] = 0.99
        return times, np.log(probs)

    def align(self, audio: np.ndarray, text: str, phase_timings: dict[str, int],
              spoken_spans: list[dict] | None = None):
        from engine import Aligner
        return Aligner.align(self, audio, text, phase_timings, spoken_spans=spoken_spans)


class CtcPathTests(unittest.TestCase):
    def test_repeated_labels_need_blank(self):
        log = np.log(np.array([[.99, .005, .005], [.005, .005, .99], [.99, .005, .005]]))
        frames = viterbi(log, [0, 0], blank=2, delimiter=1)
        self.assertEqual(frames, [[0], [2]])

    def test_audio_frames_not_character_proportions(self):
        probs = np.full((12, 4), .001)
        probs[:, 3] = .997
        probs[2] = [.997, .001, .001, .001]
        probs[9] = [.001, .997, .001, .001]
        frames = viterbi(np.log(probs), [0, 1], blank=3, delimiter=2)
        self.assertEqual(frames, [[2], [9]])

    def test_utf16_offsets_and_unsupported_text(self):
        tokens, spans = source_tokens('🐈แมว AI', {'แ': 0, 'ม': 1, 'ว': 2})
        self.assertEqual(tokens, [0, 1, 2])
        self.assertEqual(spans, [(2, 3), (3, 4), (4, 5)])

    def test_impossible_path_is_not_timing(self):
        with self.assertRaises(ValueError):
            viterbi(np.log(np.array([[.9, .05, .05]])), [0, 0], blank=2, delimiter=1)

    def test_audio_length_bucket_is_coarse_and_bounded(self):
        self.assertEqual(audio_length_bucket(29_999), "lt_30s")
        self.assertEqual(audio_length_bucket(30_000), "30_119s")
        self.assertEqual(audio_length_bucket(120_000), "120_239s")
        self.assertEqual(audio_length_bucket(240_000), "240_360s")
        self.assertEqual(audio_length_bucket(360_000), "240_360s")
        self.assertEqual(audio_length_bucket(360_001), "gt_360s")
        self.assertEqual(audio_length_bucket(398_000), "gt_360s")
        self.assertEqual(audio_length_bucket(480_000), "gt_360s")

    def test_duration_cap_supports_398s_and_480s_and_rejects_above_480s(self):
        self.assertEqual(MAX_DURATION, 480)
        self.assertGreaterEqual(MAX_CELLS, 400_000_000)

        vocab = {"แ": 0, "ม": 1, "ว": 2, "|": 11}
        aligner = _StubAligner(vocab)

        def long_spiked_emissions(audio: np.ndarray):
            frame_count = max(12, len(audio) // 320)
            probs = np.full((frame_count, 13), 1e-4, dtype=np.float32)
            probs[:, 12] = 0.995
            for frame, token in ((2, 0), (frame_count // 2, 1), (frame_count - 2, 2)):
                probs[frame] = 1e-4
                probs[frame, token] = 0.995
            times = (np.arange(frame_count, dtype=np.float64) * 320 + 160) / 16_000
            return times, np.log(probs)

        aligner.emissions = long_spiked_emissions

        # 398s clip (exact production failure window 397-399s) succeeds
        audio_398s = np.zeros(398 * 16_000, dtype=np.float32)
        timings: dict[str, int] = {}
        result_398s = align_request(aligner, audio_398s, {"text": "แมว"}, timings)
        self.assertEqual(result_398s["audioDurationMs"], 398_000)
        self.assertEqual(len(result_398s["characters"]), 3)
        self.assertEqual(audio_length_bucket(result_398s["audioDurationMs"]), "gt_360s")

        # 480s exact boundary succeeds
        audio_480s = np.zeros(480 * 16_000, dtype=np.float32)
        result_480s = align_request(aligner, audio_480s, {"text": "แมว"}, {})
        self.assertEqual(result_480s["audioDurationMs"], 480_000)
        self.assertEqual(len(result_480s["characters"]), 3)

        # 481s exceeds MAX_DURATION and raises audio_duration_invalid
        audio_481s = np.zeros(481 * 16_000, dtype=np.float32)
        with self.assertRaisesRegex(ValueError, "audio_duration_invalid"):
            align_request(aligner, audio_481s, {"text": "แมว"}, {})

    def test_spoken_spans_numbers_percents_english_and_maiyamok(self):
        text = "🐈ปี 2026 ลด 30% ดี ๆ AI"
        vocab = {
            ch: idx for idx, ch in enumerate(
                sorted(set("ปีสองพันยี่สิบหกลดสามเปอเซ็นดีเอไอ"))
            )
        }
        spoken_spans = [
            {"startChar": 2, "endChar": 4, "spokenThai": "ปี"},
            {"startChar": 5, "endChar": 9, "spokenThai": "สองพันยี่สิบหก"},
            {"startChar": 10, "endChar": 12, "spokenThai": "ลด"},
            {"startChar": 13, "endChar": 15, "spokenThai": "สามสิบเปอเซ็น"},
            {"startChar": 17, "endChar": 19, "spokenThai": "ดี"},
            {"startChar": 20, "endChar": 21, "spokenThai": "ดี"},
            {"startChar": 22, "endChar": 24, "spokenThai": "เอไอ"},
        ]
        tokens, spans = source_tokens(text, vocab, spoken_spans=spoken_spans)
        expected_chars = "".join(item["spokenThai"] for item in spoken_spans)
        self.assertEqual(tokens, [vocab[ch] for ch in expected_chars])
        self.assertEqual(len(spans), len(expected_chars))
        # Every character of "สองพันยี่สิบหก" maps to "2026" at UTF-16 [5, 9)
        self.assertEqual(spans[2:16], [(5, 9)] * len("สองพันยี่สิบหก"))
        # Every character of "เอไอ" maps to "AI" at UTF-16 [22, 24)
        self.assertEqual(spans[-4:], [(22, 24)] * 4)
        # Standalone "ๆ" at UTF-16 [20, 21) maps its repeated "ดี" chars back to [20, 21)
        self.assertEqual(spans[-6:-4], [(20, 21)] * 2)

    def test_spoken_spans_rejects_out_of_bounds_or_unordered_offsets(self):
        text = "ปี 2026"
        self.assertEqual(utf16_len(text), 7)
        vocab = {"ป": 0, "ี": 1, "ส": 2}
        for bad in (
            [{"startChar": -1, "endChar": 2, "spokenThai": "ปี"}],
            [{"startChar": 0, "endChar": 8, "spokenThai": "ปี"}],
            [{"startChar": 3, "endChar": 3, "spokenThai": "ส"}],
            [
                {"startChar": 3, "endChar": 7, "spokenThai": "ส"},
                {"startChar": 0, "endChar": 2, "spokenThai": "ปี"},
            ],
        ):
            with self.assertRaises(ValueError):
                source_tokens(text, vocab, spoken_spans=bad)

    def test_align_request_projects_spoken_spans_onto_display_offsets(self):
        vocab = {"ด": 0, "ี": 1, "เ": 2, "อ": 3, "ไ": 4, "|": 11}
        aligner = _StubAligner(vocab)
        audio = np.zeros(16_000, dtype=np.float32)

        def spiked_emissions(_audio: np.ndarray):
            probs = np.full((30, 13), 1e-4, dtype=np.float32)
            probs[:, 12] = 0.995
            # "ดี" (0, 1), blank, "ดี" for "ๆ" (0, 1), blank, "เอไอ" (2, 3, 4, 3)
            schedule = [(2, 0), (4, 1), (8, 0), (10, 1), (14, 2), (16, 3), (18, 4), (20, 3)]
            for frame, token in schedule:
                probs[frame] = 1e-4
                probs[frame, token] = 0.995
            times = (np.arange(30, dtype=np.float64) * 320 + 160) / 16_000
            return times, np.log(probs)

        aligner.emissions = spiked_emissions
        timings: dict[str, int] = {}
        result = align_request(aligner, audio, {
            "text": "ดี ๆ AI",
            "spoken_spans": [
                {"startChar": 0, "endChar": 2, "spokenThai": "ดี"},
                {"startChar": 3, "endChar": 4, "spokenThai": "ดี"},
                {"startChar": 5, "endChar": 7, "spokenThai": "เอไอ"},
            ],
        }, timings)
        self.assertEqual(len(result["characters"]), 8)
        self.assertEqual([(c["startChar"], c["endChar"]) for c in result["characters"]], [
            (0, 2), (0, 2),
            (3, 4), (3, 4),
            (5, 7), (5, 7), (5, 7), (5, 7),
        ])
        self.assertTrue(all(c["confidence"] > 0.99 for c in result["characters"]))

    def test_daemon_marker_present(self):
        source = Path(engine.__file__).read_text(encoding="utf-8")
        self.assertIn("# HERO_ACOUSTIC_DAEMON_V1", source)

    def test_daemon_reuses_warm_aligner_and_recovers_from_bad_inputs(self):
        vocab = {"แ": 0, "ม": 1, "ว": 2, "ป": 3, "ล": 4, "า": 5, "|": 11}
        init_calls = 0
        real_align = engine.Aligner.align

        class CountingStubAligner(_StubAligner):
            def __init__(self, threads: int = 2, download: bool = False):
                nonlocal init_calls
                init_calls += 1
                super().__init__(vocab)

            def emissions(self, _audio: np.ndarray):
                probs = np.full((24, 13), 1e-4, dtype=np.float32)
                probs[:, 12] = 0.995
                for idx, tok in enumerate([0, 1, 2, 3, 4, 5]):
                    probs[2 + idx * 3] = 1e-4
                    probs[2 + idx * 3, tok] = 0.995
                times = (np.arange(24, dtype=np.float64) * 320 + 160) / 16_000
                return times, np.log(probs)

            def align(self, audio: np.ndarray, text: str, phase_timings: dict[str, int],
                      spoken_spans: list[dict] | None = None):
                return real_align(self, audio, text, phase_timings, spoken_spans=spoken_spans)

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            wav_path = tmp_path / "sample.wav"
            wav_bytes = b"RIFF_SYNTHETIC_WAV_BYTES"
            wav_path.write_bytes(wav_bytes)
            wav_hash = hashlib.sha256(wav_bytes).hexdigest()

            req1 = json.dumps({
                "audioPath": str(wav_path),
                "audioHash": wav_hash,
                "text": "แมว",
            }).encode("utf-8") + b"\n"
            bad_json = b"{not-valid-json\n"
            oversized = b'{"padding":"' + (b"x" * 520_000) + b'"}\n'
            bad_hash = json.dumps({
                "audioPath": str(wav_path),
                "audioHash": "0" * 64,
                "text": "แมว",
            }).encode("utf-8") + b"\n"
            unsupported_text = json.dumps({
                "audioPath": str(wav_path),
                "audioHash": wav_hash,
                "text": "???",
            }).encode("utf-8") + b"\n"
            req2 = json.dumps({
                "audioPath": str(wav_path),
                "audioHash": wav_hash,
                "text": "ปลา",
            }).encode("utf-8") + b"\n"

            stdin_buf = io.BytesIO(req1 + bad_json + oversized + bad_hash + unsupported_text + req2)
            stdout_stream = io.StringIO()
            fake_audio = np.zeros(16_000, dtype=np.float32)

            with mock.patch.dict(os.environ, {"SUBTITLE_ACOUSTIC_CACHE_DIR": str(tmp_path / "cache")}), \
                    mock.patch.object(engine, "Aligner", CountingStubAligner), \
                    mock.patch.object(engine, "read_audio", return_value=fake_audio):
                run_daemon(stdin_buffer=stdin_buf, stdout_stream=stdout_stream)

            self.assertEqual(init_calls, 1, "warm Aligner must initialize only once across daemon requests")
            lines = [json.loads(line) for line in stdout_stream.getvalue().splitlines() if line.strip()]
            self.assertEqual(len(lines), 6)
            self.assertEqual(len(lines[0]["characters"]), 3)
            self.assertIn("modelLoad", lines[0]["diagnostics"]["phaseTimingsMs"])
            self.assertEqual(lines[1], {"error": "acoustic_alignment_unavailable"})
            self.assertEqual(lines[2], {"error": "acoustic_alignment_unavailable"})
            self.assertEqual(lines[3], {"error": "acoustic_alignment_unavailable"})
            self.assertEqual(lines[4], {"error": "acoustic_alignment_unavailable"})
            self.assertEqual(len(lines[5]["characters"]), 3)
            self.assertEqual(lines[5]["diagnostics"]["phaseTimingsMs"]["modelLoad"], 0)

    def test_daemon_exits_if_aligner_initialization_fails(self):
        class BrokenAligner:
            def __init__(self, **_kwargs):
                raise RuntimeError("missing_weights")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            wav_path = tmp_path / "sample.wav"
            wav_bytes = b"RIFF_SYNTHETIC_WAV_BYTES"
            wav_path.write_bytes(wav_bytes)
            wav_hash = hashlib.sha256(wav_bytes).hexdigest()
            req = json.dumps({
                "audioPath": str(wav_path),
                "audioHash": wav_hash,
                "text": "แมว",
            }).encode("utf-8") + b"\n"
            with mock.patch.dict(os.environ, {"SUBTITLE_ACOUSTIC_CACHE_DIR": str(tmp_path / "cache")}), \
                    mock.patch.object(engine, "Aligner", BrokenAligner):
                with self.assertRaises(_AlignerInitError):
                    run_daemon(stdin_buffer=io.BytesIO(req), stdout_stream=io.StringIO())


if __name__ == '__main__':
    unittest.main()
