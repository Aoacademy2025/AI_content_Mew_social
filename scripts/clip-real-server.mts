/**
 * The real server behind the clip pages, for a browser check: the route handlers of `src/app/api` on a throwaway
 * database, the agent's own tools and the worker's own code. Stand-ins: who is signed in, and the render itself (every
 * file is a copy of a sample film; what it was asked to burn is kept). Nothing is asked of the outside.
 *
 *   const [harness, server] = await Promise.all([openHarness({ view }), startRealServer()]);
 *   await server.enter(); // from here on the working folder is the throwaway one
 *   const person = await server.person();
 *   const clip = await server.clip(person);
 *   await harness.open("ready", { answer: server.answers(person), props: { projectId: clip.id } });
 *
 * Run with: node --conditions=react-server --import tsx
 */
import { exec } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ClipSession } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { Answerer, Request as Asked } from "./clip-browser-harness.mts";
import { sampleSession } from "./fixtures/clip-session";

const ROOT = process.cwd();
const TEAM_DOMAIN = "sees-new-look.example.test";
/** "26 ธ.ค." on the page, and always in the future. */
const KEPT_UNTIL = new Date("2099-12-26T05:00:00.000Z");
const LONG_AGO = new Date("2026-12-01T05:00:00.000Z");
const FILM = "public/create/doodle/small.mp4";

type Json = Record<string, unknown>;
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;
export type Reply = { status: number; body: Json };
export type Clip = { id: string; baseJobId: string; userId: string };
export type ClipSetup = {
  /** What the clip looks and sounds like. The usual sample clip when left out. */
  session?: ClipSession;
  /** Its film and pictures are past their date. */
  expired?: boolean;
  /** An agent made it and may still change it before the export (ADR 0064). */
  held?: boolean;
  /** Also a second file, without the music, for TikTok's own sounds. */
  tiktokSound?: boolean;
  status?: "done" | "processing" | "failed" | "canceled";
  /** More fields of the job's output. */
  output?: Json;
};

export async function startRealServer() {
  const dir = mkdtempSync(path.join(tmpdir(), "clip-real-server-"));
  Object.assign(process.env, {
    DATABASE_URL: `file:${path.join(dir, "test.db").replaceAll("\\", "/")}`,
    BRAND_ASSET_ROOT: path.join(dir, "brand-assets"),
    KEY_ENC_SECRET: "test-only-clip-pages",
    RENDER_VIA_QUEUE: "1",
    STUDIO_NEW_LOOK: "team",
    INTERNAL_AI_ALLOWED_DOMAINS: TEAM_DOMAIN,
  });
  for (const key of Object.keys(process.env)) {
    if (/^(R2_|MEDIA_STORAGE|MANAGED_|MINUTE_QUOTA$|CREDITS_LIVE$|RENDER_DEPLOY_DRAIN$|EDITOR_\w+_SERVER_SAVE$|STUDIO_NEW_LOOK_ACCOUNTS$|NEXT_PUBLIC_BROLL_WINDOW_EDIT$|INTERNAL_AI_ALLOWED_EMAILS$)/.test(key)) delete process.env[key];
  }
  const renders = path.join(dir, "public", "renders");
  mkdirSync(renders, { recursive: true });
  mkdirSync(process.env.BRAND_ASSET_ROOT!);

  /** Whatever this process wanted of the outside. The page's own letters are Google's (see the harness). */
  const outside: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (/^fonts\.(googleapis|gstatic)\.com$|^127\.0\.0\.1$|^localhost$/.test(hostname)) return realFetch(input, init);
    outside.push(`${hostname}${pathname}`);
    throw new Error(`this check must not ask ${hostname}`);
  };

  await promisify(exec)("npx prisma db push --skip-generate --accept-data-loss", { env: process.env, cwd: ROOT });

  const who = new AsyncLocalStorage<string>();
  const require = createRequire(path.join(ROOT, "scripts/clip-real-server.mts"));
  const fromSrc = (file: string) => require(path.join(ROOT, "src", file));

  /** Files that the page shows as they lie in `public`. */
  function publish(file: string) {
    const to = path.join(dir, "public", file);
    if (existsSync(to)) return;
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(path.join(ROOT, "public", file), to);
  }
  function publishAll(folder: string) {
    for (const entry of readdirSync(path.join(ROOT, "public", folder), { withFileTypes: true })) {
      const file = path.posix.join(folder, entry.name);
      if (entry.isDirectory()) publishAll(file);
      else if (/\.(jpg|png|svg|webp|mp4)$/.test(entry.name) && statSync(path.join(ROOT, "public", file)).size < 1_000_000) publish(file);
    }
  }

  async function load() {
    const clerk = require.resolve(path.join(ROOT, "src/lib/clerk-auth.ts"));
    const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
    const getCurrentUser = async () => {
      const id = who.getStore();
      return id ? prisma.user.findUnique({ where: { id } }) : null;
    };
    require.cache[clerk] = { id: clerk, filename: clerk, loaded: true, exports: { getCurrentUser } } as never;
    await prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    return {
      prisma,
      NextRequest: (require("next/server") as typeof import("next/server")).NextRequest,
      tools: fromSrc("lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools"),
      runOrchestrator: (fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator")).runOrchestrator,
      failJob: (fromSrc("lib/mcp/video-job") as typeof import("../src/lib/mcp/video-job")).failJob,
      recordChargedClip: (fromSrc("lib/clip-charge") as typeof import("../src/lib/clip-charge")).recordChargedClip,
    };
  }
  let loaded: Awaited<ReturnType<typeof load>>;

  /** The working folder is the throwaway one from here on: the renders and the logos are found from it. */
  async function enter() {
    for (const folder of ["create", "brand"]) publishAll(folder);
    for (const file of ["logo.svg"]) publish(file);
    process.chdir(dir);
    loaded = await load();
  }

  // ── The routes ───────────────────────────────────────────────────────────

  const routes = new Map<string, Record<string, Handler>>();
  /** The handler of an address, as Next finds it: a folder of that name, else one in brackets. */
  function route(address: string): { handlers: Record<string, Handler>; params: Record<string, string> } | null {
    const params: Record<string, string> = {};
    let folder = path.join(ROOT, "src/app/api");
    for (const part of address.split("/").slice(2)) {
      if (existsSync(path.join(folder, part))) { folder = path.join(folder, part); continue; }
      const open = readdirSync(folder).find((name) => /^\[\w+\]$/.test(name));
      if (!open) return null;
      params[open.slice(1, -1)] = decodeURIComponent(part);
      folder = path.join(folder, open);
    }
    const file = path.join(folder, "route.ts");
    if (!existsSync(file)) return null;
    if (!routes.has(file)) routes.set(file, require(file));
    return { handlers: routes.get(file)!, params };
  }
  async function call(userId: string | null, { method, path: address, query = "", body = null }: Pick<Asked, "method" | "path"> & Partial<Asked>): Promise<Reply> {
    const found = route(address);
    const handler = found?.handlers[method];
    if (!handler) return { status: found ? 405 : 404, body: { error: "no such route" } };
    const request = new loaded.NextRequest(`http://127.0.0.1${address}${query}`, {
      method, ...(body === null ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const answer = () => handler(request, { params: Promise.resolve(found!.params) });
    const response = await (userId ? who.run(userId, answer) : who.exit(answer));
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  /** Not part of these pages, and written by them all the time. */
  const FRAME_ONLY = ["/api/telemetry", "/api/updates", "/api/notifications"];
  /** For the browser harness: this person's own server. */
  const answers = (person: { id: string }): Answerer => async (request) => (FRAME_ONLY.includes(request.path) ? null : call(person.id, request));

  // ── Who and what is there ────────────────────────────────────────────────

  let people = 0;
  /** Everybody stands alone: three jobs at once is the limit of one person. `team`: may also change pictures today. */
  async function person({ plan = "PRO", team = true, runsOut = false }: { plan?: "PRO" | "FREE"; team?: boolean; /** The plan came with a coupon and ends in three days. */ runsOut?: boolean } = {}) {
    people += 1;
    const id = `person-${people}`;
    if (!team) process.env.STUDIO_NEW_LOOK_ACCOUNTS = [process.env.STUDIO_NEW_LOOK_ACCOUNTS, id].filter(Boolean).join(",");
    const user = { id, name: "Fixture", email: `${id}@${team ? TEAM_DOMAIN : "example.test"}`, plan, minutesLimit: 80 };
    if (plan === "FREE") return loaded.prisma.user.create({ data: user });
    // A plan nobody pays for ends with the first question about it.
    if (!runsOut) return loaded.prisma.user.create({ data: {
      ...user, stripeSubscriptionId: `sub-${id}`, subStatus: "active", planExpiresAt: KEPT_UNTIL,
      payments: { create: { stripeSessionId: `paid-${id}`, plan, amount: 59_900, status: "PAID" } },
    } });
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
    return loaded.prisma.user.create({ data: { ...user, planExpiresAt: inDays(3), couponRedemptions: { create: {
      outcome: "ACTIVATED", entitlementPlan: "PRO", entitlementStartsAt: inDays(-27), entitlementExpiresAt: inDays(3),
      coupon: { create: { code: `FIXTURE-${people}` } },
    } } } });
  }

  let films = 0;
  function newFilm(name: string) {
    films += 1;
    const file = `${name}-${films}.mp4`;
    copyFileSync(path.join(ROOT, FILM), path.join(renders, file));
    return `/renders/${file}`;
  }

  async function clip(owner: { id: string }, { session = sampleSession(), expired = false, held = false, tiktokSound = false, status = "done", output = {} }: ClipSetup = {}): Promise<Clip> {
    const { prisma } = loaded;
    const { captions, headline, look, name, uploaded, player: { previewConfig }, durationMs, logo } = session;
    const script = session.rows.map(({ text }) => text).join("\n");
    const project = await prisma.editorProject.create({ data: {
      userId: owner.id, title: name, status: "post",
      draftJson: JSON.stringify({
        projectTitle: name, mode: uploaded ? "upload" : "script", script, headlineHook: headline, brandSubtitleDefault: look,
        ...(logo ? { logoOverlay: logo } : {}),
      }),
    } });
    const done = status === "done";
    const videoUrl = done ? newFilm("base") : null;
    const base = await prisma.videoJob.create({ data: {
      userId: owner.id, projectId: project.id, type: "create", status,
      inputJson: JSON.stringify({ previewMode: true, script, ...(held ? { mcpHold: true } : {}) }),
      mediaExpiresAt: done ? expired ? LONG_AGO : KEPT_UNTIL : null,
      finishedAt: done ? new Date() : null,
      outputJson: done ? JSON.stringify({
        version: 2, mode: "preview", videoUrl,
        preview: {
          captions,
          words: captions.map(({ text, startMs, endMs }) => ({ word: text, startMs, endMs })),
          fullText: captions.map(({ text }) => text).join(" "),
          voiceUrl: "/renders/voice.wav", audioDurationMs: durationMs,
          ...(uploaded ? { avatarMode: "direct" } : {}),
          config: {
            durationInFrames: Math.round(durationMs * 30 / 1_000), voiceFile: "/renders/voice.wav",
            ...(tiktokSound ? { dualTikTokExport: true } : {}),
            ...(session.music.baseHasMusic ? { bgmFile: "/music/sample.mp3", bgmVolume: .12 } : {}),
            bgVideos: ((previewConfig as { bgVideos?: Json[] } | null)?.bgVideos ?? []).map((window, sourceIndex) => ({ ...window, sourceIndex, clipDuration: 7 })),
          },
        },
        ...output,
      }) : null,
    } });
    if (videoUrl) {
      // The one paid render of the clip: without it no later file may be handed over.
      await prisma.renderJob.create({ data: {
        userId: owner.id, parentJobId: base.id, type: "RENDER", status: "DONE", payload: "{}", videoUrl, reservedQuota: true, reservedMinutes: 1,
      } });
      await loaded.recordChargedClip(owner.id, videoUrl, 1);
    }
    await prisma.editorProject.update({ where: { id: project.id }, data: { activeJobId: base.id } });
    return { id: project.id, baseJobId: base.id, userId: owner.id };
  }

  /** What the edit page saves, and what another device of the same person does meanwhile. */
  async function save(of: Clip, change: { captions?: Json[]; windows?: { index: number; edit: Json | null }[] } = {}, session = sampleSession()) {
    const { activeJobId, pendingEditRevision } = await loaded.prisma.editorProject.findUniqueOrThrow({ where: { id: of.id } });
    const reply = await call(of.userId, { method: "PUT", path: `/api/editor-projects/${of.id}/subtitle-draft`, body: {
      baseJobId: activeJobId, expectedRevision: pendingEditRevision,
      captions: session.captions, captionOverrides: {}, subtitleConfig: session.look, cardLen: session.cardLen, tailHoldMs: session.tailHoldMs, ...change,
    } });
    if (reply.status !== 200) throw new Error(`the edit of the check was not saved: ${reply.status} ${JSON.stringify(reply.body)}`);
  }

  // ── The worker ───────────────────────────────────────────────────────────

  /** What each file was asked to show, by its address: the burn, or the clip with its new pictures. */
  const burns = new Map<string, Json>();
  const jobsOf = (of: Clip, type?: string) => loaded.prisma.videoJob.findMany({ where: { projectId: of.id, id: { not: of.baseJobId }, type }, orderBy: { createdAt: "asc" } });
  const job = (id: string) => loaded.prisma.videoJob.findUniqueOrThrow({ where: { id } });
  /** The file is asked for as the page asks for it. */
  async function askFor(of: Clip, session = sampleSession()) {
    const { outputJson } = await job(of.baseJobId);
    const { videoUrl } = JSON.parse(outputJson!) as { videoUrl: string };
    const at = (ms: number) => Math.round(ms * .03);
    const reply = await call(of.userId, { method: "POST", path: "/api/videos/jobs", body: {
      mode: "export", sourceJobId: of.baseJobId, idempotencyKey: `asked-${of.id}`, script: "", exportSceneCount: 1, reuseUnchanged: true,
      subtitleOverlayConfig: {
        videoUrl, durationInFrames: at(session.durationMs), voiceFile: "/renders/voice.wav",
        keywordPopups: session.captions.map(({ text, startMs, endMs }) => ({ text, start: at(startMs), end: at(endMs), color: "#FFFFFF", size: 80, topPercent: 82 })),
      },
      editorSnapshot: {
        version: 1, captions: session.captions, originalCaptions: session.captions, captionOverrides: {}, subtitleConfig: session.look,
        cardLen: session.cardLen, tailHoldMs: 0,
      },
    } });
    if (reply.status !== 200) throw new Error(`the file of the check was refused: ${reply.status} ${JSON.stringify(reply.body)}`);
    return job(reply.body.jobId as string);
  }
  /** The film and the pictures of the clip are past their date, its files are not. */
  async function expire(of: Clip) {
    await loaded.prisma.videoJob.updateMany({ where: { projectId: of.id, type: "export" }, data: { mediaExpiresAt: KEPT_UNTIL } });
    await loaded.prisma.videoJob.update({ where: { id: of.baseJobId }, data: { mediaExpiresAt: LONG_AGO } });
  }
  /** The worker has begun and says how far it is. */
  const work = (id: string, progress = 0) => loaded.prisma.videoJob.update({ where: { id }, data: { status: "processing", startedAt: new Date(), progress } });
  /** The worker's own code, on a render that is done at once. */
  async function finish(id: string) {
    const { prisma } = loaded;
    const { userId } = await job(id);
    const caller = {
      async post(address: string, body: Json) {
        if (address === "/api/videos") {
          const video = await prisma.video.create({ data: {
            userId, projectId: body.projectId as string, videoUrl: body.videoUrl as string, avatarModel: "none", voiceModel: "test",
            sceneCount: 1, status: "COMPLETED", expiresAt: KEPT_UNTIL,
          } });
          return { id: video.id };
        }
        if (address !== "/api/videos/render") throw new Error(`unexpected POST ${address}`);
        const overlay = body.subtitleOverlayConfig as Json | undefined;
        const videoUrl = newFilm(overlay ? "file" : "pictures");
        burns.set(videoUrl, structuredClone(overlay ?? body.shortVideoConfig as Json));
        if (overlay?.dualTikTokExport) copyFileSync(path.join(ROOT, FILM), path.join(renders, path.basename(videoUrl, ".mp4") + "-tiktok-nobgm.mp4"));
        const row = await prisma.renderJob.create({ data: {
          userId, parentJobId: body.parentJobId as string, type: overlay ? "BURN" : "RENDER", status: "DONE", videoUrl,
          startedAt: new Date(), finishedAt: new Date(),
          payload: overlay ? JSON.stringify({ isSubtitleOverlay: true, resolvedSubtitleConfig: overlay, watermark: false }) : "{}",
        } });
        if (!overlay) await loaded.recordChargedClip(userId, videoUrl, 0);
        return { jobId: row.id };
      },
      async patch() { return {}; },
      async get(address: string) {
        if (address === "/api/music") return { tracks: [], userTracks: [] };
        if (!address.startsWith("/api/videos/render-progress")) throw new Error(`unexpected GET ${address}`);
        const row = await prisma.renderJob.findUniqueOrThrow({ where: { id: decodeURIComponent(/jobId=([^&]+)/.exec(address)?.[1] ?? "") } });
        return { progress: 100, videoUrl: row.videoUrl, error: null, stage: "done" };
      },
    };
    await work(id);
    await loaded.runOrchestrator(id, userId, { caller: caller as never, sleep: async () => {}, refundOneClip: async () => {} } as never);
    const done = await job(id);
    if (done.status !== "done") throw new Error(`the job of the check ended ${done.status}: ${done.errorMessage ?? ""}`);
    return JSON.parse(done.outputJson!) as Json & { videoUrl: string };
  }
  /** It ends without a file. */
  async function fail(id: string, errorCode: string, message: string) {
    await work(id);
    await loaded.failJob(id, { code: errorCode, message });
  }

  async function stop() {
    await loaded?.prisma.$disconnect();
    process.chdir(ROOT);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows keeps an open file a little longer */ }
  }

  return {
    enter, person, clip, save, answers, call, burns, job, jobsOf, askFor, expire, work, finish, fail, outside, newFilm, publish, stop,
    get prisma() { return loaded.prisma; },
    /** What an AI agent does with the clip, by its own tools. */
    get agent() { return loaded.tools; },
  };
}
