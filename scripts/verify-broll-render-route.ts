import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import nodePath from "node:path";
import nodeCrypto from "node:crypto";
import ts from "typescript";

import * as motionFrames from "../src/lib/motion-frames";
import * as brollCoverage from "../src/lib/broll-coverage";
import * as brollPlaceholders from "../src/lib/broll-placeholders";
import * as headlineHook from "../src/lib/headline-hook";
import * as subtitleTextSanitization from "../src/lib/subtitle-text-sanitization";
import { resolveMediaBaseUrl } from "../src/lib/render/media-base-url";
import * as clientConfig from "../src/lib/render/client-config";
import { stripDangerousCss } from "../src/lib/sanitize-caption-style";
import * as rerenderSkipBudget from "../src/lib/rerender-skip-budget";
import * as brollRerender from "../src/lib/broll-rerender";

function compileRenderRoute(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: "src/app/api/videos/render/route.ts",
  }).outputText;
}

function checkClientConfig(): void {
  const { clientRenderConfig, oversizedRenderList } = clientConfig;
  const plain = { bgVideos: [{ src: "/api/renders/a.mp4", start: 0, end: 1 }], voiceFile: "/v.mp3", durationInFrames: 30 };
  assert.deepEqual(clientRenderConfig(plain), plain, "a config from before the new fields stays as it was sent");
  assert.equal(clientRenderConfig(undefined), undefined);
  assert.equal(clientRenderConfig(null), null);

  const address = "http://169.254.169.254/latest";
  const sent = clientRenderConfig({
    ...plain,
    look: 2,
    burn: { logoOverlay: { enabled: true, src: address } },
    cardNeighbours: { cardsBefore: address },
    cardDip: { in: { frames: 5, color: address } },
    captionTrack: [
      { text: "สวัสดี", startMs: 0, endMs: 900, src: address },
      { text: "x".repeat(5_000), startMs: 0, endMs: 900 },
      { text: "ไม่มีเวลา", startMs: 0, endMs: Infinity },
      { text: "ไกลเกินไป", startMs: 0, endMs: 1e300 },
      null, address,
    ],
    motionCards: [
      { startMs: 0, endMs: 2_000, texts: [{ text: "หนึ่ง", fromMs: 0, toMs: 900, src: address }, { text: 5, fromMs: 0, toMs: 1 }], said: ["คำ", 7], captionTop: 71, goneMs: 2_266, drawnTo: 53, src: address },
      { startMs: "0", endMs: 5, texts: [] },
    ],
    presenterTurns: [{ startMs: 0, endMs: 500, src: address }, { startMs: NaN, endMs: 5 }],
  } as Record<string, unknown>);
  assert.deepEqual(sent, {
    ...plain,
    look: 2,
    captionTrack: [{ text: "สวัสดี", startMs: 0, endMs: 900 }],
    motionCards: [{ startMs: 0, endMs: 2_000, texts: [{ text: "หนึ่ง", fromMs: 0, toMs: 900 }], said: ["คำ"], captionTop: 71, goneMs: 2_266, drawnTo: 53 }],
    presenterTurns: [{ startMs: 0, endMs: 500 }],
  }, "server-only layers are dropped and the new lists carry plain texts and times only");
  assert.deepEqual(clientRenderConfig(sent), sent, "cleaning twice changes nothing, so the queued job may be cleaned again");
  assert.ok(!("look" in clientRenderConfig<Record<string, unknown>>({ ...plain, look: "2" })), "an unknown look is no look");
  const many = clientRenderConfig({ captionTrack: Array.from({ length: 200_000 }, () => ({ text: "a", startMs: 0, endMs: 1 })) });
  assert.ok(many.captionTrack.length <= 10_000, "an endless list is cut");

  // Half an hour, a new picture every 1.5 seconds and one word a caption.
  const rows = (length: number, row: unknown) => Array.from({ length }, () => row);
  const halfHour = {
    bgVideos: rows(1_200, plain.bgVideos[0]), storyOverlays: rows(1_200, {}), thaiWordBreaks: { words: rows(8_000, "สวัสดี") },
    keywordPopups: rows(7_200, { text: "สวัสดี", words: rows(12, "คำ") }),
  };
  assert.equal(oversizedRenderList(halfHour), null, "a long clip is rendered");
  for (const value of [undefined, null, "x", {}, { bgVideos: "x", thaiWordBreaks: 5 }]) assert.equal(oversizedRenderList(value), null);
  for (const [name, value] of Object.entries({
    bgVideos: rows(5_001, {}), storyOverlays: rows(5_001, {}), thaiWordBreaks: { words: rows(20_001, "a") },
    keywordPopups: rows(30_001, {}),
  })) assert.equal(oversizedRenderList({ ...halfHour, [name]: value }), name, `${name} has no end`);
  assert.equal(oversizedRenderList({ keywordPopups: [{ text: "ก".repeat(10_001) }] }), "keywordPopups");
  // Sentences, titles and lists of words of a 10-minute clip, and the longest caption a saved draft may hold.
  const caption = "วันนี้เราจะมาดูวิธีเลือกกล้องตัวแรกให้คุ้มกับเงินที่จ่ายไป ".repeat(3);
  const tenMinutes = {
    bgVideos: rows(120, { ...plain.bgVideos[0], motionTexts: rows(20, caption) }),
    keywordPopups: rows(300, { text: caption, words: rows(60, { word: "สวัสดี", startFrame: 0, endFrame: 9 }) }),
  };
  assert.equal(oversizedRenderList(tenMinutes), null, "a full 10-minute clip is rendered");
  assert.equal(oversizedRenderList({ keywordPopups: [{ text: "ก".repeat(4_000) }] }), null, "the longest saved caption is rendered");
  for (const [why, popups] of Object.entries({
    "one endless caption": [{ text: "ก".repeat(5_001) }],
    "endless captions together": rows(101, { text: "ก".repeat(1_000) }),
    "endless words together": rows(401, { text: "ก", words: rows(1, { word: "ก".repeat(1_000) }) }),
    "empty words without end": rows(400, { text: "ก", words: rows(1_001, { word: "" }) }),
    "captions without end": rows(8_001, { text: "ก" }),
  })) assert.equal(oversizedRenderList({ keywordPopups: popups }), "keywordPopups", why);
  // Every caption is held against every text of every card, so these have an end together.
  const cards = (count: number, texts: number, said = 0) => ({ motionCards: rows(count, {
    startMs: 0, endMs: 1_000, texts: rows(texts, { text: "คำ", fromMs: 0, toMs: 900 }), said: rows(said, "คำ"),
  }) });
  assert.equal(oversizedRenderList(cards(600, 12, 12)), null, "the cards of half an hour are rendered");
  assert.equal(oversizedRenderList(cards(1_000, 60)), "motionCards", "card texts without end");
  assert.equal(oversizedRenderList(cards(1_000, 1, 60)), "motionCards", "spoken words of cards without end");
  // Captions and card texts that all stand together for the whole clip would each be held against all others.
  const together = (count: number, texts: number, ms: number) => ({
    keywordPopups: rows(count, { text: "คำ", start: 0, end: ms / 1_000 * 30 }),
    motionCards: rows(texts / 10, { startMs: 0, endMs: ms, texts: rows(10, { text: "คำ", fromMs: 0, toMs: ms }) }),
  });
  assert.equal(oversizedRenderList(together(1_000, 1_000, 80_000_000)), "motionCards", "everything at once");
  assert.equal(oversizedRenderList({
    keywordPopups: Array.from({ length: 8_000 }, (_, i) => ({ text: "คำ", start: i * 6, end: i * 6 + 6 })),
    motionCards: Array.from({ length: 600 }, (_, i) => ({ startMs: i * 2_600, endMs: i * 2_600 + 2_600, texts: rows(12, { text: "คำ", fromMs: i * 2_600, toMs: i * 2_600 + 2_600 }) })),
  }), null, "half an hour with one word a caption is rendered");
  // A config nested without end is cut, and does not use up the call stack.
  const nested = JSON.parse(`${'{"a":'.repeat(6_000)}{"color":"url(x)"}${"}".repeat(6_000)}`) as Record<string, unknown>;
  assert.ok(JSON.stringify(clientRenderConfig(nested)).length < 1_000, "what lies too deep is dropped");

  // A colour goes into CSS, where anything more than a colour could open an address.
  const colours = ["#fff", "#ffff", "#8b5cf6", "#8b5cf6cc", "rgb(1, 2, 3)", "rgba(1,2,3,.5)", "rgb(1 2 3 / 50%)",
    "hsl(120, 50%, 50%)", "hsla(120deg 50% 50% / 0.4)", "transparent", "White", ""];
  const coloured = (colour: unknown) => ({
    subtitleAccentColor: colour,
    keywordPopups: [{ text: "url(คำของลูกค้า)", color: colour, accentColor: colour }],
    headlineHook: { headline: "url(x)", accent: colour, paperInk: colour, strokeColor: colour },
    bgVideos: [{ src: "/a.mp4", motionTemplate: { palette: { colors: [colour, "#000000"] }, textColour: colour } }],
  });
  for (const colour of colours) {
    const config = coloured(colour);
    assert.deepEqual(clientRenderConfig(config), config, `${colour} is a colour`);
    assert.equal(clientRenderConfig(config).bgVideos, config.bgVideos, "a list with nothing to drop is the same list");
  }
  for (const colour of ["url(http://127.0.0.1:1/x.png)", "#fff url(//x)", "image-set('//x' 1x)", "\\75rl(//x)", "u/**/rl(//x)",
    "linear-gradient(red, url(//x))", "red;background:url(//x)", "rgb(1,2,3),url(//x)", "var(--x)", "#12345", "#fff\n url(//x)"]) {
    assert.deepEqual(clientRenderConfig(coloured(colour)), {
      keywordPopups: [{ text: "url(คำของลูกค้า)" }],
      headlineHook: { headline: "url(x)" },
      bgVideos: [{ src: "/a.mp4", motionTemplate: { palette: { colors: ["#000000"] } } }],
    }, `${colour} is dropped, the words stay`);
  }

  const box = { boxBackground: "linear-gradient(90deg, #000, rgba(0,0,0,.4))", fontFamily: "'Kanit', sans-serif" };
  assert.deepEqual(stripDangerousCss(box), box);
  for (const background of ["url(//x)", "\\75rl(//x)", "image-set('//x' 1x)", "-webkit-image-set('//x' 1x)"]) {
    assert.equal(stripDangerousCss({ boxBackground: background }).boxBackground, "", background);
  }

  const worker = readFileSync("src/lib/render/run-render.ts", "utf8");
  assert.match(worker, /const resolvedShortConfig = clientRenderConfig\(givenShortConfig\)/u);
  assert.match(worker, /const resolvedSubtitleConfig = clientRenderConfig\(givenSubtitleConfig\)/u);
}

async function main(): Promise<void> {
  checkClientConfig();
  const previousQueueMode = process.env.RENDER_VIA_QUEUE;
  const previousMinuteQuota = process.env.MINUTE_QUOTA;
  const previousCreditsLive = process.env.CREDITS_LIVE;
  process.env.RENDER_VIA_QUEUE = "1";
  process.env.MINUTE_QUOTA = "0";
  process.env.CREDITS_LIVE = "0";

  let enqueueCount = 0;
  let probeSpawnCount = 0;
  let refundCount = 0;
  let clipReserveCount = 0;
  let minuteReserveCount = 0;
  let serviceJobId: string | null = null;
  let burnAlreadyPaid = false;
  const videoJobs = new Map<string, { id: string; userId: string; status: string; inputJson: string; outputJson: string | null }>();
  const telemetryEvents: Array<Record<string, unknown>> = [];

  const fsMock = {
    mkdirSync: () => undefined,
    existsSync: () => false,
    statSync: () => ({ size: 0, isFile: () => false }),
    readFileSync: () => { throw new Error("not found"); },
    writeFileSync: () => undefined,
    readdirSync: () => [] as string[],
    copyFileSync: () => undefined,
  };
  class SupersededError extends Error {}
  class VideoJobFundingConfirmationRequiredError extends Error {}
  class RenderDeployDrainError extends Error {
    async refundOnce(refund: () => Promise<unknown>): Promise<void> { await refund(); }
  }
  const cancelRegistry = {
    activeRenderCancel: new Map(),
    cancelByJobId: new Map(),
    renderJobDoneByUser: new Map(),
    getActiveRenderCount: () => 0,
    incrementActiveRenderCount: () => undefined,
    decrementActiveRenderCount: () => undefined,
    getRenderSlotQueueLength: () => 0,
    activeRemotionBundleNames: () => [] as string[],
  };

  const requireMock = (specifier: string): unknown => {
    if (specifier === "next/server") {
      return {
        NextResponse: {
          json: (body: unknown, init: { status?: number } = {}) => new Response(
            JSON.stringify(body),
            { status: init.status ?? 200, headers: { "Content-Type": "application/json" } },
          ),
        },
      };
    }
    // This fixture exercises base-render coverage, never subtitle BURN policy.
    if (specifier === "@/lib/external-media.server") {
      return { validateExternalMediaBurn: async () => {
        throw new Error("base-render coverage fixture unexpectedly reached BURN policy");
      } };
    }
    if (specifier === "@/lib/mcp/video-budget-admission") return { VideoBudgetHoldError: class extends Error {} };
    if (specifier === "@/lib/clerk-auth") return { getCurrentUser: async () => ({ id: "route-user" }) };
    if (specifier === "@/lib/notifications") return { createNotification: async () => undefined };
    if (specifier === "@/lib/plan-limits") {
      return {
        limitsForPlan: () => ({ durationSec: 600 }),
        nextPlanFor: () => null,
        PLAN_LABEL: { BUSINESS: "Business" },
      };
    }
    if (specifier === "@/lib/prisma") {
      return {
        prisma: {
          user: { findUnique: async () => ({ plan: "BUSINESS" }) },
          videoJob: {
            findUnique: async ({ where }: { where: { id: string } }) => videoJobs.get(where.id) ?? null,
            findFirst: async ({ where }: { where: { id?: string; userId?: string } }) => {
              const row = where.id ? videoJobs.get(where.id) : null;
              return row && (!where.userId || row.userId === where.userId) ? row : null;
            },
          },
        },
      };
    }
    if (specifier === "@/lib/usage-limits") {
      return {
        checkClipQuota: async () => ({ allowed: true }),
        reserveClipUsage: async () => { clipReserveCount += 1; return { allowed: true }; },
      };
    }
    if (specifier === "@/lib/minute-limits") {
      return { checkMinuteQuota: async () => ({ allowed: true }), minutesFromSeconds: () => 1 };
    }
    if (specifier === "@/lib/minute-credits") {
      return {
        reserveMinutesOrCredits: async () => { minuteReserveCount += 1; return { allowed: true, via: "minutes" }; },
        refundReservation: async () => { refundCount += 1; },
      };
    }
    if (specifier === "@/lib/credits") {
      return { serializeCreditFunding: () => null };
    }
    if (specifier === "@/lib/quota-error") {
      return { QUOTA_EXCEEDED_CODE: "QUOTA_EXCEEDED", quotaUpgradeUserAction: () => null };
    }
    if (specifier === "@/lib/clip-charge") {
      return { isBurnAlreadyPaid: async () => burnAlreadyPaid, recordChargedClip: async () => undefined };
    }
    if (specifier === "@/lib/broll-rerender") return brollRerender;
    if (specifier === "@/lib/mcp/video-job") {
      return {
        parseVideoJobOutput: (raw: string | null) => {
          if (!raw) return null;
          try { return JSON.parse(raw); } catch { return null; }
        },
      };
    }
    if (specifier === "@/lib/mcp/video-job-funding") {
      return {
        markTransferredVideoJobFundingRefunded: async () => undefined,
        transferVideoJobFundingToRender: async () => ({ transferred: false }),
        VideoJobFundingConfirmationRequiredError,
      };
    }
    if (specifier === "@/lib/mcp/service-actor") return { resolveServiceVideoJobId: async () => serviceJobId };
    // T5: the free re-render budget moved to a leaf module (real one, no imports).
    if (specifier === "@/lib/rerender-skip-budget") return rerenderSkipBudget;
    if (specifier === "@/lib/mcp/render-free") {
      const renderFreeSource = readFileSync("src/lib/mcp/render-free.ts", "utf8");
      const compiledRenderFree = ts.transpileModule(renderFreeSource, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        fileName: "src/lib/mcp/render-free.ts",
      }).outputText;
      const mod = { exports: {} as Record<string, unknown> };
      new Function("require", "module", "exports", compiledRenderFree)(requireMock, mod, mod.exports);
      return mod.exports;
    }
    if (specifier === "path") return nodePath;
    if (specifier === "fs") return fsMock;
    if (specifier === "crypto") return nodeCrypto;
    if (specifier === "@/lib/render-input-guard") {
      return {
        cacheImageLocally: async () => "",
        probeVideoDurationSec: async () => { probeSpawnCount += 1; return null; },
        // External voice / music is refused here (no network in this harness); coverage
        // runs first, so the external-b-roll cases below still answer with the 422 coverage error.
        cacheRemoteMediaLocally: async () => ({ ok: false, reason: "download_failed" }),
        RenderMediaRefusedError: class RenderMediaRefusedError extends Error {
          readonly code = "render_media_unusable";
          constructor(public readonly field: string) { super(field); }
        },
      };
    }
    if (specifier === "@/lib/sanitize-caption-style") return { stripDangerousCss: (value: unknown) => value };
    if (specifier === "child_process") {
      return {
        execFileSync: () => undefined,
        spawn: () => {
          probeSpawnCount += 1;
          const proc = new EventEmitter() as EventEmitter & { stderr: EventEmitter; kill: () => void };
          proc.stderr = new EventEmitter();
          proc.kill = () => undefined;
          return proc;
        },
      };
    }
    if (specifier === "@/lib/telemetry") {
      return { recordTelemetryEvent: async (_userId: string, event: Record<string, unknown>) => { telemetryEvents.push(event); } };
    }
    if (specifier === "@/lib/motion-frames") return motionFrames;
    if (specifier === "@/lib/motion-frames.server") return { readMotionFrames: () => {
      probeSpawnCount++;
      throw new Error("Unexpected frame lookup");
    } };
    if (specifier === "@/lib/broll-coverage") return brollCoverage;
    if (specifier === "@/lib/broll-placeholders") return brollPlaceholders;
    if (specifier === "@/lib/headline-hook") return headlineHook;
    if (specifier === "@/lib/subtitle-text-sanitization") return subtitleTextSanitization;
    if (specifier === "@/lib/render/run-render") return { runRender: async () => { throw new Error("must not render"); }, SupersededError };
    if (specifier === "@/lib/render/remotion-public-dir") return { prepareRemotionBundlePublicDir: () => "/tmp/public" };
    if (specifier === "@/lib/render/media-base-url") return { resolveMediaBaseUrl };
    if (specifier === "@/lib/render/client-config") return clientConfig;
    if (specifier === "@/lib/render/job-store") {
      return {
        enqueueRenderJob: async () => { enqueueCount += 1; return { id: "unexpected" }; },
        supersedeScope: async () => 0,
      };
    }
    if (specifier === "@/lib/logo-export.server") return { normalizeTrustedLogoRenderInput: () => null };
    if (specifier === "@/lib/render-deploy-drain") {
      return { assertRenderEnqueueOpen: async () => undefined, RenderDeployDrainError };
    }
    if (specifier === "./cancel-registry") return cancelRegistry;
    if (specifier === "@remotion/renderer") {
      return { makeCancelSignal: () => ({ cancel: () => undefined, cancelSignal: undefined }) };
    }
    throw new Error(`unhandled render route import: ${specifier}`);
  };

  try {
    const source = readFileSync("src/app/api/videos/render/route.ts", "utf8");
    const routeModule = { exports: {} as Record<string, unknown> };
    const factory = new Function("require", "module", "exports", compileRenderRoute(source));
    factory(requireMock, routeModule, routeModule.exports);
    const POST = routeModule.exports.POST as (request: Request) => Promise<Response>;

    const response = await POST(new Request("https://example.test/api/videos/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fps: 30,
        jobScopeId: "broll-route-test",
        shortVideoConfig: {
          bgVideos: [{
            src: "https://example.invalid/unverified.mp4",
            start: 0,
            end: 1,
            sourceIndex: 0,
            clipDuration: 10,
          }],
          requestedBrollWindowCount: "untrusted text",
          keywordPopups: [],
          voiceFile: "https://example.invalid/voice.mp3",
          voiceVolume: 1,
          durationInFrames: 30,
        },
      }),
    }));

    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), {
      error: "broll_coverage_incomplete",
      retryable: true,
      metrics: {
        requestedSpanCount: 0,
        availableAssetCount: 0,
        coverageSegmentCount: 0,
        coverageGapCount: 0,
        uncoveredTailSec: 1,
      },
    });
    assert.equal(probeSpawnCount, 0, "unverified external media is rejected without ffmpeg");
    assert.equal(enqueueCount, 0, "typed coverage rejection happens before durable enqueue");
    assert.equal(refundCount, 1, "the route refunds its setup-time reservation");
    const rejected = telemetryEvents.find((event) => event.name === "broll_coverage_rejected");
    assert.ok(rejected);
    assert.deepEqual(rejected?.properties, {
      requestedWindowCount: 1,
      availableAssetCount: 0,
      distinctAssetCount: 0,
      coverageSegmentCount: 0,
      coverageGapCount: 0,
      coverageRepairCount: 1,
      coverageRatio: 0,
      uncoveredTailSec: 1,
      coverageRejected: true,
    });

    const tooLarge = await POST(new Request("https://example.test/api/videos/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fps: 30, shortVideoConfig: { bgVideos: Array.from({ length: 5_001 }, () => ({})), keywordPopups: [], voiceFile: "/v.mp3", durationInFrames: 30 } }),
    }));
    assert.equal(tooLarge.status, 400);
    assert.equal((await tooLarge.json()).error, "render_config_too_large");
    assert.equal(refundCount, 1, "nothing was reserved for it");

    // Pre-deploy queued or web broll-rerender jobs must never fall through to charging at render time.
    const sourceConfig = { bgVideos: [{ src: "/api/renders/a.mp4", start: 0, end: 1 }], keywordPopups: [], voiceFile: "/api/renders/voice.mp3", durationInFrames: 30 };
    videoJobs.set("src-job", {
      id: "src-job",
      userId: "route-user",
      status: "done",
      inputJson: JSON.stringify({ mode: "script" }),
      outputJson: JSON.stringify({ videoUrl: "/api/renders/base.mp4", preview: { config: sourceConfig } }),
    });
    videoJobs.set("pre-deploy-rerender", {
      id: "pre-deploy-rerender",
      userId: "route-user",
      status: "processing",
      inputJson: JSON.stringify({ mode: "broll-rerender", sourceJobId: "src-job", windowEdits: [] }),
      outputJson: null,
    });
    videoJobs.set("mcp-rerender", {
      id: "mcp-rerender",
      userId: "route-user",
      status: "processing",
      inputJson: JSON.stringify({ mode: "broll-rerender", sourceJobId: "src-job", mcpRootJobId: "src-job", mcpMustBeFree: true }),
      outputJson: null,
    });
    const reservesBefore = clipReserveCount + minuteReserveCount;
    for (let i = 0; i < rerenderSkipBudget.RERENDER_SKIP_RATE_PER_HOUR; i += 1) {
      rerenderSkipBudget.tryConsumeRerenderRate("route-user");
    }

    // Budget exhausted: unflagged broll-rerender (e.g. pre-deploy queued) → 409 FREE_RERENDERS_USED, no reserve.
    burnAlreadyPaid = true;
    serviceJobId = "pre-deploy-rerender";
    const overBudget = await POST(new Request("https://example.test/api/videos/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fps: 30, rerenderOf: { sourceJobId: "src-job" }, parentJobId: "pre-deploy-rerender", shortVideoConfig: sourceConfig }),
    }));
    assert.equal(overBudget.status, 409);
    assert.deepEqual((await overBudget.json()).error, {
      code: rerenderSkipBudget.FREE_RERENDERS_USED_CODE,
      message: rerenderSkipBudget.FREE_RERENDERS_USED_MESSAGE,
      provider: "heroai",
      retryable: false,
    });
    assert.equal(clipReserveCount + minuteReserveCount, reservesBefore, "over-budget broll-rerender reserves nothing");
    assert.equal(enqueueCount, 0);

    // Unpaid source: unflagged broll-rerender → 409 RERENDER_NOT_FREE, no reserve.
    burnAlreadyPaid = false;
    const unpaid = await POST(new Request("https://example.test/api/videos/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fps: 30, rerenderOf: { sourceJobId: "src-job" }, parentJobId: "pre-deploy-rerender", shortVideoConfig: sourceConfig }),
    }));
    assert.equal(unpaid.status, 409);
    assert.deepEqual((await unpaid.json()).error, {
      code: rerenderSkipBudget.RERENDER_NOT_FREE_CODE,
      message: rerenderSkipBudget.RERENDER_NOT_FREE_MESSAGE,
      provider: "heroai",
      retryable: false,
    });
    assert.equal(clipReserveCount + minuteReserveCount, reservesBefore, "unpaid broll-rerender reserves nothing");
    assert.equal(enqueueCount, 0);

    // MCP broll-rerender keeps its own agent code & message.
    burnAlreadyPaid = true;
    serviceJobId = "mcp-rerender";
    const mcpOver = await POST(new Request("https://example.test/api/videos/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fps: 30, rerenderOf: { sourceJobId: "src-job" }, parentJobId: "mcp-rerender", shortVideoConfig: sourceConfig }),
    }));
    assert.equal(mcpOver.status, 409);
    const mcpBody = await mcpOver.json();
    assert.equal(mcpBody.error?.code, "export_not_free");
    assert.notEqual(mcpBody.error?.message, rerenderSkipBudget.FREE_RERENDERS_USED_MESSAGE);
    assert.equal(clipReserveCount + minuteReserveCount, reservesBefore);
    assert.equal(enqueueCount, 0);

    console.log("All broll render route checks passed.");
  } finally {
    if (previousQueueMode === undefined) delete process.env.RENDER_VIA_QUEUE;
    else process.env.RENDER_VIA_QUEUE = previousQueueMode;
    if (previousMinuteQuota === undefined) delete process.env.MINUTE_QUOTA;
    else process.env.MINUTE_QUOTA = previousMinuteQuota;
    if (previousCreditsLive === undefined) delete process.env.CREDITS_LIVE;
    else process.env.CREDITS_LIVE = previousCreditsLive;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
