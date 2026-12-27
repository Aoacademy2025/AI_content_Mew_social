// Run with: node --conditions=react-server --import tsx scripts/verify-style-apply-parity.ts
//
// HERO-166 — the same clip style has to give the same clip whether the customer applies it
// on the website or asks for it through MCP. Each path used to decide voice speed, voice tone
// and motion colours on its own; this pins them to one shared answer.
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "styleapplyparity-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.BRAND_ASSET_ROOT = mkdtempSync(join(tmpdir(), "styleapplyparity-brand-"));
process.env.BRAND_VISUAL_SYSTEM_ENABLED = "1";
process.env.BRAND_VISUAL_ROLLOUT_PERCENT = "100";
process.env.BRAND_VISUAL_ROLLOUT_STARTED_AT = "2026-01-01T00:00:00.000Z";
execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

let passed = 0;
let failures = 0;
function ok(cond: boolean, msg: string) {
  if (!cond) { failures++; console.error("FAIL:", msg); }
  else { passed++; console.log("ok:", msg); }
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const contract = await import("../src/lib/style-community-contract");
  const { ALL_SEEDED_STYLE_ITEMS } = await import("../src/lib/style-community-batch1-data");
  const { TEMPLATE_TTS_SPEED_BY_PACING, TEMPLATE_VOICE_STYLE_BY_ID } = await import(
    "../src/lib/video-template-apply"
  );
  const { applyStyleCommunityItemToProject } = await import("../src/lib/style-community.server");
  const { resolveInitialPostPhaseHeadlineHook } = await import("../src/lib/headline-hook");
  const { resolveMcpStyleForQuote } = await import("../src/lib/mcp/style-community-job.server");

  const now = new Date("2026-12-08T12:00:00.000Z");
  const clipStyles = ALL_SEEDED_STYLE_ITEMS.filter((item) => item.recipe.kind === "clip_style");
  const recipeOf = (slug: string) => {
    const item = clipStyles.find((candidate) => candidate.slug === slug)!;
    if (item.recipe.kind !== "clip_style") throw new Error("not a clip style");
    return item.recipe;
  };
  const snapshotOf = (slug: string, useBrandColorsOverride = false) => {
    const item = ALL_SEEDED_STYLE_ITEMS.find((candidate) => candidate.slug === slug)!;
    return {
      schemaVersion: 1 as const,
      itemSlug: item.slug,
      itemKind: item.kind,
      version: item.version,
      accessTier: item.accessTier,
      useBrandColorsOverride,
      recipe: item.recipe,
      appliedAt: now.toISOString(),
    };
  };

  // ── 1. One function decides what a style sets ───────────────────────────────────────────
  {
    const wrongSpeed: string[] = [];
    const wrongTone: string[] = [];
    for (const item of clipStyles) {
      const recipe = recipeOf(item.slug);
      const defaults = contract.resolveAppliedClipStyleProjectDefaults({ snapshot: snapshotOf(item.slug) });
      if (defaults.ttsSpeed !== TEMPLATE_TTS_SPEED_BY_PACING[recipe.pacing]) wrongSpeed.push(item.slug);
      const expectedTone = recipe.stylePackId ? TEMPLATE_VOICE_STYLE_BY_ID[recipe.stylePackId] : undefined;
      if (defaults.geminiVoiceStyle !== expectedTone) wrongTone.push(item.slug);
    }
    ok(wrongSpeed.length === 0, `the shared defaults carry each style's voice speed (${wrongSpeed.join(", ") || "all"})`);
    ok(wrongTone.length === 0, `the shared defaults carry the voice tone of the style's template (${wrongTone.join(", ") || "all"})`);
    ok(
      clipStyles.some((item) => recipeOf(item.slug).pacing !== "normal"),
      "fixture: at least one seeded style is not normal-paced",
    );
  }

  // ── 2. The same style through both paths ────────────────────────────────────────────────
  const user = await prisma.user.create({
    data: {
      id: "parity-pro",
      email: "parity@example.com",
      name: "Parity",
      plan: "PRO",
      role: "USER",
      stripeSubscriptionId: "sub_parity",
      subStatus: "active",
      planExpiresAt: new Date("2027-06-01T00:00:00.000Z"),
      ttsProvider: "gemini",
      geminiVoiceName: "Aoede",
    },
  });
  await prisma.payment.create({
    data: {
      userId: user.id,
      stripeSessionId: "cs_test_parity",
      amount: 59000,
      plan: "PRO",
      periodDays: 30,
      status: "PAID",
      paidAt: new Date("2026-11-20T00:00:00.000Z"),
    },
  });
  const paletteOfLook = (look: unknown): string | null => {
    const parsed = typeof look === "string" ? JSON.parse(look) : look;
    const palette = (parsed as { brandVisualLanguage?: { palette?: unknown } } | null)?.brandVisualLanguage?.palette;
    return Array.isArray(palette) ? palette.join(",") : null;
  };

  const compared: string[] = [];
  const testedSources = new Set<string>();
  const speedDiff: string[] = [];
  const toneDiff: string[] = [];
  const moodDiff: string[] = [];
  const paletteDiff: string[] = [];
  for (const item of clipStyles) {
    const recipe = recipeOf(item.slug);
    let web: Awaited<ReturnType<typeof applyStyleCommunityItemToProject>>;
    try {
      web = await applyStyleCommunityItemToProject({ userId: user.id, slug: item.slug, now });
    } catch {
      continue; // a style this account may not apply is not a parity question
    }
    const project = await prisma.editorProject.findUniqueOrThrow({ where: { id: web.projectId } });
    const draft = JSON.parse(project.draftJson ?? "{}") as Record<string, unknown>;
    if (web.starterScriptApplied) {
      const initialHeadlineHook = draft.headlineHook as import("../src/lib/headline-hook").HeadlineHookConfig;
      const headlineSourceText = draft.mode === "upload" ? "เสียงจากคลิปที่อัปโหลด" : "บทใหม่ที่เขียนเอง";
      const title = resolveInitialPostPhaseHeadlineHook({
        initialHeadlineHook, headlineSourceText, captions: [], totalDurationMs: 12_000,
      });
      ok(
        Boolean(draft.script) && title.enabled && title.headline === headlineSourceText
          && title.preset === recipe.headlineHookPreset,
        `${item.slug} opens with the creator's text instead of the starter script`,
      );
      testedSources.add(recipe.presentationMode);
    }
    const mcp = await resolveMcpStyleForQuote({
      user,
      effectivePlan: "PRO",
      input: { script: "สวัสดีครับ วันนี้มีสามเรื่องที่อยากเล่า", styleSlug: item.slug },
      explicitBrollSource: false,
      hasPresenter: recipe.presentationMode === "avatar",
      hasStoryFootage: recipe.presentationMode === "real_person",
      now,
      toolName: "prepare_video_job",
    } as Parameters<typeof resolveMcpStyleForQuote>[0]);
    if (!("clipStyleDefaults" in mcp) || !mcp.clipStyleDefaults) continue;
    compared.push(item.slug);

    const webSpeed = typeof draft.ttsSpeed === "number" ? draft.ttsSpeed : 1;
    const mcpSpeed = mcp.clipStyleTtsSpeed ?? 1;
    if (webSpeed !== mcpSpeed || webSpeed !== TEMPLATE_TTS_SPEED_BY_PACING[recipe.pacing]) {
      speedDiff.push(`${item.slug} web=${webSpeed} mcp=${mcpSpeed}`);
    }
    if (recipe.presentationMode === "faceless" && recipe.stylePackId) {
      // MCP resolves the tone from the style's template pack (video-quote.server.ts).
      const expected = TEMPLATE_VOICE_STYLE_BY_ID[recipe.stylePackId];
      if (draft.geminiVoiceStyle !== expected || mcp.clipStyleDefaults.geminiVoiceStyle !== expected) {
        toneDiff.push(`${item.slug} web=${String(draft.geminiVoiceStyle)} expected=${expected}`);
      }
    }
    if (draft.musicMoodDefault !== mcp.clipStyleMusicMood) {
      moodDiff.push(`${item.slug} web=${String(draft.musicMoodDefault)} mcp=${String(mcp.clipStyleMusicMood)}`);
    }
    const webPalette = paletteOfLook(project.projectLookJson);
    const mcpPalette = paletteOfLook(mcp.appliedStyle?.projectLookSnapshot ?? null);
    if (webPalette !== mcpPalette) paletteDiff.push(`${item.slug} web=${webPalette} mcp=${mcpPalette}`);
  }
  ok(compared.length >= 12, `compared ${compared.length} seeded clip styles through both paths`);
  ok(testedSources.has("real_person") && testedSources.has("avatar"), "tested both upload transcripts and typed avatar scripts");
  ok(speedDiff.length === 0, `voice speed is the same on web and MCP (${speedDiff.join("; ") || "all equal"})`);
  ok(toneDiff.length === 0, `voice tone follows the style's template on both paths (${toneDiff.join("; ") || "all equal"})`);
  ok(moodDiff.length === 0, `music mood is the same on web and MCP (${moodDiff.join("; ") || "all equal"})`);
  ok(paletteDiff.length === 0, `the pinned look carries the same palette (${paletteDiff.join("; ") || "all equal"})`);

  // ── 3. What the customer chose still wins ───────────────────────────────────────────────
  const fastSlug = clipStyles.find(
    (item) => recipeOf(item.slug).pacing === "fast" && recipeOf(item.slug).presentationMode === "faceless",
  )!.slug;
  const normalSlug = clipStyles.find(
    (item) => recipeOf(item.slug).pacing === "normal" && recipeOf(item.slug).presentationMode === "faceless"
      && recipeOf(item.slug).brollStrategy === "stock",
  )!.slug;
  {
    const first = await applyStyleCommunityItemToProject({ userId: user.id, slug: fastSlug, now });
    const before = await prisma.editorProject.findUnique({ where: { id: first.projectId } });
    const draft = JSON.parse(before!.draftJson ?? "{}") as Record<string, unknown>;
    const opening = draft.headlineHook as import("../src/lib/headline-hook").HeadlineHookConfig;
    ok(opening.durationMs === 3_000, "a new clip style uses the same 3-second opening as an MCP quote");
    await prisma.editorProject.update({
      where: { id: first.projectId },
      data: { draftJson: JSON.stringify({
        ...draft, musicTrack: "my-own-track.mp3", musicTrackKind: "user",
        headlineHook: { ...opening, headline: "คำที่เลือกเอง", durationMs: 7_250 },
      }) },
    });
    await applyStyleCommunityItemToProject({ userId: user.id, slug: normalSlug, projectId: first.projectId, now });
    const after = await prisma.editorProject.findUnique({ where: { id: first.projectId } });
    const afterDraft = JSON.parse(after!.draftJson ?? "{}") as Record<string, unknown>;
    ok((afterDraft.headlineHook as typeof opening).durationMs === 7_250, "reapplying a clip style preserves the chosen duration");
    const chosen = resolveInitialPostPhaseHeadlineHook({
      initialHeadlineHook: afterDraft.headlineHook as typeof opening,
      headlineSourceText: "บทใหม่ที่เขียนเอง", captions: [], totalDurationMs: 12_000,
    });
    ok(chosen.headline === "คำที่เลือกเอง", "an existing custom title still wins after the script and style change");
    ok(afterDraft.musicTrack === "my-own-track.mp3", "a track the customer picked is never replaced by the style");
    ok(
      afterDraft.ttsSpeed === undefined,
      `re-applying a normal-paced style drops the previous style's speed (got ${String(afterDraft.ttsSpeed)})`,
    );
  }
  {
    // A brand voice with its own speed and tone: the style's pacing still decides the speed
    // when it has one (same order as MCP: style, then brand), and the brand's tone wins.
    const brand = await prisma.brandProfile.create({
      data: {
        userId: user.id,
        name: "Parity Brand",
        niche: "test",
        audience: "test",
        tone: "test",
        activeRevisionNumber: 1,
      },
    });
    await prisma.brandProfileRevision.create({
      data: {
        brandProfileId: brand.id,
        version: 1,
        payloadJson: JSON.stringify({
          voice: { provider: "gemini", voiceId: "Kore", geminiVoiceStyle: "calm", ttsSpeed: 1.2 },
        }),
        visualRecipeJson: JSON.stringify({ visualFormatId: "cinematic-realism" }),
      },
    });
    const normal = await applyStyleCommunityItemToProject({ userId: user.id, slug: normalSlug, now });
    const normalDraft = JSON.parse(
      (await prisma.editorProject.findUnique({ where: { id: normal.projectId } }))!.draftJson ?? "{}",
    ) as Record<string, unknown>;
    ok(normalDraft.ttsSpeed === 1.2, `a normal-paced style keeps the brand voice's own speed (got ${String(normalDraft.ttsSpeed)})`);
    ok(normalDraft.geminiVoiceStyle === "calm", `the brand's voice tone wins over the template's (got ${String(normalDraft.geminiVoiceStyle)})`);
    const fast = await applyStyleCommunityItemToProject({ userId: user.id, slug: fastSlug, now });
    const fastDraft = JSON.parse(
      (await prisma.editorProject.findUnique({ where: { id: fast.projectId } }))!.draftJson ?? "{}",
    ) as Record<string, unknown>;
    ok(
      fastDraft.ttsSpeed === TEMPLATE_TTS_SPEED_BY_PACING.fast,
      `a fast style sets its own speed ahead of the brand's, as MCP does (got ${String(fastDraft.ttsSpeed)})`,
    );
  }

  // ── 4. Motion scenes take the style's colours on the web too ────────────────────────────
  {
    const palette = contract.appliedClipStylePaletteFromJson(JSON.stringify(snapshotOf(fastSlug)));
    ok(
      Array.isArray(palette) && palette.join(",") === recipeOf(fastSlug).palette.join(","),
      "the applied snapshot gives the style's palette",
    );
    ok(
      contract.appliedClipStylePaletteFromJson(JSON.stringify(snapshotOf(fastSlug, true))) === null,
      "a customer who chose their brand colours gets no style palette",
    );
    const insert = ALL_SEEDED_STYLE_ITEMS.find((item) => item.recipe.kind !== "clip_style")!;
    ok(
      contract.appliedClipStylePaletteFromJson(JSON.stringify(snapshotOf(insert.slug))) === null
        && contract.appliedClipStylePaletteFromJson("{nope") === null
        && contract.appliedClipStylePaletteFromJson(null) === null,
      "a motion insert, unreadable JSON and no style all give no palette",
    );
    const orchestrator = readFileSync("src/lib/mcp/orchestrator.ts", "utf8");
    ok(
      /appliedClipStylePaletteFromJson\(/.test(orchestrator),
      "the render reads the applied style's palette when the job sent none",
    );
    const direct = orchestrator.match(/motionBrandPalette: input\.brandPalette|palette: input\.brandPalette,/g) ?? [];
    ok(
      direct.length === 0,
      `no motion scene is coloured from the job palette alone (${direct.length} direct uses left)`,
    );
    const mcpJob = readFileSync("src/lib/mcp/style-community-job.server.ts", "utf8");
    ok(
      /resolvedDefaults\.ttsSpeed/.test(mcpJob) && !/TEMPLATE_TTS_SPEED_BY_PACING/.test(mcpJob),
      "MCP takes the voice speed from the shared defaults, not from its own table lookup",
    );
  }

  // A new whole-clip style replaces the previous recipe, never the person's
  // script or the inserts they put on specific windows.
  {
    const { createJobInputFromDraft, buildCreateJobBody } = await import(
      "../src/app/(dashboard)/video-editor/_v2/create-job-body"
    );
    const script = "ลูกค้าให้ 5 ดาว เพราะเราใส่ใจทุกขั้นตอน";
    const insertSlug = "motion-doodle-hook-character";
    const { pickedMotionInsert } = await import("../src/lib/picked-motion-insert");
    const pick = { template: "doodle.hook-character", captionText: "", index: 2, count: 4 } as const;
    ok(!pickedMotionInsert(pick), "an editor insert never borrows a line for a silent window");
    const typed = { title: "เขียนเอง", subtitle: "" };
    const silent = pickedMotionInsert({ ...pick, typed });
    const revised = pickedMotionInsert({ ...pick, typed, captionText: script });
    ok([silent, revised].every(card => card?.title === typed.title && card.props?.title === typed.title
      && card.catalogSample && card.copySource === "script" && !card.subtitle),
    "a hand-written title and cleared subtitle survive normalization in a picked layout");
    const motionClip = "clip-faceless-doodle-explainer";
    const apply = (slug: string, projectId?: string, targetWindowIndex?: number) =>
      applyStyleCommunityItemToProject({ userId: user.id, now, slug, projectId, targetWindowIndex });
    const draftOf = async (id: string) => JSON.parse(
      (await prisma.editorProject.findUniqueOrThrow({ where: { id } })).draftJson ?? "{}",
    ) as Record<string, unknown>;
    const save = (id: string, draft: Record<string, unknown>) =>
      prisma.editorProject.update({ where: { id }, data: { draftJson: JSON.stringify(draft) } });
    const inputOf = async (id: string) => createJobInputFromDraft(await draftOf(id), {
      projectId: id, idempotencyKey: "switch", hasPersistedVisualPin: true, brandVisualAllowed: true, isAdmin: false,
    });
    for (const from of [insertSlug, motionClip]) {
      for (const [to, source] of [["clip-thai-ghost", "kie-image"], ["clip-shop-review", "stock"]] as const) {
        const { projectId } = await apply(from);
        const draft = await draftOf(projectId);
        // Legacy projects do not have an explicit scope marker.
        if (from === insertSlug && source === "stock") {
          delete (draft.styleCommunityWindowOverrides as Record<string, { scope?: string }>)["0"].scope;
        }
        await save(projectId, { ...draft, script });
        await apply(to, projectId);
        const body = buildCreateJobBody(await inputOf(projectId));
        ok(body.stockSource === source && !body.motionThemeId && !body.styleCommunityWindowOverrides
          && body.script === script, `${from} → ${to} sends ${source} and the original script`);
      }
    }
    const { projectId } = await apply(insertSlug);
    await apply(insertSlug, projectId, 0);
    await apply(insertSlug, projectId, 2);
    await apply(normalSlug, projectId);
    const windows = (await inputOf(projectId)).styleCommunityWindowOverrides;
    ok(windows?.["0"]?.scope === "window" && windows?.["2"]?.scope === "window",
      "explicit first and third windows survive a whole-clip switch");
    await apply(insertSlug, projectId);
    ok(!(await inputOf(projectId)).motionThemeId, "an editor insert never replaces the whole theme");

    const separate = (await apply(insertSlug, undefined, 2)).projectId;
    await save(separate, { ...await draftOf(separate), motionThemeId: "doodle-explainer" });
    await apply(normalSlug, separate);
    const independent = await inputOf(separate);
    ok(independent.motionThemeId === "doodle-explainer" && independent.styleCommunityWindowOverrides?.["2"]?.scope === "window",
      "an explicit window does not own a separately selected theme even when the IDs coincide");

    const manual = (await apply(insertSlug)).projectId;
    const custom = await inputOf(manual);
    const template = custom.styleCommunityWindowOverrides!["0"].motionTemplate;
    template.props = { ...template.props, title: "หัวเรื่องของฉัน" };
    template.title = "หัวเรื่องของฉัน";
    await save(manual, {
      ...await draftOf(manual), motionThemeId: "paper-cutout-doc",
      styleCommunityWindowOverrides: custom.styleCommunityWindowOverrides,
    });
    await apply(normalSlug, manual);
    const kept = await inputOf(manual);
    ok(kept.motionThemeId === "paper-cutout-doc"
      && kept.styleCommunityWindowOverrides?.["0"].motionTemplate.title === "หัวเรื่องของฉัน",
    "a custom theme and authored text on the starter survive");

    const resolveInsert = (target?: number, explicit = false) => resolveMcpStyleForQuote({
      user, effectivePlan: "PRO", input: { script, insertSlug, insertWindowIndex: target, brollSource: "stock" },
      explicitBrollSource: explicit, hasPresenter: false, hasStoryFootage: false, now, toolName: "prepare_video_job",
    });
    const standalone = await resolveInsert();
    ok(!("error" in standalone) && standalone.starterMotionThemeId === "doodle-explainer"
      && standalone.insertWindowOverrides?.["0"].scope === "starter"
      && standalone.warnings.some((warning) => warning.includes("ไม่มีคำพูด")),
    "a standalone insert starts the same theme on MCP and warns about silent windows");
    for (const result of [await resolveInsert(0), await resolveInsert(2), await resolveInsert(undefined, true)]) {
      ok(!("error" in result) && !result.starterMotionThemeId
        && Object.values(result.insertWindowOverrides ?? {})[0]?.scope === "window",
      "an explicit MCP window or footage source only receives one card");
    }
  }

  await prisma.$disconnect();
  if (failures) {
    console.error(`\n${failures} FAILED (${passed} passed)`);
    process.exit(1);
  }
  console.log(`\nAll ${passed} checks passed.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
