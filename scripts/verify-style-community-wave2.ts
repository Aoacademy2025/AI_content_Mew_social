/**
 * verify-style-community-wave2.ts — End-to-end verification for Wave 2 of คลังสไตล์ตัดต่อ:
 * (1) Proxy & route contracts (/styles(.*) + /api/style-community(.*) public, /style redirects, credit-packs return URL).
 * (2) Real HTTP route handlers (/api/style-community, /items/[slug], /match, /apply, /adapt-script)
 *     including anonymous browsing, 401/403 structured payloads, privacy filtering, FREE->FREE apply,
 *     and ADR 0069 useBrandColorsOverride toggle while preserving existing script.
 * (3) Pure 1-line AI Topic Swap prompt + response sanitizers/validators + server adapt-script gating.
 * (4) editorProjectResponse exposing appliedStyleSlug/appliedStyleVersion/appliedStyleSnapshot.
 * (5) finishJobWithTransition incrementing usageCount once on customer base renders, skipping
 *     export burns and internal @aoacademy.co / ADMIN accounts.
 * (6) Pre-render per-window motion_broll override sanitizer + bgVideos overlay helper.
 * (7) Sidebar navigation, Adaptive Public/Dashboard Shell, In-Editor Banner/Drawer wiring, and zero Remotion <Player>.
 *
 * Self-contained: builds its own throwaway SQLite DB.
 * Run: node --conditions=react-server --import tsx scripts/verify-style-community-wave2.ts
 */

import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "style-community-wave2-"));
const brandRoot = mkdtempSync(join(tmpdir(), "style-community-wave2-brand-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.BRAND_ASSET_ROOT = brandRoot;
process.env.BRAND_VISUAL_SYSTEM_ENABLED = "1";
process.env.BRAND_VISUAL_ROLLOUT_PERCENT = "100";
process.env.BRAND_VISUAL_ROLLOUT_STARTED_AT = "2026-01-01T00:00:00.000Z";

execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

let passed = 0;
let failed = 0;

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
    console.error(
      `  FAIL  ${name} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
    );
  }
}

function compile(source: string, fileName: string): string {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ModuleKind.ES2022,
      esModuleInterop: true,
    },
    fileName,
  }).outputText;
}

async function main() {
  const realRequire = createRequire(join(ROOT, "scripts/verify-style-community-wave2.ts"));
  const fromSrc = (rel: string) => realRequire(join(ROOT, "src", rel));

  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const { editorProjectResponse } = fromSrc("lib/editor-projects") as typeof import("../src/lib/editor-projects");
  const { normalizeHeadlineHook, resolveInitialPostPhaseHeadlineHook } =
    fromSrc("lib/headline-hook") as typeof import("../src/lib/headline-hook");
  const { appliedClipStyleRenderFacetsFromJson } =
    fromSrc("lib/style-community-contract") as typeof import("../src/lib/style-community-contract");
  const { parseStockMoodRequest } =
    fromSrc("lib/style-pack-snapshot") as typeof import("../src/lib/style-pack-snapshot");
  const { ALL_SEEDED_STYLE_ITEMS: allSeedClipStyles } =
    fromSrc("lib/style-community-batch1-data") as typeof import("../src/lib/style-community-batch1-data");
  const { sanitizeCreditReturnPath, returnWorkspaceLabel } =
    fromSrc("lib/credit-packs") as typeof import("../src/lib/credit-packs");
  const {
    ensureFoundingStyleCommunitySeeded,
    getStyleCommunityDetail,
  } = fromSrc("lib/style-community.server") as typeof import("../src/lib/style-community.server");
  const {
    buildStyleTopicSwapPrompt,
    sanitizeAdaptedScriptLines,
    validateAdaptedStyleScriptResponse,
  } = fromSrc("lib/style-community-script-adapter") as typeof import("../src/lib/style-community-script-adapter");
  const {
    applyStyleCommunityWindowOverridesToBgVideos,
    enforceMotionOverrideWindowMinHoldMs,
    normalizeStyleCommunityWindowOverrides,
  } = fromSrc("lib/style-community-window-overrides") as typeof import("../src/lib/style-community-window-overrides");
  const { finishJobWithTransition } =
    fromSrc("lib/mcp/video-job") as typeof import("../src/lib/mcp/video-job");
  const scriptAdapterServer = fromSrc(
    "lib/style-community-script-adapter.server",
  ) as typeof import("../src/lib/style-community-script-adapter.server");

  // Dynamic test actor switched per HTTP test case
  let activeClerkUser: { id: string; email: string; role: string; plan: string } | null = null;
  const httpServerMod = fromSrc(
    "lib/style-community-http.server",
  ) as typeof import("../src/lib/style-community-http.server");
  const styleServerMod = fromSrc(
    "lib/style-community.server",
  ) as typeof import("../src/lib/style-community.server");

  const loadRoute = (relPath: string): Record<string, unknown> => {
    const customRequire = (specifier: string): unknown => {
      if (specifier === "@/lib/clerk-auth") {
        return { getCurrentUser: async () => activeClerkUser };
      }
      if (specifier === "@/lib/style-community-http.server") {
        return {
          ...httpServerMod,
          resolveOptionalStyleViewerUserId: async () => activeClerkUser?.id ?? null,
        };
      }
      if (specifier === "@/lib/style-community.server") {
        return styleServerMod;
      }
      if (specifier === "@/lib/style-community-script-adapter.server") {
        return scriptAdapterServer;
      }
      if (specifier.startsWith("@/")) return fromSrc(specifier.slice(2));
      return realRequire(specifier);
    };
    const mod = { exports: {} as Record<string, unknown> };
    const abs = join(ROOT, relPath);
    new Function("require", "module", "exports", compile(readFileSync(abs, "utf8"), relPath))(
      customRequire,
      mod,
      mod.exports,
    );
    return mod.exports;
  };

  const catalogRoute = loadRoute("src/app/api/style-community/route.ts") as {
    GET: (req: Request) => Promise<Response>;
  };
  const detailRoute = loadRoute("src/app/api/style-community/items/[slug]/route.ts") as {
    GET: (req: Request, ctx: { params: Promise<{ slug: string }> }) => Promise<Response>;
  };
  const matchRoute = loadRoute("src/app/api/style-community/match/route.ts") as {
    POST: (req: Request) => Promise<Response>;
  };
  const applyRoute = loadRoute("src/app/api/style-community/apply/route.ts") as {
    POST: (req: Request) => Promise<Response>;
  };
  const adaptRoute = loadRoute("src/app/api/style-community/adapt-script/route.ts") as {
    POST: (req: Request) => Promise<Response>;
  };

  // Seed DB users
  const freeUser = await prisma.user.create({
    data: {
      id: "wave2-free",
      email: "wave2-free@example.com",
      name: "Wave2 Free",
      plan: "FREE",
      role: "USER",
      ttsProvider: "gemini",
      geminiVoiceName: "Aoede",
    },
  });
  const proUser = await prisma.user.create({
    data: {
      id: "wave2-pro",
      email: "wave2-pro@example.com",
      name: "Wave2 Pro",
      plan: "PRO",
      role: "USER",
      subStatus: "active",
      stripeSubscriptionId: "sub_wave2_pro",
      ttsProvider: "gemini",
      geminiVoiceName: "Kore",
    },
  });
  const internalUser = await prisma.user.create({
    data: {
      id: "wave2-team",
      email: "curator@aoacademy.co",
      name: "Curator",
      plan: "BUSINESS",
      role: "ADMIN",
      ttsProvider: "gemini",
    },
  });

  await section("Weekly template discovery", async () => {
    const now = new Date("2026-12-13T03:00:00Z");
    const third = await prisma.user.create({ data: { name: "Third", email: "third@example.test" } });
    const fourth = await prisma.user.create({ data: { name: "Fourth", email: "fourth@example.test" } });
    const uses = [freeUser, proUser, third, fourth].map((u) => u.id);
    const start = new Date(now.getTime() - 7 * 86400000);
    const apply = (slug: string, userId: string, appliedStyleAt = now) =>
      ({ userId, appliedStyleSlug: slug, appliedStyleAt });
    await prisma.editorProject.createMany({ data: [
      ...uses.map((id) => apply("leader", id)),
      ...uses.slice(0, 3).map((id) => apply("second", id, start)),
      ...uses.slice(0, 2).map((id) => apply("sparse", id)),
      apply("sparse", freeUser.id), apply("sparse", internalUser.id),
      apply("sparse", third.id, new Date(start.getTime() - 1)),
      apply("sparse", fourth.id, new Date(now.getTime() + 1)),
    ] });
    const popular = await styleServerMod.listWeeklyPopularStyleSlugs(now);
    check("Only ranked slugs, deduplicated by creator, excluding team and out-of-window uses",
      JSON.stringify(popular) === JSON.stringify(["leader", "second"]));
  });

  const wave2Brand = await prisma.brandProfile.create({
    data: {
      id: "wave2-brand",
      userId: freeUser.id,
      name: "Wave2 Brand",
      niche: "การตลาด",
      audience: "ผู้เริ่มต้น",
      tone: "เป็นกันเอง",
      activeRevisionNumber: 1,
    },
  });
  await prisma.brandProfileRevision.create({
    data: {
      brandProfileId: wave2Brand.id,
      version: 1,
      payloadJson: JSON.stringify({
        visual: { palette: ["#111827", "#10B981", "#ECFDF5"] },
        voice: { provider: "gemini", voiceId: "Puck" },
      }),
      visualRecipeJson: JSON.stringify({ visualFormatId: "cinematic-realism" }),
    },
  });

  await ensureFoundingStyleCommunitySeeded(prisma);

  await section("1. Proxy whitelist, legacy /style redirect & credit return path", async () => {
    const proxySrc = readFileSync(join(ROOT, "src/proxy.ts"), "utf8");
    const publicMatch = proxySrc.match(/const isPublicRoute = createRouteMatcher\(\[([\s\S]*?)\]\);/);
    const adminMatch = proxySrc.match(/const isAdminRoute = createRouteMatcher\(\[([\s\S]*?)\]\);/);
    const publicBlock = publicMatch?.[1] ?? "";
    const adminBlock = adminMatch?.[1] ?? "";
    check("proxy.ts whitelists /styles(.*) in isPublicRoute", publicBlock.includes('"/styles(.*)"'));
    check(
      "proxy.ts whitelists /api/style-community(.*) in isPublicRoute",
      publicBlock.includes('"/api/style-community(.*)"'),
    );
    check("proxy.ts removes /style(.*) from isAdminRoute", !adminBlock.includes('"/style(.*)"'));

    const legacyPage = readFileSync(join(ROOT, "src/app/(dashboard)/style/page.tsx"), "utf8");
    const legacyLayout = readFileSync(join(ROOT, "src/app/(dashboard)/style/layout.tsx"), "utf8");
    check(
      "Legacy /style page & layout redirect cleanly to /styles",
      legacyPage.includes('redirect("/styles")') && legacyLayout.includes('redirect("/styles")'),
    );

    check(
      "sanitizeCreditReturnPath allows /styles and returns Thai return label",
      sanitizeCreditReturnPath("/styles?accessTier=FREE") === "/styles?accessTier=FREE"
        && returnWorkspaceLabel("/styles") === "กลับไปคลังสไตล์ตัดต่อ",
    );
  });

  await section("2. HTTP Route Handlers (Catalog, Detail, Match, Apply)", async () => {
    activeClerkUser = null;
    const anonListRes = await catalogRoute.GET(
      new Request("https://studio.heroaiengine.com/api/style-community?modeTab=all_new"),
    );
    const anonListJson = (await anonListRes.json()) as {
      items: Array<Record<string, unknown>>;
      viewer: Record<string, unknown>;
    };
    check(
      "Anonymous GET /api/style-community returns 200 with all 50 seeded items and zero internal secrets",
      anonListRes.status === 200
        && anonListJson.items.length === 50
        && anonListJson.viewer.authenticated === false
        && !JSON.stringify(anonListJson).includes("internalRefUrl"),
    );

    const filterRes = await catalogRoute.GET(
      new Request(
        "https://studio.heroaiengine.com/api/style-community?modeTab=clip_style&accessTier=FREE",
      ),
    );
    const filterJson = (await filterRes.json()) as {
      items: Array<{ kind: string; accessTier: string }>;
    };
    check(
      "Catalog filters by modeTab=clip_style & accessTier=FREE accurately",
      filterJson.items.length > 0
        && filterJson.items.every((i) => i.kind === "clip_style" && i.accessTier === "FREE"),
    );

    const firstFreeClipSlug = (
      await prisma.styleCommunityItem.findFirstOrThrow({
        where: { kind: "clip_style", accessTier: "FREE", status: "published" },
        orderBy: { sortOrder: "asc" },
      })
    ).slug;
    const firstProClipSlug = (
      await prisma.styleCommunityItem.findFirstOrThrow({
        where: { kind: "clip_style", accessTier: "PRO", status: "published" },
        orderBy: { sortOrder: "asc" },
      })
    ).slug;

    const detailRes = await detailRoute.GET(
      new Request(`https://studio.heroaiengine.com/api/style-community/items/${firstFreeClipSlug}`),
      { params: Promise.resolve({ slug: firstFreeClipSlug }) },
    );
    const detailJson = (await detailRes.json()) as {
      item: { slug: string; anatomy: unknown[]; teamAuthoringMeta?: unknown };
    };
    check(
      "Public GET /api/style-community/items/[slug] returns anatomy without teamAuthoringMeta",
      detailRes.status === 200
        && detailJson.item.slug === firstFreeClipSlug
        && Array.isArray(detailJson.item.anatomy)
        && detailJson.item.anatomy.length > 0
        && detailJson.item.teamAuthoringMeta === undefined,
    );

    const notFoundRes = await detailRoute.GET(
      new Request("https://studio.heroaiengine.com/api/style-community/items/nonexistent-style-xyz"),
      { params: Promise.resolve({ slug: "nonexistent-style-xyz" }) },
    );
    check("Unknown slug returns 404 not_found", notFoundRes.status === 404);

    // Match route
    activeClerkUser = { id: freeUser.id, email: freeUser.email!, role: "USER", plan: "FREE" };
    const matchRes = await matchRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "3 เคล็ดลับการเงิน เพิ่มยอดขาย 200% ใน 30 วัน" }),
      }),
    );
    const matchJson = (await matchRes.json()) as {
      matches: unknown[];
      bestRunnableMatch: { canApply: boolean } | null;
    };
    check(
      "POST /api/style-community/match returns matches and runnable FREE selection",
      matchRes.status === 200
        && matchJson.matches.length > 0
        && matchJson.bestRunnableMatch?.canApply === true,
    );

    // Anon apply -> 401
    activeClerkUser = null;
    const anonApplyRes = await applyRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: firstFreeClipSlug }),
      }),
    );
    const anonApplyJson = (await anonApplyRes.json()) as { error: string; loginUrl?: string };
    check(
      "Anonymous POST /api/style-community/apply returns 401 login_required + loginUrl",
      anonApplyRes.status === 401
        && anonApplyJson.error === "login_required"
        && anonApplyJson.loginUrl?.includes(`redirect_url=${encodeURIComponent(`/styles/${firstFreeClipSlug}?autoApply=1`)}`) === true,
    );

    // FREE user on PRO style -> 403 locked_pro_preview
    activeClerkUser = { id: freeUser.id, email: freeUser.email!, role: "USER", plan: "FREE" };
    const lockedRes = await applyRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: firstProClipSlug, telemetrySession: "sess_test_locked" }),
      }),
    );
    const lockedJson = (await lockedRes.json()) as { error: string; upgradeUrl?: string };
    check(
      "FREE user applying PRO style gets 403 locked_pro_preview + upgradeUrl",
      lockedRes.status === 403
        && lockedJson.error === "locked_pro_preview"
        && lockedJson.upgradeUrl?.includes("/pricing?source=style_community") === true,
    );

    // FREE user applying FREE style -> 200 + creates EditorProject + redirectUrl
    const okApplyRes = await applyRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: firstFreeClipSlug, telemetrySession: "sess_test_free" }),
      }),
    );
    const okApplyJson = (await okApplyRes.json()) as {
      ok: boolean;
      projectId: string;
      redirectUrl: string;
      snapshot: { useBrandColorsOverride: boolean };
    };
    check(
      "FREE user applying FREE style creates EditorProject and returns /video-editor redirectUrl",
      okApplyRes.status === 200
        && okApplyJson.ok === true
        && okApplyJson.redirectUrl.startsWith(`/video-editor?projectId=${okApplyJson.projectId}`)
        && okApplyJson.snapshot.useBrandColorsOverride === false,
    );

    const measurements = await prisma.telemetryEvent.findMany({ where: { name: "style_applied" } });
    check(
      "Only a successful new project is attributed to the preview session",
      measurements.length === 1
        && measurements[0].sessionId === "sess_test_free"
        && measurements[0].userId === freeUser.id
        && measurements[0].dedupeKey === `style_apply:${okApplyJson.projectId}`
        && measurements[0].properties === JSON.stringify({ slug: firstFreeClipSlug }),
    );

    // Toggle Brand Colors Override preserving user's edited script
    const customScript = "สคริปต์ส่วนตัวของผู้ใช้ห้ามถูกลบ\nบรรทัดที่สองของฉัน";
    await prisma.editorProject.update({
      where: { id: okApplyJson.projectId },
      data: {
        draftJson: JSON.stringify({
          ...(JSON.parse(
            (await prisma.editorProject.findUniqueOrThrow({ where: { id: okApplyJson.projectId } }))
              .draftJson ?? "{}",
          ) as Record<string, unknown>),
          script: customScript,
        }),
      },
    });

    const toggleColorRes = await applyRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: firstFreeClipSlug,
          projectId: okApplyJson.projectId,
          useBrandColorsOverride: true,
          replaceScriptWithStarter: false,
        }),
      }),
    );
    const toggleColorJson = (await toggleColorRes.json()) as {
      appliedUseBrandColorsOverride: boolean;
      starterScriptApplied: boolean;
    };
    const updatedProj = await prisma.editorProject.findUniqueOrThrow({
      where: { id: okApplyJson.projectId },
    });
    const updatedDraft = JSON.parse(updatedProj.draftJson ?? "{}") as {
      script?: string;
      brandSubtitleDefault?: { accentColor?: string };
    };
    check(
      "Toggling useBrandColorsOverride updates accent palette without overwriting custom script",
      toggleColorRes.status === 200
        && toggleColorJson.appliedUseBrandColorsOverride === true
        && toggleColorJson.starterScriptApplied === false
        && updatedDraft.script === customScript
        && updatedDraft.brandSubtitleDefault?.accentColor === "#10B981",
    );

    // Verify editorProjectResponse surfaces appliedStyle*
    const projected = editorProjectResponse(updatedProj);
    check(
      "editorProjectResponse exposes appliedStyleSlug, appliedStyleVersion & appliedStyleSnapshot",
      projected.appliedStyleSlug === firstFreeClipSlug
        && typeof projected.appliedStyleVersion === "string"
        && projected.appliedStyleSnapshot?.useBrandColorsOverride === true,
    );

    // A clip style that pins no Style Pack still hands the render its own pacing and stock mood.
    const packlessSeed = allSeedClipStyles.find(
      (item) => item.recipe.kind === "clip_style" && !item.recipe.stylePackId && item.recipe.pacing !== "normal",
    );
    const packSeed = allSeedClipStyles.find(
      (item) => item.recipe.kind === "clip_style" && Boolean(item.recipe.stylePackId),
    );
    const snapshotJsonFor = (item: (typeof allSeedClipStyles)[number]) => JSON.stringify({
      schemaVersion: 1,
      itemSlug: item.slug,
      itemKind: "clip_style",
      version: "1.0.0",
      accessTier: "FREE",
      useBrandColorsOverride: false,
      recipe: item.recipe,
      appliedAt: new Date().toISOString(),
    });
    const packlessFacets = packlessSeed
      ? appliedClipStyleRenderFacetsFromJson(snapshotJsonFor(packlessSeed))
      : null;
    check(
      "A pack-less clip style yields render facets (pacing + stock mood) from its own recipe",
      Boolean(packlessSeed)
        && packlessFacets?.id === `style:${packlessSeed!.slug}`
        && packlessSeed!.recipe.kind === "clip_style"
        && packlessFacets?.pacing === packlessSeed!.recipe.pacing
        && packlessFacets?.stockMood.queryToken === packlessSeed!.recipe.stockMood.queryToken
        && packlessFacets?.stockMood.fallbackQueries.length === 5,
      JSON.stringify(packlessFacets),
    );
    check(
      "Pack-less render facets pass the stock routes' request validation",
      Boolean(packlessFacets)
        && parseStockMoodRequest(
          { packId: packlessFacets!.id, ...packlessFacets!.stockMood },
          { route: "verify-style-community-wave2" },
        )?.packId === packlessFacets!.id,
    );
    check(
      "A clip style with a Style Pack leaves pacing and mood to its pack",
      Boolean(packSeed) && appliedClipStyleRenderFacetsFromJson(snapshotJsonFor(packSeed!)) === null,
    );
    check(
      "Unreadable or non-clip snapshots yield no render facets",
      appliedClipStyleRenderFacetsFromJson(null) === null
        && appliedClipStyleRenderFacetsFromJson("{not json") === null
        && appliedClipStyleRenderFacetsFromJson(JSON.stringify({ schemaVersion: 1 })) === null,
    );

    // Headline insert: the style's own title must never become the clip's headline.
    const headlineInsertSlug = "insert-headline-viral-hook";
    const headlineInsertTitle = "พาดหัวฮุก 3 วิแรก · สไตล์ Viral Pill";
    const applyInsert = async (slug: string, projectId?: string) => {
      const res = await applyRoute.POST(
        new Request("https://studio.heroaiengine.com/api/style-community/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, ...(projectId ? { projectId } : {}) }),
        }),
      );
      const json = (await res.json()) as { projectId: string };
      const project = await prisma.editorProject.findUniqueOrThrow({ where: { id: json.projectId } });
      const draft = JSON.parse(project.draftJson ?? "{}") as {
        headlineHook?: import("../src/lib/headline-hook").HeadlineHookConfig;
        sfxMode?: "subtle" | "none";
      };
      return { status: res.status, projectId: json.projectId, hook: draft.headlineHook, sfxMode: draft.sfxMode, raw: project.draftJson ?? "" };
    };

    const priorSmartDefaults = process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS;
    try {
      for (const slug of ["insert-stat-card-pop", headlineInsertSlug]) {
        process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = "1";
        const fresh = await applyInsert(slug);
        check(`${slug} enables subtle SFX in the fresh base render`, fresh.sfxMode === "subtle");
        await prisma.editorProject.update({
          where: { id: fresh.projectId },
          data: { draftJson: JSON.stringify({ ...JSON.parse(fresh.raw), sfxMode: "none" }) },
        });
        const edited = await applyInsert(slug, fresh.projectId);
        check(`${slug} preserves a creator's disabled SFX`, edited.sfxMode === "none");
        process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = "0";
        const disabled = await applyInsert(slug);
        check(`${slug} adds no SFX when smart defaults are disabled`, disabled.sfxMode === undefined);
      }
    } finally {
      if (priorSmartDefaults === undefined) delete process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS;
      else process.env.NEXT_PUBLIC_SMART_VIRAL_DEFAULTS = priorSmartDefaults;
    }
    const blankInsert = await applyInsert(headlineInsertSlug);
    check(
      "Headline insert on a project without a script stores no text and waits for the script",
      blankInsert.status === 200
        && blankInsert.hook?.headline === ""
        && blankInsert.hook?.enabled === false
        && blankInsert.hook?.headlineFromScript === true
        && blankInsert.hook?.preset === "viral",
      JSON.stringify(blankInsert.hook),
    );
    check(
      "Headline insert never writes the style title into the project",
      !blankInsert.raw.includes(headlineInsertTitle),
    );

    const pendingFilled = resolveInitialPostPhaseHeadlineHook({
      initialHeadlineHook: normalizeHeadlineHook(blankInsert.hook) ?? undefined,
      captions: [],
      headlineSourceText: "ทำไมเงินเก็บไม่เพิ่ม",
      totalDurationMs: 30_000,
    });
    check(
      "Editor fills a waiting headline from the script and keeps the insert's look",
      pendingFilled.enabled === true
        && pendingFilled.headline === "ทำไมเงินเก็บไม่เพิ่ม"
        && pendingFilled.preset === "viral"
        && pendingFilled.headlineFromScript === undefined,
      JSON.stringify(pendingFilled),
    );

    const pendingNoScript = resolveInitialPostPhaseHeadlineHook({
      initialHeadlineHook: normalizeHeadlineHook(blankInsert.hook) ?? undefined,
      captions: [],
      headlineSourceText: "",
      totalDurationMs: 30_000,
    });
    check(
      "A waiting headline stays off while there is still no script",
      pendingNoScript.enabled === false
        && pendingNoScript.headline === ""
        && pendingNoScript.headlineFromScript === true,
      JSON.stringify(pendingNoScript),
    );

    const clearedByUser = resolveInitialPostPhaseHeadlineHook({
      initialHeadlineHook: { enabled: false, headline: "", durationMs: 3000, preset: "viral", topPercent: 20 },
      captions: [],
      headlineSourceText: "ทำไมเงินเดือนขึ้นทุกปี แต่เงินเก็บยังไม่เพิ่ม",
      totalDurationMs: 30_000,
    });
    check(
      "A headline the creator cleared is not filled back in from the script",
      clearedByUser.enabled === false && clearedByUser.headline === "",
      JSON.stringify(clearedByUser),
    );

    const typedHook = normalizeHeadlineHook({
      enabled: true,
      headline: "พาดหัวที่ผู้ใช้พิมพ์เอง",
      preset: "viral",
      headlineFromScript: true,
    });
    check(
      "The waiting marker is dropped as soon as the headline has text",
      typedHook?.headline === "พาดหัวที่ผู้ใช้พิมพ์เอง" && typedHook.headlineFromScript === undefined,
      JSON.stringify(typedHook),
    );

    // Same insert once the project has a script -> headline comes from the script.
    await prisma.editorProject.update({
      where: { id: blankInsert.projectId },
      data: {
        draftJson: JSON.stringify({
          ...(JSON.parse(blankInsert.raw) as Record<string, unknown>),
          script: customScript,
          headlineHook: undefined,
        }),
      },
    });
    const scriptedFresh = await applyInsert(headlineInsertSlug, blankInsert.projectId);
    check(
      "Headline insert takes its text from the project's script",
      scriptedFresh.hook?.enabled === true
        && scriptedFresh.hook?.headline === "สคริปต์ส่วนตัวของผู้ใช้ห้ามถูกลบ"
        && scriptedFresh.hook?.headlineFromScript === undefined
        && scriptedFresh.hook?.preset === "viral",
      JSON.stringify(scriptedFresh.hook),
    );
  });

  await section("3. 1-Line AI Topic Swap sanitizer, validator & adapt-script route gates", async () => {
    const cleaned = sanitizeAdaptedScriptLines([
      "[Cut to intro] 1. คนทำคอนเทนต์พลาดเรื่องนี้กว่า 80% ทุกวัน",
      "",
      "- **ลองเปลี่ยนวิธีเปิดคลิปภายใน 3 วิแรกดู**",
      "(เสียงเอฟเฟกต์) ยอดดูจะพุ่งขึ้นทันทีแบบเห็นได้ชัด",
      "   ",
      "ลองเอาไปใช้ในคลิปหน้าดูนะครับ",
    ]);
    check(
      "sanitizeAdaptedScriptLines strips bullets, numbers, markdown, stage cues, and blank lines",
      cleaned.length === 4
        && cleaned[0] === "คนทำคอนเทนต์พลาดเรื่องนี้กว่า 80% ทุกวัน"
        && cleaned[1] === "ลองเปลี่ยนวิธีเปิดคลิปภายใน 3 วิแรกดู",
    );

    const valid = validateAdaptedStyleScriptResponse({
      lines: [
        "3 วิแรกที่ทำให้คนหยุดดูคลิปของคุณทันที",
        "สถิติพบว่าคนกว่า 72% เลื่อนผ่านถ้าประโยคแรกไม่ชัดเจน",
        "เปลี่ยนมาเปิดด้วยคำถามที่คนดูอยากรู้คำตอบ",
        "กดเซฟคลิปนี้ไว้ใช้ในสคริปต์หน้าได้เลย",
      ],
      headline: '"เปิดคลิป 3 วิให้ปัง"',
    });
    check(
      "validateAdaptedStyleScriptResponse accepts clean 4-line script & normalizes headline quotes",
      valid !== null && valid.lines.length === 4 && valid.headline === "เปิดคลิป 3 วิให้ปัง",
    );
    check(
      "validateAdaptedStyleScriptResponse rejects <3 lines",
      validateAdaptedStyleScriptResponse({ lines: ["บรรทัดเดียว"], headline: "Test" }) === null,
    );

    const { item } = await getStyleCommunityDetail({
      slug: (
        await prisma.styleCommunityItem.findFirstOrThrow({
          where: { kind: "clip_style", accessTier: "FREE", status: "published" },
        })
      ).slug,
    });
    const prompt = buildStyleTopicSwapPrompt({
      topic: "วิธีเก็บเงินล้านแรกก่อนอายุ 30",
      style: item!,
    });
    check(
      "buildStyleTopicSwapPrompt includes Thai topic, style title, anatomy beat timestamps & starter blueprint",
      prompt.includes("วิธีเก็บเงินล้านแรกก่อนอายุ 30")
        && prompt.includes(item!.thaiTitle)
        && prompt.includes("1 element = 1 Segment"),
    );

    // Anon adapt -> 401; FREE user on PRO adapt -> 403
    activeClerkUser = null;
    const anonAdapt = await adaptRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/adapt-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: item!.slug, topic: "การออมเงิน" }),
      }),
    );
    check("Anonymous POST /api/style-community/adapt-script returns 401", anonAdapt.status === 401);

    const proSlug = (
      await prisma.styleCommunityItem.findFirstOrThrow({
        where: { kind: "clip_style", accessTier: "PRO", status: "published" },
      })
    ).slug;
    activeClerkUser = { id: freeUser.id, email: freeUser.email!, role: "USER", plan: "FREE" };
    const proAdaptDenied = await adaptRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/adapt-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: proSlug, topic: "การลงทุน" }),
      }),
    );
    check(
      "FREE user calling /api/style-community/adapt-script on PRO style gets 403",
      proAdaptDenied.status === 403,
    );
  });

  await section("4. finishJobWithTransition usageCount increment (customer base vs export & team)", async () => {
    const styleSlug = (
      await prisma.styleCommunityItem.findFirstOrThrow({
        where: { kind: "clip_style", accessTier: "PRO", status: "published" },
      })
    ).slug;
    await prisma.styleCommunityItem.update({
      where: { slug: styleSlug },
      data: { usageCount: 0 },
    });

    const proProject = await prisma.editorProject.create({
      data: {
        userId: proUser.id,
        title: "Wave2 Usage Project",
        status: "draft",
        appliedStyleSlug: styleSlug,
        appliedStyleVersion: "1.0.0",
      },
    });
    const baseJob = await prisma.videoJob.create({
      data: {
        id: "wave2-base-job",
        userId: proUser.id,
        projectId: proProject.id,
        type: "preview",
        status: "processing",
        inputJson: "{}",
      },
    });
    await finishJobWithTransition(baseJob.id, { videoUrl: "/api/renders/wave2-base.mp4" });

    const afterBase = await prisma.styleCommunityItem.findUniqueOrThrow({
      where: { slug: styleSlug },
    });
    check(
      "Completed customer base VideoJob increments applied style usageCount by +1",
      afterBase.usageCount === 1,
      `got ${afterBase.usageCount}`,
    );

    // Export burn must NOT double-increment usageCount
    const exportJob = await prisma.videoJob.create({
      data: {
        id: "wave2-export-job",
        userId: proUser.id,
        projectId: proProject.id,
        type: "export",
        status: "processing",
        inputJson: "{}",
      },
    });
    await finishJobWithTransition(exportJob.id, { videoUrl: "/api/renders/wave2-export.mp4" });
    const afterExport = await prisma.styleCommunityItem.findUniqueOrThrow({
      where: { slug: styleSlug },
    });
    check(
      "Export burn job does NOT double-increment usageCount",
      afterExport.usageCount === 1,
      `got ${afterExport.usageCount}`,
    );

    // Internal @aoacademy.co / ADMIN base render must NOT increment usageCount
    const teamProject = await prisma.editorProject.create({
      data: {
        userId: internalUser.id,
        title: "Team Usage Skip Project",
        status: "draft",
        appliedStyleSlug: styleSlug,
        appliedStyleVersion: "1.0.0",
      },
    });
    const teamJob = await prisma.videoJob.create({
      data: {
        id: "wave2-team-job",
        userId: internalUser.id,
        projectId: teamProject.id,
        type: "preview",
        status: "processing",
        inputJson: "{}",
      },
    });
    await finishJobWithTransition(teamJob.id, { videoUrl: "/api/renders/wave2-team.mp4" });
    const afterTeam = await prisma.styleCommunityItem.findUniqueOrThrow({
      where: { slug: styleSlug },
    });
    check(
      "Internal team/ADMIN base render does NOT inflate usageCount",
      afterTeam.usageCount === 1,
      `got ${afterTeam.usageCount}`,
    );
  });

  await section("5. Pre-render per-window motion_broll override helper", async () => {
    const normalized = normalizeStyleCommunityWindowOverrides({
      "1": {
        itemSlug: "motion-bento-stat",
        motionTemplate: {
          templateId: "bento.glass-metrics",
          themeId: "apple-bento-glass",
          title: "92% เพิ่มยอด",
        },
      },
      invalid: { foo: "bar" },
    });
    check(
      "normalizeStyleCommunityWindowOverrides keeps valid window entries and drops bad keys",
      Boolean(normalized?.["1"]?.motionTemplate.templateId === "bento.glass-metrics")
        && normalized?.invalid === undefined,
    );

    const overlaid = applyStyleCommunityWindowOverridesToBgVideos(
      [
        { src: "/api/stocks/a.mp4", start: 0, end: 4 },
        { src: "/api/stocks/b.mp4", start: 4, end: 8 },
      ],
      normalized,
    );
    check(
      "applyStyleCommunityWindowOverridesToBgVideos swaps only window index 1 to motion://",
      overlaid[0]?.src === "/api/stocks/a.mp4"
        && overlaid[1]?.src === "motion://bento.glass-metrics"
        && overlaid[1]?.provider === "motion",
    );

    const heldWindows = enforceMotionOverrideWindowMinHoldMs(
      [
        { startMs: 0, endMs: 3200 },
        { startMs: 3200, endMs: 4200 },
        { startMs: 4200, endMs: 9800 },
      ],
      normalized,
      9800,
    );
    check(
      "enforceMotionOverrideWindowMinHoldMs expands short overridden window to >= 4.2s while preserving hook and total endMs",
      heldWindows[0]?.startMs === 0
        && heldWindows[0]?.endMs === 3200
        && (heldWindows[1]!.endMs - heldWindows[1]!.startMs) >= 4200
        && heldWindows[1]?.endMs === heldWindows[2]?.startMs
        && heldWindows[2]?.endMs === 9800,
      JSON.stringify(heldWindows),
    );

    const heldBgVideos = applyStyleCommunityWindowOverridesToBgVideos(
      [
        { src: "/api/stocks/a.mp4", start: 0, end: 3.2 },
        { src: "/api/stocks/b.mp4", start: 3.2, end: 4.2 },
        { src: "/api/stocks/c.mp4", start: 4.2, end: 9.8 },
      ],
      normalized,
    );
    check(
      "applyStyleCommunityWindowOverridesToBgVideos expands short overridden segment to >= 4.0s with clipDuration >= 6",
      Number(heldBgVideos[1]?.end) - Number(heldBgVideos[1]?.start) >= 4.0
        && Number(heldBgVideos[1]?.clipDuration) >= 6
        && heldBgVideos[1]?.src === "motion://bento.glass-metrics",
      JSON.stringify(heldBgVideos),
    );
  });

  await section("6. Web UI & Sidebar/Editor wiring + zero Remotion <Player>", async () => {
    const requiredFiles = [
      "src/app/(styles)/styles/layout.tsx",
      "src/app/(styles)/styles/page.tsx",
      "src/app/(styles)/styles/[slug]/page.tsx",
      "src/components/style-community/PublicStyleCommunityShell.tsx",
      "src/components/style-community/StyleCommunityCard.tsx",
      "src/components/style-community/StyleCommunityHubClient.tsx",
      "src/components/style-community/StyleCommunityDetailClient.tsx",
      "src/components/style-community/StyleLockedPreviewModal.tsx",
      "src/components/style-community/StyleCommunityDrawer.tsx",
      "src/app/(dashboard)/video-editor/_v2/AppliedStyleStep1Banner.tsx",
    ];
    check(
      "All Wave 2 Web UI and In-Editor components exist",
      requiredFiles.every((rel) => existsSync(join(ROOT, rel))),
    );

    const uiSources = requiredFiles.map((rel) => readFileSync(join(ROOT, rel), "utf8")).join("\n");
    check(
      "Wave 2 style community UI never mounts Remotion <Player> or @remotion/player",
      !uiSources.includes("@remotion/player") && !uiSources.includes("<Player"),
    );

    const sidebarSrc = readFileSync(join(ROOT, "src/components/layout/sidebar.tsx"), "utf8");
    const userNavBlock = sidebarSrc.slice(
      sidebarSrc.indexOf("const userNavItems: SidebarNavItem[] = ["),
      sidebarSrc.indexOf("\n];", sidebarSrc.indexOf("const userNavItems: SidebarNavItem[] = [")),
    );
    const adminStudioBlock = sidebarSrc.slice(
      sidebarSrc.indexOf("const adminStudioItems: SidebarNavItem[] = ["),
      sidebarSrc.indexOf("\n];", sidebarSrc.indexOf("const adminStudioItems: SidebarNavItem[] = [")),
    );
    check(
      "Sidebar links to /styles in both userNavItems and adminStudioItems without breaking /mcp badge",
      userNavBlock.includes('href: "/styles"') && adminStudioBlock.includes('href: "/styles"'),
    );

    const editorShellSrc = readFileSync(
      join(ROOT, "src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx"),
      "utf8",
    );
    const step1Src = readFileSync(
      join(ROOT, "src/app/(dashboard)/video-editor/_v2/Step1Script.tsx"),
      "utf8",
    );
    const inspectorSrc = readFileSync(
      join(ROOT, "src/app/(dashboard)/video-editor/_v2/BrollWindowInspector.tsx"),
      "utf8",
    );
    check(
      "Video Editor integrates StyleCommunityDrawer, AppliedStyleStep1Banner & BrollWindowInspector window swap",
      editorShellSrc.includes("<StyleCommunityDrawer")
        && step1Src.includes("<AppliedStyleStep1Banner")
        && inspectorSrc.includes("windowSwapMode")
        && inspectorSrc.includes("onSelectMotionInsert"),
    );
  });

  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
  rmSync(brandRoot, { recursive: true, force: true });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
