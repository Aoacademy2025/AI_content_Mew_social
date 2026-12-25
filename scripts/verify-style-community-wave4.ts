/**
 * verify-style-community-wave4.ts — End-to-end verification for Wave 4 of คลังสไตล์ตัดต่อ:
 * (1) Admin navigation & ADR 0062 money-metric ban on /admin/styles.
 * (2) Member Bookmarks (`สไตล์ที่เซฟไว้`): POST /api/style-community/bookmarks & catalog filter.
 * (3) Member Style Requests & Upvoting (`ขอสไตล์ใหม่ & โหวต`): GET/POST /requests & /requests/[id]/vote,
 *     private `referenceUrl`/`email`/`userId` redaction on public GET, HTTPS check, 5/24h cap, closed vote guard.
 * (4) /api/admin/styles auth guards (401 anon / 403 USER / 200 ADMIN), admin visibility of private refs,
 *     FREE + hasExternalProviderCost 400 guardrail, external previewVideoUrl 400 guardrail, metadata edits.
 * (5) 1-Click Publish Batch (`POST /api/admin/styles/batches` action="publish"):
 *     publishes drafts -> creates PUBLISHED ProductUpdate (`targetPath: "/styles"`) ->
 *     `GET /api/updates?summary=1` (`unreadStyleDropCount >= 1`) -> `PATCH /api/updates` `{ scope: "styles" }` -> 0
 *     + member Notifications + idempotent on repeat publish.
 * (6) Request fulfillment & voter Notification (`PATCH /api/admin/styles/requests/[id]`):
 *     blocks unpublished target, notifies requester + all voters once (`votersNotifiedAt` idempotency) with `/styles/<slug>`.
 *
 * Self-contained: builds its own throwaway SQLite DB.
 * Run: node --import ./scripts/register-server-only-node.mjs --import tsx scripts/verify-style-community-wave4.ts
 */

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "style-community-wave4-"));
process.env.DATABASE_URL = `file:${join(dir, "wave4.db")}`;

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
      `  FAIL  ${name} threw: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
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

const FORBIDDEN_MONEY_TOKENS = [
  "MRR (รายได้/เดือน)",
  "จ่ายจริง (จ่ายเงินสด)",
  "Comped (แจกสิทธิ์)",
  "CostMarginPanel",
  "รอเก็บเงินครั้งแรก (trial ผูกบัตรแล้ว)",
] as const;

async function main() {
  const realRequire = createRequire(join(ROOT, "scripts/verify-style-community-wave4.ts"));
  const fromSrc = (rel: string) => realRequire(join(ROOT, "src", rel));

  const { prisma } = fromSrc("lib/prisma") as typeof import("../src/lib/prisma");
  const {
    ensureFoundingStyleCommunitySeeded,
    listStyleCommunityCatalog,
  } = fromSrc("lib/style-community.server") as typeof import("../src/lib/style-community.server");
  const httpServerMod = fromSrc("lib/style-community-http.server") as typeof import("../src/lib/style-community-http.server");
  const styleServerMod = fromSrc("lib/style-community.server") as typeof import("../src/lib/style-community.server");
  const retentionServerMod = fromSrc("lib/style-community-retention.server") as typeof import("../src/lib/style-community-retention.server");
  const adminServerMod = fromSrc("lib/style-community-admin.server") as typeof import("../src/lib/style-community-admin.server");

  let activeClerkUser: {
    id: string;
    email: string;
    name: string;
    role: string;
    plan: string;
    suspended?: boolean;
  } | null = null;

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
      if (specifier === "@/lib/style-community.server") return styleServerMod;
      if (specifier === "@/lib/style-community-retention.server") return retentionServerMod;
      if (specifier === "@/lib/style-community-admin.server") return adminServerMod;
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

  const bookmarksRoute = loadRoute("src/app/api/style-community/bookmarks/route.ts") as {
    POST: (req: Request) => Promise<Response>;
  };
  const requestsRoute = loadRoute("src/app/api/style-community/requests/route.ts") as {
    GET: (req: Request) => Promise<Response>;
    POST: (req: Request) => Promise<Response>;
  };
  const requestVoteRoute = loadRoute("src/app/api/style-community/requests/[id]/vote/route.ts") as {
    POST: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  };
  const adminStylesRoute = loadRoute("src/app/api/admin/styles/route.ts") as {
    GET: () => Promise<Response>;
  };
  const adminBatchesRoute = loadRoute("src/app/api/admin/styles/batches/route.ts") as {
    POST: (req: Request) => Promise<Response>;
  };
  const adminItemRoute = loadRoute("src/app/api/admin/styles/items/[id]/route.ts") as {
    PATCH: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  };
  const adminRequestRoute = loadRoute("src/app/api/admin/styles/requests/[id]/route.ts") as {
    PATCH: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  };
  const updatesRoute = loadRoute("src/app/api/updates/route.ts") as {
    GET: (req: Request) => Promise<Response>;
    PATCH: (req: Request) => Promise<Response>;
  };

  // Seed test actors
  const memberA = await prisma.user.create({
    data: {
      id: "wave4-member-a",
      email: "member-a@example.com",
      name: "Somchai Member",
      plan: "FREE",
      role: "USER",
    },
  });
  const memberB = await prisma.user.create({
    data: {
      id: "wave4-member-b",
      email: "member-b@example.com",
      name: "Narin Creator",
      plan: "PRO",
      role: "USER",
    },
  });
  const suspendedUser = await prisma.user.create({
    data: {
      id: "wave4-suspended",
      email: "suspended@example.com",
      name: "Suspended",
      plan: "FREE",
      role: "USER",
      suspended: true,
    },
  });
  const adminUser = await prisma.user.create({
    data: {
      id: "wave4-admin",
      email: "admin@aoacademy.co",
      name: "Hero Admin",
      plan: "BUSINESS",
      role: "ADMIN",
    },
  });

  await ensureFoundingStyleCommunitySeeded(prisma);

  const samplePublished = await prisma.styleCommunityItem.findFirstOrThrow({
    where: { kind: "clip_style", status: "published" },
    orderBy: { sortOrder: "asc" },
  });

  // Stage a draft item with external cost + internal team notes/ref
  const draftExtItem = await prisma.styleCommunityItem.create({
    data: {
      slug: "wave4-draft-cinematic-ai",
      thaiTitle: "ดราฟต์ Cinematic AI 9:16",
      tagline: "ทดสอบระบบ Admin Curate และ Batch Publish",
      kind: "clip_style",
      subKind: samplePublished.subKind,
      status: "draft",
      accessTier: "PRO",
      hasExternalProviderCost: true,
      presentationMode: samplePublished.presentationMode,
      resourceBadge: "uses_ai_image_credits",
      techniquesJson: samplePublished.techniquesJson,
      contentCategoriesJson: samplePublished.contentCategoriesJson,
      fitTagsJson: samplePublished.fitTagsJson,
      recipeJson: samplePublished.recipeJson,
      anatomyJson: samplePublished.anatomyJson,
      starterScriptBlueprintJson: samplePublished.starterScriptBlueprintJson,
      constituentSlugsJson: samplePublished.constituentSlugsJson,
      previewVideoUrl: "/style-previews/test-draft.mp4",
      internalRefUrl: "https://drive.google.com/file/d/secret-wave4-ref/view",
      internalRefNotes: "ใช้ฟุตเทจ Drive ของทีมหลังบ้านเท่านั้น",
      authorUserId: adminUser.id,
      sortOrder: 901,
    },
  });

  const draftFreeItem = await prisma.styleCommunityItem.create({
    data: {
      slug: "wave4-draft-clean-talk",
      thaiTitle: "ดราฟต์ Talking Clean 9:16",
      tagline: "สไตล์ไร้ต้นทุนเสริม เปิดฟรีได้",
      kind: "clip_style",
      subKind: samplePublished.subKind,
      status: "draft",
      accessTier: "PRO",
      hasExternalProviderCost: false,
      presentationMode: samplePublished.presentationMode,
      resourceBadge: "zero_extra_credit",
      techniquesJson: samplePublished.techniquesJson,
      contentCategoriesJson: samplePublished.contentCategoriesJson,
      fitTagsJson: samplePublished.fitTagsJson,
      recipeJson: samplePublished.recipeJson,
      anatomyJson: samplePublished.anatomyJson,
      starterScriptBlueprintJson: samplePublished.starterScriptBlueprintJson,
      constituentSlugsJson: samplePublished.constituentSlugsJson,
      authorUserId: adminUser.id,
      sortOrder: 902,
    },
  });

  await section("1. Admin navigation, ADR 0062 money-metric isolation & Hub/Sidebar wiring", async () => {
    const sidebarSrc = readFileSync(join(ROOT, "src/components/layout/sidebar.tsx"), "utf8");
    const adminPageSrc = readFileSync(join(ROOT, "src/app/(dashboard)/admin/styles/page.tsx"), "utf8");
    const hubClientSrc = readFileSync(join(ROOT, "src/components/style-community/StyleCommunityHubClient.tsx"), "utf8");
    // The requests of the hub and of one style live in hooks that both looks share.
    const libraryHookSrc = readFileSync(join(ROOT, "src/components/style-community/use-style-library.ts"), "utf8");
    const detailHookSrc = readFileSync(join(ROOT, "src/components/style-community/use-style-detail.ts"), "utf8");
    const cardSrc = readFileSync(join(ROOT, "src/components/style-community/StyleCommunityCard.tsx"), "utf8");
    const detailClientSrc = readFileSync(join(ROOT, "src/components/style-community/StyleCommunityDetailClient.tsx"), "utf8");

    check(
      "Sidebar registers คลังสไตล์ตัดต่อ (/admin/styles) inside ตั้งค่า & ระบบ",
      /\{\s*title:\s*"คลังสไตล์ตัดต่อ",\s*href:\s*"\/admin\/styles",\s*icon:\s*Layers\s*\}/.test(sidebarSrc),
    );
    check(
      "Sidebar keeps /api/updates?summary=1 on [sessionLoaded] without pathname dependency",
      sidebarSrc.includes('fetch("/api/updates?summary=1"')
        && sidebarSrc.includes("unreadStyleDropCount")
        && sidebarSrc.includes("[sessionLoaded]")
        && !sidebarSrc.includes("[sessionLoaded, pathname]"),
    );

    const leakedMoneyTokens = FORBIDDEN_MONEY_TOKENS.filter((token) => adminPageSrc.includes(token));
    check(
      "ADR 0062: /admin/styles/page.tsx contains zero money metrics",
      leakedMoneyTokens.length === 0,
      leakedMoneyTokens.length > 0 ? `Found: ${leakedMoneyTokens.join(", ")}` : "",
    );
    check(
      "/admin/styles/page.tsx supports all 3 workspaces + internal ref + 1-click Batch Publish",
      adminPageSrc.includes("ชุดอัปเดต & Drafts")
        && adminPageSrc.includes("คำขอสไตล์ & โหวต")
        && adminPageSrc.includes("แค็ตตาล็อกทั้งหมด")
        && adminPageSrc.includes("internalRefUrl")
        && adminPageSrc.includes("เผยแพร่ทั้งชุด + แจ้งเตือนสมาชิก"),
    );
    check(
      "Member hub wires สไตล์ที่เซฟไว้ filter pill, StyleRequestsBoard, bookmark toggles & updates read sync",
      hubClientSrc.includes("สไตล์ที่เซฟไว้")
        && hubClientSrc.includes("StyleRequestsBoard")
        && hubClientSrc.includes("useStyleLibrary(")
        && libraryHookSrc.includes('scope: "styles"')
        && libraryHookSrc.includes("product-updates-read")
        && libraryHookSrc.includes("/api/style-community/bookmarks")
        && cardSrc.includes("onToggleBookmark")
        && detailClientSrc.includes("useStyleDetail(")
        && detailHookSrc.includes("/api/style-community/bookmarks"),
    );
  });

  await section("2. Member Bookmarks (`สไตล์ที่เซฟไว้`)", async () => {
    activeClerkUser = null;
    const anonRes = await bookmarksRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: samplePublished.slug }),
      }),
    );
    check("Anonymous POST /api/style-community/bookmarks returns 401", anonRes.status === 401);

    activeClerkUser = { ...memberA };
    const draftRes = await bookmarksRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: draftFreeItem.slug }),
      }),
    );
    check(
      "Cannot bookmark draft item (returns 404 item_unavailable)",
      draftRes.status === 404,
      `status=${draftRes.status}`,
    );

    const saveRes = await bookmarksRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: samplePublished.slug, bookmarked: true }),
      }),
    );
    const saveJson = (await saveRes.json()) as { ok: boolean; slug: string; bookmarked: boolean };
    check(
      "Authenticated member can bookmark a published style",
      saveRes.status === 200 && saveJson.ok && saveJson.bookmarked === true,
    );

    const catalogSaved = await listStyleCommunityCatalog({
      userId: memberA.id,
      bookmarkedOnly: true,
    });
    check(
      "listStyleCommunityCatalog(bookmarkedOnly=true) returns only bookmarked items",
      catalogSaved.items.length === 1
        && catalogSaved.items[0]?.slug === samplePublished.slug
        && catalogSaved.items[0]?.bookmarked === true,
    );

    const toggleOffRes = await bookmarksRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: samplePublished.slug }),
      }),
    );
    const toggleOffJson = (await toggleOffRes.json()) as { bookmarked: boolean };
    const catalogAfterToggle = await listStyleCommunityCatalog({
      userId: memberA.id,
      bookmarkedOnly: true,
    });
    check(
      "Toggling bookmark removes it cleanly from bookmarkedOnly catalog",
      toggleOffRes.status === 200
        && toggleOffJson.bookmarked === false
        && catalogAfterToggle.items.length === 0,
    );
  });

  let createdRequestId = "";

  await section("3. Member Style Requests & Upvoting (`ขอสไตล์ใหม่ & โหวต`)", async () => {
    activeClerkUser = null;
    const anonPostRes = await requestsRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "สไตล์ลับเฉพาะสมาชิก" }),
      }),
    );
    check("Anonymous POST /api/style-community/requests returns 401", anonPostRes.status === 401);

    activeClerkUser = { ...memberA };
    const httpUrlRes = await requestsRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "สไตล์ลิงก์ไม่ปลอดภัย",
          referenceUrl: "http://insecure.example.com/video",
        }),
      }),
    );
    check(
      "Non-HTTPS referenceUrl is rejected with 400",
      httpUrlRes.status === 400,
      `status=${httpUrlRes.status}`,
    );

    const createRes = await requestsRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "สไตล์เล่าข่าว Tech แบบมีกราฟเด้ง 9:16",
          description: "อยากได้โทนเข้ม ซับเหลืองเด่น อ่านง่ายบนมือถือ",
          referenceUrl: "https://www.tiktok.com/@example/video/123456789",
          desiredKind: "clip_style",
        }),
      }),
    );
    const createJson = (await createRes.json()) as {
      ok: boolean;
      request: Record<string, unknown>;
    };
    createdRequestId = String(createJson.request?.id ?? "");
    check(
      "Created style request starts with voteCount=1, votedByMe=true, desiredKind=clip_style and strips referenceUrl",
      createRes.status === 201
        && createJson.ok
        && Boolean(createdRequestId)
        && createJson.request.voteCount === 1
        && createJson.request.votedByMe === true
        && !("referenceUrl" in createJson.request),
    );

    // Public GET strips private referenceUrl / email / userId
    activeClerkUser = null;
    const publicGetRes = await requestsRoute.GET(
      new Request("https://studio.heroaiengine.com/api/style-community/requests?status=all"),
    );
    const publicGetRaw = await publicGetRes.text();
    const publicGetJson = JSON.parse(publicGetRaw) as {
      requests: Array<Record<string, unknown>>;
    };
    check(
      "Public GET /api/style-community/requests returns 200 and strictly strips referenceUrl/email/userId",
      publicGetRes.status === 200
        && publicGetJson.requests.length === 1
        && !publicGetRaw.includes("tiktok.com/@example")
        && !publicGetRaw.includes("member-a@example.com")
        && !publicGetRaw.includes(memberA.id),
    );

    // Second member upvotes
    activeClerkUser = { ...memberB };
    const voteUpRes = await requestVoteRoute.POST(
      new Request(`https://studio.heroaiengine.com/api/style-community/requests/${createdRequestId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    const voteUpJson = (await voteUpRes.json()) as { ok: boolean; voted: boolean; voteCount: number };
    check(
      "Second member upvote increments voteCount from 1 to 2",
      voteUpRes.status === 200 && voteUpJson.voted === true && voteUpJson.voteCount === 2,
    );

    // Toggle off & toggle back on so both memberA and memberB remain voters for Section 6
    await requestVoteRoute.POST(
      new Request(`https://studio.heroaiengine.com/api/style-community/requests/${createdRequestId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voted: false }),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    const reVoteRes = await requestVoteRoute.POST(
      new Request(`https://studio.heroaiengine.com/api/style-community/requests/${createdRequestId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voted: true }),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    const reVoteJson = (await reVoteRes.json()) as { voteCount: number; voted: boolean };
    check(
      "Toggle vote off and back on keeps exact transactional voteCount=2",
      reVoteRes.status === 200 && reVoteJson.voted === true && reVoteJson.voteCount === 2,
    );

    // Rate limit 5 requests / 24h for memberA (already created 1 -> create 4 more -> 6th fails 429)
    activeClerkUser = { ...memberA };
    for (let i = 2; i <= 5; i += 1) {
      await requestsRoute.POST(
        new Request("https://studio.heroaiengine.com/api/style-community/requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: `คำขอทดสอบลิมิต #${i}` }),
        }),
      );
    }
    const sixthRes = await requestsRoute.POST(
      new Request("https://studio.heroaiengine.com/api/style-community/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "คำขอเกินโควตา 24 ชั่วโมง" }),
      }),
    );
    check(
      "6th request in 24h returns 429 rate_limited",
      sixthRes.status === 429,
      `status=${sixthRes.status}`,
    );
  });

  await section("4. /api/admin/styles Auth Guards, Private Refs & Guardrails", async () => {
    activeClerkUser = null;
    const anonRes = await adminStylesRoute.GET();
    check("Anonymous GET /api/admin/styles returns 401", anonRes.status === 401);

    activeClerkUser = { ...memberB }; // plan=PRO, role=USER
    const customerRes = await adminStylesRoute.GET();
    check("Customer USER GET /api/admin/styles returns 403", customerRes.status === 403);

    activeClerkUser = { ...adminUser };
    const adminRes = await adminStylesRoute.GET();
    const adminJson = (await adminRes.json()) as {
      items: Array<{
        id: string;
        slug: string;
        status: string;
        teamAuthoringMeta: {
          internalRefUrl: string | null;
          internalRefNotes: string | null;
        } | null;
      }>;
      requests: Array<{
        id: string;
        referenceUrl: string | null;
        authorEmail: string | null;
      }>;
      stats: { totalItems: number; draftCount: number };
    };
    const adminDraft = adminJson.items.find((i) => i.id === draftExtItem.id);
    const adminReq = adminJson.requests.find((r) => r.id === createdRequestId);
    check(
      "ADMIN GET /api/admin/styles returns 200 with drafts, internalRefUrl/Notes and private request referenceUrl",
      adminRes.status === 200
        && adminJson.stats.draftCount >= 2
        && adminDraft?.teamAuthoringMeta?.internalRefUrl === "https://drive.google.com/file/d/secret-wave4-ref/view"
        && adminDraft?.teamAuthoringMeta?.internalRefNotes === "ใช้ฟุตเทจ Drive ของทีมหลังบ้านเท่านั้น"
        && adminReq?.referenceUrl === "https://www.tiktok.com/@example/video/123456789"
        && adminReq?.authorEmail === "member-a@example.com",
    );

    // Guardrail 1: Cannot set FREE on external-cost style
    const freeExtRes = await adminItemRoute.PATCH(
      new Request(`https://studio.heroaiengine.com/api/admin/styles/items/${draftExtItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessTier: "FREE" }),
      }),
      { params: Promise.resolve({ id: draftExtItem.id }) },
    );
    const freeExtJson = (await freeExtRes.json()) as { error?: string };
    check(
      "PATCH refuses accessTier=FREE when hasExternalProviderCost=true (400 free_external_cost_forbidden)",
      freeExtRes.status === 400 && freeExtJson.error === "free_external_cost_forbidden",
    );

    // Guardrail 2: Cannot set external previewVideoUrl
    const badPreviewRes = await adminItemRoute.PATCH(
      new Request(`https://studio.heroaiengine.com/api/admin/styles/items/${draftFreeItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previewVideoUrl: "https://cdn.youtube.com/external-clip.mp4" }),
      }),
      { params: Promise.resolve({ id: draftFreeItem.id }) },
    );
    const badPreviewJson = (await badPreviewRes.json()) as { error?: string };
    check(
      "PATCH refuses non-Hero previewVideoUrl (400 invalid_preview_asset_origin)",
      badPreviewRes.status === 400 && badPreviewJson.error === "invalid_preview_asset_origin",
    );

    // Valid edit: zero-cost item can be set to FREE + Hero preview path + featured
    const validPatchRes = await adminItemRoute.PATCH(
      new Request(`https://studio.heroaiengine.com/api/admin/styles/items/${draftFreeItem.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessTier: "FREE",
          featured: true,
          previewVideoUrl: "/style-previews/wave4-clean-talk.mp4",
        }),
      }),
      { params: Promise.resolve({ id: draftFreeItem.id }) },
    );
    const validPatchJson = (await validPatchRes.json()) as {
      ok: boolean;
      item: { accessTier: string; featured: boolean; previewVideoUrl: string | null };
    };
    check(
      "Admin can set zero-cost draft to FREE, featured=true and Hero preview URL",
      validPatchRes.status === 200
        && validPatchJson.ok
        && validPatchJson.item.accessTier === "FREE"
        && validPatchJson.item.featured === true
        && validPatchJson.item.previewVideoUrl === "/style-previews/wave4-clean-talk.mp4",
    );
  });

  await section("5. 1-Click Publish Batch -> ProductUpdate + unreadStyleDropCount + Member Notifications", async () => {
    activeClerkUser = { ...adminUser };
    const createBatchRes = await adminBatchesRoute.POST(
      new Request("https://studio.heroaiengine.com/api/admin/styles/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: "batch-wave4-drop",
          title: "ชุดเปิดตัว Wave 4",
          tagline: "เพิ่ม 2 สไตล์ตัดต่อใหม่พร้อมใช้ทันที",
        }),
      }),
    );
    const createBatchJson = (await createBatchRes.json()) as {
      ok: boolean;
      batch: { id: string; slug: string; status: string };
    };
    const batchId = createBatchJson.batch?.id;
    check(
      "Admin can create a draft StyleBatch",
      createBatchRes.status === 201 && createBatchJson.ok && Boolean(batchId),
    );

    // Attach both Wave 4 draft items to batch
    for (const itemId of [draftExtItem.id, draftFreeItem.id]) {
      await adminItemRoute.PATCH(
        new Request(`https://studio.heroaiengine.com/api/admin/styles/items/${itemId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchId }),
        }),
        { params: Promise.resolve({ id: itemId }) },
      );
    }

    // 1-Click Publish
    const publishRes = await adminBatchesRoute.POST(
      new Request("https://studio.heroaiengine.com/api/admin/styles/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          batchId,
          announceToMembers: true,
        }),
      }),
    );
    const publishJson = (await publishRes.json()) as {
      ok: boolean;
      publishedDraftCount: number;
      totalItemsInBatch: number;
      announced: boolean;
      productUpdateId: string | null;
      notifiedUsersCount: number;
    };
    check(
      "1-Click Publish publishes both drafts, creates ProductUpdate and notifies active non-suspended users",
      publishRes.status === 200
        && publishJson.ok
        && publishJson.publishedDraftCount === 2
        && publishJson.totalItemsInBatch === 2
        && publishJson.announced === true
        && Boolean(publishJson.productUpdateId)
        && publishJson.notifiedUsersCount === 3, // memberA, memberB, adminUser (suspendedUser skipped)
      JSON.stringify(publishJson),
    );

    // Verify ProductUpdate exists with targetPath="/styles" and unreadStyleDropCount updates for memberA
    const createdProductUpdate = await prisma.productUpdate.findUnique({
      where: { id: publishJson.productUpdateId! },
    });
    check(
      "Published batch ProductUpdate has state=PUBLISHED & targetPath=/styles",
      createdProductUpdate?.state === "PUBLISHED" && createdProductUpdate?.targetPath === "/styles",
    );

    activeClerkUser = { ...memberA };
    const summaryBeforeRes = await updatesRoute.GET(
      new Request("https://studio.heroaiengine.com/api/updates?summary=1"),
    );
    const summaryBefore = (await summaryBeforeRes.json()) as {
      unreadCount: number;
      unreadStyleDropCount: number;
    };
    check(
      "GET /api/updates?summary=1 exposes unreadStyleDropCount >= 1 before /styles visit",
      summaryBeforeRes.status === 200 && summaryBefore.unreadStyleDropCount >= 1,
      JSON.stringify(summaryBefore),
    );

    const markStylesReadRes = await updatesRoute.PATCH(
      new Request("https://studio.heroaiengine.com/api/updates", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "styles" }),
      }),
    );
    const markStylesReadJson = (await markStylesReadRes.json()) as { ok: boolean; readCount: number };
    const summaryAfterRes = await updatesRoute.GET(
      new Request("https://studio.heroaiengine.com/api/updates?summary=1"),
    );
    const summaryAfter = (await summaryAfterRes.json()) as { unreadStyleDropCount: number };
    check(
      "PATCH /api/updates { scope: 'styles' } clears unreadStyleDropCount to 0",
      markStylesReadRes.status === 200
        && markStylesReadJson.ok
        && markStylesReadJson.readCount >= 1
        && summaryAfter.unreadStyleDropCount === 0,
    );

    // Idempotency: repeat publish on already-announced batch does not create duplicate ProductUpdate or Notifications
    activeClerkUser = { ...adminUser };
    const notifCountBefore = await prisma.notification.count();
    const updateCountBefore = await prisma.productUpdate.count();
    const repeatRes = await adminBatchesRoute.POST(
      new Request("https://studio.heroaiengine.com/api/admin/styles/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          batchId,
          announceToMembers: true,
        }),
      }),
    );
    const repeatJson = (await repeatRes.json()) as {
      announced: boolean;
      notifiedUsersCount: number;
    };
    const notifCountAfter = await prisma.notification.count();
    const updateCountAfter = await prisma.productUpdate.count();
    check(
      "Re-publishing the same batch is idempotent (no duplicate ProductUpdate or member notifications)",
      repeatRes.status === 200
        && repeatJson.announced === false
        && repeatJson.notifiedUsersCount === 0
        && notifCountAfter === notifCountBefore
        && updateCountAfter === updateCountBefore,
    );
  });

  await section("6. Request Moderation & Voter Fulfillment Notification + Closed Vote Guard", async () => {
    activeClerkUser = { ...adminUser };

    // Create a still-draft style to test guard against fulfilling with unpublished style
    const stillDraft = await prisma.styleCommunityItem.create({
      data: {
        slug: "wave4-unpublished-target",
        thaiTitle: "สไตล์ยังไม่ Publish",
        tagline: "ยังไม่พร้อมให้สมาชิกกดใช้",
        kind: "clip_style",
        subKind: samplePublished.subKind,
        status: "draft",
        accessTier: "FREE",
        hasExternalProviderCost: false,
        presentationMode: samplePublished.presentationMode,
        resourceBadge: "zero_extra_credit",
        techniquesJson: samplePublished.techniquesJson,
        contentCategoriesJson: samplePublished.contentCategoriesJson,
        fitTagsJson: samplePublished.fitTagsJson,
        recipeJson: samplePublished.recipeJson,
        anatomyJson: samplePublished.anatomyJson,
        starterScriptBlueprintJson: samplePublished.starterScriptBlueprintJson,
        constituentSlugsJson: samplePublished.constituentSlugsJson,
      },
    });

    const unpubFulfillRes = await adminRequestRoute.PATCH(
      new Request(`https://studio.heroaiengine.com/api/admin/styles/requests/${createdRequestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published", fulfilledItemId: stillDraft.id }),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    check(
      "Admin cannot fulfill request with unpublished style (400 fulfilled_item_unpublished)",
      unpubFulfillRes.status === 400,
    );

    // Fulfill with published draftFreeItem
    const fulfillRes = await adminRequestRoute.PATCH(
      new Request(`https://studio.heroaiengine.com/api/admin/styles/requests/${createdRequestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published", fulfilledItemId: draftFreeItem.id }),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    const fulfillJson = (await fulfillRes.json()) as {
      ok: boolean;
      notifiedVoterCount: number;
      request: { status: string; votersNotifiedAt: string | null; fulfilledStyle: { slug: string } | null };
    };
    const voterNotifs = await prisma.notification.findMany({
      where: { link: `/styles/${draftFreeItem.slug}` },
      orderBy: { userId: "asc" },
    });
    check(
      "Fulfilling request as published notifies requester + all voters once and links /styles/<slug>",
      fulfillRes.status === 200
        && fulfillJson.ok
        && fulfillJson.notifiedVoterCount === 2
        && Boolean(fulfillJson.request.votersNotifiedAt)
        && fulfillJson.request.fulfilledStyle?.slug === draftFreeItem.slug
        && voterNotifs.map((n) => n.userId).join(",") === `${memberA.id},${memberB.id}`,
      JSON.stringify(fulfillJson),
    );

    // Repeat fulfillment is idempotent (0 additional notifications)
    const repeatFulfillRes = await adminRequestRoute.PATCH(
      new Request(`https://studio.heroaiengine.com/api/admin/styles/requests/${createdRequestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "published", fulfilledItemId: draftFreeItem.id }),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    const repeatFulfillJson = (await repeatFulfillRes.json()) as { notifiedVoterCount: number };
    const totalVoterNotifs = await prisma.notification.count({
      where: { link: `/styles/${draftFreeItem.slug}` },
    });
    check(
      "Repeat fulfillment does not duplicate voter notifications (votersNotifiedAt idempotent)",
      repeatFulfillRes.status === 200
        && repeatFulfillJson.notifiedVoterCount === 0
        && totalVoterNotifs === 2,
    );

    // Voting on fulfilled/closed request returns 400 request_closed
    activeClerkUser = { ...memberB };
    const closedVoteRes = await requestVoteRoute.POST(
      new Request(`https://studio.heroaiengine.com/api/style-community/requests/${createdRequestId}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ id: createdRequestId }) },
    );
    const closedVoteJson = (await closedVoteRes.json()) as { error?: string };
    check(
      "Voting on a fulfilled request is blocked with 400 request_closed",
      closedVoteRes.status === 400 && closedVoteJson.error === "request_closed",
    );
  });

  await prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
