// How one picture gives way to the next in the whole clip (`brollTransition`) is saved from the web in
// the Pending Edit Draft, beside the pictures: a reload has it, a second window has it, an agent's value
// goes only when the person changed it. The page itself is checked in `verify-timeline-model.tsx`.
//
// Real routes, real agent tools, real worker code; stubbed: the Clerk session and the render itself.
// Self-contained: builds its own throwaway SQLite.
// Run: node --conditions=react-server --import tsx scripts/verify-picture-transition-save.ts

import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import type { WebDraftAdditions } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { DraftPictures } from "../src/app/(dashboard)/video-editor/_v2/pending-edit-view";
import type { PendingEditDraft } from "../src/lib/mcp/pending-edit-draft";

const dir = mkdtempSync(join(tmpdir(), "picture-transition-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT = "1";
for (const key of ["EDITOR_SUBTITLE_SERVER_SAVE", "EDITOR_PICTURE_SERVER_SAVE", "MINUTE_QUOTA", "CREDITS_LIVE", "RENDER_DEPLOY_DRAIN"]) delete process.env[key];

type Json = Record<string, unknown>;
const checks: Array<[name: string, run: () => unknown]> = [];
const check = (name: string, run: () => unknown) => { checks.push([name, run]); };

const STYLE = {
  preset: "stroke", effect: "pop", fontFamily: "Kanit", bold: true, fontWeight: 900 as const, fontSize: 80,
  textColor: "#FFFFFF", accentColor: "#FFE500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82,
};
const CAPTIONS = ["หนึ่ง", "สอง", "สาม", "สี่"].map((text, index) => ({ text, startMs: index * 2_000, endMs: (index + 1) * 2_000 }));
const WORDS = { captions: CAPTIONS, captionOverrides: {}, subtitleConfig: STYLE, cardLen: "4", tailHoldMs: 0 };

async function main() {
  execSync("npx prisma db push --skip-generate --accept-data-loss", { stdio: "ignore", env: process.env });
  const realRequire = createRequire(join(process.cwd(), "scripts/verify-picture-transition-save.ts"));
  const fromSrc = (path: string) => realRequire(join(process.cwd(), "src", path));
  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const drafts = fromSrc("lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const { enqueueBrollRerender } = fromSrc("lib/editor-export-enqueue") as typeof import("../src/lib/editor-export-enqueue");
  const { runOrchestrator } = fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator");
  const { recordChargedClip } = fromSrc("lib/clip-charge") as typeof import("../src/lib/clip-charge");
  const { parseVideoJobOutput } = fromSrc("lib/mcp/video-job") as typeof import("../src/lib/mcp/video-job");
  const view = fromSrc("app/(dashboard)/video-editor/_v2/pending-edit-view") as typeof import("../src/app/(dashboard)/video-editor/_v2/pending-edit-view");
  const { createSubtitleSaveQueue } = fromSrc("app/(dashboard)/video-editor/_v2/subtitle-save-queue") as typeof import("../src/app/(dashboard)/video-editor/_v2/subtitle-save-queue");

  // ── the real routes ──
  type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  function loadRoute(path: string): Record<string, Handler> {
    const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: path,
    }).outputText;
    const made = { exports: {} as Record<string, never> };
    new Function("require", "module", "exports", compiled)((name: string) => {
      if (name === "@/lib/clerk-auth") return { getCurrentUser: () => prisma.user.findUnique({ where: { id: "owner" } }) };
      return name.startsWith("@/") ? fromSrc(name.slice(2)) : realRequire(name);
    }, made, made.exports);
    return made.exports;
  }
  const projectRoute = loadRoute("src/app/api/editor-projects/[id]/route.ts");
  const saveRoute = loadRoute("src/app/api/editor-projects/[id]/subtitle-draft/route.ts");
  async function call(handler: Handler, method: string, id: string, body?: unknown) {
    const response = await handler(new Request(`https://example.test/api/editor-projects/${id}`, {
      method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }), { params: Promise.resolve({ id }) });
    return { status: response.status, body: await response.json() as Json };
  }

  const owner = await prisma.user.create({ data: { id: "owner", name: "owner", email: "owner@example.test", plan: "PRO", minutesLimit: 80 } });
  type Clip = { id: string; root: { id: string; inputJson: string; projectId: string | null } };
  let made = 0;
  async function clip(): Promise<Clip> {
    made += 1;
    const project = await prisma.editorProject.create({ data: { userId: owner.id } });
    const videoUrl = `/api/renders/base-${made}.mp4`;
    const root = await prisma.videoJob.create({
      data: {
        userId: owner.id, projectId: project.id, type: "create", status: "done",
        inputJson: JSON.stringify({ previewMode: true, script: "หนึ่ง สอง สาม สี่", mcpHold: true }),
        outputJson: JSON.stringify({
          version: 2, mode: "preview", videoUrl,
          preview: {
            captions: CAPTIONS, words: CAPTIONS.map(({ text, startMs, endMs }) => ({ word: text, startMs, endMs })),
            fullText: "หนึ่ง สอง สาม สี่", voiceUrl: "/api/renders/voice.wav", audioDurationMs: 8_000,
            config: {
              durationInFrames: 240, voiceFile: "/api/renders/voice.wav",
              bgVideos: ["a", "b", "c", "d"].map((name, index) => ({ src: `/api/stocks/${name}.mp4`, start: index * 2, end: index * 2 + 2, sourceIndex: index, clipDuration: 5, keyword: name })),
            },
          },
        }),
      },
    });
    await prisma.renderJob.create({ data: { id: `paid-${made}`, userId: owner.id, parentJobId: root.id, type: "RENDER", status: "DONE", payload: "{}", videoUrl, reservedQuota: true, reservedMinutes: 1 } });
    await recordChargedClip(owner.id, videoUrl, 1);
    await prisma.editorProject.update({ where: { id: project.id }, data: { activeJobId: root.id } });
    return { id: project.id, root };
  }
  const row = (id: string) => prisma.editorProject.findUniqueOrThrow({ where: { id } });
  const stored = async (id: string) => JSON.parse((await row(id)).pendingEditJson ?? "null") as Json | null;
  /** What a reload, or a second window, gets of the clip. */
  async function open(id: string) {
    const { body } = await call(projectRoute.GET, "GET", id);
    return view.normalizeWebPendingEdit((body.project as { pendingEdit?: unknown }).pendingEdit ?? null)?.draft ?? null;
  }
  async function save(id: string, body: Json = {}, revision?: number) {
    const project = await row(id);
    return call(saveRoute.PUT, "PUT", id, { baseJobId: project.activeJobId, expectedRevision: revision ?? project.pendingEditRevision, ...WORDS, ...body });
  }
  const agent = (target: Clip, edit: (draft: PendingEditDraft) => void) =>
    drafts.updatePendingEditDraft(owner.id, target.root, (draft) => { edit(draft); return { ok: true, draft }; });

  // ── on the server ──
  check("saved and read back by a reload; null takes it away; what is not sent stays", async () => {
    const { id } = await clip();
    assert.deepEqual((await save(id, { brollTransition: "cut" })).body, { ok: true, revision: 1, webOnly: true });
    assert.equal((await open(id))?.brollTransition, "cut");
    assert.equal((await save(id, { captions: [{ ...CAPTIONS[0], text: "แก้แล้ว" }, ...CAPTIONS.slice(1)] })).status, 200);
    assert.deepEqual([(await open(id))?.brollTransition, (await open(id))?.captions[0]?.text], ["cut", "แก้แล้ว"], "words alone leave it");
    assert.equal((await save(id, { windows: [{ index: 1, edit: { enabled: false } }] })).status, 200);
    assert.deepEqual([(await open(id))?.brollTransition, (await open(id))?.windowEdits?.length], ["cut", 1], "a picture alone leaves it");
    await save(id, { brollTransition: null });
    const last = await open(id);
    assert.deepEqual([last?.brollTransition, last?.windowEdits?.length, last?.webOnly], [undefined, 1, true]);
  });

  check("anything else than a transition is refused, and nothing of the save is written", async () => {
    const { id } = await clip();
    for (const wrong of ["fade", "default", "", 1, true, {}, ["cut"]]) {
      const reply = await save(id, { brollTransition: wrong, captions: [{ ...CAPTIONS[0], text: "แก้แล้ว" }, ...CAPTIONS.slice(1)] });
      assert.deepEqual(reply, { status: 400, body: { error: "invalid_windows" } }, JSON.stringify(wrong));
    }
    assert.equal(await stored(id), null);
  });

  check("a second window: an old revision is refused; the same save again writes nothing; the other window's value is not missed", async () => {
    const { id } = await clip();
    await save(id, { brollTransition: "cut" });
    assert.deepEqual(await save(id, { brollTransition: "dissolve" }, 0), { status: 409, body: { error: "stale_revision" } });
    assert.equal((await open(id))?.brollTransition, "cut");
    // The answer to the first save got lost and it is asked again.
    assert.deepEqual((await save(id, { brollTransition: "cut" }, 0)).body, { ok: true, revision: 1, webOnly: true });
    // A window that knows nothing of the transition has the same words: it must load, not hear "saved".
    assert.equal((await save(id, {}, 0)).status, 409);
  });

  check("an agent's value: words leave it, the person's own choice replaces it, and only then it is no longer the agent's", async () => {
    const target = await clip();
    await agent(target, (draft) => { draft.brollTransition = "cut"; });
    // The page sends the words, the style and the length back as it got them.
    const { captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs } = (await open(target.id))!;
    const own = { captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs };
    const typed = { ...own, captions: [{ ...captions[0], text: "แก้แล้ว" }, ...captions.slice(1)] };
    const words = await save(target.id, typed);
    assert.deepEqual([words.status, words.body.webOnly, "agentChanges" in words.body], [200, false, false]);
    assert.equal((await open(target.id))?.brollTransition, "cut");
    const other = await save(target.id, { ...typed, windows: [{ index: 1, edit: { enabled: false } }] });
    assert.ok(JSON.stringify(other.body.agentChanges).includes("look"), `another picture change leaves the agent's: ${JSON.stringify(other.body)}`);
    const mine = await save(target.id, { ...typed, brollTransition: null });
    assert.ok(mine.status === 200 && "agentChanges" in mine.body && !JSON.stringify(mine.body.agentChanges).includes("look"), JSON.stringify(mine.body));
    assert.equal((await open(target.id))?.brollTransition, undefined);
  });

  check("an agent that opens the person's draft keeps the person's transition", async () => {
    const target = await clip();
    await save(target.id, { brollTransition: "cut" });
    await agent(target, (draft) => { draft.captions[0]!.text = "เอเจนต์แก้"; });
    const draft = await open(target.id);
    assert.deepEqual([draft?.brollTransition, draft?.webOnly ?? false], ["cut", false]);
  });

  check("a draft of the web with a transition is believed only with the mark that this version writes", async () => {
    const { id } = await clip();
    await save(id, { brollTransition: "cut" });
    const { webPictures, ...unmarked } = (await stored(id))!;
    assert.equal(webPictures, true);
    assert.equal(drafts.parsePendingEditDraft(JSON.stringify(unmarked))?.webOnly ?? false, false);
    assert.equal(drafts.parsePendingEditDraft(JSON.stringify({ ...unmarked, webPictures }))?.webOnly, true);
  });

  check("the off switch of the pictures covers it, and the words are still saved", async () => {
    const { id } = await clip();
    process.env.EDITOR_PICTURE_SERVER_SAVE = "0";
    try {
      assert.deepEqual(await save(id, { brollTransition: "cut" }), { status: 503, body: { error: "disabled" } });
      assert.equal((await save(id)).status, 200);
    } finally {
      delete process.env.EDITOR_PICTURE_SERVER_SAVE;
    }
  });

  check("put into the clip: the clip has it, and the draft no longer waits for it", async () => {
    const { id } = await clip();
    await save(id, { brollTransition: "cut" });
    const project = await row(id);
    const order = await enqueueBrollRerender({
      user: owner, sourceJobId: project.activeJobId!, windowEdits: [], brollTransition: "cut",
      idempotencyKey: "apply", expectedPendingRevision: project.pendingEditRevision,
    });
    assert.ok(order.ok, JSON.stringify(order));
    await prisma.videoJob.update({ where: { id: order.job.id }, data: { status: "processing", startedAt: new Date() } });
    const caller = {
      async post(path: string, body: unknown) {
        if (path === "/api/videos") return { id: "gallery" };
        const videoUrl = "/api/renders/out.mp4";
        await prisma.renderJob.create({ data: { id: "render", userId: owner.id, parentJobId: (body as { parentJobId?: string }).parentJobId ?? null, type: "RENDER", status: "DONE", payload: "{}", videoUrl } });
        await recordChargedClip(owner.id, videoUrl, 0);
        return { jobId: "render" };
      },
      patch: async () => ({}),
      get: async (path: string) => path === "/api/music" ? { tracks: [], userTracks: [] } : { progress: 100, videoUrl: "/api/renders/out.mp4", error: null, stage: "done" },
    };
    await runOrchestrator(order.job.id, owner.id, { caller: caller as never, sleep: async () => {}, refundOneClip: async () => {} } as never);
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: order.job.id } });
    assert.equal(job.status, "done", String(job.errorMessage));
    assert.equal((parseVideoJobOutput(job.outputJson)!.preview!.config as Json).brollTransition, "cut");
    assert.equal((await row(id)).activeJobId, job.id);
    assert.equal((await open(id))?.brollTransition, undefined);
  });

  // ── what two versions make, and what goes out ──
  const none = view.NO_PICTURES;
  const cut: DraftPictures = { ...none, transition: "cut" };
  const dissolve: DraftPictures = { ...none, transition: "dissolve" };
  const agents = (transition?: "cut" | "dissolve"): DraftPictures => ({
    windows: new Map(), ...(transition ? { transition } : {}), overlays: { headlineHook: null, logoOverlay: null, backgroundMusic: null },
  });

  check("two versions of it: only one side changed it, both did, and who has the last word", () => {
    assert.equal(view.picturesDiff(cut, cut), null);
    assert.equal(view.picturesDiff(none, cut)?.transition, "cut");
    assert.equal(view.picturesDiff(cut, none)?.transition, null);
    assert.equal(view.mergePictures(none, cut, none).merged.transition, "cut", "mine is kept");
    assert.equal(view.mergePictures(none, none, cut).merged.transition, "cut", "theirs comes in");
    const both = view.mergePictures(none, cut, dissolve);
    assert.deepEqual([both.merged.transition, both.lost?.transition], ["dissolve", "cut"], "theirs stays, and mine is told as lost");
    assert.equal(view.mergePictures(none, cut, dissolve, { mineWins: true }).merged.transition, "cut");
    assert.equal(view.mergePictures(cut, none, cut).merged.transition, undefined, "taken away is a change too");
  });

  check("it is sent when it is needed: always named in the person's own draft, over an agent's draft only when changed", () => {
    assert.equal(view.draftAdditions(none, none), undefined, "a clip without one sends what it always sent");
    assert.deepEqual(view.draftAdditions(none, cut), { brollTransition: "cut" });
    assert.deepEqual(view.draftAdditions(cut, cut), { brollTransition: "cut" });
    assert.deepEqual(view.draftAdditions(cut, none), { brollTransition: null });
    assert.deepEqual(view.draftAdditions(agents("cut"), agents("cut")), { windows: [] });
    assert.deepEqual(view.draftAdditions(agents("cut"), agents("dissolve")), { windows: [], brollTransition: "dissolve" });
  });

  check("what is saved is what was sent: left out of a save, it still waits", () => {
    assert.equal(view.savedPictures(none, cut, { brollTransition: "cut" }, true).transition, "cut");
    assert.equal(view.savedPictures(none, cut, undefined, true).transition, undefined);
    assert.equal(view.savedPictures(cut, none, { brollTransition: null }, true).transition, undefined);
  });

  check("the copy in the browser: a value that is none is not read", () => {
    const patch = view.picturesDiff(none, cut)!;
    assert.deepEqual(view.readPicturesPatch(JSON.parse(JSON.stringify(patch))), patch);
    assert.equal(view.readPicturesPatch({ ...patch, transition: "fade" }), null);
  });

  // ── the queue ──
  function queueWith(reply: (additions: WebDraftAdditions | undefined, turn: number) => { status: number; body: Json }) {
    let [now, timers] = [0, [] as Array<{ at: number; run: () => void }>];
    const sent: Array<WebDraftAdditions | undefined> = [];
    let status = "idle";
    const queue = createSubtitleSaveQueue({
      clock: {
        setTimeout: (run, ms) => { const timer = { at: now + ms, run }; timers.push(timer); return timer; },
        clearTimeout: (timer) => { timers = timers.filter((other) => other !== timer); },
      },
      transport: async ({ additions }) => { sent.push(additions); return reply(additions, sent.length); },
      onStatus: (next) => { status = next; },
    });
    const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };
    return {
      sent, status: () => status,
      push: (text: string, additions: WebDraftAdditions) => queue.push({
        baseJobId: "job", expectedRevision: null, originalCaptions: [], additions: () => additions,
        state: { captions: [{ ...CAPTIONS[0]!, text }], overrides: {}, cfg: STYLE as never, cardLen: "sentence", tailHoldMs: 0 },
      }),
      async wait(ms: number) {
        const end = now + ms;
        await settle();
        for (let next; (next = timers.filter(({ at }) => at <= end).sort((left, right) => left.at - right.at)[0]);) {
          now = next.at;
          timers = timers.filter((timer) => timer !== next);
          next.run();
          await settle();
        }
        now = end;
      },
    };
  }
  const yes = (turn: number) => ({ status: 200, body: { ok: true, revision: turn, webOnly: true } });

  check("refused or switched off: the words are saved without it, it is not called saved, and the same is not sent again", async () => {
    for (const refusal of [{ status: 400, body: { error: "invalid_windows" } }, { status: 503, body: { error: "disabled" } }]) {
      const q = queueWith((additions, turn) => additions?.brollTransition ? refusal : yes(turn));
      q.push("typed", { brollTransition: "cut", overlays: { headlineHook: null } });
      await q.wait(1_000);
      assert.deepEqual(q.sent, [{ brollTransition: "cut", overlays: { headlineHook: null } }, { overlays: { headlineHook: null } }], refusal.body.error);
      assert.equal(q.status(), "error");
      q.push("typed on", { brollTransition: "cut" });
      await q.wait(1_000);
      assert.deepEqual([q.sent.at(-1), q.status()], [undefined, "error"]);
    }
  });

  check("the server breaks on it: the words go alone, and it is tried again", async () => {
    let broken = true;
    const q = queueWith((additions, turn) => additions?.brollTransition !== undefined && broken ? { status: 500, body: {} } : yes(turn));
    q.push("typed", { brollTransition: null });
    await q.wait(4_500);
    assert.deepEqual([q.sent, q.status()], [[{ brollTransition: null }, undefined], "error"]);
    broken = false;
    await q.wait(60_000);
    assert.deepEqual([q.sent.at(-1), q.status()], [{ brollTransition: null }, "saved"]);
  });

  let failed = 0;
  for (const [name, run] of checks) {
    try {
      await run();
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${name}\n${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    }
  }
  await prisma.$disconnect();
  console.log(`\n${failed ? "FAILED" : "PASS"}: ${checks.length - failed} checks, ${failed} failed`);
  return failed;
}

main().then((failed) => { process.exitCode = failed ? 1 : 0; }, (error) => { console.error(error); process.exitCode = 1; })
  .finally(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the file of the database. */ } });
