// node --conditions=react-server --import tsx scripts/verify-headline-start.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";
import { channel } from "node:diagnostics_channel";
import { utimesSync, writeFileSync } from "node:fs";
import { DEFAULT_V2_SUB, buildV2BurnConfig } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import {
  headlineHookEndFrame, headlineHookEndMs, headlineStartFrame, isHeadlineHookActive,
  normalizeHeadlineHook, savedHeadlineHook, timeOfStyle,
} from "../src/lib/headline-hook";
import { coordinateSubtitlePopups, subtitleWaitsForHeadline } from "../src/lib/face-safe-placement";
import { previewCaptions } from "../src/lib/overlay-caption-placement";
import { positionOpeningTitle, titleForPreview, titleOver } from "../src/lib/title-placement";
import { planTransitionSfxCues } from "../src/lib/transition-sfx";
import { computeBurnRenderPlan } from "../src/lib/render/burn-overlay-compositor";
import { openStudio } from "./clip-studio-server";

const load = createRequire(resolve("scripts/verify-headline-start.ts"));
const old = { enabled: true, headline: "TEST", durationMs: 3000, preset: "clean", topPercent: 30 } as const;
const later = { ...old, startMs: 1000 };
const captions = [{ startMs: 0, endMs: 5000, text: old.headline }];
const dims = { width: 540, height: 960, fps: 30, durationInFrames: 150 };
const burn = (hook: typeof old, hold = 0) => buildV2BurnConfig("/api/renders/test.mp4", captions, 5000,
  { ...DEFAULT_V2_SUB, verticalPos: 30 }, 30, {}, undefined, undefined, hook, hold);

function rules() {
  for (const startMs of [-1, 0.5, NaN, Infinity, null, {}, [], "5", Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(normalizeHeadlineHook({ ...old, startMs }), null);
  }
  for (const wholeClip of ["false", null, 1, [], {}]) assert.equal(normalizeHeadlineHook({ ...old, wholeClip }), null);
  assert.deepEqual(savedHeadlineHook(old), old);
  assert.deepEqual(normalizeHeadlineHook({ ...old, startMs: 0, wholeClip: false }), old);
  assert.equal(savedHeadlineHook({ ...later, durationMs: 2800 })?.durationMs, 2800);
  assert.equal(savedHeadlineHook({ ...old, startMs: 90000 })?.startMs, 90000);
  assert.equal(normalizeHeadlineHook({ ...later, startMs: 90000 }, 5000)?.startMs, 2000);
  assert.equal(normalizeHeadlineHook({ ...later, durationMs: 999999 }, 90000)?.durationMs, 20000);
  const opening = { ...later, look: 2 as const, leadText: "", leaveAtMs: 1800 };
  assert.equal(headlineHookEndMs(positionOpeningTitle(opening, [], 30, [], captions), 5000), 4000);
  assert.equal(titleOver(opening, [], 30, captions).endMs, 0);
  const whole = { ...opening, wholeClip: true };
  assert.equal(timeOfStyle(old, later).startMs, 1000);
  assert.equal(timeOfStyle(old, whole).wholeClip, true);
  for (const duration of [500, 1800, 8000, 25000, 91234]) {
    const read = normalizeHeadlineHook(whole, duration)!;
    assert.equal(read.leaveAtMs, undefined);
    assert.equal(read.startMs ?? 0, 0);
    assert.equal(read.durationMs, duration);
    assert.equal(headlineHookEndMs(read, duration + 10000), duration + 10000);
    assert.equal(headlineHookEndFrame(read, 30, 9), 9);
  }
  assert.equal(burn(whole, 2000).headlineHook?.durationMs, 7000);
  const tail = { ...later, startMs: 4000 };
  assert.equal(burn(tail, 2000).headlineHook?.startMs, 4000);
  const rows = previewCaptions(captions, { fps: 30, clipMs: 5000, topPercent: 30, look: 2,
    headlineHook: later, suppressUntilMs: 4000 });
  assert.deepEqual(rows.map(c => [c.visibleStart, c.dur]), [[0, 30], [120, 30]]);
  assert.equal(previewCaptions(captions, { fps: 30, topPercent: 80, headlineHook: later })[0].dur, 150);
  for (const faceY of [0.1, 0.65]) {
    const faceBoxes = [{ x: 0.25, width: 0.5, y: faceY, height: 0.3 }];
    for (let topPercent = 10; topPercent <= 95; topPercent++) {
      for (const headline of ["TEST", "TEST\nTWO"]) {
        const hook = normalizeHeadlineHook({ ...whole, headline }, 5000)!;
        const placed = titleForPreview(hook, { shotFaceZones: [{ startMs: 0, endMs: 5000, faceBoxes }] }, topPercent);
        assert(Math.abs(topPercent - placed.topPercent) >= 28);
        assert(!subtitleWaitsForHeadline(topPercent, placed));
        const popup = coordinateSubtitlePopups({ popups: [{ start: 0, end: 150, topPercent }],
          fps: 30, resolveFaceBoxesAtMs: () => faceBoxes, headlineHook: placed, hookEndFrame: 150 })[0];
        assert.equal(popup.dur, 150);
        assert(Math.abs(popup.topPercent - placed.topPercent) >= 28);
        const preview = previewCaptions(captions, { fps: 30, headlineHook: placed, look: 2, topPercent,
          resolveFaceBoxesAtMs: () => faceBoxes, suppressUntilMs: 5000 })[0];
        assert.equal(preview.dur, 150);
        assert.equal(preview.topPercent, popup.topPercent);
      }
    }
  }
  assert.equal(planTransitionSfxCues({ sfxMode: "subtle", headlineStartMs: 1000, brollStartTimesSec: [1] })[0].timeSec, 1.08);
  for (const frames of [1, 2, 3]) {
    const popup = { start: 0, end: 90 + frames * 2, topPercent: 30 };
    const pieces = coordinateSubtitlePopups({ popups: [popup], fps: 30,
      headlineHook: { ...later, startMs: Math.floor(frames * 1000 / 30) }, hookEndFrame: 90 + frames });
    assert.deepEqual(pieces.map(p => p.dur), frames < 3 ? [] : [3, 3]);
    const legacy = coordinateSubtitlePopups({ popups: [popup], fps: 30, headlineHook: old, hookEndFrame: 90 + frames });
    assert.deepEqual(legacy.map(p => p.dur), [frames]);
  }
  const trimmed = coordinateSubtitlePopups({ popups: [
    { start: 0, end: 121, text: "already visible", topPercent: 30 },
    { start: 121, end: 140, text: "next", topPercent: 30 },
  ], fps: 30, headlineHook: later, hookEndFrame: 120 });
  assert.deepEqual(trimmed.map(p => p.dur), [30, 19]);
  assert.equal(trimmed[1].saidBefore, undefined);
  assert.equal(headlineStartFrame(later, 30), 30);
  assert.equal(headlineHookEndFrame(later, 30, 150), 120);
  console.log("PASS timing, hold, opening, both caption pieces, face and height sweep");
}

async function frames(legacy: boolean) {
  const { withMovie, media, hash, audioBytes } = await import("./timeline-render-fixture");
  const input = burn(old);
  const plan = computeBurnRenderPlan(input, dims);
  // Reference fixture from before timeline edits, including the sparse leader/cache schedule.
  assert.equal(hash(JSON.stringify(input)), "be6d6b2ef7e5726da1887883b0c72e6affa2914bb6a0047d1e85b2a631bbae4f");
  assert.equal(hash(JSON.stringify(plan.actions)), "4836d7fa39114960535c544d2e8dec294d2d7c17a2329b394dcddfe55f7412d2");
  assert.deepEqual(burn({ ...old, ...{ startMs: 0, wholeClip: false } }), input);
  await withMovie(async ({ url, render }) => {
    if (legacy) {
      for (const fast of [true, false]) {
        const { video } = await render({ ...input, videoUrl: url + "/base.mp4" }, fast);
        console.log("Legacy bytes", fast, hash(media("-i", video, "-map", "0:v", "-c:v", "copy", "-f", "h264", "-")), hash(audioBytes(video)));
      }
      return;
    }
    const props = { ...burn(later), videoUrl: url + "/base.mp4", keywordPopups: [] };
    const actions = computeBurnRenderPlan(props, dims).actions;
    const sample = [29, 30, 33, 75, 116, 119, 120, 121];
    const movies: Buffer[] = [];
    for (const fast of [true, false]) {
      const { video } = await render(props, fast);
      movies.push(media("-i", video, "-vf", "select=" + sample.map(f => "eq(n\\," + f + ")").join("+"),
        "-vsync", "0", "-pix_fmt", "gray", "-f", "rawvideo", "-"));
    }
    const size = dims.width * dims.height;
    for (const [i, frame] of sample.entries()) {
      const active = isHeadlineHookActive(later, frame * 1000 / 30, 5000);
      assert.equal(actions[frame].kind === "chromium_direct", active);
      const [a, b] = movies.map(movie => movie.subarray(i * size, (i + 1) * size));
      assert.equal(a.length, size);
      assert.equal(b.length, size);
      const energy = (buf: Buffer) => buf.reduce((n, x) => n + x, 0);
      const diff = a.reduce((n, x, j) => n + Math.abs(x - b[j]), 0);
      // JPEG vs lossless overlays, then H.264. Limit both full-frame MAE
      // and visible-ink error, so a missing small title cannot pass on black.
      assert(diff / size < 1.5 && diff < Math.max(5000, energy(b) * 0.15), JSON.stringify({ frame, diff, ink: energy(b) }));
      const { headlineHookMotionAt } = await import("../src/remotion/HeadlineHookView");
      const opacity = active ? headlineHookMotionAt((frame - 30) * 1000 / 30, later.durationMs, later).opacity : 0;
      assert.equal(energy(a) > 5000, opacity > 0.01, String(frame));
    }
    console.log("PASS preview, sparse burn and Remotion, frames", sample);

    // The spoken card repeats the title. At the midpoint there must be
    // independent visible ink in the subtitle band and in the moved title.
    const all = { ...old, wholeClip: true };
    const together = { ...burn(all), videoUrl: url + "/base.mp4" };
    const position = titleForPreview(all, {}, 30);
    assert(position.topPercent > 60);
    const midpoints: Buffer[] = [];
    for (const fast of [true, false]) {
      const { video } = await render(together, fast);
      const frame = media("-ss", "2.5", "-i", video, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-");
      assert.equal(frame.length, size);
      for (const y of [30, position.topPercent]) {
        const band = frame.subarray(size * (y - 12) / 100, size * (y + 12) / 100);
        assert(band.filter(pixel => pixel > 100).length > 100, "missing text at " + y);
      }
      midpoints.push(frame);
    }
    assert(midpoints[0].reduce((n, x, j) => n + Math.abs(x - midpoints[1][j]), 0) / size < 1.5);
    console.log("PASS whole-clip title and repeated subtitle together in both files");
  });
}

async function server() {
  const studio = await openStudio(undefined, { charges: true });
  const api = load("../src/lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools");
  const { describeRequestedExport, nextExportReuseKey } = load("../src/lib/export-reuse") as typeof import("../src/lib/export-reuse");
  const key = async (hook: typeof old) => {
    const content = await describeRequestedExport({
      sourceJobId: "base", overlay: { ...burn(hook) },
      logoStaging: async () => ({ userId: "", plan: "FREE", brandVisualAllowed: false, rawLogoOverlay: null }),
      editSnapshot: { version: 1, captions, originalCaptions: captions, captionOverrides: {}, cardLen: "sentence",
        subtitleConfig: DEFAULT_V2_SUB, videoUrl: "/api/renders/test.mp4",
        preview: { captions, config: {}, voiceUrl: "", audioDurationMs: 5000 } },
    });
    assert(content);
    return nextExportReuseKey("", content);
  };
  const previousKey = await key(old);
  assert.equal(previousKey, "export-reuse:base:09fdf7ef9941d1f413bcc503cecd4f7dbc366bc255ac48d0951f513ae456f655:0");
  assert.equal(await key({ ...old, ...{ startMs: 0, wholeClip: false } }), previousKey);
  assert.notEqual(await key(later), previousKey);
  const clip = await studio.clip({ lines: ["test"], durationMs: 5000, draft: { headlineHook: { ...later, startMs: 90000 } } });
  const jobId = clip.root.id;
  const user = await studio.prisma.user.findUniqueOrThrow({ where: { id: clip.userId } });
  const initial = await api.getEditStateTool(user.id, jobId);
  assert("headlineHook" in initial && initial.headlineHook?.startMs === 2000);
  assert.equal(initial.allowed.headlineHook.startMs.max, 2000);
  const set = (patch: object) => api.setHeadlineHookTool(user.id, { jobId, ...patch });
  assert("code" in await set({ startMs: -1 }));
  assert("code" in await api.batchEditVideoTool(user, { jobId, ...{ headlineHookWholeClip: "bad" } } as never));
  assert("ok" in await set({ wholeClip: true }));
  assert("ok" in await api.setTailHoldTool(user.id, { jobId, tailHoldMs: 2000 }));
  assert.equal((await clip.draft())?.headlineHook?.durationMs, 7000);
  const updated = await api.batchEditVideoTool(user, { jobId, headlineHookStartMs: 3000, headlineHookDurationMs: 3000, tailHoldMs: 1000 });
  assert("ok" in updated, JSON.stringify(updated));
  assert.equal((await clip.draft())?.headlineHook?.startMs, 3000);
  assert.deepEqual((await clip.draft())?.windowEdits, []);
  assert("ok" in await api.discardEditsTool(user.id, jobId));
  assert.equal((await clip.draft())?.headlineHook?.startMs, 2000);
  console.log("PASS saved project, batch, MCP, discard");

  // The last movement follow-ups share get_edit_state and batch_edit_video.
  const photo = await studio.clip({ lines: ["still"], durationMs: 5000, windows: [{ provider: "runpod" }] });
  const owner = await studio.prisma.user.findUniqueOrThrow({ where: { id: photo.userId } });
  const stock = join("stocks", basename(String((await photo.windowsInClip())[0].src)));
  const move = () => api.batchEditVideoTool(owner, { jobId: photo.root.id, brollWindowIndex: 0, brollMovement: "left" });
  const inspect = () => api.getEditStateTool(owner.id, photo.root.id);
  const children: { spawnfile: string }[] = [];
  const collect = (ev: unknown) => { children.push((ev as { process: { spawnfile: string } }).process); };
  const count = () => children.filter(child => /ffprobe(\.exe)?$/i.test(child.spawnfile)).length;
  const events = channel("child_process");
  events.subscribe(collect);
  try {
    writeFileSync(stock, "broken");
    await inspect();
    await inspect();
    assert.equal(count(), 2, "a failed probe is never cached");
    const refusal = await move();
    assert("code" in refusal && refusal.next.includes("allowedMovements"), JSON.stringify(refusal));
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=s=1080x1920:r=30:d=5", "-preset", "ultrafast", "-threads", "2", stock]);
    const before = count();
    await inspect();
    await inspect();
    assert.equal(count(), before + 1, "one probe after replacement");
    const moved = await move();
    assert("ok" in moved, JSON.stringify(moved));
    assert.equal((await photo.draft())?.windowEdits[0]?.movement, "left");
    assert.equal(count(), before + 1);
    // A fresh mtime would force a probe if an overlay save opened a picture.
    utimesSync(stock, 1, 1);
    assert("ok" in await api.setHeadlineHookTool(owner.id, { jobId: photo.root.id, ...later }));
    assert("ok" in await api.setBackgroundMusicTool(owner.id, { jobId: photo.root.id, voiceVolume: 0.5 }));
    assert.equal(count(), before + 1);
    const request = await api.exportVideoTool(owner, photo.root.id);
    assert("status" in request && request.status === "rerendering", JSON.stringify(request));
    assert(count() > before + 1, "check the changed file again at export");
    await photo.goAnd(async () => {});
    const rerender = await studio.prisma.videoJob.findUniqueOrThrow({ where: { id: request.rerenderJobId } });
    assert.equal(rerender.status, "done", rerender.errorMessage ?? rerender.errorCode ?? "");
    await photo.goAnd(async () => {});
    const job = (await photo.jobs("export")).at(-1);
    assert(job && job.status === "done", job?.errorMessage ?? "missing chained export");
    const input = JSON.parse(job.inputJson);
    assert.equal(input.mcpMustBeFree, true);
    assert.equal(input.subtitleOverlayConfig.audioMix.voiceVolume, 0.5);
    assert.equal(input.subtitleOverlayConfig.headlineHook.startMs, 1000);
  } finally {
    events.unsubscribe(collect);
  }
  console.log("PASS movement batch, refusal hint and file probe cache");
}

async function main() {
  if (process.argv.includes("--legacy")) return frames(true);
  if (process.argv.includes("--frames")) return frames(false);
  rules();
  if (!process.argv.includes("--server")) execFileSync(process.execPath, ["--import", "tsx", process.argv[1], "--frames"], { stdio: "inherit" });
  await server();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
