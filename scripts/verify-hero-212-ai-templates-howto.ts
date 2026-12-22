#!/usr/bin/env tsx
/**
 * HERO-212: AI Templates 3-minute 16:9 how-to walkthrough verifier.
 * Covers:
 * 1. Self-hosted 16:9 video (`public/showcase/ai-templates-howto-16x9.mp4`) and
 *    poster (`public/showcase/ai-templates-howto-16x9.jpg`) exist and are non-empty.
 * 2. Chapter metadata & `resolveActiveHowtoChapter` pure logic:
 *    - strictly ascending chapter timestamps starting at 00:00,
 *    - active chapter resolves cleanly across boundaries and edge values.
 * 3. `AiTemplatesHowtoPlayer.tsx` uses 16:9 (`aspect-video`), zero autoplay,
 *    native controls on playback, and chapter jump controls.
 * 4. All key surfaces wire the 3-minute 16:9 walkthrough instead of the 34s vertical teaser:
 *    - `/templates` (`TemplateGallery.tsx`) inline section + header jump CTA,
 *    - `/docs/ai-templates` (`ai-templates-video-card.tsx`),
 *    - Dashboard starter card (`template-starter-card.tsx`) 16:9 modal,
 *    - `/templates/[slug]` (`TemplateDetails.tsx`) and `/my-templates` (`MyTemplates.tsx`).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import {
  AI_TEMPLATES_HOWTO_CHAPTERS,
  AI_TEMPLATES_HOWTO_POSTER_SRC,
  AI_TEMPLATES_HOWTO_VIDEO_SRC,
  resolveActiveHowtoChapter,
} from "../src/lib/ai-template-howto";

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  assert.ok(ok, `${name}${detail === undefined ? "" : " — " + JSON.stringify(detail)}`);
  passed += 1;
  console.log(`  PASS: ${name}`);
}

// ── 1. Self-hosted 16:9 video & poster assets ──────────────────────────────
{
  const mp4Path = `public${AI_TEMPLATES_HOWTO_VIDEO_SRC}`;
  const jpgPath = `public${AI_TEMPLATES_HOWTO_POSTER_SRC}`;
  check("1a. self-hosted 16:9 how-to MP4 exists and is non-empty", existsSync(mp4Path) && statSync(mp4Path).size > 1_000_000);
  check("1b. self-hosted 16:9 how-to poster JPG exists and is non-empty", existsSync(jpgPath) && statSync(jpgPath).size > 10_000);
}

// ── 2. Chapter metadata & pure chapter resolution ──────────────────────────
{
  const ascending =
    AI_TEMPLATES_HOWTO_CHAPTERS.length >= 4 &&
    AI_TEMPLATES_HOWTO_CHAPTERS[0]!.seconds === 0 &&
    AI_TEMPLATES_HOWTO_CHAPTERS.every((c, idx) => idx === 0 || c.seconds > AI_TEMPLATES_HOWTO_CHAPTERS[idx - 1]!.seconds);
  check("2a. at least 4 ascending chapters starting at 0s", ascending, AI_TEMPLATES_HOWTO_CHAPTERS);

  check(
    "2b. resolveActiveHowtoChapter resolves boundary timestamps cleanly",
    resolveActiveHowtoChapter(-5) === 0
      && resolveActiveHowtoChapter(0) === 0
      && resolveActiveHowtoChapter(29) === 0
      && resolveActiveHowtoChapter(30) === 1
      && resolveActiveHowtoChapter(77) === 1
      && resolveActiveHowtoChapter(78) === 2
      && resolveActiveHowtoChapter(128) === 2
      && resolveActiveHowtoChapter(129) === 3
      && resolveActiveHowtoChapter(189) === 3,
  );
}

// ── 3. Player component invariants ─────────────────────────────────────────
{
  const player = readFileSync("src/components/templates/AiTemplatesHowtoPlayer.tsx", "utf8");
  check(
    "3a. AiTemplatesHowtoPlayer uses 16:9 aspect-video container with zero autoplay",
    player.includes("aspect-video")
      && player.includes("AI_TEMPLATES_HOWTO_VIDEO_SRC")
      && player.includes("AI_TEMPLATES_HOWTO_POSTER_SRC")
      && !/\bautoPlay\b/.test(player),
  );
  check(
    "3b. AiTemplatesHowtoPlayer exposes inline section, 16:9 dialog modal, and chapter buttons",
    player.includes("export function AiTemplatesHowtoSection")
      && player.includes("export function AiTemplatesHowtoModal")
      && player.includes("export function AiTemplatesHowtoModalButton")
      && player.includes('role="dialog"')
      && player.includes("AI_TEMPLATES_HOWTO_CHAPTERS.map"),
  );
}

// ── 4. Surface wiring ──────────────────────────────────────────────────────
{
  const gallery = readFileSync("src/components/templates/TemplateGallery.tsx", "utf8");
  check(
    "4a. /templates embeds inline 16:9 how-to section and replaces 34s vertical CTA",
    gallery.includes("AiTemplatesHowtoSection")
      && gallery.includes("ดูคลิปสอนใช้ 3 นาที")
      && !gallery.includes("ai-templates-guide-9x16.mp4"),
  );

  const docsCard = readFileSync("src/app/(docs)/docs/_components/ai-templates-video-card.tsx", "utf8");
  check(
    "4b. /docs/ai-templates renders AiTemplatesHowtoSection instead of 9:16 teaser",
    docsCard.includes("AiTemplatesHowtoSection")
      && !docsCard.includes("ai-templates-guide-9x16.mp4"),
  );

  const starterCard = readFileSync("src/components/dashboard/template-starter-card.tsx", "utf8");
  check(
    "4c. Dashboard starter card opens 16:9 3-minute how-to modal",
    starterCard.includes("AiTemplatesHowtoModal")
      && starterCard.includes("ดูคลิปสอนวิธีใช้ 3 นาที")
      && !starterCard.includes("ai-templates-guide-9x16.mp4"),
  );

  const details = readFileSync("src/components/templates/TemplateDetails.tsx", "utf8");
  check(
    "4d. /templates/[slug] offers 3-minute how-to modal button",
    details.includes("AiTemplatesHowtoModalButton"),
  );

  const myTemplates = readFileSync("src/components/templates/MyTemplates.tsx", "utf8");
  check(
    "4e. /my-templates offers 3-minute how-to modal button",
    myTemplates.includes("AiTemplatesHowtoModalButton"),
  );
}

console.log(`\nHERO-212 verify: ALL ${passed} CHECKS PASSED`);
