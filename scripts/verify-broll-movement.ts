// node --conditions=react-server --import tsx scripts/verify-broll-movement.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import sharp from "sharp";
import { DEFAULT_V2_SUB } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { buildBrollRenderCoverage } from "../src/lib/broll-coverage";
import { mergeWindowEdits, validateWindowEdits, type WindowEdit } from "../src/lib/broll-rerender";
import { BROLL_MOVEMENTS, brollCutAfter, movementAtFrame, movementClock, movementPose } from "../src/lib/broll-window-style";
import { computeSegmentCacheKey, renderFastBrollComposition } from "../src/lib/render/fast-broll-compositor";
import type { BrollVideo, ShortVideoConfig } from "../src/remotion/types";
import { openStudio } from "./clip-studio-server";

const fps = 30;
const still: BrollVideo = { src: "/api/stocks/photo.mp4", start: 0, end: 4, provider: "runpod", clipDuration: 2 };
const load = createRequire(resolve("scripts/verify-broll-movement.ts"));
const invalid = [false, 1, "", "zoom", "down", "Still", "left ", null, [], {}, "in':d=99", "__proto__"];

function merge(base: BrollVideo[], edits: WindowEdit[]) {
  const result = mergeWindowEdits(base, edits);
  assert("bgVideos" in result, JSON.stringify(result));
  return result.bgVideos as unknown as BrollVideo[];
}

function rules() {
  for (const movement of invalid) assert("error" in validateWindowEdits([{ index: 0, movement }]));
  for (const extra of [{ removed: true }, { fit: "contain" }, { src: "motion://bento.feature-matrix" }]) {
    assert("error" in validateWindowEdits([{ index: 0, movement: "still", ...extra }]));
  }
  assert.deepEqual(validateWindowEdits([{ index: 0, movement: "in", movementStart: -99, movementEnd: 60 }]), [{ index: 0, movement: "in" }]);
  assert.deepEqual(merge([still], [{ index: 0, fit: "cover" }]), [{ ...still, fit: "cover" }]);
  const legacy = { realpath: "x", size: 100, mtimeMs: 1, width: 1080, height: 1920, fps, startFromFrame: 0,
    clipDurFrames: 60, totalWindowFrames: 120, fit: "cover" as const, activeKb: false, kbDir: 0, timelineAligned: false };
  const oldKey = createHash("sha256").update(JSON.stringify({ version: "v2", ...legacy })).digest("hex");
  assert.equal(computeSegmentCacheKey(legacy), oldKey);
  const keys = new Set([oldKey]);
  for (const movement of BROLL_MOVEMENTS) {
    const edit = { index: 0, movement };
    assert.deepEqual(validateWindowEdits([edit]), [edit]);
    const [chosen] = merge([still], [edit]);
    const clock = movementClock(chosen, fps)!;
    keys.add(computeSegmentCacheKey({ ...legacy, clock }));
    keys.add(computeSegmentCacheKey({ ...legacy, clock: { ...clock, offset: 2 } }));
    keys.add(computeSegmentCacheKey({ ...legacy, clock: { ...clock, frames: 60 } }));
    const cut = { index: 1, splitFrom: 0, start: 1.48 };
    for (const split of [merge([chosen], [cut]), merge([still], [edit, { ...cut, movement }])]) {
      const { coverage } = buildBrollRenderCoverage(split.map(asset => ({ asset, actualDurationSec: 2, probeRequired: true })), 4, fps);
      assert(coverage.complete);
      assert.equal(coverage.segments.length, 2);
      const cuts = brollCutAfter(coverage.segments.map(s => ({
        src: s.src, clock: movementClock(s, fps), startFrame: s.start * fps, endFrame: s.end * fps,
      })), "dissolve");
      assert.deepEqual(cuts, [true, false]);
      for (const segment of coverage.segments) {
        const sub = movementClock(segment, fps)!;
        for (let i = 0; i < Math.round((segment.end - segment.start) * fps); i++) {
          assert.deepEqual(movementAtFrame(sub, i), movementAtFrame(clock, Math.round(segment.start * fps) + i));
        }
      }
    }
    const other = movement === "left" ? "up" : "left";
    const halves = merge([chosen], [{ ...cut, movement: other }]);
    assert.equal(halves[0].movement, movement);
    assert.deepEqual(movementClock(halves[1], fps), { movement: other, frames: 75, offset: 0 });
    const before = { ...still, start: 0, end: 2 };
    const after = { ...still, start: 6, end: 8 };
    const [extended] = merge([before, { ...chosen, start: 2, end: 6 }, after], [{ index: 0, removed: true }, { index: 2, removed: true }]);
    const { coverage } = buildBrollRenderCoverage([{ asset: extended, actualDurationSec: 2, probeRequired: true }], 8, fps);
    assert.equal(coverage.segments.length, 1);
    const held = movementClock(coverage.segments[0], fps)!;
    assert.deepEqual(movementAtFrame(held, 0), movementAtFrame(clock, 0));
    assert.deepEqual(movementAtFrame(held, 120), movementAtFrame(clock, 60));
    assert.deepEqual(movementAtFrame(held, 239), movementAtFrame(clock, 119));
    for (const change of [{ fit: "contain" as const }, { src: "/api/stocks/new.mp4" }]) {
      assert.equal(merge([chosen], [{ index: 0, ...change }])[0].movement, undefined);
    }
  }
  assert.equal(keys.size, 19);
  assert.deepEqual(BROLL_MOVEMENTS.map(m => {
    const pose = movementPose(m, 1);
    return [pose.scale, pose.x, pose.y].map(v => Math.round(v * 100));
  }), [[103, 50, 50], [178, 50, 50], [100, 50, 50], [142, 2, 50], [142, 98, 50], [142, 50, 2]]);
  assert.deepEqual(BROLL_MOVEMENTS.map(m => movementPose(m, 0)), [
    { scale: 1.03, x: .5, y: .5 }, { scale: 1, x: .5, y: .5 }, { scale: 1.78, x: .5, y: .5 },
    { scale: 1.42, x: .98, y: .5 }, { scale: 1.42, x: .02, y: .5 }, { scale: 1.42, x: .5, y: .98 },
  ]);
  console.log("PASS rules, cache identity, 1.48s split, extension, deletion and reset");
}

function fixture(path: string, size = "1080x1920", duration = 4) {
  // The only light rectangle is on frame zero. Advancing or seeking into the
  // film loses it. Its four edges measure both scale and position after grading.
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=0x777777:s=${size}:r=30:d=${duration}`,
    "-vf", "drawbox=x=iw*0.4:y=ih*0.4:w=iw*0.2:h=ih*0.2:color=white:t=fill:enable='eq(n,0)'",
    "-an", "-threads", "2", "-c:v", "libx264", "-pix_fmt", "yuv420p", path]);
}

async function render() {
  const { bundle } = await import("@remotion/bundler");
  const { openBrowser, selectComposition, renderStill } = await import("@remotion/renderer");
  const dir = mkdtempSync(join(tmpdir(), "picture-movement-"));
  const width = 270, height = 480;
  let serveUrl: string | undefined;
  const browser = await openBrowser("chrome", { browserExecutable: process.env.CHROME_BIN || null });
  try {
    fixture(join(dir, "photo.mp4"));
    const bgVideos = BROLL_MOVEMENTS.map((movement, i) => ({
      ...still, src: "/api/renders/photo.mp4", start: i, end: i + 1, movement, clipOffset: 1, transition: "cut" as const,
    }));
    const cfg: ShortVideoConfig = { bgVideos, keywordPopups: [], voiceFile: "", voiceVolume: 1, durationInFrames: 180 };
    const outputLocation = join(dir, "fast.mp4");
    const out = await renderFastBrollComposition({ jobId: "verify", cfg, width, height, rendersDir: dir, outputLocation,
      env: { ...process.env, FAST_BROLL_CACHE_DIR: join(dir, "cache") } });
    assert(out.status === "rendered" && out.encodedWindows === 6, JSON.stringify(out));
    const frames = execFileSync("ffmpeg", ["-v", "error", "-i", outputLocation, "-pix_fmt", "gray", "-f", "rawvideo", "-"], { maxBuffer: 32 << 20 });
    assert.equal(frames.length, width * height * 180);
    // Bundle only the synthetic media. A local file served by the Remotion bundle is sufficient.
    serveUrl = await bundle({ entryPoint: resolve("src/remotion/index.tsx"), publicDir: resolve("public") });
    const { copyFileSync } = await import("node:fs");
    copyFileSync(join(dir, "photo.mp4"), join(serveUrl, "photo.mp4"));
    const inputProps = { ...cfg, bgVideos: bgVideos.map(v => ({ ...v, src: "/photo.mp4" })) };
    const opts = { serveUrl, inputProps, puppeteerInstance: browser };
    const composition = await selectComposition({ ...opts, id: "ShortVideoComposition" });
    const edges = (gray: Buffer) => {
      const box = [width, height, 0, 0];
      for (let i = 0; i < gray.length; i++) {
        const x = i % width, y = Math.floor(i / width);
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) assert(gray[i] > 8, "black edge");
        if (gray[i] < 158) continue;
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x + 1);
        box[3] = Math.max(box[3], y + 1);
      }
      assert(box[0] < box[2] && box[1] < box[3], "widest frame missing");
      return box;
    };
    let worst = 0;
    for (const [i, { movement }] of bgVideos.entries()) {
      for (const local of [0, 15, 29]) {
        const frame = i * fps + local;
        const { buffer } = await renderStill({ ...opts, composition: { ...composition, width, height, durationInFrames: 180 },
          frame, imageFormat: "png", logLevel: "error" });
        const remotion = edges(await sharp(buffer!).greyscale().raw().toBuffer());
        const fast = edges(frames.subarray(frame * width * height, (frame + 1) * width * height));
        const { scale, x, y } = movementPose(movement, local / 29);
        const expected = [.4, .4, .6, .6].map((p, j) => (j % 2 ? height : width) * (scale * p + (1 - scale) * (j % 2 ? y : x)));
        const delta = (a: number[], b: number[]) => Math.max(...a.map((v, j) => Math.abs(v - b[j])));
        worst = Math.max(worst, delta(remotion, fast));
        assert(worst <= 2 && delta(remotion, expected) <= 2 && delta(fast, expected) <= 2,
          JSON.stringify({ movement, local, remotion, fast, expected }));
      }
    }
    console.log(`PASS 18 frames, worst edge difference ${worst}px, tolerance 2px at 270x480`);
  } finally {
    await browser.close({ silent: true });
    if (serveUrl) rmSync(serveUrl, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  if (process.argv.includes("--frames")) return render();
  if (process.argv.includes("--server")) return server();
  rules();
  execFileSync(process.execPath, ["--import", "tsx", process.argv[1], "--frames"], { stdio: "inherit" });
  await server();
}
main().catch(error => { console.error(error); process.exitCode = 1; });

async function server() {
  const studio = await openStudio(undefined, { charges: true });
  const { prisma } = studio;
  const tools = load("../src/lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools");
  const draftLib = load("../src/lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const windows = [
    { provider: "runpod" }, { stillImage: true, stillShotCount: 2 }, { stillImage: true }, { stillImage: true, timelineAligned: true },
    { src: "motion://bento.feature-matrix", provider: "motion" }, { stillImage: true, fit: "contain" }, { provider: "pexels" },
  ];
  const clip = await studio.clip({ lines: windows.map(() => "ภาพ"), durationMs: 21000, windows });
  const jobId = clip.root.id;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: clip.userId } });
  const base = await clip.windowsInClip();
  for (const [i, w] of base.entries()) if (i !== 4) fixture(join("stocks", basename(String(w.src))), i === 2 ? "540x960" : undefined, i === 3 ? 14 : 4);
  let turn = 0;
  const save = async (index: number, edit: object | null, status = 200) => {
    const row = await clip.row();
    const reply = await clip.answer({ method: "PUT", path: `/api/editor-projects/${clip.id}/subtitle-draft`, query: "", body: {
      baseJobId: row.activeJobId, expectedRevision: row.pendingEditRevision, windows: [{ index, edit }],
      captions: [{ text: "ภาพ", startMs: 0, endMs: 21000, tag: "body" }], captionOverrides: {}, subtitleConfig: DEFAULT_V2_SUB,
      cardLen: "sentence", tailHoldMs: 0, freeOnly: true,
    } });
    assert.equal(reply?.status, status, JSON.stringify({ edit, reply }));
  };
  const apply = async (windowEdits: object[], status = 200) => {
    const row = await clip.row();
    const reply = await clip.answer({ method: "POST", path: "/api/videos/jobs", query: "", body: {
      mode: "broll-rerender", sourceJobId: row.activeJobId, expectedPendingRevision: row.pendingEditRevision,
      idempotencyKey: `picture-movement-${++turn}`, windowEdits,
    } });
    assert.equal(reply?.status, status, JSON.stringify({ windowEdits, reply }));
    if (status !== 200) return;
    const id = (reply!.body as { jobId: string }).jobId;
    await clip.answer({ method: "GET", path: `/api/videos/jobs/${id}`, body: null, query: "" });
    await studio.worked();
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id } });
    assert.equal(job.status, "done", JSON.stringify(job.errorMessage));
    assert.equal(JSON.parse(job.inputJson).mcpMustBeFree, true);
  };
  const view = async () => {
    const reply = await clip.answer({ method: "GET", path: `/api/editor-projects/${clip.id}/pending-edit`, query: "?movement=1", body: null });
    assert.equal(reply?.status, 200);
    return (reply!.body as { windows: { index: number; movementAvailable: boolean; movement?: string }[] }).windows;
  };
  const expected = [true, false, false, false, false, false, false];
  assert.deepEqual((await view()).map(w => w.movementAvailable), expected);
  const state = await tools.getEditStateTool(user.id, jobId);
  assert("windows" in state, JSON.stringify(state));
  assert.deepEqual(state.windows.map(w => w.movementAvailable), expected);
  assert.deepEqual(state.windows.map(w => w.allowedMovements), expected.map(yes => yes ? BROLL_MOVEMENTS : []));
  for (let index = 1; index < base.length; index++) {
    await save(index, { movement: "in" }, 400);
    await apply([{ index, movement: "in" }], 400);
    assert("error" in await tools.setBrollStyleTool(user, { jobId, windowIndex: index, movement: "in" }));
  }
  for (const movement of invalid) {
    assert(!tools.setBrollStyleInputShape.movement.safeParse(movement).success);
    await save(0, { movement }, 400);
    await apply([{ index: 0, movement }], 400);
  }
  assert("error" in await tools.setBrollStyleTool(user, { jobId, movement: "still" }));
  for (const i of [1, 3, 6]) {
    const forged = { src: base[i].src, stillImage: true, movement: "left", stillShotCount: 1, movementAvailable: true, width: 4096 };
    await apply([{ index: 0, ...forged }], 400);
    await save(0, forged, 400);
  }
  // A ready image import can replace an ordinary video. A video import with
  // identical dimensions cannot opt in by claiming it came from a photo.
  for (const purpose of ["broll_image", "broll_video"]) {
    const name = `upload-${purpose}.mp4`;
    const src = `/api/stocks/${name}`;
    fixture(join("stocks", name));
    await prisma.mediaImport.create({ data: { userId: user.id, purpose, source: "upload", status: "ready",
      resultSrc: src, durationMs: 4000, deadlineAt: new Date(Date.now() + 60000) } });
    const edit = { src, replacementKind: "upload", movement: "right", stillImage: true };
    if (purpose === "broll_video") {
      await save(6, edit, 400);
      await apply([{ index: 6, ...edit }], 400);
      await save(6, { src, replacementKind: "upload" });
      assert(!(await view())[6].movementAvailable);
      assert.equal((await clip.draft())!.windowEdits[0].movement, undefined);
    } else {
      await save(6, edit);
      assert.equal((await view())[6].movement, "right");
      assert((await view())[6].movementAvailable);
    }
  }
  await save(6, null);
  await save(0, { transition: "cut" });
  const old = await clip.draft();
  assert.deepEqual(draftLib.parsePendingEditDraft(JSON.stringify(old))?.windowEdits, old?.windowEdits);
  await save(0, { movement: "up" });
  const saved = (await clip.draft())!;
  assert.equal(saved.windowEdits[0].movement, "up");
  assert(draftLib.stillFreeOnly(saved.freeOnly, { windowEdits: [{ index: 0, movement: "up" }] }));
  assert(!draftLib.stillFreeOnly(saved.freeOnly, { windowEdits: [{ index: 0, movement: "in" }] }));
  assert.equal((await view())[0].movement, "up");
  const resolved = await draftLib.pendingEditForWebResolved(user.id, await clip.row());
  assert.deepEqual(resolved?.draft.windowEdits, [{ index: 0, movement: "up" }]);
  await save(0, { fit: "contain" });
  assert.equal((await clip.draft())!.windowEdits[0].movement, undefined);
  assert(!(await view())[0].movementAvailable);
  await save(0, null);
  await apply([{ index: 0, movement: "left" }]);
  assert.equal((await clip.windowsInClip())[0].movement, "left");
  await save(0, { replacementKind: "original" });
  const original = await draftLib.pendingEditForWebResolved(user.id, await clip.row());
  assert.equal(original?.draft.windowEdits?.[0].src, base[0].src);
  await save(0, null);
  const style = (movement: typeof BROLL_MOVEMENTS[number]) => tools.setBrollStyleTool(user, { jobId, windowIndex: 0, movement });
  for (const movement of BROLL_MOVEMENTS) {
    const changed = await style(movement);
    assert("ok" in changed, JSON.stringify(changed));
  }
  assert("ok" in await tools.setBrollStyleTool(user, { jobId, windowIndex: 0, fit: "contain" }));
  assert.equal((await clip.draft())!.windowEdits[0].movement, undefined);
  await tools.discardEditsTool(user.id, jobId);
  assert.deepEqual((await clip.draft())!.windowEdits, []);
  assert("ok" in await style("up"));
  assert("ok" in await tools.replaceBrollWindowTool(user, { jobId, windowIndex: 0, source: "original" }));
  assert.equal((await clip.draft())!.windowEdits[0]?.movement, undefined);
  const restored = await tools.exportVideoTool(user, jobId);
  assert.equal((restored as { status: string }).status, "rerendering", JSON.stringify(restored));
  await clip.goAnd(async () => {});
  assert.equal((await clip.windowsInClip())[0].movement, undefined);
  assert.equal((await clip.windowsInClip())[0].provider, "runpod");
  await clip.goAnd(async () => {});
  assert("ok" in await style("in"));
  assert("ok" in await tools.replaceBrollWindowTool(user, { jobId, windowIndex: 0, splitAtMs: 1480 }));
  assert.equal((await view())[1].movement, "in");
  assert("ok" in await tools.setBrollStyleTool(user, { jobId, windowIndex: 7, movement: "out" }));
  const result = await tools.exportVideoTool(user, jobId);
  assert.equal((result as { status: string }).status, "rerendering", JSON.stringify(result));
  await clip.goAnd(async () => {});
  assert.deepEqual((await clip.windowsInClip()).slice(0, 2).map(w => w.movement), ["in", "out"]);
  await clip.goAnd(async () => {});
  assert.equal((await clip.jobs("export")).at(-1)?.status, "done");
  console.log("PASS web, jobs, MCP, hostile claims, old drafts, discard, restore, free worker and chained export");
}
