# Template fidelity pilot · 12–13 December 2026 ICT

## Review protocol

Compare the published example and two revisions on the same script, at 375 px wide. First watch muted, then with sound at normal speed. Hide revision order for scoring. Use one original brief per row and a new file for each revision. The scripts below exercise inserts offline. A complete assessment also needs ordinary create runs including the voice, footage, headline, captions and final encode. Use a missing score for any unobserved dimension.

```sh
npx --no-install tsx scripts/verify-hero-184-style-pilot.ts
npx --no-install tsx scripts/style-pilot.ts > reviews.json
npx --no-install tsx scripts/style-pilot.ts reviews.json
```

Record points in the following order. Give full credit for fidelity across the whole clip, half for a visible lapse, zero if the dimension fails throughout. Record the worst timecode and reason next to each score in the review file. Mark critical for invented claims, sample copy, clipping, hidden facts or overlay collisions.

| Points | Test |
| ---: | --- |
| 25 | Does the new script retain the promised style and visual hierarchy? |
| 20 | Does each visual illustrate what is being said? |
| 15 | Does motion reveal information without implying a false trend? |
| 15 | Do palette, light, subject and typography survive each cut? |
| 15 | Is each key fact readable once on a phone, including long Thai words and mixed units? |
| 10 | Is there time to read each beat and is it synchronized with narration and music? |

Proposed per-style release bar is a mean of at least 85, at least nine scores of 85 or higher out of ten and no critical defects. The command returns 0 for pass, 1 for failure and 2 for pending. Repeated, missing, invalid and unscored rows prevent approval. The synthetic smoke run draws 150 frames. No human scores or production effect are claimed.

## Catalog findings

Reviewed six sampled frames per public preview, with approximate playback ranges in seconds. These are observations of the published assets, not customer prevalence. Confirm details in the full clip before changing a listing. HERO-168 covers recovery and footage gaps. HERO-180 covers phone size. HERO-185 covers transitions to inserts.

| Slug | Seconds | Observation and reproduction check |
| --- | --- | --- |
| clip-news-fast | 6–9 | Courier ending also used by listicle. Check whether the package belongs in the story. |
| clip-thai-ghost | 0–9 | Dark house and small warm lights. Avoid a bright full-frame insert. |
| clip-pixza-bio-shop-promo | 0–13 | Orange mascot and specific interface need assets beyond a Bento verdict. |
| clip-creator-cutaway-painpoint | 0–14 | Café to presenter. Preserve the cut back to the speaker. |
| clip-walking-neighborhood-tour | 0–14 | Recognizable walk. Stock shots require the same neighborhood. |
| clip-split-screen-news-take | 0–14 | Phone and speaker alternate. Confirm the advertised split in the full timeline. |
| clip-technician-3-tips-authority | 0–14 | Hands and air filter must show the actual step. |
| clip-listicle-fast | 3–9 | Compact steps and reused courier closing. Check text size and ending relevance. |
| clip-heritage-streetfood-story | 0–14 | Place, hands and pastry reveal. Preserve the same dish across all shots. |
| clip-true-crime | 3–6 | Evidence pins have tiny labels. Test on a phone. |
| clip-comic-story | 3–9 | Small chat text followed by a café. Check character continuity. |
| clip-health-simple | 3–6 | Mint checklist interrupts live footage. Retain the mint ink and give labels room. |
| clip-avatar-expert-bento | 3–6 | Ring marked 3×. Require a stated number and unit. |
| clip-faceless-doodle-explainer | 3–9 | Cream list and comparison. Small labels compete with the caption. |
| clip-3d-diorama-world-history | 0–4 | Early header crowds the historical scene. Check safe zones. |
| clip-3d-diorama-ancient-mystery | 3–6 | Timeline between ruins and chamber. Use only dates present in the narration. |
| clip-2d-chronicle-legend | 3–6 | Paper timeline between illustrated scenes. Match the warm ink and framing. |
| clip-2d-biography-turning-point | 3–6 | Versus board has small text. Check the contrast is in the story. |
| clip-tiktok-affiliate-unboxing | 3–6 | Dense 50% verdict. Show what the percentage refers to. |
| clip-value-vs-price-battle | 6–9 | Sunset after steps loses product context. Check the last shot. |
| clip-podcast-dual-cutaway | 3–6 | Paper quote interrupting conversation. Verify the quote and return to the speaker. |
| clip-ai-news-60s-radar | 3–6 | Dense list competes with a number. Separate reveals. |
| clip-salaryman-wealth-formula | 3–6 | 15% between financial imagery. Verify the period and reference value. |
| clip-2d-myth-folklore-twist | 3–6 | Evidence-style card interrupts candlelit folklore. Carry the warm low light. |
| motion-doodle-hook-character | 0–5 | Clock beside character. Use only for a time-related hook. |
| motion-doodle-before-after-split | 0–5 | Small split with red cross. Avoid adding a judgment to neutral comparisons. |
| motion-cue-step-checklist | 0–5 | Desk and checklist. Reduce label density. |
| motion-hyperframe-kinetic-stat | 0–5 | Animated bar lengths can imply invented magnitudes. |
| motion-paper-headline-highlighter | 0–5 | Layered highlighter. Keep one main phrase. |
| motion-paper-evidence-dossier | 0–5 | Dossier lines can imply data. Remove unsupported trends. |
| motion-chat-notification-stack | 0–5 | Small green messages. Test phone contrast. |
| motion-bento-glass-metrics | 0–5 | Bright 4× ring. Preserve only supported units and palette. |
| insert-stat-card-pop | 0–4.4 | 340% layered over phone. Verify the source number. |
| insert-headline-viral-hook | 0–4.4 | Skyline and large hook. Keep the headline area free. |
| insert-subtitle-karaoke-box | 0–4.4 | Strong tea-scene caption contrast. Check with light backgrounds. |
| motion-bento-affiliate-verdict | 0–5 | Late price reveal. Validate original and final price and reading time. |
| motion-chat-customer-social-proof | 0–5 | Staged chat. Never imply a real testimonial from example copy. |

## Measurement after a separately approved rollout

Use the applied version and first eligible project per creator per style in the cohort. Exclude staff, tests and retries. Segment by source, style and new versus returning creators. Require a complete observation window. Compare the same windows against the pre-change baseline and report sample sizes. Do not log scripts, media URLs, filenames or customer identifiers in review notes.

* Apply to export is the share of applied projects with a successful export within seven days.
* First-preview acceptance is the share of first previews exported within seven days without regeneration or replacement. Report missing edit history separately.
* Stock replacement is the share of automatically selected stock windows changed before first export. Separate manual uploads and locked footage.
* Seven-day reuse is the share of creators applying the same style to another project within seven days.
* Thirty-day repeat is the share of first exporters with another successful project export within 30 days.

The last measure is the proposed retention outcome. Instrumentation coverage, baselines and live results remain unverified.
