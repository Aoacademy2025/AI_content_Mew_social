// verify-web-subtitle-server-save.ts — web subtitle edits are saved in the Pending Edit Draft
// (ADR 0064 amendment 2026-12-23, plan docs/plans/2026-12-23-downloads-and-subtitle-save.md, Task 2).
//
//  A) every row of the PUT /api/editor-projects/:id/subtitle-draft table, through the REAL route
//     (only the Clerk session is stubbed) on a throwaway database;
//  B) save, then open as another browser (the real GET projection): the same five fields,
//     `webOnly`, so the web shows no AI-agent banner; a newer project headline wins over a
//     `webOnly` draft, on the web and for the agent;
//  C) an agent draft (window edits, headline, sound effects) survives a web save;
//  D) an agent edit after a web save keeps the web text and drops `webOnly`;
//  E) an export at the current revision clears the draft; a save made while it ran survives;
//  F) a B-roll re-render with a saved draft finishes and carries the draft to the new base;
//  G) the client save queue, with a fake clock and a fake server;
//  H) the editor itself: the real hooks in a real browser against the real routes — typing, layout
//     switch, two devices, export, B-roll apply, offline, switched off;
//  I) the Shell around it: which draft reaches the editor, when it is read again, the save hint.
//
// Self-contained: builds its own throwaway SQLite.
// Run: node --conditions=react-server --import tsx scripts/verify-web-subtitle-server-save.ts

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import puppeteer, { type Page } from "puppeteer";
import ts from "typescript";
import type { SubtitleDraftState } from "../src/app/(dashboard)/video-editor/_v2/subtitle-draft-storage";
import type {
  SubtitleSaveItem,
  SubtitleSaveReply,
  SubtitleSaveRequest,
  SubtitleSaveStatus,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-save-queue";
import { verifySubtitleSaveShellWiring } from "./editor-project-job-runtime-harness";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "web-subtitle-save-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.RENDER_VIA_QUEUE = "1";
process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT = "1";
for (const key of ["EDITOR_SUBTITLE_SERVER_SAVE", "MINUTE_QUOTA", "CREDITS_LIVE", "RENDER_DEPLOY_DRAIN"]) {
  delete process.env[key];
}
execSync("npx prisma db push --skip-generate --accept-data-loss", { stdio: "ignore", env: process.env });

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`); }
}
async function section(name: string, body: () => Promise<void>) {
  console.log(name);
  try {
    await body();
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${name} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  }
}

type Json = Record<string, unknown>;
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

const STYLE = {
  preset: "stroke", effect: "pop", fontFamily: "Kanit", bold: true, fontWeight: 900 as const, fontSize: 80,
  textColor: "#FFFFFF", accentColor: "#FFE500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82,
};
const BASE_CAPTIONS = [
  { text: "สวัสดีค่ะ", startMs: 0, endMs: 1_000 },
  { text: "วันนี้มาดูครีมกันแดด", startMs: 1_000, endMs: 2_500 },
];
const HEADLINE = (headline: string) => ({
  enabled: true, headline, subheadline: "", preset: "black-highlight", durationMs: 3_000, verticalPos: 20,
});

/** The five fields the web saves, with one edited card so each save differs. */
function subtitles(text: string, extra: Json = {}): Json {
  return {
    captions: [{ ...BASE_CAPTIONS[0], text }, { ...BASE_CAPTIONS[1] }],
    captionOverrides: { 1: { textColor: "#38BDF8" } },
    subtitleConfig: { ...STYLE, fontSize: 72 },
    cardLen: "4",
    tailHoldMs: 500,
    ...extra,
  };
}

function previewOutput(videoUrl: string, config: Json = {}) {
  return JSON.stringify({
    version: 2,
    mode: "preview",
    videoUrl,
    preview: {
      captions: BASE_CAPTIONS,
      words: [{ word: "สวัสดีค่ะ", startMs: 0, endMs: 1_000 }],
      fullText: "สวัสดีค่ะ วันนี้มาดูครีมกันแดด",
      voiceUrl: "/api/renders/voice.wav",
      audioDurationMs: 2_500,
      config: {
        durationInFrames: 75,
        voiceFile: "/api/renders/voice.wav",
        bgVideos: [
          { src: "/api/stocks/a.mp4", start: 0, end: 1.25, sourceIndex: 0, clipDuration: 5 },
          { src: "/api/stocks/b.mp4", start: 1.25, end: 2.5, sourceIndex: 1, clipDuration: 5 },
        ],
        ...config,
      },
    },
  });
}

async function serverChecks() {
  const realRequire = createRequire(join(ROOT, "scripts/verify-web-subtitle-server-save.ts"));
  const fromSrc = (path: string) => realRequire(join(ROOT, "src", path));
  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const draftLib = fromSrc("lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const { enqueueEditorExport, enqueueBrollRerender } = fromSrc("lib/editor-export-enqueue") as typeof import("../src/lib/editor-export-enqueue");
  const { runOrchestrator } = fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator");
  const { normalizeWebPendingEdit } = fromSrc("app/(dashboard)/video-editor/_v2/pending-edit-view") as typeof import("../src/app/(dashboard)/video-editor/_v2/pending-edit-view");

  // ── the real route handlers; only the Clerk session is stubbed ──
  let actorId: string | null = null;
  function loadRoute(path: string): Record<string, (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>> {
    const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName: path,
    }).outputText;
    const routeModule = { exports: {} as Record<string, never> };
    new Function("require", "module", "exports", compiled)((specifier: string) => {
      if (specifier === "@/lib/clerk-auth") {
        return { getCurrentUser: async () => (actorId ? prisma.user.findUnique({ where: { id: actorId } }) : null) };
      }
      return specifier.startsWith("@/") ? fromSrc(specifier.slice(2)) : realRequire(specifier);
    }, routeModule, routeModule.exports);
    return routeModule.exports;
  }
  const { PUT } = loadRoute("src/app/api/editor-projects/[id]/subtitle-draft/route.ts");
  const { GET } = loadRoute("src/app/api/editor-projects/[id]/route.ts");

  async function put(projectId: string, body: unknown, raw?: string) {
    const response = await PUT(new Request(`https://example.test/api/editor-projects/${projectId}/subtitle-draft`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: raw ?? JSON.stringify(body),
    }), { params: Promise.resolve({ id: projectId }) });
    return { status: response.status, body: await response.json() as Json };
  }
  /** What another browser gets when it opens the project. */
  async function open(projectId: string) {
    const response = await GET(new Request(`https://example.test/api/editor-projects/${projectId}`), {
      params: Promise.resolve({ id: projectId }),
    });
    const body = await response.json() as { project?: { pendingEdit?: unknown } };
    return normalizeWebPendingEdit(body.project?.pendingEdit);
  }
  const row = (projectId: string) => prisma.editorProject.findUniqueOrThrow({ where: { id: projectId } });
  const refused = (reply: { status: number; body: Json }, status: number, error: string) =>
    reply.status === status && reply.body.error === error;

  for (const id of ["owner", "stranger"]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@example.test`, plan: "PRO" } });
  }
  let seq = 0;
  async function project(options: { hold?: boolean; draft?: Json; config?: Json } = {}) {
    seq += 1;
    const created = await prisma.editorProject.create({
      data: { userId: "owner", draftJson: options.draft ? JSON.stringify(options.draft) : null },
    });
    const base = await prisma.videoJob.create({
      data: {
        userId: "owner", projectId: created.id, type: "create", status: "done",
        inputJson: JSON.stringify({ previewMode: true, ...(options.hold ? { mcpHold: true } : {}) }),
        outputJson: previewOutput(`/api/renders/base-${seq}.mp4`, options.config),
      },
    });
    await prisma.editorProject.update({ where: { id: created.id }, data: { activeJobId: base.id } });
    return { id: created.id, base };
  }

  await section("A) the save route answers every row of its table", async () => {
    const { id, base } = await project();
    const body = (text: string, extra: Json = {}) => ({ baseJobId: base.id, expectedRevision: null, ...subtitles(text), ...extra });

    actorId = null;
    check("not signed in: 401", (await put(id, body("x"))).status === 401);

    actorId = "owner";
    check("missing project: 404 not_found", refused(await put("no-such-project", body("x")), 404, "not_found"));
    actorId = "stranger";
    check("another owner's project: 404 not_found", refused(await put(id, body("x")), 404, "not_found"));
    actorId = "owner";
    const archived = await project();
    await prisma.editorProject.update({ where: { id: archived.id }, data: { status: "archived" } });
    check("archived project: 404 not_found",
      refused(await put(archived.id, { ...body("x"), baseJobId: archived.base.id }), 404, "not_found"));

    process.env.EDITOR_SUBTITLE_SERVER_SAVE = "0";
    check("switched off: 503 disabled", refused(await put(id, body("x")), 503, "disabled"));
    delete process.env.EDITOR_SUBTITLE_SERVER_SAVE;

    for (const [name, broken] of [
      ["captions missing", { captions: undefined }],
      ["a caption that ends before it starts", { captions: [{ text: "x", startMs: 5, endMs: 1 }] }],
      ["an unknown card length", { cardLen: "9" }],
      ["a card colour for a card that does not exist", { captionOverrides: { 7: { textColor: "#fff" } } }],
      ["a style without its required fields", { subtitleConfig: { preset: "stroke" } }],
      ["a tail hold that is not a number", { tailHoldMs: "1" }],
      ["no tail hold", { tailHoldMs: undefined }],
      ["no base job", { baseJobId: undefined }],
      ["no revision field", { expectedRevision: undefined }],
      ["a revision that is not a whole number", { expectedRevision: 1.5 }],
    ] as const) {
      check(`malformed (${name}): 400 invalid_draft`, refused(await put(id, body("x", broken)), 400, "invalid_draft"));
    }
    check("a body that is not JSON: 400 invalid_draft", refused(await put(id, null, "{broken"), 400, "invalid_draft"));
    check("a body over 256 KB: 413 draft_too_large",
      refused(await put(id, body("x", { padding: "ก".repeat(100_000) })), 413, "draft_too_large"));
    check("a base that is not the project's active job: 409 base_changed",
      refused(await put(id, body("x", { baseJobId: "another-job" })), 409, "base_changed"));
    check("no refusal wrote anything",
      (await row(id)).pendingEditJson === null && (await row(id)).pendingEditRevision === 0);

    const first = await put(id, body("แก้ครั้งแรก", { expectedRevision: 41 }));
    check("no live draft: saved whatever expectedRevision says",
      first.status === 200 && same(first.body, { ok: true, revision: 1, webOnly: true }), JSON.stringify(first));
    const again = await put(id, body("แก้ครั้งแรก", { expectedRevision: 0 }));
    check("the same content again: 200 with the current revision", again.status === 200 && again.body.revision === 1);
    check("the same content again writes nothing", (await row(id)).pendingEditRevision === 1);
    check("a live draft at another revision: 409 stale_revision",
      refused(await put(id, body("แก้ชนกัน", { expectedRevision: 0 })), 409, "stale_revision")
      && refused(await put(id, body("แก้ชนกัน", { expectedRevision: null })), 409, "stale_revision"));
    check("the refused save changed nothing",
      (await row(id)).pendingEditRevision === 1 && (await row(id)).pendingEditJson?.includes("แก้ครั้งแรก") === true);
    const second = await put(id, body("แก้ครั้งที่สอง", { expectedRevision: 1 }));
    check("the current revision: saved at the next one", second.status === 200 && second.body.revision === 2);

    const rerender = await prisma.videoJob.create({
      data: {
        userId: "owner", projectId: id, type: "create", status: "queued",
        inputJson: JSON.stringify({ mode: "broll-rerender", sourceJobId: base.id }),
      },
    });
    for (const status of ["queued", "processing"]) {
      await prisma.videoJob.update({ where: { id: rerender.id }, data: { status } });
      check(`an unfinished B-roll re-render (${status}): 409 render_in_flight`,
        refused(await put(id, body("ระหว่างเรนเดอร์", { expectedRevision: 2 })), 409, "render_in_flight"));
    }
    await prisma.videoJob.update({ where: { id: rerender.id }, data: { status: "failed" } });
    check("after the re-render ended the save goes through",
      (await put(id, body("ระหว่างเรนเดอร์", { expectedRevision: 2 }))).status === 200);

    const elsewhere = await project();
    const agentDraft = JSON.stringify({
      version: 1, rootJobId: elsewhere.base.id, baseJobId: "older-base", captions: BASE_CAPTIONS,
      originalCaptions: BASE_CAPTIONS, cardLen: "sentence", subtitleConfig: STYLE, captionOverrides: {},
      tailHoldMs: 0, windowEdits: [],
    });
    await prisma.editorProject.update({
      where: { id: elsewhere.id }, data: { pendingEditJson: agentDraft, pendingEditRevision: 6 },
    });
    check("an agent draft for another base: 409 draft_elsewhere",
      refused(await put(elsewhere.id, { baseJobId: elsewhere.base.id, expectedRevision: 6, ...subtitles("x") }), 409, "draft_elsewhere"));
    check("that agent draft is left untouched",
      (await row(elsewhere.id)).pendingEditJson === agentDraft && (await row(elsewhere.id)).pendingEditRevision === 6);
    await prisma.editorProject.update({
      where: { id: elsewhere.id }, data: { pendingEditJson: JSON.stringify({ ...JSON.parse(agentDraft), webOnly: true }) },
    });
    check("a web-only draft of another base is not a live draft: saved",
      (await put(elsewhere.id, { baseJobId: elsewhere.base.id, expectedRevision: null, ...subtitles("x") })).body.revision === 7);

    const empty = await project();
    await prisma.videoJob.update({
      where: { id: empty.base.id },
      data: { outputJson: (empty.base.outputJson ?? "").replace(JSON.stringify(BASE_CAPTIONS), "[]") },
    });
    check("a clip without any caption can still save the card the creator added",
      (await put(empty.id, { baseJobId: empty.base.id, expectedRevision: null, ...subtitles("การ์ดแรก") })).status === 200);
    check("and it opens on another browser", (await open(empty.id))?.draft.captions[0]?.text === "การ์ดแรก");
  });

  await section("B) saved edits open on another browser; the project's own headline, logo and music win", async () => {
    const { id, base } = await project({ hold: true, draft: { createdVia: "mcp", headlineHook: HEADLINE("พาดหัวเดิม") } });
    const edits = subtitles("แก้จากมือถือ");
    check("saved", (await put(id, { baseJobId: base.id, expectedRevision: null, ...edits })).status === 200);
    const view = await open(id);
    check("the same five fields come back",
      view !== null
      && same(view.draft.captions, edits.captions)
      && same(view.draft.captionOverrides, edits.captionOverrides)
      && same(view.draft.subtitleConfig, edits.subtitleConfig)
      && view.draft.cardLen === edits.cardLen
      && view.draft.tailHoldMs === edits.tailHoldMs, JSON.stringify(view));
    check("it is marked webOnly (no AI-agent banner) and names its base",
      view?.draft.webOnly === true && view?.baseJobId === base.id);
    check("the cards the length control regroups from are this render's own",
      same(view?.draft.originalCaptions, BASE_CAPTIONS));

    // A web-only draft never carries these, but a stored one must not win even if it did.
    const stored = JSON.parse((await row(id)).pendingEditJson!) as Json;
    check("the stored draft holds no headline, logo, music, words or full text",
      ["headlineHook", "logoOverlay", "backgroundMusic", "words", "fullText"].every((key) => !(key in stored)));
    await prisma.editorProject.update({
      where: { id },
      data: {
        pendingEditJson: JSON.stringify({ ...stored, headlineHook: HEADLINE("พาดหัวค้าง"), backgroundMusic: { track: null, volume: 0, ducking: false }, fullText: "ค้าง", words: [] }),
        draftJson: JSON.stringify({
          createdVia: "mcp", headlineHook: HEADLINE("พาดหัวใหม่จากเว็บ"),
          backgroundMusic: { track: "/music/calm.mp3", volume: 0.2, ducking: true },
        }),
      },
    });
    const reopened = await open(id);
    check("on the web the draft brings no headline, music or full text of its own",
      reopened !== null && !("headlineHook" in reopened.draft) && !("backgroundMusic" in reopened.draft)
      && !("fullText" in reopened.draft) && !("words" in reopened.draft));
    const root = await prisma.videoJob.findUniqueOrThrow({ where: { id: base.id } });
    const agent = await draftLib.loadPendingEditState("owner", root);
    check("the agent sees the web's subtitles", agent.ok && same(agent.state.draft.captions, edits.captions)
      && same(agent.state.draft.subtitleConfig, edits.subtitleConfig) && agent.state.draft.tailHoldMs === 500
      && agent.state.stored);
    check("with the project's newer headline and music",
      agent.ok && agent.state.draft.headlineHook?.headline === "พาดหัวใหม่จากเว็บ"
      && agent.state.draft.backgroundMusic?.track === "/music/calm.mp3", JSON.stringify(agent));
    check("and the render's words and full text",
      agent.ok && agent.state.draft.fullText === "สวัสดีค่ะ วันนี้มาดูครีมกันแดด" && agent.state.draft.words?.length === 1);

    await prisma.editorProject.update({
      where: { id },
      data: { pendingEditJson: JSON.stringify({ ...stored, windowEdits: [{ index: 0, src: null, replacementKind: "style", transition: "cut" }] }) },
    });
    check("webOnly is not believed on a draft that holds window edits", (await open(id))?.draft.webOnly === undefined);
  });

  await section("C) a web save over an agent draft replaces only the five subtitle fields", async () => {
    const { id, base } = await project({ hold: true });
    const root = await prisma.videoJob.findUniqueOrThrow({ where: { id: base.id } });
    const agentEdit = await draftLib.updatePendingEditDraft("owner", root, (draft) => {
      draft.headlineHook = HEADLINE("พาดหัวจาก agent") as typeof draft.headlineHook;
      draft.windowEdits = [{ index: 0, src: null, replacementKind: "style", transition: "cut" }];
      draft.sfxMode = "subtle";
      return { ok: true, draft };
    });
    check("fixture: the agent's draft is stored", agentEdit.ok && agentEdit.state.revision === 1);
    const edits = subtitles("เว็บแก้ทับ");
    const saved = await put(id, { baseJobId: base.id, expectedRevision: 1, ...edits });
    check("saved, and it stays an agent draft", saved.status === 200 && saved.body.webOnly === false, JSON.stringify(saved));
    const after = draftLib.parsePendingEditDraft((await row(id)).pendingEditJson);
    check("window edits and headline survive", after?.windowEdits.length === 1
      && after.windowEdits[0]?.transition === "cut" && after.headlineHook?.headline === "พาดหัวจาก agent");
    check("the web's text is stored", same(after?.captions, edits.captions) && after?.webOnly === undefined);
    check("sound effects the web did not touch stay the agent's", after?.sfxMode === "subtle");

    await put(id, { baseJobId: base.id, expectedRevision: 2, ...edits, subtitleConfig: { ...STYLE, sfxMode: "none" } });
    check("turning sound effects off on the web reaches the agent's export",
      draftLib.parsePendingEditDraft((await row(id)).pendingEditJson)?.sfxMode === undefined);
    await put(id, { baseJobId: base.id, expectedRevision: 3, ...edits, subtitleConfig: { ...STYLE, sfxMode: "subtle" } });
    check("turning them on again too",
      draftLib.parsePendingEditDraft((await row(id)).pendingEditJson)?.sfxMode === "subtle");
  });

  await section("C2) a change by the agent that leaves the subtitles alone is not skipped over", async () => {
    const { id, base } = await project({ hold: true });
    const root = await prisma.videoJob.findUniqueOrThrow({ where: { id: base.id } });
    const agent = (headline: string) => draftLib.updatePendingEditDraft("owner", root, (draft) => {
      draft.headlineHook = HEADLINE(headline) as typeof draft.headlineHook;
      return { ok: true, draft };
    });
    await agent("พาดหัวแรก");
    const save = (expectedRevision: number) => put(id, { baseJobId: base.id, expectedRevision, ...subtitles("ข้อความเดียวกัน") });
    check("fixture: the web saves over the agent's draft", (await save(1)).body.revision === 2);
    check("the same content at the revision the page knows: 200", same((await save(2)).body, { ok: true, revision: 2, webOnly: false }));
    await agent("พาดหัวใหม่");
    check("the same content after the agent changed the headline: 409, so the page loads that headline first",
      refused(await save(2), 409, "stale_revision"));
  });

  await section("D) an agent edit after a web save keeps the web text", async () => {
    // The base is a web B-roll re-render, which carries no link to the Held Preview: the draft is
    // saved under the base itself, and the agent must still build on it instead of over it.
    const { id, base } = await project({ hold: true });
    const rerendered = await prisma.videoJob.create({
      data: {
        userId: "owner", projectId: id, type: "create", status: "done",
        inputJson: JSON.stringify({ mode: "broll-rerender", sourceJobId: base.id }),
        outputJson: previewOutput("/api/renders/rerendered.mp4"),
      },
    });
    const root = await prisma.videoJob.findUniqueOrThrow({ where: { id: base.id } });
    for (const baseJobId of [base.id, rerendered.id]) {
      await prisma.editorProject.update({ where: { id }, data: { activeJobId: baseJobId, pendingEditJson: null } });
      const name = baseJobId === base.id ? "on the Held Preview" : "on a web B-roll re-render of it";
      check(`${name}: web save`, (await put(id, { baseJobId, expectedRevision: null, ...subtitles("ข้อความจากเว็บ") })).status === 200);
      const edited = await draftLib.updatePendingEditDraft("owner", root, (draft) => {
        draft.captions[1]!.text = "ข้อความจาก agent";
        return { ok: true, draft };
      });
      check(`${name}: the agent's edit is added to the web's text`,
        edited.ok && edited.state.draft.captions.map((caption) => caption.text).join("|") === "ข้อความจากเว็บ|ข้อความจาก agent",
        JSON.stringify(edited));
      const view = await open(id);
      check(`${name}: it is an agent draft now`, view !== null && view.draft.webOnly === undefined
        && !((await row(id)).pendingEditJson ?? "").includes("webOnly"));
    }
  });

  // ── a stub pipeline: every render finishes at once ──
  let renders = 0;
  const caller = {
    async post(path: string) {
      if (path === "/api/videos/render") { renders += 1; return { jobId: `render-${renders}` }; }
      if (path === "/api/videos") return { id: `gallery-${renders}` };
      throw new Error(`unexpected POST ${path}`);
    },
    async patch() { return {}; },
    async get(path: string) {
      if (path.startsWith("/api/videos/render-progress")) {
        return { progress: 100, videoUrl: `/api/renders/out-${renders}.mp4`, error: null, stage: "done" };
      }
      if (path === "/api/music") return { tracks: [], userTracks: [] };
      throw new Error(`unexpected GET ${path}`);
    },
  };
  async function run(jobId: string) {
    await prisma.videoJob.update({ where: { id: jobId }, data: { status: "processing", startedAt: new Date() } });
    await runOrchestrator(jobId, "owner", { caller: caller as never, sleep: async () => {}, refundOneClip: async () => {} } as never);
    return prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
  }

  await section("E) an export at the current revision clears the draft; a later save survives it", async () => {
    for (const savedMeanwhile of [false, true]) {
      const { id, base } = await project();
      await put(id, { baseJobId: base.id, expectedRevision: null, ...subtitles("ก่อนส่งออก") });
      const exported = await enqueueEditorExport({
        user: { id: "owner", plan: "PRO" }, brandVisualAccess: { canUse: false }, sourceJobId: base.id,
        subtitleOverlayConfig: { durationInFrames: 30, voiceFile: "/api/audio/voice.wav" },
        idempotencyKey: `export-${id}`, expectedPendingRevision: 1,
      });
      check("the export is accepted at the saved revision", exported.ok, JSON.stringify(exported));
      if (!exported.ok) return;
      const input = JSON.parse((await prisma.videoJob.findUniqueOrThrow({ where: { id: exported.job.id } })).inputJson) as Json;
      if (savedMeanwhile) {
        check("a save while the export runs is accepted",
          (await put(id, { baseJobId: base.id, expectedRevision: 1, ...subtitles("แก้ระหว่างส่งออก") })).body.revision === 2);
      }
      // What the worker does once the export is done (orchestrator.ts, G12).
      await draftLib.clearPendingEditDraftIfRevision("owner", id, input.mcpPendingEditRevision as number);
      const view = await open(id);
      if (savedMeanwhile) check("the save made during the export is still there", view?.draft.captions[0]?.text === "แก้ระหว่างส่งออก");
      else {
        check("the exported draft is cleared", view === null && (await row(id)).pendingEditJson === null);
        check("the next edit is saved again, whatever revision the browser remembers",
          (await put(id, { baseJobId: base.id, expectedRevision: 1, ...subtitles("แก้หลังส่งออก") })).body.revision === 3);
      }
    }
  });

  await section("F) a B-roll re-render with a saved draft finishes and carries it to the new base", async () => {
    for (const sendsRevision of [true, false]) {
      const { id, base } = await project();
      await put(id, { baseJobId: base.id, expectedRevision: null, ...subtitles("ซับที่แก้ไว้") });
      const apply = await enqueueBrollRerender({
        user: { id: "owner", plan: "PRO" }, sourceJobId: base.id,
        windowEdits: [{ index: 0, transition: "cut" }], idempotencyKey: `apply-${id}`,
        ...(sendsRevision ? { expectedPendingRevision: 1 } : {}),
      });
      const name = sendsRevision ? "with the draft's revision" : "from a page that never loaded the draft";
      check(`${name}: accepted`, apply.ok, JSON.stringify(apply));
      if (!apply.ok) continue;
      check(`${name}: a save while it renders is refused, not applied`,
        refused(await put(id, { baseJobId: base.id, expectedRevision: 1, ...subtitles("แก้ระหว่างเรนเดอร์") }), 409, "render_in_flight"));
      const done = await run(apply.job.id);
      check(`${name}: the re-render finishes`, done.status === "done", done.errorMessage ?? "");
      const view = await open(id);
      check(`${name}: the saved text is on the new base`,
        view?.baseJobId === apply.job.id && view.draft.captions[0]?.text === "ซับที่แก้ไว้" && view.draft.webOnly === true,
        JSON.stringify(view));
      const next = await put(id, { baseJobId: apply.job.id, expectedRevision: view?.revision ?? null, ...subtitles("แก้ต่อบนฐานใหม่") });
      check(`${name}: editing goes on from the new base`, next.status === 200, JSON.stringify(next));
    }
  });

  await section("H) the editor in a real browser", async () => {
    const hooks = "src/app/(dashboard)/video-editor/_v2";
    const bundle = await build({
      stdin: { contents: EDITOR_PROBE(join(ROOT, hooks)), loader: "tsx", resolveDir: ROOT, sourcefile: "probe.tsx" },
      bundle: true, write: false, platform: "browser", format: "iife",
      banner: { js: "var process = { env: {} };" },
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [{ name: "stubs", setup(plugin) {
        const stubs: Record<string, string> = {
          "@/lib/authenticated-fetch": "export const authenticatedFetch = (...args) => fetch(...args);",
          sonner: "window.__toasts = []; const say = (text) => { window.__toasts.push(String(text)); }; export const toast = Object.assign(say, { error: say, success: say, info: say, warning: say });",
        };
        plugin.onResolve({ filter: /^(@\/lib\/authenticated-fetch|sonner)$/ }, ({ path }) => ({ path, namespace: "stub" }));
        plugin.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: stubs[path], loader: "js" }));
      } }],
    });
    const script = bundle.outputFiles[0]!.text;

    /** Every save request the browsers made, with its answer (null = the connection was cut). */
    const saves: Array<{ project: string; body: Json; status: number | null }> = [];
    const applies: Json[] = [];
    let offline = false;
    const http = createServer((request, response) => {
      void (async () => {
        const url = new URL(request.url ?? "/", "http://localhost");
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        const raw = Buffer.concat(chunks).toString("utf8");
        const send = (status: number, body: unknown) => {
          response.writeHead(status, { "Content-Type": "application/json" });
          response.end(JSON.stringify(body));
        };
        const [, projectId, save] = /^\/api\/editor-projects\/([^/]+)(\/subtitle-draft)?$/.exec(url.pathname) ?? [];
        if (projectId) {
          if (save) {
            const body = JSON.parse(raw) as Json;
            if (offline) { saves.push({ project: projectId, body, status: null }); request.socket.destroy(); return; }
            const reply = await put(projectId, null, raw);
            saves.push({ project: projectId, body, status: reply.status });
            return send(reply.status, reply.body);
          }
          const reply = await GET(new Request("https://example.test/"), { params: Promise.resolve({ id: projectId }) });
          return send(reply.status, await reply.json());
        }
        if (url.pathname === "/api/videos/jobs" && request.method === "POST") {
          const body = JSON.parse(raw) as Json;
          applies.push(body);
          const result = await enqueueBrollRerender({
            user: { id: "owner", plan: "PRO" }, sourceJobId: body.sourceJobId as string, windowEdits: body.windowEdits,
            idempotencyKey: body.idempotencyKey as string,
            ...(body.expectedPendingRevision !== undefined ? { expectedPendingRevision: body.expectedPendingRevision as number } : {}),
          });
          return result.ok ? send(200, { jobId: result.job.id, idempotencyKey: body.idempotencyKey })
            : send(result.status, { error: result.error, message: result.message });
        }
        const [, jobId] = /^\/api\/videos\/jobs\/([^/]+)$/.exec(url.pathname) ?? [];
        if (jobId) {
          const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
          return send(200, {
            id: job.id, status: job.status, projectId: job.projectId, idempotencyKey: job.idempotencyKey,
            progress: job.progress, output: job.outputJson ? JSON.parse(job.outputJson) : null,
          });
        }
        if (url.pathname === "/bundle.js") {
          response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
          response.end(script);
          return;
        }
        if (url.pathname.startsWith("/editor/")) {
          const open = await row(url.pathname.slice("/editor/".length));
          const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: open.activeJobId! } });
          const output = JSON.parse(job.outputJson!);
          // Long enough for the headline the editor makes from the opening card.
          output.preview.audioDurationMs = 20_000;
          const boot = { projectId: open.id, jobId: job.id, output, autoExport: url.searchParams.has("autoexport") };
          response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          response.end(`<div id="root"></div><script>window.__boot = ${JSON.stringify(boot)}</script><script src="/bundle.js"></script>`);
          return;
        }
        send(200, {});
      })().catch((error: unknown) => {
        console.error("  test server:", error);
        response.writeHead(500);
        response.end("{}");
      });
    });
    const browser = await puppeteer.launch({
      executablePath: process.env.CHROME_BIN || (process.platform === "darwin"
        ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : await puppeteer.executablePath()),
      headless: true, args: ["--no-sandbox"],
    });
    await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
    const address = http.address();
    const origin = `http://127.0.0.1:${typeof address === "object" ? address?.port : ""}`;

    type Shown = {
      text: string; unsaved: boolean; restorable: string | null; banner: string | null; status: string; surface: string;
      revision: number | null; local: string | null; toasts: string[]; headline: string; staged: number; applying: boolean;
      exports: Array<{ sourceJobId: string; expectedPendingRevision?: number; editorSnapshot: { captions: Array<{ text: string }> } }>; firstText: string;
    };
    const show = (page: Page) => page.evaluate(() => (window as unknown as { __show: () => unknown }).__show()) as Promise<Shown>;
    let patience = 10_000;
    async function until(page: Page, name: string, ready: (shown: Shown) => boolean, timeout = patience): Promise<Shown> {
      const deadline = Date.now() + timeout;
      for (;;) {
        const shown = await show(page);
        if (ready(shown)) { check(name, true); return shown; }
        // After one miss the rest is likely to miss too: do not wait ten seconds for each.
        if (Date.now() > deadline) { patience = 2_000; check(name, false, JSON.stringify(shown)); return shown; }
        await new Promise((done) => setTimeout(done, 50));
      }
    }
    const act = (page: Page, name: string, ...args: unknown[]) =>
      page.evaluate((action, values) => (window as unknown as { __act: Record<string, (...input: unknown[]) => void> }).__act[action]!(...values), name, args);
    const errors: string[] = [];
    /** Another device: its own cookies and its own local copy. */
    async function device(projectId: string, query = ""): Promise<Page> {
      const page = await (await browser.createBrowserContext()).newPage();
      page.on("pageerror", (error) => errors.push(error instanceof Error ? error.message : String(error)));
      page.on("dialog", (dialog) => { void dialog.accept(); });
      await page.goto(`${origin}/editor/${projectId}${query}`);
      await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready));
      return page;
    }
    /** Finish the B-roll re-render this page has just asked for. */
    const finishRender = async (projectId: string) => {
      for (let turn = 0; ; turn += 1) {
        const job = await prisma.videoJob.findFirst({ where: { projectId, status: "queued" } });
        if (job) return { id: job.id, status: (await run(job.id)).status };
        if (turn > 100) throw new Error("no B-roll re-render was queued");
        await new Promise((done) => setTimeout(done, 50));
      }
    };
    const savedText = async (projectId: string) =>
      draftLib.parsePendingEditDraft((await row(projectId)).pendingEditJson)?.captions[0]?.text ?? null;
    const CONFLICT_TOAST = "ซับคลิปนี้ถูกแก้จากที่อื่น โหลดฉบับล่าสุดให้แล้ว ถ้าจะใช้ที่เพิ่งแก้ในหน้านี้ กด \"กู้คืนการแก้ไข\"";

    try {
      // ── typing, another device, layout switch ──
      const one = await project();
      const desktop = await device(one.id);
      const before = await show(desktop);
      await act(desktop, "type", "พิมพ์ตัวแรก");
      await act(desktop, "type", "พิมพ์จนจบ");
      check("H1 while it is not saved yet the leave-page warning is on", (await show(desktop)).unsaved);
      const typed = await until(desktop, "H1 about a second later it is saved, and says so", (shown) => shown.status === "saved" && !shown.unsaved);
      check("H1 one request carried the last text", saves.length === 1 && await savedText(one.id) === "พิมพ์จนจบ");
      check("H1 the browser's own copy is cleared", typed.local === null && typed.restorable === null);
      check("H1 no AI-agent banner over the creator's own edits", typed.banner === null);
      const phone = await device(one.id);
      const opened = await until(phone, "H1 another device opens with the edit, no action needed", (shown) => shown.text === "พิมพ์จนจบ");
      check("H1 with nothing to restore, no banner and nothing unsaved",
        opened.restorable === null && opened.banner === null && !opened.unsaved);
      await act(desktop, "surface", "mobile");
      const remounted = await until(desktop, "H1 a layout switch keeps it", (shown) => shown.surface === "mobile");
      check("H1 the new layout starts from the saved text, not an older one", remounted.firstText === "พิมพ์จนจบ");
      check("H1 the opening headline still follows the first card after the save",
        before.headline === "สวัสดีค่ะ" && remounted.headline === "พิมพ์จนจบ", `${before.headline} → ${remounted.headline}`);
      await act(desktop, "type", "สลับจอทันที");
      await act(desktop, "surface", "desktop");
      const switched = await until(desktop, "H1 text typed right before a switch is there a moment later",
        (shown) => shown.surface === "desktop" && shown.text === "สลับจอทันที" && shown.status === "saved" && !shown.unsaved);
      check("H1 without asking to restore it", switched.restorable === null && switched.local === null);
      const undone = saves.length;
      await act(desktop, "type", "พิมพ์แล้วเปลี่ยนใจ");
      await act(desktop, "type", "สลับจอทันที");
      await new Promise((done) => setTimeout(done, 1_500));
      check("H1 a change taken back is not sent", saves.length === undone && (await show(desktop)).status === "saved");

      // ── two devices ──
      await act(phone, "stage");
      await act(phone, "type", "แก้บนมือถือที่เปิดค้าง");
      const conflict = await until(phone, "H2 the older page loads the newer version instead of overwriting it",
        (shown) => shown.text === "สลับจอทันที" && shown.restorable !== null);
      check("H2 nothing was overwritten on the server", await savedText(one.id) === "สลับจอทันที");
      check("H2 its own edit waits in the restore banner and in the browser's own copy",
        conflict.restorable === "แก้บนมือถือที่เปิดค้าง" && conflict.local === "แก้บนมือถือที่เปิดค้าง");
      check("H2 the creator is told, in the agreed words", conflict.toasts.filter((text) => text === CONFLICT_TOAST).length === 1, JSON.stringify(conflict.toasts));
      check("H2 B-roll changes staged on that page are kept", conflict.staged === 1);
      await act(phone, "restore");
      await until(phone, "H2 restoring saves it on top", (shown) => shown.text === "แก้บนมือถือที่เปิดค้าง" && shown.status === "saved" && !shown.unsaved);
      check("H2 the server now holds the restored edit", await savedText(one.id) === "แก้บนมือถือที่เปิดค้าง");

      // ── an unanswered restore banner ──
      const nine = await project();
      const busy = await device(nine.id);
      await busy.evaluate((projectId, jobId, state) => {
        localStorage.setItem(`editor-v2-subtitle-draft:account-a:${projectId}:${jobId}`, JSON.stringify({ version: 1, jobId, savedAt: Date.now(), ...state }));
      }, nine.id, nine.base.id, (() => {
        const { captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs } = subtitles("ฉบับเก่าในเครื่อง");
        return { captions, overrides: captionOverrides, cfg: subtitleConfig, cardLen, tailHoldMs };
      })());
      await busy.goto(`${origin}/editor/${nine.id}`);
      await until(busy, "H2 fixture: an older local version waits in the banner", (shown) => shown.restorable === "ฉบับเก่าในเครื่อง");
      await act(busy, "type", "พิมพ์โดยไม่ตอบแบนเนอร์");
      const pastBanner = await until(busy, "H2 an unanswered banner does not hold up the server save", (shown) => shown.status === "saved" && !shown.unsaved);
      check("H2 and the older version is still offered", pastBanner.restorable === "ฉบับเก่าในเครื่อง" && pastBanner.local === "ฉบับเก่าในเครื่อง");
      await put(nine.id, { baseJobId: nine.base.id, expectedRevision: 1, ...subtitles("อีกเครื่องแทรก") });
      await act(busy, "type", "พิมพ์ต่อทั้งที่ยังไม่ตอบ");
      const threeWay = await until(busy, "H2 a conflict on top of it is shown as not saved", (shown) => shown.status === "error");
      check("H2 three versions, none lost: screen, banner, server", threeWay.text === "พิมพ์ต่อทั้งที่ยังไม่ตอบ" && threeWay.unsaved
        && threeWay.restorable === "ฉบับเก่าในเครื่อง" && await savedText(nine.id) === "อีกเครื่องแทรก", JSON.stringify(threeWay));
      await act(busy, "export");
      await new Promise((done) => setTimeout(done, 500));
      check("H2 an export waits for the answer", (await show(busy)).exports.length === 0);
      await act(busy, "discard");
      const answered = await until(busy, "H2 once answered, the newer version loads", (shown) => shown.text === "อีกเครื่องแทรก");
      check("H2 and what was typed takes the banner's place", answered.restorable === "พิมพ์ต่อทั้งที่ยังไม่ตอบ" && answered.local === "พิมพ์ต่อทั้งที่ยังไม่ตอบ");
      await busy.close();

      // ── export ──
      await act(phone, "unstage");
      await act(phone, "type", "แก้แล้วส่งออกทันที");
      await act(phone, "export");
      const exported = await until(phone, "H3 export right after typing goes out", (shown) => shown.exports.length === 1);
      check("H3 it saved first and names the revision it exports",
        await savedText(one.id) === "แก้แล้วส่งออกทันที"
        && exported.exports[0]?.expectedPendingRevision === (await row(one.id)).pendingEditRevision
        && exported.exports[0]?.editorSnapshot.captions[0]?.text === "แก้แล้วส่งออกทันที", JSON.stringify(exported.exports));
      await act(desktop, "type", "ส่งออกจากหน้าที่เก่ากว่า");
      await act(desktop, "export");
      const held = await until(desktop, "H3 export with a conflict shows the other version first", (shown) => shown.restorable === "ส่งออกจากหน้าที่เก่ากว่า");
      await new Promise((done) => setTimeout(done, 300));
      check("H3 and exports nothing", held.exports.length === 0 && (await show(desktop)).exports.length === 0);
      await desktop.close(); await phone.close();

      // ── B-roll apply ──
      const two = await project();
      const editor = await device(two.id);
      const other = await device(two.id);
      await act(editor, "stage");
      await act(editor, "type", "ก่อนอัปเดต B-roll");
      await act(editor, "apply");
      await until(editor, "H4 the apply starts", (shown) => shown.applying && applies.length === 1);
      check("H4 the edit was saved first and the request names that revision",
        applies[0]?.expectedPendingRevision === 1 && await savedText(two.id) === "ก่อนอัปเดต B-roll", JSON.stringify(applies));
      const quiet = saves.length;
      await act(editor, "type", "พิมพ์ระหว่างเรนเดอร์");
      await new Promise((done) => setTimeout(done, 1_500));
      check("H4 nothing is saved while the B-roll renders", saves.length === quiet);
      check("H4 the browser keeps it meanwhile", (await show(editor)).local === "พิมพ์ระหว่างเรนเดอร์");
      const rendering = await finishRender(two.id);
      check("H4 the re-render finishes", rendering.status === "done");
      await until(editor, "H4 then it is saved on the new base", (shown) => !shown.applying && shown.status === "saved" && !shown.unsaved && shown.text === "พิมพ์ระหว่างเรนเดอร์");
      const moved = await row(two.id);
      check("H4 the server holds it there", moved.activeJobId === rendering.id && await savedText(two.id) === "พิมพ์ระหว่างเรนเดอร์"
        && saves.at(-1)?.body.baseJobId === rendering.id && saves.at(-1)?.status === 200, JSON.stringify(saves.slice(quiet)));
      check("H4 without a false alarm about somebody else", !(await show(editor)).toasts.includes(CONFLICT_TOAST));
      await editor.close(); await other.close();

      const ten = await project();
      const both = await device(ten.id);
      await act(both, "stage");
      await act(both, "exportWithBroll");
      await until(both, "H4 export with B-roll changes renders them first", (shown) => shown.applying);
      await act(both, "type", "พิมพ์ระหว่างรอส่งออก");
      const swapped = await finishRender(ten.id);
      const sent = await until(both, "H4 then the export goes out", (shown) => shown.exports.length === 1);
      check("H4 with the text on screen, not the text from before the render",
        sent.exports[0]?.editorSnapshot.captions[0]?.text === "พิมพ์ระหว่างรอส่งออก"
        && sent.exports[0]?.sourceJobId === swapped.id
        && await savedText(ten.id) === "พิมพ์ระหว่างรอส่งออก"
        && sent.exports[0]?.expectedPendingRevision === (await row(ten.id)).pendingEditRevision, JSON.stringify(sent.exports));
      await both.close();

      const three = await project();
      const stale = await device(three.id);
      await put(three.id, { baseJobId: three.base.id, expectedRevision: null, ...subtitles("แก้จากอีกเครื่อง") });
      await act(stale, "stage");
      await act(stale, "apply");
      await until(stale, "H5 a page opened before another device saved can still apply B-roll", (shown) => shown.applying && applies.length === 3);
      await finishRender(three.id);
      await until(stale, "H5 and then shows the other device's edit", (shown) => !shown.applying && shown.text === "แก้จากอีกเครื่อง");
      await stale.close();

      const four = await project();
      const late = await device(four.id);
      await act(late, "type", "ฉบับแรก");
      await until(late, "H6 fixture: saved", (shown) => shown.status === "saved" && !shown.unsaved);
      await put(four.id, { baseJobId: four.base.id, expectedRevision: 1, ...subtitles("อีกเครื่องแก้ทับ") });
      await act(late, "stage");
      await act(late, "apply");
      const freed = await until(late, "H6 B-roll apply over a newer version loads that version and lets go", (shown) => shown.text === "อีกเครื่องแก้ทับ" && !shown.applying);
      check("H6 the staged B-roll change is still there to apply", freed.staged === 1);
      check("H6 no render was started", await prisma.videoJob.count({ where: { projectId: four.id } }) === 1);
      await late.close();

      // ── offline, switched off ──
      const five = await project();
      const train = await device(five.id);
      offline = true;
      await act(train, "type", "พิมพ์ตอนออฟไลน์");
      const lost = await until(train, "H7 offline: shown as not saved", (shown) => shown.status === "error");
      check("H7 the browser's own copy and the leave-page warning stay", lost.local === "พิมพ์ตอนออฟไลน์" && lost.unsaved);
      offline = false;
      await train.evaluate(() => { window.dispatchEvent(new Event("online")); });
      await until(train, "H7 back online: saved, own copy cleared", (shown) => shown.status === "saved" && !shown.unsaved && shown.local === null, 2_000);
      await act(train, "type", "ปิดหน้าทันที");
      await train.goto("about:blank");
      for (let turn = 0; turn < 40 && await savedText(five.id) !== "ปิดหน้าทันที"; turn += 1) await new Promise((done) => setTimeout(done, 50));
      check("H7 closing the page right after typing still saves", await savedText(five.id) === "ปิดหน้าทันที");
      await train.goto(`${origin}/editor/${five.id}`);
      const back = await until(train, "H7 reopening shows it", (shown) => shown.text === "ปิดหน้าทันที");
      check("H7 with nothing left to restore", back.restorable === null && back.local === null);
      await train.close();

      process.env.EDITOR_SUBTITLE_SERVER_SAVE = "0";
      const six = await project();
      const off = await device(six.id);
      const start = saves.length;
      await act(off, "type", "ปิดสวิตช์อยู่");
      await new Promise((done) => setTimeout(done, 1_500));
      await act(off, "type", "ยังพิมพ์ต่อได้");
      await new Promise((done) => setTimeout(done, 1_500));
      const today = await show(off);
      check("H8 switched off: one refused request, then today's behaviour",
        saves.length === start + 1 && today.local === "ยังพิมพ์ต่อได้" && today.unsaved && today.status === "idle", JSON.stringify(today));
      await act(off, "export");
      const plain = await until(off, "H8 export works as today", (shown) => shown.exports.length === 1);
      check("H8 without a revision", plain.exports[0]?.expectedPendingRevision === undefined);
      delete process.env.EDITOR_SUBTITLE_SERVER_SAVE;
      await off.close();

      // ── an agent's draft; auto-export ──
      const seven = await project({ hold: true });
      const root = await prisma.videoJob.findUniqueOrThrow({ where: { id: seven.base.id } });
      await draftLib.updatePendingEditDraft("owner", root, (draft) => {
        draft.headlineHook = HEADLINE("พาดหัวจาก agent") as typeof draft.headlineHook;
        return { ok: true, draft };
      });
      const shared = await device(seven.id);
      await until(shared, "H9 an agent's draft shows its banner", (shown) => shown.banner !== null && shown.headline === "พาดหัวจาก agent");
      await act(shared, "type", "เว็บแก้ต่อจาก agent");
      const onTop = await until(shared, "H9 a web edit on top of it is saved", (shown) => shown.status === "saved" && !shown.unsaved);
      check("H9 the banner and the agent's headline stay", onTop.banner !== null && onTop.headline === "พาดหัวจาก agent"
        && draftLib.parsePendingEditDraft((await row(seven.id)).pendingEditJson)?.headlineHook?.headline === "พาดหัวจาก agent");
      await shared.close();

      for (const agent of [false, true]) {
        const eight = await project({ hold: true });
        await put(eight.id, { baseJobId: eight.base.id, expectedRevision: null, ...subtitles("แก้ไว้ก่อน") });
        if (agent) {
          await draftLib.updatePendingEditDraft("owner", await prisma.videoJob.findUniqueOrThrow({ where: { id: eight.base.id } }),
            (draft) => ({ ok: true, draft }));
        }
        const auto = await device(eight.id, "?autoexport=1");
        if (agent) {
          await new Promise((done) => setTimeout(done, 500));
          check("H10 an agent's draft still waits for the creator", (await show(auto)).exports.length === 0);
        } else {
          await until(auto, "H10 the creator's own saved edits do not hold back auto-export", (shown) => shown.exports.length === 1);
        }
        await auto.close();
      }
      check("no page error", errors.length === 0, errors.join(" | "));
    } finally {
      delete process.env.EDITOR_SUBTITLE_SERVER_SAVE;
      await browser.close();
      http.closeAllConnections();
      await new Promise<void>((done) => http.close(() => done()));
    }
  });

  await prisma.$disconnect();
}

/** The editor's two real hooks, wired the way the Shell and the Post phase wire them. */
const EDITOR_PROBE = (hooks: string) => `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { usePendingEditDraft } from ${JSON.stringify(join(hooks, "usePendingEditDraft.ts"))};
import { usePostPhaseEditor } from ${JSON.stringify(join(hooks, "usePostPhaseEditor.ts"))};

const boot = window.__boot;
const exports = [];
let shell, ed, surfaceNow, firstText;

function Editor({ surface, jobId, onAdoptJob, draft }) {
  const job = { phase: "done", jobId, projectId: boot.projectId, contentPreflightId: null, output: boot.output, jobType: "preview",
    currentStep: null, progress: 100, queuePosition: null, errorMessage: null, errorCode: null, errorProvider: null, mediaState: null };
  ed = usePostPhaseEditor(job, "", {
    projectId: boot.projectId, accountId: "account-a", narrativeSourceKind: "manual", surface,
    onExportJob: async (input) => { exports.push(input); return { ok: true }; },
    onAdoptJob, onNewProject: () => {}, pendingEdit: draft.pendingEdit, onReloadPendingEdit: draft.reloadPendingEdit,
    subtitleSave: draft.subtitleSave, autoExportOnReady: boot.autoExport,
  });
  if (surfaceNow !== surface) { surfaceNow = surface; firstText = ed.captions[0]?.text; }
  return null;
}
function Shell() {
  const [jobId, setJobId] = useState(boot.jobId);
  const [surface, setSurface] = useState("desktop");
  const draft = usePendingEditDraft(boot.projectId, jobId);
  shell = { draft, setSurface };
  // Like PostPhase, the editor opens with whatever draft is loaded by then.
  const [loaded, setLoaded] = useState(!boot.autoExport);
  if (!loaded && draft.pendingEdit) setLoaded(true);
  return loaded ? <Editor key={surface} surface={surface} jobId={jobId} onAdoptJob={(next) => setJobId(next.id)} draft={draft} /> : null;
}
createRoot(document.getElementById("root")).render(<Shell />);

const localText = () => {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith("editor-v2-subtitle-draft:")) return JSON.parse(localStorage.getItem(key)).captions[0].text;
  }
  return null;
};
window.__show = () => ({
  text: ed.captions[0]?.text ?? "", unsaved: ed.hasUnsavedSubtitleEdits, restorable: ed.restorableSubtitleDraft?.captions[0].text ?? null,
  banner: ed.pendingEditBanner, status: shell.draft.subtitleSaveStatus, surface: surfaceNow, revision: shell.draft.pendingEdit?.revision ?? null,
  local: localText(), toasts: window.__toasts, headline: ed.headlineHook.enabled ? ed.headlineHook.headline : "", staged: ed.pendingBrollEditCount,
  applying: ed.applyingWindows !== null, exports, firstText,
});
window.__act = {
  type: (text) => { ed.setSelected(0); ed.handleCaptionsChange(ed.captions.map((card, index) => (index === 0 ? { ...card, text } : card)), true); },
  surface: (next) => { shell.setSurface(next); },
  stage: () => { ed.setBrollWindowStyle(0, { transition: "cut" }); },
  unstage: () => { ed.clearWindowEdit(0); },
  apply: () => { void ed.applyWindowEdits(); },
  exportWithBroll: () => { void ed.exportVideo(true); },
  restore: () => { ed.restoreSubtitleDraft(); },
  discard: () => { ed.discardSubtitleDraft(); },
  export: () => { void ed.exportVideo(); },
};
const wait = setInterval(() => { if (ed || boot.autoExport) { clearInterval(wait); window.__ready = Boolean(ed); if (!ed) { const again = setInterval(() => { if (ed) { clearInterval(again); window.__ready = true; } }, 10); } } }, 10);
`;

/** Timers the test moves by hand. */
function fakeClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const settle = async () => { for (let turn = 0; turn < 10; turn += 1) await Promise.resolve(); };
  return {
    clock: {
      setTimeout: (run: () => void, ms: number) => { seq += 1; timers.set(seq, { at: now + ms, run }); return seq; },
      clearTimeout: (id: unknown) => { timers.delete(id as number); },
    },
    settle,
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        now = next[1].at;
        next[1].run();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

async function queueChecks() {
  const { createSubtitleSaveQueue } = await import("../src/app/(dashboard)/video-editor/_v2/subtitle-save-queue");
  const state = (text: string): SubtitleDraftState => ({
    captions: [{ text, startMs: 0, endMs: 1_000 }], overrides: {}, cfg: STYLE as SubtitleDraftState["cfg"],
    cardLen: "sentence", tailHoldMs: 0,
  });

  type Sent = SubtitleSaveRequest & { keepalive: boolean; reply: (reply: SubtitleSaveReply) => Promise<void>; fail: () => Promise<void> };
  function setup() {
    const time = fakeClock();
    const sent: Sent[] = [];
    const saved: string[] = [];
    const statuses: SubtitleSaveStatus[] = [];
    const conflicts: string[] = [];
    const owner = { saves: 0 };
    const queue = createSubtitleSaveQueue({
      clock: time.clock,
      transport: (request, { keepalive }) => new Promise((resolve, reject) => {
        sent.push({
          ...request, keepalive,
          reply: async (reply) => { resolve(reply); await time.settle(); },
          fail: async () => { reject(new TypeError("offline")); await time.settle(); },
        });
      }),
      onStatus: (status) => statuses.push(status),
      onSaved: () => { owner.saves += 1; },
    });
    const item = (text: string, extra: Partial<SubtitleSaveItem> = {}): SubtitleSaveItem => ({
      baseJobId: "base-1", expectedRevision: null, state: state(text), originalCaptions: [],
      onSaved: (result) => { saved.push(`${text}@${result.revision}`); },
      onConflict: (error) => { conflicts.push(`${text}:${error}`); },
      ...extra,
    });
    return { ...time, queue, owner, sent, saved, statuses, conflicts, item, text: (index: number) => sent[index]?.state.captions[0]?.text };
  }
  const ok = (revision: number, webOnly = true): SubtitleSaveReply => ({ status: 200, body: { ok: true, revision, webOnly } });
  const refuse = (status: number, error: string): SubtitleSaveReply => ({ status, body: { error } });

  await section("G1) typing is joined into one request, sent one second after the last change", async () => {
    const t = setup();
    t.queue.push(t.item("ก")); await t.advance(600);
    t.queue.push(t.item("กข")); await t.advance(600);
    t.queue.push(t.item("กขค")); await t.advance(999);
    check("nothing is sent while typing goes on", t.sent.length === 0);
    await t.advance(1);
    check("one request with the latest text", t.sent.length === 1 && t.text(0) === "กขค");
    await t.sent[0]!.reply(ok(1));
    check("the saved text is reported with its revision", same(t.saved, ["กขค@1"]) && t.owner.saves === 1);
    check("status went saving, then saved", same(t.statuses, ["saving", "saved"]));
  });

  await section("G2) one request at a time; the latest state wins and follows the last revision", async () => {
    const t = setup();
    t.queue.push(t.item("หนึ่ง", { expectedRevision: 4 })); await t.advance(1_000);
    t.queue.push(t.item("สอง", { expectedRevision: 4 })); await t.advance(1_500);
    t.queue.push(t.item("สาม", { expectedRevision: 4 })); await t.advance(1_500);
    check("the second request waits for the first", t.sent.length === 1 && t.sent[0]!.expectedRevision === 4);
    await t.sent[0]!.reply(ok(5));
    check("then only the latest state is sent", t.sent.length === 2 && t.text(1) === "สาม");
    check("on top of the revision just saved", t.sent[1]!.expectedRevision === 5);
  });

  await section("G3) network errors, 5xx, render_in_flight and base_changed are retried after 3 s, 10 s, then every 30 s", async () => {
    const t = setup();
    t.queue.push(t.item("ก")); await t.advance(1_000);
    await t.sent[0]!.fail();
    check("a failed save says so", t.statuses.at(-1) === "error");
    for (const [delay, answer] of [
      [3_000, refuse(500, "internal_error")],
      [10_000, refuse(409, "render_in_flight")],
      [30_000, refuse(409, "base_changed")],
      [30_000, refuse(502, "bad_gateway")],
    ] as const) {
      const before = t.sent.length;
      await t.advance(delay - 1);
      check(`no retry before ${delay / 1_000} s`, t.sent.length === before);
      await t.advance(1);
      check(`one retry at ${delay / 1_000} s`, t.sent.length === before + 1);
      await t.sent.at(-1)!.reply(answer);
    }
    const before = t.sent.length;
    t.queue.wake(); await t.settle();
    check("coming back online retries at once", t.sent.length === before + 1);
    await t.sent.at(-1)!.reply(ok(1));
    check("and then it is saved", t.statuses.at(-1) === "saved" && same(t.saved, ["ก@1"]));
    t.queue.push(t.item("ข")); await t.advance(1_000);
    await t.sent.at(-1)!.fail();
    await t.advance(3_000);
    check("the wait starts over at 3 s after a success", t.text(t.sent.length - 1) === "ข" && t.sent.length === before + 3);
  });

  await section("G4) a lost answer is asked again before newer text, so our own save is no conflict", async () => {
    const t = setup();
    t.queue.push(t.item("แรก")); await t.advance(1_000);
    t.queue.push(t.item("ใหม่กว่า")); await t.advance(500);
    await t.sent[0]!.fail(); // the server saved it as revision 1; the answer was lost
    await t.advance(3_000);
    check("the same text goes first", t.text(1) === "แรก" && t.sent.length === 2);
    await t.sent[1]!.reply(ok(1));
    check("then the newer text, on top of it", t.text(2) === "ใหม่กว่า" && t.sent[2]!.expectedRevision === 1);
  });

  await section("G5) a conflict stops the queue until the editor has loaded the other version", async () => {
    for (const error of ["stale_revision", "draft_elsewhere"]) {
      const t = setup();
      t.queue.push(t.item("ของฉัน", { expectedRevision: 1 })); await t.advance(1_000);
      await t.sent[0]!.reply(refuse(409, error));
      check(`${error}: reported to the editor and shown as not saved`, same(t.conflicts, [`ของฉัน:${error}`]) && t.statuses.at(-1) === "error");
      await t.advance(120_000);
      t.queue.wake(); await t.settle();
      t.queue.push(t.item("พิมพ์ต่อ", { expectedRevision: 1 })); await t.advance(5_000);
      check(`${error}: nothing more is sent on the old revision`, t.sent.length === 1);
      t.queue.push(t.item("หลังโหลดฉบับล่าสุด", { expectedRevision: 2 })); await t.advance(1_000);
      check(`${error}: saving goes on from the version the editor loaded`, t.sent.length === 2 && t.sent[1]!.expectedRevision === 2);
    }
    const t = setup();
    t.queue.push(t.item("ของฉัน", { expectedRevision: 1 })); await t.advance(1_000);
    await t.sent[0]!.reply(refuse(409, "draft_elsewhere"));
    t.queue.retry(); await t.settle();
    check("the creator's own retry asks again", t.sent.length === 2 && t.text(1) === "ของฉัน");
  });

  await section("G6) switched off: the queue goes quiet and says nothing", async () => {
    const t = setup();
    t.queue.push(t.item("ก")); await t.advance(1_000);
    await t.sent[0]!.reply(refuse(503, "disabled"));
    t.queue.push(t.item("ข")); t.queue.retry(); await t.advance(60_000);
    check("no more requests, status idle", t.sent.length === 1 && t.statuses.at(-1) === "idle");
    let settled = false;
    void t.queue.flush().then(() => { settled = true; });
    await t.settle();
    check("flush does not hold anything up", settled);
  });

  await section("G7) a refused draft waits for the next change or the creator's retry", async () => {
    const t = setup();
    t.queue.push(t.item("ก")); await t.advance(1_000);
    await t.sent[0]!.reply(refuse(413, "draft_too_large"));
    await t.advance(120_000);
    check("no blind repeat, shown as not saved", t.sent.length === 1 && t.statuses.at(-1) === "error");
    t.queue.push(t.item("ข")); await t.advance(1_000);
    check("the next change is tried", t.sent.length === 2 && t.text(1) === "ข");
  });

  await section("G8) flush sends at once and waits until everything is saved, at most 5 s", async () => {
    const t = setup();
    let done = false;
    t.queue.push(t.item("ก"));
    void t.queue.flush().then(() => { done = true; }); await t.settle();
    check("it does not wait for the typing pause", t.sent.length === 1);
    t.queue.push(t.item("ข")); await t.settle();
    await t.sent[0]!.reply(ok(1));
    check("a newer change is sent too before it resolves", !done && t.sent.length === 2 && t.text(1) === "ข");
    await t.sent[1]!.reply(ok(2));
    check("resolved once settled", done);
    let idle = false;
    void t.queue.flush().then(() => { idle = true; }); await t.settle();
    check("with nothing to save it resolves at once", idle && t.sent.length === 2);
    t.queue.push(t.item("พิมพ์ต่อหลังส่งออก")); await t.advance(999);
    check("and the next change has its typing pause again", t.sent.length === 2);
    await t.advance(1); await t.sent[2]!.reply(ok(3));

    let late = false;
    t.queue.push(t.item("ค"));
    void t.queue.flush().then(() => { late = true; }); await t.advance(4_999);
    check("a server that does not answer holds it for 5 s", !late);
    await t.advance(1);
    check("and no longer", late);

    const down = setup();
    down.queue.push(down.item("ก"));
    void down.queue.flush(); await down.settle();
    await down.sent[0]!.fail(); await down.advance(2_999);
    check("a server that is down is not hammered while flush waits", down.sent.length === 1);

    const c = setup();
    let stopped = false;
    c.queue.push(c.item("ก"));
    void c.queue.flush().then(() => { stopped = true; }); await c.settle();
    await c.sent[0]!.reply(refuse(409, "stale_revision"));
    check("a conflict resolves it (the editor decides what to do)", stopped);
  });

  await section("G9) pause holds every save until all holders resume", async () => {
    const t = setup();
    t.queue.pause("apply");
    t.queue.push(t.item("ก")); await t.advance(60_000);
    check("nothing is sent while paused", t.sent.length === 0);
    check("and it does not claim to be saved", t.statuses.at(-1) === "saving");
    t.queue.pageHide(); await t.settle();
    check("not even when the page closes", t.sent.length === 0);
    t.queue.push(t.item("ข", { baseJobId: "base-2" }));
    t.queue.pause("other"); t.queue.resume("apply"); await t.advance(60_000);
    check("another holder keeps it paused", t.sent.length === 0);
    t.queue.resume("other"); await t.settle();
    check("after the last resume the latest state is saved on the new base",
      t.sent.length === 1 && t.text(0) === "ข" && t.sent[0]!.baseJobId === "base-2");
  });

  await section("G10) leaving the page sends the last state with keepalive when it is small enough", async () => {
    const t = setup();
    t.queue.push(t.item("ปิดหน้า")); t.queue.pageHide(); await t.settle();
    check("sent at once with keepalive", t.sent.length === 1 && t.sent[0]!.keepalive && t.text(0) === "ปิดหน้า");
    t.queue.push(t.item("กลับมาแก้ต่อ")); await t.advance(1_000);
    check("a page that comes back asks about that text first", t.text(1) === "ปิดหน้า" && !t.sent[1]!.keepalive);
    await t.sent[1]!.reply(ok(1));
    check("then saves the newer one on top", t.text(2) === "กลับมาแก้ต่อ" && t.sent[2]!.expectedRevision === 1);

    const big = setup();
    big.queue.push(big.item("ก".repeat(21_000))); big.queue.pageHide(); await big.settle();
    check("a body of 60 KB or more is left to the browser's own copy", big.sent.length === 0);
    const none = setup();
    none.queue.pageHide(); await none.settle();
    check("nothing unsaved: nothing sent", none.sent.length === 0);
  });

  await section("G11) dropping an undone edit, and closing the project", async () => {
    const t = setup();
    t.queue.push(t.item("พิมพ์ผิด")); t.queue.drop(); await t.advance(60_000);
    check("an edit taken back before it was sent is not sent", t.sent.length === 0 && t.statuses.at(-1) === "idle");
    const u = setup();
    u.queue.push(u.item("พิมพ์ผิด")); await u.advance(1_000);
    u.queue.drop(u.item("ข้อความเดิม"));
    await u.sent[0]!.reply(ok(1)); await u.advance(1_000);
    check("an edit taken back while it was being sent is put right on the server",
      u.sent.length === 2 && u.text(1) === "ข้อความเดิม" && u.sent[1]!.expectedRevision === 1);
    t.queue.push(t.item("ค้างส่ง")); t.queue.close(); await t.settle();
    check("closing sends the last text once", t.sent.length === 1 && t.text(0) === "ค้างส่ง");
    await t.sent[0]!.fail(); await t.advance(120_000);
    check("without retries (the browser's own copy still has it)", t.sent.length === 1);
    const other = setup();
    other.queue.push(other.item("โปรเจกต์ก่อนหน้า")); other.queue.close(); await other.settle();
    await other.sent[0]!.reply(ok(1));
    check("a late answer does not reach the project that is open now", other.owner.saves === 0);
  });

  await section("G12) another render is open: text waiting for the old one is forgotten", async () => {
    const t = setup();
    t.queue.openBase("base-1");
    t.queue.push(t.item("ก")); await t.advance(1_000);
    await t.sent[0]!.reply(refuse(409, "base_changed"));
    t.queue.openBase("base-2"); await t.advance(120_000);
    check("it is not asked about for ever, and nothing claims to be unsaved", t.sent.length === 1 && t.statuses.at(-1) === "idle");
    t.queue.push(t.item("ข", { baseJobId: "base-2", expectedRevision: 7 })); await t.advance(1_000);
    check("the new render's text is saved at its own revision", t.sent.length === 2 && t.sent[1]!.expectedRevision === 7);
    t.queue.openBase("base-3");
    t.queue.push(t.item("ค", { baseJobId: "base-3", expectedRevision: 9 }));
    await t.sent[1]!.reply(ok(8)); await t.advance(1_000);
    check("a late answer for the old render is not reported", t.saved.length === 0);
    check("text already waiting for the new render is kept", t.text(2) === "ค" && t.sent[2]!.expectedRevision === 9);
  });
}

async function main() {
  await serverChecks();
  await queueChecks();
  await section("I) the Shell: the right draft for the editor, read again after an export, one save hint", async () => {
    await verifySubtitleSaveShellWiring();
    check("the Shell's wiring", true);
  });
  console.log(`\nweb subtitle server save: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
