# Thai CTC Forced Subtitle Alignment — RunPod Serverless GPU Worker

Stateless RunPod Serverless GPU worker for HERO-139 Thai subtitle forced alignment. Replaces slow host-CPU `wav2vec2` forward passes with fp16 CUDA batched inference while preserving the exact `AcousticEngineResult` JSON contract and ADR-0056 fail-open guarantees.

## Model & Attribution (`CC-BY-SA-4.0`)

- **Model:** [`airesearch/wav2vec2-large-xlsr-53-th`](https://huggingface.co/airesearch/wav2vec2-large-xlsr-53-th) (VISTEC / AIResearch)
- **Pinned Revision:** `3155938c549b23eee16b1d4b55dcb161b7fe4bcf`
- **License:** `CC-BY-SA-4.0` — see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) and [`MODEL_MANIFEST.json`](./MODEL_MANIFEST.json).

## Security & Container Hygiene

- **Offline runtime:** Weights are baked into `/opt/models/wav2vec2-large-xlsr-53-th` at build time and verified by exact byte size + SHA-256 against `MODEL_MANIFEST.json` (`5fd4ecd7b56734832e19d5e44c0ab200935b10dfcc9952f57c5b2418ef01fe0e`). Runtime enforces `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`.
- **Log hygiene:** `RUNPOD_LOG_LEVEL=INFO` is asserted **before** importing `runpod` so SDK `DEBUG` logging can never echo request payloads or responses. Application logs emit only a 12-character SHA-256 job fingerprint, coarse audio-length bucket (`lt_30s`, `30_119s`, `120_239s`, `240_360s`, `gt_360s`), integer elapsed ms, or fixed error codes — **zero** script text, `spoken_spans`, or stack traces.
- **Least privilege:** Runs as non-root `USER worker` (`uid=10001`, `/usr/sbin/nologin`) on a digest-pinned PyTorch 2.6 CUDA 12.4 runtime base image.

## Request / Response Contract

### Input (`job.input`)

```json
{
  "audio_base64": "<base64 16kHz mono WAV or FLAC>",
  "audio_sha256": "<optional 64-char hex sha256 of decoded audio bytes>",
  "text": "ปี 2026 ใช้ AI",
  "spoken_spans": [
    { "startChar": 0, "endChar": 2, "spokenThai": "ปี" },
    { "startChar": 3, "endChar": 7, "spokenThai": "สองพันยี่สิบหก" },
    { "startChar": 8, "endChar": 11, "spokenThai": "ใช้" },
    { "startChar": 12, "endChar": 14, "spokenThai": "เอไอ" }
  ]
}
```

### Output (`AcousticEngineResult`)

```json
{
  "version": "thai-ctc-v1",
  "modelRevision": "3155938c549b23eee16b1d4b55dcb161b7fe4bcf",
  "audioDurationMs": 2400,
  "audioHash": "<sha256>",
  "textHash": "<sha256>",
  "durationMs": 95,
  "phaseTimingsMs": {
    "audioDecode": 4,
    "lockWait": 0,
    "modelLoad": 0,
    "emissions": 72,
    "alignment": 19
  },
  "diagnostics": {
    "phaseTimingsMs": {
      "audioDecode": 4,
      "lockWait": 0,
      "modelLoad": 0,
      "emissions": 72,
      "alignment": 19
    },
    "audioLengthBucket": "lt_30s"
  },
  "characters": [
    { "startChar": 0, "endChar": 2, "startMs": 120, "endMs": 180, "confidence": 0.9912 }
  ]
}
```

On validation or alignment failure, returns `{"error": "<fixed_code>"}` with zero user content.

## Offline Unit Tests

```bash
python3 -m unittest discover -s services/subtitle-align-runpod -p "test_*.py"
```
