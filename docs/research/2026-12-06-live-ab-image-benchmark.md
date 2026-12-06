# Live Blind A/B Image Benchmark — Hero AI Thai Scenes (2026-12-06)

Ran **6 canonical Thai Hero AI scenes** (derived from `benchmarks/brand-treatment-v1.json`) × **5 models** = **30 live 9:16 images** on `fal.ai` using Hero AI's single-frame artwork prompt contract.

Raw images, thumbnails, JSON telemetry, and interactive Blind/Reveal board:
- [ab-board.html](file:///Users/mewsocialmacmini/projects/AI_content_Mew_social/artifacts/ab-image-benchmark-2026-12-06/ab-board.html)
- [results.json](file:///Users/mewsocialmacmini/projects/AI_content_Mew_social/artifacts/ab-image-benchmark-2026-12-06/results.json)

---

## Live Operational Discovery

- **`fal-ai/ernie-image/turbo` returned `HTTP 410` ("This endpoint is deprecated and no longer available")** during live execution on 2026-12-06. It was replaced in the live run with **`fal-ai/qwen-image-2512`** (Apache-2.0, $0.02/img = ฿0.72).

---

## Measured Telemetry & Visual Evaluation (6/6 Scenes)

| Blind ID | Model | License / Route | Cost / Image (฿36/USD) | Latency p50 (min–max) | Visual Audit Highlights (6 Thai Scenes) |
|---|---|---|---:|---:|---|
| **A** | **Qwen-Image-2512** | Apache-2.0 (fal / RunPod Pub / self-host) | $0.020 (**฿0.72**) | **8.9s** (8.2–8.9s) | **Overall #1 Winner.** Best Thai faces/expressions, commercial skincare lighting, authentic Thai bus-stop drama, grand Ayutthaya river scene, exact 1-lantern rural Thai house horror. 6/6 single-frame pass, zero hallucinated text/props. |
| **D** | **Seedream 5.0 Lite** | Commercial API (ByteDance, native 2K) | $0.035 (**฿1.26**) | **32.3s** (28.9–33.8s) | **Visual #2.** Rich cinematic lighting and atmosphere (especially drama, Ayutthaya, horror), but **~3.6× slower** than Qwen and above 2cr COGS target. Best reserved for opt-in 3cr Pro tier. |
| **E** | **FLUX.2 Klein 4B** | Apache-2.0 (fal / self-host) | $0.009 (**฿0.32**) | **0.9s** (0.8–1.7s) | **Speed & Budget King.** Sub-second generation! Strong on product/skincare and moody lighting, but missed period accuracy on Ayutthaya (modern roofed tour boat) and slightly stiffer Thai portraits. Great ultra-fast/budget fallback. |
| **B** | **Nano Banana 2 (1K)** | Commercial API (Google) | $0.04–$0.08 (**฿1.44–฿2.88**) | **11.6s** (9.9–13.0s) | Realistic portraits & product, **but failed single-frame contract on Scene 5 (Ayutthaya → 3-panel collage)** and inserted unrequested Thai roof signage on Scene 4. Too expensive for default Auto Mix. |
| **C** | **Z-Image Turbo** *(Baseline)* | Apache-2.0 (RunPod Custom/Pub) | $0.005 (**฿0.18–฿0.19**) | **3.4s** (1.4–8.4s) | Confirmed why quality felt low: flatter lighting on portraits, weaker Ayutthaya detail, and **failed object-count/scene accuracy on Scene 6 (generated 2 oil lamps instead of 1, missed raised wooden house threshold)**. |

---

## Final Recommendation

1. **Promote `Qwen-Image-2512` to Hero AI Auto Mix Default (keep 2 credits/image):**
   - Immediate step-change in visual quality across all 6 Thai genres.
   - At **฿0.72/image** ($0.02 on RunPod Public or fal), stays comfortably under the **฿0.90 target** (`DEFAULT_RUNPOD_IMAGE_COST_TARGET_BAHT`) and keeps PRO/BUSINESS Gross Margin at **89–92%** (and 2cr standalone margin at **64%**).
   - Consistent **~8.9s** latency and **Apache-2.0** license (giving a clear self-host RunPod path later if volume justifies cutting COGS below ฿0.50).
2. **Keep `FLUX.2 Klein 4B` (฿0.32, ~0.9s, Apache-2.0) as Fast/Draft or High-Volume Fallback** (especially strong for product/lifestyle stills).
3. **Offer `Seedream 5.0 Lite` (฿1.26) alongside `GPT Image 2` (฿1.08) as the 3-credit "Pro / Cinematic" option** for single-scene regenerations or Business users who don't mind waiting ~30s for 2K cinematic output.
