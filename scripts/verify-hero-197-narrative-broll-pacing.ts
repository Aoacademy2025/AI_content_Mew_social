#!/usr/bin/env tsx
/**
 * HERO-197 regression verifier:
 * 1. `buildNarrativeAlignedBrollWindows` keeps windows within [2.50s, 4.50s] at 30fps
 *    (no artificial `* 0.75` undercut to 2.37s, no un-trimmed 5.10–5.73s holds, and no
 *    1-frame rounding drift on fractional-frame audio endings like 51.88s / 47.39s).
 * 2. On long-average `kie-image` clips (avg > 4.5s, like the live 41.3s / 8-scene fixture),
 *    ceiling redistribution moves 4.8–4.9s dead-zone windows out of (4.5s, 5.0s) so every
 *    single shot — including HERO-173 `stillShotsForWindow` splits — stays strictly in [2.50s, 4.50s].
 * 3. Slow Style Pack `maxWindowMs` is respected when forwarded.
 * 4. `lintClipSample` skips customer-uploaded B-roll (`provider === "upload"` or
 *    `broll-upload-` path) from auto-stock `broll_pacing_out_of_range` while keeping
 *    strict 2.5–4.5s checks for auto-stock and split-still shots.
 */

import assert from "node:assert/strict";
import { buildNarrativeAlignedBrollWindows } from "../src/lib/broll-windows";
import { stillShotsForWindow } from "../src/lib/hero-ai-broll";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";

function buildFixture(rawDurationsMs: number[]) {
  const words: Array<{ word: string; startMs: number; endMs: number; startChar: number; endChar: number }> = [];
  const captions: Array<{ text: string; startMs: number; endMs: number }> = [];
  const narrativeWindows: string[] = [];
  let cursorMs = 0;
  let charOffset = 0;
  for (let i = 0; i < rawDurationsMs.length; i += 1) {
    const dur = rawDurationsMs[i]!;
    const text = `ซีนที่${i + 1}ตัวอย่าง`;
    const startMs = cursorMs;
    const endMs = cursorMs + dur;
    narrativeWindows.push(text);
    captions.push({ text, startMs, endMs });
    words.push({
      word: text,
      startMs,
      endMs,
      startChar: charOffset,
      endChar: charOffset + text.length,
    });
    cursorMs = endMs;
    charOffset += text.length + 1;
  }
  const spokenText = narrativeWindows.join(" ");
  return { captions, words, spokenText, narrativeWindows, audioEndMs: cursorMs };
}

function assertAllWithin30fpsRange(
  label: string,
  windows: Array<{ startMs: number; endMs: number }> | null,
  audioEndMs: number,
  minSec: number,
  maxSec: number,
) {
  assert.ok(windows && windows.length > 0, `${label}: expected non-empty windows`);
  assert.equal(windows[0]!.startMs, 0, `${label}: starts at 0`);
  assert.equal(windows[windows.length - 1]!.endMs, audioEndMs, `${label}: ends at audioEndMs`);
  for (let i = 0; i < windows.length; i += 1) {
    const w = windows[i]!;
    if (i > 0) assert.equal(w.startMs, windows[i - 1]!.endMs, `${label}: contiguous boundary ${i}`);
    const startSec = i === 0 ? 0 : Math.round((w.startMs / 1000) * 30) / 30;
    const endSec = i === windows.length - 1 ? audioEndMs / 1000 : Math.round((w.endMs / 1000) * 30) / 30;
    const durSec = Math.round((endSec - startSec) * 100) / 100;
    assert.ok(
      durSec >= minSec && durSec <= maxSec,
      `${label}: window[${i}] snapped dur=${durSec}s (${w.startMs}..${w.endMs}ms) outside [${minSec}, ${maxSec}]s`,
    );
  }
}

console.log("[1] Live 2026-12-16 auto-mix 47.39s / 15-window fixture (previously 2.37s–2.40s)");
{
  const fixture = buildFixture([
    1_800, 1_900, 3_300, 3_600, 4_130, 3_570, 3_100, 2_900, 3_730, 2_630, 2_100, 3_100, 3_630, 3_800, 4_130,
  ]);
  const windows = buildNarrativeAlignedBrollWindows(fixture);
  assert.equal(windows?.length, 15);
  assertAllWithin30fpsRange("47.39s/15w", windows, fixture.audioEndMs, 2.5, 4.5);
}

console.log("[2] Live 2026-12-16 auto-mix 51.88s / 14-window fixture (previously 5.67s, 4.63s, 4.95s)");
{
  const fixture = buildFixture([
    2_500, 2_500, 3_000, 5_670, 2_730, 2_600, 3_800, 4_100, 3_430, 4_400, 4_630, 3_470, 4_100, 4_950,
  ]);
  assert.equal(fixture.audioEndMs, 51_880);
  const windows = buildNarrativeAlignedBrollWindows(fixture);
  assert.equal(windows?.length, 14);
  assertAllWithin30fpsRange("51.88s/14w", windows, fixture.audioEndMs, 2.5, 4.5);
}

console.log("[3] Fractional-frame tail rounding (51.89s where round(51.89*30)/30 = 51.90s > 51.89s)");
{
  const fixture = buildFixture([
    4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 4_200, 1_490,
  ]);
  assert.equal(fixture.audioEndMs, 51_890);
  const windows = buildNarrativeAlignedBrollWindows(fixture);
  assert.equal(windows?.length, 13);
  assertAllWithin30fpsRange("51.89s/13w", windows, fixture.audioEndMs, 2.5, 4.5);
}

console.log("[4] Live 2026-12-16 kie-image 41.29s / 8-scene fixture (eliminates 4.8–4.9s split-still dead zone)");
{
  const fixture = buildFixture([2_900, 4_900, 4_800, 7_300, 6_700, 3_900, 5_000, 5_790]);
  const windows = buildNarrativeAlignedBrollWindows(fixture);
  assert.equal(windows?.length, 8);
  const bgVideos = windows!.map((w, idx) => {
    const start = idx === 0 ? 0 : Math.round((w.startMs / 1000) * 30) / 30;
    const end = idx === windows!.length - 1 ? fixture.audioEndMs / 1000 : Math.round((w.endMs / 1000) * 30) / 30;
    const shots = stillShotsForWindow(end - start);
    return {
      src: `/api/stocks/runpod-${idx}.mp4`,
      start,
      end,
      provider: "runpod",
      relevanceScore: 1,
      ...(shots ? { stillShotCount: shots.count } : {}),
    };
  });
  const lint = lintClipSample({ rawId: "hero-197-kie-8w", renderConfig: { bgVideos } });
  assert.equal(
    lint.defects.filter((d) => d.code === "broll_pacing_out_of_range").length,
    0,
    `Expected 0 pacing defects after ceiling redistribution + HERO-173 split, got ${JSON.stringify(lint.defects)}`,
  );
}

console.log("[5] Slow Style Pack maxWindowMs=7200 preserves 6.0s slow hold");
{
  const fixture = buildFixture([6_000, 6_000, 6_000]);
  const windows = buildNarrativeAlignedBrollWindows({
    ...fixture,
    minWindowMs: 2_500,
    maxWindowMs: 7_200,
  });
  assert.equal(windows?.length, 3);
  assertAllWithin30fpsRange("slow-pack", windows, fixture.audioEndMs, 2.5, 7.2);
}

console.log("[6] Audit linter skips customer-uploaded B-roll (broll-upload- / provider=upload)");
{
  const uploadedClip = lintClipSample({
    rawId: "hero-197-uploaded-broll",
    renderConfig: {
      bgVideos: [
        { src: "/api/renders/broll-upload-12345.mp4", start: 0, end: 2.24, relevanceScore: 1 },
        { src: "/api/renders/broll-upload-67890.mp4", start: 2.24, end: 7.24, relevanceScore: 1 },
        { src: "/api/stocks/custom.mp4", start: 7.24, end: 9.3, provider: "upload", relevanceScore: 1 },
      ],
    },
  });
  assert.equal(
    uploadedClip.defects.filter((d) => d.code === "broll_pacing_out_of_range").length,
    0,
    `Customer-uploaded clips must not trigger auto-stock pacing defects: ${JSON.stringify(uploadedClip.defects)}`,
  );

  const autoStockClip = lintClipSample({
    rawId: "hero-197-auto-stock-bad",
    renderConfig: {
      bgVideos: [
        { src: "/api/stocks/pexels-1.mp4", start: 0, end: 5.1, provider: "pexels", relevanceScore: 8 },
      ],
    },
  });
  assert.equal(
    autoStockClip.defects.filter((d) => d.code === "broll_pacing_out_of_range").length,
    1,
    "Regular auto-stock > 4.5s must still flag broll_pacing_out_of_range",
  );
}

console.log("\nALL HERO-197 CHECKS PASSED!");
