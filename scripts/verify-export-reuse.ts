// verify-export-reuse.ts — pressing Export again does not make the same file a second time
// (plan docs/plans/2026-12-24-finished-clip-and-edit-pages.md, section 2).
//
// A mistake here puts the wrong content in a customer's file, so most of this file is about when a
// finished export must NOT be used again. Everything goes through the REAL jobs route and the REAL
// worker orchestrator on a throwaway database; only the Clerk session and the render are stubbed.
//
//  A) the same content: the older file is the answer, and nothing new is made or changed
//  B) every difference in the content is a normal export
//  C) every doubt about the older file is a normal export
//  D) the logo is compared by its picture, and only for an account that may use one
//  E) A, then B, then A again finds A
//  F) an export that waits or runs, two presses at once, the limit of three jobs
//  G) the draft that waits: cleared at its revision, refused first, picture changes never lost
//  H) only the person's own jobs
//  I) without `reuseUnchanged: true` every answer, row, key and order of checks is today's
//
// Run: node --conditions=react-server --import tsx scripts/verify-export-reuse.ts
//      … --against <commit>   also runs section I on that commit's route and enqueue code, and
//                             compares answers, rows and the SQL behind them one by one.

import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import ts from "typescript";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "export-reuse-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db").replaceAll("\\", "/")}`;
process.env.BRAND_ASSET_ROOT = join(dir, "brand-assets");
process.env.RENDER_VIA_QUEUE = "1";
for (const key of ["MINUTE_QUOTA", "CREDITS_LIVE", "RENDER_DEPLOY_DRAIN", "EDITOR_SUBTITLE_SERVER_SAVE"]) delete process.env[key];
for (const key of Object.keys(process.env)) if (/^(R2_|MEDIA_STORAGE)/.test(key)) delete process.env[key];
execSync("npx prisma db push --skip-generate --accept-data-loss", { stdio: "ignore", env: process.env });
// The renders folder and the logo copies are found from the working folder.
const RENDERS = join(dir, "public", "renders");
mkdirSync(RENDERS, { recursive: true });
sharp.cache(false); // Windows cannot delete a picture that is still open
process.chdir(dir);

const started = Date.now();
const only = process.argv.indexOf("--only");
/** `--only A,F` runs those sections (while working on them); every section stands on its own. */
const ONLY = only === -1 ? null : (process.argv[only + 1] ?? "").split(",");
let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail: unknown = "") {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); return; }
  failed += 1;
  const text = typeof detail === "string" ? detail : JSON.stringify(detail);
  console.error(`  FAIL  ${name}${text ? `\n        ${text.slice(0, 1_500)}` : ""}`);
}
async function section(name: string, body: () => Promise<void>) {
  if (ONLY && !ONLY.includes(name.split(")")[0]!)) return;
  const begun = Date.now();
  console.log(name);
  try {
    await body();
    console.log(`  (${((Date.now() - begun) / 1_000).toFixed(1)} s)`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${name} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  }
}

type Json = Record<string, unknown>;
type Reply = { status: number; text: string; body: Json };
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const HOUR = 3_600_000;

const STYLE = {
  preset: "stroke", effect: "pop", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 80,
  textColor: "#FFFFFF", accentColor: "#FFE500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82,
};
const CAPTIONS = [
  { text: "สวัสดีค่ะ", startMs: 0, endMs: 1_000 },
  { text: "วันนี้มาดูครีมกันแดด", startMs: 1_000, endMs: 2_500 },
];
const HEADLINE = {
  enabled: true, headline: "พาดหัว", subheadline: "", preset: "black-highlight", durationMs: 3_000, verticalPos: 20,
};
const STALE_COPY = "คลิปนี้ถูกแก้จากที่อื่นระหว่างที่คุณกำลังแก้ กรุณาตรวจฉบับล่าสุดแล้วลองใหม่";

async function main() {
  const { PrismaClient } = createRequire(join(ROOT, "package.json"))("@prisma/client") as typeof import("@prisma/client");
  const sql: string[] = [];
  const logged = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  logged.$on("query", (event) => {
    // The connection pool's own ping, sent whenever it likes.
    if (event.query !== "SELECT 1") sql.push(event.query);
  });
  /** How far a job is gets written without anybody waiting for it: on a slow machine after the job is done. */
  const writing = new Set<Promise<unknown>>();
  (globalThis as unknown as { prisma: unknown }).prisma = logged.$extends({
    query: { videoJob: { update({ args, query }) {
      const write = query(args);
      writing.add(write);
      const written = () => { writing.delete(write); };
      write.then(written, written);
      return write;
    } } },
  });
  let marks = 0;
  /** Waits for the events of all queries so far: they come after the answers, on a busy machine a good while after. */
  async function allLogged(): Promise<void> {
    const mark = `SELECT 'mark-${marks += 1}'`;
    await logged.$queryRawUnsafe(mark);
    const until = Date.now() + 10_000;
    while (!sql.includes(mark)) {
      if (Date.now() > until) throw new Error("the query log is silent");
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    sql.splice(sql.indexOf(mark), 1);
  }

  const realRequire = createRequire(join(ROOT, "scripts/verify-export-reuse.ts"));
  const fromSrc = (path: string) => realRequire(join(ROOT, "src", path));
  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const { runOrchestrator } = fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator");
  const { saveBrandAsset, getBrandAssetPath } = fromSrc("lib/brand-assets.server") as typeof import("../src/lib/brand-assets.server");
  const { writeLoanwordStore } = fromSrc("lib/thai-loanwords-runtime") as typeof import("../src/lib/thai-loanwords-runtime");

  let actorId = "owner";
  type Post = (request: Request) => Promise<Response>;
  /** One module of the app from its source text, with the Clerk session stubbed. */
  function load(source: string, fileName: string, replaced: Record<string, unknown> = {}): Json {
    const compiled = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
      fileName,
    }).outputText;
    const loaded = { exports: {} as Json };
    new Function("require", "module", "exports", compiled)((specifier: string) => {
      if (specifier in replaced) return replaced[specifier];
      if (specifier === "@/lib/clerk-auth") {
        return { getCurrentUser: async () => prisma.user.findUnique({ where: { id: actorId } }) };
      }
      return specifier.startsWith("@/") ? fromSrc(specifier.slice(2)) : realRequire(specifier);
    }, loaded, loaded.exports);
    return loaded.exports;
  }
  const ROUTE = "src/app/api/videos/jobs/route.ts";
  const ENQUEUE = "src/lib/editor-export-enqueue.ts";
  const currentPost = load(readFileSync(join(ROOT, ROUTE), "utf8"), ROUTE).POST as Post;

  async function post(body: unknown, route: Post = currentPost): Promise<Reply> {
    const response = await route(new Request("https://example.test/api/videos/jobs", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }));
    const text = await response.text();
    return { status: response.status, text, body: JSON.parse(text) as Json };
  }

  console.log(`modules loaded after ${((Date.now() - started) / 1_000).toFixed(1)} s`);
  // ── fixtures ──
  for (const [id, plan] of [["owner", "PRO"], ["stranger", "PRO"], ["free", "FREE"]] as const) {
    await prisma.user.create({ data: { id, name: id, email: `${id}@example.test`, plan } });
  }
  for (const filename of ["calm.mp3", "happy.mp3"]) await prisma.music.create({ data: { title: filename, filename } });

  let seq = 0;
  const previewOutput = (videoUrl: string) => JSON.stringify({
    version: 2, mode: "preview", videoUrl,
    preview: {
      captions: CAPTIONS,
      words: [{ word: "สวัสดีค่ะ", startMs: 0, endMs: 1_000, startChar: 0, endChar: 9 }],
      fullText: "สวัสดีค่ะ วันนี้มาดูครีมกันแดด",
      voiceUrl: "/api/renders/voice.wav",
      audioDurationMs: 2_500,
      config: {
        durationInFrames: 75, voiceFile: "/api/renders/voice.wav",
        bgVideos: [
          { src: "/api/stocks/a.mp4", start: 0, end: 1.25, sourceIndex: 0, clipDuration: 5 },
          { src: "/api/stocks/b.mp4", start: 1.25, end: 2.5, sourceIndex: 1, clipDuration: 5 },
        ],
      },
    },
  });
  type Clip = { id: string; base: string; baseUrl: string; userId: string };
  async function clip(userId = "owner"): Promise<Clip> {
    seq += 1;
    const project = await prisma.editorProject.create({ data: { userId } });
    const baseUrl = `/api/renders/base-${seq}.mp4`;
    const base = await prisma.videoJob.create({
      data: {
        userId, projectId: project.id, type: "create", status: "done",
        inputJson: JSON.stringify({ previewMode: true }), outputJson: previewOutput(baseUrl),
      },
    });
    await prisma.editorProject.update({ where: { id: project.id }, data: { activeJobId: base.id } });
    return { id: project.id, base: base.id, baseUrl, userId };
  }
  /** What the page sends: the burn config it built plus the editor's own state. */
  function request(of: Clip, change: { captions?: typeof CAPTIONS; overlay?: Json; snapshot?: Json; body?: Json } = {}): Json {
    const captions = change.captions ?? CAPTIONS;
    seq += 1;
    return {
      mode: "export", sourceJobId: of.base, idempotencyKey: `press-${seq}`, script: "สคริปต์", exportSceneCount: 2,
      reuseUnchanged: true,
      subtitleOverlayConfig: {
        videoUrl: of.baseUrl, durationInFrames: 75, voiceFile: "/api/renders/voice.wav",
        keywordPopups: captions.map((caption) => ({
          text: caption.text, start: Math.round(caption.startMs * 0.03), end: Math.round(caption.endMs * 0.03),
          color: "#FFFFFF", size: 80, topPercent: 82,
        })),
        ...change.overlay,
      },
      editorSnapshot: {
        version: 1, captions, originalCaptions: CAPTIONS, captionOverrides: {}, subtitleConfig: STYLE,
        cardLen: "sentence", tailHoldMs: 0, ...change.snapshot,
      },
      ...change.body,
    };
  }
  const saying = (text: string) => [{ ...CAPTIONS[0]!, text }, CAPTIONS[1]!];

  // ── a stub render: every burn is done at once, with the row the render route would have stored ──
  type Burn = { dropMusic?: boolean; payload?: string };
  let renders = 0;
  async function finish(jobId: string, burn: Burn = {}) {
    const { userId } = await prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
    const caller = {
      async post(path: string, body: Json) {
        if (path === "/api/videos/render") {
          renders += 1;
          const videoUrl = `/api/renders/out-${renders}.mp4`;
          const overlay = structuredClone(body.subtitleOverlayConfig) as Json & { audioMix?: Json };
          if (burn.dropMusic) { delete overlay.bgmFile; if (overlay.audioMix) delete overlay.audioMix.bgmFile; }
          const { plan } = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
          const row = await prisma.renderJob.create({
            data: {
              userId, parentJobId: body.parentJobId as string, type: "BURN", status: "DONE", videoUrl,
              startedAt: new Date(), finishedAt: new Date(),
              payload: burn.payload ?? JSON.stringify({ isSubtitleOverlay: true, resolvedSubtitleConfig: overlay, watermark: plan === "FREE" }),
            },
          });
          writeFileSync(join(RENDERS, `out-${renders}.mp4`), `file ${renders}`);
          return { jobId: row.id };
        }
        if (path === "/api/videos") {
          const video = await prisma.video.create({
            data: {
              userId, projectId: body.projectId as string, videoUrl: body.videoUrl as string, avatarModel: "none",
              voiceModel: "test", sceneCount: 1, status: "COMPLETED", expiresAt: new Date(Date.now() + 72 * HOUR),
            },
          });
          return { id: video.id };
        }
        throw new Error(`unexpected POST ${path}`);
      },
      async patch() { return {}; },
      async get(path: string) {
        if (!path.startsWith("/api/videos/render-progress")) throw new Error(`unexpected GET ${path}`);
        const id = decodeURIComponent(/jobId=([^&]+)/.exec(path)?.[1] ?? "");
        const row = await prisma.renderJob.findUniqueOrThrow({ where: { id } });
        return { progress: 100, videoUrl: row.videoUrl, error: null, stage: "done" };
      },
    };
    await prisma.videoJob.update({ where: { id: jobId }, data: { status: "processing", startedAt: new Date() } });
    await runOrchestrator(jobId, userId, { caller: caller as never, sleep: async () => {}, refundOneClip: async () => {} } as never);
    while (writing.size) await Promise.allSettled([...writing]);
    const done = await prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
    if (done.status !== "done") throw new Error(`fixture export ended ${done.status}: ${done.errorMessage ?? ""}`);
    return done;
  }
  const jobRow = (id: string) => prisma.videoJob.findUniqueOrThrow({ where: { id } });
  const projectRow = (id: string) => prisma.editorProject.findUniqueOrThrow({ where: { id } });
  const exportsOf = (of: Clip) => prisma.videoJob.count({ where: { projectId: of.id, type: "export" } });
  const isNew = (reply: Reply) => reply.status === 200 && reply.body.reused === undefined && reply.body.status === "queued";
  const isReuseOf = (reply: Reply, jobId: string) =>
    reply.status === 200 && reply.body.reused === true && reply.body.jobId === jobId;
  /** Press Export and let the file be made. */
  async function made(body: Json, burn?: Burn): Promise<string> {
    const reply = await post(body);
    if (!isNew(reply)) throw new Error(`fixture: expected a new export, got ${reply.status} ${reply.text}`);
    await finish(reply.body.jobId as string, burn);
    return reply.body.jobId as string;
  }
  const settleAll = () => prisma.videoJob.updateMany({
    where: { status: { in: ["queued", "processing"] } }, data: { status: "canceled" },
  });

  await section("A) the same content twice: one file, and nothing new", async () => {
    const one = await clip();
    const first = await post(request(one));
    check("the first press makes an export", isNew(first), first.text);
    const id = first.body.jobId as string;
    await finish(id);
    const everything = async () => JSON.stringify({
      jobs: await prisma.videoJob.findMany({ orderBy: { id: "asc" } }),
      renders: await prisma.renderJob.count(), videos: await prisma.video.findMany({ orderBy: { id: "asc" } }),
      user: await prisma.user.findUnique({ where: { id: "owner" } }),
      charged: await prisma.chargedClip.count(), ledger: await prisma.creditLedger.count(),
      files: readdirSync(RENDERS).sort(),
    });
    const before = await everything();
    const again = request(one);
    const second = await post(again);
    check("the second press is answered with that job", isReuseOf(second, id) && second.body.status === "done", second.text);
    check("no new job, video, render, count or file, and the old ones are untouched", before === await everything());
    const project = await projectRow(one.id);
    check("the project still shows that file", project.activeExportJobId === id && project.status === "exported"
      && project.latestVideoId === (await jobRow(id)).videoId);

    const { fingerprintVideoJobRequest } = fromSrc("lib/video-job-idempotency") as typeof import("../src/lib/video-job-idempotency");
    check("the answer carries the key of THIS press", second.body.idempotencyKey === again.idempotencyKey, second.text);
    check("a new export under the flag answers with the key of the press too",
      typeof first.body.idempotencyKey === "string" && (first.body.idempotencyKey as string).startsWith("press-"));
    check("and is stored under a key the server made",
      (await jobRow(id)).idempotencyKey?.startsWith(`export-reuse:${one.base}:`) === true, (await jobRow(id)).idempotencyKey);

    const other = request(one, { body: { script: "ข้อความอื่น", exportSceneCount: 9 } });
    const third = await post(other);
    check("the script text and scene count of the Gallery card are not in the file", isReuseOf(third, id), third.text);
    check("and that answer has the fingerprint of its own request, not the older job's",
      third.body.idempotencyFingerprint === await fingerprintVideoJobRequest("export", other)
      && third.body.idempotencyFingerprint !== (await jobRow(id)).idempotencyFingerprint, third.text);
    const shuffled = request(one);
    shuffled.subtitleOverlayConfig = Object.fromEntries(Object.entries(shuffled.subtitleOverlayConfig as Json).reverse());
    check("the order of the fields says nothing", isReuseOf(await post(shuffled), id));

    const old = await clip();
    const oldId = await made(request(old, { body: { reuseUnchanged: undefined } }));
    check("an export made without the flag (the old pages) is found as well", isReuseOf(await post(request(old)), oldId));
  });

  await section("B) every difference in the content is a normal export", async () => {
    const one = await clip();
    const id = await made(request(one, { overlay: { headlineHook: HEADLINE }, body: { backgroundMusic: { track: "/music/calm.mp3", volume: 0.2, ducking: true } } }));
    const music = (change: Json = {}) => ({ backgroundMusic: { track: "/music/calm.mp3", volume: 0.2, ducking: true, ...change } });
    const base = { overlay: { headlineHook: HEADLINE }, body: music() };
    check("fixture: the same request finds it", isReuseOf(await post(request(one, base)), id));
    const moved = [{ ...CAPTIONS[0]!, endMs: 900 }, CAPTIONS[1]!];
    const differences: Array<[string, Parameters<typeof request>[1]]> = [
      ["one changed letter", { ...base, captions: saying("สวัสดีคะ") }],
      ["a card time", { ...base, captions: moved }],
      ["a card time in the burn config only", { ...base, overlay: { ...base.overlay, keywordPopups: (request(one, { captions: moved }).subtitleOverlayConfig as Json).keywordPopups } }],
      ["a card colour", { ...base, snapshot: { captionOverrides: { 0: { textColor: "#38BDF8" } } } }],
      ["the style", { ...base, snapshot: { subtitleConfig: { ...STYLE, fontSize: 72 } } }],
      ["the headline", { ...base, overlay: { headlineHook: { ...HEADLINE, headline: "พาดหัวใหม่" } } }],
      ["no headline", { body: music() }],
      ["other music", { ...base, body: music({ track: "/music/happy.mp3" }) }],
      ["the music volume", { ...base, body: music({ volume: 0.3 }) }],
      ["ducking off", { ...base, body: music({ ducking: false }) }],
      ["music off", { ...base, body: music({ track: null }) }],
      ["the base video's own music", { overlay: base.overlay }],
      ["the tail hold", { ...base, overlay: { ...base.overlay, tailHoldFrames: 15, durationInFrames: 90 }, snapshot: { tailHoldMs: 500 } }],
      ["sound effects", { ...base, overlay: { ...base.overlay, sfxMode: "subtle", sfxCues: [{ atMs: 0, kind: "pop" }] } }],
      ["a transition", { ...base, overlay: { ...base.overlay, transition: "fade" } }],
      ["the base video", { ...base, overlay: { ...base.overlay, videoUrl: "/api/renders/other-base.mp4" } }],
      ["captions in the later look", { ...base, overlay: { ...base.overlay, look: 2 }, snapshot: { subtitleConfig: { ...STYLE, look: 2 } } }],
      ["captions in the later look, in the burn config only", { ...base, overlay: { ...base.overlay, look: 2 } }],
      ["a title in the later look", { ...base, overlay: { headlineHook: { ...HEADLINE, look: 2 } } }],
      ["a field nobody knows", { ...base, overlay: { ...base.overlay, somethingNew: 1 } }],
      ["a second file for TikTok", { ...base, overlay: { ...base.overlay, dualTikTokExport: true } }],
    ];
    for (const [name, change] of differences) {
      const reply = await post(request(one, change));
      check(`${name}: a new export`, isNew(reply), reply.text);
      await settleAll();
    }
    check("fixture: the first content still finds its file", isReuseOf(await post(request(one, base)), id));

    const again = await prisma.videoJob.create({
      data: {
        userId: "owner", projectId: one.id, type: "create", status: "done",
        inputJson: JSON.stringify({ previewMode: true }), outputJson: (await jobRow(one.base)).outputJson,
      },
    });
    await prisma.editorProject.update({ where: { id: one.id }, data: { activeJobId: again.id } });
    const rebased = await post(request({ ...one, base: again.id }, base));
    check("the base rendered again, with everything else equal: a new export", isNew(rebased), rebased.text);
    await settleAll();

    const preview = await clip();
    const previewId = await made(request(preview));
    const output = JSON.parse((await jobRow(preview.base)).outputJson!) as { preview: { audioDurationMs: number } };
    output.preview.audioDurationMs = 2_400;
    await prisma.videoJob.update({ where: { id: preview.base }, data: { outputJson: JSON.stringify(output) } });
    const changed = await post(request(preview));
    check("the source render's own data changed since: a new export", isNew(changed) && changed.body.jobId !== previewId, changed.text);
    await settleAll();

    const bare = await clip();
    const noState = request(bare, { body: { editorSnapshot: undefined } });
    const first = await post(noState);
    check("a request without the editor's state: a normal export under its own key",
      isNew(first) && (await jobRow(first.body.jobId as string)).idempotencyKey === noState.idempotencyKey, first.text);
    await finish(first.body.jobId as string);
    check("twice, as the content cannot be compared", isNew(await post(request(bare, { body: { editorSnapshot: undefined } }))));
    await settleAll();
  });

  await section("C) every doubt about the older file is a normal export", async () => {
    const soon = () => new Date(Date.now() + 0.5 * HOUR);
    const later = () => new Date(Date.now() + 1.5 * HOUR);
    const output = async (id: string) => JSON.parse((await jobRow(id)).outputJson!) as Json & { videoUrl: string };
    const file = async (id: string) => join(RENDERS, (await output(id)).videoUrl.split("/").pop()!);
    const input = async (id: string, change: (value: Json) => void) => {
      const value = JSON.parse((await jobRow(id)).inputJson) as Json;
      change(value);
      await prisma.videoJob.update({ where: { id }, data: { inputJson: JSON.stringify(value) } });
    };
    const burnPayload = async (id: string, change: (value: Json) => void) => {
      const row = await prisma.renderJob.findFirstOrThrow({ where: { parentJobId: id } });
      const value = JSON.parse(row.payload) as Json;
      change(value);
      await prisma.renderJob.update({ where: { id: row.id }, data: { payload: JSON.stringify(value) } });
    };
    const doubts: Array<[string, (id: string) => Promise<unknown>]> = [
      ["the file is deleted", async (id) => rmSync(await file(id))],
      ["the file is empty", async (id) => writeFileSync(await file(id), "")],
      ["it expires within the hour", (id) => prisma.videoJob.update({ where: { id }, data: { mediaExpiresAt: soon() } })],
      ["nobody knows when it expires", (id) => prisma.videoJob.update({ where: { id }, data: { mediaExpiresAt: null } })],
      ["its Gallery video expires within the hour", async (id) => prisma.video.update({ where: { id: (await jobRow(id)).videoId! }, data: { expiresAt: soon() } })],
      ["the person deleted its Gallery video", async (id) => prisma.video.delete({ where: { id: (await jobRow(id)).videoId! } })],
      ["its Gallery video shows another file", async (id) => prisma.video.update({ where: { id: (await jobRow(id)).videoId! }, data: { videoUrl: "/api/renders/other.mp4" } })],
      ["the job was pointed at another file afterwards", async (id) => {
        writeFileSync(join(RENDERS, "swapped.mp4"), "another file");
        await prisma.video.update({ where: { id: (await jobRow(id)).videoId! }, data: { videoUrl: "/api/renders/swapped.mp4" } });
        await prisma.videoJob.update({ where: { id }, data: { outputJson: JSON.stringify({ ...await output(id), videoUrl: "/api/renders/swapped.mp4" }) } });
      }],
      ["its file is not on our server", async (id) => {
        const videoUrl = "https://example.test/out.mp4";
        await prisma.video.update({ where: { id: (await jobRow(id)).videoId! }, data: { videoUrl } });
        await prisma.renderJob.updateMany({ where: { parentJobId: id }, data: { videoUrl } });
        await prisma.videoJob.update({ where: { id }, data: { outputJson: JSON.stringify({ ...await output(id), videoUrl }) } });
      }],
      ["the older job cannot be read", (id) => prisma.videoJob.update({ where: { id }, data: { inputJson: `{"sourceJobId":"${id}` } })],
      ["its result cannot be read", (id) => prisma.videoJob.update({ where: { id }, data: { outputJson: "{" } })],
      ["the older job holds a field nobody knows", (id) => input(id, (value) => { value.dualTikTokExport = true; })],
      ["the older job has no editor state", (id) => input(id, (value) => { delete value.editSnapshot; })],
      ["the render's row is gone", (id) => prisma.renderJob.deleteMany({ where: { parentJobId: id } })],
      ["the render's data cannot be read", (id) => prisma.renderJob.updateMany({ where: { parentJobId: id }, data: { payload: "{" } })],
      ["nobody knows if it has our mark", (id) => burnPayload(id, (value) => { delete value.watermark; })],
      ["it has our mark and the account pays now", (id) => burnPayload(id, (value) => { value.watermark = true; })],
      ["it was burned more than three days ago", (id) => prisma.renderJob.updateMany({ where: { parentJobId: id }, data: { createdAt: new Date(Date.now() - 72 * HOUR) } })],
      ["it failed", (id) => prisma.videoJob.update({ where: { id }, data: { status: "failed" } })],
      ["it was canceled", (id) => prisma.videoJob.update({ where: { id }, data: { status: "canceled" } })],
    ];
    for (const [name, spoil] of doubts) {
      const one = await clip();
      const id = await made(request(one));
      await spoil(id);
      const reply = await post(request(one));
      check(`${name}: a new export`, isNew(reply) && reply.body.jobId !== id, reply.text);
      if (!isNew(reply)) continue;
      await finish(reply.body.jobId as string);
      check(`${name}: and the next press finds the new file`, isReuseOf(await post(request(one)), reply.body.jobId as string));
    }
    const fine = await clip();
    const fineId = await made(request(fine));
    await prisma.videoJob.update({ where: { id: fineId }, data: { mediaExpiresAt: later() } });
    await prisma.video.update({ where: { id: (await jobRow(fineId)).videoId! }, data: { expiresAt: later() } });
    check("a file with more than an hour left is used", isReuseOf(await post(request(fine)), fineId));
    await prisma.renderJob.updateMany({ where: { parentJobId: fineId }, data: { createdAt: new Date(Date.now() - 71 * HOUR) } });
    check("a file burned almost three days ago is used", isReuseOf(await post(request(fine)), fineId));

    const music = { body: { backgroundMusic: { track: "/music/calm.mp3", volume: 0.2, ducking: false } } };
    const silent = await clip();
    await made(request(silent, music), { dropMusic: true });
    check("the render had to leave the music out: a new export", isNew(await post(request(silent, music))));
    await settleAll();
    const ownMusic = { overlay: { bgmFile: "/music/calm.mp3", bgmVolume: 0.2 } };
    await made(request(silent, ownMusic), { dropMusic: true });
    check("the same for music in the burn config", isNew(await post(request(silent, ownMusic))));
    await settleAll();

    const twin = await clip();
    const twinId = await made(request(twin, { overlay: { dualTikTokExport: true } }));
    check("a second file for TikTok was asked for and is not there: a new export",
      isNew(await post(request(twin, { overlay: { dualTikTokExport: true } }))));
    await settleAll();
    const main = (await output(twinId)).videoUrl;
    writeFileSync(join(RENDERS, "sound.mp4"), "second file");
    await prisma.videoJob.update({ where: { id: twinId }, data: { outputJson: JSON.stringify({ ...await output(twinId), tiktokSoundVideoUrl: "/api/renders/sound.mp4" }) } });
    check("fixture: the first file is still there", main.startsWith("/api/renders/out-"));
    check("with both files there it is used", isReuseOf(await post(request(twin, { overlay: { dualTikTokExport: true } })), twinId));

    const marked = await clip("free");
    actorId = "free";
    const markedId = await made(request(marked));
    check("a free account gets its own marked file again", isReuseOf(await post(request(marked)), markedId));
    await prisma.user.update({ where: { id: "free" }, data: { plan: "PRO" } });
    check("the same account on a paid plan: a new export without the mark", isNew(await post(request(marked))));
    await prisma.user.update({ where: { id: "free" }, data: { plan: "FREE" } });
    await settleAll();
    actorId = "owner";
  });

  await section("C2) the Thai word list that decides where a line breaks", async () => {
    const words = (list: string[], minutesAgo: number) => writeLoanwordStore({ words: list, denylist: [] }).then(() =>
      prisma.$executeRaw`UPDATE SiteConfig SET updatedAt = ${new Date(Date.now() - minutesAgo * 60_000)} WHERE key = 'thaiLoanwordsAuto'`);
    await words(["เดิม"], 60);
    const one = await clip();
    const id = await made(request(one));
    check("the list is as it was: the file is used", isReuseOf(await post(request(one)), id));
    await words(["เดิม", "คนละเรื่อง"], 0);
    check("a new word that is not in this clip: the file is used", isReuseOf(await post(request(one)), id));
    await words(["เดิม", "สวัสดีค่ะวันนี้"], 0);
    check("a new word that only two texts together would make: the file is used", isReuseOf(await post(request(one)), id));
    await words(["เดิม", "ครีมกันแดด"], 0);
    const other = await post(request(one));
    check("a new word that is in this clip: a new export", isNew(other), other.text);
    await finish(other.body.jobId as string);
    check("made just after the list changed, it may have used the old list: a new export",
      isNew(await post(request(one))));
    await settleAll();
    await prisma.siteConfig.deleteMany({ where: { key: "thaiLoanwordsAuto" } });
  });

  await section("C3) a request longer than any clip is not compared, and a key of the server is not taken", async () => {
    const one = await clip();
    const long = (chars: number) => ({ overlay: { note: "ก".repeat(chars) } });
    const id = await made(request(one, long(200_000)));
    check("a very long clip: the file is used", isReuseOf(await post(request(one, long(200_000))), id));
    const first = await post(request(one, long(300_000)));
    check("longer than that: a normal export, under the page's own key", isNew(first)
      && !(await jobRow(first.body.jobId as string)).idempotencyKey!.startsWith("export-reuse:"), first.text);
    await finish(first.body.jobId as string);
    check("the same again: made again", isNew(await post(request(one, long(300_000)))));
    await settleAll();
    const claimed = await post({ ...request(one), idempotencyKey: "export-reuse:x:0" });
    check("a page cannot take a key of the server", claimed.status === 409 && claimed.body.error === "idempotency_conflict", claimed.text);
  });

  await section("D) the logo is compared by its picture", async () => {
    const picture = async (color: string) => new File(
      [new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 4, background: color } }).png().toBuffer())],
      "logo.png", { type: "image/png" },
    );
    const upload = async (color: string) => (await saveBrandAsset({ userId: "owner", plan: "PRO", file: await picture(color) })).id;
    const red = await upload("#ff0000");
    const withLogo = (assetId: string, change: Json = {}) =>
      ({ overlay: { logoOverlay: { enabled: true, assetId, position: "top-right", sizePct: 15, opacity: 0.9, ...change } } });
    const one = await clip();
    const id = await made(request(one, withLogo(red)));
    const copies = () => readdirSync(RENDERS).filter((name) => name.startsWith("logo-snapshot-")).length;
    const before = copies();
    check("the same logo twice: the file is used", isReuseOf(await post(request(one, withLogo(red))), id));
    check("and no copy of the logo is left behind", copies() === before);
    check("the same picture uploaded again: the file is used", isReuseOf(await post(request(one, withLogo(await upload("#ff0000")))), id));
    for (const [name, change] of [
      ["another picture with the same file name", withLogo(await upload("#0000ff"))],
      ["another place", withLogo(red, { position: "top-left" })],
      ["another size", withLogo(red, { sizePct: 20 })],
      ["another opacity", withLogo(red, { opacity: 0.5 })],
      ["no logo", {}],
      ["the logo switched off", withLogo(red, { enabled: false })],
    ] as const) {
      const reply = await post(request(one, change));
      check(`${name}: a new export`, isNew(reply), reply.text);
      await settleAll();
    }
    for (const [name, change] of [
      ["a place that does not exist", { position: "somewhere" }], ["a size that is not a number", { sizePct: "15" }],
      ["an opacity that is not a number", { opacity: "0.9" }],
    ] as const) {
      const reply = await post(request(one, withLogo(red, change)));
      check(`${name}: refused as today, not answered with a file`, reply.status === 400 && reply.body.reused === undefined, reply.text);
    }
    await prisma.user.update({ where: { id: "owner" }, data: { plan: "FREE" } });
    // With the free plan's mark in the older file, only the right to the logo is different.
    const burned = await prisma.renderJob.findFirstOrThrow({ where: { parentJobId: id } });
    const marked = JSON.stringify({ ...JSON.parse(burned.payload), watermark: true });
    await prisma.renderJob.update({ where: { id: burned.id }, data: { payload: marked } });
    const lost = await post(request(one, withLogo(red)));
    await prisma.renderJob.update({ where: { id: burned.id }, data: { payload: burned.payload } });
    check("the right to a logo is gone: refused as today, not answered with a file", lost.status === 403 && lost.body.reused === undefined, lost.text);
    await prisma.user.update({ where: { id: "owner" }, data: { plan: "PRO" } });
    actorId = "stranger";
    const theirs = await clip("stranger");
    const borrowed = await post(request(theirs, withLogo(red)));
    check("somebody else's logo: refused as today", borrowed.status === 404 && borrowed.body.reused === undefined, borrowed.text);
    actorId = "owner";

    const path = (await getBrandAssetPath("owner", red))!;
    const bytes = readFileSync(path);
    writeFileSync(path, await sharp({ create: { width: 64, height: 64, channels: 4, background: "#00ff00" } }).webp().toBuffer());
    check("another picture under the very same id: a new export", isNew(await post(request(one, withLogo(red)))));
    await settleAll();
    writeFileSync(path, bytes);
    check("fixture: with the first picture back the file is used", isReuseOf(await post(request(one, withLogo(red))), id));
    const stored = JSON.parse((await jobRow(id)).inputJson) as { subtitleOverlayConfig: { logoOverlay: { src: string } } };
    rmSync(join(RENDERS, stored.subtitleOverlayConfig.logoOverlay.src.split("/").pop()!));
    check("the older export's copy of the logo is gone: a new export", isNew(await post(request(one, withLogo(red)))));
    await settleAll();
  });

  await section("E) A, then B, then A again finds A", async () => {
    const one = await clip();
    const a = await made(request(one));
    const b = await made(request(one, { captions: saying("แบบที่สอง") }));
    check("fixture: the project shows B", (await projectRow(one.id)).activeExportJobId === b);
    const back = await post(request(one));
    check("A again is answered with the first file", isReuseOf(back, a), back.text);
    const project = await projectRow(one.id);
    check("and the project shows A now", project.activeExportJobId === a && project.latestVideoId === (await jobRow(a)).videoId
      && project.status === "exported");
    check("B again finds B", isReuseOf(await post(request(one, { captions: saying("แบบที่สอง") })), b));
    check("only two files were made", await exportsOf(one) === 2);
  });

  await section("F) an export that waits or runs, two at once, and the limit of three jobs", async () => {
    const one = await clip();
    const first = await post(request(one));
    const id = first.body.jobId as string;
    for (const status of ["queued", "processing"]) {
      await prisma.videoJob.update({ where: { id }, data: { status } });
      const reply = await post(request(one));
      check(`the same content while it is ${status}: that export`, isReuseOf(reply, id) && reply.body.status === status, reply.text);
    }
    check("the project shows that it is being made", (await projectRow(one.id)).status === "exporting"
      && (await projectRow(one.id)).activeExportJobId === id);
    const render = await prisma.renderJob.create({
      data: { userId: "owner", parentJobId: id, type: "BURN", status: "RUNNING", payload: JSON.stringify({ watermark: false, resolvedSubtitleConfig: {} }) },
    });
    check("its render runs: that export", isReuseOf(await post(request(one)), id));
    await prisma.renderJob.update({ where: { id: render.id }, data: { payload: JSON.stringify({ watermark: true, resolvedSubtitleConfig: {} }) } });
    check("its render puts our mark in and the account pays now: a new export", isNew(await post(request(one))));
    await prisma.videoJob.updateMany({ where: { projectId: one.id, type: "export", id: { not: id } }, data: { status: "canceled" } });
    await prisma.renderJob.update({ where: { id: render.id }, data: { status: "FAILED", payload: JSON.stringify({ watermark: false, resolvedSubtitleConfig: {} }) } });
    check("its render has failed: a new export", isNew(await post(request(one))));
    await settleAll();

    const busy = await clip();
    const others = async (count: number) => {
      for (let index = 0; index < count; index += 1) {
        await prisma.videoJob.create({ data: { userId: "owner", projectId: busy.id, type: "create", status: "processing", inputJson: "{}" } });
      }
    };
    // Every press has searched and found nothing before the first one writes.
    for (const [presses, running] of [[2, 0], [3, 0], [2, 2]] as const) {
      const two = await clip();
      await others(running);
      const real = prisma.$transaction.bind(prisma);
      let waiting: Array<() => void> = [];
      let arrived = 0;
      (prisma as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => {
        arrived += 1;
        if (arrived <= presses) {
          await new Promise<void>((go) => {
            waiting.push(go);
            if (waiting.length === presses) { for (const release of waiting) release(); waiting = []; }
          });
        }
        return (real as (...all: unknown[]) => Promise<unknown>)(...args);
      };
      let replies: Reply[];
      try {
        replies = await Promise.all(Array.from({ length: presses }, () => post(request(two))));
      } finally {
        (prisma as unknown as { $transaction: unknown }).$transaction = real;
      }
      const ids = new Set(replies.map((reply) => reply.body.jobId));
      const name = `${presses} presses at the same time${running ? `, ${running} other jobs running` : ""}`;
      check(`${name}: one export`, await exportsOf(two) === 1, replies.map((reply) => reply.text).join(" | "));
      check(`${name}: each is answered with it, under its own key`,
        ids.size === 1 && replies.every((reply) => reply.status === 200)
        && new Set(replies.map((reply) => reply.body.idempotencyKey)).size === presses
        && replies.filter((reply) => reply.body.reused === true).length === presses - 1);
      await settleAll();
    }

    // One press searches and finds nothing; before it goes on, another press gets its export in.
    const jobs = prisma.videoJob as unknown as { findMany: (args: { where?: { type?: unknown } }) => Promise<unknown[]> };
    const findMany = jobs.findMany;
    for (const running of [0, 2]) {
      const two = await clip();
      await others(running);
      let winner: Reply | null = null;
      jobs.findMany = async (args) => {
        const rows = await findMany.call(prisma.videoJob, args);
        if (args.where?.type === "export" && !winner) {
          jobs.findMany = findMany;
          winner = await post(request(two));
        }
        return rows;
      };
      let late: Reply;
      try { late = await post(request(two)); } finally { jobs.findMany = findMany; }
      const won = winner as Reply | null;
      check(`another press gets in after the search${running ? `, ${running} other jobs running` : ""}: still one export`,
        !!won && isNew(won) && isReuseOf(late, won.body.jobId as string) && await exportsOf(two) === 1, late.text);
      await settleAll();
    }

    const ending = await clip();
    const endingId = (await post(request(ending))).body.jobId as string;
    const transaction = prisma.$transaction.bind(prisma);
    (prisma as unknown as { $transaction: unknown }).$transaction = async (...args: unknown[]) => {
      (prisma as unknown as { $transaction: unknown }).$transaction = transaction;
      await prisma.videoJob.update({ where: { id: endingId }, data: { status: "failed" } });
      return (transaction as (...all: unknown[]) => Promise<unknown>)(...args);
    };
    const after = await post(request(ending));
    check("the running export fails just after it was found: a new export", isNew(after) && after.body.jobId !== endingId, after.text);
    check("and the project shows the new one", (await projectRow(ending.id)).activeExportJobId === after.body.jobId);
    await settleAll();

    const waits = await clip();
    const waitsId = (await post(request(waits))).body.jobId as string;
    await others(2);
    check("three jobs running and one of them is this content: that one", isReuseOf(await post(request(waits)), waitsId));
    await settleAll();

    const full = await clip();
    const file = await made(request(full));
    await others(3);
    check("three jobs running: the file that is there is still given", isReuseOf(await post(request(full)), file));
    const refused = await post(request(full, { captions: saying("ใหม่") }));
    check("three jobs running and other content: refused as today", refused.status === 429 && refused.body.error === "too_many_jobs", refused.text);
    const unflagged = await post(request(full, { body: { reuseUnchanged: undefined } }));
    check("three jobs running, without the flag: refused as today", unflagged.status === 429, unflagged.text);
    await settleAll();
  });

  await section("G) the draft that waits", async () => {
    const draft = (of: Clip, change: Json = {}) => JSON.stringify({
      version: 1, rootJobId: of.base, baseJobId: of.base, captions: CAPTIONS, originalCaptions: CAPTIONS, cardLen: "sentence",
      subtitleConfig: STYLE, captionOverrides: {}, tailHoldMs: 0, windowEdits: [], ...change,
    });
    const store = (of: Clip, json: string, revision: number) =>
      prisma.editorProject.update({ where: { id: of.id }, data: { pendingEditJson: json, pendingEditRevision: revision } });
    const windowEdits = [{ index: 0, src: null, replacementKind: "style", transition: "cut" }];

    const one = await clip();
    const id = await made(request(one));
    await store(one, draft(one), 5);
    const stale = await post(request(one, { body: { expectedPendingRevision: 4 } }));
    check("an agent changed the draft since: refused first, though the file is there",
      stale.status === 409 && stale.body.error === "stale_revision" && stale.body.message === STALE_COPY, stale.text);
    await store(one, draft(one, { captions: saying("ข้อความจาก agent") }), 5);
    const unseen = await post(request(one));
    check("the page never saw the draft's other text: refused first too", unseen.status === 409 && unseen.body.error === "stale_revision", unseen.text);
    await store(one, draft(one), 5);
    const used = await post(request(one, { body: { expectedPendingRevision: 5 } }));
    check("at the current revision the file is used", isReuseOf(used, id), used.text);
    let row = await projectRow(one.id);
    check("and the draft is cleared, as after a finished export", row.pendingEditJson === null && row.pendingEditRevision === 6, row);
    await store(one, draft(one), 7);
    check("without a confirmed revision", isReuseOf(await post(request(one)), id));
    row = await projectRow(one.id);
    check("the draft stays", row.pendingEditJson !== null && row.pendingEditRevision === 7);

    await store(one, draft(one, { windowEdits }), 8);
    const lost = await post(request(one));
    check("picture changes the page has not loaded: refused, not left out in silence",
      lost.status === 409 && lost.body.error === "stale_revision" && lost.body.message === STALE_COPY, lost.text);
    const today = await post(request(one, { body: { reuseUnchanged: undefined } }));
    check("without the flag that same request is accepted, as today", isNew(today), today.text);
    await settleAll();
    await store(one, draft(one, { windowEdits, baseJobId: "older-base" }), 8);
    check("picture changes on another render are no reason to refuse", isReuseOf(await post(request(one)), id));

    await store(one, draft(one, { windowEdits }), 9);
    check("at the current revision, with picture changes left: the file is used",
      isReuseOf(await post(request(one, { body: { expectedPendingRevision: 9 } })), id));
    row = await projectRow(one.id);
    check("and the picture changes are still waiting", row.pendingEditRevision === 10
      && same((JSON.parse(row.pendingEditJson ?? "{}") as Json).windowEdits, windowEdits), row.pendingEditJson);

    // The draft that is left behind starts again from the NEWEST export, so with a newer one of
    // other content the text of B would come back into the clip.
    const two = await clip();
    const a = await made(request(two));
    await made(request(two, { captions: saying("แบบที่สอง") }));
    await store(two, draft(two, { windowEdits }), 3);
    const again = await post(request(two, { body: { expectedPendingRevision: 3 } }));
    check("A, B, A with picture changes left: a normal export", isNew(again) && again.body.jobId !== a, again.text);
    await finish(again.body.jobId as string);
    const left = JSON.parse((await projectRow(two.id)).pendingEditJson ?? "{}") as { captions?: Array<{ text: string }>; windowEdits?: unknown };
    check("so the draft keeps A's text and the picture changes",
      left.captions?.[0]?.text === CAPTIONS[0]!.text && same(left.windowEdits, windowEdits), left);

    const three = await clip();
    await store(three, draft(three), 1);
    const running = await post(request(three, { body: { expectedPendingRevision: 1 } }));
    check("an export that still runs does not clear the draft early", isReuseOf(
      await post(request(three, { body: { expectedPendingRevision: 1 } })), running.body.jobId as string)
      && (await projectRow(three.id)).pendingEditRevision === 1);
    await finish(running.body.jobId as string);
    check("it clears it when it is done", (await projectRow(three.id)).pendingEditJson === null);
  });

  await section("H) only the person's own jobs and projects", async () => {
    const one = await clip();
    const id = await made(request(one));
    actorId = "stranger";
    const stolen = await post(request(one));
    check("another person's job id: 404, no file", stolen.status === 404 && stolen.body.error === "source_not_found" && !stolen.text.includes(id), stolen.text);
    actorId = "owner";
    const mine = await jobRow(id);
    const burn = await prisma.renderJob.findFirstOrThrow({ where: { parentJobId: id } });
    await prisma.videoJob.update({ where: { id }, data: { status: "failed" } });
    /** A finished export of this very content with everything that belongs to it, in `projectId`, of `userId`. */
    const copyFor = async (projectId: string, userId: string) => {
      const { videoUrl } = JSON.parse(mine.outputJson!) as { videoUrl: string };
      const video = await prisma.video.create({
        data: {
          userId, projectId, videoUrl, avatarModel: "none", voiceModel: "test", sceneCount: 1, status: "COMPLETED",
          expiresAt: new Date(Date.now() + 72 * HOUR),
        },
      });
      const job = await prisma.videoJob.create({
        data: {
          userId, projectId, type: "export", status: "done", inputJson: mine.inputJson, outputJson: mine.outputJson,
          videoId: video.id, mediaExpiresAt: mine.mediaExpiresAt,
        },
      });
      await prisma.renderJob.create({
        data: { userId, parentJobId: job.id, type: "BURN", status: "DONE", videoUrl, payload: burn.payload },
      });
      return job.id;
    };
    const theirs = await copyFor(one.id, "stranger");
    const inside = await post(request(one));
    check("another person's export in this project is never the answer", isNew(inside) && inside.body.jobId !== theirs, inside.text);
    await settleAll();
    const other = await copyFor((await clip()).id, "owner");
    const elsewhere = await post(request(one));
    check("nor is an own export in another project", isNew(elsewhere) && elsewhere.body.jobId !== other, elsewhere.text);
    await settleAll();
    const own = await copyFor(one.id, "owner");
    check("fixture: the same copy, own and in this project, is the answer", isReuseOf(await post(request(one)), own));
  });

  // ── I) today's requests ──
  type Step = { name: string; status: number; text: string; rows: Json[]; project: Json | null; sql: string[] };
  /** The requests of today, each on its own clip with fixed ids, and everything they left behind. */
  async function oldRequests(route: Post, field: Json, only?: string[]): Promise<Step[]> {
    const steps: Step[] = [];
    const of: Clip = { id: "fixed-project", base: "fixed-base", baseUrl: "/api/renders/fixed-base.mp4", userId: "owner" };
    const popups = (request(of).subtitleOverlayConfig as Json).keywordPopups;
    const overlay = { videoUrl: of.baseUrl, durationInFrames: 75, voiceFile: "/api/renders/voice.wav", keywordPopups: popups };
    const editorSnapshot = {
      version: 1, captions: CAPTIONS, originalCaptions: CAPTIONS, captionOverrides: {}, subtitleConfig: STYLE,
      cardLen: "sentence", tailHoldMs: 0,
    };
    const good: Json = { mode: "export", sourceJobId: of.base, subtitleOverlayConfig: overlay, editorSnapshot, idempotencyKey: "today", ...field };
    const agentDraft = JSON.stringify({
      version: 1, rootJobId: of.base, baseJobId: of.base, captions: saying("ข้อความจาก agent"), originalCaptions: CAPTIONS,
      cardLen: "sentence", subtitleConfig: STYLE, captionOverrides: {}, tailHoldMs: 0, windowEdits: [],
    });
    const pictureDraft = JSON.stringify({
      ...JSON.parse(agentDraft), captions: CAPTIONS, windowEdits: [{ index: 0, src: null, replacementKind: "style", transition: "cut" }],
    });
    const busy = (count: number) => async () => {
      for (let index = 0; index < count; index += 1) {
        await prisma.videoJob.create({ data: { id: `busy-${index}`, userId: "owner", type: "create", status: "processing", inputJson: "{}" } });
      }
    };
    const drafted = (pendingEditJson: string) => () =>
      prisma.editorProject.update({ where: { id: of.id }, data: { pendingEditJson, pendingEditRevision: 2 } });
    const both = (...all: Array<() => Promise<unknown>>) => async () => { for (const one of all) await one(); };
    const cases: Array<[string, Json, (() => Promise<unknown>)?, number?]> = [
      ["plain", good],
      ["twice", good, undefined, 2],
      ["twice, two keys", good, undefined, -2],
      ["no key of its own", { ...good, idempotencyKey: undefined }],
      ["everything", {
        ...good, script: "สคริปต์", exportSceneCount: 4, expectedPendingRevision: 2,
        subtitleOverlayConfig: { ...overlay, headlineHook: HEADLINE, audioMix: { bgmFile: "/music/never.mp3" }, extra: 1 },
        backgroundMusic: { track: "/music/calm.mp3", volume: 0.2, ducking: true },
      }, drafted(agentDraft)],
      ["no editor state", { ...good, editorSnapshot: undefined }],
      ["no source", { ...good, sourceJobId: undefined, subtitleOverlayConfig: null }],
      ["no burn config, unknown source", { ...good, subtitleOverlayConfig: [], sourceJobId: "no-such-job" }],
      ["unknown source, broken state", { ...good, sourceJobId: "no-such-job", editorSnapshot: {} }],
      ["broken state, broken music", { ...good, editorSnapshot: {}, backgroundMusic: { track: 5 } }],
      ["broken music, broken headline", { ...good, backgroundMusic: { track: "/music/unknown.mp3", volume: 1, ducking: false }, subtitleOverlayConfig: { ...overlay, headlineHook: 7 } }],
      ["broken headline, old revision", { ...good, subtitleOverlayConfig: { ...overlay, headlineHook: 7 }, expectedPendingRevision: 1 }, drafted(agentDraft)],
      ["old revision, three jobs", { ...good, expectedPendingRevision: 1 }, both(drafted(agentDraft), busy(3))],
      ["text it never saw, three jobs", good, both(drafted(agentDraft), busy(3))],
      ["pictures it never saw", good, drafted(pictureDraft)],
      ["three jobs, a logo that does not exist", { ...good, subtitleOverlayConfig: { ...overlay, logoOverlay: { enabled: true, assetId: "none", position: "top-right", sizePct: 15, opacity: 1 } } }, busy(3)],
      ["two jobs, a logo that does not exist", { ...good, subtitleOverlayConfig: { ...overlay, logoOverlay: { enabled: true, assetId: "none", position: "top-right", sizePct: 15, opacity: 1 } } }, busy(2)],
      ["a key of the server", { ...good, idempotencyKey: "mcp-export:x:1" }],
    ];
    for (const [name, body, prepare, times = 1] of cases) {
      if (only && !only.includes(name)) continue;
      await prisma.videoJob.deleteMany({ where: { OR: [{ projectId: of.id }, { id: { startsWith: "busy-" } }] } });
      await prisma.editorProject.deleteMany({ where: { id: of.id } });
      await prisma.editorProject.create({ data: { id: of.id, userId: "owner" } });
      await prisma.videoJob.create({
        data: {
          id: of.base, userId: "owner", projectId: of.id, type: "create", status: "done",
          inputJson: JSON.stringify({ previewMode: true }), outputJson: previewOutput(of.baseUrl),
        },
      });
      await prisma.editorProject.update({ where: { id: of.id }, data: { activeJobId: of.base } });
      await prepare?.();
      const queries: string[] = [];
      let reply: Reply | null = null;
      for (let press = 0; press < Math.abs(times); press += 1) {
        await allLogged();
        sql.length = 0;
        reply = await post(times < 0 ? { ...body, idempotencyKey: `today-${press}` } : body, route);
        await allLogged();
        // Before it looks for a job, the route asks two things about the account side by side.
        const start = sql.findIndex((query) => query.includes("`VideoJob`"));
        if (start !== -1) queries.push(...sql.slice(start));
      }
      const rows = await prisma.videoJob.findMany({ where: { projectId: of.id, type: "export" }, orderBy: { idempotencyKey: "asc" } });
      const project = await prisma.editorProject.findUnique({ where: { id: of.id } });
      const names = new Map(rows.map((row, index) => [row.id, `EXPORT-${index + 1}`]));
      const steady = (text: string) => [...names].reduce((all, [id, label]) => all.replaceAll(id, label), text);
      const plain = (row: object) => JSON.parse(steady(JSON.stringify(row, (key, value) =>
        ["createdAt", "updatedAt", "lastOpenedAt"].includes(key) ? undefined : value))) as Json;
      steps.push({
        name, status: reply!.status, text: steady(reply!.text), rows: rows.map(plain), project: project && plain(project), sql: queries,
      });
    }
    await prisma.videoJob.deleteMany({ where: { OR: [{ projectId: of.id }, { id: { startsWith: "busy-" } }] } });
    return steps;
  }

  await section("I) without the flag: answers, rows, keys and order of checks are today's", async () => {
    await settleAll();
    const steps = await oldRequests(currentPost, {});
    const step = (name: string) => steps.find((candidate) => candidate.name === name)!;
    const fingerprint = (value: string) => value.replace(/"idempotencyFingerprint":"[0-9a-f]{64}"/, '"idempotencyFingerprint":"F"');
    const accepted = (key: string, job = "EXPORT-1") => `{"jobId":"${job}","status":"queued","idempotencyKey":"${key}","idempotencyFingerprint":"F"}`;
    const plain = step("plain");
    check("the answer", plain.status === 200 && fingerprint(plain.text) === accepted("today"), plain.text);
    const snapshot = {
      version: 1, captions: CAPTIONS, originalCaptions: CAPTIONS, subtitleConfig: STYLE, cardLen: "sentence", captionOverrides: {},
      tailHoldMs: 0, videoUrl: "/api/renders/fixed-base.mp4", preview: (JSON.parse(previewOutput("x")) as { preview: Json }).preview,
    };
    const row = plain.rows[0]!;
    const stored = JSON.parse(row.inputJson as string) as Json;
    check("the stored row: its own key, and exactly today's fields in today's order",
      plain.rows.length === 1 && row.idempotencyKey === "today" && row.type === "export" && row.status === "queued"
      && same(Object.keys(stored), ["mode", "sourceJobId", "subtitleOverlayConfig", "editSnapshot"])
      && same(Object.keys(stored.subtitleOverlayConfig as Json), ["videoUrl", "durationInFrames", "voiceFile", "keywordPopups"]), row);
    const byKey = (value: unknown): unknown => Array.isArray(value) ? value.map(byKey) : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, child]) => [key, byKey(child)])) : value;
    check("the stored editor state", same(byKey(stored.editSnapshot), byKey(snapshot)), stored.editSnapshot);
    check("the project", plain.project?.activeExportJobId === "EXPORT-1" && plain.project?.status === "exporting");
    const twice = step("twice");
    check("the same key twice: the same job, marked as a replay", twice.rows.length === 1
      && twice.text === `${twice.text.split(',"idempotentReplay"')[0]},"idempotentReplay":true}`
      && fingerprint(twice.text) === `${accepted("today").slice(0, -1)},"idempotentReplay":true}`, twice.text);
    const keys = step("twice, two keys");
    check("the same content under two keys: two exports, each under its own key", keys.rows.length === 2
      && same(keys.rows.map((each) => each.idempotencyKey).sort(), ["today-0", "today-1"]), keys.rows);
    const legacy = step("no key of its own");
    check("a page without keys: the old kind of key and the old warning", legacy.status === 200
      && legacy.text.includes('"legacyClient":true,"reloadRecommended":true,"warning":')
      && String(legacy.rows[0]?.idempotencyKey).startsWith("legacy-v1:"), legacy.text);
    const all = step("everything");
    const input = JSON.parse((all.rows[0]?.inputJson ?? "{}") as string) as Json & { subtitleOverlayConfig?: Json };
    check("every field: today's fields in today's order", all.status === 200
      && same(Object.keys(input), ["mode", "sourceJobId", "subtitleOverlayConfig", "editSnapshot", "exportScript", "exportSceneCount", "mcpPendingEditRevision"])
      && input.mcpPendingEditRevision === 2
      && same(input.subtitleOverlayConfig?.audioMix, { voiceFile: "/api/renders/voice.wav", voiceVolume: 1, bgmFile: "/music/calm.mp3", bgmVolume: 0.2, ducking: true, duckSegments: (input.subtitleOverlayConfig?.audioMix as Json | undefined)?.duckSegments }), all);
    check("no editor state: accepted", step("no editor state").status === 200 && step("no editor state").rows.length === 1);
    check("pictures it never saw: accepted", step("pictures it never saw").status === 200 && step("pictures it never saw").rows.length === 1);
    for (const [name, status, error] of [
      ["no source", 400, "invalid_source"],
      ["no burn config, unknown source", 400, "invalid_export"],
      ["unknown source, broken state", 404, "source_not_found"],
      ["broken state, broken music", 400, "invalid_editor_snapshot"],
      ["broken music, broken headline", 400, "invalid_background_music"],
      ["broken headline, old revision", 400, "invalid_headline_hook"],
      ["old revision, three jobs", 409, "stale_revision"],
      ["text it never saw, three jobs", 409, "stale_revision"],
      ["three jobs, a logo that does not exist", 429, "too_many_jobs"],
      ["two jobs, a logo that does not exist", 404, "asset_not_found"],
      ["a key of the server", 409, "idempotency_conflict"],
    ] as const) {
      const each = step(name);
      check(`${name}: ${status} ${error}, nothing stored`, each.status === status
        && (JSON.parse(each.text) as Json).error === error && each.rows.length === 0, each.text);
    }
    check("fixture: the SQL is recorded", steps.every((each) => each.sql.length > 0 || each.name === "a key of the server"));

    // The value has to be exactly `true`; the fingerprint covers the whole request, so only it differs.
    const bare = (each: Step) => JSON.stringify({ ...each, text: fingerprint(each.text), rows: each.rows.map((one) => ({ ...one, idempotencyFingerprint: "F" })) })
      .replace(/legacy-v1:[0-9a-f]{64}/g, "legacy-v1:F");
    // With the flag each of these ends differently: one job for two presses, a server key, a refusal.
    const telling = ["plain", "twice, two keys", "pictures it never saw"];
    for (const value of [false, "true", 1, null, {}, [true]]) {
      const others = await oldRequests(currentPost, { reuseUnchanged: value }, telling);
      const wrong = telling.filter((each, index) => bare(others[index]!) !== bare(step(each)));
      const sqlOf = (name: string) => {
        const [now, then] = [others[telling.indexOf(name)]!.sql, step(name).sql];
        const at = now.findIndex((query, index) => query !== then[index]);
        return `${name}: ${now.length} statements, ${then.length} without the flag; first difference at ${at}: ${now[at]} | ${then[at]}`;
      };
      check(`reuseUnchanged: ${JSON.stringify(value)} is the same as none`, wrong.length === 0, wrong.map(sqlOf).join("\n        "));
    }

    const at = process.argv.indexOf("--against");
    if (at === -1) return;
    const commit = process.argv[at + 1] ?? "";
    if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Error("--against needs a commit id");
    const show = (path: string) => execFileSync("git", ["-C", ROOT, "show", `${commit}:${path}`], { encoding: "utf8", maxBuffer: 1 << 26 });
    const before = load(show(ROUTE), ROUTE, { "@/lib/editor-export-enqueue": load(show(ENQUEUE), ENQUEUE) }).POST as Post;
    if (show(ENQUEUE).includes("reuseUnchanged")) throw new Error("that commit already has the flag");
    const theirs = await oldRequests(before, {});
    for (const [index, each] of theirs.entries()) {
      const now = steps[index]!;
      check(`as on ${commit}: ${each.name}`, JSON.stringify(each) === JSON.stringify(now),
        `then ${each.status} ${each.text}\n        now  ${now.status} ${now.text}\n        SQL statements then ${each.sql.length}, now ${now.sql.length}`);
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
    process.chdir(ROOT);
    console.log(`\n${passed} passed, ${failed} failed`);
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the database */ }
    process.exit(failed === 0 && passed > 0 ? 0 : 1);
  });
