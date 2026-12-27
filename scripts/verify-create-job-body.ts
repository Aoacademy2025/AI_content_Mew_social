// verify-create-job-body.ts — what the editor posts to POST /api/videos/jobs when "create" is pressed.
//
// `scripts/fixtures/create-job-bodies.json` holds those requests as they were recorded from the editor
// before the building of the request moved out of `useV2Job` (redesign step 3, task 2). Each case is a
// stored draft that goes through the two real hooks: open the project (`useV2Project`), press create
// (`useV2Job`), keep the posted text. The same draft must give the same request without the hooks, through
// `createJobInputFromDraft` and `buildCreateJobBody`: that is how the Create page and the waiting page do it.
//
// The fixture is the promise that customers' requests did not change. Record it again only for a change
// that is meant to change them: npx tsx scripts/verify-create-job-body.ts --record
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import {
  buildCreateJobBody,
  CREATE_TILES,
  createJobInputFromDraft,
  type CreateJobContext,
} from "../src/app/(dashboard)/video-editor/_v2/create-job-body";
import { EDITOR_DEFAULT_DRAFT } from "../src/lib/editor-default-draft";
import { motionThemeDefaultSubtitlePreset } from "../src/lib/motion-subtitle-preset";
import { captureCreateRequest, type CapturedCreateRequest } from "./editor-project-job-runtime-harness";
import { openStoredProject } from "./editor-project-recovery-hook-runtime-harness";

type Json = Record<string, unknown>;

const FIXTURE = "scripts/fixtures/create-job-bodies.json";
const PROJECT_ID = "project-1";
const BUILDER = "src/app/(dashboard)/video-editor/_v2/create-job-body.ts";

/** What the request takes from outside the draft: the account, and the project row. The admitted pin only
 *  decides whether the editor asks how many AI pictures can be kept. */
type CaseAccount = Required<Pick<
  CreateJobContext,
  "isAdmin" | "brandVisualAllowed" | "hasPersistedVisualPin" | "brandContentPreflightId"
>> & { hasAdmittedVisualPin: boolean };

type RequestCase = {
  name: string;
  draft: Json;
  account: CaseAccount;
  /** false: the hook is handed a project that has no row on the server yet. */
  stored: boolean;
  confirmedMeteredMinutes?: number;
  /** The server's answer to that question, and how many of the planned AI pictures it covers. */
  reusableAiSceneIndices?: number[];
  reusableAiImages?: number;
};

const CUSTOMER: CaseAccount = {
  isAdmin: false,
  brandVisualAllowed: false,
  hasPersistedVisualPin: false,
  hasAdmittedVisualPin: false,
  brandContentPreflightId: null,
};
const ADMIN: CaseAccount = { ...CUSTOMER, isAdmin: true };

const SHORT_SCRIPT = "กาแฟดริปแก้วนี้ขมไปไหมคะ\nลองพักน้ำเดือดสักสามสิบวินาที\nแล้วค่อยเทช้าๆ";
/** About 45 seconds, so that AutoMix plans more than one AI picture. */
const LONG_SCRIPT = Array.from({ length: 6 }, () => SHORT_SCRIPT).join("\n")
  + "\nแกะกล่องของดีบนโต๊ะทำงาน แกะไวในไม่ถึง 2 นาที จัดเสร็จ โต๊ะโล่งขึ้นทันที";

const PAID_PROVIDERS = ["video", "pexels-photo", "pixabay-photo", "kie-ai"];

/** A whole draft, the way the editor stores it, with the script typed in. */
function draft(overrides: Json = {}): Json {
  return {
    ...EDITOR_DEFAULT_DRAFT,
    autoMixProviders: [...EDITOR_DEFAULT_DRAFT.autoMixProviders],
    brollSource: "stock",
    script: LONG_SCRIPT,
    musicTrack: "calm-morning.mp3",
    ...overrides,
  };
}

const automix = (mixPreset: string, overrides: Json = {}) => draft({
  brollSource: "automix",
  mixPreset,
  autoMixProviders: PAID_PROVIDERS,
  ...overrides,
});

const upload = (overrides: Json = {}) => draft({
  mode: "upload",
  narrativeSourceKind: "upload-transcript",
  script: "",
  clipUrl: "/uploads/clip-1.mp4",
  clipDurationSec: 63.4,
  ...overrides,
});

const presenter = (overrides: Json = {}) => draft({
  useAvatar: true,
  avatarId: "avatar-1",
  avatarEngine: "avatar_iv",
  ...overrides,
});

const FOOTAGE = [
  { src: "/uploads/a.mp4", start: 0, end: 6.2, keepClipAudio: true },
  { src: "/uploads/b.mp4", start: 6.2, end: 18.7, keepClipAudio: true },
];
const MOMENTS = [
  { text: "ถึงแล้ว", startMs: 0, endMs: 1_800, tag: "hook" },
  { text: "วิวดีมาก", startMs: 6_200, endMs: 8_000 },
];
const OVERLAYS = [{ kind: "sticker", src: "/stickers/star.png", startSec: 1, endSec: 2.5 }];

const WINDOW_OVERRIDES = {
  "12": { motionTemplate: { templateId: "doodle.step-checklist", title: "สามขั้น" }, itemSlug: "motion-steps", version: "1.0.0" },
  "3": { motionTemplate: { templateId: "doodle.hook-character" } },
};

type CaseOptions = Partial<Omit<RequestCase, "name" | "draft" | "account">> & { account?: Partial<CaseAccount> };

function request(name: string, stored: Json, options: CaseOptions = {}): RequestCase {
  const { account, ...rest } = options;
  return { stored: true, ...rest, name, draft: stored, account: { ...CUSTOMER, ...account } };
}

const CASES: RequestCase[] = [
  // Pictures
  request("stock", draft()),
  request("stock, short script, minutes confirmed", draft({ script: SHORT_SCRIPT }), { confirmedMeteredMinutes: 1 }),
  request("stock, admin", draft(), { account: ADMIN }),
  request("automix free", automix("free")),
  request("automix recommended", automix("recommended")),
  request("automix full", automix("full")),
  request("automix full, 12 pictures", automix("full", { targetClipCount: 12 }), { confirmedMeteredMinutes: 1 }),
  request("automix, admin with a model", automix("free", { kieModel: "nano-banana-2" }), { account: ADMIN }),
  request("automix, brand account, two pictures kept from before", automix("full"), {
    account: { brandVisualAllowed: true, brandContentPreflightId: "preflight-1" },
    reusableAiSceneIndices: [0, 1, 2, 3, 4],
    reusableAiImages: 2,
  }),
  request("automix, pinned look that may use AI, nothing to keep", automix("recommended"), {
    account: { hasPersistedVisualPin: true, hasAdmittedVisualPin: true, brandContentPreflightId: "preflight-1" },
  }),
  request("AI pictures", draft({ brollSource: "kie-image", mixPreset: "recommended" })),
  request("AI pictures, 8 of them", draft({ brollSource: "kie-image", targetClipCount: 8 })),
  request("AI pictures, admin with a model", draft({ brollSource: "kie-image", kieModel: "nano-banana-2" }), { account: ADMIN }),
  request("AI video, not open yet", draft({ brollSource: "kie-video" })),
  request("no pictures", draft({ brollSource: "none" })),
  request("motion theme", draft({ motionThemeId: "doodle-explainer", motionMascot: "stickman-scarf" })),
  request("motion theme over automix", automix("recommended", { motionThemeId: "apple-bento-glass", targetClipCount: 6 })),
  request("mascot without a theme", draft({ motionMascot: "ai-bot" })),
  request("region, own windows and transition", draft({
    brollRegionPreference: "thai",
    brollTransition: "cut",
    styleCommunityWindowOverrides: WINDOW_OVERRIDES,
  })),

  // Own footage from the story director
  request("own footage, real moments", automix("recommended", {
    storyBgVideos: FOOTAGE,
    storyVoiceMode: "real-moments",
    storyMomentCaptions: MOMENTS,
    storyOverlays: OVERLAYS,
    dualTikTokExport: true,
  })),
  request("own footage, no voice mode stored", draft({ storyBgVideos: FOOTAGE })),
  request("own footage, spoken", draft({ storyBgVideos: FOOTAGE, storyVoiceMode: "tts" })),

  // Own clip
  request("upload, one clip", upload(), { confirmedMeteredMinutes: 1 }),
  request("upload, several clips, everything on", automix("full", {
    mode: "upload",
    narrativeSourceKind: "upload-transcript",
    clipUrl: "/uploads/clip-1.mp4",
    clipUrls: ["/uploads/clip-1.mp4", "/uploads/clip-2.mp4", "/uploads/clip-3.mp4"],
    clipNames: ["หนึ่ง.mp4", "สอง.mp4", "สาม.mp4"],
    clipDurationSec: 91.25,
    presenterFit: "contain",
    tighten: true,
    punchZoom: true,
    templateId: "shop-review",
    sfxMode: "subtle",
    brollTransition: "dissolve",
    brollRegionPreference: "asian",
    targetClipCount: 40,
    kieModel: "nano-banana-2",
    styleCommunityWindowOverrides: WINDOW_OVERRIDES,
  }), { confirmedMeteredMinutes: 2 }),
  request("upload, admin automix", upload({ brollSource: "automix" }), { account: ADMIN }),
  request("upload, length not known", upload({ brollSource: "automix", mixPreset: "recommended", clipDurationSec: 0, targetClipCount: 5 })),
  request("upload, AI pictures", upload({ brollSource: "kie-image", targetClipCount: 4 })),
  request("upload, motion theme", upload({ motionThemeId: "cue-step-board", motionMascot: "stickman-cap" })),
  request("upload with footage left over from the story director", upload({
    brollSource: "automix", mixPreset: "recommended", storyBgVideos: FOOTAGE, storyVoiceMode: "real-moments",
  })),

  // Presenter
  request("presenter at the start", presenter()),
  request("presenter, whole clip", presenter({ avatarMode: "full", avatarEngine: "avatar_v" })),
  request("presenter at both ends, project from before engines", (() => {
    const { avatarEngine: _engine, ...legacy } = presenter({ avatarMode: "bookend-both", avatarIntroSecs: 8, avatarTailSecs: 4 });
    return legacy;
  })()),
  request("presenter explicitly turned off", presenter({ useAvatar: false, avatarId: "" })),

  // Voice
  request("Gemini voice with a mood", draft({ geminiVoiceName: "Charon", geminiVoiceStyle: "warm" })),
  request("Gemini voice that no longer exists", draft({ geminiVoiceName: "Gone" })),
  request("ElevenLabs", draft({ voiceEngine: "elevenlabs", voiceId: "voice-1" })),
  request("ElevenLabs without a voice", draft({ voiceEngine: "elevenlabs" })),
  request("Hero Voice", draft({ voiceEngine: "omnivoice", omniVoiceId: "voice_03" })),
  request("slower", automix("full", { ttsSpeed: 0.9 }), { confirmedMeteredMinutes: 1 }),
  request("faster", automix("full", { ttsSpeed: 1.2 })),

  // Music
  request("own music", draft({ musicTrack: "user-1-abc.mp3", musicTrackKind: "user", bgmVolume: 0.3 })),
  request("no music", draft({ musicTrack: null })),
  request("no music chosen yet", draft({ musicTrack: "" })),

  // Style
  request("style from the gallery", draft({
    templateId: "comic-story",
    sfxMode: "subtle",
    brollTransition: "cut",
    punchZoom: true,
    ttsSpeed: 1.05,
    geminiVoiceStyle: "excited",
  }), { account: { hasPersistedVisualPin: true } }),
  request("brand account, words written by AI", draft({ narrativeSourceKind: "ai-script" }), {
    account: { brandVisualAllowed: true, brandContentPreflightId: "preflight-1" },
  }),

  // Drafts that are not whole
  request("draft with only a script", { script: SHORT_SCRIPT }),
  request("draft with only a clip", { mode: "upload", clipUrl: "/uploads/clip-1.mp4" }),
  request("draft with values the editor does not know", draft({
    projectTitle: "",
    voiceEngine: "other",
    geminiVoiceName: "  ",
    geminiVoiceStyle: "angry",
    clipDurationSec: -4,
    clipUrls: ["/uploads/clip-1.mp4"],
    presenterFit: "stretch",
    tighten: "yes",
    punchZoom: 1,
    ttsSpeed: 3,
    templateId: "politics",
    sfxMode: "loud",
    brollTransition: "wipe",
    motionThemeId: "gone",
    motionMascot: "gone",
    storyBgVideos: [],
    storyVoiceMode: "sung",
    storyMomentCaptions: "none",
    storyOverlays: null,
    dualTikTokExport: "yes",
    styleCommunityWindowOverrides: { first: {}, "2": { motionTemplate: { archetypeId: "gone" } } },
  })),
  request("draft with a speed of three decimals and more", draft({ ttsSpeed: 1.10049 })),
  request("project that is not on the server yet", draft(), {
    stored: false,
    account: { brandVisualAllowed: true, brandContentPreflightId: "preflight-1" },
  }),
];

/** Everything an editor request can carry besides the key. A case must exist for each of them. */
const EVERY_KEY = [
  "projectId", "narrativeSourceKind", "contentPreflightId", "mode", "script", "clipUrl", "clipUrls", "presenterFit",
  "tighten", "ttsSpeed", "punchZoom", "templateId", "sfxMode", "brollTransition", "confirmedMeteredMinutes",
  "voiceProvider", "geminiVoiceName", "geminiVoiceStyle", "voiceId", "omniVoiceId", "bgmFile", "bgmVolume", "stockSource",
  "storyBgVideos", "storyVoiceMode", "storyMomentCaptions", "storyOverlays", "dualTikTokExport", "motionThemeId",
  "motionMascot", "styleCommunityWindowOverrides", "avatarMode", "avatarId", "avatarEngine", "avatarIntroSecs",
  "avatarTailSecs", "targetClipCount", "brollRegionPreference", "imageEngine", "imageModel", "kieModel",
  "autoMixProviders", "autoMixWeights", "maxAiImages", "subtitleMode", "subtitlePosition",
];

/** The posted text without the key, which is new for every press. */
function withoutKey(captured: CapturedCreateRequest, name: string): string {
  const key = captured.body.idempotencyKey;
  assert.match(String(key), /^editor-v2-create-[0-9a-f-]{36}$/, `${name}: the request carries a key`);
  const start = `{"idempotencyKey":${JSON.stringify(key)},`;
  assert.ok(captured.text.startsWith(start), `${name}: the key comes first`);
  return `{${captured.text.slice(start.length)}`;
}

/** Keys that are in the object but not in the text, because their value is undefined. */
function undefinedKeys(body: Json): string[] {
  return Object.keys(body).filter((key) => body[key] === undefined);
}

type RecordedRequest = { asked?: string[]; undefinedKeys?: string[]; body: Json };

async function pressCreate(input: RequestCase): Promise<{ recorded: RecordedRequest; text: string }> {
  const { isAdmin, brandVisualAllowed, hasPersistedVisualPin, hasAdmittedVisualPin, brandContentPreflightId } = input.account;
  const opened = await openStoredProject({
    project: { id: PROJECT_ID, draft: input.draft, hasPersistedVisualPin, hasAdmittedVisualPin },
    me: { id: "account-1", role: isAdmin ? "ADMIN" : "USER", internalAiTester: isAdmin, brandVisualAllowed },
    contentPreflightId: brandContentPreflightId,
  });
  const captured = await captureCreateRequest(
    input.stored ? opened : { ...opened, projectId: null },
    { confirmedMeteredMinutes: input.confirmedMeteredMinutes, reusableAiSceneIndices: input.reusableAiSceneIndices },
  );
  const text = withoutKey(captured, input.name);
  const missing = undefinedKeys(captured.body);
  const body = JSON.parse(text) as Json;
  assert.equal(JSON.stringify(body), text, `${input.name}: the fixture can hold this request without changing it`);
  return {
    text,
    recorded: {
      ...(captured.asked.length > 0 ? { asked: captured.asked } : {}),
      ...(missing.length > 0 ? { undefinedKeys: missing } : {}),
      body,
    },
  };
}

/** The same request without any hook. The key gets a fixed value and is taken off again. */
function buildFromDraft(input: RequestCase): { text: string; body: Json } {
  const { hasAdmittedVisualPin: _onlyTheHookAsks, ...account } = input.account;
  const before = JSON.stringify(input.draft);
  const body = buildCreateJobBody(createJobInputFromDraft(input.draft, {
    ...account,
    idempotencyKey: "fixed-key",
    projectId: input.stored ? PROJECT_ID : null,
    confirmedMeteredMinutes: input.confirmedMeteredMinutes,
    reusableAiImages: input.reusableAiImages,
  }));
  assert.equal(JSON.stringify(input.draft), before, `${input.name}: the stored draft is only read`);
  const start = '{"idempotencyKey":"fixed-key",';
  const text = JSON.stringify(body);
  assert.ok(text.startsWith(start), `${input.name}: the key comes first`);
  return { text: `{${text.slice(start.length)}`, body };
}

/** `createTile` says that the Create page made the project. It adds one field to the request, nothing else. */
async function verifyCreateTile(): Promise<void> {
  assert.deepEqual([...CREATE_TILES], [
    "unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic",
    "news", "doodle", "compare", "tips", "last",
  ]);
  const byName = (name: string) => {
    const found = CASES.find((input) => input.name === name);
    assert.ok(found, `case ${name}`);
    return found;
  };
  const withTile = (input: RequestCase, createTile: unknown): RequestCase => ({ ...input, draft: { ...input.draft, createTile } });
  const plain = [byName("automix recommended"), byName("upload, one clip")];

  for (const input of plain) {
    const without = buildFromDraft(input);
    assert.equal(Object.hasOwn(without.body, "startedFrom"), false, `${input.name}: no tile, no startedFrom`);
    for (const tile of CREATE_TILES) {
      const { text } = buildFromDraft(withTile(input, tile));
      assert.equal(text, `${without.text.slice(0, -1)},"startedFrom":"create"}`, `${input.name}, tile ${tile}`);
    }
    for (const unknown of ["", "gone", "Unboxing", " last", true, 1, null, ["last"], { id: "last" }]) {
      const { text, body } = buildFromDraft(withTile(input, unknown));
      assert.equal(text, without.text, `${input.name}: ${JSON.stringify(unknown)} is not a tile`);
      assert.equal(Object.hasOwn(body, "startedFrom"), false);
    }
    // The editor reads the same mark from the project it has open.
    const fromEditor = await pressCreate(withTile(input, "unboxing"));
    assert.equal(fromEditor.text, buildFromDraft(withTile(input, "unboxing")).text, `${input.name}: editor and builder agree`);
    assert.equal(fromEditor.recorded.body.startedFrom, "create");
    assert.equal((await pressCreate(withTile(input, "gone"))).text, without.text, `${input.name}: the editor drops an unknown tile`);
  }
}

async function verifyPresetTiming(): Promise<void> {
  for (const [source, cardLen, fontSize] of [[draft, "2", 64], [upload, "3", 60]] as const) {
    const preset = { ...motionThemeDefaultSubtitlePreset("cue-step-board"), cardLen, fontSize };
    const input = request("saved clip preset", source({ brandSubtitleDefault: { ...preset, extra: true } }));
    const built = buildFromDraft(input);
    assert.deepEqual(built.body.subtitlePreset, preset, "keep the timing and design, drop unknown keys");
    assert.equal("subtitleMode" in built.body || "subtitlePosition" in built.body, false);
    assert.equal((await pressCreate(input)).text, built.text, "editor and stored project agree on preview groups");
    const invalid = request("invalid preset", source({ brandSubtitleDefault: { ...preset, cardLen: "8" } }));
    assert.equal(buildFromDraft(invalid).text, buildFromDraft(request("legacy", source())).text);
    const motion = request("clip with motion art", source({ motionThemeId: "apple-bento-glass", brandSubtitleDefault: preset }));
    assert.deepEqual(buildFromDraft(motion).body.subtitlePreset, preset);
    const story = request("story", source({ storyBgVideos: FOOTAGE, brandSubtitleDefault: preset }));
    assert.equal("subtitlePreset" in buildFromDraft(story).body, false);
  }
}

/** The builder runs on the server, on the Create page and on the waiting page, so nothing it loads may
 *  belong to one of them. `tsc` does not see that; this follows the real imports. */
function verifyBuilderRunsAnywhere(): void {
  const seen = new Set<string>();
  const outside = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ES2022);
    for (const statement of source.statements) {
      if (ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)) {
        assert.doesNotMatch(statement.expression.text, /^use (client|server)$/, `${file} runs in both places`);
      }
      const from = ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly
        || ts.isExportDeclaration(statement) && !statement.isTypeOnly
        ? statement.moduleSpecifier
        : undefined;
      if (!from || !ts.isStringLiteral(from)) continue;
      const base = from.text.startsWith("@/")
        ? path.join("src", from.text.slice(2))
        : from.text.startsWith(".") ? path.join(path.dirname(file), from.text) : null;
      const target = base && [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find((candidate) => existsSync(candidate));
      if (target) visit(target);
      else outside.add(`${from.text} (from ${file})`);
    }
  };
  visit(BUILDER);
  assert.deepEqual([...outside], [], "the builder needs no React, no package and no server module");
  assert.ok(seen.size > 5, "the imports were followed");
}

async function main(): Promise<void> {
  assert.equal(new Set(CASES.map(({ name }) => name)).size, CASES.length, "every case has its own name");

  if (process.argv.includes("--record")) {
    const recorded: Record<string, RecordedRequest> = {};
    for (const input of CASES) recorded[input.name] = (await pressCreate(input)).recorded;
    writeFileSync(FIXTURE, `${JSON.stringify(recorded, null, 2)}\n`);
    console.log(`verify-create-job-body: recorded ${CASES.length} requests in ${FIXTURE}`);
    return;
  }

  assert.ok(existsSync(FIXTURE), `${FIXTURE} is there`);
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, RecordedRequest>;
  assert.deepEqual(Object.keys(fixture), CASES.map(({ name }) => name), "the fixture holds exactly these cases");

  assert.deepEqual(
    [...new Set(Object.values(fixture).flatMap(({ body }) => Object.keys(body)))].sort(),
    [...EVERY_KEY].sort(),
    "the cases together use every field a request can carry",
  );

  for (const input of CASES) {
    const expected = fixture[input.name];
    const { recorded, text } = await pressCreate(input);
    assert.equal(text, JSON.stringify(expected.body), `${input.name}: the editor posts what it posted before`);
    assert.deepEqual(recorded, expected, `${input.name}: same questions first, same absent and undefined keys`);

    const built = buildFromDraft(input);
    assert.equal(built.text, text, `${input.name}: the stored draft alone gives the same request`);
    assert.deepEqual(undefinedKeys(built.body), expected.undefinedKeys ?? [], `${input.name}: and the same undefined keys`);
  }
  await verifyCreateTile();
  await verifyPresetTiming();
  verifyBuilderRunsAnywhere();
  console.log(`verify-create-job-body: PASS ${CASES.length} requests, byte for byte, from the editor and from the stored draft`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
