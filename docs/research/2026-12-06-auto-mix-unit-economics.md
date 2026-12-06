# Auto Mix AI Image Upgrade — Unit Economics & Margin Analysis

Date: 2026-12-06
Scope: Grounded in Hero AI Studio live code constants (`src/lib/plan-config.ts`, `src/lib/plan-limits.ts`, `src/lib/credit-costs.ts`, `src/lib/credits.ts`, `src/lib/cost-rates.ts`, `src/lib/runpod-image-cost.ts`, `src/lib/automix-plan.ts`).

---

## 1. Current Baseline Constants (from Codebase)

| Parameter | PRO | BUSINESS | Source |
|---|---:|---:|---|
| Monthly list price | ฿599 / mo | ฿990 / mo | `src/lib/plan-config.ts` |
| Annual price (10 months billed) | ฿5,990 / yr (฿499.17 / mo eff.) | ฿9,900 / yr (฿825.00 / mo eff.) | `src/lib/pricing-display.ts` |
| Monthly render minutes limit | 80 min | 150 min | `src/lib/plan-limits.ts` |
| Monthly credit grant (`MONTHLY_GRANT`) | 50 cr (= 25 AI images @ 2cr) | 150 cr (= 75 AI images @ 2cr) | `src/lib/credit-costs.ts` |
| Gemini TTS render COGS | ฿0.70 / min | ฿0.70 / min | `src/lib/cost-rates.ts` |
| Fixed monthly infra | ฿2,600 / mo (shared) | ฿2,600 / mo (shared) | `src/lib/cost-rates.ts` |
| FX assumption (cost-safety policy) | ฿36 / USD | ฿36 / USD | `src/lib/ai-image-cost-policy.ts` |

### Credit Pack Effective Revenue per Credit
From `src/lib/credits.ts`:
- **Starter** (฿199 / 200 cr) → **฿0.995 / cr** → 2cr image = **฿1.99** rev | 3cr image = **฿2.99** rev
- **Popular** (฿499 / 540 cr) → **฿0.924 / cr** → 2cr image = **฿1.85** rev | 3cr image = **฿2.77** rev
- **Pro Pack** (฿999 / 1,150 cr) → **฿0.869 / cr** → 2cr image = **฿1.74** rev | 3cr image = **฿2.61** rev

> **Policy guardrails in codebase:**
> - `DEFAULT_RUNPOD_IMAGE_COST_TARGET_BAHT = ฿0.90 / image` ($0.025)
> - `DEFAULT_RUNPOD_IMAGE_COST_HARD_LIMIT_BAHT = ฿1.08 / image` ($0.030)
> - `DEFAULT_AI_IMAGE_MIN_GROSS_MARGIN_BPS = 3,000` (30% minimum gross margin on retail credit price → max COGS for a 2cr image is **฿1.40**, and for a 3cr image is **฿2.10**).

---

## 2. Candidate Image Model COGS & Standalone Credit Margin

Assuming **฿36 / USD** and **1K / 9:16 (~1 MP)** output:

| Model | Route / License | Est. COGS (USD) | Est. COGS (฿) | Margin @ 2cr (฿2.00 list) | Margin @ 2cr (Pro Pack ฿1.74) | Margin @ 3cr (฿3.00 list) | Passes Current Target (≤฿0.90)? |
|---|---|---:|---:|---:|---:|---:|---|
| **Z-Image Turbo** *(Baseline)* | RunPod Custom / Public (Apache-2.0) | $0.0052 | **฿0.19** | 90.5% | 89.1% | 93.7% | ✅ Yes |
| **FLUX.2 Klein 4B** | RunPod Custom / fal (Apache-2.0) | $0.009 | **฿0.32** | 84.0% | 81.6% | 89.3% | ✅ Yes |
| **ERNIE-Image-Turbo** | fal / RunPod Custom (Apache-2.0) | $0.010 | **฿0.36** | 82.0% | 79.3% | 88.0% | ✅ Yes |
| **Qwen-Image (2512)** | RunPod Public (Apache-2.0) | $0.020 | **฿0.72** | 64.0% | 58.6% | 76.0% | ✅ Yes |
| **Nano Banana 2 Lite / Flash** | kie.ai (~4 kie cr) / direct | $0.020 | **฿0.72** | 64.0% | 58.6% | 76.0% | ✅ Yes |
| **Seedream 4.0 T2I** | RunPod Public | $0.027 | **฿0.97** | 51.5% | 44.3% | 67.7% | ⚠️ Warning (>฿0.90, <฿1.08) |
| **GPT Image 2 (1K)** | kie.ai (existing) | $0.030 | **฿1.08** | 46.0% | 37.9% | 64.0% | ⚠️ Hard Limit @ 2cr / ✅ Safe @ 3cr |
| **Seedream 5.0 Lite** | fal.ai (native 2K) | $0.035 | **฿1.26** | 37.0% | 27.6% | 58.0% | ❌ Too high for 2cr / ✅ Strong @ 3cr |
| **Nano Banana 2 (1K)** | kie.ai ($0.04) / fal ($0.08) | $0.040–$0.080 | **฿1.44–฿2.88** | ❌ Negative on fal | ❌ | 52.0% (kie) | ❌ Premium 3–4cr tier only |

---

## 3. Impact on PRO & BUSINESS Subscription Gross Margin

### Scenario A — Typical Active Creator (~50% render-minute utilization, 100% monthly credit grant used)
- **PRO (฿599/mo):** 40 min TTS (฿28.00) + 25 AI images (using all 50 granted credits)
- **BUSINESS (฿990/mo):** 75 min TTS (฿52.50) + 75 AI images (using all 150 granted credits)

| Image Model (COGS/img) | PRO Variable COGS | PRO Gross Profit | PRO Gross Margin | BUSINESS Variable COGS | BUSINESS Gross Profit | BUSINESS Gross Margin |
|---|---:|---:|---:|---:|---:|---:|
| **Z-Image Turbo (฿0.19)** | ฿32.75 | ฿566.25 | **94.5%** | ฿66.75 | ฿923.25 | **93.3%** |
| **FLUX.2 Klein 4B (฿0.32)** | ฿36.00 | ฿563.00 | **94.0%** | ฿76.50 | ฿913.50 | **92.3%** |
| **ERNIE-Image-Turbo (฿0.36)** | ฿37.00 | ฿562.00 | **93.8%** | ฿79.50 | ฿910.50 | **92.0%** |
| **Qwen / Nano Lite (฿0.72)** | ฿46.00 | ฿553.00 | **92.3%** | ฿106.50 | ฿883.50 | **89.2%** |
| **Seedream 4.0 (฿0.97)** | ฿52.25 | ฿546.75 | **91.3%** | ฿125.25 | ฿864.75 | **87.3%** |
| **Seedream 5.0 Lite fal (฿1.26)** | ฿59.50 | ฿539.50 | **90.1%** | ฿147.00 | ฿843.00 | **85.2%** |

### Scenario B — Worst-Case Power User (100% render minutes + 100% monthly credit grant, Annual discounted rate)
- **PRO Annual (฿499.17/mo eff.):** 80 min TTS (฿56.00) + 25 AI images
- **BUSINESS Annual (฿825.00/mo eff.):** 150 min TTS (฿105.00) + 75 AI images

| Image Model (COGS/img) | PRO Annual COGS | PRO Annual Margin | BUSINESS Annual COGS | BUSINESS Annual Margin | Break-even Subs (at PRO Annual worst-case, ฿2,600 infra) |
|---|---:|---:|---:|---:|---:|
| **Z-Image Turbo (฿0.19)** | ฿60.75 | **87.8%** | ฿119.25 | **85.5%** | 6 subs |
| **FLUX.2 Klein 4B (฿0.32)** | ฿64.00 | **87.2%** | ฿129.00 | **84.4%** | 6 subs |
| **ERNIE-Image-Turbo (฿0.36)** | ฿65.00 | **87.0%** | ฿132.00 | **84.0%** | 6 subs |
| **Qwen / Nano Lite (฿0.72)** | ฿74.00 | **85.2%** | ฿159.00 | **80.7%** | 7 subs |
| **Seedream 4.0 (฿0.97)** | ฿80.25 | **83.9%** | ฿177.75 | **78.5%** | 7 subs |
| **Seedream 5.0 Lite fal (฿1.26)** | ฿87.50 | **82.5%** | ฿199.50 | **75.8%** | 7 subs |

---

## 4. Per-Video Auto Mix Cost Delta (1-Minute Clip, ~12–18 B-roll Slots)

Default Auto Mix weights: `video : photo : ai = 3 : 2 : 1` → **2–4 AI images per 1-minute clip**.

| Upgrade Option | AI Image Cost (4 imgs/clip) | Delta vs Z-Image | Optional 1× Hook I2V (4s Seedance Lite/LTX-2.5) | Total B-roll COGS / Clip |
|---|---:|---:|---:|---:|
| Current (`Z-Image Turbo`) | ฿0.76 | — | ฿0 | **฿0.76** |
| Budget Upgrade (`FLUX.2 Klein 4B` / `ERNIE Turbo`) | ฿1.28 – ฿1.44 | +฿0.52 – ฿0.68 | ฿0 | **฿1.28 – ฿1.44** |
| Sweet Spot (`Qwen-Image` / `Nano Lite` @ ฿0.72) | ฿2.88 | +฿2.12 | ฿0 | **฿2.88** |
| Premium (`Seedream 5.0 Lite fal` @ ฿1.26) | ฿5.04 | +฿4.28 | ฿0 | **฿5.04** |
| Sweet Spot + 1× AI Motion Hook (3–4s I2V) | ฿2.88 | +฿2.12 | +฿5.50 | **฿8.38** |

---

## 5. Key Financial Takeaways & Pricing Architecture Recommendation

1. **Moving off Z-Image Turbo barely dents subscription margins.** Even in the **worst-case Annual Business power user** burning 100% of 150 minutes AND 100% of 75 granted images, upgrading from ฿0.19 → **฿0.72/image** only shifts Gross Margin from **85.5% → 80.7%** (still >80% software-grade margin!).
2. **Watch the Credit Pack floor (`฿0.869/cr` on Pro Pack):**
   - At **2 credits/image**, effective net revenue on a Pro Pack buyer is **฿1.74/image** (minus ~3.5% Stripe fee ≈ **฿1.68 net**).
   - Therefore, any model set to **2 credits/image** should strictly stay **≤ ฿0.75–฿0.90 COGS** (keeping ≥48–55% net margin even on heavy top-up pack buyers).
   - Models in the **฿1.08–฿1.44 COGS** band (`Seedream 5.0 Lite`, `GPT Image 2`, `Nano Banana 2`) belong cleanly in a **3 credits/image** tier (net rev ฿2.52 on Pro Pack → **43–57% net margin**).
3. **Recommended 2-Tier Model Lineup for Auto Mix:**
   - **Standard Auto Mix (2 cr/รูป — Default):** Winner of the **฿0.32–฿0.72** band (`FLUX.2 Klein 4B` / `ERNIE-Image-Turbo` self-hosted on RunPod or `Qwen-Image` / `Nano Lite` API).
   - **Pro / Cinematic Auto Mix (3 cr/รูป — Opt-in / Business toggle):** `Seedream 5.0 Lite` (native 2K!) or `GPT Image 2 (1K)` or `Nano Banana 2`.
4. **R2 House B-roll Vault ROI:**
   - Populating **500 curated Thai vertical clips/stills** via Mew's ChatGPT/Codex image tokens (฿0 incremental image cost) + optional I2V animation (~฿3,000–฿4,500 one-time if animating 200 hero clips) amortizes to **<฿0.05/clip** after just 1,000 renders across all users, while directly raising the perceived quality of FREE and PRO clips alike.
