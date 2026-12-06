# Engineering Spec: Video Stock B-roll Upgrade & Hero AI Curated Vault (R2)

Date: 2026-12-06
Target System: Hero AI Studio Video Editor (`fetch-stock`, `broll-asset-lib`, `broll-source-quality`, `media-storage-r2`, `automix-plan`)

---

## Goal

Raise the perceived visual quality, variety, and Thai cultural relevance of **Auto Mix B-roll** without jumping straight to a $6,000–$12,000/yr Enterprise stock API (Storyblocks/Shutterstock).

Three complementary upgrades:
1. **Fix internal stock quality bottlenecks** (Smart Subject-Aware 16:9→9:16 Reframe + Pixabay resolution policy) — ฿0 provider cost.
2. **Add Coverr API + Wikimedia/NASA Video** as additional free/low-cost stock video providers.
3. **Build the Hero AI Curated B-roll Vault on Cloudflare R2** — reusable, 100%-owned, Thai-context vertical B-roll (populated using Mew's ChatGPT/Codex image workflow + optional I2V animation).

---

## Phase 1: Unlock 3–4× Better Stock Quality from Existing Pexels/Pixabay (฿0 Cost)

### 1.1 Problem in Current Code
- `src/app/api/videos/fetch-stock/route.ts` (`pickBestFile`, lines 246–260): hard-skips every landscape (`width > height`) video because blind center-crop cut off subjects. This discards ~70–80% of Pexels/Pixabay's best cinematic footage.
- `src/lib/broll-source-quality.ts` (`pickPixabayVariant`, lines 39–47): forces Pixabay `medium` (~540p) to save normalize CPU time; upscaling 540p to 1080×1920 causes visible softness/artifacts.

### 1.2 Proposed Changes
1. **Two-tier orientation selection (`pickBestFile`):**
   - **Priority 1:** Native portrait HD (`height > width`, long side `1080–1920`).
   - **Priority 2 (Smart-Crop Fallback when native portrait candidates < 3 or top relevance score < threshold):** Allow landscape HD (`1920×1080` or `1280×720`) **only** when accompanied by a valid `cropCenterX` (0.0–1.0).
2. **Subject-Aware `cropCenterX` estimation (Zero extra latency):**
   - `fetch-stock` ALREADY runs Gemini vision re-ranking on candidate thumbnails (`geminiGenerateVision`).
   - Extend the existing vision ranker JSON output per candidate from `{ index, score }` to `{ index, score, focusX }` where `focusX` is `0.0` (far left) to `1.0` (far right), default `0.5`.
   - In `downloadAndCrop` / `normalizeForRemotion` (`src/lib/broll-asset-lib.ts`), replace fixed center-crop `crop=ih*9/16:ih` with clamped focal crop:
     ```
     targetW = floor(ih * 9 / 16)
     x = clamp(round(focusX * iw - targetW / 2), 0, iw - targetW)
     vf = "crop=${targetW}:ih:${x}:0,scale=1080:1920:flags=lanczos"
     ```
3. **Pixabay Resolution Gate (`src/lib/broll-source-quality.ts`):**
   - Prefer `large` (≤1920) when `medium` long side < 720px and clip duration ≤ 20s (since we only trim 4–6s segments via `-ss / -t` **before** scaling!).
   - **Crucial speed fix:** Move `-ss` and `-t` *before* `-i` (input seeking) in `normalizeForRemotion` so FFmpeg decodes only the 5–6 seconds actually used instead of a full 30s 1080p clip — eliminating the 2.3× CPU penalty that forced 540p in the first place.
   - Rank **Pexels HD** and **Coverr HD** ahead of **Pixabay** on relevance ties.

---

## Phase 2: Additional Free / Low-Cost Stock Video Providers

### 2.1 Coverr API (`provider: "coverr"`)
- **Why:** Modern, curated cinematic aesthetic (much higher quality bar than Pixabay), native `is_vertical` metadata, includes curated loops + AI video loops in one index.
- **Endpoints:** `GET https://api.coverr.co/videos?query=...&urls=true&sort=popular`
- **Integration points:**
  - Extend `StockProvider = "pexels" | "pixabay" | "coverr" | "vault" | "wikimedia-video" | "nasa-video"` in `src/app/api/videos/fetch-stock/route.ts`.
  - Add `searchCoverr()` in `src/lib/broll-asset-lib.ts` with 24h normalized query cache in `src/lib/managed-stock.server.ts` (reusing `StockSearchCache`).
  - Add token bucket `MANAGED_STOCK_COVERR_PER_HOUR` (default `40` on Free tier; raise if upgraded to Coverr+ ~$5–$24/mo).
  - Preserve attribution metadata (`provider: "coverr"`, source URL) in search results UI.

### 2.2 Wikimedia Commons Video + NASA Video (Zero-Key Niche Providers)
- Currently wired for **Photos only** in `fetch-stock/route.ts` lines 821–826 (`WIKIMEDIA_KEYWORDS`, `NASA_KEYWORDS`).
- Add `searchWikimediaVideos()` (MediaWiki `filetype:video`, filter `mime=video/webm|video/mp4`, license whitelist `CC0|Public domain|CC-BY-4.0`, duration 4–60s, min height ≥ 720px) and `searchNasaVideos()` (`https://images-api.nasa.gov/search?media_type=video`).
- Trigger automatically for documentary, science, space, history, news, and nature keywords — zero API cost, zero rate-limit pressure on Pexels.

### 2.3 Future Paid Bridge: Vecteezy Business API
- Evaluate once monthly active paying users > 100 or Pexels/Coverr hit rate drops on niche commercial queries. Lower entry cost than Storyblocks ($6k–$12k/yr) with strong 9:16 catalog and commercial indemnification.

---

## Phase 3: Hero AI Curated B-roll Vault on Cloudflare R2

### 3.1 Why a Curated House Vault Beats Pure Stock APIs for Thailand
- Free global stock APIs have almost **zero authentic Thai visual context** (Thai faces, Bangkok offices, Thai online-seller packing, Thai street food/cafés, Thai homes, skincare/e-commerce props).
- Storing a **shared curated library on Hero AI's existing Cloudflare R2 bucket** (`src/lib/media-storage-r2.ts`) gives:
  - **฿0 per-render variable cost** (R2 has zero egress fees!)
  - **100% commercial ownership** (no third-party revocation or attribution risk)
  - **Sub-50ms search latency** (local DB/vector index, zero external API calls)
  - **Guaranteed 9:16 HD quality** (pre-normalized 1080×1920 H.264/JPEG assets)

### 3.2 R2 Storage Layout & Prisma Schema
Reuse existing `R2_BUCKET` via dedicated immutable prefix `broll-vault/`:
```
broll-vault/
  stills/<category>/<assetId>.jpg          # 1080x1920 high-res vertical still (Ken Burns / Motion ready)
  videos/<category>/<assetId>.mp4          # 1080x1920 pre-normalized 30fps H.264, 4-6s silent B-roll clip
  thumbs/<category>/<assetId>.webp         # 360x640 fast preview thumbnail
```

Proposed Prisma model (`BrollVaultAsset`):
```prisma
model BrollVaultAsset {
  id            String   @id @default(cuid())
  kind          String   // "video" | "still"
  category      String   // "thai-business" | "health-clinic" | "skincare-product" | "thai-lifestyle" | "finance-tech" | "food-cafe" | "thai-drama" | "history-culture"
  titleEn       String
  titleTh       String
  tags          String   // comma-separated bilingual search tags
  mood          String   // "bright" | "warm" | "cinematic" | "dark" | "minimal"
  r2Key         String   @unique
  thumbR2Key    String
  width         Int      @default(1080)
  height        Int      @default(1920)
  durationSec   Float?   // null for stills; 4.0-6.0 for video
  sourceModel   String   // e.g. "chatgpt-gpt-image" | "seedream-5-lite" | "ltx-2.5-i2v" | "wan-2.5-i2v"
  embeddingJson String?  // float[] from Gemini text-embedding for semantic matching
  usageCount    Int      @default(0)
  active        Boolean  @default(true)
  createdAt     DateTime @default(now())

  @@index([kind, category, active])
}
```

### 3.3 Auto Mix Integration Priority
In `fetch-stock/route.ts` when resolving `video` and `photo` slots:
1. Query **`BrollVaultAsset`** first (keyword + semantic cosine similarity ≥ 0.72, diversify so no clip repeats within the same video, round-robin least-recently-used per user).
2. If Vault has a strong semantic hit (`score ≥ 0.78`), use it directly — **0 external API calls, instant local/R2 fetch, already normalized!**
3. Otherwise blend with **Pexels HD + Coverr HD + Pixabay (smart-cropped)** so users still get infinite long-tail coverage.

### 3.4 Populating the Vault Using Mew's ChatGPT / Codex CLI Workflow
Mew noted having abundant ChatGPT / Codex CLI quota to generate assets. Important technical distinction:
- **ChatGPT / Codex CLI image generation** produces **high-aesthetic vertical 9:16 stills** (via GPT Image / OpenAI image generation).
  - **Immediate use (฿0 extra cost):** Upload directly into `broll-vault/stills/` → replaces weak Unsplash/Pixabay photos in Auto Mix's `photo` slots (`video:photo:ai = 3:2:1`) with **consistent, ultra-clean Thai editorial stills** animated with smooth Remotion Ken Burns + subtle film grain/parallax!
  - **Video Vault Upgrade (Optional Step 2):** Pick the top **150–200 best Vault stills** and run a one-time batch **Image-to-Video (I2V)** pass via `fal.ai` (`LTX-2.5 Fast` or `Wan 2.5 I2V`, 4–5s @ ~$0.18–$0.25/clip → **~฿1,000–฿1,800 one-time**) to turn them into silky 9:16 silent video B-roll loops in `broll-vault/videos/`.

#### Recommended Starter Vault Taxonomy (300 Assets = 8 Core Thai Creator Niches)
| Category | Starter Count | Example Vertical 9:16 Shots |
|---|---:|---|
| `thai-business` | 50 | Thai entrepreneur at laptop, packing parcels, modern Bangkok office, team meeting, analytics screen |
| `finance-tech` | 40 | Hand holding phone with chart/transfer, piggy bank/coins, gold bars, AI workspace, clean tech desk |
| `health-clinic` | 40 | Thai doctor/pharmacist, morning stretch, healthy Thai meal, sleeping peacefully, hydration/vitamins |
| `skincare-product` | 40 | Minimalist serum/cream textures, morning sunlight vanity, glowing skin close-up, spa stone aesthetic |
| `thai-lifestyle` | 40 | Bangkok café pour-over, BTS/city bokeh dusk, cozy condo workspace, morning routine |
| `food-cafe` | 30 | Steaming Thai street food, iced coffee swirl, clean kitchen cooking close-up |
| `thai-drama` | 30 | Emotional portraits, rainy window, bus stop twilight, warm family table |
| `history-horror-mood` | 30 | Ayutthaya temples/river sunrise, wooden house dusk, misty forest, vintage documents/desk lamp |

#### Batch Ingestion Script Plan (`scripts/vault-ingest.ts`)
1. Prepare `data/vault-prompts-v1.json` with 300 bilingual-tagged prompts (`id`, `category`, `titleTh`, `titleEn`, `tags`, `mood`, `prompt`).
2. Generate images locally into `.tmp/vault-staging/<category>/<id>.jpg` (via Codex/ChatGPT batch or fal/kie batch).
3. Run `npx tsx scripts/vault-ingest.ts --dir .tmp/vault-staging`:
   - Validates aspect ratio (9:16) & resolution (≥768×1344), upscales/normalizes to `1080×1920` JPEG + `360×640` WebP thumb.
   - Computes Gemini text embedding of `titleEn + titleTh + tags`.
   - Uploads to R2 (`broll-vault/...`) via `media-storage-r2.ts` and upserts `BrollVaultAsset` in Prisma.
   - Optional `--animate-i2v` flag runs I2V on selected hero stills and stores `.mp4` in `broll-vault/videos/`.

---

## 4. Implementation Rollout Order

| Step | Effort | Expected Impact |
|---|---|---|
| **1. Smart Crop 16:9→9:16 + FFmpeg input-seek + Pixabay HD fix** | 1–2 days | Immediate 3–4× jump in usable HD footage from existing Pexels/Pixabay |
| **2. Coverr API + Wikimedia/NASA Video** | 1–2 days | Adds fresh cinematic & documentary video pools at ฿0 |
| **3. R2 Curated B-roll Vault (Stills first via Mew's ChatGPT/Codex tokens)** | 2–3 days | Replaces generic stock photos with 300+ Thai-context editorial 9:16 visuals at ฿0/render |
| **4. One-time I2V Animation of top 150 Vault stills → Video Vault** | 1 day (~฿1,500 one-time) | Gives Hero AI an exclusive, high-end Thai 9:16 video B-roll moat |
