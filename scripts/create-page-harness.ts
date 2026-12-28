/**
 * Shared by the checks of the Create page's server side: a throwaway database with every style the page needs,
 * accounts of each kind, and the real routes. The stand-ins are who is signed in and, except where a check
 * says otherwise, who may see the new look (today only the team; the rules must hold for every account).
 * No network: every request to the outside throws.
 */
import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Prisma, User } from "@prisma/client";
import { MUSIC_MOODS } from "../src/lib/style-pack-catalog";
import FIXTURE from "./fixtures/create-example-styles.json";

const require = createRequire(import.meta.url);
export const DAY_MS = 86_400_000;
export const TEAM_DOMAIN = "sees-new-look.example.test";

export type AccountKind = "paid" | "grant" | "trial" | "free" | "ended" | "ended, not swept yet" | "team";
export type AccountOptions = {
  imagesLeft?: number;
  credits?: number;
  user?: Partial<Prisma.UserUncheckedCreateInput>;
};

export async function startCreatePageHarness(name: string) {
  const directory = mkdtempSync(join(tmpdir(), `${name}-`));
  Object.assign(process.env, {
    DATABASE_URL: `file:${join(directory, "test.db")}`,
    BRAND_ASSET_ROOT: join(directory, "brand-assets"),
    KEY_ENC_SECRET: "test-only-create-page",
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
    HERO_SCRIPT_PAID_ENABLED: "1",
    BRAND_VISUAL_SYSTEM_ENABLED: "1",
    BRAND_VISUAL_ROLLOUT_PERCENT: "100",
    BRAND_VISUAL_ROLLOUT_STARTED_AT: "2026-01-01T00:00:00.000Z",
    NEXT_PUBLIC_CLIP_CUTAWAY: "1",
    STUDIO_NEW_LOOK: "team",
    INTERNAL_AI_ALLOWED_DOMAINS: TEAM_DOMAIN,
  });
  for (const variable of [
    "MANAGED_KIE", "BRAND_VISUAL_TEST_EMAILS", "INTERNAL_AI_ALLOWED_EMAILS", "TREATMENT_EMERGENCY_STOP", "HERO_SCRIPT_ALLOWED_EMAILS",
    "OMNIVOICE_ENABLED", "OMNIVOICE_ALLOWED_USER_IDS",
  ]) delete process.env[variable];
  mkdirSync(process.env.BRAND_ASSET_ROOT!);
  globalThis.fetch = async () => { throw new Error("this check must not use the network"); };
  execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

  const state = {
    actingUserId: null as string | null, everyoneSeesNewLook: true, stylesHaveHeavyMix: false,
    /** The next answer of the jobs route does not reach the page. */
    loseJobAnswer: false,
    /** Runs once, just before the next request of the page to this path. */
    before: null as { path: string; run: () => Promise<void> } | null,
  };
  const standIn = (file: string, exports: object) => {
    const id = require.resolve(file);
    require.cache[id] = { id, filename: id, loaded: true, exports } as never;
  };
  standIn("../src/lib/clerk-auth", {
    getCurrentUser: async () => {
      if (!state.actingUserId) return null;
      const { prisma } = await import("../src/lib/prisma");
      return prisma.user.findUnique({ where: { id: state.actingUserId } });
    },
  });
  const realLook = require("../src/lib/studio-look.server") as typeof import("../src/lib/studio-look.server");
  standIn("../src/lib/studio-look.server", {
    canSeeNewLook: (user: Pick<User, "id" | "email">) => state.everyoneSeesNewLook || realLook.canSeeNewLook(user),
  });
  // No style asks for the heavy mix today. A check can say that every style with a mix does.
  const realContract = require("../src/lib/style-community-contract") as typeof import("../src/lib/style-community-contract");
  standIn("../src/lib/style-community-contract", {
    ...realContract,
    resolveAppliedClipStyleProjectDefaults: (input: Parameters<typeof realContract.resolveAppliedClipStyleProjectDefaults>[0]) => {
      const defaults = realContract.resolveAppliedClipStyleProjectDefaults(input);
      return state.stylesHaveHeavyMix && defaults.mixPreset === "recommended" ? { ...defaults, mixPreset: "full" } : defaults;
    },
  });

  // The press of the page itself (`start-clip.ts`) reaches the same routes.
  standIn("../src/lib/authenticated-fetch", {
    authenticatedFetch: async (path: string, init: { body: string }) => {
      if (state.before?.path === path) {
        const { run } = state.before;
        state.before = null;
        await run();
      }
      if (path === "/api/create-page/prepare") return prepareRoute.POST(jsonRequest(path, init.body));
      const response = await jobsRoute.POST(jsonRequest(path, init.body));
      if (!state.loseJobAnswer) return response;
      state.loseJobAnswer = false;
      throw new TypeError("Failed to fetch");
    },
  });
  const realMe = require("../src/lib/use-me") as typeof import("../src/lib/use-me");
  standIn("../src/lib/use-me", {
    ...realMe, ...Object.fromEntries(["fetchMe", "askMe"].map((name) => [name, async () => ({ id: state.actingUserId, role: "USER", brandVisualAllowed: true })])),
  });

  const { prisma } = await import("../src/lib/prisma");
  const { ensureFoundingStyleCommunitySeeded } = await import("../src/lib/style-community.server");
  // As on the server.
  await prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  await ensureFoundingStyleCommunitySeeded();
  await prisma.styleCommunityItem.createMany({
    data: FIXTURE.styles.map((style) => ({
      slug: style.slug,
      kind: "clip_style",
      subKind: "faceless",
      status: "published",
      version: style.version,
      thaiTitle: style.thaiTitle,
      tagline: "คำโปรยสำหรับทดสอบ",
      accessTier: style.accessTier,
      resourceBadge: style.resourceBadge,
      hasExternalProviderCost: style.hasExternalProviderCost,
      presentationMode: "faceless",
      techniquesJson: JSON.stringify(style.techniques),
      contentCategoriesJson: JSON.stringify(style.contentCategories),
      fitTagsJson: JSON.stringify({
        topics: ["general"], narrativeStructures: ["showcase_montage"], moods: ["clear"], recommendedDurationSec: [30, 60], hasNumbersOrStats: false,
      }),
      recipeJson: JSON.stringify(style.recipe),
      anatomyJson: "[]",
      starterScriptBlueprintJson: JSON.stringify({
        sampleTopic: "หัวข้อตัวอย่าง", sampleScript: style.sampleScript, structureGuide: "เปิด เล่า ปิด", cueNotes: ["พูดช้าๆ"],
      }),
      constituentSlugsJson: "[]",
      publishedAt: new Date(),
    })),
  });
  await prisma.music.createMany({
    data: MUSIC_MOODS.map((mood) => ({ title: mood, filename: `${mood}.mp3`, mood })),
  });

  const now = new Date();
  let serial = 0;
  async function makeAccount(kind: AccountKind, options: AccountOptions = {}): Promise<User> {
    serial += 1;
    const id = `account-${serial}`;
    const past = (days: number) => new Date(now.getTime() - days * DAY_MS);
    const future = (days: number) => new Date(now.getTime() + days * DAY_MS);
    const trialStartedAt = past(1);
    const trialEndsAt = future(6);
    const byKind: Record<AccountKind, Partial<Prisma.UserUncheckedCreateInput>> = {
      "paid": {
        plan: "PRO", stripeSubscriptionId: `sub_${id}`, subStatus: "active", planExpiresAt: future(30), minutesLimit: 80,
        payments: { create: { stripeSessionId: `cs_${id}`, plan: "PRO", amount: 59_900, status: "PAID", periodDays: 30, paidAt: now } },
      },
      "grant": {
        plan: "PRO", planExpiresAt: future(20), minutesLimit: 80,
        couponRedemptions: {
          create: {
            outcome: "ACTIVATED", entitlementPlan: "PRO", entitlementStartsAt: past(1), entitlementExpiresAt: future(20),
            coupon: { create: { code: `CODE${serial}`, plan: "PRO", type: "GRANT" } },
          },
        },
      },
      "trial": {
        plan: "PRO", trialStartedAt, trialEndsAt, minutesLimit: 15,
        conversionTrialAiImageAllowance: {
          create: { trialStartedAt, expiresAt: trialEndsAt, limitImages: 8, usedImages: 8 - (options.imagesLeft ?? 8) },
        },
      },
      "free": { plan: "FREE", minutesLimit: 5 },
      "ended": { plan: "FREE", trialStartedAt: past(9), trialEndsAt: past(2), trialEndedAt: past(2), minutesLimit: 5 },
      "ended, not swept yet": { plan: "PRO", trialStartedAt: past(8), trialEndsAt: past(1), minutesLimit: 15 },
      "team": { plan: "PRO", role: "ADMIN", planExpiresAt: future(300), minutesLimit: 80 },
    };
    const user = await prisma.user.create({
      data: {
        id,
        name: id,
        email: `${id}@${kind === "team" ? TEAM_DOMAIN : "customer.example.test"}`,
        ...byKind[kind],
        ...options.user,
      } as Prisma.UserUncheckedCreateInput,
    });
    await prisma.creditBalance.create({ data: { userId: id, granted: 0, purchased: options.credits ?? 100, grantedResetAt: now } });
    return user;
  }

  const pageRoute = await import("../src/app/api/create-page/route");
  const prepareRoute = await import("../src/app/api/create-page/prepare/route");
  const jobsRoute = await import("../src/app/api/videos/jobs/route");

  async function answer<Body>(response: Response): Promise<{ status: number; body: Body }> {
    return { status: response.status, body: await response.json() as Body };
  }
  async function getPage<Body = import("../src/lib/create-page").CreatePageData>(user: Pick<User, "id"> | null, from?: string, style?: string) {
    state.actingUserId = user?.id ?? null;
    const query = from ? `?from=${encodeURIComponent(from)}` : style ? `?style=${encodeURIComponent(style)}` : "";
    return answer<Body>(await pageRoute.GET(new Request(`http://localhost/api/create-page${query}`)));
  }
  function jsonRequest(path: string, body: unknown) {
    return new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }
  type Prepared = {
    projectId?: string | null; jobId?: string | null; draft?: Record<string, unknown>; notices?: string[]; hasPersistedVisualPin?: boolean;
    error?: string; message?: string; field?: string;
  } & Partial<import("../src/lib/create-page").CreateNumbers>;
  async function postPrepare(user: Pick<User, "id"> | null, body: unknown) {
    state.actingUserId = user?.id ?? null;
    return answer<Prepared>(await prepareRoute.POST(jsonRequest("/api/create-page/prepare", body)));
  }
  async function postJob(user: Pick<User, "id">, body: unknown) {
    state.actingUserId = user.id;
    return answer<{ jobId?: string; error?: string; message?: string }>(await jobsRoute.POST(jsonRequest("/api/videos/jobs", body)));
  }

  return {
    prisma, state, makeAccount, getPage, postPrepare, postJob,
    async close() {
      await prisma.$disconnect();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

export type CreatePageHarness = Awaited<ReturnType<typeof startCreatePageHarness>>;
