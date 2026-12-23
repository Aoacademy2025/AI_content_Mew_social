/**
 * What the button "สร้างคลิปตอนต่อไป" of the old look makes from a finished clip, held as it was on
 * 2026-12-23. The Create page (redesign step 3) shares this code for "แบบล่าสุดของฉัน"; the button must
 * keep giving exactly the same new project.
 *
 * The real route on a throwaway database. The only stand-in is who is signed in. No network.
 * Run: npm run verify:follow-up-today
 * `-- --record` writes the fixture again. Do that only for a change of the button that was asked for.
 */
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const require = createRequire(import.meta.url);
const FIXTURE = "scripts/fixtures/editor-follow-up-today.json";
const directory = mkdtempSync(join(tmpdir(), "follow-up-today-"));
Object.assign(process.env, {
  DATABASE_URL: `file:${join(directory, "test.db")}`,
  KEY_ENC_SECRET: "test-only-follow-up-today",
  HERO_AI_IMAGE_PUBLIC: "1",
  BRAND_VISUAL_SYSTEM_ENABLED: "1",
  BRAND_VISUAL_ROLLOUT_PERCENT: "100",
  BRAND_VISUAL_ROLLOUT_STARTED_AT: "2026-01-01T00:00:00.000Z",
});
for (const name of ["BRAND_VISUAL_TEST_EMAILS", "INTERNAL_AI_ALLOWED_EMAILS", "INTERNAL_AI_ALLOWED_DOMAINS"]) {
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
const SUBTITLE = {
  preset: "stroke", effect: "pop", cardLen: "sentence", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 80,
  textColor: "#ffffff", accentColor: "#ffe500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82,
};
const HEADLINE = { enabled: true, headline: "พาดหัวเดิม", durationMs: 3000, preset: "banner", topPercent: 20 };

type Source = {
  draft: Record<string, unknown> | null;
  rawDraft?: string;
  look?: "plain" | "pack";
  brand?: boolean;
  appliedStyle?: boolean;
  /** Subtitle edits as the export kept them. */
  editSnapshot?: Record<string, unknown>;
};

/** Finished clips of every kind the button can meet. */
const SOURCES: Record<string, Source> = {
  "everything set": {
    draft: {
      projectTitle: "เรื่องเดิม", mode: "script", narrativeSourceKind: "ai-script", script: "บทเดิม", scriptTargetDurationSec: 45,
      voiceEngine: "elevenlabs", voiceId: "own-voice", geminiVoiceName: "Kore", geminiVoiceStyle: "warm", ttsSpeed: 1.1,
      templateId: "comic-story", brollSource: "automix", mixPreset: "full", autoMixProviders: ["video", "kie-ai", "kie-ai", "gone"],
      targetClipCount: 7, brollRegionPreference: "thai", brollVisualStyle: "cinematic", punchZoom: true, pacing: "fast",
      brandSubtitleDefault: SUBTITLE, headlineHook: HEADLINE, brollTransition: "dissolve", sfxMode: "subtle", dualTikTokExport: true,
      musicTrack: "own.mp3", musicTrackKind: "user", bgmVolume: 0.2, logoOverlay: { assetId: "logo", enabled: true },
      kieModel: "flux-2/pro-text-to-image", createdVia: "mcp", activeJobId: "old-job",
    },
    editSnapshot: { subtitleConfig: { ...SUBTITLE, fontSize: 64 }, cardLen: "3" },
  },
  "stock, voice speed, no template": {
    draft: { script: "บทเดิม", voiceEngine: "gemini", geminiVoiceName: "Puck", ttsSpeed: 0.9, brollSource: "stock", brollTransition: "cut", brandSubtitleDefault: SUBTITLE, musicTrack: "" },
  },
  "Hero Voice": { draft: { script: "บทเดิม", voiceEngine: "omnivoice", omniVoiceId: "voice_02", brollSource: "stock" } },
  "AI pictures only": {
    draft: { script: "บทเดิม", brollSource: "kie-image", mixPreset: "full_ai", targetClipCount: 5, templateId: "comic-story", geminiVoiceName: "Charon" },
  },
  "mix without a provider list": { draft: { script: "บทเดิม", brollSource: "automix", mixPreset: "recommended" } },
  "mix with an unknown preset and providers": {
    draft: { script: "บทเดิม", brollSource: "automix", mixPreset: "full_ai", autoMixProviders: ["gone", 1, null], targetClipCount: 101 },
  },
  "drawn": { draft: { script: "บทเดิม", motionThemeId: "doodle-explainer", motionMascot: "stickman-cap", brollSource: "stock", mixPreset: "free" } },
  "no music, and a track from before": {
    draft: { script: "บทเดิม", musicTrack: null, backgroundMusic: { track: "/music/calm.mp3", volume: 0.3, ducking: true }, musicMoodDefault: "upbeat" },
  },
  "library music by name": { draft: { script: "บทเดิม", musicTrack: "calm.mp3", musicTrackKind: "system" } },
  "library music by path": { draft: { script: "บทเดิม", musicTrack: "/music/calm.mp3" } },
  "library music without a mood": { draft: { script: "บทเดิม", musicTrack: "/music/plain.mp3", musicMoodDefault: "epic" } },
  "music changed after the preview": {
    draft: { script: "บทเดิม", musicTrack: "plain.mp3", backgroundMusic: { track: "/music/calm.mp3", volume: 0.3, ducking: false }, bgmVolume: 7 },
  },
  "own music by path": { draft: { script: "บทเดิม", musicTrack: "/api/music/own.mp3", musicTrackKind: "user" } },
  "mood without a track": { draft: { script: "บทเดิม", musicTrack: "", musicMoodDefault: "calm" } },
  "presenter": {
    draft: { script: "บทเดิม", useAvatar: true, avatarId: "someone", avatarMode: "full", avatarEngine: "avatar_iv", brollSource: "stock" },
  },
  "own recording": {
    draft: { script: "", mode: "upload", clipUrl: "/uploads/own.mp4", clipUrls: ["/uploads/own.mp4", "/uploads/two.mp4"], clipDurationSec: 40, brollSource: "automix", mixPreset: "recommended", tighten: true },
  },
  "own footage": {
    draft: { script: "บทเดิม", brollSource: "external", storyBgVideos: [{ src: "/api/stocks/own.mp4", start: 0, end: 5 }], storyVoiceMode: "voiceover" },
  },
  "made by the Create page": { draft: { script: "บทเดิม", createTile: "coffee-comic", brollSource: "kie-image", mixPreset: "full_ai", templateId: "comic-story" } },
  "values that are gone": {
    draft: { script: "บทเดิม", voiceEngine: "someone-else", geminiVoiceName: "Nobody", geminiVoiceStyle: "nothing", templateId: "gone", motionThemeId: "gone", brollTransition: "spin", sfxMode: "loud", brandSubtitleDefault: { preset: "gone" }, targetClipCount: 2.5, bgmVolume: "loud" },
  },
  "no draft": { draft: null },
  "a draft that cannot be read": { draft: null, rawDraft: "{not json" },
  "a look": { draft: { script: "บทเดิม", brollSource: "stock" }, look: "plain", appliedStyle: true },
  "a look from a pack": { draft: { script: "บทเดิม", brollSource: "kie-image", templateId: "comic-story" }, look: "pack", appliedStyle: true },
  "a brand": { draft: { script: "บทเดิม", brollSource: "automix", mixPreset: "recommended" }, brand: true },
  "a brand and a look": { draft: { script: "บทเดิม" }, brand: true, look: "plain" },
};

const ACCOUNTS = {
  "paid": { plan: "PRO", paid: true, elevenlabsKey: true },
  "paid, no ElevenLabs": { plan: "PRO", paid: true },
  "trial, 8 left": { plan: "PRO", imagesLeft: 8, elevenlabsKey: true },
  "trial, 0 left": { plan: "PRO", imagesLeft: 0 },
  "free": { plan: "FREE", elevenlabsKey: true },
  "suspended": { plan: "PRO", paid: true, suspended: true },
} as const satisfies Record<string, { plan: string; paid?: boolean; imagesLeft?: number; elevenlabsKey?: boolean; suspended?: boolean }>;

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { EDITOR_DEFAULT_DRAFT } = await import("../src/lib/editor-default-draft");
  const { recipeFor } = await import("../src/lib/project-visual-context");
  const { createCatalogTreatmentPin, treatmentPresetThaiLabel } = await import("../src/lib/brand-treatment-catalog");
  const { stylePack } = await import("../src/lib/style-pack-catalog");
  const { stylePackSnapshotOf } = await import("../src/lib/style-pack-snapshot");
  const followUp = await import("../src/app/api/editor-projects/[id]/follow-up/route");
  await prisma.$queryRawUnsafe("PRAGMA journal_mode=WAL");
  const now = new Date();

  await prisma.music.createMany({
    data: [
      { title: "calm", filename: "calm.mp3", mood: "calm" },
      { title: "plain", filename: "plain.mp3" },
    ],
  });

  const plainPin = createCatalogTreatmentPin("expert-clarity", "creator");
  const pack = stylePack("comic-story");
  const packPin = createCatalogTreatmentPin(pack.treatmentPresetId, "creator");
  const LOOKS = {
    plain: {
      schemaVersion: 2, visualFormatId: "cinematic-realism", recipeVersion: recipeFor("cinematic-realism"),
      treatment: treatmentPresetThaiLabel(plainPin), treatmentPin: plainPin,
      brandVisualLanguage: { palette: ["#123456"], personality: "ชัดเจน", memorableCues: [] }, stylePack: null,
    },
    pack: {
      schemaVersion: 2, visualFormatId: pack.visualFormatId, recipeVersion: recipeFor(pack.visualFormatId),
      treatment: treatmentPresetThaiLabel(packPin), treatmentPin: packPin, brandVisualLanguage: null, stylePack: stylePackSnapshotOf(pack),
    },
  } as const;

  const revisions = new Map<string, string>();
  for (const [name, account] of Object.entries(ACCOUNTS) as [string, { plan: string; paid?: boolean; imagesLeft?: number; elevenlabsKey?: boolean; suspended?: boolean }][]) {
    const trialStartedAt = new Date(now.getTime() - DAY_MS);
    const trialEndsAt = new Date(now.getTime() + 6 * DAY_MS);
    await prisma.user.create({
      data: {
        id: name, name, email: `${name.replace(/[^a-z0-9]+/gi, "-")}@customer.example.test`, plan: account.plan,
        suspended: account.suspended === true,
        ...(account.elevenlabsKey ? { elevenlabsKey: "test-only" } : {}),
        ...(account.paid ? {
          stripeSubscriptionId: `sub_${name}`, subStatus: "active", planExpiresAt: new Date(now.getTime() + 30 * DAY_MS),
          payments: { create: { stripeSessionId: `cs_${name}`, plan: "PRO", amount: 59_900, status: "PAID", periodDays: 30, paidAt: now } },
        } : {}),
        ...(account.imagesLeft !== undefined ? {
          trialStartedAt, trialEndsAt,
          conversionTrialAiImageAllowance: { create: { trialStartedAt, expiresAt: trialEndsAt, limitImages: 8, usedImages: 8 - account.imagesLeft } },
        } : {}),
      },
    });
    const profile = await prisma.brandProfile.create({
      data: { userId: name, name: "แบรนด์", niche: "education", audience: "creators", tone: "clear", activeRevisionNumber: 1 },
    });
    const revision = await prisma.brandProfileRevision.create({
      data: {
        id: `revision of ${name}`, brandProfileId: profile.id, version: 1, payloadJson: "{}",
        visualRecipeJson: JSON.stringify({ visualFormatId: "cinematic-realism", recipeVersion: "cinematic-realism-v1", brandVisualLanguage: { palette: ["#111111"], personality: "clear", memorableCues: [] }, defaultTreatment: "clear" }),
      },
    });
    revisions.set(name, revision.id);
  }

  const press = async (userId: string, projectId: string) => {
    actingUserId = userId;
    const response = await followUp.POST(new Request("http://localhost"), { params: Promise.resolve({ id: projectId }) });
    return { status: response.status, body: await response.json() as { projectId?: string; fallbacks?: string[]; error?: string } };
  };

  /** The version of a visual format rises with the catalog; what the button must do is take today's. */
  const withoutRecipeVersion = (look: { visualFormatId: string; recipeVersion: string }) => {
    assert.equal(look.recipeVersion, recipeFor(look.visualFormatId as Parameters<typeof recipeFor>[0]));
    return { ...look, recipeVersion: "today's" };
  };

  /** The new project as it is stored: only what differs from an empty one, and dates as "date". */
  const stored = async (projectId: string) => {
    const row = await prisma.editorProject.findUniqueOrThrow({ where: { id: projectId } });
    const { draftJson, createdAt: _createdAt, updatedAt: _updatedAt, id: _id, userId, projectLookJson, ...columns } = row;
    const draft = JSON.parse(draftJson!) as Record<string, unknown>;
    const defaults = EDITOR_DEFAULT_DRAFT as unknown as Record<string, unknown>;
    for (const field of Object.keys(defaults)) assert.ok(field in draft, `${field} is always written`);
    return {
      owner: userId,
      draft: Object.fromEntries(Object.entries(draft).filter(([field, value]) => !isDeepStrictEqual(value, defaults[field]))),
      ...(projectLookJson ? { look: withoutRecipeVersion(JSON.parse(projectLookJson)) } : {}),
      columns: Object.fromEntries(Object.entries(columns)
        .filter(([, value]) => value !== null)
        .map(([column, value]) => [column, value instanceof Date ? "date" : value])),
    };
  };

  const outcomes: Record<string, unknown> = {};
  for (const account of Object.keys(ACCOUNTS)) {
    for (const [name, source] of Object.entries(SOURCES)) {
      const label = `${account} / ${name}`;
      const id = `source of ${label}`;
      await prisma.editorProject.create({
        data: {
          id, userId: account, title: "คลิปเดิม", status: "exported",
          draftJson: source.rawDraft ?? (source.draft ? JSON.stringify(source.draft) : null),
          ...(source.look ? { projectLookJson: JSON.stringify(LOOKS[source.look]) } : {}),
          ...(source.brand ? { brandProfileRevisionId: revisions.get(account)! } : {}),
          ...(source.appliedStyle ? { appliedStyleSlug: "some-style", appliedStyleVersion: "v1.0.0", appliedStyleSnapshotJson: "{}", appliedStyleAt: now } : {}),
        },
      });
      await prisma.videoJob.create({
        data: {
          id: `export of ${label}`, userId: account, projectId: id, type: "export", status: "done", inputJson: "{}", finishedAt: now,
          outputJson: JSON.stringify(source.editSnapshot ? { editSnapshot: source.editSnapshot } : {}),
        },
      });
      await prisma.editorProject.update({ where: { id }, data: { activeExportJobId: `export of ${label}` } });
      const before = await prisma.editorProject.findUniqueOrThrow({ where: { id } });
      const answer = await press(account, id);
      const again = await press(account, id);
      assert.deepEqual(await prisma.editorProject.findUniqueOrThrow({ where: { id } }), before, `${label}: the finished clip is not touched`);
      assert.equal(again.body.projectId, answer.body.projectId, `${label}: a second press opens the same project`);
      outcomes[label] = {
        status: answer.status,
        ...answer.body,
        ...(answer.body.projectId ? { project: await stored(answer.body.projectId), secondPress: again.body.fallbacks } : {}),
      };
    }
  }
  const { projectId: _kept, ...missing } = (await press("paid", "nothing here")).body;
  assert.equal(missing.error, "not_found");
  assert.equal((await press("free", "source of paid / drawn")).status, 404, "someone else's clip");
  await prisma.editorProject.update({ where: { id: "source of paid / drawn" }, data: { status: "post" } });
  assert.equal((await press("paid", "source of paid / drawn")).status, 404, "a clip that was not exported");

  if (process.argv.includes("--record")) {
    const lines = Object.entries(outcomes).map(([label, outcome]) => `${JSON.stringify(label)}: ${JSON.stringify(outcome)}`);
    writeFileSync(FIXTURE, `{\n${lines.join(",\n")}\n}\n`);
    console.log(`RECORDED ${Object.keys(outcomes).length} follow-up projects in ${FIXTURE}`);
  } else {
    const today = JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, unknown>;
    assert.deepEqual(Object.keys(outcomes), Object.keys(today), "the same clips and accounts as in the record");
    const different = Object.keys(today).filter((label) => !isDeepStrictEqual(outcomes[label], today[label]));
    for (const label of different.slice(0, 5)) console.error(label, "\n  expected", JSON.stringify(today[label]), "\n  got     ", JSON.stringify(outcomes[label]));
    assert.deepEqual(different, [], "the follow-up projects of 2026-12-23");
    console.log(`PASS "สร้างคลิปตอนต่อไป" makes the same ${Object.keys(today).length} projects as on 2026-12-23`);
  }
  await prisma.$disconnect();
}

main().then(
  () => { rmSync(directory, { recursive: true, force: true }); },
  (error) => { console.error(error); process.exitCode = 1; },
);
