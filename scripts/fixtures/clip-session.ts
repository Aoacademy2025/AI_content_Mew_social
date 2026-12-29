/**
 * Sample clips for the finished-clip page and the edit page: one exported function per state of the tables in
 * `docs/plans/2026-12-24-finished-clip-and-edit-pages.md`, and `CLIP_SAMPLES` with all of them for a check that loops.
 * Plain data without a server. Setters do nothing. Pictures, clips and words are the examples of the Create page.
 *
 * Two things differ from a real clip: `tenMinutes` is longer than the little film behind it, so the player stops at the
 * end of that film; and the subtitles of a sample are cut at spaces, not at words.
 */
import type {
  ClipLatestFile, ClipPicture, ClipRow, ClipSession, ClipWindow, ClipWords,
} from "../../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import { SUBTITLE_DRAFT_RESTORE_COPY } from "../../src/app/(dashboard)/video-editor/_v2/subtitle-draft-storage";
import { DEFAULT_V2_SUB, type V2Caption } from "../../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import type { ClipFile, ClipHistory } from "../../src/components/clip/clip-props";
import { CREATE_EXAMPLES, type CreateExampleTile } from "../../src/lib/create-page";
import { HERO_AI_IMAGE_CREDITS } from "../../src/lib/credit-costs";
import { DEFAULT_EDITOR_LAYER_VISIBILITY } from "../../src/lib/editor-layer-visibility";
import type { FirstClipConvertDecision } from "../../src/lib/first-clip-convert";
import { autoHeadlineHookDurationMs } from "../../src/lib/headline-hook";
import { audioDurationLimitViolation } from "../../src/lib/plan-limits";

export type ClipSample = {
  /** The page this state belongs to. */
  page: "finished" | "edit" | "both";
  session: ClipSession;
  file: ClipFile;
};

const nothing = () => {};
/** Always in the future, and always "26 ธ.ค." on the page. */
const KEPT_UNTIL = "2099-12-26T05:00:00.000Z";
const TILES = Object.keys(CREATE_EXAMPLES) as CreateExampleTile[];
const FILM = "/create/doodle/small.mp4";
const FILM_MS = 18_700;

// ── Time line ──────────────────────────────────────────────────────────────

type Line = {
  text: string;
  ms: number;
  /** Null: the presenter, or uploaded footage. */
  picture: ClipPicture | null;
};

/** Every second one is a moving picture, as stock pictures are. */
const pictureOf = (place: number): ClipPicture => {
  const still = place % 2 === 0;
  return { src: `/create/${TILES[place % TILES.length]}/small.${still ? "jpg" : "mp4"}`, still };
};

/** The words cut at their spaces, each card as long as it has letters. */
function cardsOf(text: string, startMs: number, endMs: number): V2Caption[] {
  const parts = text.split(" ").filter(Boolean);
  const letters = parts.join("").length;
  let said = 0;
  return parts.map((part) => {
    const from = startMs + Math.round((endMs - startMs) * said / letters);
    said += part.length;
    return { text: part, startMs: from, endMs: startMs + Math.round((endMs - startMs) * said / letters) };
  });
}

type Timeline = Pick<
  ClipSession,
  "rows" | "windows" | "captions" | "overrides" | "shown" | "durationMs" | "presenterSpans"
> & { previewConfig: Record<string, unknown> };

function timeline(lines: Line[]): Timeline {
  const rows: ClipRow[] = [];
  const windows: ClipWindow[] = [];
  const captions: V2Caption[] = [];
  const presenterSpans: ClipSession["presenterSpans"] = [];
  let at = 0;
  lines.forEach(({ text, ms, picture }, index) => {
    const span = { startMs: at, endMs: at + ms };
    at += ms;
    const cards = cardsOf(text, span.startMs, span.endMs);
    const keyword = picture ? text.split(" ")[0] || null : null;
    rows.push({
      ...span, index, text, picture, keyword,
      windowIndex: picture ? windows.length : null,
      captionIndexes: cards.map((_, card) => captions.length + card),
      waits: false,
    });
    captions.push(...cards);
    if (picture) windows.push({ ...span, index: windows.length, picture, keyword, enabled: true, edit: null, first: { state: "shown" } });
    else presenterSpans.push(span);
  });
  const words: ClipWords = { captions, overrides: {} };
  return {
    rows, windows, ...words, shown: words, durationMs: at, presenterSpans,
    previewConfig: {
      brollTransition: "cut",
      bgVideos: windows.map(({ picture, startMs, endMs, keyword }) => ({
        src: picture?.src, start: startMs / 1_000, end: endMs / 1_000, keyword,
      })),
    },
  };
}

const scriptOf = (tile: CreateExampleTile) => CREATE_EXAMPLES[tile].script.split("\n");
/** Six rows, exactly as long as the film. */
const usual = (): Line[] => {
  const lines = scriptOf("doodle");
  const ms = Math.floor(FILM_MS / lines.length / 100) * 100;
  return lines.map((text, place) => ({ text, ms: place ? ms : FILM_MS - ms * (lines.length - 1), picture: pictureOf(place) }));
};

// ── The clip and its file ──────────────────────────────────────────────────

/** A finished clip without a file, everything allowed, nothing waiting. `over` replaces whole fields. */
export function sampleSession(over: Partial<ClipSession> = {}, lines: Line[] = usual()): ClipSession {
  const { previewConfig, ...time } = timeline(lines);
  const look: ClipSession["look"] = { ...DEFAULT_V2_SUB, preset: "box-rounded", effect: "fade", fontSize: 86 };
  return {
    projectId: "sample-clip",
    accountId: "sample-account",
    status: "ready",
    name: CREATE_EXAMPLES.doodle.name,
    setName: nothing,
    baseJobId: "sample-base-job",
    uploaded: false,
    media: { status: "available", expiresAt: KEPT_UNTIL },
    reload: nothing,

    player: {
      videoRef: { current: null },
      previewVideoUrl: FILM,
      previewConfig,
      timeMs: 0,
      setTimeMs: nothing,
      playing: false,
      setPlaying: nothing,
      previewMuted: true,
      togglePreviewMute: nothing,
      onPreviewVideoVolumeChange: nothing,
      syncPreviewVideoAudio: nothing,
      brollTransitionDefault: "cut",
      layerVisibility: { ...DEFAULT_EDITOR_LAYER_VISIBILITY, logo: true },
      plannedStatCards: [],
      subtitleSuppressionEndMs: 0,
      onVideoError: nothing,
    },
    ...time,
    setWords: nothing,
    cardLen: "sentence",
    tailHoldMs: 0,
    setPicture: () => true,
    setWindowEdits: nothing,
    moveJoint: () => null,

    look,
    madeLook: look,
    setLook: nothing,
    headline: {
      enabled: true,
      headline: lines[0]?.text ?? "",
      durationMs: autoHeadlineHookDurationMs(time.durationMs),
      preset: "viral",
      topPercent: 18,
    },
    setHeadline: nothing,
    logo: null,
    setLogo: nothing,
    logoFile: { asset: null, loading: false, saving: false, error: null, upload: async () => true },
    music: { value: { track: "/music/sample.mp3", volume: .12, ducking: true }, changed: false, baseHasMusic: true },
    setMusic: nothing,

    save: "saved",
    offline: false,
    saveNow: async () => true,
    draftRevision: null,
    agentChanges: null,

    subtitleNote: null,
    restore: null,
    detailedEdits: null,
    expiringGrant: null,

    rights: {
      pictures: true, logo: true, ownFile: true, music: true,
      aiPicture: { price: HERO_AI_IMAGE_CREDITS, balance: 40, allowanceLeft: null },
    },
    setAiPictureLeft: nothing,
    pictureSearch: { brollRegionPreference: "auto", stockMood: null },

    latestFile: null,
    changes: 0,
    puttingPicturesIn: false,
    thenMakeFile: false,
    setThenMakeFile: nothing,
    afterPicturesAreIn: nothing,
    exportNow: async () => ({ ok: true, jobId: "sample-file-job", reused: false }),
    ...over,
  };
}

const fileJob = (over: Partial<ClipLatestFile> = {}): ClipLatestFile => ({
  jobId: "sample-file-job", state: "ready", percent: null, videoId: "sample-video", videoUrl: FILM, tiktokSoundVideoUrl: null,
  errorCode: null, message: null, expiresAt: KEPT_UNTIL, ...over,
});
const beingMade = (percent: number | null) => fileJob({ state: "making", percent, videoId: null, videoUrl: null, expiresAt: null });
const notMade = (errorCode: string | null, message: string | null) =>
  fileJob({ state: "failed", videoId: null, videoUrl: null, expiresAt: null, errorCode, message });

/** What `useClipFile` answers in a state. */
export const sampleFile = (state: ClipFile["state"], over: Partial<ClipFile> = {}): ClipFile => ({
  state, percent: null, message: null, rowIndex: null, handedOver: state === "started",
  press: nothing, again: state === "started" ? nothing : null, share: null, tiktokSound: null,
  schedulePost: state === "started" ? nothing : null, ...over,
});

/** The steps of a visit in which nothing was changed. */
export const sampleHistory = (over: Partial<ClipHistory> = {}): ClipHistory => ({
  edits: {
    setRowText: nothing, setPicture: () => true, moveJoint: () => null, setLook: nothing, setHeadline: nothing,
    setLogo: nothing, uploadLogo: async () => true, setMusic: nothing,
  },
  canUndo: false,
  undo: nothing,
  ...over,
});

const sample = (
  page: ClipSample["page"], session: Partial<ClipSession> = {}, file: ClipFile = sampleFile("ready"), lines?: Line[],
): ClipSample => ({ page, session: sampleSession(session, lines), file });

/** One picture replaced, not in the clip yet. */
function withPicture(session: ClipSession, windowIndex: number, first?: ClipWindow["first"]): ClipSession {
  const before = session.windows[windowIndex].picture;
  const picture: ClipPicture = { src: "/create/coffee-comic/small.mp4", still: false };
  return {
    ...session,
    windows: session.windows.map((item) => item.index !== windowIndex ? item : {
      ...item, picture, keyword: "กาแฟ", first: first ?? (before ? { state: "there", picture: before } : { state: "gone" }),
      edit: { src: picture.src, kind: "stock", keyword: "กาแฟ", clipDuration: 6.9 },
    }),
    rows: session.rows.map((row) => row.windowIndex !== windowIndex ? row : { ...row, picture, keyword: "กาแฟ", waits: true }),
    changes: 1,
    draftRevision: 3,
  };
}

// ── What a press on ดาวน์โหลดคลิป does ─────────────────────────────────────

export const ready = () => sample("both");
export const picturesFirst = (): ClipSample => ({
  page: "both",
  session: { ...withPicture(sampleSession(), 2), puttingPicturesIn: true, thenMakeFile: true },
  file: sampleFile("pictures"),
});
export const makingFile = () => sample("both", { latestFile: beingMade(40) }, sampleFile("making", { percent: 40 }));
export const makingFileNoNumber = () => sample("both", { latestFile: beingMade(null) }, sampleFile("making"));
export const started = () => sample("both", { latestFile: fileJob() }, sampleFile("started"));
/** A phone that can share, and a job that has the file for TikTok's own sounds. */
export const startedWithAllLinks = () => sample(
  "both", { latestFile: fileJob({ tiktokSoundVideoUrl: FILM }) }, sampleFile("started", { share: nothing, tiktokSound: nothing }),
);
/** Something was changed after the file: the button asks for a new one, the offer stays. */
export const changedAfterFile = () => sample("edit", { latestFile: fileJob(), changes: 1 }, sampleFile("ready", { handedOver: true }));
export const failed = () => sample("both", { latestFile: notMade(null, null) }, sampleFile("failed"));
export const changedElsewhere = () => sample("both", { draftRevision: 8 }, sampleFile("changed_elsewhere"));
export const emptyRow = (): ClipSample => {
  const lines = usual();
  lines[3] = { ...lines[3], text: "" };
  return sample("both", { changes: 1, draftRevision: 3 }, sampleFile("empty_row", { rowIndex: 3 }), lines);
};
export const threeAtOnce = () => sample("both", {}, sampleFile("too_many"));
export const notInPlan = () => {
  const message = audioDurationLimitViolation(11 * 60_000, "FREE")?.message ?? null;
  return sample("both", { latestFile: notMade("duration_exceeded", message) }, sampleFile("not_in_plan", { message }));
};
/** Any other refusal, with a sentence of the server. */
export const refused = () => sample("both", {}, sampleFile("refused", { message: "ไม่พบวิดีโอต้นฉบับ" }));

// ── The finished-clip page ─────────────────────────────────────────────────

const NOTHING_THERE: Partial<ClipSession> = {
  baseJobId: null, media: null, rows: [], windows: [], captions: [], shown: { captions: [], overrides: {} }, durationMs: 0,
};
const noClip = (over: Partial<ClipSession>, file = sampleFile("none"), page: ClipSample["page"] = "finished"): ClipSample => {
  const session = sampleSession({ ...NOTHING_THERE, ...over });
  return { page, file, session: { ...session, player: { ...session.player, previewVideoUrl: "", previewConfig: null } } };
};
const EXPIRED: ClipSession["media"] = { status: "expired", expiredAt: "2026-12-01T05:00:00.000Z", canRerender: true };

export const loading = () => noClip({ status: "loading", name: "" }, undefined, "both");
export const onlyTheFile = (): ClipSample => {
  const { page, session } = noClip({ status: "file_only", media: EXPIRED, latestFile: fileJob(), durationMs: FILM_MS });
  return { page, file: sampleFile("ready"), session: { ...session, player: { ...session.player, previewVideoUrl: FILM } } };
};
export const gone = () => noClip({ status: "gone", media: EXPIRED });
export const goneOwnUpload = () => noClip({ status: "gone", media: EXPIRED, uploaded: true });
export const notFound = () => noClip({ status: "not_found", name: "" });
export const couldNotLoad = () => noClip({ status: "load_failed", name: "", offline: true });
export const subtitleNote = () => sample("both", {
  subtitleNote: "คลิปส่งออกได้แล้ว — ซับบางช่วงยังใช้เวลาโดยประมาณ กรุณาดูตัวอย่างและตรวจซับกับเสียงก่อนดาวน์โหลด",
});
export const newerSubtitlesHere = () => sample("both", {
  restore: { ...SUBTITLE_DRAFT_RESTORE_COPY, restore: nothing, discard: nothing },
});
export const planRunsOut = () => sample("both", { expiringGrant: { plan: "PRO", expiresAt: KEPT_UNTIL, daysLeft: 3 } });

// ── The edit page ──────────────────────────────────────────────────────────

/** The rows are there, the clip is not. */
export const loadingWithRows = (): ClipSample => {
  const session = sampleSession({ status: "loading" });
  return {
    page: "edit", file: sampleFile("none"),
    session: { ...session, player: { ...session.player, previewVideoUrl: "", previewConfig: null } },
  };
};
export const saving = () => sample("edit", { save: "saving", changes: 1, draftRevision: 3 });
export const offline = () => sample("edit", { save: "unsaved", offline: true, changes: 1, draftRevision: 3 });
/** Found again after a reload: the pictures are put in, and no file was asked for. */
export const puttingPicturesIn = (): ClipSample => ({
  page: "edit", session: { ...withPicture(sampleSession(), 2), puttingPicturesIn: true }, file: sampleFile("pictures"),
});
/** Somebody else's newer version is on screen, this browser still has its own. */
export const savingRefused = () => sample("edit", {
  draftRevision: 8, restore: { ...SUBTITLE_DRAFT_RESTORE_COPY, restore: nothing, discard: nothing },
});
export const pictureWaits = (): ClipSample => ({ page: "both", session: withPicture(sampleSession(), 2), file: sampleFile("ready") });
export const firstPictureGone = (): ClipSample => ({
  page: "edit", session: withPicture(sampleSession(), 2, { state: "gone" }), file: sampleFile("ready"),
});
/** The joint between the first two pictures stands half a second later. */
export const movedJoint = (): ClipSample => {
  const session = sampleSession({ changes: 1, draftRevision: 3 });
  const joint = session.windows[0].endMs + 500;
  const move = <T extends { startMs: number; endMs: number }>(item: T, place: number): T =>
    place === 0 ? { ...item, endMs: joint } : place === 1 ? { ...item, startMs: joint } : item;
  return {
    page: "edit",
    file: sampleFile("ready"),
    session: {
      ...session,
      windows: session.windows.map(move).map((item, place) => place > 1 ? item : {
        ...item, edit: { startSec: item.startMs / 1_000, endSec: item.endMs / 1_000 },
      }),
      rows: session.rows.map(move).map((row, place) => place > 1 ? row : { ...row, waits: true }),
    },
  };
};
export const agentChangedRows = (): ClipSample => {
  const session = withPicture(sampleSession(), 1);
  const { startMs, endMs } = session.rows[4];
  return { page: "edit", file: sampleFile("ready"), session: {
    ...session, changes: 0, agentChanges: { windows: [1], text: [{ startMs, endMs }], other: ["music"] },
  } };
};
/** The headline, the music and the look, and no row. */
export const agentChangedOther = () => sample("edit", {
  draftRevision: 3, agentChanges: { windows: [], text: [], other: ["headline", "music", "look"] },
});

// ── Kinds of clips and accounts ────────────────────────────────────────────

/** The presenter opens and closes the clip. */
export const presenter = () => {
  const lines = usual();
  return sample("both", {}, undefined, lines.map((line, place) =>
    place === 0 || place === lines.length - 1 ? { ...line, picture: null } : line));
};
/** The person's own film, without pictures over it. Its voice is in the film, so the music stays. */
export const ownUpload = () => sample("both", {
  uploaded: true,
  music: { value: { track: null, volume: .12, ducking: true }, changed: false, baseHasMusic: false },
  rights: { ...sampleSession().rights, music: false, aiPicture: null },
}, undefined, usual().map((line) => ({ ...line, picture: null })));
export const withLogo = () => sample("both", {
  logo: { enabled: true, assetId: "sample-logo", position: "top-right", sizePct: 18, opacity: .9 },
  logoFile: {
    asset: { id: "sample-logo", displayName: "logo", mimeType: "image/webp", sizeBytes: 4_000, width: 400, height: 400, imageUrl: "/logo.svg" },
    loading: false, saving: false, error: null, upload: async () => true,
  },
});
/** Subtitles, size and loudness that are none of the choices, and no headline. */
export const otherSettings = () => {
  const look: ClipSession["look"] = { ...DEFAULT_V2_SUB, preset: "beast", fontSize: 94 };
  const { headline } = sampleSession();
  return sample("edit", {
    look, madeLook: look, headline: { ...headline, enabled: false },
    music: { value: { track: "/music/sample.mp3", volume: .18, ducking: true }, changed: false, baseHasMusic: true },
  });
};
export const noWordsInRow = () => sample("both", {}, undefined, usual().map((line, place) => place === 4 ? { ...line, text: "" } : line));
export const longName = () => sample("both", { name: scriptOf("compare").join(" ").slice(0, 80) });

const withRights = (rights: Partial<ClipSession["rights"]>) => sample("edit", { rights: { ...sampleSession().rights, ...rights } });
const aiPicture = (over: Partial<NonNullable<ClipSession["rights"]["aiPicture"]>>) =>
  ({ price: HERO_AI_IMAGE_CREDITS, balance: 0, allowanceLeft: null, ...over });
export const trial = () => withRights({ aiPicture: aiPicture({ allowanceLeft: 5 }) });
export const free = () => withRights({ logo: false, ownFile: false, aiPicture: aiPicture({}) });
export const noCredits = () => withRights({ aiPicture: aiPicture({ balance: HERO_AI_IMAGE_CREDITS - 1 }) });
export const noAiPicture = () => withRights({ aiPicture: null });
export const picturesFixed = () => withRights({ pictures: false });
/** 150 rows of four seconds. */
export const tenMinutes = () => {
  const words = TILES.flatMap(scriptOf);
  return sample("both", {}, undefined, Array.from({ length: 150 }, (_, place) => ({
    text: words[place % words.length], ms: 4_000, picture: pictureOf(place),
  })));
};

/** Every sample by its name. A function, so no check can change the data of the next one. */
export const CLIP_SAMPLES = {
  ready, picturesFirst, makingFile, makingFileNoNumber, started, startedWithAllLinks, changedAfterFile, failed, changedElsewhere,
  emptyRow, threeAtOnce, notInPlan, refused,
  loading, onlyTheFile, gone, goneOwnUpload, notFound, couldNotLoad, subtitleNote, newerSubtitlesHere, planRunsOut,
  loadingWithRows, saving, offline, puttingPicturesIn, savingRefused, pictureWaits, firstPictureGone, movedJoint, agentChangedRows,
  agentChangedOther,
  presenter, ownUpload, withLogo, otherSettings, noWordsInRow, longName, trial, free, noCredits, noAiPicture, picturesFixed, tenMinutes,
} satisfies Record<string, () => ClipSample>;
export type ClipSampleName = keyof typeof CLIP_SAMPLES;

/** The samples of one page, those of both pages included. */
export const samplesOf = (page: "finished" | "edit") =>
  (Object.entries(CLIP_SAMPLES) as [ClipSampleName, () => ClipSample][])
    .filter(([, make]) => [page, "both"].includes(make().page));

// ── The offer strip ────────────────────────────────────────────────────────

/** Answers of `GET /api/convert/first-clip`. The numbers are examples, never the real price or the real seats. */
export const SAMPLE_OFFERS = {
  founding: {
    show: true, monthlyPriceThb: 500, annualListThb: 5_000, annualMonthlyThb: 417,
    benefits: { storageDays: 7, minutesPerMonth: 80, monthlyCredits: 100 },
    founding: { active: true, remaining: 12, total: 100, percentOff: 50, annualPriceThb: 2_500, annualMonthlyThb: 208 },
  },
  usual: {
    show: true, monthlyPriceThb: 500, annualListThb: 5_000, annualMonthlyThb: 417,
    benefits: { storageDays: 7, minutesPerMonth: 80, monthlyCredits: 100 }, founding: null,
  },
  none: { show: false, reason: "recurring_payer" },
} satisfies Record<string, FirstClipConvertDecision>;
