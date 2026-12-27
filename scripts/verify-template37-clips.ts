// Offline against the actual public export, never the seed inventory.
// node --conditions=react-server --import tsx scripts/verify-template37-clips.ts /absolute/catalog.jsonl
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PublicStyleCommunityDetail } from "../src/lib/style-community-contract";

assert(process.argv[2], "Pass the archived public catalog.jsonl (no network or seed fallback)");
const records: PublicStyleCommunityDetail[] = readFileSync(process.argv[2], "utf8").trim().split("\n").map((line) => JSON.parse(line));
assert.equal(records.length, 37);
assert.equal(new Set(records.map((item) => item.slug)).size, 37);
const clips = records.filter((item) => item.kind === "clip_style");
assert.equal(clips.length, 24);
const briefs: { slug: string; script: string }[] = process.argv[3]
  ? JSON.parse(readFileSync(process.argv[3], "utf8"))
  : [];
if (process.argv[3]) for (const item of clips) assert(briefs.some((brief) => brief.slug === item.slug), `Missing brief: ${item.slug}`);
const dir = mkdtempSync(join(tmpdir(), "template37-clips-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.BRAND_ASSET_ROOT = join(dir, "brand-assets");
process.env.BRAND_VISUAL_SYSTEM_ENABLED = "1";
process.env.BRAND_VISUAL_ROLLOUT_PERCENT = "100";
process.env.BRAND_VISUAL_ROLLOUT_STARTED_AT = "2026-01-01T00:00:00.000Z";
execFileSync("node_modules/.bin/prisma", ["db", "push", "--skip-generate"], { stdio: "pipe", env: process.env });

let checks = 0;
const failures: string[] = [];
function check(label: string, run: () => void) {
  checks++;
  try { run(); } catch (error) {
    const message = `${label}: ${(error as Error).message}`;
    failures.push(message);
    console.error("FAIL", message);
  }
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const contract = await import("../src/lib/style-community-contract");
  const { applyStyleCommunityItemToProject, ensureFoundingStyleCommunitySeeded, listStyleCommunityCatalog, getStyleCommunityDetail } = await import("../src/lib/style-community.server");
  const { resolveMcpStyleForQuote } = await import("../src/lib/mcp/style-community-job.server");
  const { resolveSmartDefaultV2Sub } = await import("../src/app/(dashboard)/video-editor/_v2/subtitle-style");
  const { buildStyleTopicSwapPrompt } = await import("../src/lib/style-community-script-adapter");
  const now = new Date("2026-12-13T12:00:00.000Z");
  try {
    await ensureFoundingStyleCommunitySeeded(prisma, now);
    // Replace only this temporary database's rows with the real published records.
    for (const item of records) {
      const data = {
        slug: item.slug, kind: item.kind, subKind: item.subKind, status: "published", version: item.version,
        thaiTitle: item.thaiTitle, tagline: item.tagline, accessTier: item.accessTier,
        resourceBadge: item.resourceBadge, hasExternalProviderCost: item.hasExternalProviderCost,
        presentationMode: item.presentationMode, techniquesJson: JSON.stringify(item.techniques),
        contentCategoriesJson: JSON.stringify(item.contentCategories), fitTagsJson: JSON.stringify(item.fitTags),
        recipeJson: JSON.stringify(item.recipe), anatomyJson: JSON.stringify(item.anatomy),
        starterScriptBlueprintJson: JSON.stringify(item.starterScriptBlueprint),
        constituentSlugsJson: JSON.stringify(item.constituentSlugs),
        previewVideoUrl: item.previewVideoUrl, previewPosterUrl: item.previewPosterUrl, featured: item.featured,
      };
      await prisma.styleCommunityItem.upsert({ where: { slug: item.slug }, create: data, update: data });
    }
    const user = await prisma.user.create({ data: {
      id: "template37-pro", email: "template37@example.com", name: "Offline test", plan: "PRO", role: "USER",
      stripeSubscriptionId: "sub_template37", subStatus: "active", planExpiresAt: new Date("2027-06-01"),
      ttsProvider: "gemini", geminiVoiceName: "Aoede",
    } });
    await prisma.payment.create({ data: {
      userId: user.id, stripeSessionId: "cs_template37", amount: 59000, plan: "PRO", periodDays: 30,
      status: "PAID", paidAt: new Date("2026-12-01"),
    } });
    const catalog = await listStyleCommunityCatalog({ userId: user.id, kind: "clip_style", now });
    const sourceTerms: Record<string, string[]> = {
      "clip-walking-neighborhood-tour": ["เตรียม", "ย่านเดียวกัน"],
      "clip-heritage-streetfood-story": ["เตรียม", "เมนูเดียวกัน"],
      "clip-technician-3-tips-authority": ["เตรียม", "อุปกรณ์"],
      "clip-pixza-bio-shop-promo": ["เตรียม", "หน้าจอ", "มาสคอต"],
      "clip-creator-cutaway-painpoint": ["คลิปพูด", "ร้าน"],
      "clip-podcast-dual-cutaway": ["คลิปสนทนา", "คำพูด"],
      "clip-split-screen-news-take": ["คลิปพูด", "หน้าจอ"],
    };
    const conditionalScript = "ถ้าใช้งานเกิน 3 ชั่วโมง ค่าใช้จ่ายอาจเพิ่ม 15%\nไม่ได้ลดเหลือ 50 บาท และยังไม่ยืนยันผลใน 6 เดือน\nตรวจข้อมูลก่อนตัดสินใจ";
    for (const item of clips) {
      const beforeFailures = failures.length;
      const script = [briefs.find((brief) => brief.slug === item.slug)?.script, conditionalScript].filter(Boolean).join("\n");
      const preserved = {
        script, layerVisibility: { avatar: false, subtitles: false }, musicTrack: "my-own-track.mp3", musicTrackKind: "user",
        clipUrl: "/offline/presenter.mp4", avatarId: "creator-avatar", avatarMode: "bookend-both",
        styleCommunityWindowOverrides: { "2": { source: "uploaded", videoUrl: "/offline/chosen.mp4" } },
      };
      const recipe = contract.clipStyleRecipeSchema.parse(item.recipe);
      const raw = (await prisma.styleCommunityItem.findUniqueOrThrow({ where: { slug: item.slug } }));
      const detail = (await getStyleCommunityDetail({ slug: item.slug, userId: user.id, now })).item;
      assert(detail, item.slug);
      if (item.slug === "clip-walking-neighborhood-tour" && item.version === "v1.0.0") {
        const original = structuredClone(recipe);
        recipe.subtitle = { ...recipe.subtitle, preset: "box-white", textColor: "#111827", accentColor: "#075985", shadow: false };
        check("tour capsule is a fresh published-v1 default only", () => {
          assert.equal(recipe.subtitle.fontFamily, "Kanit");
          assert.deepEqual(detail.recipe, recipe);
          assert.deepEqual(contract.toPublicStyleCommunityDetail({ ...raw, version: "v2.0.0" })!.recipe, original);
          assert.deepEqual(contract.toPublicStyleCommunityDetail({ ...raw, status: "draft" })!.recipe, original);
          const custom = { ...original, subtitle: { ...original.subtitle, accentColor: "#BB4400" } };
          assert.deepEqual(contract.toPublicStyleCommunityDetail({ ...raw, recipeJson: JSON.stringify(custom) })!.recipe, custom);
        });
      }
      check(`${item.slug} editorial guidance`, () => {
        assert(detail.starterScriptBlueprint!.cueNotes.length > item.starterScriptBlueprint!.cueNotes.length);
        contract.starterScriptBlueprintSchema.parse(detail.starterScriptBlueprint);
        assert.equal(detail.starterScriptBlueprint!.sampleScript, item.starterScriptBlueprint!.sampleScript);
        assert.deepEqual(detail.anatomy, item.anatomy);
        const summary = catalog.items.find((entry) => entry.slug === item.slug)!;
        for (const term of sourceTerms[item.slug] ?? []) {
          assert(summary.tagline.includes(term), `card missing ${term}`);
          assert(detail.tagline.includes(term), `detail missing ${term}`);
        }
        assert.equal(detail.accessTier, item.accessTier);
        assert.equal(detail.hasExternalProviderCost, item.hasExternalProviderCost);
        assert.equal(detail.resourceBadge, item.resourceBadge);
        assert.equal(detail.version, item.version);
      });
      const web = await applyStyleCommunityItemToProject({ userId: user.id, slug: item.slug, now });
      const project = await prisma.editorProject.findUniqueOrThrow({ where: { id: web.projectId } });
      const draft = JSON.parse(project.draftJson!);
      const mcpInput = { script, styleSlug: item.slug };
      const mcp = await resolveMcpStyleForQuote({
        user, effectivePlan: "PRO", input: mcpInput, explicitBrollSource: false,
        hasPresenter: recipe.presentationMode === "avatar", hasStoryFootage: recipe.presentationMode === "real_person",
        now, toolName: "prepare_video_job",
      });
      assert("clipStyleDefaults" in mcp && mcp.clipStyleDefaults, `${item.slug}: MCP did not resolve`);
      const defaults = mcp.clipStyleDefaults;
      check(`${item.slug} application/default parity`, () => {
        assert.deepEqual(web.snapshot.recipe, recipe);
        assert.deepEqual(mcp.appliedStyle!.snapshot.recipe, recipe);
        assert.deepEqual(draft.brandSubtitleDefault, defaults.subtitle);
        const renderedDefaults = resolveSmartDefaultV2Sub({ brandSubtitleConfig: draft.brandSubtitleDefault, enabledByEnv: true });
        assert.equal(renderedDefaults.statCards, recipe.statCards, "editor silently changes stat-card intent");
        assert.equal(renderedDefaults.highlightKeywords, recipe.highlightKeywords);
        assert.equal(renderedDefaults.sfxMode, recipe.sfxMode);
        assert.equal(draft.mode, recipe.presentationMode === "real_person" ? "upload" : "script");
        assert.equal(draft.useAvatar, recipe.presentationMode === "avatar");
        assert.equal(draft.musicMoodDefault, recipe.musicMood);
        assert.equal(draft.brollTransition, recipe.brollTransition);
        assert.equal(draft.brollSource, defaults.brollSource);
        assert.equal(draft.mixPreset, defaults.mixPreset);
        assert.deepEqual(JSON.parse(project.projectLookJson!), mcp.appliedStyle!.projectLookSnapshot);
        assert.equal(draft.script, item.starterScriptBlueprint!.sampleScript);
        assert.deepEqual(mcpInput, { script, styleSlug: item.slug });
      });
      await prisma.editorProject.update({ where: { id: project.id }, data: { draftJson: JSON.stringify({ ...draft, ...preserved }) } });
      await applyStyleCommunityItemToProject({ userId: user.id, projectId: project.id, slug: item.slug, now });
      const reapplied = JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id: project.id } })).draftJson!);
      check(`${item.slug} preservation`, () => {
        for (const [key, value] of Object.entries(preserved)) assert.deepEqual(reapplied[key], value, key);
        const snapshot = contract.parseAppliedStyleSnapshot(project.appliedStyleSnapshotJson)!;
        assert.deepEqual(snapshot.recipe, recipe);
        const copy = JSON.stringify(snapshot);
        const brand = { brandPalette: ["#112233", "#445566", "#778899"] as [string, string, string], voiceProvider: "gemini", voiceId: "Kore" };
        const beforeBrand = JSON.stringify(brand);
        const override = contract.resolveAppliedClipStyleProjectDefaults({ snapshot: { ...snapshot, useBrandColorsOverride: true }, brandChannelDefaults: brand });
        assert.deepEqual(override.palette, brand.brandPalette);
        assert.equal(JSON.stringify(brand), beforeBrand);
        assert.equal(JSON.stringify(snapshot), copy);
        assert.deepEqual(contract.toPublicStyleCommunityDetail({ ...raw, version: "v9.0.0" })!.starterScriptBlueprint, item.starterScriptBlueprint);
        assert.equal(contract.toPublicStyleCommunitySummary({ ...raw, version: "v9.0.0" }).tagline, item.tagline);
        assert.equal(contract.toPublicStyleCommunitySummary({ ...raw, status: "draft" }).tagline, item.tagline);
        assert.equal(contract.toPublicStyleCommunitySummary({ ...raw, slug: "creator-authored-style" }).tagline, item.tagline);
        assert.equal(contract.toPublicStyleCommunitySummary({ ...raw, slug: "constructor" }).tagline, item.tagline);
      });
      const rowAfter = await prisma.styleCommunityItem.findUniqueOrThrow({ where: { slug: item.slug } });
      check(`${item.slug} read-only overlay`, () => assert.deepEqual(rowAfter, raw));
      console.log(`${failures.length === beforeFailures ? "PASS" : "FAIL"} ${item.slug} | read, web apply, MCP defaults, reapply, preservation`);
    }
    check("explicit nested polish choices remain authoritative", () => {
      const recipe = contract.clipStyleRecipeSchema.parse(clips[0].recipe);
      recipe.subtitle = { ...recipe.subtitle, highlightKeywords: false, statCards: false, sfxMode: "none" };
      const snapshot = {
        schemaVersion: 1 as const, itemSlug: clips[0].slug, itemKind: "clip_style" as const,
        version: clips[0].version, accessTier: clips[0].accessTier, useBrandColorsOverride: false,
        recipe, appliedAt: now.toISOString(),
      };
      const defaults = contract.resolveAppliedClipStyleProjectDefaults({ snapshot });
      assert.equal(defaults.subtitle.highlightKeywords, false);
      assert.equal(defaults.subtitle.statCards, false);
      assert.equal(defaults.subtitle.sfxMode, "none");
      const saved = resolveSmartDefaultV2Sub({ brandSubtitleConfig: defaults.subtitle, enabledByEnv: true });
      assert.equal(saved.statCards, false);
      assert.equal(saved.sfxMode, "none");
    });
    check("topic swap never demands invented numbers", () => {
      const prompt = buildStyleTopicSwapPrompt({ topic: "ถ้ายังไม่มีข้อมูล ไม่ควรสรุปผล", style: clips[0] });
      assert(!prompt.includes("อย่างน้อย 1-2 บรรทัด"));
      assert(prompt.includes("ตัวอย่าง") && prompt.includes("ห้ามนำ") && prompt.includes("เงื่อนไข"));
    });
    console.log(`${checks} checks; ${failures.length} failures; 24/24 actual published clips exercised`);
    process.exitCode = failures.length ? 1 : 0;
  } finally { await prisma.$disconnect(); }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
