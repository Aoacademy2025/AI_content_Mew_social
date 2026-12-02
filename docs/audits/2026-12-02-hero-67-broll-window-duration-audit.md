# HERO-67: 30-Day Production B-Roll Window Duration Audit (`2026-11-02` to `2026-12-02`)

- **Linear Issues:** `HERO-67` (measurement & impact gate), `HERO-126` (auto B-roll `<= 4.5s` pacing cap, within-clip stock deduplication, cultural locale relevance)
- **Measurement Window:** `2026-11-02T00:00:00Z` to `2026-12-02T00:00:00Z` (30 days)
- **Data Source:** `VideoJob.outputJson.preview.config.bgVideos` (`start` / `end` in seconds) across completed root `create` jobs (`status = "done"`, excluding `broll-rerender` and `export` child jobs)
- **Privacy & Safety:** Read-only aggregate distribution metrics only. Zero customer PII, emails, account IDs, or raw user scripts are recorded in this report.

---

## 1. Executive Summary

Across **890 completed root `create` jobs** (`14,297` rendered `bgVideos` windows, `16.06` windows/job), **45.2% of all jobs** contain at least one B-roll window longer than `5.0s`, **13.1%** contain a window `>8.0s`, and **9.4%** contain a window `>12.0s` (`p95 = 8.90s`, `max = 67.43s`).

Splitting the cohort by B-roll source isolates where over-long holds occur and why:

1. **Free `stock` (`319` jobs, `4,047` windows) and `automix` (`63` jobs, `1,005` windows) are the primary pacing bottleneck:**
   - **`81.8%` of `stock` jobs** and **`88.9%` of `automix` jobs** contain at least one window `>5.0s` (`58.9%` of `stock` windows and `49.5%` of `automix` windows exceed `4.5s`).
   - `buildBrollWindows` grows each window until `endMs - startMs >= cadenceMs` (`4,000ms`), so a caption ending after the 4s mark regularly lands at `5s–9s`, a single long sentence card becomes one `8s–18s` window, and natural TTS pause smoothing stretches trailing windows up to `30.67s`.
2. **`fill-yourself` / `none` (`410` jobs, `8,363` windows) is already healthy (`>5s = 0.0%`, `max = 5.00s`):**
   - `HERO-62` (`capFillYourselfBrollWindows` at `5,000ms`) eliminated all `>5s` holds on customer-filled timelines.
3. **`hero-ai` (`98` jobs, `882` windows, `9.00` windows/job) has long holds by explicit cost contract (`p50 = 8.70s`, `p95 = 22.60s`):**
   - Customers and Render Receipt default `hero-ai` to `8` images/clip (`2 credits/image`) or explicit `targetClipCount`. Splitting `hero-ai` windows to `4.5s` at window-planning time would raise windows/job **`+172.7%`** (`9.00` -> `24.54`), multiplying paid AI image credits and violating Render Receipt disclosures.

---

## 2. 30-Day Duration Distribution by B-Roll Path

Measured from `VideoJob.outputJson.preview.config.bgVideos` (`end - start` in seconds):

| Path | Jobs | Windows | Win / Job | `p50` | `p95` | `max` | `>4.5s` | `>5s` | `>8s` | `>12s` | Jobs w/ `>5s` | Jobs w/ `>8s` | Jobs w/ `>12s` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **ALL** | `890` | `14,297` | `16.06` | `4.00s` | `8.90s` | `67.43s` | `34.0%` | `17.5%` | `5.7%` | `2.9%` | `45.2%` | `13.1%` | `9.4%` |
| **`stock`** | `319` | `4,047` | `12.69` | `4.73s` | `9.67s` | `30.67s` | `58.9%` | `40.2%` | `8.2%` | `2.1%` | **`81.8%`** | `24.8%` | `8.5%` |
| **`automix`** | `63` | `1,005` | `15.95` | `4.50s` | `7.20s` | `28.30s` | `49.5%` | `26.4%` | `2.7%` | `1.1%` | **`88.9%`** | `20.6%` | `6.3%` |
| **`hero-ai`** | `98` | `882` | `9.00` | `8.70s` | `22.60s` | `67.43s` | `76.4%` | `68.6%` | `54.2%` | `32.8%` | `86.7%` | `76.5%` | `57.1%` |
| **`fill-yourself` / `none`** | `410` | `8,363` | `20.40` | `3.28s` | `4.86s` | `5.00s` | `16.1%` | `0.0%` | `0.0%` | `0.0%` | `0.0%` | `0.0%` | `0.0%` |

---

## 3. MCP vs Web Surface Breakdown

| Surface | Jobs | Windows | Win / Job | `p50` | `p95` | `>5s` (windows) | Jobs w/ `>5s` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **`mcp`** | `76` | `512` | `6.74` | `4.70s` | `6.17s` | `34.8%` | **`75.0%`** |
| **`web`** | `814` | `13,785` | `16.93` | `3.96s` | `9.10s` | `16.8%` | **`42.4%`** |

- **`mcp` (`76` jobs, `512` windows):** `75.0%` of MCP jobs contain `>5s` windows (`34.8%` of windows `>5s`, `p50 = 4.70s`, `p95 = 6.17s`) because MCP jobs predominantly use automatic `stock` / `automix` B-roll rather than `fill-yourself`.
- **`web` (`814` jobs, `13,785` windows):** Overall `>5s` share is diluted by the `410` `fill-yourself` jobs already capped at `5.0s`; within automatic `stock` and `automix` web jobs, `>5s` incidence exceeds `80%`.

---

## 4. Cost, Quota, and Architecture Impact of `<= 4.5s` Cap (`HERO-126`)

| Path | Baseline Win / Job | Post-`4.5s` Cap Win / Job | Delta | Provider Quota & Credit Impact | Policy Decision |
| --- | ---: | ---: | ---: | --- | --- |
| **`stock`** | `12.69` | `21.18` | `+67.0%` | Zero customer credit impact. Managed Pexels/Pixabay search volume stays strictly bounded by `ManagedStockJobBudget` (`40` queries/job ceiling), 24h search cache, Pixabay-first routing, and `selectRepresentativeItems` + runner-up candidate selection under ADR 0025. | **Apply `<= 4.5s` cap** (`capAutoBrollWindows`) |
| **`automix`** | `15.95` | `24.35` | `+52.6%` | Paid AI image spend remains **100% unchanged**: `maxAiImages` (from Render Receipt / MCP quote) clamps billable AI slots via `clampAutoMixAiSlots` / `distributeAutoMixAiSlots`, while free video/photo slots absorb the tighter cuts. Unquoted legacy/admin calls without `maxAiImages` stay uncapped. | **Apply `<= 4.5s` cap** when free preset or Receipt-bounded (`maxAiImages` present) |
| **`hero-ai`** | `9.00` | `24.54` *(if split)* | `+172.7%` *(rejected)* | Splitting `hero-ai` windows to `4.5s` at planning time would multiply paid RunPod Z-Image generations (`2 credits/image`) by `2.73x` and break Render Receipt / Brand Visual beat-count contracts. | **Do NOT split** at window-planning time |
| **`fill-yourself` / `none`** | `20.40` | `20.40` | `0.0%` | Already capped at `5.00s` (`FILL_YOURSELF_MAX_WINDOW_MS = 5_000`) by `HERO-62`. | **Keep `5.0s` cap unchanged** |

---

## 5. Implementation Guardrails Derived for `HERO-126`

1. **Pacing Cap (`AUTO_BROLL_MAX_WINDOW_MS = 4_500`):**
   - `capAutoBrollWindows` splits over-long automatic `stock` / `automix` windows into whole-ms pieces `<= 4,500ms` (scaled by `cadenceMultiplier` up to `10,000ms` when a `slow` Style Pack such as `1.6x -> 7,200ms` is pinned), snapping interior cuts to caption boundaries within `±750ms` when safe and scoping each split piece's `captionStartIdx`, `captionEndIdx`, and `text` to the captions overlapping that piece.
   - Bypassed when `AUTO_BROLL_WINDOW_CAP=0`, `brollDisabled`, manual `targetClipCount` is set, `hero-ai` (`kie-image`) is active, or Brand Visual `narrativeWindows` / preflight-pinned beat plans are active.
2. **Zero Within-Clip Stock Duplication:**
   - Tightening `stock` from `12.69` to `21.18` windows/job increases the chance that adjacent or split windows share keywords or representative queries. `fetch-stock` tracks `usedCanonicalStockKeys` across all windows in a single request and pulls distinct runner-up candidates (`#2`, `#3`, ...) from already-fetched search pools at zero extra provider search cost, backed by a non-destructive `bgVideos` deduplication pass in `generate-config`.
3. **Cultural & Regional Query Relevance:**
   - `inferCulturalBrollContext` preserves explicit country/city cues (Japan, Korea, China/Taiwan/HK, Thailand, Europe/US) and applies a non-starving Asian regional preference on general Thai scripts when `brollRegionPreference` is `"auto"`, always retaining the unmodified `<baseQuery>` immediately behind the localized variant within `capManagedQueriesForKeyword`.
