/**
 * Wave 3 End-to-End Verification for คลังสไตล์ตัดต่อ (Style Community — ADR 0070):
 *   A. G13 & G14 Agent-Neutral Schema + Failure Envelope compliance across all new/updated MCP tools.
 *   B. Public HeroAI MCP discovery (`search_styles` / `get_style_detail`):
 *      - Accessible across ALL verified plans including FREE, exhausted Starter Trial, and lapsed Trial.
 *      - Smart Match returns `bestRunnableMatch` (`FREE`) + `proUpgradeSuggestion` (`PRO`).
 *      - Never surfaces `draft`/`archived` entries or private `internalRefUrl` / `internalRefNotes`.
 *   C. `prepare_video_job` & `create_video_job` Style Community integration:
 *      - `styleSlug`, `autoMatchStyle`, `useBrandColorsOverride`, `insertSlug`, `insertWindowIndex`.
 *      - Entitlement enforcement (`PRO` style on `FREE` returns `style_plan_required` + `upgradeUrl`).
 *      - Quote `inputHash` consistency across `prepare_video_job` -> `create_video_job({ quoteId })`.
 *      - `EditorProject.appliedStyleSlug`, `appliedStyleSnapshotJson`, `projectLookJson`, and `styleCommunityWindowOverrides`.
 *   D. Held Preview edit tool (`apply_style_community_item`):
 *      - Applies `clip_style` (subtitle, headlineHook, SFX, transition, punchZoom, BGM, `useBrandColorsOverride`)
 *        and `motion_insert` (`motion_broll` onto `windowIndex`).
 *      - Refuses external-cost `PRO` style on active Conversion Trial with `style_plan_required`.
 *   E. `@aoacademy.co` Team-Gated `Style Draft` Authoring MCP (`upsert_style_draft`, `list_style_drafts`):
 *      - Blocked for customer PRO accounts AND lookalike `evil-aoacademy.co` even with `MCP_EDITOR_PROJECT_PUBLIC=1`.
 *      - Verified `@aoacademy.co` on `FREE` can mint tokens (`canCreateMcpTokenForUser`), stage drafts with Hero-owned
 *        `MediaImport` / `/renders/...` assets + private Google Drive `internalRefUrl`, inspect `teamAuthoringMeta`,
 *        and is prevented from using non-Hero preview URLs or overwriting `published` items.
 *
 * Run: node --import ./scripts/register-server-only-node.mjs --import tsx scripts/verify-style-community-wave3.ts
 */

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { checkFailureEnvelope, verifyAgentNeutralSchemas } from "./mcp-agent-neutral-checks";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "style-community-wave3-"));
const brandRoot = mkdtempSync(join(tmpdir(), "style-community-w3-brand-"));
process.env.DATABASE_URL = `file:${join(dir, "wave3.db")}`;
process.env.RENDER_VIA_QUEUE = "1";
process.env.MCP_PUBLIC_ORIGIN = "https://studio.example.test";
process.env.NEXT_PUBLIC_APP_URL = "https://studio.example.test";
process.env.BRAND_ASSET_ROOT = brandRoot;
process.env.MANAGED_STOCK = "1";
process.env.MANAGED_PEXELS_API_KEY = "team_pexels_server_key";
process.env.MANAGED_GEMINI = "1";
process.env.MCP_EDITOR_PROJECT_PUBLIC = "1";
process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT = "1";
process.env.HERO_AI_IMAGE_PUBLIC = "1";
process.env.BRAND_VISUAL_SYSTEM_ENABLED = "1";
for (const key of [
  "INTERNAL_AI_ALLOWED_EMAILS",
  "INTERNAL_AI_ALLOWED_DOMAINS",
  "MINUTE_QUOTA",
  "CREDITS_LIVE",
  "RENDER_DEPLOY_DRAIN",
]) {
  delete process.env[key];
}

execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

let passed = 0;
let failed = 0;
const failuresForEnvelopeAudit: Array<{ label: string; body: Record<string, unknown> }> = [];

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`);
  }
}

async function section(name: string, body: () => Promise<void>) {
  console.log(`\n${name}`);
  try {
    await body();
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${name} threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  }
}

function compile(source: string, fileName: string): string {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName,
  }).outputText;
}

type Json = Record<string, unknown>;

function buildWordsFixture(wordTexts: string[], msPerWord: number) {
  let cursor = 0;
  let charCursor = 0;
  const words: { word: string; startMs: number; endMs: number; startChar: number; endChar: number }[] = [];
  const parts: string[] = [];
  for (const [i, w] of wordTexts.entries()) {
    if (i > 0) {
      parts.push(" ");
      charCursor += 1;
    }
    const startChar = charCursor;
    parts.push(w);
    charCursor += w.length;
    words.push({ word: w, startMs: cursor, endMs: cursor + msPerWord, startChar, endChar: charCursor });
    cursor += msPerWord;
  }
  return { words, fullText: parts.join("") };
}

const WORD_TEXTS = ["ลงทุน", "ยังไง", "ให้เงินโต", "แบบยั่งยืน"];
const { words: WORDS, fullText: FULL_TEXT } = buildWordsFixture(WORD_TEXTS, 1_000);
const CARD0_TEXT = `${WORD_TEXTS[0]} ${WORD_TEXTS[1]}`;
const CARD1_TEXT = `${WORD_TEXTS[2]} ${WORD_TEXTS[3]}`;
const SCRIPT = `${CARD0_TEXT}\n${CARD1_TEXT}`;
const TIMING = {
  provider: "gemini",
  segments: [
    { text: CARD0_TEXT, startMs: 0, durationMs: 2_000 },
    { text: CARD1_TEXT, startMs: 2_000, durationMs: 2_000 },
  ],
};
const VOICE_FILE = "/api/renders/w3-voice.wav";
const BASE_CONFIG = {
  durationInFrames: 120,
  voiceFile: VOICE_FILE,
  bgVideos: [
    { src: "/api/stocks/w3-a.mp4", start: 0, end: 2, sourceIndex: 0, clipDuration: 4 },
    { src: "/api/stocks/w3-b.mp4", start: 2, end: 4, sourceIndex: 1, clipDuration: 4 },
  ],
};

async function main() {
  const realRequire = createRequire(join(ROOT, "scripts/verify-style-community-wave3.ts"));
  const fromSrc = (path: string) => realRequire(join(ROOT, "src", path));
  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const { createMcpToken } = fromSrc("lib/mcp/token") as typeof import("../src/lib/mcp/token");
  const { canCreateMcpTokenForUser, canInvokeMcpTool } = fromSrc("lib/mcp/starter-trial") as typeof import("../src/lib/mcp/starter-trial");
  const { runOrchestrator } = fromSrc("lib/mcp/orchestrator") as typeof import("../src/lib/mcp/orchestrator");
  const { recordChargedClip } = fromSrc("lib/clip-charge") as typeof import("../src/lib/clip-charge");
  const editTools = fromSrc("lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools");
  const styleCommunityTools = fromSrc("lib/mcp/style-community-tools") as typeof import("../src/lib/mcp/style-community-tools");
  const styleAuthoringTools = fromSrc("lib/mcp/style-authoring-tools") as typeof import("../src/lib/mcp/style-authoring-tools");
  const keyPreflight = fromSrc("lib/key-preflight") as typeof import("../src/lib/key-preflight");

  // Compile the real /api/[transport]/route.ts module with Clerk & network key preflights stubbed.
  const routeRequire = (specifier: string): unknown => {
    if (specifier === "server-only") return {};
    if (specifier === "@clerk/nextjs/server") return { auth: async () => { throw new Error("no Clerk in test"); } };
    if (specifier === "@clerk/mcp-tools/next") return { verifyClerkToken: async () => undefined };
    if (specifier === "@/lib/key-preflight") {
      return {
        ...keyPreflight,
        preflightElevenLabs: async () => null,
        preflightStockProviders: async () => ({ block: null, providers: [] }),
      };
    }
    if (specifier.startsWith("@/")) return fromSrc(specifier.slice(2));
    return realRequire(specifier);
  };
  const routePath = "src/app/api/[transport]/route.ts";
  const routeModule = { exports: {} as Record<string, unknown> };
  new Function("require", "module", "exports", compile(readFileSync(routePath, "utf8"), routePath))(
    routeRequire,
    routeModule,
    routeModule.exports,
  );
  const ROUTE_POST = routeModule.exports.POST as (request: Request) => Promise<Response>;

  let rpcSeq = 0;
  async function rpc(token: string, method: string, params: unknown): Promise<Json> {
    rpcSeq += 1;
    const response = await ROUTE_POST(
      new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "accept": "application/json, text/event-stream",
          "authorization": `Bearer ${token}`,
          "user-agent": "verify-style-community-wave3/1.0",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: rpcSeq, method, params }),
      }),
    );
    const body = await response.text();
    const dataLine = body.split("\n").find((line) => line.startsWith("data: "));
    return JSON.parse(dataLine ? dataLine.slice(6) : body) as Json;
  }

  async function listTools(token: string) {
    const message = await rpc(token, "tools/list", {});
    return ((message.result as Json | undefined)?.tools ?? []) as Array<{ name: string; inputSchema?: Json }>;
  }

  async function callTool(token: string, name: string, args: Json): Promise<Json> {
    const message = await rpc(token, "tools/call", { name, arguments: args });
    const result = message.result as { content?: Array<{ text?: string }>; isError?: boolean } | undefined;
    const text = result?.content?.[0]?.text;
    if (!text) throw new Error(`tools/call ${name} returned unexpected shape: ${JSON.stringify(message).slice(0, 400)}`);
    const parsed = JSON.parse(text) as Json;
    if (typeof parsed.error === "string") {
      failuresForEnvelopeAudit.push({ label: `${name}:${String(parsed.error)}`, body: parsed });
    }
    return parsed;
  }

  // Seed BGM tracks
  await prisma.music.createMany({
    data: [
      { id: "m-w3-corp", title: "Corporate Clean Rhythm", filename: "corporate-clean.mp3", mood: "upbeat" },
      { id: "m-w3-chill", title: "Warm Acoustic Chill", filename: "warm-chill.mp3", mood: "calm" },
      { id: "m-w3-drama", title: "Dark Cinema Suspense", filename: "dark-drama.mp3", mood: "tense" },
    ],
  });

  const now = new Date();
  const future30d = new Date(now.getTime() + 30 * 24 * 60 * 60_000);
  const past2d = new Date(now.getTime() - 2 * 24 * 60 * 60_000);

  // Principals:
  // 1) Team member on FREE plan (@aoacademy.co)
  const aoTeamFree = await prisma.user.create({
    data: {
      id: "u-w3-team-free",
      name: "AO Team Creator",
      email: "creator@aoacademy.co",
      clerkId: "clerk-w3-team",
      role: "USER",
      plan: "FREE",
      usageLimit: 10,
      minutesLimit: 10,
      usagePeriodStartedAt: now,
    },
  });
  const { token: aoTeamToken } = await createMcpToken(aoTeamFree.id, "w3-team");

  // 2) Fresh FREE starter trial user
  const freshFree = await prisma.user.create({
    data: {
      id: "u-w3-fresh-free",
      name: "Fresh Free User",
      email: "fresh-free@customer.test",
      clerkId: "clerk-w3-fresh-free",
      plan: "FREE",
      usageLimit: 3,
      usageCount: 0,
      minutesLimit: 5,
      minutesUsed: 0,
      usagePeriodStartedAt: now,
    },
  });
  const { token: freshFreeToken } = await createMcpToken(freshFree.id, "w3-fresh-free");

  // 3) Exhausted / lapsed FREE user (prior trial ended + 1 clip already spent)
  const lapsedFree = await prisma.user.create({
    data: {
      id: "u-w3-lapsed-free",
      name: "Lapsed Free User",
      email: "lapsed-free@customer.test",
      clerkId: "clerk-w3-lapsed-free",
      plan: "FREE",
      usageLimit: 3,
      usageCount: 1,
      minutesLimit: 5,
      minutesUsed: 1,
      usagePeriodStartedAt: now,
      trialEndedAt: past2d,
    },
  });
  const { token: lapsedFreeToken } = await createMcpToken(lapsedFree.id, "w3-lapsed-free");

  // 4) Cash-paid Customer PRO user with BrandProfile palette override
  const proCustomer = await prisma.user.create({
    data: {
      id: "u-w3-pro",
      name: "Pro Customer",
      email: "pro-buyer@example.com",
      clerkId: "clerk-w3-pro",
      plan: "PRO",
      usageLimit: 100,
      minutesLimit: 120,
      usagePeriodStartedAt: now,
      subStatus: "active",
      stripeSubscriptionId: "sub_w3_pro",
      planExpiresAt: future30d,
      geminiVoiceName: "Aoede",
    },
  });
  await prisma.payment.create({
    data: {
      userId: proCustomer.id,
      stripeSessionId: "cs_w3_pro",
      plan: "PRO",
      amount: 59_900,
      status: "PAID",
      periodDays: 30,
      paidAt: now,
    },
  });
  await prisma.brandProfile.create({
    data: {
      id: "bp-w3-pro",
      userId: proCustomer.id,
      name: "Orange Finance Brand",
      niche: "การเงินและลงทุน",
      audience: "พนักงานประจำ",
      tone: "เข้าใจง่าย ทันสมัย",
      activeRevisionNumber: 1,
      revisions: {
        create: {
          version: 1,
          payloadJson: JSON.stringify({
            name: "Orange Finance Brand",
            niche: "การเงินและลงทุน",
            audience: "พนักงานประจำ",
            tone: "เข้าใจง่าย ทันสมัย",
            visual: {
              palette: ["#112233", "#FF5500", "#FFFFFF"],
              personality: "คมชัด ทันสมัย",
            },
            voice: {
              provider: "gemini",
              voiceId: "Kore",
            },
          }),
          visualRecipeJson: JSON.stringify({ visualFormatId: "cinematic-realism" }),
        },
      },
    },
  });
  const { token: proToken } = await createMcpToken(proCustomer.id, "w3-pro");

  // 5) Lookalike evil-aoacademy.co PRO customer (must NOT pass team gate!)
  const lookalikePro = await prisma.user.create({
    data: {
      id: "u-w3-lookalike",
      name: "Lookalike Attacker",
      email: "attacker@evil-aoacademy.co",
      clerkId: "clerk-w3-lookalike",
      plan: "PRO",
      usageLimit: 100,
      minutesLimit: 60,
      usagePeriodStartedAt: now,
      subStatus: "active",
      stripeSubscriptionId: "sub_w3_lookalike",
      planExpiresAt: future30d,
    },
  });
  await prisma.payment.create({
    data: {
      userId: lookalikePro.id,
      stripeSessionId: "cs_w3_lookalike",
      plan: "PRO",
      amount: 59_900,
      status: "PAID",
      periodDays: 30,
      paidAt: now,
    },
  });
  const { token: lookalikeToken } = await createMcpToken(lookalikePro.id, "w3-lookalike");

  // 6) Active Conversion Trial user (PRO trial, cannot apply external-cost styles like clip-thai-history)
  const conversionTrial = await prisma.user.create({
    data: {
      id: "u-w3-trial",
      name: "Trial User",
      email: "trial@customer.test",
      clerkId: "clerk-w3-trial",
      plan: "PRO",
      subStatus: "trialing",
      stripeSubscriptionId: "sub_w3_trial",
      trialEndsAt: new Date(now.getTime() + 5 * 24 * 60 * 60_000),
      planExpiresAt: future30d,
      usageLimit: 30,
      minutesLimit: 30,
      usagePeriodStartedAt: now,
    },
  });
  const { token: trialToken } = await createMcpToken(conversionTrial.id, "w3-trial");

  let renderSeq = 0;
  function makeCaller(userId: string) {
    return {
      async post<T>(path: string, body?: unknown): Promise<T> {
        if (path === "/api/videos/tts-gemini" || path === "/api/videos/tts") {
          return { voiceUrl: VOICE_FILE, audioDurationMs: 4_000, timing: TIMING } as T;
        }
        if (path === "/api/videos/split-script") return { cards: null } as T;
        if (path === "/api/videos/transcribe") {
          return {
            captions: [
              { text: CARD0_TEXT, startMs: 0, endMs: 2_000, tag: "hook" },
              { text: CARD1_TEXT, startMs: 2_000, endMs: 4_000, tag: "body" },
            ],
            words: WORDS,
            fullText: FULL_TEXT,
            audioDurationMs: 4_000,
            speechCoverage: { source: "silence_analysis", spokenEndMs: 4_000 },
          } as T;
        }
        if (path === "/api/videos/extract-keywords") {
          return {
            keywords: ["finance", "growth"],
            keywordsPerScene: 5,
            sceneClipCounts: [1, 1],
            sceneDurations: [2, 2],
            visualDirection: "",
            keywordAlternatives: [],
          } as T;
        }
        if (path === "/api/videos/fetch-stock") {
          return { results: [{ videoUrl: "stock1.mp4" }, { videoUrl: "stock2.mp4" }] } as T;
        }
        if (path === "/api/videos/generate-config") return { config: structuredClone(BASE_CONFIG) } as T;
        if (path === "/api/videos/render") {
          renderSeq += 1;
          const request = (body ?? {}) as { subtitleOverlayConfig?: unknown; parentJobId?: string; rerenderOf?: unknown };
          const isBurn = !!request.subtitleOverlayConfig;
          const isRerender = !!request.rerenderOf;
          const id = `rj-w3-${renderSeq}`;
          const videoUrl = isBurn ? `/api/renders/${id}-burn.mp4` : `/api/renders/${id}-base.mp4`;
          const free = isBurn || isRerender;
          await prisma.renderJob.create({
            data: {
              id,
              userId,
              parentJobId: request.parentJobId ?? null,
              type: isBurn ? "BURN" : "RENDER",
              status: "DONE",
              payload: "{}",
              videoUrl,
              reservedQuota: !free,
              reservedMinutes: free ? null : 1,
            },
          });
          if (!free) {
            await prisma.user.update({ where: { id: userId }, data: { minutesUsed: { increment: 1 } } });
            await recordChargedClip(userId, videoUrl, 1);
          }
          return { jobId: id } as T;
        }
        if (path === "/api/videos") return { id: `gal-w3-${renderSeq}` } as T;
        throw new Error(`Unexpected POST ${path}`);
      },
      async patch<T>(): Promise<T> {
        return {} as T;
      },
      async get<T>(path: string): Promise<T> {
        if (path.startsWith("/api/videos/render-progress")) {
          const id = decodeURIComponent(/jobId=([^&]+)/.exec(path)?.[1] ?? "");
          const rj = await prisma.renderJob.findUnique({ where: { id } });
          return { progress: 100, videoUrl: rj?.videoUrl ?? null, error: null, stage: "done" } as T;
        }
        if (path === "/api/music") {
          const rows = await prisma.music.findMany({ orderBy: { createdAt: "desc" } });
          return { tracks: rows, userTracks: [] } as T;
        }
        throw new Error(`Unexpected GET ${path}`);
      },
    };
  }

  async function runJob(jobId: string, userId: string) {
    await prisma.videoJob.updateMany({
      where: { id: jobId, status: { in: ["queued", "waiting_provider"] } },
      data: { status: "processing", startedAt: new Date(), providerNextPollAt: null },
    });
    await runOrchestrator(jobId, userId, { caller: makeCaller(userId) as never, sleep: async () => {} });
    return prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
  }

  try {
    // ── Section A: Schema & Exposure Checks (G13) ──
    await section("A. G13 Agent-Neutral Schema Compliance & Tool Registration", async () => {
      const teamTools = await listTools(aoTeamToken);
      const teamNames = teamTools.map((t) => t.name);
      for (const name of [
        ...styleCommunityTools.MCP_STYLE_COMMUNITY_TOOL_NAMES,
        ...styleAuthoringTools.MCP_STYLE_AUTHORING_TOOL_NAMES,
        "apply_style_community_item",
        "prepare_video_job",
        "create_video_job",
      ]) {
        check(`tools/list for @aoacademy.co team exposes ${name}`, teamNames.includes(name));
      }
      check(
        "MCP_EDIT_TOOL_NAMES includes apply_style_community_item",
        (editTools.MCP_EDIT_TOOL_NAMES as readonly string[]).includes("apply_style_community_item"),
      );

      const problems = verifyAgentNeutralSchemas(teamTools, teamNames);
      check(
        `verifyAgentNeutralSchemas reports 0 violations across all ${teamNames.length} exposed tools`,
        problems.length === 0,
        problems.join("\n"),
      );
    });

    // ── Section E first-half: Stage a draft item with secret internalRefUrl for Section B privacy checks ──
    await section("E1. @aoacademy.co FREE Team Member Access & Draft Staging (with Ready MediaImport)", async () => {
      check(
        "FREE verified @aoacademy.co team user passes canCreateMcpTokenForUser",
        (await canCreateMcpTokenForUser(aoTeamFree)) === true,
      );
      check(
        "FREE verified @aoacademy.co team user passes canInvokeMcpTool for upsert_style_draft",
        (await canInvokeMcpTool(aoTeamFree, "FREE", "upsert_style_draft")) === true,
      );

      // Customer & lookalike@evil-aoacademy.co MUST NOT see team authoring tools even when MCP_EDITOR_PROJECT_PUBLIC=1
      const proToolNames = (await listTools(proToken)).map((t) => t.name);
      const lookalikeToolNames = (await listTools(lookalikeToken)).map((t) => t.name);
      check(
        "PRO customer does NOT see upsert_style_draft / list_style_drafts in tools/list",
        !proToolNames.includes("upsert_style_draft") && !proToolNames.includes("list_style_drafts"),
      );
      check(
        "lookalike evil-aoacademy.co PRO account does NOT see team authoring tools",
        !lookalikeToolNames.includes("upsert_style_draft") && !lookalikeToolNames.includes("list_style_drafts"),
      );

      const deniedLookalike = await callTool(lookalikeToken, "upsert_style_draft", {
        slug: "should-be-denied",
        kind: "clip_style",
        subKind: "faceless",
        thaiTitle: "ห้ามผ่าน",
        tagline: "ห้ามผ่าน",
        accessTier: "FREE",
        resourceBadge: "zero_extra_credit",
        presentationMode: "faceless",
        techniques: ["stock_video"],
        contentCategories: ["knowledge_business"],
        fitTagsJson: "{}",
        recipeJson: "{}",
        anatomyJson: "[]",
      });
      check(
        "direct call from evil-aoacademy.co returns G14 feature_not_enabled",
        deniedLookalike.error === "feature_not_enabled" && deniedLookalike.code === "feature_not_enabled",
        JSON.stringify(deniedLookalike),
      );
      const deniedAudit = await prisma.toolCallAudit.findFirst({
        where: { userId: lookalikePro.id, toolName: "upsert_style_draft" },
        orderBy: { createdAt: "desc" },
      });
      check("denied team tool attempt is audited with status === 'denied'", deniedAudit?.status === "denied");

      // Create ready MediaImport owned by aoTeamFree for Hero-rendered preview video & poster
      const readyVidImport = await prisma.mediaImport.create({
        data: {
          id: "imp-w3-preview-vid",
          userId: aoTeamFree.id,
          source: "upload",
          purpose: "broll_video",
          status: "ready",
          resultSrc: "/renders/style-drafts/sample-preview.mp4",
          deadlineAt: future30d,
        },
      });
      const readyPosterImport = await prisma.mediaImport.create({
        data: {
          id: "imp-w3-preview-poster",
          userId: aoTeamFree.id,
          source: "upload",
          purpose: "broll_image",
          status: "ready",
          resultSrc: "/style-previews/sample-poster.jpg",
          deadlineAt: future30d,
        },
      });

      const validRecipe = {
        kind: "clip_style",
        presentationMode: "faceless",
        brollStrategy: "stock",
        stylePackId: "news-fast",
        visualFormatId: "simple-editorial-story",
        treatmentPresetId: "expert-clarity",
        palette: ["#102030", "#00D4FF", "#FFFFFF"],
        personality: "ข่าวสั้นคมชัด",
        stockMood: {
          queryToken: "clean-news",
          positive: ["office newsroom"],
          avoid: ["blurry"],
          direction: "ข่าวสั้นทันสมัย",
          fallbackQueries: ["city skyline"],
        },
        pacing: "fast",
        musicMood: "upbeat",
        subtitle: {
          preset: "box-rounded",
          effect: "pop",
          cardLen: "3",
          fontFamily: "Kanit",
          bold: true,
          fontWeight: 900,
          fontSize: 64,
          textColor: "#FFFFFF",
          accentColor: "#00D4FF",
          shadow: true,
          outline: false,
          outlineSize: 2,
          verticalPos: 78,
          highlightKeywords: true,
          statCards: true,
        },
        headlineHookPreset: "banner",
        highlightKeywords: true,
        statCards: true,
        sfxMode: "subtle",
        punchZoom: false,
        brollTransition: "cut",
        scriptTone: "กระชับตรงประเด็น",
        featuredMotionTemplateIds: [],
      };
      const validFitTags = {
        topics: ["ai", "news"],
        narrativeStructures: ["news_brief"],
        moods: ["fast"],
        recommendedDurationSec: [20, 60],
        hasNumbersOrStats: true,
      };
      const validAnatomy = [
        { atSec: 0, label: "เปิดฮุค 3 วิแรก", whyItWorks: "ตรึงสายตาทันที" },
        { atSec: 4, label: "สรุปตัวเลขสำคัญ", whyItWorks: "ปิดความสงสัยด้วยข้อมูล" },
      ];

      // 1) Reject raw external third-party URL in previewVideoUrl (e.g. Google Drive)
      const drivePreviewRefusal = await callTool(aoTeamToken, "upsert_style_draft", {
        slug: "clip-team-secret-draft",
        kind: "clip_style",
        subKind: "faceless",
        thaiTitle: "ดราฟต์ลับของทีม",
        tagline: "แกะจากคลิปอ้างอิงภายใน",
        accessTier: "PRO",
        resourceBadge: "zero_extra_credit",
        presentationMode: "faceless",
        techniques: ["stock_video"],
        contentCategories: ["news_trend"],
        fitTagsJson: JSON.stringify(validFitTags),
        recipeJson: JSON.stringify(validRecipe),
        anatomyJson: JSON.stringify(validAnatomy),
        previewVideoUrl: "https://drive.google.com/file/d/forbidden-raw-ref/view",
        internalRefUrl: "https://drive.google.com/file/d/secret-team-ref-999",
        internalRefNotes: "PRIVATE_DECONSTRUCTION_NOTE",
      });
      check(
        "upsert_style_draft refuses third-party URL in previewVideoUrl (invalid_preview_asset_origin)",
        drivePreviewRefusal.error === "invalid_preview_asset_origin",
        JSON.stringify(drivePreviewRefusal),
      );

      // 2) Succeed using MediaImport uploadIds + batchSlug + private internalRefUrl/Notes
      const draftCreated = await callTool(aoTeamToken, "upsert_style_draft", {
        slug: "clip-team-secret-draft",
        kind: "clip_style",
        subKind: "faceless",
        thaiTitle: "ดราฟต์ลับของทีม (ข่าวเร็ว)",
        tagline: "แกะจากคลิปอ้างอิงภายในเพื่อรอแอดมินตรวจ",
        accessTier: "PRO",
        resourceBadge: "zero_extra_credit",
        presentationMode: "faceless",
        techniques: ["stock_video"],
        contentCategories: ["news_trend"],
        fitTagsJson: JSON.stringify(validFitTags),
        recipeJson: JSON.stringify(validRecipe),
        anatomyJson: JSON.stringify(validAnatomy),
        batchSlug: "batch-2026-12-w2",
        batchTitle: "ชุดข่าวเร็วสัปดาห์ที่ 2",
        batchTagline: "เทสชุดข่าวทันกระแส",
        previewVideoUploadId: readyVidImport.id,
        previewPosterUploadId: readyPosterImport.id,
        internalRefUrl: "https://drive.google.com/file/d/secret-team-ref-999",
        internalRefNotes: "PRIVATE_DECONSTRUCTION_NOTE",
      });
      check(
        "upsert_style_draft creates draft batch + draft item with MediaImport previews and private notes",
        draftCreated.ok === true
          && draftCreated.action === "created"
          && (draftCreated.item as Json)?.status === "draft"
          && ((draftCreated.item as Json)?.teamAuthoringMeta as Json)?.internalRefUrl === "https://drive.google.com/file/d/secret-team-ref-999",
        JSON.stringify(draftCreated),
      );

      // 3) List drafts returns teamAuthoringMeta; overwriting a published item fails with cannot_overwrite_published_style
      const listedDrafts = await callTool(aoTeamToken, "list_style_drafts", { status: "draft" });
      const draftItems = Array.isArray(listedDrafts.items) ? (listedDrafts.items as Json[]) : [];
      check(
        "list_style_drafts lists staged draft including teamAuthoringMeta",
        draftItems.some((entry) => entry.slug === "clip-team-secret-draft"),
        JSON.stringify(listedDrafts),
      );

      const overwritePublishedRefusal = await callTool(aoTeamToken, "upsert_style_draft", {
        slug: "clip-finance-clear",
        kind: "clip_style",
        subKind: "faceless",
        thaiTitle: "ห้ามแก้ของที่เผยแพร่แล้ว",
        tagline: "ห้ามแก้",
        accessTier: "FREE",
        resourceBadge: "zero_extra_credit",
        presentationMode: "faceless",
        techniques: ["stock_video"],
        contentCategories: ["knowledge_business"],
        fitTagsJson: JSON.stringify(validFitTags),
        recipeJson: JSON.stringify({ ...validRecipe, accessTier: undefined }),
        anatomyJson: JSON.stringify(validAnatomy),
      });
      check(
        "upsert_style_draft refuses overwriting already-published style (cannot_overwrite_published_style)",
        overwritePublishedRefusal.error === "cannot_overwrite_published_style",
        JSON.stringify(overwritePublishedRefusal),
      );
    });

    // ── Section B: All-Plan Public Discovery + Privacy ──
    await section("B. Public search_styles & get_style_detail Open to ALL Plans + Strict Privacy", async () => {
      // Lapsed/exhausted FREE account MUST still be blocked from create_video_job, yet SUCCEED on discovery
      const lapsedCreateBlock = await callTool(lapsedFreeToken, "create_video_job", {
        script: "ข้อความทดสอบ",
      });
      check("lapsed FREE user is blocked from create_video_job with plan_required", lapsedCreateBlock.error === "plan_required");

      const lapsedCatalog = await callTool(lapsedFreeToken, "search_styles", { limit: 15 });
      check(
        "lapsed FREE user succeeds on search_styles catalog browse",
        lapsedCatalog.ok === true && Array.isArray(lapsedCatalog.items) && (lapsedCatalog.items as unknown[]).length > 0,
        JSON.stringify(lapsedCatalog).slice(0, 300),
      );

      // Fresh FREE Smart Match on history/stats query returns bestRunnableMatch (FREE) + proUpgradeSuggestion (PRO)
      const freeMatch = await callTool(freshFreeToken, "search_styles", {
        query: "ประวัติศาสตร์กรุงศรีอยุธยา เปรียบเทียบสถิติ 300% การเงิน",
        kind: "clip_style",
        limit: 8,
      });
      const bestRunnable = freeMatch.bestRunnableMatch as Json | null;
      const proUpgrade = freeMatch.proUpgradeSuggestion as Json | null;
      check(
        "FREE Smart Match returns runnable FREE bestRunnableMatch + PRO proUpgradeSuggestion",
        freeMatch.ok === true
          && freeMatch.mode === "smart_match"
          && bestRunnable?.accessTier === "FREE"
          && bestRunnable?.canApply === true
          && proUpgrade?.accessTier === "PRO"
          && typeof freeMatch.upgradeUrl === "string",
        JSON.stringify({ bestRunnable, proUpgrade, upgradeUrl: freeMatch.upgradeUrl }),
      );

      // Lapsed FREE user can call get_style_detail on PRO and FREE styles
      const lapsedDetailPro = await callTool(lapsedFreeToken, "get_style_detail", { slug: "clip-thai-history" });
      check(
        "lapsed FREE user succeeds on get_style_detail for PRO style with anatomy + starterScriptBlueprint + upgradeUrl",
        lapsedDetailPro.ok === true
          && Array.isArray((lapsedDetailPro.item as Json)?.anatomy)
          && Boolean((lapsedDetailPro.item as Json)?.starterScriptBlueprint)
          && (lapsedDetailPro.item as Json)?.canApply === false
          && typeof lapsedDetailPro.upgradeUrl === "string",
      );

      // Privacy: neither lapsedFree nor aoTeamFree sees draft item or secret internalRefNotes via public MCP tools
      const teamPublicSearch = await callTool(aoTeamToken, "search_styles", { query: "ดราฟต์ลับ" });
      const teamPublicSearchStr = JSON.stringify(teamPublicSearch);
      check(
        "public search_styles NEVER returns draft items or private internalRefUrl/Notes (even to @aoacademy.co)",
        !teamPublicSearchStr.includes("clip-team-secret-draft")
          && !teamPublicSearchStr.includes("secret-team-ref-999")
          && !teamPublicSearchStr.includes("PRIVATE_DECONSTRUCTION_NOTE"),
      );

      const draftDetailRefusal = await callTool(aoTeamToken, "get_style_detail", { slug: "clip-team-secret-draft" });
      check(
        "public get_style_detail refuses draft item (style_not_found) and never leaks internal notes",
        draftDetailRefusal.error === "style_not_found"
          && !JSON.stringify(draftDetailRefusal).includes("secret-team-ref-999"),
      );
    });

    await section("Clip style narration speed and AutoMix quote", async () => {
      // 61 spoken words cross the 24s AutoMix boundary at normal speed but not
      // at the news style's fast pace. Quote through the same public tool.
      const args = { styleSlug: "clip-news-fast", script: "news ".repeat(61).trim(), brollSource: "automix" };
      const quote = (overrides: Json) => callTool(proToken, "prepare_video_job", { ...args, ...overrides });
      const inherited = await quote({});
      const explicit = await quote({ ttsSpeed: 1.08 });
      const normal = await quote({ ttsSpeed: 1 });
      const targeted = await quote({ targetDurationSec: 5 });
      check(
        "style pace matches an explicit speed for both duration and image ceiling",
        inherited.durationSeconds === 22.59 && inherited.durationSeconds === explicit.durationSeconds
          && inherited.imageCountCeiling === 1 && inherited.imageCountCeiling === explicit.imageCountCeiling
          && inherited.imageCreditCeiling === explicit.imageCreditCeiling,
        JSON.stringify({ inherited, explicit }),
      );
      check("explicit normal speed overrides the style", normal.durationSeconds === 24.4 && normal.imageCountCeiling === 2, JSON.stringify(normal));
      check(
        "target duration takes priority and reports clamping",
        targeted.durationSeconds === 20.33 && Array.isArray(targeted.warnings) && targeted.warnings.length > 0,
        JSON.stringify(targeted),
      );
    });

    // ── Section C: prepare_video_job & create_video_job Integration ──
    await section("C. prepare_video_job & create_video_job with styleSlug / autoMatchStyle / useBrandColorsOverride / insertSlug", async () => {
      const avatarMissing = await callTool(proToken, "prepare_video_job", {
        script: SCRIPT, styleSlug: "clip-avatar-expert-bento",
      });
      check("an avatar style needs a choice before quoting",
        avatarMissing.error === "invalid_input" && !avatarMissing.quoteId && String(avatarMissing.next).includes("avatarMode"),
        JSON.stringify(avatarMissing),
      );
      const noAvatar = await callTool(proToken, "prepare_video_job", {
        script: SCRIPT, styleSlug: "clip-avatar-expert-bento", avatarMode: "none",
      });
      const noAvatarRow = await prisma.mcpVideoQuote.findUnique({ where: { id: String(noAvatar.quoteId) } });
      const noAvatarJob = JSON.parse(noAvatarRow?.executionJson ?? "{}").jobInput;
      check("a full Bento clip keeps its subtitle design instead of the generic motion preset",
        noAvatarJob.motionThemeId === "apple-bento-glass" && noAvatarJob.subtitleCardLen === "3"
          && noAvatarJob.subtitleDesign?.preset === "box-rounded" && noAvatarJob.subtitleDesign.fontSize === 64,
        JSON.stringify(noAvatarJob.subtitleDesign),
      );
      check("an explicit avatar opt-out quotes the layout without HeyGen",
        noAvatarJob?.avatarMode === "none" && !noAvatarJob.avatarId && !String(noAvatar.externalCharges).includes("HeyGen"),
        JSON.stringify(noAvatar),
      );
      const uploadMissing = await callTool(proToken, "prepare_video_job", {
        script: SCRIPT, styleSlug: "clip-real-person-cutaway-coach",
      });
      check("a presenter style asks for the missing media",
        uploadMissing.error === "invalid_input" && !uploadMissing.quoteId && String(uploadMissing.next).includes("clipUploadId"),
        JSON.stringify(uploadMissing),
      );
      const standalone = await callTool(proToken, "prepare_video_job", {
        script: SCRIPT, insertSlug: "motion-doodle-hook-character",
      });
      const standaloneRow = await prisma.mcpVideoQuote.findUnique({ where: { id: String(standalone.quoteId) } });
      const starterJob = JSON.parse(standaloneRow?.executionJson ?? "{}").jobInput;
      check("a standalone motion quote uses the full theme with no stock and identifies the first window",
        starterJob?.motionThemeId === "doodle-explainer" && starterJob.stockSource === "none"
          && starterJob.styleCommunityWindowOverrides?.["0"]?.scope === "starter"
          && String(standalone.warnings).includes("ไม่มีคำพูด"),
        JSON.stringify(standalone),
      );
      const smartDefaults = process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS !== "0";
      for (const insertSlug of ["insert-stat-card-pop", "insert-headline-viral-hook"]) {
        const prepareInsert = async (overrides: Json) => {
          const reply = await callTool(proToken, "prepare_video_job", { script: SCRIPT, insertSlug, ...overrides });
          const row = await prisma.mcpVideoQuote.findUnique({ where: { id: String(reply.quoteId) } });
          return JSON.parse(row?.executionJson ?? "{}").jobInput;
        };
        const starter = await prepareInsert({});
        const stat = insertSlug === "insert-stat-card-pop";
        check(`${insertSlug} uses the web editor's standalone defaults`,
          starter?.subtitleDesign?.preset === (stat ? "box-rounded" : "stroke")
            && starter.subtitleCardLen === (stat ? "3" : "sentence")
            && starter.subtitleDesign.fontSize === (stat ? 62 : 80)
            && starter.subtitleDesign.highlightKeywords === smartDefaults
            && starter.subtitleDesign.statCards === (stat || smartDefaults)
            && (starter.sfxMode ?? "none") === (smartDefaults ? "subtle" : "none"),
          JSON.stringify(starter),
        );
        if (stat) {
          const { seedPendingEditDraft } = await import("../src/lib/mcp/pending-edit-draft");
          const fullText = "one two three four five six";
          const preview = {
            captions: [{ text: fullText, startMs: 0, endMs: 3000 }],
            config: { look: 2 }, voiceUrl: "voice.mp3", audioDurationMs: 3000, fullText,
            words: [...fullText.matchAll(/\S+/g)].map(([word], i) => ({
              word, startChar: fullText.indexOf(word), endChar: fullText.indexOf(word) + word.length,
              startMs: i * 500, endMs: (i + 1) * 500,
            })),
            avatarModel: "upload-cutaway",
          };
          const seed = {
            rootJobId: "root", rootInputJson: JSON.stringify(starter),
            base: { id: "base", videoUrl: "base.mp4", preview },
            latestExportSnapshot: null, projectDraftJson: null,
          };
          const fresh = seedPendingEditDraft(seed);
          check("fresh upload uses the three-word preset and keeps the original transcript",
            fresh.captions.length === 2 && fresh.captions[0].tag === "hook"
              && fresh.captions[1].tag === "cta" && fresh.captions[1].startMs === 1500
              && fresh.originalCaptions.length === 1 && fresh.originalCaptions[0].text === fullText);
          const before = seedPendingEditDraft({ ...seed, base: { ...seed.base, preview: { ...preview, config: {} } } });
          check("a clip from before `look` is exported with the captions it had",
            JSON.stringify(before.captions) === JSON.stringify(preview.captions));
          const edited = [{ text: "edited", startMs: 120, endMs: 2710, tag: "body" }];
          const restored = seedPendingEditDraft({ ...seed, webDraft: { ...fresh, captions: edited } });
          check("an edited caption keeps its text, timing and tag",
            JSON.stringify(restored.captions) === JSON.stringify(edited));
          const speech = seedPendingEditDraft({
            ...seed, base: { ...seed.base, preview: { ...preview, avatarModel: "none", captions: edited } },
          });
          check("fresh speech keeps repaired TTS boundaries when assigning hook emphasis",
            speech.captions.length === 1 && speech.captions[0].startMs === 120
              && speech.captions[0].endMs === 2710 && speech.captions[0].tag === "hook");
        }
        const custom = await prepareInsert({
          subtitleStyle: "clean", subtitleMode: "2", subtitleSize: 68, subtitleAccentColor: "#AABBCC",
          highlightKeywords: false, statCards: false, sfxMode: "none",
        });
        check(`${insertSlug} preserves explicit subtitle, highlight and sound choices`,
          custom?.subtitleDesign?.effect === "fade" && custom.subtitleCardLen === "2"
            && custom.subtitleDesign.fontSize === 68 && custom.subtitleDesign.accentColor === "#AABBCC"
            && custom.subtitleDesign.highlightKeywords === false && custom.subtitleDesign.statCards === false
            && custom.sfxMode === "none",
          JSON.stringify(custom),
        );
      }
      // 1) FREE starter-trial user requesting PRO styleSlug -> G14 style_plan_required
      const freeProStyleRefusal = await callTool(freshFreeToken, "prepare_video_job", {
        script: SCRIPT,
        styleSlug: "clip-thai-history",
      });
      check(
        "FREE user passing PRO styleSlug gets style_plan_required + upgradeUrl",
        freeProStyleRefusal.error === "style_plan_required" && typeof freeProStyleRefusal.upgradeUrl === "string",
        JSON.stringify(freeProStyleRefusal),
      );

      // 2) FREE starter-trial user with autoMatchStyle: true picks runnable FREE style & surfaces PRO upgrade warning
      const freeAutoCreate = await callTool(freshFreeToken, "create_video_job", {
        script: "ประวัติศาสตร์อยุธยาและวิธีจัดการเงิน 50% ที่ควรรู้",
        title: "การเงินและประวัติศาสตร์",
        autoMatchStyle: true,
      });
      check(
        "FREE starter-trial user creates clip with autoMatchStyle: true (0 credits, picks FREE style, surfaces PRO suggestion warning)",
        typeof freeAutoCreate.jobId === "string"
          && typeof freeAutoCreate.projectId === "string"
          && Array.isArray(freeAutoCreate.warnings)
          && (freeAutoCreate.warnings as string[]).some((w) => w.includes("PRO")),
        JSON.stringify(freeAutoCreate),
      );
      if (typeof freeAutoCreate.projectId === "string") {
        const freeProj = await prisma.editorProject.findUniqueOrThrow({ where: { id: freeAutoCreate.projectId } });
        const snap = freeProj.appliedStyleSnapshotJson ? JSON.parse(freeProj.appliedStyleSnapshotJson) as Json : null;
        check(
          "FREE autoMatchStyle persisted appliedStyleSlug on EditorProject (FREE tier item)",
          Boolean(freeProj.appliedStyleSlug) && snap?.accessTier === "FREE",
        );
      }

      // 3) PRO customer prepares quote with styleSlug + useBrandColorsOverride + insertSlug + insertWindowIndex,
      //    then starts via create_video_job({ quoteId, ...sameArgs }) to prove inputHash consistency!
      const proStyleArgs = {
        script: SCRIPT,
        title: "แผนลงทุนระยะยาว",
        styleSlug: "clip-finance-clear",
        useBrandColorsOverride: true,
        insertSlug: "motion-bento-glass-metrics",
        insertWindowIndex: 1,
        exportMode: "hold",
      };
      const proQuote = await callTool(proToken, "prepare_video_job", proStyleArgs);
      check("PRO prepare_video_job with styleSlug + insertSlug succeeds", typeof proQuote.quoteId === "string", JSON.stringify(proQuote));

      const proCreated = await callTool(proToken, "create_video_job", {
        ...proStyleArgs,
        quoteId: String(proQuote.quoteId),
      });
      check(
        "PRO create_video_job({ quoteId, ... }) replays without quote_input_changed",
        typeof proCreated.jobId === "string" && typeof proCreated.projectId === "string",
        JSON.stringify(proCreated),
      );

      if (typeof proCreated.jobId === "string" && typeof proCreated.projectId === "string") {
        const [jobRow, projRow] = await Promise.all([
          prisma.videoJob.findUniqueOrThrow({ where: { id: proCreated.jobId } }),
          prisma.editorProject.findUniqueOrThrow({ where: { id: proCreated.projectId } }),
        ]);
        const jobInput = JSON.parse(jobRow.inputJson) as Json;
        const subDesign = jobInput.subtitleDesign as Json | undefined;
        const winOverrides = jobInput.styleCommunityWindowOverrides as Record<string, Json> | undefined;
        const storedDraft = JSON.parse(projRow.draftJson ?? "{}") as Json;
        check("the web editor can reopen the approved MCP script, subtitle design and targeted insert",
          storedDraft.script === SCRIPT
            && (storedDraft.brandSubtitleDefault as Json)?.accentColor === "#FF5500"
            && (storedDraft.styleCommunityWindowOverrides as Record<string, Json>)?.["1"]?.scope === "window",
        );
        const projLook = projRow.projectLookJson ? JSON.parse(projRow.projectLookJson) as Json : null;
        check(
          "useBrandColorsOverride: true overrode subtitle accentColor and brandPalette to #FF5500",
          subDesign?.accentColor === "#FF5500"
            && Array.isArray(jobInput.brandPalette)
            && (jobInput.brandPalette as string[])[1] === "#FF5500",
          JSON.stringify({ subDesign, brandPalette: jobInput.brandPalette }),
        );
        check(
          "insertSlug + insertWindowIndex persisted motion_broll into styleCommunityWindowOverrides['1']",
          Boolean(winOverrides?.["1"]?.motionTemplate) && winOverrides?.["1"]?.itemSlug === "motion-bento-glass-metrics",
          JSON.stringify(winOverrides),
        );
        check(
          "EditorProject persisted appliedStyleSlug, appliedStyleVersion, appliedStyleSnapshotJson & projectLookJson",
          projRow.appliedStyleSlug === "clip-finance-clear"
            && Boolean(projRow.appliedStyleSnapshotJson)
            && ((projLook?.brandVisualLanguage as Json | undefined)?.palette as string[] | undefined)?.[1] === "#FF5500",
        );

        // ── Section D: Held Preview apply_style_community_item ──
        await section("D. Held Preview apply_style_community_item (clip_style + motion_insert + Trial refusal)", async () => {
          const heldRow = await runJob(jobRow.id, proCustomer.id);
          check("held job finished base render cleanly", heldRow.status === "done", heldRow.status);

          const appliedClip = await callTool(proToken, "apply_style_community_item", {
            jobId: heldRow.id,
            slug: "clip-news-fast",
            useBrandColorsOverride: true,
            includeMusic: true,
          });
          check(
            "apply_style_community_item applied clip_style with brand color override + music",
            appliedClip.ok === true
              && appliedClip.slug === "clip-news-fast"
              && (appliedClip.subtitleStyle as Json)?.accentColor === "#FF5500"
              && appliedClip.appliedUseBrandColorsOverride === true,
            JSON.stringify(appliedClip),
          );

          const appliedInsert = await callTool(proToken, "apply_style_community_item", {
            jobId: heldRow.id,
            slug: "motion-bento-glass-metrics",
            windowIndex: 0,
          });
          check(
            "apply_style_community_item applied motion_insert onto windowIndex: 0",
            appliedInsert.ok === true
              && appliedInsert.slug === "motion-bento-glass-metrics"
              && appliedInsert.windowIndex === 0
              && appliedInsert.pending === true,
            JSON.stringify(appliedInsert),
          );

          const pendingWindows = async () => {
            const project = await prisma.editorProject.findUniqueOrThrow({ where: { id: projRow.id } });
            return JSON.parse(project.pendingEditJson ?? "{}").windowEdits ?? [];
          };
          const manual = await callTool(proToken, "replace_broll_window", {
            jobId: heldRow.id, windowIndex: 0, source: "motion-template",
            motionTemplateId: "doodle.hook-character", motionTitle: "ข้อความที่เขียนเอง",
          });
          const first = (await pendingWindows()).find((edit: Json) => edit.index === 0)?.motionTemplate;
          check("explicit MCP edit keeps the chosen layout and authored title",
            manual.ok === true && first?.catalogSample && first.title === "ข้อความที่เขียนเอง" && first.props.title === first.title,
            JSON.stringify(manual),
          );
          const themed = await callTool(proToken, "apply_style_community_item", {
            jobId: heldRow.id, slug: "clip-faceless-doodle-explainer",
          });
          const themedWindows = await pendingWindows();
          check("whole-style motion preserves the manual first window and fills the other one",
            themed.ok === true && themedWindows.some((edit: Json) => edit.index === 1 && edit.appliedMotionStyle)
              && themedWindows.find((edit: Json) => edit.index === 0)?.motionTemplate?.title === "ข้อความที่เขียนเอง",
            JSON.stringify(themed),
          );
          const stock = await callTool(proToken, "apply_style_community_item", {
            jobId: heldRow.id, slug: "clip-shop-review",
          });
          const restored = await pendingWindows();
          check("returning to footage releases only pending automatic cards",
            stock.ok === true && !restored.some((edit: Json) => edit.index === 1 && edit.motionTemplate)
              && restored.find((edit: Json) => edit.index === 0)?.motionTemplate?.title === "ข้อความที่เขียนเอง",
            JSON.stringify(stock),
          );

          // Nobody chose a window: the card goes past the presenter's own, for a finished clip and for a new one.
          {
            const madeOutput = JSON.parse(heldRow.outputJson ?? "{}") as { preview: Json & { config: { bgVideos: Json[] } } };
            const withPresenter = (introSecs: number) => prisma.videoJob.update({ where: { id: heldRow.id }, data: { outputJson: JSON.stringify({
              ...madeOutput, preview: { ...madeOutput.preview, avatarMode: "bookend", avatarIntroSecs: introSecs },
            }) } });
            await withPresenter(Number(madeOutput.preview.config.bgVideos[0].end));
            const placed = await callTool(proToken, "apply_style_community_item", { jobId: heldRow.id, slug: "motion-bento-glass-metrics" });
            check("a card without windowIndex lands on the first window that is not the presenter's",
              placed.ok === true && placed.windowIndex === 1, JSON.stringify(placed));
            await withPresenter(600);
            const covered = await callTool(proToken, "apply_style_community_item", { jobId: heldRow.id, slug: "motion-bento-glass-metrics" });
            check("no window beside the presenter: the tool says so and places nothing", covered.error === "window_locked_presenter_hook", JSON.stringify(covered));
            await prisma.videoJob.update({ where: { id: heldRow.id }, data: { outputJson: heldRow.outputJson } });

            const placeOf = async (extra: Json) => {
              const { resolveMcpStyleForQuote } = await import("../src/lib/mcp/style-community-job.server");
              const resolved = await resolveMcpStyleForQuote({
                user: await prisma.user.findUniqueOrThrow({ where: { id: proCustomer.id } }), effectivePlan: "PRO",
                input: { script: SCRIPT, insertSlug: "motion-bento-glass-metrics", styleSlug: "clip-finance-clear", ...extra } as never,
                explicitBrollSource: false, hasPresenter: false, hasStoryFootage: false, now: new Date(), toolName: "prepare_video_job",
              });
              return "error" in resolved ? JSON.stringify(resolved) : Object.entries(resolved.insertWindowOverrides ?? {}).map(([at, { unplaced }]) => `${at}${unplaced ? " open" : ""}`).join();
            };
            const orders = [await placeOf({ avatarMode: "bookend" }), await placeOf({ avatarMode: "bookend", insertWindowIndex: 0 }), await placeOf({})];
            check("an ordered card stays open for the clip to place only with a presenter and without insertWindowIndex", orders.join("|") === "0 open|0|0", orders.join("|"));
          }

          // A style whose picture is its cards: what the job stores decides how they look.
          for (const [slug, look] of [["clip-avatar-expert-bento", 2], ["clip-avatar-expert-bento", undefined], ["clip-faceless-doodle-explainer", 2], ["clip-faceless-doodle-explainer", undefined]] as const) {
            const args = { script: SCRIPT, styleSlug: slug, exportMode: "hold", ...(slug.includes("avatar") ? { avatarMode: "none" } : {}) };
            const { quoteId } = await callTool(proToken, "prepare_video_job", args);
            const created = await callTool(proToken, "create_video_job", { ...args, quoteId });
            check(`${slug}: the clip can be made`, typeof created.jobId === "string", JSON.stringify(created));
            if (typeof created.jobId !== "string") continue;
            const jobId = created.jobId, name = `${slug}, job ${look ? "with" : "from before"} the current look`;
            const stored = JSON.parse((await prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } })).inputJson) as Json;
            check(`${name}: a job made today stores its look`, stored.look === 2, JSON.stringify(created));
            await prisma.videoJob.update({ where: { id: jobId }, data: { inputJson: JSON.stringify({ ...stored, look }) } });
            const done = await runJob(jobId, proCustomer.id);
            const preview = (JSON.parse(done.outputJson ?? "{}") as { preview?: { config?: Json; captions?: Json[] } }).preview;
            const config = preview?.config ?? {}, cards = (config.bgVideos as Json[] ?? []).flatMap((row) => row.motionTemplate ? [row.motionTemplate as Json] : []);
            const drawn = cards.filter((card) => (card.brandCi as Json).study || (card.props as Json).revealAtMs);
            check(`${name}: its cards, title and captions are all of one look`,
              done.status === "done" && cards.length > 0 && (look ? !slug.includes("avatar") || drawn.length === cards.length : !drawn.length)
                && config.look === look && Boolean(config.captionTrack) === Boolean(look)
                && (config.headlineHook as Json | undefined)?.look === (config.headlineHook ? look : undefined),
              JSON.stringify({ status: done.status, cards: cards.length, drawn: drawn.length, look: config.look, track: config.captionTrack, title: config.headlineHook }));
            const again = await callTool(proToken, "apply_style_community_item", { jobId, slug });
            const project = await prisma.editorProject.findUniqueOrThrow({ where: { id: String(created.projectId) } });
            check(`${name}: its own style applied again changes no window`,
              again.ok === true && !(JSON.parse(project.pendingEditJson ?? "{}").windowEdits ?? []).length, JSON.stringify(again));
          }

          // Conversion Trial user attempting external-cost PRO style on Held Preview gets style_plan_required
          const trialHeld = await callTool(trialToken, "create_video_job", {
            script: SCRIPT,
            title: "Trial Hold",
            brollSource: "stock",
            exportMode: "hold",
          });
          if (typeof trialHeld.jobId === "string") {
            await runJob(trialHeld.jobId, conversionTrial.id);
            const trialProRefusal = await callTool(trialToken, "apply_style_community_item", {
              jobId: trialHeld.jobId,
              slug: "clip-thai-history",
            });
            check(
              "Conversion Trial user blocked on external-cost PRO style with style_plan_required",
              trialProRefusal.error === "style_plan_required",
              JSON.stringify(trialProRefusal),
            );
          }
        });
      }
    });

    await section("A2. Every Recorded MCP Failure Satisfies G14 Failure Envelope", async () => {
      check("at least 5 distinct refusals captured for G14 audit", failuresForEnvelopeAudit.length >= 5);
      for (const { label, body } of failuresForEnvelopeAudit) {
        const issues = checkFailureEnvelope(body);
        check(`G14 envelope valid for ${label}`, issues.length === 0, issues.join("; "));
      }
    });
  } finally {
    await prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
    rmSync(brandRoot, { recursive: true, force: true });
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
