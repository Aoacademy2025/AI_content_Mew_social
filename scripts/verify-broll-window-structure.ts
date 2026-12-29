// Run with node --conditions=react-server --import tsx scripts/verify-broll-window-structure.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { mergeWindowEdits, validateWindowEdits, type WindowEdit } from "../src/lib/broll-rerender";
import { changePictureStructure, MAX_BROLL_WINDOW_EDITS, pictureLayout } from "../src/lib/broll-window-structure";
import { coverBrollTimeline, type BrollCoverageAsset } from "../src/lib/broll-coverage";
import { planCutawayRecomposite, sceneRerollBeatTarget, cutawayTimelineSourceFromJob } from "../src/lib/cutaway-plan";
import { externalWindowStates, authorExternalMediaPlan } from "../src/lib/external-media";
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
  };
  const apply = async (c: StudioClip, windowEdits: WindowEdit[], status = 200) => {
    const row = await c.row();
    const reply = await c.answer({ method: "POST", path: "/api/videos/jobs", query: "", body: {
      mode: "broll-rerender", sourceJobId: row.activeJobId, expectedPendingRevision: row.pendingEditRevision,
      idempotencyKey: `apply-structure-${++turn}`, windowEdits,
    } });
    assert.equal(reply?.status, status, JSON.stringify(reply));
    if (status !== 200) return;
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
  await save(generated, [picture, split]);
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
render();
server().catch(error => { console.error(error); process.exitCode = 1; });
