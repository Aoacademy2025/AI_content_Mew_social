// verify-web-picture-save.ts — picture changes made on the web are saved in the Pending Edit Draft
// (ADR 0064, plan docs/plans/2026-12-24-finished-clip-and-edit-pages.md, task 8a).
//
//  A) every kind of picture change comes back whole when the clip is opened again, and lands in the
//     clip both ways: applied by the web, and by an agent's export_video;
//  B) what is refused: somebody else's file, joints that do not fit, bad shapes. Always whole;
//  C) "the first picture" is the one of the clip's first render, also after a swap was downloaded;
//  D) a creator's draft with pictures stays the creator's: project headline, agent opening it;
//  E) over an agent's draft: an import still running, picture plus joint, headline, music and logo;
//  F) what the agent changed (`agentChanges`);
//  G) two devices, a save during a render, apply and what is left, nothing to write, the size limit;
//  H) GET and DELETE /api/editor-projects/:id/pending-edit;
//  I) the off switch, and files of a draft are kept from the clean-up;
//  J) which export a fresh draft starts from;
//  K) a clip made from the person's own media takes only such media;
//  L) a paid AI picture belongs to the clip and the window, whichever of its renders it was made for;
//  M) what the page hears about an order of an AI picture: open, given back, or never taken in;
//     and what an agent hears;
//  N) a free picture change takes only files that are known to be the person's own;
//  O) (inside M) words in Thai reach the picture in English, or nothing is ordered.
//
// Real routes, real agent tools, real worker code; stubbed: the Clerk session and the render itself.
// No picture is ever ordered from a provider.
// Self-contained: builds its own throwaway SQLite.
// Run: node --conditions=react-server --import tsx scripts/verify-web-picture-save.ts

import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import ts from "typescript";
import type { PendingEditDraft, PendingEditWindowEdit } from "../src/lib/mcp/pending-edit-draft";
import type { VideoJobPreviewData } from "../src/lib/mcp/video-job";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "web-picture-save-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.BRAND_ASSET_ROOT = join(dir, "brand-assets");
process.env.RENDER_VIA_QUEUE = "1";
process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT = "1";
for (const key of [
  "EDITOR_SUBTITLE_SERVER_SAVE", "EDITOR_PICTURE_SERVER_SAVE", "MINUTE_QUOTA", "CREDITS_LIVE", "RENDER_DEPLOY_DRAIN",
]) delete process.env[key];
execSync("npx prisma db push --skip-generate --accept-data-loss", { stdio: "ignore", env: process.env });

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail: unknown = "") {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); return; }
  failed += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.error(`  FAIL  ${name}${text ? `\n        ${text.slice(0, 1_200)}` : ""}`);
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
/** Equal whatever the order of the keys. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Json)
    .filter(([, field]) => field !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([key, field]) => [key, sorted(field)]));
}
const same = (left: unknown, right: unknown) => JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));

const STYLE = {
  preset: "stroke", effect: "pop", fontFamily: "Kanit", bold: true, fontWeight: 900 as const, fontSize: 80,
  textColor: "#FFFFFF", accentColor: "#FFE500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82,
};
/** Two cards of one second in each of the four windows of two seconds. */
const WORDS = ["หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด"];
const CAPTIONS = WORDS.map((text, index) => ({ text, startMs: index * 1_000, endMs: (index + 1) * 1_000 }));
const FIRST_SRC = ["a", "b", "c", "d"].map((name) => `/api/stocks/first-${name}.mp4`);
const HEADLINE = (headline: string) => ({
  enabled: true, headline, subheadline: "", preset: "black-highlight", durationMs: 3_000, verticalPos: 20,
});
const subtitles = (first = "แก้แล้ว", extra: Json = {}): Json => ({
  captions: CAPTIONS.map((caption, index) => (index === 0 ? { ...caption, text: first } : caption)),
  captionOverrides: {},
  subtitleConfig: STYLE,
  cardLen: "4",
  tailHoldMs: 0,
  ...extra,
});
function previewOutput(videoUrl: string, config: Json = {}, preview: Json = {}) {
  return JSON.stringify({
    version: 2,
    mode: "preview",
    videoUrl,
    preview: {
      captions: CAPTIONS,
      words: CAPTIONS.map(({ text, startMs, endMs }) => ({ word: text, startMs, endMs })),
      fullText: WORDS.join(" "),
      voiceUrl: "/api/renders/voice.wav",
      audioDurationMs: 8_000,
      config: {
        durationInFrames: 240,
        voiceFile: "/api/renders/voice.wav",
        bgVideos: FIRST_SRC.map((src, index) => ({
          src, start: index * 2, end: (index + 1) * 2, sourceIndex: index, clipDuration: 5, keyword: `first ${index}`,
        })),
        ...config,
      },
      ...preview,
    },
  });
}
const hex = (seed: number) => seed.toString(16).padStart(16, "0");
const stockSrc = (userId: string, seed: number) => `/api/stocks/stock-${userId}-window-pexels-${hex(seed)}.mp4`;

async function main() {
  const realRequire = createRequire(join(ROOT, "scripts/verify-web-picture-save.ts"));
  const fromSrc = (path: string) => realRequire(join(ROOT, "src", path));
  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const draftLib = fromSrc("lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const tools = fromSrc("lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools");
  const { resolvePendingWindowMedia } = fromSrc("lib/pending-broll-media") as typeof import("../src/lib/pending-broll-media");
  const { enqueueBrollRerender, enqueueEditorExport } = fromSrc("lib/editor-export-enqueue") as typeof import("../src/lib/editor-export-enqueue");
  const { runOrchestrator } = fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator");
  const { recordChargedClip } = fromSrc("lib/clip-charge") as typeof import("../src/lib/clip-charge");
  const { parseVideoJobOutput } = fromSrc("lib/mcp/video-job") as typeof import("../src/lib/mcp/video-job");
  const { normalizeMotionTemplateConfig } = fromSrc("lib/motion-broll-catalog") as typeof import("../src/lib/motion-broll-catalog");
  const { normalizeWebPendingEdit } = fromSrc("app/(dashboard)/video-editor/_v2/pending-edit-view") as typeof import("../src/app/(dashboard)/video-editor/_v2/pending-edit-view");
  const storage = fromSrc("lib/media-storage-rollout") as typeof import("../src/lib/media-storage-rollout");

  // ── the real route handlers; only the Clerk session is stubbed ──
  let actorId: string | null = "owner";
  type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  function loadRoute(path: string, stubs: Record<string, () => Json> = {}): Record<string, Handler> {
    const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName: path,
    }).outputText;
    const routeModule = { exports: {} as Record<string, never> };
    new Function("require", "module", "exports", compiled)((specifier: string) => {
      if (specifier === "@/lib/clerk-auth") {
        return { getCurrentUser: async () => (actorId ? prisma.user.findUnique({ where: { id: actorId } }) : null) };
      }
      const found = specifier.startsWith("@/") ? fromSrc(specifier.slice(2)) : realRequire(specifier);
      return stubs[specifier] ? { ...found as Json, ...stubs[specifier]() } : found;
    }, routeModule, routeModule.exports);
    return routeModule.exports;
  }
  const projectRoute = loadRoute("src/app/api/editor-projects/[id]/route.ts");
  const saveRoute = loadRoute("src/app/api/editor-projects/[id]/subtitle-draft/route.ts");
  const pendingRoute = loadRoute("src/app/api/editor-projects/[id]/pending-edit/route.ts");
  async function call(handler: Handler, method: string, projectId: string, body?: unknown, raw?: string) {
    const response = await handler(new Request(`https://example.test/api/editor-projects/${projectId}`, {
      method,
      ...(body === undefined && raw === undefined ? {} : {
        headers: { "Content-Type": "application/json" }, body: raw ?? JSON.stringify(body),
      }),
    }), { params: Promise.resolve({ id: projectId }) });
    return { status: response.status, body: await response.json() as Json };
  }
  const refused = (reply: { status: number; body: Json }, status: number, error: string) =>
    reply.status === status && same(reply.body, { error });

  // ── fixtures ──
  // "rival": as long as "owner", so a file name cannot be told apart by its length.
  for (const id of ["owner", "stranger", "rival"]) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@example.test`, plan: "PRO", minutesLimit: 80 } });
  }
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: "owner" } });
  type Clip = { id: string; root: { id: string; inputJson: string; projectId: string | null } };
  let clips = 0;
  async function clip(options: { held?: boolean; draft?: Json; config?: Json; preview?: Json } = {}): Promise<Clip> {
    clips += 1;
    const created = await prisma.editorProject.create({
      data: { userId: "owner", draftJson: options.draft ? JSON.stringify(options.draft) : null },
    });
    const videoUrl = `/api/renders/base-${clips}.mp4`;
    const root = await prisma.videoJob.create({
      data: {
        userId: "owner", projectId: created.id, type: "create", status: "done",
        inputJson: JSON.stringify({ previewMode: true, script: WORDS.join(" "), ...(options.held === false ? {} : { mcpHold: true }) }),
        outputJson: previewOutput(videoUrl, options.config, options.preview),
      },
    });
    // The one paid render of the clip: without it no later file may be handed over.
    await prisma.renderJob.create({
      data: {
        id: `paid-${clips}`, userId: "owner", parentJobId: root.id, type: "RENDER", status: "DONE", payload: "{}",
        videoUrl, reservedQuota: true, reservedMinutes: 1,
      },
    });
    await recordChargedClip("owner", videoUrl, 1);
    await prisma.editorProject.update({ where: { id: created.id }, data: { activeJobId: root.id } });
    return { id: created.id, root };
  }
  const row = (projectId: string) => prisma.editorProject.findUniqueOrThrow({ where: { id: projectId } });
  const stored = async (projectId: string) => JSON.parse((await row(projectId)).pendingEditJson ?? "null") as (Json & { windowEdits: Json[] }) | null;
  /** What another browser gets when it opens the project: the answer itself, and what the page's reader keeps of it. */
  async function open(projectId: string) {
    const reply = await call(projectRoute.GET, "GET", projectId);
    const raw = (reply.body.project as { pendingEdit?: { revision: number; draft: Json & { windowEdits: Json[]; windowMedia: Json[] } } | null }).pendingEdit ?? null;
    return { raw, page: normalizeWebPendingEdit(raw) };
  }
  /** Saves at the revision that is there now, over the picture that is there now. */
  async function save(projectId: string, body: Json = {}) {
    const project = await row(projectId);
    return call(saveRoute.PUT, "PUT", projectId, {
      baseJobId: project.activeJobId, expectedRevision: project.pendingEditRevision, ...subtitles(), ...body,
    });
  }
  const windowsOf = (config: unknown) => (config as { bgVideos: Json[] }).bgVideos;
  async function presentWindows(projectId: string) {
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: (await row(projectId)).activeJobId! } });
    return windowsOf(parseVideoJobOutput(job.outputJson)!.preview!.config);
  }
  let imports = 0;
  async function mediaImport(options: { userId?: string; image?: boolean; status?: string; source?: string } = {}) {
    imports += 1;
    const ready = (options.status ?? "ready") === "ready";
    return prisma.mediaImport.create({
      data: {
        userId: options.userId ?? "owner", purpose: options.image ? "broll_image" : "broll_video",
        source: options.source ?? "upload", status: options.status ?? "ready",
        resultSrc: ready ? `/api/stocks/broll-upload-${imports}.mp4` : null,
        durationMs: ready ? 4_500 : null, deadlineAt: new Date(Date.now() + 600_000),
      },
    });
  }
  const finishImport = (id: string) => prisma.mediaImport.update({
    where: { id }, data: { status: "ready", resultSrc: `/api/stocks/broll-import-${id}.mp4`, durationMs: 4_500 },
  });
  let pictures = 0;
  async function aiPicture(sourceVideoJobId: string, sceneIndex: number, options: { userId?: string; status?: string; chargeState?: string } = {}) {
    pictures += 1;
    const userId = options.userId ?? "owner";
    const job = await prisma.aiGenerationJob.create({
      data: {
        userId, kind: "image", provider: "runpod", model: "z-image", productSurface: "scene_reroll",
        status: options.status ?? "completed", chargeState: options.chargeState ?? "settled",
        inputJson: JSON.stringify({ videoJobId: sourceVideoJobId, sceneIndex }), outputUrl: `/api/renders/ai-${pictures}.png`,
      },
    });
    const src = `/api/stocks/broll-ai-window-${pictures}.mp4`;
    await prisma.sceneRerollDerivative.create({ data: { userId, imageJobId: job.id, sourceVideoJobId, sceneIndex, src } });
    return { src, imageJobId: job.id };
  }

  const usedBy = (src: string) => prisma.sceneRerollDerivative.findUniqueOrThrow({ where: { src }, select: { status: true, appliedVideoJobId: true } });

  // ── a stub pipeline: every render finishes at once; the requests are kept ──
  let renders = 0;
  let lastBurn: Json = {};
  const caller = {
    async post(path: string, body: unknown) {
      if (path === "/api/videos") return { id: `gallery-${renders}` };
      if (path !== "/api/videos/render") throw new Error(`unexpected POST ${path}`);
      renders += 1;
      const request = body as { subtitleOverlayConfig?: Json; parentJobId?: string };
      if (request.subtitleOverlayConfig) lastBurn = structuredClone(request.subtitleOverlayConfig);
      const videoUrl = `/api/renders/out-${renders}.mp4`;
      await prisma.renderJob.create({
        data: {
          id: `render-${renders}`, userId: "owner", parentJobId: request.parentJobId ?? null,
          type: request.subtitleOverlayConfig ? "BURN" : "RENDER", status: "DONE", payload: "{}", videoUrl,
        },
      });
      if (!request.subtitleOverlayConfig) await recordChargedClip("owner", videoUrl, 0);
      return { jobId: `render-${renders}` };
    },
    async patch() { return {}; },
    async get(path: string) {
      if (path.startsWith("/api/videos/render-progress")) {
        const id = decodeURIComponent(/jobId=([^&]+)/.exec(path)?.[1] ?? "");
        const render = await prisma.renderJob.findUnique({ where: { id } });
        return { progress: 100, videoUrl: render?.videoUrl ?? null, error: null, stage: "done" };
      }
      if (path === "/api/music") return { tracks: [], userTracks: [] };
      throw new Error(`unexpected GET ${path}`);
    },
  };
  async function run(jobId: string) {
    await prisma.videoJob.update({ where: { id: jobId }, data: { status: "processing", startedAt: new Date() } });
    await runOrchestrator(jobId, "owner", { caller: caller as never, sleep: async () => {}, refundOneClip: async () => {} } as never);
    const done = await prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
    if (done.status !== "done") throw new Error(`fixture: job ended ${done.status}: ${done.errorMessage}`);
    return done;
  }
  let keys = 0;
  /** What the page does with loaded pictures: apply them for free, at the revision it knows. */
  async function startWebApply(projectId: string, edits?: unknown) {
    const { page } = await open(projectId);
    const project = await row(projectId);
    keys += 1;
    const job = await enqueueBrollRerender({
      user: owner, sourceJobId: project.activeJobId!, windowEdits: edits ?? page?.draft.windowEdits,
      idempotencyKey: `apply-${keys}`, expectedPendingRevision: project.pendingEditRevision,
    });
    if (!job.ok) throw new Error(`fixture: apply refused: ${JSON.stringify(job)}`);
    return job.job.id;
  }
  async function webExport(projectId: string) {
    const project = await row(projectId);
    const { page } = await open(projectId);
    const draft = page?.draft;
    keys += 1;
    const fields = subtitles();
    const job = await enqueueEditorExport({
      user: owner, brandVisualAccess: { canUse: false }, sourceJobId: project.activeJobId!,
      subtitleOverlayConfig: { videoUrl: "/api/renders/base.mp4", durationInFrames: 240, voiceFile: "/api/renders/voice.wav" },
      editorSnapshot: {
        version: 1, originalCaptions: CAPTIONS, captions: draft?.captions ?? fields.captions,
        captionOverrides: draft?.captionOverrides ?? {}, subtitleConfig: draft?.subtitleConfig ?? STYLE,
        cardLen: draft?.cardLen ?? "4", tailHoldMs: draft?.tailHoldMs ?? 0,
      },
      idempotencyKey: `export-${keys}`, expectedPendingRevision: project.pendingEditRevision,
    });
    if (!job.ok) throw new Error(`fixture: export refused: ${JSON.stringify(job)}`);
    return run(job.job.id);
  }
  /** An agent's export_video: with picture changes it renders first, then the file. */
  async function agentExport(target: Clip) {
    const reply = await tools.exportVideoTool(owner, target.root.id) as Json;
    let exportId = reply.exportJobId as string | undefined;
    if (reply.status === "rerendering") {
      const rerenderId = String(reply.rerenderJobId);
      await run(rerenderId);
      const next = await prisma.videoJob.findFirst({
        where: { type: "export", projectId: target.id, inputJson: { contains: `"sourceJobId":"${rerenderId}"` } },
      });
      if (next?.status === "failed") throw new Error(`fixture: chained export refused: ${next.errorCode}`);
      exportId = next?.id;
    }
    if (!exportId) return { reply, burn: null };
    const job = await run(exportId);
    return { reply, burn: lastBurn, input: JSON.parse(job.inputJson) as Json };
  }
  const agent = (target: Clip, edit: (draft: PendingEditDraft) => void) =>
    draftLib.updatePendingEditDraft("owner", target.root, (draft) => { edit(draft); return { ok: true, draft }; });

  const MOTION = normalizeMotionTemplateConfig({ templateId: "doodle-stat-pop", title: "ยอดขาย" })
    ?? normalizeMotionTemplateConfig({ templateId: ((fromSrc("lib/motion-broll-catalog") as { MOTION_TEMPLATE_IDS: string[] }).MOTION_TEMPLATE_IDS)[0], title: "ยอดขาย" })!;
  const MOTION_SRC = `motion://${MOTION.templateId}`;

  // Each kind: what the page sends for window 1, what it gets back, what the window must become.
  type Kind = { name: string; edit: (target: Clip) => Promise<Json>; back?: Json; window: (edit: Json) => Json };
  const KINDS: Kind[] = [
    {
      name: "stock",
      edit: async () => ({ src: stockSrc("owner", 1), keyword: "กาแฟ", clipDuration: 6.5, replacementKind: "stock", enabled: true }),
      window: (edit) => ({ src: edit.src, keyword: "กาแฟ", clipDuration: 6.5, brollEnabled: true }),
    },
    {
      name: "own video",
      edit: async () => ({ src: (await mediaImport()).resultSrc, clipDuration: 4.5, stillImage: false, replacementKind: "upload", enabled: true }),
      back: { stillImage: undefined },
      window: (edit) => ({ src: edit.src, clipDuration: 4.5, stillImage: undefined, brollEnabled: true }),
    },
    {
      name: "own picture",
      edit: async () => ({ src: (await mediaImport({ image: true })).resultSrc, clipDuration: 4.5, stillImage: true, replacementKind: "upload", enabled: true }),
      window: (edit) => ({ src: edit.src, clipDuration: 4.5, stillImage: true, brollEnabled: true }),
    },
    {
      name: "AI picture",
      edit: async (target) => ({ ...await aiPicture((await row(target.id)).activeJobId!, 1), clipDuration: 5, replacementKind: "ai", enabled: true }),
      back: { stillImage: true },
      window: (edit) => ({ src: edit.src, clipDuration: 5, stillImage: true, brollEnabled: true }),
    },
    {
      name: "motion scene",
      edit: async () => ({ src: MOTION_SRC, motionTemplate: MOTION, replacementKind: "motion", enabled: true }),
      window: () => ({ src: MOTION_SRC, motionTemplate: MOTION, brollEnabled: true }),
    },
    {
      name: "no new picture: switched off",
      edit: async () => ({ enabled: false }),
      window: () => ({ src: FIRST_SRC[1], brollEnabled: false }),
    },
    {
      name: "no new picture: transition and fit",
      edit: async () => ({ transition: "cut", fit: "contain" }),
      window: () => ({ src: FIRST_SRC[1], transition: "cut", fit: "contain", brollEnabled: undefined }),
    },
  ];
  const holds = (window: Json, expected: Json) => Object.entries(expected).every(([key, value]) => same(window[key], value));

  await section("A) every kind comes back whole and lands in the clip, by the web and by an agent's export", async () => {
    for (const kind of KINDS) {
      for (const way of ["web", "agent"] as const) {
        const target = await clip();
        const edit = await kind.edit(target);
        // Time, transition and fit stand beside every kind: the joint to window 2 moves half a second.
        const beside = { start: 2, end: 4.5, transition: "cut", fit: "contain" };
        const windows = [{ index: 1, edit: { ...edit, ...beside } }, { index: 2, edit: { start: 4.5, end: 6 } }];
        const saved = await save(target.id, { windows });
        const name = `${kind.name}, ${way}`;
        check(`${name}: saved`, saved.status === 200 && same(saved.body, { ok: true, revision: 1, webOnly: true }), saved);
        const { raw, page } = await open(target.id);
        const expected = [
          { index: 1, ...edit, ...kind.back, ...beside },
          { index: 2, start: 4.5, end: 6 },
        ];
        check(`${name}: comes back whole when the clip is opened again`,
          same(page?.draft.windowEdits, expected) && same(raw?.draft.windowEdits, expected) && page?.draft.webOnly === true,
          { got: raw?.draft, expected });
        const window = { ...kind.window(edit), start: 2, end: 4.5, transition: "cut", fit: "contain" };
        if (way === "web") {
          await run(await startWebApply(target.id));
          const after = await open(target.id);
          check(`${name}: nothing is left to apply, the subtitles are kept`,
            same(after.page?.draft.windowEdits, []) && after.page?.draft.captions[0]?.text === "แก้แล้ว" && after.page.draft.webOnly === true, after.raw);
        } else {
          const exported = await agentExport(target);
          check(`${name}: the export renders the pictures first, then the file with the creator's subtitles`,
            exported.reply.status === "rerendering" && JSON.stringify(exported.burn ?? {}).includes("แก้แล้ว"), exported.reply);
          check(`${name}: the draft is used up`, (await row(target.id)).pendingEditJson === null);
        }
        const now = await presentWindows(target.id);
        check(`${name}: the window has it`, holds(now[1]!, window) && now[2]!.start === 4.5 && now[2]!.src === FIRST_SRC[2], { got: now[1], window });
      }
    }
  });

  await section("B) what is refused, always whole", async () => {
    const target = await clip();
    const base = target.root.id;
    const good = { index: 3, edit: { src: stockSrc("owner", 2), replacementKind: "stock", enabled: true } };
    const foreign = await mediaImport({ userId: "stranger" });
    const waiting = await mediaImport({ status: "processing" });
    const otherWindow = await aiPicture(base, 2);
    const foreignAi = await aiPicture(base, 1, { userId: "stranger" });
    const unpaid = await aiPicture(base, 1, { chargeState: "reserved" });
    const unfinished = await aiPicture(base, 1, { status: "in_progress" });
    const own = await aiPicture(base, 1);
    const media: Array<[string, Json]> = [
      ["stock another person selected", { src: stockSrc("stranger", 1), replacementKind: "stock" }],
      ["stock without a kind that another person selected", { src: stockSrc("stranger", 1) }],
      ["stock of a person whose id is as long", { src: stockSrc("rival", 1), replacementKind: "stock" }],
      ["the same without a kind", { src: stockSrc("rival", 1) }],
      ["a stock name nobody's select makes", { src: "/api/stocks/stock-owner-window-other-1.mp4", replacementKind: "stock" }],
      ["any other file of the site", { src: "/api/renders/base-999.mp4" }],
      ["another person's upload", { src: foreign.resultSrc, replacementKind: "upload" }],
      ["an upload called stock", { src: (await mediaImport()).resultSrc, replacementKind: "stock" }],
      ["an upload that is not there yet", { src: `/api/stocks/broll-import-${waiting.id}.mp4`, replacementKind: "upload" }],
      ["another person's AI picture", { ...foreignAi, replacementKind: "ai" }],
      ["an AI picture of another window", { ...otherWindow, replacementKind: "ai" }],
      ["an AI picture that is not paid", { ...unpaid, replacementKind: "ai" }],
      ["an AI picture that is not done", { ...unfinished, replacementKind: "ai" }],
      ["an AI picture under another job", { src: own.src, imageJobId: unpaid.imageJobId, replacementKind: "ai" }],
      ["an AI picture without its job", { src: own.src, replacementKind: "ai" }],
    ];
    for (const [name, edit] of media) {
      const reply = await save(target.id, { windows: [good, { index: 1, edit: { enabled: true, ...edit } }] });
      check(`${name}: 400 invalid_window_media`, refused(reply, 400, "invalid_window_media"), reply);
    }
    const shapes: Array<[string, unknown]> = [
      ["not a list", { index: 1 }],
      ["no window number", [{ edit: { enabled: false } }]],
      ["a window number below zero", [{ index: -1, edit: { enabled: false } }]],
      ["a window the clip does not have", [{ index: 4, edit: { enabled: false } }]],
      ["no edit", [{ index: 1 }]],
      ["an edit without a change", [{ index: 1, edit: {} }]],
      ["two different window numbers", [{ index: 1, edit: { index: 2, enabled: false } }]],
      ["an unknown kind", [{ index: 1, edit: { src: stockSrc("owner", 2), replacementKind: "clip" } }]],
      ["a file outside the site", [{ index: 1, edit: { src: "https://example.test/a.mp4", replacementKind: "stock" } }]],
      ["a joint only one neighbour knows", [{ index: 1, edit: { end: 4.5 } }]],
      ["a joint that leaves less than a second", [{ index: 1, edit: { end: 5.5 } }, { index: 2, edit: { start: 5.5 } }]],
      ["the end of the clip moved", [{ index: 3, edit: { end: 9 } }]],
      ["a joint that does not fit, beside the first picture", [{ index: 1, edit: { replacementKind: "original", end: 4.5 } }]],
      ["a time that is no number beside the first picture", [{ index: 1, edit: { replacementKind: "original", end: "4" } }]],
    ];
    for (const [name, windows] of shapes) {
      const reply = await save(target.id, { windows: Array.isArray(windows) ? [good, ...windows] : windows });
      check(`${name}: 400 invalid_windows`, refused(reply, 400, "invalid_windows"), reply);
    }
    const project = await row(target.id);
    check("nothing of any of them was written", project.pendingEditJson === null && project.pendingEditRevision === 0);
    check("the same words without the pictures are saved", (await save(target.id)).status === 200);

    // Joints are checked over the merged list: the second half of a move may come later only with its neighbour.
    check("a joint is saved", (await save(target.id, { windows: [{ index: 1, edit: { end: 4.5 } }, { index: 2, edit: { start: 4.5 } }] })).status === 200);
    const before = await stored(target.id);
    check("taking back one side of it: 400 invalid_windows",
      refused(await save(target.id, { windows: [{ index: 2, edit: null }] }), 400, "invalid_windows"));
    check("nothing changed", same(await stored(target.id), before));
    check("taking back both sides", (await save(target.id, { windows: [{ index: 1, edit: null }, { index: 2, edit: null }] })).status === 200
      && same((await stored(target.id))?.windowEdits, []));
    actorId = "stranger";
    check("another person's clip: 404", refused(await save(target.id, { windows: [good] }), 404, "not_found"));
    actorId = null;
    check("not signed in: 401", (await save(target.id, { windows: [good] })).status === 401);
    actorId = "owner";
  });

  await section("C) the first picture is the one of the clip's first render", async () => {
    for (const held of [true, false]) {
      const name = held ? "a clip of an agent" : "a clip of the web";
      const target = await clip({ held });
      const swapped = stockSrc("owner", 30);
      await save(target.id, { windows: [{ index: 1, edit: { src: swapped, replacementKind: "stock", enabled: true } }] });
      await run(await startWebApply(target.id));
      await webExport(target.id);
      // A second swap over it, so the picture before is not the first one either.
      await save(target.id, { windows: [{ index: 1, edit: { src: stockSrc("owner", 31), replacementKind: "stock", enabled: true } }] });
      await run(await startWebApply(target.id));
      await webExport(target.id);
      check(`${name}: fixture: two swaps were downloaded`,
        (await presentWindows(target.id))[1]?.src === stockSrc("owner", 31) && (await row(target.id)).activeJobId !== target.root.id);
      const saved = await save(target.id, { windows: [
        // The file of the request is not believed.
        { index: 1, edit: { replacementKind: "original", src: swapped, clipDuration: 99, enabled: true, end: 4.5 } },
        { index: 2, edit: { start: 4.5 } },
      ] });
      check(`${name}: "ภาพเดิม" is saved`, saved.status === 200, saved);
      const { raw, page } = await open(target.id);
      check(`${name}: opened again it is the first picture, with the joint`,
        same(page?.draft.windowEdits, [
          { index: 1, src: FIRST_SRC[1], enabled: true, clipDuration: 5, end: 4.5 }, { index: 2, start: 4.5 },
        ]), raw?.draft.windowEdits);
      check(`${name}: the page can tell that it is the first picture`,
        same(raw?.draft.windowMedia.map((media) => media.original ?? false), [true, false]), raw?.draft.windowMedia);
      // The page sends back what it was given: nothing changes, nothing is refused.
      const echoed = await save(target.id, { windows: page!.draft.windowEdits!.map(({ index, ...edit }) => ({ index, edit })) });
      check(`${name}: sent back as it was loaded, nothing is written`, same(echoed.body, { ok: true, revision: saved.body.revision, webOnly: true }), echoed);
      if (held) await agentExport(target);
      else await run(await startWebApply(target.id));
      const now = (await presentWindows(target.id))[1]!;
      check(`${name}: the clip has the first picture again`, now.src === FIRST_SRC[1] && now.clipDuration === 5 && now.end === 4.5, now);
      const again = await save(target.id, { windows: [{ index: 1, edit: { replacementKind: "original" } }] });
      check(`${name}: "ภาพเดิม" where it already is changes no picture`,
        again.status === 200 && same((await open(target.id)).page?.draft.windowEdits ?? [], []), again);
    }
    const target = await clip({ held: false });
    await save(target.id, { windows: [{ index: 0, edit: { src: stockSrc("owner", 32), replacementKind: "stock", enabled: true } }] });
    await run(await startWebApply(target.id));
    await prisma.videoJob.update({ where: { id: target.root.id }, data: { projectId: null } });
    check("the first render is not on record: 400, never another picture",
      refused(await save(target.id, { windows: [{ index: 0, edit: { replacementKind: "original" } }] }), 400, "invalid_window_media"));

    // The reader itself, for windows without a picture of their own.
    const preview = (config: Json, extra: Json = {}) => parseVideoJobOutput(previewOutput("/api/renders/x.mp4", config, extra))!.preview as VideoJobPreviewData;
    const original = (extra: Partial<PendingEditWindowEdit> = {}) => [{ index: 0, src: null, replacementKind: "original", ...extra }];
    const presenter = preview({ bgVideos: [{ src: "/api/stocks/under.mp4", start: 0, end: 8, brollEnabled: false }] }, { avatarModel: "upload-cutaway" });
    check("a window of the presenter: the picture goes away",
      same(resolvePendingWindowMedia(presenter, original(), new Map())[0]?.edit, { index: 0, enabled: false }));
    check("unless the person switched the picture on",
      same(resolvePendingWindowMedia(presenter, original({ enabled: true }), new Map())[0]?.edit, { index: 0, src: "/api/stocks/under.mp4", enabled: true }));
    const scene = preview({ bgVideos: [{ src: MOTION_SRC, start: 0, end: 8, motionTemplate: MOTION }] });
    check("a motion scene comes back with its words",
      same(resolvePendingWindowMedia(scene, original(), new Map())[0]?.edit, { index: 0, src: MOTION_SRC, enabled: true, motionTemplate: MOTION }));
  });

  await section("D) a creator's draft with pictures stays the creator's", async () => {
    const target = await clip({ draft: { headlineHook: HEADLINE("ของโปรเจกต์") } });
    const pictures = [
      { index: 1, edit: { src: stockSrc("owner", 40), keyword: "ทะเล", clipDuration: 7, replacementKind: "stock", enabled: true } },
      { index: 2, edit: { enabled: false } },
    ];
    await save(target.id, { windows: pictures, overlays: { headlineHook: HEADLINE("ไม่เกี่ยว") } });
    const json = await stored(target.id);
    check("it is marked as the creator's and holds no headline, logo or music of its own",
      json?.webOnly === true && !["headlineHook", "logoOverlay", "backgroundMusic", "agentChanges"].some((key) => key in json), json);
    const { raw } = await open(target.id);
    check("the page sees no agent in it", raw?.draft.webOnly === true && raw.draft.headlineHook === undefined && raw.draft.agentChanges === undefined);
    // A stored draft with pictures and only the old mark is an agent's (older releases never wrote one).
    const { webPictures: _mark, ...old } = json!;
    check("the old mark alone is not believed beside pictures", draftLib.parsePendingEditDraft(JSON.stringify(old))?.webOnly === undefined);

    const state = await tools.getEditStateTool("owner", target.root.id) as Json & { windows: Json[] };
    check("an agent that opens it sees the changed windows, the creator's words and the project's headline",
      state.windows[1]?.pending === true && state.windows[2]?.pending === true
        && (state.captions as Json[])[0]?.text === "แก้แล้ว" && (state.headlineHook as Json)?.headline === "ของโปรเจกต์", state);
    check("opening writes nothing", same(await stored(target.id), json));
    check("no answer names the new fields", !/agentChanges|webPictures/.test(JSON.stringify(state)));

    const edited = await tools.setCaptionTextTool("owner", { jobId: target.root.id, index: 4, text: "จาก agent" }) as Json;
    check("an agent's edit keeps the pictures", edited.ok === true && same((await open(target.id)).page?.draft.windowEdits, [
      { index: 1, ...pictures[0]!.edit }, { index: 2, enabled: false },
    ]), (await open(target.id)).raw?.draft.windowEdits);
    check("it is an agent's draft now, without the mark", !/webOnly|webPictures/.test((await row(target.id)).pendingEditJson ?? ""));
    const exported = await agentExport(target);
    const burn = JSON.stringify(exported.burn);
    check("its export has the words of both and the project's headline",
      burn.includes("แก้แล้ว") && burn.includes("จาก agent") && burn.includes("ของโปรเจกต์"), burn);
    const windows = await presentWindows(target.id);
    check("and the pictures", windows[1]?.src === stockSrc("owner", 40) && windows[2]?.brollEnabled === false, windows);

    // Straight from the creator's draft to an agent's export, with nothing edited by the agent.
    const direct = await clip({ draft: { headlineHook: HEADLINE("ของโปรเจกต์"), backgroundMusic: undefined } });
    await save(direct.id, { ...subtitles("คำของเจ้าของ"), windows: pictures });
    const reply = await tools.exportVideoTool(owner, direct.root.id) as Json;
    await prisma.videoJob.update({ where: { id: String(reply.rerenderJobId) }, data: { status: "processing" } });
    check("while it renders the creator's draft is still there", (await stored(direct.id))?.webOnly === true);
    await prisma.videoJob.update({ where: { id: String(reply.rerenderJobId) }, data: { status: "queued" } });
    const straight = await agentExport(direct);
    check("the file has the creator's words and the project's headline",
      JSON.stringify(straight.burn).includes("คำของเจ้าของ") && JSON.stringify(straight.burn).includes("ของโปรเจกต์"), straight.burn);

    // The pictures stay when the words alone were exported (a page that never loaded them).
    const words = await clip();
    await save(words.id, { windows: pictures });
    await webExport(words.id);
    const left = await stored(words.id);
    check("an export of the words alone keeps the pictures, still as the creator's",
      left?.webOnly === true && left.windowEdits.length === 2 && (left.captions as Json[])[0]?.text === "แก้แล้ว"
        && (await open(words.id)).page?.draft.windowEdits?.length === 2, left);
    const reset = await tools.discardEditsTool("owner", words.root.id) as Json;
    check("discard_edits answers and stores as today: a fresh draft without pictures",
      reset.ok === true && same((await stored(words.id))?.windowEdits, []) && !("agentChanges" in (await stored(words.id))!), reset);
  });

  await section("E) over an agent's draft", async () => {
    const target = await clip();
    const file = await mediaImport({ status: "processing", source: "url" });
    await tools.replaceBrollWindowTool(owner, { jobId: target.root.id, windowIndex: 1, uploadId: file.id });
    await tools.setHeadlineHookTool("owner", { jobId: target.root.id, enabled: true, headline: "ของ agent" } as never);
    const before = (await stored(target.id))!.windowEdits;
    check("fixture: an import is running", before[0]?.importId === file.id);
    const own = { src: stockSrc("owner", 50), clipDuration: 6, replacementKind: "stock", enabled: true };
    const first = await save(target.id, { windows: [{ index: 3, edit: own }] });
    check("a picture beside it is saved, the import stays", first.status === 200 && first.body.webOnly === false
      && same((await stored(target.id))!.windowEdits[0], before[0]), first);
    const joint = await save(target.id, { windows: [{ index: 1, edit: { end: 4.5 } }, { index: 2, edit: { start: 4.5 } }] });
    check("moving a joint of the waiting window keeps the import", joint.status === 200
      && same((await stored(target.id))!.windowEdits.find((edit) => edit.index === 1), { ...before[0], end: 4.5 }), await stored(target.id));
    const waiting = (await open(target.id)).raw!;
    check("the page gets the joint and that the file is on its way",
      same(waiting.draft.windowEdits.find((edit) => edit.index === 1), { index: 1, end: 4.5 })
        && waiting.draft.windowMedia.find((media) => media.index === 1)?.status === "pending", waiting.draft);
    const early = await agentExport(target);
    check("the agent's export still waits for the file", early.reply.code === "imports_pending", early.reply);

    // Applied by the web before the file is there: the joint is in the clip, the import still waits.
    await run(await startWebApply(target.id));
    const rest = (await stored(target.id))!;
    check("the waiting picture outlives an apply of its joint", same(rest.windowEdits, [{ ...before[0] }]), rest.windowEdits);
    check("the joint is in the clip", (await presentWindows(target.id))[1]?.end === 4.5);
    await finishImport(file.id);
    const done = (await open(target.id)).page!.draft.windowEdits!;
    check("when the file is there the page has it", same(done, [{
      index: 1, src: `/api/stocks/broll-import-${file.id}.mp4`, enabled: true, replacementKind: "upload", clipDuration: 4.5,
    }]), done);
    const { index: _index, ...loaded } = done[0]!;
    await save(target.id, { windows: [{ index: 1, edit: { ...loaded, transition: "cut" } }] });
    check("a change beside it keeps it the agent's import", same((await stored(target.id))!.windowEdits, [{ ...before[0], transition: "cut" }]));
    await save(target.id, { windows: [{ index: 1, edit: { transition: "cut" } }] });
    check("an edit without a file never takes an import away", (await stored(target.id))!.windowEdits[0]?.importId === file.id);
    await save(target.id, { windows: [{ index: 1, edit: { ...own, src: stockSrc("owner", 51) } }] });
    check("another picture takes its place", same((await open(target.id)).page!.draft.windowEdits, [{ index: 1, ...own, src: stockSrc("owner", 51) }]));

    // What the agent set beside a file that is not there yet: the page is told, and nothing takes it away unasked.
    const dressed = await clip();
    const slow = await mediaImport({ status: "processing", source: "url" });
    await tools.replaceBrollWindowTool(owner, { jobId: dressed.root.id, windowIndex: 1, uploadId: slow.id });
    await tools.setBrollStyleTool(owner, { jobId: dressed.root.id, windowIndex: 1, transition: "cut", fit: "contain" } as never);
    const set = (await stored(dressed.id))!.windowEdits[0]!;
    const told = async () => (await open(dressed.id)).raw!.draft;
    let view = await told();
    check("the page is told the transition and fit beside a file that is on its way", same(view.windowEdits, [])
      && same(view.windowMedia, [{ index: 1, status: "pending", beside: { transition: "cut", fit: "contain" } }]), view.windowMedia);
    check("no answer to an agent changes by it", !JSON.stringify(await tools.getEditStateTool("owner", dressed.root.id)).includes("beside"));
    const quiet = await save(dressed.id, { windows: [] });
    const echoed = await save(dressed.id, { windows: [{ index: 1, edit: { transition: "cut", fit: "contain" } }] });
    check("sent back as it was told: nothing to write", echoed.status === 200 && echoed.body.revision === quiet.body.revision, echoed);
    const moved = [{ index: 1, edit: { end: 4.5 } }, { index: 2, edit: { start: 4.5 } }];
    await save(dressed.id, { windows: moved });
    check("a joint moved meanwhile keeps the transition and fit", same((await stored(dressed.id))!.windowEdits[0], { ...set, end: 4.5 }), (await stored(dressed.id))!.windowEdits);
    await prisma.mediaImport.update({ where: { id: slow.id }, data: { status: "failed", errorCode: "fetch_failed" } });
    view = await told();
    check("a file that failed is told the same way", same(view.windowMedia.find((media) => media.index === 1), {
      index: 1, status: "failed", error: "fetch_failed", beside: { transition: "cut", fit: "contain" }, edit: { index: 1, end: 4.5, transition: "cut", fit: "contain" },
    }), view.windowMedia);
    await save(dressed.id, { windows: [{ index: 1, edit: { end: 4.5, transition: "default" } }] });
    check("one that is named is changed, the other stays", same((await stored(dressed.id))!.windowEdits.find((edit) => edit.index === 1), { ...set, end: 4.5, transition: "default" }), (await stored(dressed.id))!.windowEdits);
    await finishImport(slow.id);
    const there = (await open(dressed.id)).page!.draft.windowEdits!.find((edit) => edit.index === 1)!;
    const { index: _at, transition: _transition, fit: _fit, ...bareEdit } = there;
    await save(dressed.id, { windows: [{ index: 1, edit: bareEdit }] });
    check("once the file is there, leaving them out takes them away", there.fit === "contain"
      && same((await stored(dressed.id))!.windowEdits.find((edit) => edit.index === 1), { index: 1, src: null, importId: slow.id, replacementKind: "upload", end: 4.5 }), (await stored(dressed.id))!.windowEdits);

    // An apply without the file never uses the file up, whatever stood beside it.
    const unnamed = await clip();
    const later = await mediaImport({ status: "processing", source: "url" });
    await tools.replaceBrollWindowTool(owner, { jobId: unnamed.root.id, windowIndex: 1, uploadId: later.id });
    await run(await startWebApply(unnamed.id, [{ index: 1, transition: "cut", enabled: false }]));
    check("a style and a switch applied beside a waiting file: it still waits, and stays switched off", same((await stored(unnamed.id))!.windowEdits,
      [{ index: 1, src: null, importId: later.id, replacementKind: "upload", enabled: false }]), (await stored(unnamed.id))!.windowEdits);
    await finishImport(later.id);
    await run(await startWebApply(unnamed.id));
    check("then the file is put in, switched off as the person left it", (await presentWindows(unnamed.id))[1]?.src === `/api/stocks/broll-import-${later.id}.mp4`
      && (await presentWindows(unnamed.id))[1]?.brollEnabled === false && same((await stored(unnamed.id))!.windowEdits, []), await presentWindows(unnamed.id));

    // An agent's tools do not know time and visibility: they must not lose them.
    const kept = await clip();
    await save(kept.id, { windows: [{ index: 1, edit: { ...own, end: 4.5 } }, { index: 2, edit: { start: 4.5, enabled: false } }] });
    await tools.replaceBrollWindowTool(owner, { jobId: kept.root.id, windowIndex: 1, uploadId: (await mediaImport()).id });
    await tools.setBrollStyleTool(owner, { jobId: kept.root.id, windowIndex: 2, transition: "cut" } as never);
    let edits = (await open(kept.id)).page!.draft.windowEdits!;
    check("an agent's new picture keeps the joint, its transition keeps the window off",
      edits.find((edit) => edit.index === 1)?.end === 4.5 && edits.find((edit) => edit.index === 1)?.replacementKind === "upload"
        && same(edits.find((edit) => edit.index === 2), { index: 2, start: 4.5, enabled: false, transition: "cut" }), edits);
    await tools.replaceBrollWindowTool(owner, { jobId: kept.root.id, windowIndex: 1, source: "original" });
    await tools.replaceBrollWindowTool(owner, { jobId: kept.root.id, windowIndex: 2, source: "original" });
    edits = (await open(kept.id)).page!.draft.windowEdits!;
    check("an agent's \"original\" takes picture and switch back, not the joint",
      same([...edits].sort((left, right) => left.index - right.index), [{ index: 1, end: 4.5 }, { index: 2, start: 4.5, transition: "cut" }]), edits);

    // "Make all pictures fill the frame" where they do already: a window the person switched off stays off.
    const calls: Array<[string, (jobId: string) => Promise<unknown>]> = [
      ["fit", (jobId) => tools.setBrollStyleTool(owner, { jobId, windowIndex: 2, fit: "cover" } as never)],
      ["transition", (jobId) => tools.setBrollStyleTool(owner, { jobId, windowIndex: 2, transition: "default" } as never)],
      ["fit, by the tool for many changes", (jobId) => tools.batchEditVideoTool(owner, { jobId, brollWindowIndex: 2, brollFit: "cover" } as never)],
    ];
    for (const [name, style] of calls) {
      const off = await clip();
      await save(off.id, { windows: [{ index: 2, edit: { enabled: false } }] });
      const answer = await style(off.root.id) as Json;
      const now = (await open(off.id)).raw!.draft;
      check(`an agent's ${name} that was so already leaves the window switched off, and is no change`, answer.ok === true
        && same(now.windowEdits, [{ index: 2, enabled: false }]) && same((now.agentChanges as Json).windows, []), { answer, now: now.windowEdits });
      await tools.replaceBrollWindowTool(owner, { jobId: off.root.id, windowIndex: 2, source: "original" });
      check("only \"original\" takes the switch back", same((await stored(off.id))!.windowEdits, []), (await stored(off.id))!.windowEdits);
    }

    // Headline, music and logo: the person's word is the last one, in the draft, the project and the file.
    await prisma.music.create({ data: { title: "A", filename: "sys-a.mp3", mood: "chill" } });
    await prisma.music.create({ data: { title: "B", filename: "sys-b.mp3", mood: "chill" } });
    const brandAssets = fromSrc("lib/brand-assets.server") as typeof import("../src/lib/brand-assets.server");
    const sharpModule = realRequire("sharp") as { default?: unknown };
    const sharp = (sharpModule.default ?? sharpModule) as typeof import("sharp").default;
    sharp.cache(false); // Windows: a cached file cannot be removed again below.
    const logoAsset = async (red: number) => {
      const png = await sharp({ create: { width: 64, height: 32, channels: 4, background: { r: red, g: 20, b: 30, alpha: 1 } } }).png().toBuffer();
      return (await brandAssets.saveBrandAsset({ userId: "owner", plan: "PRO", file: new File([new Uint8Array(png)], "logo.png", { type: "image/png" }) })).id;
    };
    const LOGO = (assetId: string) => ({ enabled: true, assetId, position: "top-right", sizePct: 15, opacity: 1 });
    const MUSIC = (name: string) => ({ track: `/music/sys-${name}.mp3`, volume: 0.2, ducking: true });
    const [oldLogo, newLogo] = [await logoAsset(10), await logoAsset(200)];
    const over = await clip({ draft: { logoOverlay: LOGO(oldLogo) } });
    await tools.setHeadlineHookTool("owner", { jobId: over.root.id, enabled: true, headline: "ของ agent" } as never);
    await agent(over, (draft) => { draft.backgroundMusic = MUSIC("a"); });
    check("the page is shown the logo that will be in the file", same((await open(over.id)).raw?.draft.logoOverlay, LOGO(oldLogo)));
    const mine = { headlineHook: HEADLINE("ของคนทำ"), backgroundMusic: MUSIC("b"), logoOverlay: LOGO(newLogo) };
    const written = await save(over.id, { overlays: mine });
    check("one save, one revision", written.status === 200 && written.body.revision === 3, written);
    const reopened = (await open(over.id)).raw!.draft;
    check("opened again: the person's", (reopened.headlineHook as Json).headline === "ของคนทำ"
      && same(reopened.backgroundMusic, MUSIC("b")) && same(reopened.logoOverlay, LOGO(newLogo)), reopened);
    check("the same again writes nothing", (await save(over.id, { overlays: mine })).body.revision === 3);
    const file2 = await agentExport(over);
    const burned = file2.burn as Json;
    const logoInFile = basename(String((burned.logoOverlay as Json | undefined)?.src));
    const logoBytes = async (id: string) => readFileSync((await brandAssets.getBrandAssetPath("owner", id))!);
    check("the agent's export has the person's headline and music in the file",
      (burned.headlineHook as Json).headline === "ของคนทำ" && JSON.stringify(file2.input).includes("sys-b.mp3")
        && !JSON.stringify(file2.input).includes("sys-a.mp3"), file2.input);
    const inFile = readFileSync(join(ROOT, "public", "renders", logoInFile));
    rmSync(join(ROOT, "public", "renders", logoInFile), { force: true });
    check("and the person's logo", inFile.equals(await logoBytes(newLogo)) && !inFile.equals(await logoBytes(oldLogo)), logoInFile);
    const project = JSON.parse((await row(over.id)).draftJson ?? "{}") as Json;
    check("and in the project", (project.headlineHook as Json).headline === "ของคนทำ" && same(project.backgroundMusic, MUSIC("b")), project);

    await tools.setHeadlineHookTool("owner", { jobId: over.root.id, enabled: true, headline: "อีกครั้ง" } as never);
    await save(over.id, { overlays: { headlineHook: null, backgroundMusic: null, logoOverlay: null } });
    const bare = (await stored(over.id))!;
    check("taken away: none of them is in the draft", !["headlineHook", "backgroundMusic", "logoOverlay"].some((key) => key in bare), Object.keys(bare));
    const without = await agentExport(over);
    check("nor in the file", without.burn !== null && without.burn.headlineHook === undefined && without.burn.logoOverlay === undefined, without.burn);
    await agent(over, (draft) => { draft.tailHoldMs = 300; });
    const revision = (await row(over.id)).pendingEditRevision;
    for (const [name, overlays] of [
      ["no object", []], ["a headline that is no headline", { headlineHook: "x" }], ["a logo without a file", { logoOverlay: { enabled: true } }],
      ["music that is no music", { backgroundMusic: { track: "https://example.test/a.mp3", volume: 1 } }],
    ] as const) check(`${name}: 400 invalid_overlays`, refused(await save(over.id, { overlays }), 400, "invalid_overlays"));
    check("nothing was written", (await row(over.id)).pendingEditRevision === revision);
  });

  await section("F) what the agent changed", async () => {
    const target = await clip();
    const changes = async (id = target.id) => (await open(id)).raw?.draft.agentChanges as Json | undefined;
    const span = (index: number) => ({ startMs: index * 1_000, endMs: (index + 1) * 1_000 });
    await save(target.id, { windows: [{ index: 0, edit: { enabled: false } }] });
    check("a creator's draft has no such list", (await changes()) === undefined);
    await tools.setCaptionTextTool("owner", { jobId: target.root.id, index: 2, text: "agent สอง" });
    await tools.setCaptionTextTool("owner", { jobId: target.root.id, index: 3, text: "agent สาม" });
    await tools.setCaptionTextTool("owner", { jobId: target.root.id, index: 6, text: "agent หก" });
    check("only what the agent changed, not what the creator had changed before",
      same(await changes(), { windows: [], text: [span(2), span(3), span(6)], other: [] }), await changes());
    await tools.replaceBrollWindowTool(owner, { jobId: target.root.id, windowIndex: 2, uploadId: (await mediaImport()).id });
    await tools.setHeadlineHookTool("owner", { jobId: target.root.id, enabled: true, headline: "พาดหัว" } as never);
    await agent(target, (draft) => { draft.backgroundMusic = { track: null, volume: 0, ducking: false }; draft.subtitleConfig = { ...draft.subtitleConfig, fontSize: 60 }; });
    check("picture, headline, music and look are added",
      same(await changes(), { windows: [2], text: [span(2), span(3), span(6)], other: ["headline", "music", "look"] }), await changes());

    const draft = (await open(target.id)).page!.draft;
    const mine = (captions: unknown = draft.captions, extra: Json = {}): Json => ({
      captions, captionOverrides: draft.captionOverrides, subtitleConfig: draft.subtitleConfig, cardLen: draft.cardLen, tailHoldMs: draft.tailHoldMs, ...extra,
    });
    const typed = (index: number, text: string) => draft.captions.map((card, at) => (at === index ? { ...card, text } : card));
    const answer = await save(target.id, { ...mine(typed(2, "คน")), windows: [] });
    check("a word in a row takes the tag off the whole row, and the answer says so",
      same(answer.body.agentChanges, { windows: [2], text: [span(6)], other: ["headline", "music", "look"] }), answer.body);
    const plain = await save(target.id, mine(typed(2, "คนอีกครั้ง")));
    check("a save without the new fields answers exactly as today", same(plain.body, { ok: true, revision: plain.body.revision, webOnly: false }), plain.body);
    await save(target.id, { ...mine(typed(2, "คนอีกครั้ง")), windows: [{ index: 2, edit: { enabled: false } }], overlays: { headlineHook: HEADLINE("คน") } });
    check("so do the same picture and the same field", same(await changes(), { windows: [], text: [span(6)], other: ["music", "look"] }), await changes());
    await save(target.id, { ...mine(typed(2, "คนอีกครั้ง"), { subtitleConfig: { ...draft.subtitleConfig, fontSize: 64 } }), windows: [{ index: 2, edit: null }] });
    check("a picture taken back and a new look", same(await changes(), { windows: [], text: [span(6)], other: ["music"] }), await changes());
    check("the tools never name the list", !JSON.stringify(await tools.getEditStateTool("owner", target.root.id)).includes("agentChanges"));

    // Cards joined by the web: the words are the same, the tag stays where they were said.
    const now = (await open(target.id)).page!.draft.captions;
    const joined = [0, 2, 4, 6].map((at) => ({ text: `${now[at]!.text} ${now[at + 1]!.text}`, startMs: now[at]!.startMs, endMs: now[at + 1]!.endMs }));
    await save(target.id, mine(joined, { cardLen: "2" }));
    check("other cards with the same words keep the tag at its time",
      same((await changes())?.text, [{ startMs: 6_000, endMs: 8_000 }]), await changes());

    // After an export the list is about what is still waiting.
    const waiting = await clip();
    await agent(waiting, (next) => { next.captions[0]!.text = "agent"; next.windowEdits = [{ index: 1, src: null, replacementKind: "style", transition: "cut" }]; });
    await webExport(waiting.id);
    check("the exported words are no longer tagged, the waiting window is",
      same(await changes(waiting.id), { windows: [1], text: [], other: [] }), await changes(waiting.id));
    await run(await startWebApply(waiting.id));
    check("an applied window keeps its tag while the draft lives", same((await changes(waiting.id))?.windows, [1]), await changes(waiting.id));

    // A draft of an older release has no list: the difference to the clip as last exported, else as made.
    const older = await clip();
    const root = await prisma.videoJob.findUniqueOrThrow({ where: { id: older.root.id } });
    await agent(older, (next) => {
      next.captions[4]!.text = "agent"; next.headlineHook = HEADLINE("พาดหัว") as unknown as typeof next.headlineHook;
      next.windowEdits = [{ index: 3, src: null, replacementKind: "style", fit: "contain" }];
    });
    const strip = async () => {
      const { agentChanges: _changes, ...rest } = (await stored(older.id))!;
      await prisma.editorProject.update({ where: { id: older.id }, data: { pendingEditJson: JSON.stringify(rest) } });
    };
    await strip();
    const expected = { windows: [3], text: [span(4)], other: ["headline"] };
    check("a draft without the list: worked out", same(await changes(older.id), expected), await changes(older.id));
    const olderDraft = (await open(older.id)).page!.draft;
    await save(older.id, {
      captions: olderDraft.captions.map((card, at) => (at === 0 ? { ...card, text: "คน" } : card)), captionOverrides: {},
      subtitleConfig: olderDraft.subtitleConfig, cardLen: olderDraft.cardLen, tailHoldMs: olderDraft.tailHoldMs,
    });
    check("the first web save on it writes it down, without the person's own word",
      same((await stored(older.id))!.agentChanges, expected), (await stored(older.id))!.agentChanges);
    await strip();
    await tools.setCaptionTextTool("owner", { jobId: older.root.id, index: 7, text: "agent แปด" });
    check("so does the first agent change", same(((await stored(older.id))!.agentChanges as Json).windows, [3])
      && ((await stored(older.id))!.agentChanges as { text: unknown[] }).text.some((item) => same(item, span(7))), (await stored(older.id))!.agentChanges);
    await tools.discardEditsTool("owner", root.id);
    check("after discard_edits nothing is tagged", same(await changes(older.id), { windows: [], text: [], other: [] }), await changes(older.id));
  });

  await section("G) two devices, renders, nothing to write, the size limit", async () => {
    const target = await clip();
    const base = target.root.id;
    const put = (expectedRevision: number | null, body: Json) =>
      call(saveRoute.PUT, "PUT", target.id, { baseJobId: base, expectedRevision, ...subtitles(), ...body });
    const one = { index: 1, edit: { src: stockSrc("owner", 60), replacementKind: "stock", enabled: true } };
    const two = { index: 2, edit: { enabled: false } };
    check("device one saves a picture", (await put(null, { windows: [one] })).body.revision === 1);
    check("the answer got lost: the same again is answered with what is stored", same((await put(null, { windows: [one] })).body, { ok: true, revision: 1, webOnly: true }));
    check("device two, which never saw it: 409 stale_revision", refused(await put(null, { windows: [two] }), 409, "stale_revision"));
    check("also when it has the same words and no picture", refused(await put(null, {}), 409, "stale_revision"));
    check("having loaded it: saved, and the first picture is still there", (await put(1, { windows: [two] })).body.revision === 2
      && (await stored(target.id))!.windowEdits.length === 2);
    check("the same pictures, only another word: written", (await put(2, { ...subtitles("อีกคำ"), windows: [one, two] })).body.revision === 3);
    check("the same words, only another picture: written", (await put(3, { ...subtitles("อีกคำ"), windows: [{ ...two, edit: null }] })).body.revision === 4);
    check("without the field the pictures stay", (await put(4, subtitles("ไม่มีภาพ"))).body.revision === 5 && (await stored(target.id))!.windowEdits.length === 1);

    const applying = await startWebApply(target.id);
    check("while a render runs: 409 render_in_flight, nothing written",
      refused(await put(5, { windows: [two] }), 409, "render_in_flight") && (await row(target.id)).pendingEditRevision === 5);
    await run(applying);
    check("the page's old base: 409 base_changed", refused(await put(6, { windows: [two] }), 409, "base_changed"));

    const partly = await clip();
    await save(partly.id, { windows: [one, two] });
    await run(await startWebApply(partly.id, [{ index: 1, ...one.edit }]));
    const left = (await stored(partly.id))!;
    check("one of two applied: the other is left, still the creator's",
      left.webOnly === true && same((await open(partly.id)).page?.draft.windowEdits, [{ index: 2, enabled: false }]), left.windowEdits);
    await run(await startWebApply(partly.id));
    const windows = await presentWindows(partly.id);
    check("then that one too", windows[1]?.src === one.edit.src && windows[2]?.brollEnabled === false && same((await stored(partly.id))!.windowEdits, []));

    // An AI picture is paid for: left behind by an apply, it goes into the next one.
    const behind = await clip();
    const made = await aiPicture(behind.root.id, 2);
    const ai = { index: 2, edit: { ...made, clipDuration: 5, replacementKind: "ai", enabled: true, start: 4.5 } };
    await save(behind.id, { windows: [{ ...one, index: 0 }, { index: 1, edit: { end: 4.5 } }, ai] });
    await run(await startWebApply(behind.id, [{ ...one.edit, index: 0 }]));
    const seen = (await open(behind.id)).raw!.draft;
    check("an AI picture left behind is still there, with its job and the joint beside it",
      same(seen.windowMedia.map((media) => media.status), ["ready", "ready"])
        && same(seen.windowEdits, [{ index: 1, end: 4.5 }, { index: 2, stillImage: true, ...ai.edit }]), seen);
    check("sent again it stays, without its job it is refused", (await save(behind.id, { windows: [ai] })).status === 200
      && refused(await save(behind.id, { windows: [{ index: 2, edit: { src: made.src, replacementKind: "ai", enabled: true, start: 4.5 } }] }), 400, "invalid_window_media"));
    const beside = await save(behind.id, { windows: [{ index: 1, edit: { end: 4.25 } }, { index: 2, edit: { ...ai.edit, start: 4.25 } }, { index: 3, edit: { enabled: false } }] });
    check("what stands beside it can still be changed", beside.status === 200, beside);
    await run(await startWebApply(behind.id));
    const through = await presentWindows(behind.id);
    check("the next apply puts it in, with the joint moved once more", through[1]?.end === 4.25 && through[2]?.src === made.src && through[2]?.start === 4.25
      && through[3]?.brollEnabled === false && same((await open(behind.id)).raw!.draft.windowMedia, []), through);
    check("used up by that very render", same(await usedBy(made.src), { status: "applied", appliedVideoJobId: (await row(behind.id)).activeJobId }));

    const exported = await clip();
    const forAgent = await aiPicture(exported.root.id, 2);
    await save(exported.id, { windows: [{ ...one, index: 0 }, { index: 2, edit: { ...forAgent, clipDuration: 5, replacementKind: "ai", enabled: true } }] });
    await run(await startWebApply(exported.id, [{ ...one.edit, index: 0 }]));
    const file = await agentExport(exported);
    check("an agent's export puts one that was left behind in as well", file.reply.status === "rerendering" && file.burn !== null
      && (await presentWindows(exported.id))[2]?.src === forAgent.src, file.reply);

    // Once it has been in a clip it is an ordinary file, and may wait for the next apply.
    const ordinary = await clip();
    const used = await aiPicture(ordinary.root.id, 1);
    await save(ordinary.id, { windows: [{ index: 1, edit: { ...used, clipDuration: 5, replacementKind: "ai", enabled: true } }] });
    await run(await startWebApply(ordinary.id));
    await save(ordinary.id, { windows: [{ index: 3, edit: { ...used, clipDuration: 5, replacementKind: "ai", enabled: true } }, two] });
    await run(await startWebApply(ordinary.id, [{ index: 2, enabled: false }]));
    await run(await startWebApply(ordinary.id));
    check("one that was in the clip already may wait as well", (await presentWindows(ordinary.id))[3]?.src === used.src, await presentWindows(ordinary.id));

    // Pictures already in the clip may go to another window (the old editor swaps two).
    const swap = await save(partly.id, { windows: [
      { index: 0, edit: { src: FIRST_SRC[3], clipDuration: 5, enabled: true } }, { index: 3, edit: { src: FIRST_SRC[0], clipDuration: 5, enabled: true } },
    ] });
    check("two windows of the clip swapped", swap.status === 200 && same((await open(partly.id)).page?.draft.windowEdits, [
      { index: 0, src: FIRST_SRC[3], clipDuration: 5, enabled: true }, { index: 3, src: FIRST_SRC[0], clipDuration: 5, enabled: true },
    ]), swap);

    const big = await call(saveRoute.PUT, "PUT", target.id, undefined, JSON.stringify({ windows: "x".repeat(260 * 1024) }));
    check("too large: 413 draft_too_large", refused(big, 413, "draft_too_large"), big);

    const web = await save((await clip({ held: false })).id, { windows: [one] });
    check("a clip of the web that no agent made: saved the same way", same(web.body, { ok: true, revision: 1, webOnly: true }), web);
  });

  await section("H) GET and DELETE pending-edit", async () => {
    const target = await clip({ draft: { headlineHook: HEADLINE("ของโปรเจกต์"), backgroundMusic: { track: null, volume: 0, ducking: false } } });
    const get = (id = target.id) => call(pendingRoute.GET, "GET", id);
    const remove = (body: unknown, id = target.id) => call(pendingRoute.DELETE, "DELETE", id, body);

    // The files of the test live in its own folder.
    for (const area of ["stocks", join("public", "renders")]) mkdirSync(join(dir, area), { recursive: true });
    for (const name of ["first-a.mp4", "first-c.mp4"]) writeFileSync(join(dir, "stocks", name), "video");
    storage.resetRuntimeMediaStorageForTests();
    process.chdir(dir);
    try {
      storage.runtimeMediaStorage();
    } finally {
      process.chdir(ROOT);
    }
    const original = await aiPicture(target.root.id, 0);
    const remote = join(dir, "remote.png");
    writeFileSync(remote, "image");
    writeFileSync(join(dir, "public", "renders", "ai-image-test.png"), "image");
    const pictureRoute = loadRoute("src/app/api/videos/broll-window/generate/route.ts", {
      "@/lib/media-import/fetch": () => ({ fetchMediaToTempFile: async () => ({ path: remote, mime: "image/png" }) }),
    });
    for (const outputUrl of ["/api/renders/ai-image-test.png", "https://example.test/remote.png"]) {
      await prisma.aiGenerationJob.update({ where: { id: original.imageJobId }, data: { outputUrl } });
      const response = await pictureRoute.GET(new Request(`https://example.test/api/videos/broll-window/generate?imageJobId=${original.imageJobId}`),
        { params: Promise.resolve({ id: "" }) });
      check(`GET: nosniff on ${outputUrl}`, response.status === 200 && await response.text() === "image"
        && response.headers.get("X-Content-Type-Options") === "nosniff", response.status);
    }
    const pictures = [0, 1, 2, 3].map((index) => ({ index, src: index % 2 === 0 ? FIRST_SRC[index] : null, stillImage: false }));
    check("GET: the first pictures, null where the file is gone", same((await get()).body, { revision: 0, firstPictures: pictures }), await get());
    const media = storage.runtimeMediaStorage();
    const stat = media.stat;
    media.stat = async () => { throw new Error("storage does not answer"); };
    const unsure = await get();
    media.stat = stat;
    check("GET: storage that does not answer is no proof that a file is gone",
      same(unsure.body, { revision: 0, firstPictures: pictures.map((picture) => ({ ...picture, src: FIRST_SRC[picture.index] })) }), unsure);
    await save(target.id, { windows: [{ index: 0, edit: { src: stockSrc("owner", 70), replacementKind: "stock", enabled: true } }] });
    await run(await startWebApply(target.id));
    // The way back to the first render never leaves the person or the clip.
    const present = (await row(target.id)).activeJobId!;
    const neighbour = await clip();
    const first = (userId: string, projectId: string, jobId: string) => draftLib.firstCreateJob(userId, projectId, jobId);
    check("the first render is found from a later one", (await first("owner", target.id, present))?.id === target.root.id);
    check("not for another person, not for another clip", await first("stranger", target.id, present) === null && await first("owner", neighbour.id, present) === null);
    for (const [name, data] of [["another clip", { userId: "owner", projectId: neighbour.id }], ["another person", { userId: "stranger", projectId: target.id }]] as const) {
      const elsewhere = await prisma.videoJob.create({ data: { ...data, type: "create", status: "done", inputJson: "{}", outputJson: previewOutput("/api/renders/elsewhere.mp4") } });
      const pointing = await prisma.videoJob.create({
        data: { userId: "owner", projectId: target.id, type: "create", status: "done", inputJson: JSON.stringify({ sourceJobId: elsewhere.id }), outputJson: previewOutput("/api/renders/pointing.mp4") },
      });
      check(`a render that names one of ${name} as its source leads nowhere`, await first("owner", target.id, pointing.id) === null);
      await prisma.videoJob.deleteMany({ where: { id: { in: [elsewhere.id, pointing.id] } } });
    }
    check("GET: after a swap was put in they are the same", same((await get()).body, { revision: 2, firstPictures: pictures }), await get());
    const special = await clip({
      preview: { avatarModel: "upload-cutaway" },
      config: { bgVideos: [
        { src: "/api/stocks/under.mp4", start: 0, end: 2, brollEnabled: false },
        { src: MOTION_SRC, motionTemplate: MOTION, start: 2, end: 4, brollEnabled: true },
        { src: "/api/stocks/first-c.mp4", stillImage: true, start: 4, end: 8, brollEnabled: true },
      ] },
    });
    check("GET: no picture for the presenter's window, a motion scene is never gone, a still is a still",
      same((await get(special.id)).body, { revision: 0, firstPictures: [
        { index: 1, src: MOTION_SRC, stillImage: false }, { index: 2, src: "/api/stocks/first-c.mp4", stillImage: true },
      ] }), await get(special.id));
    // The presenter's window: a picture was put over it, then the first state is asked for.
    await save(special.id, { windows: [{ index: 0, edit: { src: stockSrc("owner", 71), replacementKind: "stock", enabled: true } }] });
    await run(await startWebApply(special.id));
    await save(special.id, { windows: [{ index: 0, edit: { replacementKind: "original" } }] });
    const presenter = (await open(special.id)).raw!.draft.windowMedia;
    check("the first state of the presenter's window is the presenter", same(presenter, [{ index: 0, status: "ready", original: true, edit: { index: 0, enabled: false } }]), presenter);
    await save(special.id, { ...subtitles("อีกคำ"), windows: [{ index: 0, edit: presenter[0]!.edit }] });
    check("sent back as it was loaded, it is still that", same((await open(special.id)).raw!.draft.windowMedia, presenter), (await open(special.id)).raw!.draft.windowMedia);

    actorId = null;
    check("not signed in: 401", (await get()).status === 401 && (await remove({ expectedRevision: 2 })).status === 401);
    actorId = "stranger";
    check("another person: 404", refused(await get(), 404, "not_found") && refused(await remove({ expectedRevision: 2 }), 404, "not_found"));
    actorId = "owner";
    check("no such clip: 404", refused(await get("nope"), 404, "not_found") && refused(await remove({ expectedRevision: 0 }, "nope"), 404, "not_found"));
    for (const body of [{}, { expectedRevision: "2" }, { expectedRevision: -1 }, { expectedRevision: 1.5 }, null, []]) {
      check(`DELETE with ${JSON.stringify(body)}: 400 invalid_request`, refused(await remove(body), 400, "invalid_request"));
    }

    const project = await row(target.id);
    const mine = await remove({ expectedRevision: project.pendingEditRevision });
    check("DELETE on the creator's own draft takes nothing away", same(mine.body, { ok: true, revision: project.pendingEditRevision })
      && (await row(target.id)).pendingEditJson === project.pendingEditJson, mine);

    await tools.setHeadlineHookTool("owner", { jobId: target.root.id, enabled: true, headline: "ของ agent" } as never);
    await tools.replaceBrollWindowTool(owner, { jobId: target.root.id, windowIndex: 2, uploadId: (await mediaImport()).id });
    const asked = (await row(target.id)).pendingEditRevision;
    await tools.setCaptionTextTool("owner", { jobId: target.root.id, index: 1, text: "ระหว่างถาม" });
    const late = await row(target.id);
    check("the agent wrote between the question and the press: 409, nothing is lost",
      refused(await remove({ expectedRevision: asked }), 409, "stale_revision") && (await row(target.id)).pendingEditJson === late.pendingEditJson);
    const inFlight = await prisma.videoJob.create({
      data: { userId: "owner", projectId: target.id, type: "export", status: "queued", inputJson: "{}" },
    });
    check("while a render runs: 409 render_in_flight", refused(await remove({ expectedRevision: late.pendingEditRevision }), 409, "render_in_flight"));
    await prisma.videoJob.delete({ where: { id: inFlight.id } });
    // The same, and a clip thrown away, between DELETE's own look and its write.
    const projects = prisma.editorProject as unknown as { updateMany: (args: unknown) => Promise<{ count: number }> };
    const write = projects.updateMany;
    async function crossed(meanwhile: () => Promise<unknown>) {
      let ran = false;
      projects.updateMany = async (args) => {
        if (!ran) { ran = true; await meanwhile(); }
        return write.call(prisma.editorProject, args);
      };
      try {
        const reply = await remove({ expectedRevision: late.pendingEditRevision });
        const now = await row(target.id);
        return { ran, reply, kept: now.pendingEditJson === late.pendingEditJson && now.pendingEditRevision === late.pendingEditRevision };
      } finally {
        projects.updateMany = write;
      }
    }
    const rendering = await crossed(() => prisma.videoJob.create({
      data: { id: "started-meanwhile", userId: "owner", projectId: target.id, type: "create", status: "queued", inputJson: "{}" },
    }));
    check("a render that starts meanwhile: 409, the draft it uses is still there", rendering.ran && refused(rendering.reply, 409, "stale_revision") && rendering.kept, rendering);
    await prisma.videoJob.delete({ where: { id: "started-meanwhile" } });
    const archived = await crossed(() => prisma.editorProject.update({ where: { id: target.id }, data: { status: "archived" } }));
    check("a clip thrown away meanwhile: 409, nothing is changed", archived.ran && refused(archived.reply, 409, "stale_revision") && archived.kept, archived);
    await prisma.editorProject.update({ where: { id: target.id }, data: { status: project.status } });
    const back = await remove({ expectedRevision: late.pendingEditRevision });
    check("DELETE: back to before the agent", same(back.body, { ok: true, revision: late.pendingEditRevision + 1 }), back);
    const after = await row(target.id);
    check("no draft is left: no strip, no tags, also when opened again", after.pendingEditJson === null
      && after.pendingEditRevision === late.pendingEditRevision + 1 && (await open(target.id)).raw === null);
    const state = await tools.getEditStateTool("owner", target.root.id) as Json;
    check("the headline and music are the project's again", (state.headlineHook as Json).headline === "ของโปรเจกต์" && same(JSON.parse(after.draftJson!), {
      headlineHook: HEADLINE("ของโปรเจกต์"), backgroundMusic: { track: null, volume: 0, ducking: false },
    }), state.headlineHook);
    check("the old revision once more: 409", refused(await remove({ expectedRevision: late.pendingEditRevision }), 409, "stale_revision"));
    check("nothing to go back from: ok, nothing is written", same((await remove({ expectedRevision: after.pendingEditRevision })).body, { ok: true, revision: after.pendingEditRevision }));
    check("the next save works on", (await save(target.id, { windows: [] })).body.revision === after.pendingEditRevision + 1);
  });

  await section("I) the off switch, and the clean-up", async () => {
    const target = await clip();
    const windows = [{ index: 1, edit: { src: stockSrc("owner", 80), replacementKind: "stock", enabled: true } }];
    process.env.EDITOR_PICTURE_SERVER_SAVE = "0";
    check("switched off: pictures are refused, 503 disabled", refused(await save(target.id, { windows }), 503, "disabled") && (await row(target.id)).pendingEditJson === null);
    check("words are still saved", (await save(target.id)).status === 200);
    delete process.env.EDITOR_PICTURE_SERVER_SAVE;

    const file = await mediaImport();
    const foreign = await mediaImport({ userId: "stranger" });
    await agent(target, (draft) => { draft.windowEdits = [
      { index: 0, src: null, importId: file.id, replacementKind: "upload" }, { index: 2, src: null, importId: foreign.id, replacementKind: "upload" },
    ]; });
    await save(target.id, { windows });
    const gone = await clip();
    await save(gone.id, { windows: [{ index: 1, edit: { src: stockSrc("owner", 81), replacementKind: "stock", enabled: true } }] });
    await prisma.editorProject.update({ where: { id: gone.id }, data: { status: "archived" } });
    const { buildMediaReferenceGraph } = fromSrc("lib/media-reference-graph") as typeof import("../src/lib/media-reference-graph");
    const graph = await buildMediaReferenceGraph(new Date(), { workspaceRoot: dir });
    const kept = (src: string | null) => (graph.refs.get(`stocks/${src?.split("/").pop()}` as never) ?? []).some((ref) => ref.alwaysProtect === true);
    check("the picture of a draft is kept", kept(stockSrc("owner", 80)));
    check("so is the file behind an import", kept(file.resultSrc));
    check("not another person's file named by its id", !kept(foreign.resultSrc));
    check("not the pictures of a clip that was thrown away", !kept(stockSrc("owner", 81)));
    check("the graph has no complaint about drafts", !graph.errors.some((error) => /pendingEdit|import/i.test(`${error.field}`)), graph.errors);
    await prisma.editorProject.update({ where: { id: target.id }, data: { pendingEditJson: null } });
    const later = await buildMediaReferenceGraph(new Date(), { workspaceRoot: dir });
    check("only as long as the draft is there", !later.refs.has(`stocks/${stockSrc("owner", 80).split("/").pop()}` as never));
  });

  await section("J) which export a fresh draft starts from", async () => {
    const target = await clip();
    const start = async (of = target) => {
      const loaded = await draftLib.loadPendingEditState("owner", of.root);
      return loaded.ok ? loaded.state.draft.captions[0]!.text : loaded.code;
    };
    const exported = async (first: string) => {
      await save(target.id, subtitles(first));
      return (await webExport(target.id)).id;
    };
    const point = (activeExportJobId: string | null) => prisma.editorProject.update({ where: { id: target.id }, data: { activeExportJobId } });
    check("no export yet: the clip as it was made", await start() === WORDS[0], await start());
    const a = await exported("ไฟล์ A");
    check("one export: that one", await start() === "ไฟล์ A" && (await row(target.id)).activeExportJobId === a, await start());
    const b = await exported("ไฟล์ B");
    check("the newest is the active one: that one", await start() === "ไฟล์ B" && (await row(target.id)).activeExportJobId === b, await start());

    // A, then B, then the press for A again: the clip is answered with the older file.
    await point(a);
    check("A, B, then A again: the draft starts from A", await start() === "ไฟล์ A", await start());
    await tools.setCaptionTextTool("owner", { jobId: target.root.id, index: 4, text: "agent" });
    check("an agent's first edit is made on A", ((await stored(target.id))!.captions as Json[])[0]!.text === "ไฟล์ A", (await stored(target.id))!.captions);
    const { agentChanges: _changes, ...older } = (await stored(target.id))!;
    await prisma.editorProject.update({ where: { id: target.id }, data: { pendingEditJson: JSON.stringify(older) } });
    check("what the agent changed is told from A, not from B",
      same((await open(target.id)).raw?.draft.agentChanges, { windows: [], text: [{ startMs: 4_000, endMs: 5_000 }], other: [] }), (await open(target.id)).raw?.draft.agentChanges);
    await tools.discardEditsTool("owner", target.root.id);
    check("discard_edits goes back to A", ((await stored(target.id))!.captions as Json[])[0]!.text === "ไฟล์ A", (await stored(target.id))!.captions);
    await prisma.editorProject.update({ where: { id: target.id }, data: { pendingEditJson: null } });

    // Whatever else the pointer names: the newest finished export, as before.
    const other = await clip();
    const file = await prisma.videoJob.findUniqueOrThrow({ where: { id: a } });
    const job = async (data: { status?: string; userId?: string; projectId?: string; type?: string; outputJson?: string | null; createdAt?: Date }) =>
      (await prisma.videoJob.create({ data: {
        userId: "owner", projectId: target.id, type: "export", status: "done", inputJson: "{}", outputJson: file.outputJson, createdAt: new Date(0), ...data,
      } })).id;
    for (const [name, id] of [
      ["the newest failed", await job({ status: "failed", outputJson: null, createdAt: new Date() })],
      ["the newest is still running", await job({ status: "processing", outputJson: null, createdAt: new Date() })],
      ["the newest was canceled", await job({ status: "canceled", createdAt: new Date() })],
      ["an older one without a readable snapshot", await job({ outputJson: previewOutput("/api/renders/old.mp4") })],
      ["an export of another clip", await job({ projectId: other.id })],
      ["an export of another person", await job({ userId: "stranger" })],
      ["a job that is no export", await job({ type: "create" })],
      ["a job that is gone", "nope"],
      ["nothing", null],
    ] as const) {
      await point(id);
      check(`${name}: the newest finished one`, await start() === "ไฟล์ B", await start());
    }
  });

  await section("K) a clip made from the person's own media", async () => {
    const { authorExternalMediaPlan } = fromSrc("lib/external-media") as typeof import("../src/lib/external-media");
    const target = await clip({ held: false, config: authorExternalMediaPlan({
      bgVideos: [0, 1, 2, 3].map((index) => ({ src: "", start: index * 2, end: (index + 1) * 2, sourceIndex: index, brollEnabled: false })),
    }) });
    const quote = await prisma.mcpVideoQuote.create({ data: {
      userId: "owner", status: "consumed", source: "external", rootJobId: target.root.id, inputJson: "{}", inputHash: "x",
      executionJson: "{}", executionHash: "x", pricingJson: "{}", pricingHash: "x", receiptJson: "{}", imageCountCeiling: 0,
      imageCreditCeiling: 0, includedRenderMinutes: 1, renderCreditCeiling: 0, totalHeroCreditCeiling: 0, expiresAt: new Date(Date.now() + 60_000),
    } });
    await prisma.videoJob.update({ where: { id: target.root.id }, data: { budgetQuoteId: quote.id } });
    const upload = async () => ({ src: (await mediaImport()).resultSrc, replacementKind: "upload", enabled: true });
    const all = await Promise.all([0, 1, 2, 3].map(async (index) => ({ index, edit: await upload() })));
    const stock = { index: 1, edit: { src: stockSrc("owner", 90), replacementKind: "stock", enabled: true } };
    check("a stock picture: 400 invalid_window_media, nothing is written", refused(await save(target.id, { windows: [all[0], stock] }), 400, "invalid_window_media")
      && (await row(target.id)).pendingEditJson === null);
    check("uploads of their own: saved", (await save(target.id, { windows: all })).status === 200);
    await run(await startWebApply(target.id));
    check("and put in", same((await presentWindows(target.id)).map((window) => window.src), all.map(({ edit }) => edit.src)));
    await save(target.id, { windows: [{ index: 1, edit: await upload() }] });
    let refusal = "";
    await webExport(target.id).catch((error: Error) => { refusal = error.message; });
    check("a saved picture that is not in the clip yet: no file is made without it", refusal.includes("external_media_required"), refusal);
    await run(await startWebApply(target.id));
    check("once it is in: the file is made", (await webExport(target.id)).status === "done");
    // The export has used the draft up: this one starts on a later render of the clip.
    await save(target.id, { windows: [{ index: 2, edit: await upload() }] });
    refusal = "";
    await webExport(target.id).catch((error: Error) => { refusal = error.message; });
    check("the same for a draft made on a later render", (await row(target.id)).activeJobId !== target.root.id && refusal.includes("external_media_required"), refusal);
  });

  await section("L) an AI picture made for an earlier render of the same clip", async () => {
    const put = (picture: { src: string; imageJobId: string }, index = 1) =>
      ({ index, edit: { ...picture, clipDuration: 5, replacementKind: "ai", enabled: true } });
    /** A file the person made since: the picture's render is not the clip's present one any more. */
    const newRender = async (target: Clip, seed: number) => {
      await save(target.id, { windows: [{ index: 0, edit: { src: stockSrc("owner", seed), replacementKind: "stock", enabled: true } }] });
      await run(await startWebApply(target.id));
    };
    for (const [name, file] of [
      ["the web's apply", async (target: Clip) => { await run(await startWebApply(target.id)); }],
      ["an agent's export", async (target: Clip) => { await agentExport(target); }],
    ] as const) {
      const target = await clip();
      const picture = await aiPicture(target.root.id, 1);
      await newRender(target, 120);
      check(`${name}: fixture: another render has taken the place`, (await row(target.id)).activeJobId !== target.root.id);
      const reply = await save(target.id, { windows: [put(picture)] });
      check(`${name}: the picture is saved`, reply.status === 200, reply);
      const shown = (await open(target.id)).page?.draft.windowEdits;
      check(`${name}: opened again it is there`, same(shown, [{ index: 1, stillImage: true, ...put(picture).edit }]), shown);
      await file(target);
      const windows = await presentWindows(target.id);
      check(`${name}: it is in the clip, beside the picture of the render before`, windows[1]?.src === picture.src && windows[0]?.src === stockSrc("owner", 120), windows);
      check(`${name}: used once`, (await usedBy(picture.src)).status === "applied"
        && await prisma.sceneRerollDerivative.count({ where: { imageJobId: picture.imageJobId } }) === 1);
    }
    // Two renders back, and from a file that was made in between.
    const long = await clip();
    const old = await aiPicture(long.root.id, 1);
    await newRender(long, 121);
    await webExport(long.id);
    await newRender(long, 122);
    check("a picture of three renders ago is still the clip's own", (await save(long.id, { windows: [put(old)] })).status === 200);
    await run(await startWebApply(long.id));
    check("and is put in", (await presentWindows(long.id))[1]?.src === old.src, await presentWindows(long.id));

    // Everything else stays refused: by the save, and by the worker whatever a request names.
    const target = await clip();
    const other = await clip();
    await newRender(target, 123);
    const job = async (data: { status?: string; userId?: string; projectId?: string | null }) => (await prisma.videoJob.create({
      data: { userId: "owner", projectId: target.id, type: "create", status: "done", inputJson: "{}", ...data },
    })).id;
    const wrong: Array<[string, { src: string; imageJobId: string }]> = [
      ["a picture of another project", await aiPicture(other.root.id, 1)],
      ["a picture of another window", await aiPicture(target.root.id, 2)],
      ["another person's picture", await aiPicture(target.root.id, 1, { userId: "stranger" })],
      ["a picture of another person's render", await aiPicture(await job({ userId: "stranger" }), 1)],
      ["a picture of a render without a project", await aiPicture(await job({ projectId: null }), 1)],
      ["a picture of a render that is not finished", await aiPicture(await job({ status: "processing" }), 1)],
      ["a picture of a render that failed", await aiPicture(await job({ status: "failed" }), 1)],
      ["a picture of a render that is gone", await aiPicture("gone", 1)],
      ["a picture that is not paid", await aiPicture(target.root.id, 1, { chargeState: "reserved" })],
      ["a picture that is not finished", await aiPicture(target.root.id, 1, { status: "in_progress", chargeState: "reserved" })],
      ["a picture that was given back", await aiPicture(target.root.id, 1, { status: "failed", chargeState: "refunded" })],
    ];
    const present = (await row(target.id)).activeJobId;
    for (const [name, picture] of wrong) {
      const reply = await save(target.id, { windows: [put(picture)] });
      check(`${name}: 400 invalid_window_media`, refused(reply, 400, "invalid_window_media"), reply);
      let failure = "";
      await startWebApply(target.id, [{ index: 1, ...put(picture).edit }]).then(run).catch((error: Error) => { failure = error.message; });
      check(`${name}: the apply does not put it in either`, /job ended failed|"invalid_window_media"/.test(failure)
        && (await usedBy(picture.src)).status === "ready" && (await row(target.id)).activeJobId === present, failure);
    }
  });

  await section("M) what the page hears about an order of an AI picture", async () => {
    const DAY = 24 * 60 * 60 * 1_000;
    const { createCatalogTreatmentPin, treatmentPresetThaiLabel } = fromSrc("lib/brand-treatment-catalog") as typeof import("../src/lib/brand-treatment-catalog");
    const { completeImageJob, failAndRefundAiJob } = fromSrc("lib/ai-generation-jobs.server") as typeof import("../src/lib/ai-generation-jobs.server");
    const { getStarterAiImageAllowanceStatus } = fromSrc("lib/starter-ai-image-allowance.server") as typeof import("../src/lib/starter-ai-image-allowance.server");
    const hero = fromSrc("lib/video-hero-image.server") as typeof import("../src/lib/video-hero-image.server");
    // An offer that looks open. Nothing below may use it: every way out of this process is counted.
    const settings = { HERO_AI_IMAGE_PUBLIC: "1", AI_STUDIO_IMAGE_ENABLED: "1", CREDITS_LIVE: "1", RUNPOD_API_KEY: "not-a-key" };
    Object.assign(process.env, settings);
    const { fetch } = globalThis;
    let wentOut = 0;
    globalThis.fetch = (async () => { wentOut += 1; throw new Error("no provider is called by a check"); }) as typeof globalThis.fetch;

    await prisma.user.create({ data: {
      id: "trial", name: "trial", email: "trial@example.test", plan: "PRO",
      trialStartedAt: new Date(Date.now() - DAY), trialEndsAt: new Date(Date.now() + 6 * DAY),
    } });
    const project = await prisma.editorProject.create({ data: { userId: "trial" } });
    const analysis = await prisma.contentPreflight.create({ data: {
      userId: "trial", projectId: project.id, narrativeSourceKind: "creator-script", sourceHash: "order",
      analyzerVersion: "brand-content-preflight-v3-treatment-plan", contentDomain: "coffee",
      suggestedVisualFormatId: "cinematic-realism", suggestedTreatmentJson: "{}",
    } });
    for (const sequence of [0, 1, 2, 3]) {
      await prisma.projectVisualBeat.create({ data: {
        userId: "trial", projectId: project.id, preflightId: analysis.id, beatKey: `beat-${sequence}`, sequence, sourceExcerptHash: `${sequence}`,
        beatJson: JSON.stringify({ subject: "barista", action: "pouring coffee", setting: "cafe", emotion: "warm", emphasis: "steam" }),
      } });
    }
    const pin = createCatalogTreatmentPin("practical-documentary", "creator");
    const source = await prisma.videoJob.create({ data: {
      userId: "trial", projectId: project.id, type: "create", status: "done", contentPreflightId: analysis.id,
      projectVisualContextJson: JSON.stringify({
        schemaVersion: 2, source: "project-look", visualFormatId: "cinematic-realism", recipeVersion: "cinematic-realism-v2",
        treatment: treatmentPresetThaiLabel(pin), treatmentPin: pin, brandVisualLanguage: null,
      }),
      inputJson: JSON.stringify({ mode: "script" }), outputJson: previewOutput("/api/renders/trial.mp4"),
    } });

    // The real route and the real reservation. In place of the provider: one way for the work to end.
    type End = "nothing reserved" | "still open" | "given back" | "no file from it";
    let end: End = "still open";
    let noAnswer = false;
    /** What the provider would have been asked for, last. */
    let askedFor = "";
    const generate = async (input: Parameters<typeof hero.generateHeroImageForVideo>[0]) => {
      askedFor = input.brandVisualPrompt?.compiled.positive ?? "";
      if (end === "nothing reserved") throw new Error("database is locked");
      const job = await hero.reserveHeroImageForVideo(input);
      if (end === "given back") await failAndRefundAiJob("trial", job.id, "PROVIDER_FAILED", "stopped", true);
      if (end !== "no file from it") throw new Error("database is locked");
      const done = await completeImageJob({ userId: "trial", jobId: job.id, outputUrl: "/api/renders/not-there.webp" });
      return { ...done!, jobId: job.id, outputUrl: done!.outputUrl! };
    };
    // The real step in front of every order; only the language model behind it is ours.
    const pictureWords = fromSrc("lib/picture-words.server") as typeof import("../src/lib/picture-words.server");
    let answers: Array<string | Error> = [];
    const questions: string[] = [];
    let whileAsked: (() => Promise<void>) | null = null;
    const wordsStub = () => ({
      englishPictureWords: (input: Parameters<typeof pictureWords.englishPictureWords>[0]) =>
        pictureWords.englishPictureWords(input, async (_key, question) => {
          questions.push(question);
          await whileAsked?.();
          const answer = answers.shift() ?? new Error("the model was asked once more than expected");
          if (answer instanceof Error) throw answer;
          return answer;
        }),
    });
    const orderRoute = loadRoute("src/app/api/videos/broll-window/generate/route.ts", {
      "@/lib/picture-words.server": wordsStub,
      "@/lib/video-hero-image.server": () => ({ generateHeroImageForVideo: async (input: never) => {
        try { return await generate(input); } finally { noAnswer = lookupFails; }
      } }),
      "@/lib/project-look.server": () => ({ projectHasAdmittedPersistedPin: async () => true }),
      "@/lib/prisma": () => ({ prisma: new Proxy(prisma, { get: (client, key) => (noAnswer && key === "aiGenerationJob"
        ? { findFirst: async () => { throw new Error("database is locked"); } }
        : Reflect.get(client, key)) }) }),
    });
    let lookupFails = false;
    const requestId = (seed: number) => `00000000-0000-4000-8000-${String(seed).padStart(12, "0")}`;
    async function order(seed: number, how: End, options: { lookupFails?: boolean; prompt?: string } = {}) {
      end = how;
      lookupFails = options.lookupFails === true;
      actorId = "trial";
      const response = await orderRoute.POST(new Request("https://example.test/api/videos/broll-window/generate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: requestId(seed), videoJobId: source.id, sceneIndex: 1, durationSec: 2, prompt: options.prompt }),
      }), { params: Promise.resolve({ id: "" }) }).finally(() => { actorId = "owner"; noAnswer = false; });
      return { status: response.status, body: await response.json() as Json };
    }
    const orders = (seed: number) => prisma.aiGenerationJob.findMany({
      where: { userId: "trial", idempotencyKey: { endsWith: requestId(seed) } }, select: { id: true, status: true, chargeState: true },
    });
    const left = async () => (await getStarterAiImageAllowanceStatus("trial")).remainingImages;
    const saysGivenBack = (reply: { body: Json }) => /คืน/.test(String(reply.body.message));
    const quiet = console.error;
    console.error = (...args: unknown[]) => { if (!String(args[0]).startsWith("[broll-window/generate]")) quiet(...args); };
    try {
      const before = await left();
      const never = await order(1, "nothing reserved");
      check("an order that was never taken in: a new one may be made, nothing is said to be given back", never.status === 503 && never.body.error === "generation_failed"
        && never.body.retrySameRequest === undefined && !saysGivenBack(never) && (await orders(1)).length === 0 && await left() === before, never);

      const open = await order(2, "still open");
      check("an order that is still open: the same one is to be asked for again, nothing is said to be given back", open.status === 503 && open.body.error === "generation_failed"
        && open.body.retrySameRequest === true && !saysGivenBack(open) && await left() === before - 1, open);
      const again = await order(2, "still open");
      check("asked again it is the same order, taken once", again.body.retrySameRequest === true && (await orders(2)).length === 1 && await left() === before - 1, await orders(2));

      const back = await order(3, "given back");
      check("an order that was given back: says so, and the next one is new", back.body.error === "generation_failed" && back.body.retrySameRequest === undefined
        && back.body.message === "สร้าง Hero AI Image ไม่สำเร็จ ระบบคืนเครดิตแล้ว กรุณาลองใหม่อีกครั้ง" && (await orders(3))[0]?.chargeState === "refunded" && await left() === before - 1, back);
      const noFile = await order(4, "no file from it");
      check("a picture that could not be made into a file: given back and said so", noFile.body.retrySameRequest === undefined && saysGivenBack(noFile)
        && (await orders(4))[0]?.chargeState === "refunded" && await left() === before - 1, noFile);

      const unsure = await order(5, "still open", { lookupFails: true });
      check("when the order cannot be looked up it is kept", unsure.status === 503 && unsure.body.retrySameRequest === true && !saysGivenBack(unsure), unsure);
      check("fixture: that order is there", (await orders(5))[0]?.chargeState === "reserved");

      // The free pictures are used up since: the order below took its own while there was one.
      await prisma.conversionTrialAiImageAllowance.updateMany({ where: { userId: "trial" }, data: { usedImages: { increment: await left() } } });
      check("fixture: no free picture is left", await left() === 0);
      const last = await order(2, "still open");
      check("an order that is there already is not refused because none is left now", last.status === 503 && last.body.error === "generation_failed" && last.body.retrySameRequest === true
        && (await orders(2)).length === 1 && await left() === 0, last);
      const finished = await order(2, "no file from it");
      check("it can still end, and is not lost when its file fails", finished.body.error === "reroll_derivative_failed" && finished.body.retrySameRequest === true
        && same((await orders(2)).map(({ status, chargeState }) => ({ status, chargeState })), [{ status: "completed", chargeState: "settled" }]), finished);
      const none = await order(6, "still open");
      check("a new order with none left: 402 allowance_exhausted, nothing is taken in", none.status === 402 && none.body.error === "allowance_exhausted"
        && none.body.retrySameRequest === undefined && (await orders(6)).length === 0, none);
      const direct = await hero.reserveHeroImageForVideo({
        userId: "trial", plan: "PRO", prompt: "a cup", idempotencyKey: "nobody-ordered-this", videoJobId: source.id, sceneIndex: 1, deferVisualBeatLink: true,
      }).then(() => null, (error: InstanceType<typeof hero.HeroImageGenerationError>) => error);
      check("the first door refuses it as before", direct?.code === "ALLOWANCE_EXHAUSTED" && direct.status === 403, { code: direct?.code, status: direct?.status });
      await prisma.user.update({ where: { id: "trial" }, data: { suspended: true } });
      const locked = await order(5, "still open");
      check("an account that is stopped gets no further, also with an open order", locked.status === 403 && locked.body.error === "feature_locked", locked);

      // The same work ordered by an agent. Each of its calls is a new order.
      await prisma.user.update({ where: { id: "trial" }, data: { suspended: false } });
      await prisma.conversionTrialAiImageAllowance.updateMany({ where: { userId: "trial" }, data: { usedImages: 0 } });
      let refundFails = false;
      let known: InstanceType<typeof hero.HeroImageGenerationError> | null = null;
      const settlement = fromSrc("lib/video-image-batch-settlement") as typeof import("../src/lib/video-image-batch-settlement");
      const agentOrders = loadRoute("src/lib/broll-window-generate.server.ts", {
        "@/lib/picture-words.server": wordsStub,
        "@/lib/video-hero-image.server": () => ({
          describeHeroImageOffer: () => ({ available: true, providerRoute: "runpod-z-image-turbo", providerEndpoint: null }),
          generateHeroImageForBrollWindow: async (input: never) => {
            try { return await generate(input); } catch (error) { throw known ?? error; } finally { noAnswer = lookupFails; }
          },
        }),
        "@/lib/hero-image-route-policy": () => ({ isHeroRunpodRoute: () => true, usesCustomRunpodEndpoint: () => false }),
        "@/lib/video-image-batch-settlement": () => ({ refundSettledVideoImageJob: async (input: never) => {
          if (refundFails) throw new Error("database is locked");
          return settlement.refundSettledVideoImageJob(input);
        } }),
        "@/lib/project-look.server": () => ({ projectHasAdmittedPersistedPin: async () => true }),
        "@/lib/prisma": () => ({ prisma: new Proxy(prisma, { get: (client, key) => (noAnswer && key === "aiGenerationJob"
          ? { findFirst: async () => { throw new Error("database is locked"); } }
          : Reflect.get(client, key)) }) }),
      }) as unknown as Pick<typeof import("../src/lib/broll-window-generate.server"), "generateMcpBrollWindowHeroClip">;
      const trial = await prisma.user.findUniqueOrThrow({ where: { id: "trial" } });
      const newest = () => prisma.aiGenerationJob.findFirst({ where: { userId: "trial" }, orderBy: { createdAt: "desc" }, select: { id: true, chargeState: true } });
      async function agentOrder(how: End, options: { lookupFails?: boolean; refundFails?: boolean; prompt?: string; said?: string; from?: string } = {}) {
        end = how;
        lookupFails = options.lookupFails === true;
        refundFails = options.refundFails === true;
        const known = (await newest())?.id;
        const body = await agentOrders.generateMcpBrollWindowHeroClip({
          user: trial, sourceVideoJobId: options.from ?? source.id, sceneIndex: 1, durationSec: 2,
          fallbackSceneText: options.said ?? "coffee", prompt: options.prompt,
        }).finally(() => { noAnswer = false; refundFails = false; }) as unknown as Json;
        const row = await newest();
        return { body, order: row?.id === known ? null : row?.chargeState };
      }
      const mayOrderAgain = (reply: { body: Json }) => String(reply.body.next).startsWith("ลองเรียก replace_broll_window อีกครั้ง");
      const failedOrder = (reply: { body: Json }) => reply.body.ok === false && reply.body.code === "generation_failed";
      const saysBack = (reply: { body: Json }) => String(reply.body.message).includes("คืนเครดิตแล้ว");
      const agentNever = await agentOrder("nothing reserved");
      check("agent: never taken in: may be ordered again, nothing is said to be given back",
        failedOrder(agentNever) && agentNever.order === null && mayOrderAgain(agentNever) && !saysBack(agentNever), agentNever);
      const agentBack = await agentOrder("no file from it");
      check("agent: no file from the picture: given back, said so, may be ordered again",
        failedOrder(agentBack) && agentBack.order === "refunded" && mayOrderAgain(agentBack) && saysBack(agentBack), agentBack);
      const agentKept = await agentOrder("no file from it", { refundFails: true });
      check("agent: it could not be given back: not said to be, not to be ordered again",
        failedOrder(agentKept) && agentKept.order === "settled" && !mayOrderAgain(agentKept) && !saysBack(agentKept), agentKept);
      const agentOpen = await agentOrder("still open");
      check("agent: still open: the same", failedOrder(agentOpen) && agentOpen.order === "reserved" && !mayOrderAgain(agentOpen) && !saysBack(agentOpen), agentOpen);
      const agentUnsure = await agentOrder("given back", { lookupFails: true });
      for (const [how, state] of [["still open", "reserved"], ["given back", "refunded"]] as const) {
        known = new hero.HeroImageGenerationError("ตรวจสถานะไม่สำเร็จ", "PROVIDER_POLL_FAILED");
        const reply = await agentOrder(how).finally(() => { known = null; });
        check(`agent: the provider's own error, order ${state}: ${state === "refunded" ? "may" : "not to"} be ordered again`,
          reply.body.code === "provider_poll_failed" && reply.order === state && mayOrderAgain(reply) === (state === "refunded"), reply);
      }
      check("agent: cannot be looked up: the same", failedOrder(agentUnsure) && !mayOrderAgain(agentUnsure) && !saysBack(agentUnsure), agentUnsure);

      // O) The words of the person. Thai ones were dropped whole, and a picture of nothing in particular was paid for.
      await prisma.conversionTrialAiImageAllowance.updateMany({ where: { userId: "trial" }, data: { usedImages: 0 } });
      Object.assign(process.env, { MANAGED_GEMINI: "1", GEMINI_SERVER_KEY: "not-a-key" });
      const THAI = "กาแฟดริปในแก้วเซรามิกบนโต๊ะไม้ แสงเช้าจากหน้าต่าง";
      const ENGLISH = "Drip coffee in a ceramic cup on a wooden table, morning light from a window";
      const NOTHING = "one coherent subject acting in a clear setting";
      const json = (picture: string) => JSON.stringify({ picture });
      const callsUsed = async () => (await prisma.user.findUniqueOrThrow({ where: { id: "trial" } })).aiTextCallsUsed;
      const ask = (next: Array<string | Error>) => { answers = next; questions.length = 0; askedFor = ""; };

      ask([json(ENGLISH)]);
      const callsBefore = await callsUsed();
      await order(20, "still open", { prompt: THAI });
      check("Thai words reach the picture in English", askedFor.includes(ENGLISH) && !askedFor.includes(NOTHING) && !/[\u0E00-\u0E7F]/.test(askedFor), askedFor);
      check("the model got the person's words, once, and the call is counted",
        questions.length === 1 && questions[0].includes(THAI) && await callsUsed() === callsBefore + 1, questions);

      ask([]);
      await order(21, "still open", { prompt: "a red bicycle against a white wall" });
      check("English words go as they are, no model is asked", askedFor.includes("a red bicycle against a white wall") && questions.length === 0, askedFor);

      ask([json("ร้านกาแฟ on a street"), json(ENGLISH)]);
      await order(22, "still open", { prompt: THAI });
      check("an answer that still holds Thai is asked for again", questions.length === 2 && askedFor.includes(ENGLISH), askedFor);

      const refused = async (name: string, seed: number, prompt: string, next: Array<string | Error>, status: number, error: string) => {
        const freeBefore = await left();
        ask(next);
        const reply = await order(seed, "still open", { prompt });
        check(`${name}: refused in Thai, nothing is ordered or taken`, reply.status === status && reply.body.error === error
          && reply.body.retrySameRequest === undefined && /ยังไม่ได้หักเครดิต/.test(String(reply.body.message))
          && askedFor === "" && (await orders(seed)).length === 0 && await left() === freeBefore, reply);
      };
      await refused("the model is down", 23, THAI, [new Error("down")], 503, "picture_words_failed");
      await refused("two answers that are none", 24, THAI, ["sorry", json(" ")], 503, "picture_words_failed");
      await refused("only words a picture never gets", 25, "โลโก้", [json("logo")], 400, "picture_words_unusable");
      await refused("only marks", 26, "!!! 123", [], 400, "picture_words_unusable");
      const used = await callsUsed();
      await prisma.user.update({ where: { id: "trial" }, data: { aiTextCallsUsed: 1_000_000 } });
      await refused("the AI calls of the month are used up", 27, THAI, [], 429, "picture_words_quota");

      // An order that is taken in goes on with its own words, whatever the model would say now.
      ask([]);
      const resumed = await order(20, "still open", { prompt: THAI });
      check("an open order goes on with the words it was taken in with, no model is asked", resumed.body.retrySameRequest === true
        && askedFor.includes(ENGLISH) && questions.length === 0 && (await orders(20)).length === 1, resumed);
      await prisma.user.update({ where: { id: "trial" }, data: { aiTextCallsUsed: used } });
      await order(20, "no file from it", { prompt: THAI });
      const over = await order(20, "no file from it", { prompt: THAI });
      check("an order that has ended is read again without the model", over.body.error === "reroll_derivative_failed" && questions.length === 0, over);

      // The same request twice at once, as after a reload.
      ask([json(ENGLISH)]);
      const both = await Promise.all([order(29, "still open", { prompt: THAI }), order(29, "still open", { prompt: THAI })]);
      check("sent twice at once: one translation, one order, both keep it", questions.length === 1 && (await orders(29)).length === 1
        && both.every((reply) => reply.body.retrySameRequest === true), both);
      ask([new Error("down")]);
      const neither = await Promise.all([order(30, "still open", { prompt: THAI }), order(30, "still open", { prompt: THAI })]);
      check("sent twice at once while the model is down: both are refused, nothing is ordered", questions.length === 1 && askedFor === ""
        && (await orders(30)).length === 0 && neither.every((reply) => reply.body.error === "picture_words_failed"), neither);
      // Another process took the order in while this one was still asking the model.
      ask([new Error("down")]);
      whileAsked = async () => { await hero.reserveHeroImageForVideo({
        userId: "trial", plan: "PRO", prompt: "x", videoJobId: source.id, sceneIndex: 1, deferVisualBeatLink: true, productSurface: "scene_reroll",
        idempotencyKey: `broll-window:${source.id}:scene:1:request:${requestId(31)}`, pictureWords: ENGLISH,
      }); };
      const taken = await order(31, "still open", { prompt: THAI }).finally(() => { whileAsked = null; });
      check("taken in elsewhere while this one failed: kept, with the words of the order", taken.body.retrySameRequest === true
        && askedFor.includes(ENGLISH) && (await orders(31)).length === 1, taken);

      delete process.env.MANAGED_GEMINI;
      await refused("no key of one's own", 28, THAI, [], 409, "picture_words_key_required");
      process.env.MANAGED_GEMINI = "1";

      // The same for an agent, with its words or with what is said in the window.
      ask([json(ENGLISH)]);
      await agentOrder("still open", { prompt: THAI });
      check("agent: Thai words reach the picture in English", askedFor.includes(ENGLISH) && questions.length === 1, askedFor);
      ask([new Error("down")]);
      const agentRefused = await agentOrder("still open", { prompt: THAI });
      check("agent: the model is down: nothing is ordered", agentRefused.body.ok === false && agentRefused.body.code === "picture_words_failed"
        && agentRefused.order === null && askedFor === "", agentRefused);
      const plain = await prisma.videoJob.create({ data: {
        userId: "trial", projectId: project.id, type: "create", status: "done",
        inputJson: JSON.stringify({ mode: "script" }), outputJson: previewOutput("/api/renders/plain.mp4"),
      } });
      ask([json(ENGLISH)]);
      await agentOrder("still open", { from: plain.id, said: "เช้านี้ลองชงกาแฟเองที่บ้านดูนะคะ" });
      check("agent: a clip without a picture plan: what is said in the window reaches the picture in English",
        askedFor.includes(ENGLISH) && !askedFor.includes(NOTHING) && questions[0]?.includes("ชงกาแฟเองที่บ้าน"), askedFor);
      ask([]);
      await agentOrder("still open");
      check("agent: without words the picture plan of the clip is used, no model is asked", askedFor.includes("barista") && questions.length === 0, askedFor);
      check("no provider was asked", wentOut === 0, wentOut);
    } finally {
      console.error = quiet;
      globalThis.fetch = fetch;
      for (const key of [...Object.keys(settings), "MANAGED_GEMINI", "GEMINI_SERVER_KEY"]) delete process.env[key];
    }
  });

  await section("N) a free picture change takes only files known to be the person's own", async () => {
    const edit = (src: string, extra: Json = {}) => [{ index: 1, src, enabled: true, ...extra }];
    const jobsOf = (projectId: string) => prisma.videoJob.count({ where: { projectId } });
    const ask = async (target: Clip, windowEdits: unknown) => {
      keys += 1;
      return enqueueBrollRerender({
        user: owner, sourceJobId: (await row(target.id)).activeJobId!, windowEdits, idempotencyKey: `own-${keys}`,
      });
    };
    /** The worker's own look at a job that got past the first door. */
    const workerFails = async (target: Clip, windowEdits: unknown) => {
      const job = await prisma.videoJob.create({ data: {
        userId: "owner", projectId: target.id, type: "create", status: "queued",
        inputJson: JSON.stringify({ mode: "broll-rerender", previewMode: true, sourceJobId: (await row(target.id)).activeJobId, windowEdits }),
      } });
      const before = renders;
      const ended = await run(job.id).then(() => "done", (error: Error) => error.message);
      const { errorCode } = await prisma.videoJob.findUniqueOrThrow({ where: { id: job.id } });
      return { ended, errorCode, rendered: renders !== before };
    };

    const target = await clip();
    const other = await clip({ config: { bgVideos: [0, 1, 2, 3].map((index) => ({ src: `/api/stocks/other-${index}.mp4`, start: index * 2, end: (index + 1) * 2, sourceIndex: index })) } });
    const theirs = await aiPicture(target.root.id, 1, { userId: "stranger" });
    const theirClip = "/api/stocks/their-clip.mp4";
    await prisma.videoJob.create({ data: {
      userId: "stranger", projectId: target.id, type: "create", status: "done", inputJson: "{}",
      outputJson: previewOutput("/api/renders/their.mp4", { bgVideos: [{ src: theirClip, start: 0, end: 2 }] }),
    } });
    const unfinished = "/api/stocks/unfinished.mp4";
    await prisma.videoJob.create({ data: {
      userId: "owner", projectId: target.id, type: "create", status: "failed", inputJson: "{}",
      outputJson: previewOutput("/api/renders/unfinished.mp4", { bgVideos: [{ src: unfinished, start: 0, end: 2 }] }),
    } });
    const audio = await prisma.mediaImport.create({ data: {
      userId: "owner", purpose: "voice_audio", source: "upload", status: "ready", resultSrc: "/api/stocks/voice-1.mp4", deadlineAt: new Date(),
    } });
    const wrong: Array<[string, string, Json?]> = [
      ["another person's stock pick", stockSrc("rival", 200)],
      ["another person's upload", (await mediaImport({ userId: "stranger" })).resultSrc!],
      ["another person's AI picture", theirs.src, { imageJobId: theirs.imageJobId, replacementKind: "ai" }],
      ["another person's AI picture without its kind", theirs.src],
      ["a file of another person's render", theirClip],
      ["a file of another project", "/api/stocks/other-1.mp4"],
      ["a file of a render that failed", unfinished],
      ["a whole clip", "/api/renders/base-1.mp4"],
      ["the clip itself, which is no picture in it", `/api/renders/base-${clips - 1}.mp4`],
      ["a file nobody knows", "/api/stocks/nobody.mp4"],
      ["a name that only looks like one in the clip", FIRST_SRC[1].replace("first-b", "first_b")],
      ["a file that was not uploaded as a picture", audio.resultSrc!],
    ];
    const jobs = await jobsOf(target.id);
    for (const [name, src, extra] of wrong) {
      const reply = await ask(target, edit(src, extra));
      check(`${name}: 400 invalid_window_media`, !reply.ok && reply.status === 400 && reply.error === "invalid_window_media"
        && same(reply.windowIndices, [1]) && Boolean(reply.message), reply);
    }
    const mixed = await ask(target, [{ index: 0, src: stockSrc("owner", 201), enabled: true }, { index: 2, src: FIRST_SRC[0], enabled: true }, { index: 3, src: "/api/stocks/nobody.mp4", enabled: true }]);
    check("one of three is enough, and it is named", !mixed.ok && mixed.error === "invalid_window_media" && same(mixed.windowIndices, [3]), mixed);
    check("no job was made for any of them", await jobsOf(target.id) === jobs);
    for (const [name, src, extra] of wrong) {
      const ended = await workerFails(target, edit(src, extra));
      check(`${name}: the worker stops it before the render`, ended.errorCode === "invalid_window_media" && !ended.rendered, ended);
    }
    check("the clip is as it was", (await row(target.id)).activeJobId === target.root.id);

    // An agent's export hears which window it is, and can go on once that one is changed.
    const held = await clip();
    const put = (src: string) => agent(held, (draft) => { draft.windowEdits = [{ index: 2, src, replacementKind: "stock" }] as PendingEditWindowEdit[]; });
    await put(stockSrc("rival", 220));
    const told = await tools.exportVideoTool(owner, held.root.id) as Json;
    check("an agent's export: refused, the window is named", told.code === "invalid_window_media"
      && String(told.message).includes("windowIndex 2") && String(told.next).includes("replace_broll_window"), told);
    await put(stockSrc("owner", 220));
    await agentExport(held);
    check("once it is changed the export goes through", (await presentWindows(held.id))[2]?.src === stockSrc("owner", 220));

    // What people do every day goes through both doors.
    const applied = await aiPicture(other.root.id, 1);
    await prisma.sceneRerollDerivative.update({ where: { src: applied.src }, data: { status: "applied" } });
    const right: Array<[string, () => Promise<Json>, string]> = [
      ["own stock pick", async () => ({ src: stockSrc("owner", 210), replacementKind: "stock" }), stockSrc("owner", 210)],
      ["own upload", async () => ({ src: "/api/stocks/mine.mp4" }), "/api/stocks/mine.mp4"],
      ["own AI picture", async () => ({ ...await aiPicture((await row(target.id)).activeJobId!, 1), replacementKind: "ai" }), ""],
      ["own AI picture that was used in another clip", async () => ({ src: applied.src }), applied.src],
      ["motion scene", async () => ({ src: MOTION_SRC, motionTemplate: MOTION, replacementKind: "motion" }), MOTION_SRC],
      ["the picture of another window", async () => ({ src: FIRST_SRC[3] }), FIRST_SRC[3]],
      ["undo: the picture before", async () => ({ src: "/api/stocks/mine.mp4" }), "/api/stocks/mine.mp4"],
      ["back to the first picture", async () => ({ src: FIRST_SRC[1] }), FIRST_SRC[1]],
      ["switched off", async () => ({ enabled: false }), FIRST_SRC[1]],
    ];
    const mine = await mediaImport();
    await prisma.mediaImport.update({ where: { id: mine.id }, data: { resultSrc: "/api/stocks/mine.mp4" } });
    for (const [name, make, expected] of right) {
      const sent = { enabled: true, ...await make() };
      // Undo: the record of the upload is gone, the clip's earlier render still shows it.
      if (name.startsWith("undo")) await prisma.mediaImport.delete({ where: { id: mine.id } });
      const reply = await ask(target, [{ index: 1, ...sent }]);
      check(`${name}: taken in`, reply.ok, reply);
      if (!reply.ok) continue;
      await run(reply.job.id);
      const shown = (await presentWindows(target.id))[1]?.src;
      check(`${name}: in the clip`, shown === (expected || (sent as Json).src), shown);
    }
  });

  await prisma.$disconnect();
}

main()
  .catch((error) => {
    failed += 1;
    console.error(error);
  })
  .finally(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows keeps the database file open for a moment.
    }
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed === 0 ? 0 : 1);
  });
