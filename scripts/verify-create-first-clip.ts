/**
 * What `POST /api/videos/jobs` answers for a first clip (redesign step 3, ADR 0072): which picture source
 * the job gets, how many AI pictures it may make, and what happens to the look of the project's style.
 *
 * The real route on a throwaway database. The only stand-in is who is signed in. No network: every
 * request to the outside throws.
 * Run: npm run verify:create-first-clip
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const directory = mkdtempSync(join(tmpdir(), "create-first-clip-"));
Object.assign(process.env, {
  DATABASE_URL: `file:${join(directory, "test.db")}`,
  KEY_ENC_SECRET: "test-only-create-first-clip",
  MANAGED_GEMINI: "1",
  GEMINI_SERVER_KEY: "test-only",
  MANAGED_STOCK: "1",
  MANAGED_PEXELS_API_KEY: "test-only",
  HERO_AI_IMAGE_PUBLIC: "1",
  AI_STUDIO_IMAGE_ENABLED: "1",
  AI_STUDIO_Z_IMAGE_PUBLIC_ENABLED: "1",
  RUNPOD_API_KEY: "test-only",
  MINUTE_QUOTA: "1",
  CREDITS_LIVE: "1",
  BRAND_VISUAL_SYSTEM_ENABLED: "1",
  BRAND_VISUAL_ROLLOUT_PERCENT: "100",
  BRAND_VISUAL_ROLLOUT_STARTED_AT: "2026-01-01T00:00:00.000Z",
  NEXT_PUBLIC_CLIP_CUTAWAY: "1",
  STUDIO_NEW_LOOK: "team",
  // Internal testers may see the new look but still get a customer's First-Clip Path and trial rules.
  INTERNAL_AI_ALLOWED_DOMAINS: "sees-new-look.example.test",
});
for (const name of ["MANAGED_KIE", "BRAND_VISUAL_TEST_EMAILS", "INTERNAL_AI_ALLOWED_EMAILS", "TREATMENT_EMERGENCY_STOP"]) {
  delete process.env[name];
}
globalThis.fetch = async () => { throw new Error("this check must not use the network"); };
execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

let actingUserId: string | null = null;
const clerkAuthId = require.resolve("../src/lib/clerk-auth");
require.cache[clerkAuthId] = {
  id: clerkAuthId,
  filename: clerkAuthId,
  loaded: true,
  exports: {
    getCurrentUser: async () => {
      if (!actingUserId) return null;
      const { prisma } = await import("../src/lib/prisma");
      return prisma.user.findUnique({ where: { id: actingUserId } });
    },
  },
} as never;

const DAY_MS = 86_400_000;
const SCRIPT = "วันนี้เล่าเรื่องสั้นหนึ่งเรื่อง\nแล้วจบด้วยข้อคิดเดียว";
/** A style without a style pack, and one that is built on a pack (comic). */
const STYLES = { noPack: "clip-3d-diorama-world-history", pack: "clip-comic-story" } as const;
type StyleKind = keyof typeof STYLES;

type Account = { kind: "trial" | "paid" | "free"; imagesLeft?: number; finishedClip?: boolean };
const ACCOUNTS = {
  "trial, 8 left": { kind: "trial", imagesLeft: 8 },
  "trial, 3 left": { kind: "trial", imagesLeft: 3 },
  "trial, 0 left": { kind: "trial", imagesLeft: 0 },
  "trial, 3 left, finished clip": { kind: "trial", imagesLeft: 3, finishedClip: true },
  "trial, 0 left, finished clip": { kind: "trial", imagesLeft: 0, finishedClip: true },
  "new paid": { kind: "paid" },
  "paid, finished clip": { kind: "paid", finishedClip: true },
  "free": { kind: "free" },
} as const satisfies Record<string, Account>;
type AccountName = keyof typeof ACCOUNTS;

const MIX = { stockSource: "auto-mix", autoMixProviders: ["video", "pexels-photo", "kie-ai"] };
const SOURCES = {
  "stock": { stockSource: "stock", targetClipCount: 6 },
  "not given": {},
  "none": { stockSource: "none" },
  "drawn": { stockSource: "none", motionThemeId: "THEME" },
  "own footage": { stockSource: "none", storyBgVideos: "FOOTAGE", storyVoiceMode: "voiceover" },
  "mix with AI": { ...MIX, autoMixWeights: { video: 3, photo: 2, ai: 1 }, maxAiImages: 5, targetClipCount: 6 },
  "mix without AI": { ...MIX, autoMixWeights: { video: 3, photo: 2, ai: 0 }, maxAiImages: 0 },
  "mix with AI, no ceiling": { ...MIX, autoMixWeights: { video: 3, photo: 2, ai: 1 } },
  "AI only, 5": { stockSource: "kie-image", imageEngine: "runpod", imageModel: "qwen-image-2512", targetClipCount: 5 },
  "AI only, no number": { stockSource: "kie-image", imageEngine: "runpod", imageModel: "qwen-image-2512" },
  "AI only, no engine": { stockSource: "kie-image", targetClipCount: 5 },
  "own upload": { mode: "upload", clipUrl: "/uploads/test.mp4", stockSource: "stock" },
} as const satisfies Record<string, Record<string, unknown>>;
type SourceName = keyof typeof SOURCES;

const KEPT = "look kept, job drawn with project-look";
const LOST = "look lost, job drawn with brand-revision";
const NONE_LEFT = "403 trial_allowance_exhausted";
const PLAN = "403 plan_required";
const NO_ENGINE = "403 beta_only | look kept";

/** A trial's first clip: always AI pictures, whatever was asked, and the look of the style is replaced. */
function firstTrialClipToday(left: number): Record<SourceName, string> {
  const pictures = (asked: number) => `200 kie-image engine=runpod pictures=${Math.min(asked, left)} | ${LOST}`;
  const answer = (asked: number) => (left === 0 ? `${NONE_LEFT} | look lost` : pictures(asked));
  const drawnElsewhere = left === 0 ? `${NONE_LEFT} | look lost` : `200 none pictures=${left} | ${LOST}`;
  return {
    "stock": answer(6),
    "not given": answer(8),
    "none": answer(8),
    "drawn": drawnElsewhere,
    "own footage": drawnElsewhere,
    "mix with AI": answer(6),
    "mix without AI": answer(8),
    "mix with AI, no ceiling": answer(8),
    "AI only, 5": answer(5),
    "AI only, no number": answer(8),
    "AI only, no engine": answer(5),
    "own upload": "400 first_clip_script_required | look kept",
  };
}

/** Every other clip: the source that was asked for, when the account may use it. */
const LATER_CLIP: Record<SourceName, string> = {
  "stock": `200 stock pictures=6 | ${KEPT}`,
  "not given": `200 stock | ${KEPT}`,
  "none": `200 none | ${KEPT}`,
  "drawn": `200 none | ${KEPT}`,
  "own footage": `200 none | ${KEPT}`,
  "mix with AI": `200 auto-mix pictures=6 ai<=5 | ${KEPT}`,
  "mix without AI": `200 auto-mix ai<=0 | ${KEPT}`,
  "mix with AI, no ceiling": "400 render_receipt_required | look kept",
  "AI only, 5": `200 kie-image engine=runpod pictures=5 | ${KEPT}`,
  "AI only, no number": `200 kie-image engine=runpod | ${KEPT}`,
  "AI only, no engine": NO_ENGINE,
  "own upload": `200 stock | ${KEPT}`,
};
const refusedAi = (refusal: string): Partial<Record<SourceName, string>> => ({
  "mix with AI": `${refusal} | look kept`,
  "mix without AI": `${refusal} | look kept`,
  "mix with AI, no ceiling": `${refusal} | look kept`,
  "AI only, 5": `${refusal} | look kept`,
  "AI only, no number": `${refusal} | look kept`,
});

/**
 * The answers of this route on 2026-12-23, before the Create page. They hold for every request that is
 * not "from the Create page, by an account that may see the new look".
 */
const TODAY: Record<AccountName, Record<SourceName, string>> = {
  "trial, 8 left": firstTrialClipToday(8),
  "trial, 3 left": firstTrialClipToday(3),
  "trial, 0 left": firstTrialClipToday(0),
  "trial, 3 left, finished clip": LATER_CLIP,
  "trial, 0 left, finished clip": { ...LATER_CLIP, ...refusedAi(NONE_LEFT) },
  "new paid": {
    ...Object.fromEntries(Object.entries(LATER_CLIP).map(([source, line]) => [
      source,
      line.replace(KEPT, LOST).replace("look kept", "look lost"),
    ])) as Record<SourceName, string>,
    "own upload": "200 stock | look lost, job drawn with nothing",
  },
  "paid, finished clip": LATER_CLIP,
  "free": { ...LATER_CLIP, ...refusedAi(PLAN) },
};

/** Everything that is not exactly the text "create". */
const NOT_FROM_CREATE = ["Create", "CREATE", " create", "create ", "editor", "", true, 1, null, ["create"], { value: "create" }];
/** Everything that is not exactly the one value that opens the new look. */
const SWITCH_OFF = [undefined, "", "off", "TEAM", "all", "1", "true"];

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { MOTION_THEME_IDS } = await import("../src/lib/motion-broll-catalog");
  const { applyStyleCommunityItemToProject } = await import("../src/lib/style-community.server");
  const jobs = await import("../src/app/api/videos/jobs/route");
  // As on the server.
  await prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  const now = new Date();
  let serial = 0;

  async function makeUser(account: Account, options: { seesNewLook?: boolean } = {}) {
    serial += 1;
    const id = `account-${serial}`;
    const domain = options.seesNewLook ? "sees-new-look.example.test" : "customer.example.test";
    const trialStartedAt = new Date(now.getTime() - DAY_MS);
    const trialEndsAt = new Date(now.getTime() + 6 * DAY_MS);
    await prisma.user.create({
      data: {
        id,
        name: id,
        email: `${id}@${domain}`,
        plan: account.kind === "free" ? "FREE" : "PRO",
        ...(account.kind === "trial" ? { trialStartedAt, trialEndsAt } : {}),
        ...(account.kind === "paid"
          ? { stripeSubscriptionId: `sub_${id}`, subStatus: "active", planExpiresAt: new Date(now.getTime() + 30 * DAY_MS) }
          : {}),
        ...(account.kind === "paid"
          ? {
              payments: {
                create: { stripeSessionId: `cs_${id}`, plan: "PRO", amount: 59_900, status: "PAID", periodDays: 30, paidAt: now },
              },
            }
          : {}),
        ...(account.kind === "trial"
          ? {
              conversionTrialAiImageAllowance: {
                create: { trialStartedAt, expiresAt: trialEndsAt, limitImages: 8, usedImages: 8 - (account.imagesLeft ?? 8) },
              },
            }
          : {}),
        ...(account.finishedClip
          ? {
              videos: {
                create: { avatarModel: "none", voiceModel: "gemini", sceneCount: 1, status: "COMPLETED", videoUrl: "/renders/done.mp4" },
              },
            }
          : {}),
      },
    });
    await prisma.creditBalance.create({ data: { userId: id, granted: 0, purchased: 100 } });
    return id;
  }

  // One project per style, made by the real apply function, copied for each account.
  const templateOwner = await makeUser({ kind: "paid" });
  const templates = {} as Record<StyleKind, Awaited<ReturnType<typeof prisma.editorProject.findUniqueOrThrow>>>;
  for (const [kind, slug] of Object.entries(STYLES) as [StyleKind, string][]) {
    const applied = await applyStyleCommunityItemToProject({ userId: templateOwner, slug });
    templates[kind] = await prisma.editorProject.findUniqueOrThrow({ where: { id: applied.projectId } });
  }
  assert.equal(JSON.parse(templates.noPack.projectLookJson!).stylePack, null, "the first style has no pack");
  assert.ok(JSON.parse(templates.pack.projectLookJson!).stylePack?.id, "the second style has a pack");

  async function makeProject(userId: string, style: StyleKind) {
    const { projectLookJson, draftJson, treatmentPresetId, treatmentPresetVersion, treatmentPinSource, treatmentPinnedAt } = templates[style];
    return prisma.editorProject.create({
      data: { userId, title: "test", projectLookJson, draftJson, treatmentPresetId, treatmentPresetVersion, treatmentPinSource, treatmentPinnedAt },
    });
  }

  async function post(userId: string, body: Record<string, unknown>) {
    actingUserId = userId;
    const response = await jobs.POST(new Request("http://localhost/api/videos/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json() as { jobId?: string; error?: string } };
  }

  async function jobBody(userId: string, projectId: string, style: StyleKind, source: Record<string, unknown>) {
    const draft = JSON.parse(templates[style].draftJson!) as { templateId?: string };
    const body: Record<string, unknown> = {
      idempotencyKey: `key-${projectId}`,
      projectId,
      ...(source.mode === "upload" ? {} : { script: SCRIPT }),
      ...(draft.templateId ? { templateId: draft.templateId } : {}),
      confirmedMeteredMinutes: 1,
      voiceProvider: "gemini",
      ...source,
    };
    if (body.motionThemeId === "THEME") body.motionThemeId = MOTION_THEME_IDS[0];
    if (body.storyBgVideos === "FOOTAGE") {
      const resultSrc = `/api/stocks/${projectId}.mp4`;
      await prisma.mediaImport.create({
        data: { userId, purpose: "broll_video", source: "upload", status: "ready", resultSrc, deadlineAt: new Date(now.getTime() + DAY_MS) },
      });
      body.storyBgVideos = [{ src: resultSrc, start: 0, end: 5 }];
    }
    return body;
  }

  /** One request, written as one line: answer, job, and what became of the look of the project. */
  async function outcome(account: Account, source: Record<string, unknown>, options: {
    style?: StyleKind; seesNewLook?: boolean; extra?: Record<string, unknown>;
  } = {}): Promise<string> {
    const style = options.style ?? "noPack";
    const userId = await makeUser(account, options);
    const before = await makeProject(userId, style);
    const answer = await post(userId, { ...await jobBody(userId, before.id, style, source), ...options.extra });
    const after = await prisma.editorProject.findUniqueOrThrow({ where: { id: before.id } });
    const subtitles = (row: { draftJson: string | null }) => JSON.stringify(JSON.parse(row.draftJson!).brandSubtitleDefault);
    const kept = after.projectLookJson === before.projectLookJson && subtitles(after) === subtitles(before);
    const lost = after.projectLookJson === null && after.brandProfileRevisionId !== null && subtitles(after) !== subtitles(before);
    assert.ok(kept || lost, "the look is either untouched or replaced as a whole");
    const look = kept ? "look kept" : "look lost";
    if (answer.status !== 200) return `${answer.status} ${answer.body.error} | ${look}`;
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: answer.body.jobId } });
    const input = JSON.parse(job.inputJson) as Record<string, unknown>;
    const context = job.projectVisualContextJson
      ? JSON.parse(job.projectVisualContextJson) as { source?: string; selection?: string }
      : null;
    return [
      `200 ${input.stockSource ?? "stock"}`,
      ...(input.imageEngine ? [`engine=${input.imageEngine}`] : []),
      ...(input.targetClipCount !== undefined ? [`pictures=${input.targetClipCount}`] : []),
      ...(input.maxAiImages !== undefined ? [`ai<=${input.maxAiImages}`] : []),
      `| ${look}, job drawn with ${context ? context.source ?? context.selection : "nothing"}`,
    ].join(" ");
  }

  /** Sends every source from every account and compares with the table. All differences are shown at once. */
  async function compare(name: string, expected: Record<AccountName, Record<SourceName, string>>, options: {
    style: StyleKind; seesNewLook?: boolean; startedFrom?: (serial: number) => unknown;
  }) {
    const different: string[] = [];
    let requests = 0;
    for (const account of Object.keys(ACCOUNTS) as AccountName[]) {
      for (const source of Object.keys(SOURCES) as SourceName[]) {
        const extra = options.startedFrom ? { startedFrom: options.startedFrom(requests) } : {};
        const line = await outcome(ACCOUNTS[account], SOURCES[source], { ...options, extra });
        requests += 1;
        if (line !== expected[account][source]) {
          different.push(`${account} / ${source} ${JSON.stringify(extra)}\n    expected ${expected[account][source]}\n    got      ${line}`);
        }
      }
    }
    assert.deepEqual(different, [], `${name}:\n  ${different.join("\n  ")}`);
    console.log(`PASS ${name} (${requests} requests)`);
  }

  // -- 1. What the route answers today stays what it answers --------------------------------------
  await compare("as today: startedFrom missing, style without a pack", TODAY, { style: "noPack" });
  await compare("as today: startedFrom missing, style with a pack", TODAY, { style: "pack" });
  await compare("as today: another startedFrom, from an account that may see the new look", TODAY, {
    style: "noPack", seesNewLook: true, startedFrom: (request) => NOT_FROM_CREATE[request % NOT_FROM_CREATE.length],
  });
  await compare('as today: startedFrom "create", from an account that may not see the new look', TODAY, {
    style: "pack", startedFrom: () => "create",
  });
  await compare('as today: startedFrom "create", while the new look is switched off', TODAY, {
    style: "noPack", seesNewLook: true, startedFrom: (request) => {
      const value = SWITCH_OFF[request % SWITCH_OFF.length];
      if (value === undefined) delete process.env.STUDIO_NEW_LOOK;
      else process.env.STUDIO_NEW_LOOK = value;
      return "create";
    },
  });
  process.env.STUDIO_NEW_LOOK = "team";

  // -- 2. Who may see the new look ----------------------------------------------------------------
  {
    const me = await import("../src/app/api/user/me/route");
    const customer = await makeUser({ kind: "paid" });
    const customerAdmin = await makeUser({ kind: "paid" });
    await prisma.user.update({ where: { id: customerAdmin }, data: { role: "ADMIN" } });
    const team = await makeUser({ kind: "trial" }, { seesNewLook: true });
    const people = { [customer]: false, [customerAdmin]: false, [team]: true };
    for (const [value, open] of [
      ["team", true], [" team ", true], ...SWITCH_OFF.map((value) => [value, false] as const),
    ] as const) {
      if (value === undefined) delete process.env.STUDIO_NEW_LOOK;
      else process.env.STUDIO_NEW_LOOK = value;
      for (const [userId, isTeam] of Object.entries(people)) {
        actingUserId = userId;
        const answer = await (await me.GET()).json() as { newLookAvailable?: unknown };
        assert.equal(answer.newLookAvailable, open && isTeam, `STUDIO_NEW_LOOK=${JSON.stringify(value)}, team ${isTeam}`);
      }
    }
    process.env.STUDIO_NEW_LOOK = "team";
    console.log("PASS /api/user/me: only the team, and only with STUDIO_NEW_LOOK=team");
  }

  // -- 3. The open doors to a PRO style stay shut for a trial, whatever the request says -----------
  {
    const apply = await import("../src/app/api/style-community/apply/route");
    const { resolveMcpStyleForQuote } = await import("../src/lib/mcp/style-community-job.server");
    for (const slug of Object.values(STYLES)) {
      const item = await prisma.styleCommunityItem.findUniqueOrThrow({ where: { slug } });
      assert.deepEqual([item.accessTier, item.hasExternalProviderCost], ["PRO", true], `${slug} costs money to make`);
      const userId = await makeUser({ kind: "trial", imagesLeft: 8 });
      const hostile = { exampleClip: true, startedFrom: "create" };
      actingUserId = userId;
      const answer = await apply.POST(new Request("http://localhost/api/style-community/apply", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, ...hostile }),
      }));
      assert.equal(answer.status, 403, `public apply of ${slug}`);
      assert.equal(await prisma.editorProject.count({ where: { userId } }), 0, "a refused style makes no project");

      const quote = await resolveMcpStyleForQuote({
        user: await prisma.user.findUniqueOrThrow({ where: { id: userId } }),
        effectivePlan: "PRO",
        input: { script: SCRIPT, styleSlug: slug, ...hostile },
        explicitBrollSource: false,
        hasPresenter: false,
        hasStoryFootage: false,
        now: new Date(),
        toolName: "prepare_video_job",
        ...hostile,
      } as Parameters<typeof resolveMcpStyleForQuote>[0]);
      assert.equal("error" in quote ? quote.error : "allowed", "style_plan_required", `MCP quote with ${slug}`);
    }
    // The rest of the public routes and MCP tools: none of them knows the word.
    const openCode = ["src/app/api/style-community", "src/app/api/[transport]", "src/lib/mcp"]
      .flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(folder, file)));
    assert.ok(openCode.length > 40, "the search looks at the real files");
    assert.deepEqual(openCode.filter((file) => readFileSync(file, "utf8").includes("exampleClip")), []);
    console.log("PASS a trial that sends exampleClip itself is still refused by the public apply route and by MCP");
  }

  await prisma.$disconnect();
}

main().then(
  () => { rmSync(directory, { recursive: true, force: true }); },
  (error) => { console.error(error); process.exitCode = 1; },
);
