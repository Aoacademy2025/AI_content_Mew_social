# HERO Studio — reliable clip measurements, delivery and next episode

## Goal and architecture
Implement the four approved recommendations as separate reviewable changes. Start with the daily report. Keep the subtitle and render experiments independent, on the same baseline. The editor path consumes only reusable current settings. See CONTEXT.md (Editor phases, Caption, Brand Profile, Style Snapshot), ADRs 0056, 0068 and 0069.

## Global Constraints
Zero PII. Synthetic fixtures and local tooling only. No production SSH, customer content, external generation, credit use, messaging, Linear mutations, merge or deploy. Preserve existing choices, output quality and fail-open behavior. No new dependencies. Each task owns its own worktree. Tests first, reproduce before fixing. No credentials or media in commits.

## Assurance and Budget
- Profile: high-assurance for cross-account isolation. Risk: high for 4, medium for 1–3.
- Automatic fix rounds per task: 5 maximum. Maximum subagent runs: 24.
- Concurrency: fill only live harness slots. Usage checkpoints before execution, after waves and before final gate.

## Execution Directive
| # | Task | Agent | Mode | Blocked by | Review gates |
|---|---|---|---|---|---|
| 1 | Daily evidence | mew-worker | subagent | — | tests, code review |
| 2 | Subtitle evidence and timing | mew-worker-heavy | subagent | — | tests, code review |
| 3 | Render timing and measured improvement | mew-worker-heavy | subagent | — | benchmark, tests, code review |
| 4 | HERO-181 follow-up draft | mew-worker-heavy | subagent | — | tests, mobile, code and security review |

### 1. Daily evidence
- [x] Extend src/lib/ops-clip-quality-audit.ts, scripts/ops-daily-clip-quality-audit.ts and scripts/verify-hero-151-daily-quality-audit.ts. Reproduce the missing latency / perfect score and examine the job timestamp path including mixed formats, long durations, team/test exclusions and actual sample denominators. Report valid coverage vs 95%, queue and processing separately, create vs export. Keep old trends readable. Missing data must be explicit throughout. A speed score based on incomplete data cannot look like verified speed.
- [x] Label clock differences as diagnostics, exclude them from claims of measured final drift. Separate feature usage from visual quality. Surface preview to export in 24h and new distinct projects in 7d where eligible, reuse scripts/hero-177-opening-outcomes.sql logic with mature cohorts. Absent evidence is unknown. Keep raw text, ids and sensitive parameters out of reports. Provide a reproducible offline test.

### 2. Subtitle evidence and timing
- [x] Inspect src/lib/mcp/orchestrator.ts, subtitle timing selection and scripts/verify-export-audio-sync.ts, verify-hero-155-subtitle-sync.ts. Extend the real offline media check for burned subtitle visibility and decoded audio onsets at start/middle/end, include a known drift negative control. Separate provider and duration groups, report absolute median, tail, samples and unknowns. Avoid claiming synthetic probes measure production speech.
- [x] Correct any reproducible mistiming with a regression, preserve ADR 0056. Avoid an unsupported change to clock choice. No extra provider calls. Own subtitle tests and runtime only, leave the daily report and general renderer to 1 and 3.

### 3. Render timing and measured improvement
- [x] Trace queue, TTS, alignment, B-roll fetch/processing, render, upload using existing server timing where available. Provide an offline aggregate diagnostic with stage sample counts, avoid counting concurrent work twice. Missing stages stay unknown. Keep out of daily report, subtitle selection and editor files.
- [x] Benchmark a real local slow path using representative synthetic media before/after, target 40% reduction, same quality. Reproduce and optimize a measured bottleneck only, preserve output, latency budget, resource caps, cancellations and cleanup. Test regression and parity. Record parameters, repetitions, wall times, tail and limitations.

### 4. HERO-181 follow-up draft
- [x] Entry selected in the approved proposal: after successful Export on desktop and mobile in video-editor. Add “สร้างคลิปตอนต่อไป” alongside existing actions. Compare with blank and open-original paths. Start a separate editable empty draft on explicit action. No source mutation or repeated-click duplication. Reuse authorized voice, style/template, art direction, captions, brand, BGM/SFX and B-roll preferences with current entitlement checks and Thai fallback notice. No copying text, asset URLs, uploads, media, IDs of jobs, secrets, or account-private assets. No generation or spend. Respect active session, ownership and changed entitlements. Test synthetic projects, mobile and desktop.
- [x] Add local aggregate outcome measurement with distinct payer new-project completions in 24h, 7d and 30d, separate preview-to-export 24h and MAPC. Exclude original re-exports, immature cohorts and internal users. No outreach. Pilot rollout remains a separate production decision.

## Acceptance Criteria
- [x] Regressions fail first, then pass. Scoped tests, typecheck and build verified. Reports include commands, exit codes, limitations and rollback.
- [x] Report missing data accurately. Targets: at least 95% valid timing coverage, sync ≥90 with final median ≤120ms, render 40% faster. Report unmet or unobservable targets explicitly. Never infer live gains from lab results.
- [x] No customer identifiers, lost projects, silent paid calls or unsupported performance claims. Independent task review and final correctness and security review before release.

## Out of scope
Live rollout, pilot selection, messaging, paid media, changes to Motion art direction, catalog, dictionary or the other thread's work.

## Status
approved: 2026-12-13 (four-item proposal approved in chat) | executed: 2026-12-13 | delivered: locally 2026-12-13. See [verification results](reports/clip-quality/results.md). Live targets remain unverified.
