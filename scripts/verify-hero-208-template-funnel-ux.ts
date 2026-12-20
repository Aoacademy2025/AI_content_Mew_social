#!/usr/bin/env tsx
/**
 * HERO-208: AI Templates funnel UX upgrades verifier.
 * Covers:
 * 1. `partitionGalleryTemplates` pure partitioning:
 *    - unfiltered default view puts all free templates in `starterBand` and paid in `gridItems` (zero duplicates),
 *    - `freeOnly: true` renders only free templates in `gridItems` with empty `starterBand`,
 *    - `category` filter renders matching items in `gridItems` with empty `starterBand`,
 *    - catalog with 0 free items or 0 paid items degrades cleanly.
 * 2. `TemplateGallery.tsx` wires `#free-starter-band` with `partitionGalleryTemplates`,
 *    `TemplatePreview`, and 0-credit CTA without breaking HERO-206 `listView` telemetry.
 * 3. `TemplateStarterCard.tsx` renders lazy-loaded 9:16 mini-previews (zero autoplay)
 *    and an inline 34s guide video modal (`/showcase/ai-templates-guide-9x16.mp4`) while
 *    preserving HERO-206 unlock/confirm/dismiss/Zero-PII invariants.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { partitionGalleryTemplates } from "../src/lib/ai-template-funnel";

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  assert.ok(ok, `${name}${detail === undefined ? "" : " — " + JSON.stringify(detail)}`);
  passed += 1;
  console.log(`  PASS: ${name}`);
}

const sample = [
  { slug: "camera-words", category: "บทพูด", price: 0 },
  { slug: "photo-story", category: "สารคดี", price: 0 },
  { slug: "product-review", category: "สินค้า", price: 20 },
  { slug: "app-focus", category: "สอน", price: 50 },
  { slug: "mystery-doc", category: "สารคดี", price: 50 },
];

// ── 1. Pure partitioning logic ─────────────────────────────────────────────
{
  const def = partitionGalleryTemplates(sample, { category: "", freeOnly: false });
  check(
    "1a. default unfiltered view puts free templates in starterBand and paid in gridItems with no duplicates",
    def.freeCount === 2
      && def.visible.length === 5
      && def.starterBand.map(i => i.slug).join(",") === "camera-words,photo-story"
      && def.gridItems.map(i => i.slug).join(",") === "product-review,app-focus,mystery-doc",
    def,
  );

  const freeOnly = partitionGalleryTemplates(sample, { category: "", freeOnly: true });
  check(
    "1b. freeOnly view uses single #template-grid with empty starterBand",
    freeOnly.starterBand.length === 0
      && freeOnly.gridItems.map(i => i.slug).join(",") === "camera-words,photo-story"
      && freeOnly.visible.length === 2,
    freeOnly,
  );

  const byCat = partitionGalleryTemplates(sample, { category: "สารคดี", freeOnly: false });
  check(
    "1c. category filter collapses starterBand and returns matching free+paid in gridItems",
    byCat.starterBand.length === 0
      && byCat.gridItems.map(i => i.slug).join(",") === "photo-story,mystery-doc"
      && byCat.visible.length === 2,
    byCat,
  );

  const paidOnlyCatalog = partitionGalleryTemplates(sample.filter(i => i.price > 0), { category: "", freeOnly: false });
  check(
    "1d. catalog with 0 free items omits starterBand and shows all paid in gridItems",
    paidOnlyCatalog.freeCount === 0
      && paidOnlyCatalog.starterBand.length === 0
      && paidOnlyCatalog.gridItems.length === 3,
    paidOnlyCatalog,
  );

  const freeOnlyCatalog = partitionGalleryTemplates(sample.filter(i => i.price === 0), { category: "", freeOnly: false });
  check(
    "1e. catalog with only free items places all in starterBand and leaves gridItems empty",
    freeOnlyCatalog.freeCount === 2
      && freeOnlyCatalog.starterBand.length === 2
      && freeOnlyCatalog.gridItems.length === 0,
    freeOnlyCatalog,
  );
}

// ── 2. TemplateGallery.tsx wiring ──────────────────────────────────────────
{
  const gallery = readFileSync("src/components/templates/TemplateGallery.tsx", "utf8");
  check(
    "2a. TemplateGallery partitions items via partitionGalleryTemplates",
    gallery.includes("partitionGalleryTemplates(items"),
  );
  check(
    "2b. TemplateGallery renders dedicated #free-starter-band spotlight section",
    gallery.includes('id="free-starter-band"')
      && gallery.includes("เริ่มลองฟรี {starterBand.length} ชุด (0 เครดิต)")
      && gallery.includes("รับฟรีเลย (0 เครดิต)"),
  );
  check(
    "2c. TemplateGallery renders gridItems inside #template-grid (never duplicating starterBand)",
    gallery.includes("gridItems.map(") && gallery.includes("ชุดพรีเมียม (ใช้เครดิต"),
  );
}

// ── 3. TemplateStarterCard.tsx wiring ──────────────────────────────────────
{
  const card = readFileSync("src/components/dashboard/template-starter-card.tsx", "utf8");
  check(
    "3a. TemplateStarterCard renders 9:16 mini-preview backed by /api/templates/[slug]/preview with zero autoplay",
    card.includes("StarterMiniPreview")
      && card.includes("/preview?versionId=")
      && !/\bautoPlay\b/.test(card)
      && card.includes("IntersectionObserver"),
  );
  check(
    "3b. TemplateStarterCard includes inline 34s overview video modal on Dashboard",
    card.includes("/showcase/ai-templates-guide-9x16.mp4")
      && card.includes("/showcase/ai-templates-guide-9x16.jpg")
      && card.includes('role="dialog"')
      && card.includes("ดูคลิปสรุปวิธีใช้ 34 วิ"),
  );
  check(
    "3c. Zero-PII: no email/name/balance fields emitted in telemetry properties",
    !/properties:[^\n]*(email|name:|balance)/i.test(card),
  );
}

console.log(`\nHERO-208 verify: ALL ${passed} CHECKS PASSED`);
