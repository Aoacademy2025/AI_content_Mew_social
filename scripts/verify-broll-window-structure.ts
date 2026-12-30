// Run with node --conditions=react-server --import tsx scripts/verify-broll-window-structure.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { mergeWindowEdits, validateWindowEdits, type WindowEdit } from "../src/lib/broll-rerender";
import { changePictureStructure, MAX_BROLL_WINDOW_EDITS, pictureLayout } from "../src/lib/broll-window-structure";
import { buildBrollRenderCoverage, coverBrollTimeline, type BrollCoverageAsset } from "../src/lib/broll-coverage";
import { planCutawayRecomposite, sceneRerollBeatTarget, cutawayTimelineSourceFromJob } from "../src/lib/cutaway-plan";
import { externalWindowStates, authorExternalMediaPlan } from "../src/lib/external-media";
import { firstCardWindow, presenterWindows } from "../src/lib/restyled-cards";
import { DEFAULT_V2_SUB } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { openStudio, type StudioClip } from "./clip-studio-server";

const base = Array.from({ length: 3 }, (_, i) => ({
  src: `/api/stocks/test-${i}.mp4`, start: i * 3, end: i * 3 + 3, clipOffset: 1, clipDuration: 20, transition: "cut",
}));
const split = { index: 3, splitFrom: 0, start: 1.5 };
const remove = { index: 1, removed: true as const };

function merge(source: unknown[], edits: WindowEdit[]) {
  const result = mergeWindowEdits(source, edits);
  assert("bgVideos" in result, JSON.stringify(result));
  return result;
}

function rules() {
  assert.deepEqual(mergeWindowEdits(base, [{ index: 3, enabled: false }]),
    { error: "ตำแหน่งช่วง b-roll เกินจำนวนที่มี (3 ช่วง)" });
  const before = structuredClone(base);
  const { bgVideos, layout } = merge(base, [split, remove]);
  assert.deepEqual(base, before);
  assert.deepEqual(layout?.map(w => [w.index, w.baseIndex, w.start, w.end]), [[0, 0, 0, 1.5], [3, 0, 1.5, 6], [2, 2, 6, 9]]);
  assert.deepEqual(bgVideos.map(w => [w.originalIndex, w.clipOffset]), [[0, 1], [0, 2.5], [2, 1]]);
  assert.equal(bgVideos[0].src, bgVideos[1].src);
  assert.deepEqual(merge(bgVideos, [{ index: 3, splitFrom: 1, start: 3 }]).bgVideos.map(w => w.originalIndex), [0, 0, 0, 2]);
  assert.equal(merge(base, [{ index: 0, removed: true }]).bgVideos[0].start, 0);
  assert.equal(merge(base, [{ index: 2, removed: true }]).bgVideos.at(-1)?.end, 9);
  assert.deepEqual(planCutawayRecomposite(bgVideos, [{ start: 6, end: 9 }], layout!.map(w => base[w.baseIndex])).personRanges,
    [{ start: 6, end: 9 }]);
  const external = authorExternalMediaPlan({ bgVideos: base });
  const states = externalWindowStates(external, { bgVideos }, layout);
  assert.deepEqual(states.map(w => [w.index, w.state]), [[0, "unfilled"], [3, "unfilled"], [2, "unfilled"]]);
  assert.deepEqual(sceneRerollBeatTarget(2, cutawayTimelineSourceFromJob({
    outputJson: JSON.stringify({ preview: { config: { bgVideos: [{}, {}, { originalBeat: 7 }] } } }),
  })), { kind: "broll", visualBeatSequence: 7 });
  for (const edits of [
    [{ index: -1, removed: true }], [{ index: 99, removed: true }], [{ ...split, index: 6 }],
    [{ ...split, splitFrom: 77 }], [{ ...split, splitFrom: 0.5 }], [{ ...split, start: NaN }],
    [{ ...split, start: 0.999 }], [{ ...split, start: 2.001 }], [{ ...split, removed: true }],
    [split, { index: 4, splitFrom: 3, start: 2.5 }], [split, { ...split, index: 4 }],
    [split, { index: 0, removed: true }], [remove, { index: 2, start: 6.1 }],
    [remove, { index: 2, start: 5.9 }], [remove, { index: 2, end: 10 }],
    base.map((_, index) => ({ index, removed: true })), Array(MAX_BROLL_WINDOW_EDITS + 1).fill(split),
  ] as WindowEdit[][]) assert("error" in mergeWindowEdits(base, edits), JSON.stringify(edits.slice(0, 4)));
  for (const bad of [[{ ...split, removed: true }], [split, split], [{ ...split, start: Infinity }],
    [{ ...remove, src: base[1].src }], [{ ...split, splitFrom: -1 }], Array(MAX_BROLL_WINDOW_EDITS + 1).fill(remove)]) {
    assert("error" in validateWindowEdits(bad));
  }
  assert("error" in changePictureStructure(base.slice(0, 1), [], { index: 0 }, { remove: true }));
  assert("error" in changePictureStructure(base, [split], { index: 3 }, { splitAtMs: 2500 }));
  const spans = [
    { index: 0, baseIndex: 0, startMs: 0, endMs: 1500 },
    { index: 3, baseIndex: 0, startMs: 1500, endMs: 3000 },
    { index: 1, baseIndex: 1, startMs: 3000, endMs: 9000 },
  ];
  const bookend = { config: { bgVideos: base }, avatarMode: "bookend", avatarIntroSecs: 1.5 };
  assert.deepEqual([...presenterWindows(bookend, spans, 9000)], [0]);
  const speaker = { config: { bgVideos: [{ ...base[0], brollEnabled: false }, base[1]] }, avatarModel: "upload-cutaway" };
  assert.deepEqual([...presenterWindows(speaker, spans, 9000)], [0, 3]);
  assert.equal(firstCardWindow(speaker, spans, 9000), 1);
  const old = [{ ...base[0], end: 2.8 }, ...base.slice(1)];
  assert.equal(merge(old, [{ index: 1, src: base[2].src }]).bgVideos[1].src, base[2].src);
  assert("error" in mergeWindowEdits(old, [{ index: 1, end: 5 }, { index: 2, start: 5 }]));
  assert("error" in mergeWindowEdits(old, [split]));
  console.log("PASS atomic validation, provenance, ownership and cutaway positions");
}

function randomModel() {
  let seed = 214;
  const random = (max: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % max);
  for (let trial = 0; trial < 500; trial++) {
    const count = 1 + random(24);
    const source = Array.from({ length: count }, (_, index) => ({ ...base[0], start: index * 4, end: (index + 1) * 4 }));
    const model = source.map(({ start, end }, index) => ({ start, end, index }));
    const edits: WindowEdit[] = [];
    let next = count;
    for (let step = 0; step < count; step++) {
      const position = random(model.length);
      const row = model[position];
      if (row.index >= count || edits.some(e => e.splitFrom === row.index)) continue;
      if (random(3) === 0 && model.length > 1) {
        edits.push({ index: row.index, removed: true });
        model.splice(position, 1);
        if (position) model[position - 1].end = row.end;
        else model[0].start = row.start;
      } else {
        const cut = row.start + 1 + random(row.end - row.start - 1);
        edits.push({ index: next, splitFrom: row.index, start: cut });
        model.splice(position + 1, 0, { index: next++, start: cut, end: row.end });
        row.end = cut;
      }
      const layout = pictureLayout(source, edits);
      assert(Array.isArray(layout), JSON.stringify({ trial, edits }));
      assert.deepEqual(layout.map(({ start, end, index }) => ({ start, end, index })), model);
      const windows = merge(source, edits).bgVideos;
      let total = 0;
      for (const w of windows) {
        assert.equal(w.start, total);
        assert(Number(w.end) - total >= 1);
        total = Number(w.end);
      }
      assert.equal(total, count * 4);
    }
  }
  console.log("PASS 500 seeded comparisons with an independent splice model");
}

// Compare *rendered* source frames. The target list alone cannot show a short
// file borrowing footage from the next window and advancing its playback.
function deletionFrames() {
  const frame = (time: number) => Math.ceil(time * 30 - 1e-6);
  function film(rows: BrollCoverageAsset[], seconds: number) {
    const { coverage } = buildBrollRenderCoverage(rows.map(asset => ({
      asset, actualDurationSec: asset.clipDuration!, probeRequired: true,
    })), seconds, 30);
    assert(coverage.complete);
    const clock = Array<string>(seconds * 30);
    for (const segment of coverage.segments) {
      const start = frame(segment.start);
      const offset = Math.round(segment.clipOffset! * 30);
      for (let i = start; i < frame(segment.end); i++) clock[i] = segment.src + "@" + (offset + i - start);
    }
    return clock;
  }

  const repeated = [base[0], base[1], { ...base[2], src: base[0].src, clipOffset: 0 }];
  const original = film(repeated, 9);
  const withoutFirst = film(merge(repeated, [{ index: 0, removed: true }]).bgVideos as BrollCoverageAsset[], 9);
  assert.deepEqual(withoutFirst.slice(90), original.slice(90), "keep the next picture on its old clock");
  const withoutMiddle = film(merge(repeated, [remove]).bgVideos as BrollCoverageAsset[], 9);
  assert.deepEqual(withoutMiddle.slice(180), original.slice(180), "same file in two separate windows");

  let seed = 10180;
  const random = (n: number) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  let borrowed = 0;
  for (let trial = 0; trial < 10180; trial++) {
    const seconds = 6 + random(21);
    const count = 2 + random(Math.min(6, Math.floor(seconds / 2) - 1));
    const bounds = Array.from({ length: count + 1 }, (_, i) => Math.round(i * seconds * 1000 / count) / 1000);
    const windows = bounds.slice(0, -1).map((start, i) => {
      const kind = random(5);
      return {
        src: "film" + i, sourceIndex: i, start, end: bounds[i + 1], clipOffset: 0,
        clipDuration: kind === 0 ? seconds : 6 + random(21),
        ...(kind === 0 ? { timelineAligned: true } : kind === 1 ? { stillImage: true } : {}),
      };
    });
    const model = windows.map((w, index) => ({ start: w.start, end: w.end, index }));
    const edits: WindowEdit[] = [];
    const available = windows.map((_, i) => i);
    const splits = random(Math.min(3, count) + 1);
    for (let j = 0; j < splits; j++) {
      const [id] = available.splice(random(available.length), 1);
      const pos = model.findIndex(w => w.index === id);
      const w = model[pos];
      const cut = (Math.round(w.start * 1000) + 1000 + random(Math.round((w.end - w.start) * 1000) - 1999)) / 1000;
      edits.push({ index: count + j, splitFrom: id, start: cut });
      model.splice(pos + 1, 0, { index: count + j, start: cut, end: w.end });
      w.end = cut;
    }
    const before = merge(windows, edits).bgVideos as BrollCoverageAsset[];
    const after = merge(before, [remove]).bgVideos as BrollCoverageAsset[];
    const [gone] = model.splice(1, 1);
    model[0].end = gone.end;
    assert.deepEqual(after.map(w => [w.start, w.end]), model.map(w => [w.start, w.end]));
    const a = film(before, seconds);
    const b = film(after, seconds);
    let replacedFiller = false;
    for (let i = 0; i < seconds * 30; i++) {
      assert(a[i] && b[i]);
      if ((i >= frame(gone.start) && i < frame(gone.end)) || a[i] === b[i]) continue;
      // Before deletion, even the preceding window could show the deleted
      // picture as filler. That source must go away with its window.
      if (i < frame(gone.start) && before[1].src !== before[0].src && a[i].startsWith(before[1].src + "@")) {
        assert(b[i].startsWith(before[0].src + "@"));
        replacedFiller = true;
      } else {
        assert.fail(JSON.stringify({ trial, i, before: a[i], after: b[i] }));
      }
    }
    if (replacedFiller) borrowed++;
  }
  console.log("PASS 10180 source-frame comparisons, deleted picture previously used as filler in", borrowed);
}

function render() {
  // Run the render route's coverage pass, then cut two lossless segments from a numbered frame clock.
  const result = merge(base.slice(0, 2), [{ ...split, index: 2, start: 1.48, fit: "contain" }, remove]);
  const desired = result.bgVideos as BrollCoverageAsset[];
  const segments = coverBrollTimeline(desired, desired, 6, 30).segments;
  assert.equal(segments.length, 2);
  const frames = (filters: string) => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i",
    "nullsrc=s=32x32:r=30:d=8,geq=lum=N:cb=128:cr=128", "-filter_complex", filters, "-map", "[out]",
    "-pix_fmt", "yuv420p", "-threads", "1", "-f", "rawvideo", "-"]);
  const cuts = segments.map(({ start, end, clipOffset }, i) =>
    `[s${i}]trim=start_frame=${Math.round(clipOffset! * 30)}:end_frame=${Math.round((clipOffset! + end - start) * 30)},setpts=PTS-STARTPTS[v${i}]`);
  const film = frames(`[0:v]split[s0][s1];${cuts.join(";")};[v0][v1]concat=n=2:v=1:a=0[out]`);
  const reference = frames("[0:v]trim=start_frame=30:end_frame=210,setpts=PTS-STARTPTS[out]");
  assert(film.equals(reference));
  const at = (i: number) => film[i * 32 * 32 * 3 / 2];
  assert.deepEqual([at(44), at(45)], [74, 75]);
  console.log("PASS ffmpeg split + delete, all 180 frames identical to uninterrupted frames 30–209, cut 74 → 75");
}

async function server() {
  const load = createRequire(join(process.cwd(), "scripts/verify-broll-window-structure.ts"));
  const studio = await openStudio(undefined, { charges: true });
  const { prisma } = studio;
  const tools = load("../src/lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools");
  const pending = load("../src/lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const { firstPicturesForWeb } = load("../src/lib/pending-broll-media.server") as typeof import("../src/lib/pending-broll-media.server");
  const { buildMediaReferenceGraph } = load("../src/lib/media-reference-graph") as typeof import("../src/lib/media-reference-graph");
  const make = () => studio.clip({ lines: ["หนึ่ง", "สอง", "สาม"], durationMs: 9000 });
  const clip = await make();
  const initial = await clip.windowsInClip();
  let turn = 0;
  const save = async (c: StudioClip, edits: unknown[], status = 200) => {
    const project = await c.row();
    const reply = await c.answer({ method: "PUT", path: `/api/editor-projects/${c.id}/subtitle-draft`, query: "", body: {
      baseJobId: project.activeJobId, expectedRevision: project.pendingEditRevision, windows: edits.map(edit => ({ index: (edit as WindowEdit).index, edit })),
      captions: [{ text: "หนึ่ง สอง สาม", startMs: 0, endMs: 9000, tag: "body" }], captionOverrides: {}, subtitleConfig: DEFAULT_V2_SUB,
      cardLen: "sentence", tailHoldMs: 0, freeOnly: true, brollTransition: "cut",
    } });
    assert.equal(reply?.status, status, JSON.stringify(reply));
    return reply?.body as { message?: string };
  };
  const apply = async (c: StudioClip, windowEdits: WindowEdit[], status = 200) => {
    const row = await c.row();
    const reply = await c.answer({ method: "POST", path: "/api/videos/jobs", query: "", body: {
      mode: "broll-rerender", sourceJobId: row.activeJobId, expectedPendingRevision: row.pendingEditRevision,
      idempotencyKey: `apply-structure-${++turn}`, windowEdits,
    } });
    assert.equal(reply?.status, status, JSON.stringify(reply));
    if (status !== 200) return reply?.body as { message?: string };
    const id = (reply!.body as { jobId: string }).jobId;
    await c.answer({ method: "GET", path: `/api/videos/jobs/${id}`, body: null, query: "" });
    await studio.worked();
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id } });
    assert.equal(job.status, "done", JSON.stringify(job.errorMessage));
    assert.equal((await c.row()).activeJobId, id);
    if (windowEdits.some(e => e.removed || e.splitFrom !== undefined)) assert.equal(JSON.parse(job.inputJson).mcpMustBeFree, true);
  };

  await save(clip, [{ index: 2, fit: "contain" }]);
  const legacy = await clip.draft();
  assert.deepEqual(pending.parsePendingEditDraft(JSON.stringify(legacy))?.windowEdits, legacy?.windowEdits);
  await save(clip, [{ ...split, splitFrom: 90 }], 400);
  await save(clip, [{ ...split, start: 2.999 }], 400);
  assert.deepEqual(await clip.draft(), legacy);
  const foreign = await make();
  const upload = (await foreign.answer({ method: "POST", path: "/api/videos/broll-window/upload", query: "", body: {} }))!.body as { src: string };
  await save(clip, [{ ...split, src: upload.src, replacementKind: "upload" }], 400);
  await apply(clip, [{ ...split, src: upload.src, replacementKind: "upload" }], 400);
  await apply(clip, [{ ...split, splitFrom: 99 }], 400);
  process.env.EDITOR_WINDOW_STRUCTURE = "0";
  await save(clip, [split], 503);
  await apply(clip, [split], 400);
  delete process.env.EDITOR_WINDOW_STRUCTURE;

  await save(clip, [split, remove]);
  const draft = (await clip.draft())!;
  assert(pending.stillFreeOnly(draft.freeOnly, { windowEdits: [split] }));
  assert(pending.stillFreeOnly(draft.freeOnly, { windowEdits: [remove] }));
  assert(!pending.stillFreeOnly(draft.freeOnly, { windowEdits: [{ index: 1, fit: "cover" }] }));
  process.env.EDITOR_WINDOW_STRUCTURE = "0";
  const moved = { ...split, start: 1.7 };
  await save(clip, [moved], 503);
  await apply(clip, [moved, remove], 400);
  assert.deepEqual(await clip.draft(), draft);
  await apply(clip, [remove], 409);
  await apply(clip, [split, remove]);
  delete process.env.EDITOR_WINDOW_STRUCTURE;
  assert.deepEqual((await clip.windowsInClip()).map(w => [w.originalIndex, w.originalBeat]), [[0, 0], [0, 0], [2, 2]]);
  assert.equal((await clip.draft())?.freeOnly?.windowEdits[0].fit, "contain");
  assert.equal((await clip.draft())?.brollTransition, "cut");
  await save(clip, [{ index: 0, removed: true }]);
  await apply(clip, [{ index: 0, removed: true }]);
  assert.deepEqual((await clip.windowsInClip()).map(w => w.originalIndex), [0, 2]);
  assert.equal((await clip.draft())?.freeOnly?.windowEdits[0].index, 1);
  assert.equal((await firstPicturesForWeb(clip.userId, clip.id))?.firstPictures[1]?.src, initial[2].src);
  console.log("PASS web save, foreign file refusal, free-only subset, rollback switch, two applies and rebase");

  const legacyGap = await studio.clip({ lines: ["หนึ่ง", "สอง", "สาม"], durationMs: 9000,
    windows: [{ end: 89 / 30 }] });
  assert.match((await save(legacyGap, [split], 400)).message ?? "", /1 เฟรม.*เปลี่ยนภาพ/);
  assert.match((await apply(legacyGap, [split], 400))?.message ?? "", /1 เฟรม.*เปลี่ยนภาพ/);
  const gapOwner = await prisma.user.findUniqueOrThrow({ where: { id: legacyGap.userId } });
  const refused = await tools.replaceBrollWindowTool(gapOwner, { jobId: legacyGap.root.id, windowIndex: 0, splitAtMs: 1500 });
  assert("message" in refused && /one-frame gap.*replace a picture/.test(refused.message), JSON.stringify(refused));
  await save(legacyGap, [{ index: 1, fit: "contain" }]);
  const off = await make();
  await save(off, [split]);
  process.env.EDITOR_WINDOW_STRUCTURE = "0";
  await save(off, [{ ...split, src: off.stock("news"), clipDuration: 7 }]);
  assert.equal((await off.draft())?.windowEdits[0].start, 1.5);
  const rev = await off.row();
  const discard = await off.answer({ method: "PUT", path: `/api/editor-projects/${off.id}/subtitle-draft`, query: "", body: {
    baseJobId: rev.activeJobId, expectedRevision: rev.pendingEditRevision, windows: [{ index: 3, edit: null }],
    captions: [{ text: "หนึ่ง สอง สาม", startMs: 0, endMs: 9000, tag: "body" }], captionOverrides: {}, subtitleConfig: DEFAULT_V2_SUB,
    cardLen: "sentence", tailHoldMs: 0, freeOnly: true,
  } });
  assert.equal(discard?.status, 200);
  assert.deepEqual((await off.draft())?.windowEdits, []);
  delete process.env.EDITOR_WINDOW_STRUCTURE;
  console.log("PASS legacy gap guidance in both languages, frozen cuts, replacement and discard");

  const agentClip = await make();
  const user = await prisma.user.findUniqueOrThrow({ where: { id: agentClip.userId } });
  const jobId = agentClip.root.id;
  const request = (windowIndex: number, more: object) => tools.replaceBrollWindowTool(user, { jobId, windowIndex, ...more });
  assert("error" in await tools.replaceBrollWindowTool(user, { jobId: clip.root.id, windowIndex: 0, remove: true }));
  process.env.EDITOR_WINDOW_STRUCTURE = "0";
  assert("error" in await request(0, { splitAtMs: 1500 }));
  delete process.env.EDITOR_WINDOW_STRUCTURE;
  const first = await request(0, { splitAtMs: 1500 });
  assert("newWindowIndex" in first && first.newWindowIndex === 3, JSON.stringify(first));
  assert("error" in await request(3, { splitAtMs: 2000 }));
  assert("ok" in await request(1, { remove: true }));
  assert("error" in await request(1, { source: "original" }));
  assert("ok" in await tools.setBrollStyleTool(user, { jobId, windowIndex: 3, fit: "contain" }));
  assert("ok" in await request(3, { source: "original" }));
  const state = await tools.getEditStateTool(user.id, jobId);
  assert("windows" in state, JSON.stringify(state));
  assert.deepEqual(state.windows.map(w => [w.index, w.startMs, w.endMs]), [[0, 0, 1500], [3, 1500, 6000], [2, 6000, 9000]]);
  const result = await tools.exportVideoTool(user, jobId) as { status: string };
  assert.equal(result.status, "rerendering", JSON.stringify(result));
  await agentClip.goAnd(async () => {});
  assert.deepEqual((await agentClip.windowsInClip()).map(w => w.originalIndex), [0, 0, 2]);
  assert.deepEqual((await agentClip.draft())?.agentChanges?.windows, [1]);
  assert.deepEqual((await agentClip.draft())?.windowEdits, []);
  await agentClip.goAnd(async () => {});
  assert.equal((await agentClip.jobs("export")).at(-1)?.status, "done");
  console.log("PASS MCP replace, remove, style, restore, effective numbers, agent marks and chained export");

  // An applied customer pick and an upload presenter are both protected during a restyle.
  const themeCase = async (presenter: boolean, phase: "none" | "pending" | "applied", template = false) => {
    const c = await make();
    const jobId = c.root.id;
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: c.userId } });
    const src = presenter ? (await c.windowsInClip())[1].src : c.stock("news");
    if (presenter) {
      const output = JSON.parse(c.root.outputJson!);
      output.preview.avatarModel = "upload-cutaway";
      output.preview.cutawayPersonRanges = [{ start: 3, end: 6 }];
      output.preview.config.bgVideos[1].brollEnabled = false;
      await prisma.videoJob.update({ where: { id: jobId }, data: { outputJson: JSON.stringify(output) } });
    } else {
      await apply(c, [{ index: 1, src, clipDuration: 7 }]);
    }
    if (phase !== "none") {
      const splitReply = await tools.replaceBrollWindowTool(owner, { jobId, windowIndex: 1, splitAtMs: 4500 });
      assert("newWindowIndex" in splitReply, JSON.stringify(splitReply));
      if (phase === "applied") await apply(c, [{ index: 3, splitFrom: 1, start: 4.5 }]);
      if (template) assert("ok" in await tools.setBrollStyleTool(owner, { jobId, windowIndex: 3, fit: "contain" }));
    }
    const theme = { jobId, motionThemeId: "doodle-explainer" };
    const reply = template ? await tools.applyVideoTemplateTool(owner, { ...theme, templateId: "listicle-fast" } as never)
      : await tools.batchEditVideoTool(owner, theme as never);
    assert("ok" in reply, JSON.stringify(reply));
    const edits = (await c.draft())!.windowEdits;
    const protectedIds = phase === "none" ? [1] : [1, phase === "pending" ? 3 : 2];
    assert(edits.some(e => e.replacementKind === "motion"), "theme reached the other windows");
    const replaced = edits.filter(e => protectedIds.includes(e.index) && e.replacementKind === "motion").map(e => e.index);
    if (phase === "pending") assert.equal(edits.find(e => e.index === 3)?.splitFrom, 1);
    if (!presenter && phase === "pending") {
      const result = await tools.exportVideoTool(owner, jobId);
      assert("status" in result && result.status === "rerendering", JSON.stringify(result));
      await c.goAnd(async () => {});
      const film = await c.windowsInClip();
      await c.goAnd(async () => {});
      assert.equal((await c.jobs("export")).at(-1)?.status, "done");
      assert.deepEqual(film.slice(1, 3).map(w => w.src), [src, src]);
    }
    assert.deepEqual(replaced, [], JSON.stringify({ presenter, phase, template }));
  };
  for (const presenter of [false, true]) {
    for (const phase of ["none", "applied", "pending"] as const) await themeCase(presenter, phase);
  }
  await themeCase(false, "pending", true);
  console.log("PASS motion themes preserve chosen pictures and presenter windows before, during and after split, including template and export");

  const waiting = await make();
  const imported = await prisma.mediaImport.create({ data: { userId: waiting.userId, purpose: "broll_video",
    source: "upload", status: "pending", deadlineAt: new Date(Date.now() + 60000) } });
  await waiting.agent(d => { d.windowEdits = [{ index: 0, src: null, importId: imported.id, replacementKind: "upload" }]; });
  await save(waiting, [split]);
  assert.equal((await waiting.draft())?.windowEdits[1].importId, imported.id);
  await apply(waiting, [split]);
  assert.deepEqual((await waiting.draft())?.windowEdits.map(e => [e.index, e.importId, e.splitFrom]), [[0, imported.id, undefined], [1, imported.id, undefined]]);
  const { src } = (await waiting.answer({ method: "POST", path: "/api/videos/broll-window/upload", query: "", body: {} }))!.body as { src: string };
  await prisma.mediaImport.deleteMany({ where: { userId: waiting.userId, resultSrc: src } });
  await prisma.mediaImport.update({ where: { id: imported.id }, data: { status: "ready", resultSrc: src, durationMs: 6000 } });
  const protectedFile = async () => (await buildMediaReferenceGraph()).refs.get(src.slice(5))?.some(r => r.alwaysProtect && r.ownerId === waiting.id);
  assert(await protectedFile());
  await apply(waiting, [0, 1].map(index => ({ index, src, replacementKind: "upload", clipDuration: 6 })));
  assert(await protectedFile());
  await apply(waiting, [{ index: 0, src: waiting.stock("news"), clipDuration: 7 }]);
  assert.equal((await waiting.windowsInClip())[1].src, src);
  assert(await protectedFile());
  console.log("PASS waiting import survives split and cleanup protects the shared file");

  // The studio simulates a settled image job. No provider is contacted.
  const generated = await make();
  const ai = (await generated.answer({ method: "POST", path: "/api/videos/broll-window/generate", query: "",
    body: { videoJobId: generated.root.id, sceneIndex: 0, durationSec: 6, requestId: "split-picture" } }))!.body as { src: string; imageJobId: string };
  const picture = { index: 0, src: ai.src, imageJobId: ai.imageJobId, replacementKind: "ai" as const, clipDuration: 6, stillImage: true };
  await save(foreign, [picture], 400);
  await save(generated, [picture]);
  await save(generated, [split]);
  const resolved = await pending.pendingEditForWebResolved(generated.userId, await generated.row());
  assert.equal(resolved?.draft.windowEdits?.filter(e => e.src === ai.src).length, 2);
  await apply(generated, resolved!.draft.windowEdits!);
  const promoted = await prisma.sceneRerollDerivative.findFirstOrThrow({ where: { imageJobId: ai.imageJobId } });
  assert.equal(promoted.status, "applied");
  assert.equal((await generated.windowsInClip())[1].clipOffset, 1.5);
  assert((await buildMediaReferenceGraph()).refs.get(ai.src.slice(5))?.some(r => r.alwaysProtect && r.ownerId === generated.id));
  await save(generated, [{ index: 1, replacementKind: "original" }]);
  const restored = await pending.pendingEditForWebResolved(generated.userId, await generated.row());
  await apply(generated, restored!.draft.windowEdits!);
  assert.equal((await generated.windowsInClip())[1].clipOffset, 1.5);
  assert.equal((await generated.windowsInClip())[0].src, ai.src);
  console.log("PASS one promotion for a shared generated picture and independent restoration at the cut");

  // A new half keeps what its picture had before this save, whatever the same request does with the first half.
  const halves = async (c: StudioClip) => (await c.draft())!.windowEdits.filter(e => [0, 3].includes(e.index))
    .sort((left, right) => left.index - right.index).map(({ index, src, enabled, transition, fit }) => ({ index, src, enabled, transition, fit }));
  const bare = { index: 3, src: null, enabled: undefined, transition: undefined, fit: undefined };
  for (const change of [{ src: "stock" }, { enabled: false }, { transition: "cut" as const }, { fit: "contain" as const }]) {
    const c = await make();
    const left = { index: 0, ...change, ...(change.src ? { src: c.stock("news"), clipDuration: 7 } : {}) };
    await save(c, [left, split]);
    assert.deepEqual((await halves(c))[1], bare, `${JSON.stringify(change)} of the first half alone`);
    await apply(c, (await pending.pendingEditForWebResolved(c.userId, await c.row()))!.draft.windowEdits!);
    const [first, second, whole] = [...(await c.windowsInClip()).slice(0, 2), initial[0]];
    assert.deepEqual([second.brollEnabled ?? true, second.transition, second.fit], [whole.brollEnabled ?? true, whole.transition, whole.fit]);
    assert.equal(second.src === first.src, !change.src);
  }
  const known = await make();
  const [before, after] = [known.stock("news"), known.stock("coffee-comic")];
  await save(known, [{ index: 0, src: before, clipDuration: 7, transition: "cut" }]);
  await save(known, [{ index: 0, src: after, clipDuration: 7, enabled: false }, split]);
  assert.deepEqual(await halves(known), [{ ...bare, index: 0, src: after, enabled: false }, { ...bare, src: before, transition: "cut" }], "the picture that waited before this save");
  const shown = await make();
  await save(shown, [{ index: 0, src: shown.stock("news"), clipDuration: 7 }]);
  await save(shown, [{ index: 0, enabled: false }, { ...split, replacementKind: "style" }]);
  assert.deepEqual((await halves(shown))[1], bare, "the page says that the half shows the picture of the clip");
  const importing = await make();
  const wait = await prisma.mediaImport.create({ data: { userId: importing.userId, purpose: "broll_video", source: "upload", status: "pending", deadlineAt: new Date(Date.now() + 60000) } });
  await importing.agent(d => { d.windowEdits = [{ index: 0, src: null, importId: wait.id, replacementKind: "upload" }]; });
  await save(importing, [{ index: 0, src: importing.stock("news"), clipDuration: 7 }, { ...split, replacementKind: "style" }]);
  assert.deepEqual((await importing.draft())!.windowEdits.map(e => [e.index, e.importId]), [[0, undefined], [3, wait.id]], "a file still on its way is not known to the page");
  // An agent: split, then the first half gets another picture and is changed.
  const helped = await make();
  const helper = await prisma.user.findUniqueOrThrow({ where: { id: helped.userId } });
  const old = helped.stock("news");
  await save(helped, [{ index: 0, src: old, clipDuration: 7 }]);
  for (const step of [{ splitAtMs: 1500 }, { source: "motion-template" }]) {
    const reply = await tools.replaceBrollWindowTool(helper, { jobId: helped.root.id, windowIndex: 0, ...step } as never);
    assert("ok" in reply, JSON.stringify(reply));
  }
  assert("ok" in await tools.batchEditVideoTool(helper, { jobId: helped.root.id, brollWindowIndex: 0, brollTransition: "cut" } as never));
  assert.match((await halves(helped))[0].src!, /^motion:/);
  assert.deepEqual((await halves(helped))[1], { ...bare, src: old });
  assert("status" in await tools.exportVideoTool(helper, helped.root.id));
  await helped.goAnd(async () => {});
  assert.deepEqual((await helped.windowsInClip()).slice(0, 2).map(w => w.src === old), [false, true]);
  await helped.goAnd(async () => {});
  console.log("PASS a new half keeps what it had at the split, on the web and for agents");

  const later = await make();
  const candidate = (await later.answer({ method: "POST", path: "/api/videos/broll-window/generate", query: "",
    body: { videoJobId: later.root.id, sceneIndex: 2, durationSec: 6, requestId: "picture-after-delete" } }))!.body as typeof ai;
  const ready = { ...picture, index: 2, src: candidate.src, imageJobId: candidate.imageJobId };
  await save(later, [ready, remove]);
  await apply(later, [remove]);
  assert.equal((await later.draft())?.freeOnly?.windowEdits[0].index, 1);
  await save(later, [{ ...ready, index: 0 }], 400);
  await apply(later, [{ ...ready, index: 1 }]);
  assert.equal((await later.windowsInClip())[1].src, ready.src);
  assert.equal((await later.windowsInClip())[1].originalBeat, 2);
  console.log("PASS a waiting image follows its original scene across a deletion");
  await prisma.$disconnect();
}

rules();
randomModel();
deletionFrames();
render();
server().catch(error => { console.error(error); process.exitCode = 1; });
