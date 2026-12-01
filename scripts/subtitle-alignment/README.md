# Experimental Gemini acoustic clock

This package aligns the exact Gemini narration to its generated WAV. It is an opt-in candidate clock, **off by default**. Neither a model-confidence score nor a successful render certifies subtitle accuracy. See `docs/plans/2026-09-05-gemini-acoustic-caption-timing.md` for the release criteria.

## Model and attribution

VISTEC/AIResearch, [`airesearch/wav2vec2-large-xlsr-53-th`](https://huggingface.co/airesearch/wav2vec2-large-xlsr-53-th), revision `3155938c549b23eee16b1d4b55dcb161b7fe4bcf`, CC-BY-SA-4.0. Keep the model attribution/license with installed weights and preserve the applicable terms when distributing adaptations. Weights are downloaded separately, not included in this repository. This is a Thai model; unsupported Latin/digit spans remain explicitly approximate. The default noncommercial MMS weights from other aligner packages are not used.

The decoder uses source-indexed CTC Viterbi alignment. Twenty-second interiors have two seconds of context on each side; sample-exact convolution offsets and integer rounding prevent a chunk boundary from accumulating an offset. UTF-16 character ranges refer to the unmodified input. The decoder emits numeric timing and confidence only. It does not transcribe or rewrite the script.

## Prepare on a development/staging machine

Use Python 3.11 and a separate environment, outside the web renderer:

```sh
python3.11 -m venv /opt/heroai-subtitle-venv
/opt/heroai-subtitle-venv/bin/pip install -r scripts/subtitle-alignment/requirements.txt
/opt/heroai-subtitle-venv/bin/python scripts/subtitle-alignment/engine.py --download-model
```

The explicit preparation command downloads pinned weights. Runtime uses offline-only loading, and failure to find dependencies/weights returns to the existing rendering path. Do not install or download models during a customer request or the web build.

## Runtime controls

| Variable | Default | Meaning |
| --- | --- | --- |
| `SUBTITLE_ACOUSTIC_MODE` | `off` | `off`, `shadow` (record only), or `apply` (allow clock selection) |
| `SUBTITLE_ACOUSTIC_BACKEND` | `local` | `local` (host Python subprocess) or `runpod` (stateless RunPod Serverless GPU worker) |
| `RUNPOD_SUBTITLE_ALIGN_ENDPOINT_ID` | unset | RunPod Serverless endpoint ID when `SUBTITLE_ACOUSTIC_BACKEND=runpod` (requires `RUNPOD_API_KEY`) |
| `SUBTITLE_ACOUSTIC_RUNPOD_QUEUE_WAIT_MS` | `15000` | Maximum `IN_QUEUE` cold-start wait on RunPod before `POST /cancel/{id}` and fail-open fallback |
| `SUBTITLE_ACOUSTIC_ROLLOUT_PERCENT` | `0` | Stable per-account apply cohort (0–100); remaining accounts stay shadow |
| `SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE` | `0.9` | Verified-word share at which a partial clock may replace a remote forced alignment; parsed once at startup, clamped 0.5–1 |
| `SUBTITLE_ACOUSTIC_PYTHON` | unset | Absolute path to the prepared Python executable (`local` backend) |
| `SUBTITLE_ACOUSTIC_BUDGET_MS` | `45000` | Whole attempt budget, including lock/queue wait and model load; hard cap 170 seconds and existing verification budget |
| `SUBTITLE_ACOUSTIC_THREADS` | `2` | CPU threads (`local` backend), clamped to 1–4 |
| `SUBTITLE_ACOUSTIC_CACHE_DIR` | OS temp `heroai-subtitle-alignment` | Private cache/lock directory; use a service-owned durable directory if desired |

Gemini and Hero AI Voice (`omnivoice`) create jobs enter this path when enabled (`ElevenLabs` already ships character timestamps). Both `local` and `runpod` backends project display words through deterministic spoken-Thai CTC token expansion (`src/lib/acoustic-spoken-tokens.ts`) so numbers, percentages, currencies, units, `ๆ` repetition, English acronyms/dictionary loanwords, and silent Thai garan clusters (`◌์`) map cleanly back onto exact untouched UTF-16 `displayText` offsets. One low-priority Python child runs at a time across processes using a file lock in `local` mode; in `runpod` mode, a single-attempt `/run` + `/status/{id}` request cancels and fails open if cold-start queue wait exceeds `SUBTITLE_ACOUSTIC_RUNPOD_QUEUE_WAIT_MS`. There is no retry or provider TTS regeneration. Cache entries are keyed by audio content, exact text, spoken-normalizer version, model revision and algorithm version; they contain hashes and numeric timing, never raw scripts or audio. A changed WAV cannot reuse the previous timing. Cache hits are revalidated and expire after seven days. A bounded periodic sweep removes only expired entries owned by this cache.

`apply` can replace an estimated clock with a partial acoustic clock; unsupported/weak words are bounded by verified neighbours and labelled in `uncertainRanges`. Their cards are merged into phrases using original text slices. A partial result preserves existing fully aligned timing unless it verified at least `SUBTITLE_ACOUSTIC_MIN_VERIFIED_SHARE` of the words, or every uncertain range is exactly one Thai repetition mark (ๆ), bounded by verified words within 1.5 seconds. Either qualification may replace remote forced alignment in apply mode — a remote alignment carries no acoustic evidence of its own and has rendered production clips seconds early while reporting itself aligned; provider-supplied alignment (ElevenLabs) and upload transcription remain protected. Every selected partial clock records `partial_forced_alignment` and retains warning status through export. Complete local alignment may replace one only under `apply`. Partial clocks retain warning-quality provenance. No local error stops rendering.

Every projection — shadow included — also records `disagreementMaxMs` and `disagreementMedianMs`: how far the clock that was already rendering sat from the acoustic one, over verified words only, reported on `subtitle_acoustic_done` and persisted in the evidence.

The preview persists the chosen captions, words and `verification.acoustic`. Export keeps the saved track, makes zero new alignment calls, and records original identity as `sourceAcoustic`; that identity is **not** a claim that a creator-edited export was newly acoustically verified.

## Verification and private benchmark

```sh
npm run verify:acoustic-subtitle-clock
python scripts/subtitle-alignment/test_engine.py
python scripts/subtitle-alignment/test_prepare_long_fixtures.py
python scripts/subtitle-alignment/test_long_benchmark.py
npm run verify:subtitle-audio-sync
npx tsx scripts/subtitle-alignment/benchmark.ts /private/path/corpus.json /private/path/clocks-and-references /private/path/report.json
```

The benchmark manifest is an array of `{id, text, timing}` (private). Per ID, `<id>-clock.json` contains the engine's numeric result and `<id>-references.json` contains `{boundaries:[{startChar,baselineMs,referenceMs,labelSource}]}`. `labelSource` distinguishes `human-reviewed` from an automatic screening reference. Keep manifests/media/ASR transcripts outside git and restrict their directory to the operator. Reports contain numeric evidence only; the harness always identifies qualification as pending because load and final-export verification are external to it.

Python algorithm tests use NumPy without loading a model. Node integration tests exercise real process termination/cache behavior with a local stub, and the actual orchestrator tests verify off/shadow/apply/partial/export behavior. Neither substitutes for the actual-audio benchmark.

### Bounded long-audio experiment

`long_benchmark.py` invokes this package's real `engine.py`, forces Hugging Face and Transformers offline, applies a per-process deadline, samples child RSS, and records phase timings plus output duration, coverage, monotonicity and known-boundary drift. It never downloads a model. Prepare the exact pinned revision separately with the command above, then point `HF_HOME` at that immutable cache.

On macOS, an installed Thai `Kanya` voice can create a noncustomer fixture set with one short case and approximately 120, 200, 270 and 300-second cases:

```sh
python scripts/subtitle-alignment/prepare_long_fixtures.py /private/path/hero-acoustic-fixtures
HF_HOME=/private/path/hf-cache \
HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 \
/private/path/venv/bin/python scripts/subtitle-alignment/long_benchmark.py \
  /private/path/hero-acoustic-fixtures/manifest.json \
  /private/path/report.json \
  --python /private/path/venv/bin/python \
  --cache-dir /private/path/worker-cache \
  --deadline-ms 60000 --threads 2
```

For another offline source, supply a JSON array of `{id,audioPath,text,expectedDurationMs,boundaries:[{startChar,referenceMs}]}`. Keep the manifest and media outside git. The generated repeated-speech boundaries can detect cumulative timestamp drift, but synthetic speech is not human-reviewed Thai timing evidence. A successful run is operational evidence only; it does not qualify a clock for production or justify changing the existing 60-second production budget. Evaluate alternate chunking only after this real-engine loop reproduces a failing long-input mechanism.

## Activation and rollback

Do not activate from the smoke-test result alone. Complete a held-out human-reviewed timing set and measure cold/warm latency, RSS and render contention on deployment hardware. Run shadow first, inspect unavailable/timeout/partial rates, then apply to a bounded cohort. Application uses a stable hashed account cohort, default 0%; start with an explicitly configured small percentage after qualification and increase only after reviewing both quality and operational metrics. Revert `SUBTITLE_ACOUSTIC_MODE=off` to restore future jobs' current clock selection; saved customer projects are not rewritten. Never automatically repair or overwrite old edited captions.
