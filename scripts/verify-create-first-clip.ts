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
for (const name of ["MANAGED_KIE", "STUDIO_NEW_LOOK_ACCOUNTS", "BRAND_VISUAL_TEST_EMAILS", "INTERNAL_AI_ALLOWED_EMAILS", "TREATMENT_EMERGENCY_STOP"]) {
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

/** From the Create page: a trial gets the source it asked for and never more AI pictures than it has left. */
function trialFromCreate(left: number, firstClip: boolean): Record<SourceName, string> {
  const aiOnly = (asked: number) => (
    left === 0
      ? `${NONE_LEFT} | look kept`
      : `200 kie-image engine=runpod pictures=${Math.min(asked, left)} | ${KEPT}`
  );
  return {
    ...LATER_CLIP,
    ...(left === 0 ? refusedAi(NONE_LEFT) : {
      "mix with AI": `200 auto-mix pictures=6 ai<=${Math.min(5, left)} | ${KEPT}`,
    }),
    "AI only, 5": aiOnly(5),
    "AI only, no number": aiOnly(8),
    // Existing rules, both unchanged: a first trial clip always gets the engine and cannot be an upload.
    ...(firstClip ? {
      "AI only, no engine": aiOnly(5),
      "own upload": "400 first_clip_script_required | look kept",
    } : {}),
  };
}
const FROM_CREATE: Record<AccountName, Record<SourceName, string>> = {
  "trial, 8 left": trialFromCreate(8, true),
  "trial, 3 left": trialFromCreate(3, true),
  "trial, 0 left": trialFromCreate(0, true),
  "trial, 3 left, finished clip": trialFromCreate(3, false),
  "trial, 0 left, finished clip": trialFromCreate(0, false),
  "new paid": LATER_CLIP,
  "paid, finished clip": TODAY["paid, finished clip"],
  "free": TODAY.free,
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

  async function makeUser(account: Account, options: { seesNewLook?: boolean; named?: boolean } = {}) {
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
    // A named test account: a customer in every way, listed by its account id.
    if (options.named) process.env.STUDIO_NEW_LOOK_ACCOUNTS = ` ${id} ,`;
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
    style?: StyleKind; seesNewLook?: boolean; named?: boolean; extra?: Record<string, unknown>;
  } = {}): Promise<string> {
    const style = options.style ?? "noPack";
    const userId = await makeUser(account, options);
    const before = await makeProject(userId, style);
    const answer = await post(userId, { ...await jobBody(userId, before.id, style, source), ...options.extra });
    const after = await prisma.editorProject.findUniqueOrThrow({ where: { id: before.id } });
    // The page that sent this is still open: whatever the order does to the look, the draft stays the page's.
    assert.equal(after.draftJson, before.draftJson, "ordering a clip changes nothing in the draft");
    assert.equal(after.draftRevision, before.draftRevision, "ordering a clip makes no second version of the project");
    const kept = after.projectLookJson === before.projectLookJson && after.brandProfileRevisionId === before.brandProfileRevisionId;
    const lost = after.projectLookJson === null && after.brandProfileRevisionId !== null;
    assert.ok(kept !== lost, "the look is either untouched or replaced as a whole");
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
    assert.ok(different.length === 0, `${name}:\n  ${different.join("\n  ")}`);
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
    actingUserId = customer;
    const { createdAt } = await prisma.user.findUniqueOrThrow({ where: { id: customer } });
    process.env.STUDIO_NEW_LOOK = "signups";
    for (const offset of [1, 0, -1]) {
      process.env.STUDIO_NEW_LOOK_SINCE = new Date(createdAt.getTime() + offset).toISOString();
      const answer = await (await me.GET()).json();
      assert.deepEqual([answer.newLookAvailable, answer.internalAiTester], [offset <= 0, false]);
    }
    delete process.env.STUDIO_NEW_LOOK_SINCE;
    process.env.STUDIO_NEW_LOOK = "customers";
    const answer = await (await me.GET()).json();
    assert.deepEqual([answer.newLookAvailable, answer.internalAiTester], [true, false]);
    process.env.STUDIO_NEW_LOOK = "team";
    console.log("PASS /api/user/me: team, signup cutoff and customers, without granting internal access");
  }

  // -- A named test account: the menu and the jobs route give the same answer ----------------------
  {
    const me = await import("../src/app/api/user/me/route");
    const asked = { named: true, extra: { startedFrom: "create" } };
    const account = ACCOUNTS["trial, 8 left"];
    assert.equal(await outcome(account, SOURCES.stock, asked), FROM_CREATE["trial, 8 left"].stock);
    actingUserId = process.env.STUDIO_NEW_LOOK_ACCOUNTS!.replace(",", "").trim();
    const answer = await (await me.GET()).json() as { newLookAvailable?: unknown; internalAiTester?: unknown };
    assert.deepEqual([answer.newLookAvailable, answer.internalAiTester], [true, false], "the look, and nothing else");

    process.env.STUDIO_NEW_LOOK = "off";
    assert.equal(await outcome(account, SOURCES.stock, asked), TODAY["trial, 8 left"].stock, "the off switch wins");
    process.env.STUDIO_NEW_LOOK = "team";
    delete process.env.STUDIO_NEW_LOOK_ACCOUNTS;
    console.log("PASS a named test account: new look and the example's own look, only while the switch says team");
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
    // Every route and MCP tool: none of them knows the word. Only the server side of the Create page opens an
    // example, and only its two routes go there.
    const code = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => ({ file: file.replaceAll("\\", "/"), text: readFileSync(join("src", file), "utf8") }));
    const openCode = code.filter(({ file }) => file.startsWith("app/") || file.startsWith("lib/mcp/"));
    assert.ok(openCode.length > 200, "the search looks at the real files");
    assert.deepEqual(openCode.filter(({ text }) => text.includes("exampleClip")).map(({ file }) => file), []);
    const files = (word: string) => code.filter(({ text }) => text.includes(word)).map(({ file }) => file).sort();
    assert.deepEqual(files("exampleClip"), ["lib/create-page.server.ts", "lib/style-community-access.ts", "lib/style-community.server.ts"]);
    assert.deepEqual(files("/create-page.server\""), [
      "app/api/create-page/prepare/route.ts", "app/api/create-page/route.ts", "lib/create-page-request.server.ts",
    ]);
    console.log("PASS a trial that sends exampleClip itself is still refused by the public apply route and by MCP");
  }

  // -- 4. From the Create page --------------------------------------------------------------------
  await compare("from the Create page, style without a pack", FROM_CREATE, {
    style: "noPack", seesNewLook: true, startedFrom: () => "create",
  });
  await compare("from the Create page, style with a pack", FROM_CREATE, {
    style: "pack", seesNewLook: true, startedFrom: () => "create",
  });

  // -- 5. A trial that sends anything it likes ----------------------------------------------------
  async function jobInput(jobId: string | undefined) {
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: jobId } });
    return { job, input: JSON.parse(job.inputJson) as Record<string, unknown> };
  }
  const aiOnly = { ...SOURCES["AI only, no number"], startedFrom: "create" };
  const mix = { ...SOURCES["mix with AI"], startedFrom: "create" };
  {
    const values = [-1, 0, 0.4, 2.5, 3.6, 9, 60, 61, 1e9, -1e9, "8", "1e3", "abc", null, true, [], [60], { valueOf: 60 }];
    const bodies: Record<string, unknown>[] = [
      ...values.flatMap((value) => [
        { ...aiOnly, targetClipCount: value },
        { ...mix, maxAiImages: value },
        { ...mix, targetClipCount: value, maxAiImages: 60 },
      ]),
      // No list of picture providers means all of them, AI pictures included.
      ...[undefined, [], ["video"], ["kie-ai"], "kie-ai", [1, null], ["KIE-AI"]].map((autoMixProviders) => (
        { ...mix, autoMixProviders, maxAiImages: 60 }
      )),
      ...[undefined, null, {}, { video: 0, photo: 0, ai: 9 }, { video: 3, photo: 2, ai: 0 }, { video: 3, photo: 2, ai: -1 }, { video: 3, photo: 2, ai: 1e9 }]
        .map((autoMixWeights) => ({ ...mix, autoMixWeights, maxAiImages: 60 })),
      { ...aiOnly, targetClipCount: 60, remainingTrialImages: 60, exampleClip: true, plan: "BUSINESS", role: "ADMIN" },
      { ...mix, maxAiImages: 60, mode: "script", imageEngine: "runpod", kieModel: "anything" },
      { ...aiOnly, stockSource: "KIE-IMAGE", targetClipCount: 60 },
      { ...aiOnly, stockSource: ["kie-image"], targetClipCount: 60 },
    ];
    for (const account of [ACCOUNTS["trial, 3 left"], ACCOUNTS["trial, 3 left, finished clip"]]) {
      const left = account.imagesLeft;
      let accepted = 0;
      for (const body of bodies) {
        const userId = await makeUser(account, { seesNewLook: true });
        const project = await makeProject(userId, "pack");
        const answer = await post(userId, await jobBody(userId, project.id, "pack", body));
        const name = JSON.stringify(body);
        if (answer.status !== 200) {
          assert.deepEqual([answer.status, answer.body.error], [400, "render_receipt_required"], name);
          assert.equal(await prisma.videoJob.count({ where: { userId } }), 0, name);
          continue;
        }
        accepted += 1;
        const { input } = await jobInput(answer.body.jobId);
        const pictures = input.targetClipCount as number | undefined;
        const aiPictures = input.maxAiImages as number | undefined;
        if (input.stockSource === "kie-image") {
          assert.ok(Number.isInteger(pictures) && pictures! >= 1 && pictures! <= left, `${name} -> ${pictures} pictures`);
        } else if (input.stockSource === "auto-mix") {
          // Without a ceiling fetch-stock makes no AI picture at all: it refuses the request.
          assert.ok(aiPictures === undefined || (Number.isInteger(aiPictures) && aiPictures >= 0 && aiPictures <= left), `${name} -> ${aiPictures} AI pictures`);
        } else {
          assert.equal(input.stockSource, undefined, `${name} -> stock`);
        }
      }
      assert.ok(accepted > 30, "most of these are answered with a job, so the ceiling is what is tested");
    }
    console.log(`PASS a trial with 3 left never gets a job for more than 3 AI pictures (${bodies.length * 2} requests)`);
  }

  {
    // The older AI switch lets a paid-plan tester through the mix gate; the trial rule must still hold.
    process.env.MANAGED_KIE = "1";
    for (const account of ["trial, 0 left", "trial, 0 left, finished clip"] as const) {
      const line = await outcome(ACCOUNTS[account], mix, { seesNewLook: true });
      assert.equal(line, `${NONE_LEFT} | look kept`, account);
    }
    delete process.env.MANAGED_KIE;
    // After the first clip a trial may bring its own recording; the pictures on top of it count the same.
    const upload = { mode: "upload", clipUrl: "/uploads/test.mp4" };
    const later = ACCOUNTS["trial, 3 left, finished clip"];
    assert.equal(
      await outcome(later, { ...aiOnly, ...upload, targetClipCount: 8 }, { seesNewLook: true }),
      `200 kie-image engine=runpod pictures=3 | ${KEPT}`,
    );
    assert.equal(
      await outcome(later, { ...mix, ...upload }, { seesNewLook: true }),
      `200 auto-mix pictures=6 ai<=3 | ${KEPT}`,
    );
    console.log("PASS a trial with none left is refused a mix with AI, also when MANAGED_KIE is on, and an own recording counts the same");
  }

  // -- 6. Two requests at the same moment ---------------------------------------------------------
  {
    const { reserveHeroImageForVideo } = await import("../src/lib/video-hero-image.server");
    const { parseBrandVisualJobAcceptance } = await import("../src/lib/brand-visual-job-acceptance.server");
    for (const [name, first, second] of [
      ["AI only twice", { ...aiOnly, targetClipCount: 8 }, { ...aiOnly, targetClipCount: 8 }],
      ["mix twice", { ...mix, maxAiImages: 60 }, { ...mix, maxAiImages: 60 }],
      ["AI only and mix", { ...aiOnly, targetClipCount: 60 }, { ...mix, maxAiImages: 8 }],
    ] as const) {
      const userId = await makeUser(ACCOUNTS["trial, 8 left"], { seesNewLook: true });
      const projects = [await makeProject(userId, "pack"), await makeProject(userId, "noPack")];
      const bodies = [await jobBody(userId, projects[0].id, "pack", first), await jobBody(userId, projects[1].id, "noPack", second)];
      const answers = await Promise.all(bodies.map((body) => post(userId, body)));
      assert.deepEqual(answers.map((answer) => answer.status), [200, 200], `${name}: both start`);

      // What the worker does for each scene of both clips, all at once and with more scenes than allowed.
      // The scene text comes from an analysis this check does not run, so the prompt is a plain one.
      const reserveAll = async (round: number) => {
        // Everything that takes time first: a refusal that comes before all are asked for has nobody listening to it.
        const jobs = [];
        for (const { body } of answers) {
          const { job, input } = await jobInput(body.jobId);
          assert.ok(Number(input.stockSource === "kie-image" ? input.targetClipCount : input.maxAiImages) <= 8, name);
          await prisma.videoJob.update({ where: { id: job.id }, data: { projectVisualContextJson: null } });
          jobs.push(job);
        }
        const attempts = [];
        for (const job of jobs) {
          for (let sceneIndex = 0; sceneIndex < 8; sceneIndex += 1) {
            attempts.push(reserveHeroImageForVideo({
              userId,
              plan: "PRO",
              prompt: "a quiet street in the morning",
              idempotencyKey: `video:${job.id}:scene:${sceneIndex}:provider-attempt:${round}`,
              videoJobId: job.id,
              sceneIndex,
              brandVisualAcceptance: parseBrandVisualJobAcceptance(job.brandVisualAcceptanceJson) ?? undefined,
              productSurface: "hero_video",
            }));
          }
        }
        return Promise.allSettled(attempts);
      };
      const results = [...await reserveAll(1), ...await reserveAll(2)];
      const made = await prisma.aiGenerationJob.findMany({ where: { userId } });
      const allowance = await prisma.conversionTrialAiImageAllowance.findUniqueOrThrow({ where: { userId } });
      const wallet = await prisma.creditBalance.findUniqueOrThrow({ where: { userId } });
      assert.equal(results.length, 32);
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 8, `${name}: eight of 32 get a picture`);
      assert.equal(made.length, 8, `${name}: eight pictures`);
      assert.deepEqual([...new Set(made.map((job) => job.fundingSource))], ["starter_allowance"], `${name}: paid from the trial`);
      assert.equal(allowance.reservedImages + allowance.usedImages, 8, `${name}: the counter stands at eight`);
      assert.deepEqual([wallet.granted, wallet.purchased], [0, 100], `${name}: no credit is touched`);

      const next = await makeProject(userId, "noPack");
      const refused = await post(userId, await jobBody(userId, next.id, "noPack", mix));
      assert.deepEqual([refused.status, refused.body.error], [403, "trial_allowance_exhausted"], `${name}: nothing left for a third clip`);
      const stock = await post(userId, await jobBody(userId, next.id, "noPack", { stockSource: "stock", startedFrom: "create" }));
      assert.equal(stock.status, 200, `${name}: a clip from stock footage still starts`);
    }
    console.log("PASS two clips at the same moment use eight AI pictures together, never nine, and no credits");
  }

  // -- 7. The whole way: example, draft, request, job ---------------------------------------------
  {
    const { buildCreateJobBody, createJobInputFromDraft } = await import("../src/app/(dashboard)/video-editor/_v2/create-job-body");
    for (const slug of [
      "clip-comic-story", "clip-3d-diorama-world-history", "clip-2d-chronicle-legend", "clip-news-fast", "clip-faceless-doodle-explainer",
    ]) {
      for (const [kind, account] of [["trial", ACCOUNTS["trial, 3 left"]], ["new paid", ACCOUNTS["new paid"]]] as const) {
        const userId = await makeUser(account, { seesNewLook: true });
        // The team may use every style, so ask as a customer would: not as a tester.
        const testers = process.env.INTERNAL_AI_ALLOWED_DOMAINS;
        delete process.env.INTERNAL_AI_ALLOWED_DOMAINS;
        const applied = await applyStyleCommunityItemToProject({ userId, slug, exampleClip: true });
        process.env.INTERNAL_AI_ALLOWED_DOMAINS = testers;
        const before = await prisma.editorProject.findUniqueOrThrow({ where: { id: applied.projectId } });
        const draft = { ...JSON.parse(before.draftJson!) as Record<string, unknown>, script: SCRIPT, createTile: "coffee-comic" };
        const body = buildCreateJobBody(createJobInputFromDraft(draft, {
          idempotencyKey: `whole-way-${userId}`,
          confirmedMeteredMinutes: 1,
          projectId: before.id,
          hasPersistedVisualPin: true,
          brandVisualAllowed: true,
          isAdmin: false,
        }));
        assert.equal(body.startedFrom, "create");
        const answer = await post(userId, body);
        assert.equal(answer.status, 200, `${slug}, ${kind}: ${JSON.stringify(answer.body)}`);
        const { job, input } = await jobInput(answer.body.jobId);
        const after = await prisma.editorProject.findUniqueOrThrow({ where: { id: before.id } });
        assert.equal(input.stockSource ?? "stock", body.stockSource, `${slug}, ${kind}: the source of the example`);
        assert.equal(input.templateId, draft.templateId ?? undefined, `${slug}, ${kind}: the template of the example`);
        assert.deepEqual(
          [after.projectLookJson, after.draftJson, after.brandProfileRevisionId],
          [before.projectLookJson, before.draftJson, before.brandProfileRevisionId],
          `${slug}, ${kind}: look, subtitles and voice of the example`,
        );
        const context = JSON.parse(job.projectVisualContextJson!) as { source?: string; visualFormatId?: string };
        assert.equal(context.source, "project-look", `${slug}, ${kind}: the clip is drawn with the example`);
        if (kind === "trial") {
          assert.ok(Number((input.stockSource === "kie-image" ? input.targetClipCount : input.maxAiImages) ?? 0) <= 3, slug);
        }
      }
    }
    console.log("PASS five examples, for a trial and a new paid account: the first clip is made in the style that was chosen");
  }

  await prisma.$disconnect();
}

main().then(
  () => { rmSync(directory, { recursive: true, force: true }); },
  (error) => { console.error(error); process.exitCode = 1; },
);
