// Run: npx tsx scripts/verify-presenter-seat.ts
//
// A presenter nobody placed is seated on the bottom edge when its picture ends above it in a straight
// cut (lib/presenter-seat). Measured on drawn mattes, then on real green films with the bundled ffmpeg.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildCompositeFilter, buildKeyChain, detectChromaColor, resolveChromaParams } from "../src/lib/chroma-key";
import { shouldCropAvatarToVisibleCanvas, type AvatarLayout } from "../src/lib/avatar-layout";
import { SEAT_H, SEAT_W, seatFromGreenScreen, seatFromKeyedWebm, seatOffsetFromMatte } from "../src/lib/presenter-seat";

let passed = 0;
const ok = (value: unknown, message: string) => { assert.ok(value, message); console.log("✓ " + message); passed += 1; };

type Box = [left: number, top: number, right: number, bottom: number];
/** One matte: white boxes on black, in rows and columns of the measured picture. */
function matte(...boxes: Box[]): Uint8Array {
  const out = new Uint8Array(SEAT_W * SEAT_H);
  for (const [left, top, right, bottom] of boxes)
    for (let y = top; y < bottom; y++) out.fill(255, y * SEAT_W + left, y * SEAT_W + right);
  return out;
}
const film = (...frames: Uint8Array[]) => Buffer.concat(frames);
const HEAD: Box = [100, 100, 170, 200];
const cutAt = (bottom: number) => matte(HEAD, [30, 200, 240, bottom]);

// ── What is seated, and what is left alone ──
const seated = seatOffsetFromMatte(cutAt(408));
ok(seated !== null && Math.abs(seated - (74 / 480) * 400) < 0.1, `a body cut at 85 % moves down by the gap and a little more (${seated})`);
ok(seatOffsetFromMatte(cutAt(SEAT_H)) === null, "a body that reaches the bottom edge stays");
ok(seatOffsetFromMatte(matte()) === null, "nobody in the picture: nothing moves");
ok(seatOffsetFromMatte(new Uint8Array(10)) === null, "no whole frame: nothing moves");
ok(seatOffsetFromMatte(matte([110, 40, 160, 90], [60, 90, 210, 250], [105, 250, 165, 440], [100, 440, 170, 452])) === null, "a whole standing person, with feet, stays");
ok(seatOffsetFromMatte(matte([60, 20, 210, 200])) === null, "a subject that ends in the upper half stays");
ok(seatOffsetFromMatte(matte([105, 170, 165, 230], [70, 230, 200, 316])) === null, "a presenter from a wide picture stays: seated, the subtitles would cover the face");
ok(seatOffsetFromMatte(film(cutAt(408), cutAt(409), cutAt(408))) !== null, "frames that differ by one row agree");
ok(seatOffsetFromMatte(film(cutAt(408), cutAt(360), cutAt(300))) === null, "frames that do not agree: nothing moves");
const raised = matte(HEAD, [0, 150, 270, 200], [70, 200, 200, 408]);
ok(seatOffsetFromMatte(film(cutAt(408), cutAt(408), raised)) === seated, "arms raised in one frame change nothing");

// ── Real films ──
const FF = path.join(process.cwd(), "node_modules", "@ffmpeg-installer", `${process.platform}-${process.arch}`, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "presenter-seat-"));
const run = (...args: string[]) => execFileSync(FF, ["-hide_banner", "-loglevel", "error", "-y", ...args], { maxBuffer: 64 * 1024 * 1024 });
const at = (name: string) => path.join(dir, name);
/** A gray body on HeyGen's green, 1080x1920, that ends at `bottom`. */
const green = (name: string, bottom: number) => {
  run("-f", "lavfi", "-i", "color=c=0x00FF00:s=1080x1920:d=2:r=10",
    "-vf", `drawbox=x=400:y=400:w=280:h=400:color=0x907060:t=fill,drawbox=x=120:y=800:w=840:h=${bottom - 800}:color=0x808890:t=fill`,
    "-c:v", "libx264", "-pix_fmt", "yuv420p", at(name));
  return at(name);
};
/** The last picture row of the composite that is not the blue background, on the middle column. */
const lastBodyRow = (layout: AvatarLayout | null, avatar: string, color: string) => {
  const params = { ...resolveChromaParams({}), color };
  const raw = run("-f", "lavfi", "-i", "color=c=0x0000FF:s=1080x1920:d=1:r=10", "-i", avatar,
    "-filter_complex", buildCompositeFilter(params, layout, true, [], shouldCropAvatarToVisibleCanvas(layout)),
    "-map", "[out]", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-");
  let row = 1919;
  while (row > 0 && raw[(row * 1080 + 540) * 3] < 90) row -= 1;
  return row;
};

(async () => {
  try {
    const cut = green("cut.mp4", 1632);
    const color = await detectChromaColor(cut, FF);
    const params = { ...resolveChromaParams({}), color };
    const seat = await seatFromGreenScreen(FF, cut, params);
    ok(seat !== null && seat.scale === 1 && seat.offsetX === 0, "a green film with a cut body gets a place: same size, same middle");
    ok(Math.abs(seat!.offsetY - ((1920 - 1632) / 1920) * 400) < 3, `the place fits the gap (${seat!.offsetY})`);
    ok(lastBodyRow(null, cut, color) < 1640, "before: the body ends above the bottom edge");
    ok(lastBodyRow(seat, cut, color) === 1919, "after: the body goes to the last row of the clip");

    ok(await seatFromGreenScreen(FF, green("full.mp4", 1920), params) === null, "a green film with a body to the edge stays as it is");
    ok(await seatFromGreenScreen(FF, at("missing.mp4"), params) === null, "a film that cannot be read never stops the clip");

    run("-i", cut, "-vf", `${buildKeyChain(params, false)},scale=540:-2`, "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-crf", "30", "-b:v", "0", "-an", at("keyed.webm"));
    const tool = await seatFromKeyedWebm(FF, at("keyed.webm"));
    ok(tool !== null && Math.abs(tool.offsetY - seat!.offsetY) < 1.7, `the by-hand tool starts where the clip has the presenter (${tool?.offsetY})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // ── Who asks for it ──
  const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
  const route = read("src/app/api/heygen/composite/route.ts");
  ok(/seatPresenter === true && layout === null && willKey/.test(route), "a presenter placed by hand is never moved");
  const asked = route.indexOf("await seatFromGreenScreen(");
  ok(asked > 0 && asked < route.indexOf("await applyBookendSegmented(") && asked < route.indexOf("await chromakeyComposite("), "the place is known before anything is joined");
  ok(/seatPresenter: isUnplaced\(layout\)/.test(read("src/app/(dashboard)/video-editor/_v2/AvatarAdjustOverlay.tsx")), "saving in the by-hand tool without moving anything keeps the seat");
  ok(/seatPresenter: true/.test(read("src/lib/mcp/avatar-steps.ts")), "new clips ask for it");
  ok(/avatarLayout: rrLayout,\s+seatPresenter: true/.test(read("src/lib/mcp/orchestrator.ts")), "a clip whose pictures were changed asks for it too");
  console.log(`\n${passed} checks passed`);
})().catch((error) => { console.error(error); process.exit(1); });
