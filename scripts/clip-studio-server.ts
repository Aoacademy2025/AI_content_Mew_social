/**
 * The studio's server behind a browser check of the clip pages: the REAL routes for the project, its draft, the first
 * pictures and the jobs, the REAL worker and an AI agent's own way into the draft, on a throwaway database and folder.
 * Stubbed: who is signed in, the stock library, the maker of AI pictures, and the render (every film is the same little
 * one). So what a page saves is what a second browser is given, and what the render is told is in `burns`.
 *
 *   const opening = openHarness({ … });
 *   const studio = await openStudio(opening);     // the working folder is a throwaway one from here on
 *   const clip = await studio.clip({ … });        // one person with one finished clip
 *   await (await opening).open("ready", { answer: clip.answer });
 *
 * Needs `node --conditions=react-server --import tsx`.
 */
import { execFile } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Page } from "puppeteer";
import sharp from "sharp";
import ts from "typescript";
import type { PendingEditDraft } from "../src/lib/mcp/pending-edit-draft";

type Json = Record<string, unknown>;
export type StudioRequest = { method: string; path: string; query: string; body: unknown };
export type StudioAnswer = { status: number; body: unknown };

export type StudioClipOptions = {
  example?: "ayutthaya";
  title?: string;
  /** The lines of the clip, one picture each. */
  lines: string[];
  durationMs: number;
  /** One film the person brought: no pictures, no joints. */
  uploaded?: boolean;
  /** `making`: its first film is not there yet. `none`: nothing was made of it. */
  as?: "making" | "none";
  /** The project's own draft: name, headline, logo, music. */
  draft?: Json;
  /** What is different in the window at each place: an own picture, a scene drawn by code. */
  windows?: Json[];
  /** What the render was told of (`preview.config`), beside the pictures. */
  config?: Json;
  /** What else the preview knows, beside its words: a presenter who can be moved. */
  preview?: Json;
};

const TILES = ["ayutthaya", "coffee-comic", "chaophraya", "tips", "unboxing", "news", "compare", "first-100k", "rainy-chat", "doodle"];
const hex = (seed: number) => seed.toString(16).padStart(16, "0");
/** Two cards a line, as a clip of short cards has. */
const cardsOf = (lines: string[], durationMs: number) => lines.flatMap((line, place) => {
  const words = line.split(" ");
  const from = Math.round(durationMs * place / lines.length);
  const to = Math.round(durationMs * (place + 1) / lines.length);
  const middle = Math.round((from + to) / 2);
  const half = Math.ceil(words.length / 2);
  return words.length < 2
    ? [{ text: line, startMs: from, endMs: to }]
    : [{ text: words.slice(0, half).join(" "), startMs: from, endMs: middle }, { text: words.slice(half).join(" "), startMs: middle, endMs: to }];
});

/** `meanwhile`: whoever still needs the working folder. It is left when that is done.
 *  `charges`: a render goes through the REAL route, which alone decides what is free and what takes minutes. */
export async function openStudio(meanwhile?: Promise<unknown>, { charges = false }: { charges?: boolean } = {}) {
  const ROOT = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "clip-studio-"));
  // Prisma holds the file on Windows until the process has ended: then the folder of the system's own clean-up.
  process.on("exit", () => { try { process.chdir(ROOT); rmSync(dir, { recursive: true, force: true }); } catch { /* still held */ } });
  process.env.DATABASE_URL = `file:${join(dir, "test.db").replaceAll("\\", "/")}`;
  process.env.BRAND_ASSET_ROOT = join(dir, "brand-assets");
  process.env.RENDER_VIA_QUEUE = "1";
  process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT = "1";
  for (const key of Object.keys(process.env)) {
    if (/^(R2_|MEDIA_STORAGE|EDITOR_|MINUTE_QUOTA|CREDITS_LIVE|RENDER_DEPLOY_DRAIN)/.test(key)) delete process.env[key];
  }
  const tables = promisify(execFile)(process.execPath, [join(ROOT, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate", "--accept-data-loss"], { env: process.env });

  const PUBLIC = join(dir, "public");
  for (const folder of ["renders", "stocks", "create"]) mkdirSync(join(PUBLIC, folder), { recursive: true });
  mkdirSync(join(dir, "stocks"));
  for (const tile of TILES) for (const file of ["small.mp4", "small.jpg"]) cpSync(join(ROOT, "public/create", tile, file), join(PUBLIC, "create", tile, file));
  cpSync(join(ROOT, "public/brand"), join(PUBLIC, "brand"), { recursive: true });
  sharp.cache(false); // Windows cannot delete a picture that is still open
  const FILM = join(PUBLIC, "create/doodle/small.mp4");
  await sharp({ create: { width: 400, height: 200, channels: 4, background: "#ff3d1f" } }).png().toFile(join(PUBLIC, "logo.png"));
  const newRender = (name: string) => { cpSync(FILM, join(PUBLIC, "renders", name)); return `/api/renders/${name}`; };
  // The real render takes a sound from its own folders only.
  const voice = charges ? newRender("voice.mp3") : "/voice.mp3";
  /** The server looks for it in one folder, the browser is given it from the other. */
  const newStock = (name: string, tile: string) => {
    for (const folder of [join(dir, "stocks"), join(PUBLIC, "stocks")]) cpSync(join(PUBLIC, "create", tile, "small.mp4"), join(folder, name));
    return `/api/stocks/${name}`;
  };

  // ── The app's own code ──
  const realRequire = createRequire(join(ROOT, "scripts/clip-studio-server.ts"));
  const fromSrc = (path: string) => realRequire(join(ROOT, "src", path));
  const standIn = (path: string, exports: unknown) => {
    const stub = new Module(join(ROOT, "src", path));
    Object.assign(stub, { exports, loaded: true });
    realRequire.cache[join(ROOT, "src", path)] = stub;
  };
  if (charges) {
    // On Windows it is looked for in the working folder, which is a throwaway one by the time it is needed.
    const ffmpeg = (fromSrc("lib/ffmpeg-path") as typeof import("../src/lib/ffmpeg-path")).getFfmpegPath();
    standIn("lib/ffmpeg-path.ts", { getFfmpegPath: () => ffmpeg });
  }
  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const draftLib = fromSrc("lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const { runOrchestrator } = fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator");
  const { recordChargedClip } = fromSrc("lib/clip-charge") as typeof import("../src/lib/clip-charge");
  const { HERO_AI_IMAGE_CREDITS } = fromSrc("lib/credit-costs") as typeof import("../src/lib/credit-costs");

  /** Whoever asks: each clip has its own person. */
  const actor = new AsyncLocalStorage<string>();
  type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  function route(path: string): Record<string, Handler> {
    const compiled = ts.transpileModule(readFileSync(join(ROOT, "src/app/api", path, "route.ts"), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }, fileName: path,
    }).outputText;
    const loaded = { exports: {} as Record<string, Handler> };
    new Function("require", "module", "exports", compiled)((specifier: string) => (specifier.startsWith("@/") ? fromSrc(specifier.slice(2))
      : specifier.startsWith(".") ? fromSrc(join("app/api", path, specifier)) : realRequire(specifier)), loaded, loaded.exports);
    return loaded.exports;
  }
  // Who is signed in, for every module that asks: Clerk itself is not loaded.
  standIn("lib/clerk-auth.ts", { getCurrentUser: async () => prisma.user.findUnique({ where: { id: actor.getStore() ?? "" } }) });
  /** The job the worker is at, as the headers of its own requests say it. */
  const workerIsAt = new AsyncLocalStorage<string>();
  if (charges) {
    process.env.MINUTE_QUOTA = "1";
    standIn("lib/mcp/service-actor.ts", { resolveServiceVideoJobId: async (userId: string) => (actor.getStore() === userId ? workerIsAt.getStore() ?? null : null) });
  }
  const render = charges ? route("videos/render").POST! : null;
  const { decodePipelineResponse } = fromSrc("lib/mcp/pipeline-client") as typeof import("../src/lib/mcp/pipeline-client");
  const routes: [RegExp, Record<string, Handler>][] = [
    [/^\/api\/videos\/broll-window\/generate$/, { GET: route("videos/broll-window/generate").GET! }],
    [/^\/api\/editor-projects\/([^/]+)$/, route("editor-projects/[id]")],
    [/^\/api\/editor-projects\/([^/]+)\/subtitle-draft$/, route("editor-projects/[id]/subtitle-draft")],
    [/^\/api\/editor-projects\/([^/]+)\/pending-edit$/, route("editor-projects/[id]/pending-edit")],
    [/^\/api\/videos\/jobs$/, route("videos/jobs")],
    [/^\/api\/videos\/jobs\/(?!active$)([^/]+)$/, route("videos/jobs/[id]")],
    [/^\/api\/editor-projects$/, route("editor-projects")],
    [/^\/api\/user\/editor-style-presets$/, route("user/editor-style-presets")],
    [/^\/api\/user\/editor-style-presets\/([^/]+)$/, route("user/editor-style-presets/[id]")],
    [/^\/api\/user\/brand-assets$/, route("user/brand-assets")],
    [/^\/api\/user\/brand-assets\/([^/]+)$/, route("user/brand-assets/[id]")],
  ];
  await Promise.all([tables, meanwhile]);
  // From here on files are looked for in the throwaway folder: also those the browser asks for.
  process.chdir(dir);

  // ── The worker, with a render that is done at once ──
  let made = 0;
  /** The last burn each project was made with: what the file is told. */
  const burns = new Map<string, Json[]>();
  /** Whose jobs the worker does not take now. */
  const resting = new Set<string>();
  /** Whose films cannot be made now, and what the machine says about it. */
  const broken = new Map<string, string>();
  async function runJob(id: string, userId: string, projectId: string) {
    const caller = {
      async post(path: string, body: Json) {
        // A picture job with a presenter re-composites the new background for free.
        if (path === "/api/heygen/composite") {
          const videoUrl = newRender(`recomp-${made += 1}.mp4`);
          await recordChargedClip(userId, videoUrl, 0);
          return { videoUrl };
        }
        if (path === "/api/videos/render") {
          if (broken.has(userId)) throw new Error(broken.get(userId));
          const videoUrl = newRender(`out-${made += 1}.mp4`);
          const burn = body.subtitleOverlayConfig as Json | undefined;
          // The file without music lies beside the other one: the job looks for it there.
          if (burn?.dualTikTokExport === true) newRender(`out-${made}-tiktok-nobgm.mp4`);
          if (burn) burns.set(projectId, [...burns.get(projectId) ?? [], structuredClone(burn)]);
          if (render) {
            const request = new Request("https://example.test/api/videos/render", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
            const response = await actor.run(userId, () => workerIsAt.run(id, () => render(request, { params: Promise.resolve({ id: "" }) })));
            const { jobId } = decodePipelineResponse<{ jobId: string }>("POST", path, response.status, await response.text());
            const { reservedMinutes } = await prisma.renderJob.update({ where: { id: jobId }, data: { status: "DONE", videoUrl, startedAt: new Date(), finishedAt: new Date() } });
            if (!burn) await recordChargedClip(userId, videoUrl, reservedMinutes ?? 0);
            return { jobId };
          }
          const row = await prisma.renderJob.create({
            data: {
              userId, parentJobId: body.parentJobId as string, type: burn ? "BURN" : "RENDER", status: "DONE", videoUrl,
              startedAt: new Date(), finishedAt: new Date(),
              payload: JSON.stringify(burn ? { isSubtitleOverlay: true, resolvedSubtitleConfig: burn, watermark: false } : {}),
            },
          });
          if (!burn) await recordChargedClip(userId, videoUrl, 0);
          return { jobId: row.id };
        }
        if (path !== "/api/videos") throw new Error(`the worker posted to ${path}`);
        const video = await prisma.video.create({
          data: {
            userId, projectId, videoUrl: body.videoUrl as string, avatarModel: "none", voiceModel: "test", sceneCount: 1,
            status: "COMPLETED", expiresAt: new Date(Date.now() + 72 * 3_600_000),
          },
        });
        return { id: video.id };
      },
      async patch() { return {}; },
      async get(path: string) {
        if (path === "/api/music") return { tracks: [], userTracks: [] };
        if (!path.startsWith("/api/videos/render-progress")) throw new Error(`the worker asked for ${path}`);
        const row = await prisma.renderJob.findUniqueOrThrow({ where: { id: decodeURIComponent(/jobId=([^&]+)/.exec(path)?.[1] ?? "") } });
        return { progress: 100, videoUrl: row.videoUrl, error: null, stage: "done" };
      },
    };
    await runOrchestrator(id, userId, { caller: caller as never, sleep: async () => {}, refundOneClip: async () => {} } as never);
  }
  let work: Promise<void> = Promise.resolve();
  /** Somebody asked how far a job is: the worker takes the next one. One at a time, as on the server.
   *  `whose`: the next one of this person, whoever else waits. */
  const nudge = (whose?: string) => {
    work = work.then(async () => {
      const job = await prisma.videoJob.findFirst({ where: { status: "queued", userId: whose ?? { notIn: [...resting] } }, orderBy: { createdAt: "asc" } });
      if (!job) return;
      await prisma.videoJob.update({ where: { id: job.id }, data: { status: "processing", startedAt: new Date() } });
      await runJob(job.id, job.userId, job.projectId!);
    }).catch((error: unknown) => console.error("the worker of the check stopped:", error));
  };

  // ── One person with one finished clip ──
  let people = 0;
  await prisma.music.create({ data: { title: "Calm", filename: "calm.mp3" } });

  async function clip({ lines, durationMs, uploaded = false, as, draft, windows: different = [], config = {}, example, preview, title = "แมวขี้เกียจ" }: StudioClipOptions) {
    const userId = `person-${people += 1}`;
    const mine = people;
    await prisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test`, plan: "PRO", minutesLimit: 80 } });
    const captions = cardsOf(lines, durationMs);
    const text = lines.join(" ");
    const seconds = (place: number) => Math.round(durationMs * place / lines.length) / 1_000;
    const windows = uploaded ? [] : lines.map((_, place) => ({
      src: newStock(`stock-${userId}-window-pexels-${hex(9_000 + place)}.mp4`, TILES[place % TILES.length]),
      start: seconds(place), end: seconds(place + 1), sourceIndex: place, clipDuration: 5, keyword: TILES[place % TILES.length], ...different[place],
    }));
    const videoUrl = newRender(`base-${mine}.mp4`);
    if (example) cpSync(join(ROOT, "public/create", example, "small.mp4"), join(PUBLIC, "renders", `base-${mine}.mp4`));
    const project = await prisma.editorProject.create({
      data: { userId, title, ...(draft ? { draftJson: JSON.stringify(draft), draftRevision: 1 } : {}) },
    });
    const preflight = await prisma.contentPreflight.create({
      data: {
        userId, projectId: project.id, narrativeSourceKind: "creator-script", sourceHash: `hash-${mine}`, analyzerVersion: "test",
        contentDomain: "test", suggestedVisualFormatId: "simple-editorial-story", suggestedTreatmentJson: "{}",
      },
    });
    // One beat a picture, as the analysis of a real clip leaves them: no AI picture is offered or put in without.
    for (const { sourceIndex: sequence, keyword } of windows) {
      await prisma.projectVisualBeat.create({
        data: {
          userId, projectId: project.id, preflightId: preflight.id, beatKey: `beat-${sequence}`, sequence, sourceExcerptHash: `${sequence}`,
          beatJson: JSON.stringify({ subject: keyword, action: "resting", setting: "home", emotion: "calm", emphasis: keyword }),
        },
      });
    }
    const root = await prisma.videoJob.create({
      data: {
        userId, projectId: project.id, type: "create", status: "done", finishedAt: new Date(),
        mediaExpiresAt: new Date(Date.now() + 72 * 3_600_000),
        contentPreflightId: preflight.id,
        projectVisualContextJson: JSON.stringify({
          source: "suggested", visualFormatId: "simple-editorial-story", recipeVersion: "simple-editorial-story-v7",
          treatment: "energetic and direct", brandVisualLanguage: null,
        }),
        inputJson: JSON.stringify({ previewMode: true, script: text, mcpHold: true, ...(uploaded ? { mode: "upload" } : {}) }),
        outputJson: JSON.stringify({
          version: 2, mode: "preview", videoUrl,
          preview: {
            captions, fullText: text, audioDurationMs: durationMs,
            // Each word knows its place in the text: cards of another length are cut out of the text there.
            words: captions.map(({ text: word, startMs, endMs }, at) => {
              const startChar = captions.slice(0, at).reduce((from, before) => text.indexOf(before.text, from) + before.text.length, 0);
              const from = text.indexOf(word, startChar);
              return { word, startMs, endMs, startChar: from, endChar: from + word.length };
            }),
            ...(uploaded ? { avatarMode: "direct", avatarVideoUrl: videoUrl } : { voiceUrl: voice }),
            config: { durationInFrames: Math.round(durationMs * 0.03), ...(uploaded ? {} : { voiceFile: voice }), bgVideos: windows, ...config },
            ...preview,
          },
        }),
      },
    });
    // The one paid render of the clip: without it no later file may be handed over.
    await prisma.renderJob.create({
      data: { userId, parentJobId: root.id, type: "RENDER", status: "DONE", payload: "{}", videoUrl, reservedQuota: true, reservedMinutes: 1 },
    });
    await recordChargedClip(userId, videoUrl, 1);
    if (as !== "none") await prisma.editorProject.update({ where: { id: project.id }, data: { activeJobId: root.id, status: "post" } });
    if (as === "making") {
      resting.add(userId);
      await prisma.videoJob.update({ where: { id: root.id }, data: { status: "processing", finishedAt: null, outputJson: null } });
    }

    let files = 0;
    let credits = 40;
    /** AI pictures by the id of their order: the same order is the same picture, paid once. */
    const ordered = new Map<string, Json>();
    const paid: string[] = [];
    /** What the libraries, the upload and the maker of AI pictures answer. */
    async function picture(what: string, body: Json): Promise<StudioAnswer> {
      if (what === "search") {
        return { status: 200, body: { candidates: TILES.map((tile, place) => ({ id: `pexels:${place}`, provider: "pexels", thumb: `/create/${tile}/small.jpg`, videoUrl: `/create/${tile}/small.mp4`, duration: 7, title: `stock ${tile}` })) } };
      }
      if (what === "select") {
        const tile = String(body.videoUrl).split("/")[2]!;
        return { status: 200, body: { src: newStock(`stock-${userId}-window-pexels-${hex(files += 1)}.mp4`, tile), clipDuration: 7 } };
      }
      if (what === "upload") {
        const src = newStock(`broll-upload-${userId}-${files += 1}.mp4`, "tips");
        await prisma.mediaImport.create({
          data: { userId, purpose: "broll_video", source: "upload", status: "ready", resultSrc: src, durationMs: 6_000, deadlineAt: new Date(Date.now() + 600_000) },
        });
        return { status: 200, body: { src, clipDuration: 6, stillImage: false } };
      }
      const order = String(body.requestId);
      if (!ordered.has(order)) {
        const src = newStock(`broll-ai-${userId}-${files += 1}.mp4`, "rainy-chat");
        cpSync(join(PUBLIC, "logo.png"), join(PUBLIC, "renders", `ai-image-${files}.png`));
        const job = await prisma.aiGenerationJob.create({
          data: {
            userId, kind: "image", provider: "runpod", model: "z-image", productSurface: "scene_reroll", status: "completed", chargeState: "settled",
            inputJson: JSON.stringify({ videoJobId: body.videoJobId, sceneIndex: body.sceneIndex }), outputUrl: `/api/renders/ai-image-${files}.png`,
          },
        });
        await prisma.sceneRerollDerivative.create({
          data: { userId, imageJobId: job.id, sourceVideoJobId: String(body.videoJobId), sceneIndex: Number(body.sceneIndex), src },
        });
        paid.push(order);
        credits -= HERO_AI_IMAGE_CREDITS;
        ordered.set(order, { src, imageJobId: job.id, clipDuration: Number(body.durationSec), balanceAfter: credits });
      }
      return { status: 200, body: ordered.get(order)! };
    }

    /** What puts the presenter in another place: the film of it is made elsewhere, and cost nothing. */
    let seat: Json | null = null;
    function presenter(method: string, path: string, body: Json): unknown {
      if (path === "/api/heygen/preview-bg") return { previewUrl: null, seat: { scale: 1, offsetX: 0, offsetY: 40 } };
      if (path.startsWith("/api/avatar-presets/")) return { layout: method === "PUT" ? (seat = body) : seat };
      return path === "/api/heygen/composite" ? { videoUrl: newRender(`placed-${mine}-${files += 1}.mp4`) } : null;
    }

    const plain: Record<string, () => unknown> = {
      "/api/user/me": () => ({
        id: userId, role: "USER", name: "Fixture", plan: "PRO", effectivePlan: "PRO", minuteQuota: true, minutesLimit: 80, minutesUsed: 3,
        newLookAvailable: true, brandLibraryAllowed: true, canUseLogoOverlay: true, internalAiTester: true,
      }),
      "/api/user/video-settings": () => ({ ttsProvider: "gemini", geminiVoiceName: "Kore" }),
      "/api/videos/usage": () => ({
        plan: "PRO", used: 3, limit: 100, remaining: 97,
        resetAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        minutes: { used: 3, limit: 80, remaining: 77 },
      }),
      "/api/credits/balance": () => ({ granted: 0, promotional: 0, purchased: credits, total: credits, reserved: 0, live: true }),
      "/api/music": () => ({ tracks: [{ id: "calm", title: "Calm", filename: "calm.mp3", path: "/music/calm.mp3", url: "/music/calm.mp3" }], userTracks: [] }),
      "/api/thai-loanwords": () => ({ words: [], compounds: [], denylist: [] }),
      "/api/elevenlabs/voices": () => ({ voices: [] }),
      "/api/omnivoice/voices": () => ({ voices: [] }),
    };

    /** The answer of the studio to this person. Null: nobody here knows this address. */
    async function answer({ method, path, query, body }: StudioRequest): Promise<StudioAnswer | null> {
      const what = /^\/api\/videos\/broll-window\/(search|select|upload|generate)$/.exec(path)?.[1];
      if (what && method === "POST") return picture(what, (typeof body === "object" && body ? body : {}) as Json);
      if (path in plain && method === "GET") return { status: 200, body: plain[path]!() };
      const moved = presenter(method, path, (body ?? {}) as Json);
      if (moved) return { status: 200, body: moved };
      for (const [address, handlers] of routes) {
        const found = address.exec(path);
        const handler = found && handlers[method];
        if (!handler) continue;
        const init: RequestInit = { method };
        if (path === "/api/user/brand-assets" && method === "POST") {
          // The bytes of a picture do not survive the way through the harness: this one stands for them.
          const form = new FormData();
          form.append("file", new File([readFileSync(join(PUBLIC, "logo.png"))], "logo.png", { type: "image/png" }));
          form.append("displayName", "logo");
          init.body = form;
        } else if (body !== null && method !== "GET") {
          init.body = JSON.stringify(body);
          init.headers = { "Content-Type": "application/json" };
        }
        if (path.startsWith("/api/videos/jobs/")) await afterwards;
        const response = await actor.run(userId, () => handler(new Request(`https://example.test${path}${query}`, init), { params: Promise.resolve({ id: decodeURIComponent(found[1] ?? "") }) }));
        if (path.startsWith("/api/videos/jobs/")) nudge();
        if (response.headers.get("content-type") === "image/png") return { status: response.status, body: Buffer.from(await response.arrayBuffer()) };
        return { status: response.status, body: await response.json() };
      }
      return null;
    }

    let afterwards: Promise<void> = Promise.resolve();
    const row = () => prisma.editorProject.findUniqueOrThrow({ where: { id: project.id } });
    return {
      id: project.id, userId, root, durationMs, answer, paid,
      row,
      /** What waits in the draft, as it is stored. */
      draft: async () => JSON.parse((await row()).pendingEditJson ?? "null") as PendingEditDraft | null,
      jobs: (type: string) => prisma.videoJob.findMany({ where: { projectId: project.id, type }, orderBy: { createdAt: "asc" } }),
      /** The pictures that are in the clip now. */
      windowsInClip: async () => {
        const base = await prisma.videoJob.findUniqueOrThrow({ where: { id: (await row()).activeJobId! } });
        return (JSON.parse(base.outputJson!) as { preview: { config: { bgVideos: Json[] } } }).preview.config.bgVideos;
      },
      burns: () => burns.get(project.id) ?? [],
      /** An AI agent changes the draft, by the function its tools use. */
      agent: async (edit: (draft: PendingEditDraft) => void) => {
        const done = await draftLib.updatePendingEditDraft(userId, root, (waiting) => { edit(waiting); return { ok: true, draft: waiting }; });
        if (!done.ok) throw new Error(`the agent's change was refused: ${done.code}`);
      },
      /** The same draft after a save of the detailed editor in another browser. */
      elsewhere: async (edit: (draft: PendingEditDraft) => void) => {
        const waiting = JSON.parse((await row()).pendingEditJson!) as PendingEditDraft;
        edit(waiting);
        await prisma.editorProject.update({ where: { id: project.id }, data: { pendingEditJson: JSON.stringify(waiting), pendingEditRevision: { increment: 1 } } });
      },
      stock: (tile: string) => newStock(`stock-${userId}-window-pexels-${hex(files += 1)}.mp4`, tile),
      /** The worker takes no job of this person until `go()`. */
      rest: () => { resting.add(userId); },
      go: () => { resting.delete(userId); nudge(); },
      /** No film can be made of this clip any more: the machine says these words. Null: it can again. */
      breaks: (says: string | null) => { if (says === null) broken.delete(userId); else broken.set(userId, says); },
      /** The same, and `then` has happened too before the page hears that the job is done. */
      goAnd: (then: () => Promise<void>) => {
        resting.delete(userId);
        nudge(userId);
        afterwards = work.then(then);
        return afterwards;
      },
    };
  }

  /** The harness answers `/api/` in JSON only: films and the logo are asked for where it has files. */
  async function serveMedia(page: Page) {
    const wire = await page.createCDPSession();
    wire.on("Fetch.requestPaused", ({ requestId, request }) => {
      const url = request.method !== "GET" ? request.url : request.url.replace(/\/api\/user\/brand-assets\/[^/]+\/image.*/, "/logo.png").replace(/\/api\/(stocks|renders|music)\//, "/$1/");
      void wire.send("Fetch.continueRequest", { requestId, url }).catch(() => { /* the page has gone on */ });
    });
    await wire.send("Fetch.enable", { patterns: ["*/api/stocks/*", "*/api/renders/*", "*/api/music/*", "*/api/user/brand-assets/*/image*"].map((urlPattern) => ({ urlPattern })) });
  }

  return {
    clip, serveMedia, prisma,
    /** The worker has done everything that was asked of it so far. */
    worked: async () => { for (let before; before !== work;) await (before = work); },
  };
}
export type Studio = Awaited<ReturnType<typeof openStudio>>;
export type StudioClip = Awaited<ReturnType<Studio["clip"]>>;
