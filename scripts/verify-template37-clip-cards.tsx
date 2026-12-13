// node --import tsx scripts/verify-template37-clip-cards.tsx /absolute/catalog.jsonl
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StyleCommunityCard } from "../src/components/style-community/StyleCommunityCard";
import { CLIP_EDITORIAL_UPGRADES, clipEditorialUpgradeFor } from "../src/lib/style-community-clip-editorial";
import type { PublicStyleCommunityDetail } from "../src/lib/style-community-contract";

assert(process.argv[2], "Pass the archived public catalog.jsonl");
// tsx's standalone JSX transform uses the classic runtime for imported client components.
Object.assign(globalThis, { React });
const clips: PublicStyleCommunityDetail[] = readFileSync(process.argv[2], "utf8").trim().split("\n")
  .map((line) => JSON.parse(line)).filter((item) => item.kind === "clip_style");
assert.equal(clips.length, 24);
assert.deepEqual(Object.keys(CLIP_EDITORIAL_UPGRADES).sort(), clips.map((item) => item.slug).sort());
let rendered = 0;
for (const clip of clips) {
  const upgrade = clipEditorialUpgradeFor({ ...clip, status: "published" })!;
  assert(upgrade);
  const item = { ...clip, status: "published" as const, tagline: upgrade.tagline ?? clip.tagline };
  for (const compact of [false, true]) {
    const html = renderToStaticMarkup(<StyleCommunityCard item={item} compact={compact} />);
    assert(html.includes(item.tagline), `${item.slug}: guidance absent from rendered card`);
    assert(!html.includes("line-clamp-2"), `${item.slug}: source guidance hidden by clamp`);
    assert(html.includes(`href="/styles/${item.slug}"`));
    if (item.previewVideoUrl) {
      assert(html.includes('aria-label="เล่นตัวอย่าง '), item.slug);
      assert(!/<video[^>]* src=/.test(html), item.slug);
    }
    if (item.slug === "clip-avatar-expert-bento") assert(html.includes("ใช้ Avatar"));
    if (["clip-creator-cutaway-painpoint", "clip-pixza-bio-shop-promo",
      "clip-split-screen-news-take", "clip-walking-neighborhood-tour"].includes(item.slug)) {
      assert(html.includes("ใช้คลิปตัวเอง"), item.slug);
    }
    rendered++;
  }
}
console.log(`PASS ${rendered} cards (24 styles, full + compact); all source guidance visible in SSR markup`);
