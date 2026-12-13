// Compare decoded pixels only where the same type should be stationary.
// Motion art changes above the caption. The headline and popup animate on entry.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { renderMedia, selectComposition } from "@remotion/renderer";
import { planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";

function stable(file: string, layer: string, y: number, height: number, start: number, end: number) {
  const bytes = execFileSync("ffmpeg", [
    "-v", "error", "-i", file, "-vf",
    `trim=start_frame=${start}:end_frame=${end},crop=960:${height}:60:${y},format=gray`,
    "-frames:v", String(end - start), "-f", "rawvideo", "-",
  ], { maxBuffer: 24 * 1024 * 1024 });
  const size = 960 * height;
  assert.equal(bytes.length, size * (end - start));
  const ref = bytes.subarray(bytes.length - size);
  // Allow H.264 quantization noise, but reject changed glyph contours.
  let peak = 0, at = start;
  assert.ok(ref.some(p => p < 80) && ref.some(p => p > 180), layer + " has no contrast");
  for (let n = 0; n < end - start; n++) {
    let changed = 0;
    for (let i = 0; i < size; i++) {
      if (Math.abs(bytes[n * size + i] - ref[i]) > 72) changed++;
    }
    if (changed > peak) { peak = changed; at = start + n; }
  }
  console.log(`${layer} frames ${start}–${end-1}: max ${peak} changed pixels at ${at}`);
  assert.ok(peak < 400, `${layer} changed during stationary text`);
}

async function main() {
  const sample = process.argv[2];
  if (sample) {
    stable(sample, "market motion", 1120, 190, 0, 31);
    return;
  }
  const dir = mkdtempSync(path.join(tmpdir(), "hero-fonts-"));
  let serveUrl: string | undefined;
  try {
    serveUrl = await bundle({ entryPoint: path.resolve("src/remotion/index.tsx"), publicDir: null });
    const text = "เริ่มที่ตลาดเช้า";
    const motionTemplate = planMotionSceneForWindow({
      themeId: "paper-cutout-doc", templateId: "paper.headline-highlighter",
      windowIndex: 0, totalWindows: 1, spokenText: text,
      brandCi: { direction: "editorial", fontFamily: "Kanit" },
    });
    const inputProps = {
      bgVideos: [{ src: "motion://paper.headline-highlighter", motionTemplate, start: 0, end: 3,
        sourceIndex: 0, clipDuration: 3, clipOffset: 0, transition: "cut" }],
      voiceFile: "", voiceVolume: 1, durationInFrames: 90, fontFamily: "Sarabun",
      headlineHook: { enabled: true, headline: "เดินเล่นริมคลอง", fontFamily: "Prompt",
        durationMs: 2750, preset: "box", topPercent: 18 },
      keywordPopups: [{ text: "ทดสอบตัวอักษร", start: 0, end: 85, size: 62, fontWeight: 700, color: "#FFFFFF",
        topPercent: 78, stylePreset: "box-rounded", isHighlight: false }],
    };
    const file = path.join(dir, "motion.mp4");
    const composition = await selectComposition({ serveUrl, id: "ShortVideoComposition", inputProps });
    await renderMedia({ serveUrl, inputProps, composition: { ...composition, durationInFrames: 90 },
      frameRange: [0, 44], codec: "h264", outputLocation: file, concurrency: 2, logLevel: "error" });
    stable(file, "motion", 1120, 190, 0, 45);
    stable(file, "headline", 250, 190, 8, 45);
    stable(file, "subtitle", 1410, 180, 14, 45);
    assert.ok(readdirSync(serveUrl, { recursive: true }).some(f => String(f).endsWith(".woff2")),
      "missing bundled fonts");
  } finally {
    if (serveUrl) rmSync(serveUrl, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
