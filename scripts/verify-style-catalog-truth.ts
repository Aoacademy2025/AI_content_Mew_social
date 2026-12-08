// Run with: node --conditions=react-server --import tsx scripts/verify-style-catalog-truth.ts
//
// HERO-167 — what the Style Community tells a customer has to stay true:
//   1. a style whose footage plan can spend AI-image credits never wears "ไม่เสียเครดิตเพิ่ม";
//   2. a project stops saying it uses a style once the customer picks another template.
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "stylecatalogtruth-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

let passed = 0;
let failures = 0;
function ok(cond: boolean, msg: string) {
  if (!cond) { failures++; console.error("FAIL:", msg); }
  else { passed++; console.log("ok:", msg); }
}

async function main() {
  const contract = await import("../src/lib/style-community-contract");
  const { ALL_SEEDED_STYLE_ITEMS } = await import("../src/lib/style-community-batch1-data");
  const { ACTIVE_STYLE_PACK_IDS } = await import("../src/lib/style-pack-catalog");
  const { prisma } = await import("../src/lib/prisma");
  const { updateEditorProject } = await import("../src/lib/editor-projects");
  const { patchEditorProjectForUser } = await import("../src/lib/editor-project-patch");
  type SeedItem = (typeof ALL_SEEDED_STYLE_ITEMS)[number];
  type RawRow = Parameters<typeof contract.toPublicStyleCommunitySummary>[0];

  // ── 1. The credit badge ────────────────────────────────────────────────────────────────
  const rowFor = (item: SeedItem, over: { resourceBadge: string; recipe?: unknown }): RawRow => ({
    id: `row-${item.slug}`,
    slug: item.slug,
    kind: item.kind,
    subKind: item.subKind,
    status: "published",
    version: item.version,
    thaiTitle: item.thaiTitle,
    tagline: item.tagline,
    accessTier: item.accessTier,
    resourceBadge: over.resourceBadge,
    hasExternalProviderCost: item.hasExternalProviderCost,
    presentationMode: item.presentationMode,
    techniquesJson: JSON.stringify(item.techniques),
    contentCategoriesJson: JSON.stringify(item.contentCategories),
    fitTagsJson: JSON.stringify(item.fitTags),
    recipeJson: typeof over.recipe === "string" ? over.recipe : JSON.stringify(over.recipe ?? item.recipe),
    anatomyJson: JSON.stringify(item.anatomy),
    starterScriptBlueprintJson: null,
    constituentSlugsJson: "[]",
    previewVideoUrl: null,
    previewPosterUrl: null,
    internalRefUrl: null,
    internalRefNotes: null,
    featured: false,
    sortOrder: 0,
    usageCount: 0,
    authorUserId: null,
    publishedByUserId: null,
    publishedAt: null,
  });
  const clipStyles = ALL_SEEDED_STYLE_ITEMS.filter((item) => item.recipe.kind === "clip_style");
  const strategyOf = (item: SeedItem) =>
    item.recipe.kind === "clip_style" ? item.recipe.brollStrategy : null;
  const withStrategy = (strategy: string) => {
    const base = clipStyles[0];
    return rowFor(base, {
      resourceBadge: "zero_extra_credit",
      recipe: { ...base.recipe, brollStrategy: strategy },
    });
  };

  for (const strategy of ["auto_mix", "ai_image"]) {
    const summary = contract.toPublicStyleCommunitySummary(withStrategy(strategy));
    ok(
      summary.resourceBadge === "uses_ai_image_credits" && summary.resourceBadgeLabel === "ใช้เครดิตภาพ AI",
      `a ${strategy} style stored as "ไม่เสียเครดิตเพิ่ม" is shown as "ใช้เครดิตภาพ AI" (got ${summary.resourceBadgeLabel})`,
    );
  }
  for (const strategy of ["stock", "motion_heavy", "cutaway"]) {
    const summary = contract.toPublicStyleCommunitySummary(withStrategy(strategy));
    ok(
      summary.resourceBadge === "zero_extra_credit",
      `a ${strategy} style keeps "ไม่เสียเครดิตเพิ่ม" (got ${summary.resourceBadgeLabel})`,
    );
  }
  {
    const base = clipStyles[0];
    const kept = (["uses_uploaded_talking_clip", "uses_heygen_avatar", "uses_ai_image_credits"] as const).every(
      (badge) =>
        contract.toPublicStyleCommunitySummary(
          rowFor(base, { resourceBadge: badge, recipe: { ...base.recipe, brollStrategy: "auto_mix" } }),
        ).resourceBadge === badge,
    );
    ok(kept, "a badge that already names a cost is never rewritten");
    const unreadable = contract.toPublicStyleCommunitySummary(
      rowFor(base, { resourceBadge: "zero_extra_credit", recipe: "{not json" }),
    );
    ok(unreadable.resourceBadge === "zero_extra_credit", "an unreadable recipe leaves the stored badge alone");
    const insert = ALL_SEEDED_STYLE_ITEMS.find((item) => item.recipe.kind !== "clip_style");
    ok(
      Boolean(insert)
        && contract.toPublicStyleCommunitySummary(rowFor(insert!, { resourceBadge: "zero_extra_credit" }))
          .resourceBadge === "zero_extra_credit",
      "a motion insert (no footage plan of its own) keeps its stored badge",
    );
  }
  {
    const wrong = clipStyles.filter(
      (item) =>
        item.resourceBadge === "zero_extra_credit"
        && (strategyOf(item) === "auto_mix" || strategyOf(item) === "ai_image"),
    );
    ok(
      wrong.length === 0,
      `no seeded style promises "ไม่เสียเครดิตเพิ่ม" while planning AI images (${wrong.map((item) => item.slug).join(", ") || "none"})`,
    );
  }

  // ── 2. Which template switch ends an applied style ──────────────────────────────────────
  const snapshotOf = (item: SeedItem) =>
    contract.parseAppliedStyleSnapshot(
      JSON.stringify({
        schemaVersion: 1,
        itemSlug: item.slug,
        itemKind: item.kind,
        version: item.version,
        accessTier: item.accessTier,
        useBrandColorsOverride: false,
        recipe: item.recipe,
        appliedAt: new Date().toISOString(),
      }),
    );
  const packed = clipStyles.find((item) => item.recipe.kind === "clip_style" && item.recipe.stylePackId);
  const packless = clipStyles.find((item) => item.recipe.kind === "clip_style" && !item.recipe.stylePackId);
  const insertItem = ALL_SEEDED_STYLE_ITEMS.find((item) => item.recipe.kind !== "clip_style");
  ok(Boolean(packed && packless && insertItem), "fixtures: a style with a pack, one without, and a motion insert");
  const packedSnapshot = snapshotOf(packed!);
  const packlessSnapshot = snapshotOf(packless!);
  const insertSnapshot = snapshotOf(insertItem!);
  ok(Boolean(packedSnapshot && packlessSnapshot && insertSnapshot), "fixtures parse as applied-style snapshots");
  const ownPack = packed!.recipe.kind === "clip_style" ? packed!.recipe.stylePackId! : null;
  const otherPack = ACTIVE_STYLE_PACK_IDS.find((id) => id !== ownPack)!;
  const leaves = contract.templateSwitchLeavesAppliedStyle;
  ok(leaves(packedSnapshot, otherPack) === true, "picking a different template ends the applied style");
  ok(leaves(packedSnapshot, ownPack) === false, "re-picking the style's own template keeps it");
  ok(leaves(packlessSnapshot, otherPack) === true, "a style with no pack ends when the customer pins any template");
  ok(
    leaves(packedSnapshot, null) === false && leaves(packlessSnapshot, null) === false,
    "turning the template off does not end the style",
  );
  ok(leaves(insertSnapshot, otherPack) === false, "a motion insert is not a template, so a template switch leaves it");
  ok(leaves(null, otherPack) === false, "no applied style, nothing to end");

  // ── 3. The server drops the reference, and only the reference ───────────────────────────
  const now = new Date();
  for (const id of ["alice", "bob"]) {
    await prisma.user.create({
      data: { id, name: id, email: `${id}@example.com`, plan: "PRO", usageCount: 0, usageLimit: 100 },
    });
  }
  const draft = { script: "สวัสดี", templateId: otherPack };
  const makeProject = (userId: string) =>
    prisma.editorProject.create({
      data: {
        userId,
        title: "t",
        status: "draft",
        draftJson: JSON.stringify(draft),
        appliedStyleSlug: packed!.slug,
        appliedStyleVersion: packed!.version,
        appliedStyleSnapshotJson: JSON.stringify(packedSnapshot),
        appliedStyleAt: now,
      },
    });
  const project = await makeProject("alice");
  const detached = await updateEditorProject("alice", project.id, { detachAppliedStyle: true });
  const row = await prisma.editorProject.findUnique({ where: { id: project.id } });
  ok(
    row?.appliedStyleSlug === null
      && row.appliedStyleVersion === null
      && row.appliedStyleSnapshotJson === null
      && row.appliedStyleAt === null,
    "detaching clears the style slug, version, snapshot and applied-at",
  );
  ok(
    detached?.appliedStyleSlug === null && detached.appliedStyleSnapshot === null,
    "the response the editor reads back carries no applied style",
  );
  ok(
    row?.draftJson === project.draftJson && row?.draftRevision === project.draftRevision && row?.title === project.title,
    "the draft, its revision and the title are untouched",
  );

  const viaRoute = await makeProject("alice");
  const res = await patchEditorProjectForUser("alice", viaRoute.id, { detachAppliedStyle: true });
  const body = (await res.json()) as { project?: { appliedStyleSlug?: unknown } };
  ok(res.status === 200 && body.project?.appliedStyleSlug === null, "PATCH { detachAppliedStyle: true } detaches");

  const loose = await makeProject("alice");
  const looseRes = await patchEditorProjectForUser("alice", loose.id, { detachAppliedStyle: "true" });
  const looseRow = await prisma.editorProject.findUnique({ where: { id: loose.id } });
  ok(
    looseRes.status === 400 && looseRow?.appliedStyleSlug === packed!.slug,
    "anything but the literal true is not a detach",
  );

  const bobs = await makeProject("bob");
  const foreign = await patchEditorProjectForUser("alice", bobs.id, { detachAppliedStyle: true });
  const bobsRow = await prisma.editorProject.findUnique({ where: { id: bobs.id } });
  ok(
    foreign.status === 404 && bobsRow?.appliedStyleSlug === packed!.slug,
    "one customer cannot detach another customer's style",
  );

  const withDraft = await makeProject("alice");
  await updateEditorProject("alice", withDraft.id, { draft: { ...draft, script: "ใหม่" } });
  const savedRow = await prisma.editorProject.findUnique({ where: { id: withDraft.id } });
  ok(savedRow?.appliedStyleSlug === packed!.slug, "an ordinary draft save never drops the applied style");

  // ── 4. The editor calls it when the customer switches ───────────────────────────────────
  const hook = readFileSync("src/app/(dashboard)/video-editor/_v2/useV2Project.ts", "utf8");
  const start = hook.indexOf("const selectVideoTemplate = useCallback(");
  const end = hook.indexOf("setTemplateIdFromUser(nextId);", start);
  const body2 = start >= 0 && end > start ? hook.slice(start, end + 400) : "";
  ok(
    /templateSwitchLeavesAppliedStyle\(/.test(body2) && /detachAppliedStyle\(\)/.test(body2),
    "selectVideoTemplate ends the applied style when the picked template is not the style's own",
  );
  ok(
    /detachAppliedStyle: true/.test(hook) && /setAppliedStyleSlug\(null\)/.test(hook) && /setAppliedStyleSnapshot\(null\)/.test(hook),
    "the editor clears its own state and tells the server",
  );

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
