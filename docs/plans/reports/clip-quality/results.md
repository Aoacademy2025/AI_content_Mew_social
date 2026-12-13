# HERO Studio clip quality verification

Local integration on 13 December 2026. Base ebf2848e. Runtime reviewed and built at b69d771d. Commit 61d0b376 updates only a verification assertion for a fixture without support and telemetry tables. No production changes or live data collection.

## Scope and proof

- Daily audit. The diagnostic score now requires usable evidence. Queue, processing, and end-to-end durations have separate coverage and sample counts. Jobs longer than an hour stay in the sample. An unavailable measurement remains unknown. Valid observed zeros remain zero. Evidence-v2 assigns 30% each to audio configuration and typography, 25% to B-roll and 15% to speed. Feature usage is reported separately. Score change across old and new methods is intentionally unavailable. The live 95% coverage target and SSH wrapper compatibility are unverified.
- Subtitle timing. Decoded audio and actual burned pixels in a 3 s synthetic clip gave three absolute onset differences of 66.6 ms. The test detected a 250 ms negative control. No production clock change. A 90-point live sync target and final speech alignment on longer provider clips are unmeasured.
- Render. One render can reuse an identical blank background of equal frame length. Stage diagnostics report remote and acoustic alignment separately, preserve queue times and exclude ambiguous evidence. Upload and independent B-roll processing remain unknown when uninstrumented.
- HERO-181. An explicit action after V2 export opens a separate authorized editable draft. Duplicate clicks converge. Archived projects are preserved. Only reusable choices carry forward. Unavailable settings trigger Thai notices. No generated content or old script is copied. The local cohort report excludes re-exports of the source. Payer eligibility is evaluated at report time. Live pilot and provider checks have not run.

## Synthetic render benchmark

Cold cache, 1080 × 1920, 30 fps, 2 s windows. All decoded picture and audio hashes matched. The sparse tests used three runs per version. For the filled control, sequential runs under load were noisy (10,690 vs 12,718 ms), so the comparison below used four interleaved runs per version in ABBA BAAB order.

| Active / total windows | Median before (ms) | Median after (ms) | Elapsed change |
|---|---:|---:|---:|
| 2 / 8 | 2,069 | 1,274 | −38.4% |
| 2 / 12 | 2,427 | 1,556 | −35.9% |
| 2 / 20 | 3,504 | 1,463 | −58.2% |
| 8 / 8 | 4,569.5 | 4,842.5 | +6.0% |

Only one fixture met the 40% target. There is no evidence for a general speedup on fully populated timelines or production workloads.

## Verification

Build and typecheck exited 0. The app generated 210 pages. The first integrated harness exited 1. The subtitle fixture needed a disposable SQLite schema, and the style-only fixture still required a numeric score with missing evidence. Both reruns exited 0 (49 subtitle and 84 style checks). All four task reviews and whole-branch correctness review passed. Shell lint still exits 1 on the same three existing React hook/ref errors and four warnings as the baseline. Other scoped lint exited 0.

## Final privacy correction

The security review reproduced an uploaded file path surviving in freeform visual notes. Commit eb6c5dae reconstructs the eligible visual format, current catalog choices and validated HEX palette. It drops project notes, source stock queries, freeform recipe text and unknown fields. An omitted setting gets a Thai notice. This deliberately excludes freeform notes even when the individual note has no media path. Existing source and archived projects are unchanged. The persisted negative case failed before correction and passed afterward. The final local runs of the draft, brand pin, recovery, real hook, style and subtitle tests exited 0.

The complete application was built again at eb6c5dae after the privacy correction. Build, project typecheck, targeted lint, whitespace and all focused reruns exited 0.

Independent security recheck passed at eb6c5dae. The correction applies on creation. It does not rewrite existing drafts. Reopening an existing draft does not repeat the visual-omission notice. Provider-side voice availability is checked later by the normal editor flow. The six rendered viewport checks used an isolated success component with synthetic media and dashboard constraints, without a live sign-in.
