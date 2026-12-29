/**
 * Sample clips for the detailed editor (`docs/plans/2026-12-29-timeline-editor.md`): `TIMELINE_SAMPLES` has every state
 * a part must be able to show, and `openTimeline(name)` gives the `TimelineEditorModel` of one, alive:
 *
 *   const { model, session } = openTimeline("chosenCaption").now();
 *
 * What is pressed, dragged or typed changes the sample as it changes the real clip, only simpler: one history, one step
 * for a drag, reasons for what is off limits. So a part can be tried without the real session. No server and no file:
 * whatever needs one (a picture search, saving a look, making the file) does nothing or stands still until the check
 * moves it on (`change`). The clips themselves are those of `clip-session.ts`.
 *
 * The rules of the real page are the work of task 3 and are checked there. Do not copy them from here.
 */
import type {
  CommandPreview, PanelWish, PictureInClip, PictureSettings, TimelineCommand, TimelineCommandId, TimelineEditorModel, TimelineExportState, TimelineMove,
  TimelineNotice, TimelineRowId, TimelineRows, TimelineSelection, TimelineTab,
} from "../../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { commandPointer, hasMusic, TIMELINE } from "../../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { PICTURE_KEYS } from "../../src/app/(dashboard)/video-editor/_v2/pending-edit-view";
import type { ClipPicture, ClipSession, ClipSpan, ClipWindow } from "../../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import {
  mergeCaptionWithNext, splitCaption, type V2Caption, type V2CardLen, type V2CardOverrides, type V2SubConfig,
} from "../../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { backgroundMusicTrackFilename, speechSegments, type BackgroundMusicEdit } from "../../src/lib/background-music";
import { moveBrollBoundary } from "../../src/lib/broll-timeline-boundary";
import { avatarLayerUnavailableReason } from "../../src/lib/editor-layer-visibility";
import {
  autoHeadlineHookDurationMs, clampHeadlineHookDurationMs, headlineHookOffsetPercent, type HeadlineHookConfig,
} from "../../src/lib/headline-hook";
import type { LogoOverlayConfig } from "../../src/lib/logo-overlay";
import { activeStylePacks, stylePackSubtitlePreset, type ActiveStylePackId } from "../../src/lib/style-pack-catalog";
import { loanwordSpans } from "../../src/lib/thai-loanwords";
import { CLIP_SAMPLES, type ClipSampleName } from "./clip-session";

// ── What a sample is made of ───────────────────────────────────────────────

/** Everything that undo brings back. */
export type SampleClip = {
  captions: V2Caption[];
  /** One for each caption, in their order. */
  captionIds: string[];
  overrides: V2CardOverrides;
  windows: ClipWindow[];
  settings: Record<number, PictureSettings>;
  transitionDefault: PictureSettings["transition"];
  tailHoldMs: number;
  look: V2SubConfig;
  cardLen: V2CardLen;
  headline: HeadlineHookConfig;
  logo: LogoOverlayConfig | null;
  /** Null: the music the clip was made with. */
  music: BackgroundMusicEdit | null;
  /** What `music` was before it was switched off. */
  musicBefore: BackgroundMusicEdit | null;
  style: ActiveStylePackId | null;
  hidden: { presenter: boolean; captions: boolean; logo: boolean };
  /** Cards an agent changed. */
  byAgent: string[];
};

/** What is only on the screen. */
type Desk = {
  name: string;
  save: TimelineEditorModel["save"]["state"];
  selection: TimelineSelection | null;
  tab: TimelineTab;
  toolOpen: boolean;
  wish: PanelWish | null;
  zoom: number;
  snap: boolean;
  scope: "all" | "one";
  playing: boolean;
  muted: boolean;
  volume: number;
  opening: boolean;
  advice: boolean;
  presenterTool: "corner" | "place" | null;
  said: TimelineEditorModel["said"];
  notices: TimelineNotice[];
  question: TimelineEditorModel["question"];
  conflict: TimelineEditorModel["conflict"];
  exportOpen: boolean;
  exporting: TimelineExportState;
  withoutMusicToo: boolean;
  /** Pointer or focus is on this command of the chosen thing, long enough for its preview. */
  pointed: TimelineCommandId | null;
};

/** What the person cannot change. */
type Facts = {
  base: ClipSampleName;
  uploaded: boolean;
  /** What the clip was made with: a song of the library, one that is only in its film, or none. */
  madeWith: "song" | "own song" | "no song";
  /** Null: no presenter. */
  presenter: { canHide: boolean } | null;
  picturesOff: string | null;
  puttingPicturesIn: boolean;
  saved: boolean;
  agent: boolean;
};

export type TimelineSample = {
  facts?: Partial<Facts>;
  clip?: (clip: SampleClip) => Partial<SampleClip>;
  desk?: (clip: SampleClip) => Partial<Desk>;
};

/** Plain data only: it travels into the browser. `model` and `session` lie over what the sample makes, name by name. */
export type TimelineChange = { model?: object; session?: object; clip?: Partial<SampleClip>; desk?: Partial<Desk>; timeMs?: number };

const cannot = (reason: string) => ({ available: false, reason }) as const;
const CAN = { available: true, reason: null } as const;
const able = (reason: string | null) => reason === null ? CAN : cannot(reason);
const nothing = () => {};

const TILE_LOGO = {
  id: "sample-logo", displayName: "logo", mimeType: "image/webp" as const, sizeBytes: 4_000, width: 400, height: 400, imageUrl: "/logo.svg",
};
const DAY = "2026-12-29T05:00:00.000Z";
/** The film of the clip, where a scene drawn by code is seen. */
const SCENES = CLIP_SAMPLES.ready().session.player.previewVideoUrl;
const TAB_OF: Partial<Record<TimelineRowId, TimelineTab>> = { pictures: "picture", captions: "subtitle", headline: "headline", music: "music" };

// ── The samples ────────────────────────────────────────────────────────────

const choose = (row: TimelineRowId, place = 0): TimelineSample["desk"] => (clip) => ({
  selection: { row, id: row === "captions" ? clip.captionIds[place] : row === "pictures" ? `picture-${clip.windows[place].index}` : `${row}-0` },
  tab: TAB_OF[row] ?? "style",
  toolOpen: true,
});
const tab = (name: TimelineTab): TimelineSample["desk"] => () => ({ tab: name, toolOpen: true });
const box = (exporting: TimelineExportState): TimelineSample => ({ desk: () => ({ exportOpen: true, exporting }) });
const notice = (one: Omit<TimelineNotice, "buttons" | "dismiss"> & { buttons?: string[]; closes?: boolean }): TimelineSample => ({
  desk: () => ({
    notices: [{
      id: one.id, tone: one.tone, words: one.words, listen: one.listen, dismiss: one.closes ? nothing : null,
      buttons: (one.buttons ?? []).map((name) => ({ ...CAN, name, run: nothing })),
    }],
  }),
});
/** The picture at this place was changed and is not in the clip yet. */
const waits = (place: number) => (clip: SampleClip): Partial<SampleClip> => ({
  windows: clip.windows.map((window, at) => at !== place ? window : {
    ...window, picture: { src: "/create/coffee-comic/small.mp4", still: false }, keyword: "กาแฟ",
    first: window.picture ? { state: "there", picture: window.picture } : { state: "gone" },
    edit: { src: "/create/coffee-comic/small.mp4", kind: "stock", keyword: "กาแฟ", clipDuration: 6.9 },
  }),
});
/** The picture of one place is chosen for another one too. */
const usedAgain = (from: number, at: number) => (clip: SampleClip): Partial<SampleClip> => ({
  windows: clip.windows.map((window, place) => place !== at ? window : {
    ...window, picture: clip.windows[from].picture, keyword: clip.windows[from].keyword, first: { state: "there", picture: window.picture! },
    edit: { src: clip.windows[from].picture!.src, clipDuration: 6.9 },
  }),
});
/** Scenes drawn by code, and one AI picture that waits. */
const nothingToReuse = ({ windows }: SampleClip): Partial<SampleClip> => ({
  windows: windows.map((window, place) => {
    const picture: ClipPicture = { src: SCENES, still: false, atSec: (window.startMs + window.endMs) / 2_000 };
    if (place !== 1) return { ...window, picture, keyword: null };
    const { src } = window.picture!;
    return { ...window, picture: { src, still: true }, keyword: null, first: { state: "there", picture }, edit: { src, kind: "ai", clipDuration: 6.9, imageJobId: "sample-image" } };
  }),
});
/** The pointer is on a command of the chosen thing. */
const points = (row: TimelineRowId, place: number, pointed: TimelineCommandId): TimelineSample["desk"] => (clip) => ({ ...choose(row, place)!(clip), pointed });
/** Every card is cut into short ones of one or two words, some of them next to one another. */
const cutShort = ({ captions }: SampleClip): Partial<SampleClip> => {
  const short = captions.flatMap(({ text, startMs, endMs }) => {
    const words = [...new Intl.Segmenter("th", { granularity: "word" }).segment(text)].map(({ segment }) => segment).filter((word) => word.trim());
    const count = Math.max(1, Math.min(words.length, Math.floor((endMs - startMs) / 320)));
    const at = (turn: number) => startMs + Math.round((endMs - startMs) * turn / count);
    return Array.from({ length: count }, (_, turn) => ({
      text: words.slice(Math.floor(words.length * turn / count), Math.floor(words.length * (turn + 1) / count)).join(""), startMs: at(turn), endMs: at(turn + 1),
    }));
  });
  return { captions: short, captionIds: short.map((_, place) => `caption-${place}`), cardLen: "2" };
};
/** The music was switched off. */
const QUIET_SONG: BackgroundMusicEdit = { track: null, volume: .25, ducking: false };
const fourthEmpty = ({ captions }: SampleClip): Partial<SampleClip> => ({ captions: captions.map((one, place) => place === 3 ? { ...one, text: "" } : one) });
const withLogo = (): Partial<SampleClip> => ({ logo: { enabled: true, assetId: "sample-logo", position: "top-right", sizePct: 18, opacity: .9 } });
const READY: Extract<TimelineExportState, { step: "ready" }> = {
  step: "ready", again: nothing, tiktokSound: null, schedulePost: nothing, followUp: { ...CAN, run: nothing }, keptUntil: "2099-12-26T05:00:00.000Z",
};

export const TIMELINE_SAMPLES = {
  /** Six pictures, 18.7 s, voice, song, headline, no presenter, no logo; nothing is chosen. */
  normal: {},
  /** 150 pictures, 300 and more captions. */
  tenMinutes: { facts: { base: "tenMinutes" } },
  tenMinutesChosen: { facts: { base: "tenMinutes" }, desk: choose("captions", 150) },
  shortCards: { clip: cutShort },
  shortCardsChosen: { clip: cutShort, desk: choose("captions", 6) },
  presenterCanHide: { facts: { base: "presenter", presenter: { canHide: true } } },
  presenterCannotHide: { facts: { base: "presenter", presenter: { canHide: false } }, desk: choose("presenter") },
  presenterHidden: { facts: { base: "presenter", presenter: { canHide: true } }, clip: ({ hidden }) => ({ hidden: { ...hidden, presenter: true } }), desk: choose("presenter") },
  presenterPlace: { facts: { base: "presenter", presenter: { canHide: true } }, desk: () => ({ presenterTool: "place" }) },
  /** The person's own film: no pictures, no change of the music, a presenter who is part of the film. */
  ownUpload: { facts: { base: "ownUpload", uploaded: true, presenter: { canHide: false } } },
  /** Made without music, and none was put on it. */
  noMusic: { facts: { madeWith: "no song" }, desk: tab("music") },
  /** There is music in the film, and no name and no file for it. */
  musicOnlyInFilm: { facts: { madeWith: "own song" }, desk: choose("music") },
  /** Another song, louder, and then switched off. */
  musicOff: { clip: () => ({ music: QUIET_SONG, musicBefore: { track: "/music/other.mp3", volume: .25, ducking: false } }), desk: choose("music") },
  noHeadline: { clip: ({ headline }) => ({ headline: { ...headline, enabled: false } }), desk: tab("headline") },
  noLogoRight: { facts: { base: "free" }, desk: tab("logo") },
  logoRightNotKnown: { desk: tab("logo") },
  withLogo: { facts: { base: "withLogo" }, clip: withLogo, desk: tab("logo") },
  picturesFixed: { facts: { picturesOff: "คลิปนี้เปลี่ยนภาพไม่ได้" }, desk: choose("pictures", 1) },
  /** One picture was changed and waits. */
  picturesWait: { clip: waits(2), desk: choose("pictures", 2) },
  puttingPicturesIn: { facts: { puttingPicturesIn: true }, clip: waits(2), desk: choose("pictures", 1) },
  /** Pictures 2 and 5 are the same one, 5 is chosen. The one it had before is at no place now. */
  pictureUsedTwice: { clip: usedAgain(1, 4), desk: choose("pictures", 4) },
  /** "ใช้ซ้ำจากคลิปนี้" has nothing to offer. */
  picturesNotReusable: { clip: nothingToReuse, desk: choose("pictures", 1) },
  agentDraft: {
    facts: { agent: true },
    clip: (clip) => ({ byAgent: [`picture-${clip.windows[1].index}`, clip.captionIds[4], "headline-0"] }),
    desk: () => ({
      notices: [{
        id: "agent", tone: "news", words: "AI แก้คลิปนี้ไว้", dismiss: null,
        buttons: [{ ...CAN, name: "กลับไปก่อน AI แก้", run: nothing }, { ...CAN, name: "ใช้แบบนี้", run: nothing }],
      }],
    }),
  },
  emptyCaption: { clip: fourthEmpty, desk: choose("captions", 3) },
  savedLooks: { facts: { saved: true, base: "withLogo" }, clip: withLogo, desk: tab("subtitle") },
  longName: { facts: { base: "longName" } },

  // Something is chosen
  chosenCaption: { desk: choose("captions", 1) },
  chosenPicture: { desk: choose("pictures", 1) },
  chosenLastPicture: { desk: choose("pictures", 5) },
  chosenHeadline: { desk: choose("headline") },
  chosenVoice: { desk: choose("voice") },
  chosenMusic: { desk: choose("music") },

  // Pointer or focus is on a command
  previewDelete: { desk: points("captions", 1, "caption-delete") },
  previewMerge: { desk: points("captions", 1, "caption-merge") },
  previewShorter: { desk: points("pictures", 1, "picture-shorter") },
  previewLonger: { desk: points("pictures", 1, "picture-longer") },
  /** The last one changes at its start. */
  previewLastShorter: { desk: points("pictures", 5, "picture-shorter") },
  previewLastLonger: { desk: points("pictures", 5, "picture-longer") },
  previewNoHeadline: { desk: points("headline", 0, "headline-remove") },
  previewNoPresenter: { facts: { base: "presenter", presenter: { canHide: true } }, desk: points("presenter", 0, "presenter-shown") },
  previewNoMusic: { desk: points("music", 0, "music-remove") },

  // What is said over the page
  saving: { desk: () => ({ save: "saving" }) },
  saveFailed: { desk: () => ({ save: "unsaved", notices: notice({ id: "save-failed", tone: "trouble", words: "ยังบันทึกไม่ได้", buttons: ["ลองอีกครั้ง"] }).desk!({} as SampleClip).notices }) },
  offline: { desk: () => ({ save: "unsaved", notices: notice({ id: "offline", tone: "trouble", words: "ไม่มีเน็ต งานยังอยู่ในเครื่องนี้" }).desk!({} as SampleClip).notices }) },
  newerSubtitles: notice({ id: "newer-subtitles", tone: "news", words: "มีซับที่แก้ค้างไว้ในเครื่องนี้", buttons: ["กู้คืน", "ไม่ใช้"] }),
  subtitleNote: notice({ id: "subtitle-note", tone: "news", words: "ซับบางช่วงใช้เวลาโดยประมาณ ตรวจซับกับเสียงก่อนส่งออก", closes: true }),
  spokenLength: notice({ id: "spoken-length", tone: "news", words: "เสียงยาว 58 วินาที เกินที่ตั้งไว้", buttons: ["แก้สคริปต์", "ทำใหม่"], listen: "/voice/sample.mp3", closes: true }),
  /** Two at once: only the first is shown. */
  twoNotices: { desk: (clip) => ({ notices: [...TIMELINE_SAMPLES.offline.desk(clip).notices!, ...notice({ id: "subtitle-note", tone: "news", words: "ซับบางช่วงใช้เวลาโดยประมาณ", closes: true }).desk!(clip).notices!] }) },
  darkOpening: { desk: () => ({ advice: true }) },
  question: { desk: () => ({ question: { words: "ออกจากหน้านี้ไหม", more: "งานล่าสุดยังไม่ได้บันทึก", yes: { name: "ออกเลย", run: nothing }, no: { name: "อยู่ต่อ", run: nothing }, busy: false } }) },
  twoVersions: {
    desk: () => ({
      save: "unsaved",
      conflict: {
        mine: { name: "แมวส้มกับสายฝน", changedAt: DAY }, newest: { name: "แมวส้มกับสายฝน ฉบับสั้น", changedAt: "2026-12-29T05:12:00.000Z" },
        keepMine: nothing, takeNewest: nothing, busy: null, refresh: null, error: null,
      },
    }),
  },

  // Making the file
  exportAsk: box({ step: "ask", note: null }),
  exportAskAgain: box({ step: "ask", note: "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย" }),
  exportNoMusic: { clip: () => ({ music: QUIET_SONG }), desk: () => ({ exportOpen: true }) },
  exportPictures: { facts: { puttingPicturesIn: true }, clip: waits(2), desk: () => ({ exportOpen: true, exporting: { step: "pictures" } }) },
  exportMakingNoNumber: box({ step: "making", percent: null }),
  exportMaking: box({ step: "making", percent: 40 }),
  /** The box was closed meanwhile. */
  exportMakingClosed: { desk: () => ({ exporting: { step: "making", percent: 40 } }) },
  exportReady: box(READY),
  exportReadyWithAll: box({ ...READY, tiktokSound: nothing }),
  exportFailed: box({ step: "failed", words: "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", plans: false }),
  exportNotInPlan: box({ step: "failed", words: "คลิปยาวเกินที่แพ็กเกจนี้ทำได้", plans: true }),
  exportEmptyCaption: { clip: fourthEmpty, desk: (clip) => ({ ...choose("captions", 3)!(clip), exportOpen: true, exporting: { step: "empty-caption", cardId: clip.captionIds[3] } }) },
} satisfies Record<string, TimelineSample>;
export type TimelineSampleName = keyof typeof TIMELINE_SAMPLES;

// ── One sample, alive ──────────────────────────────────────────────────────

/** Plain objects are laid over one another name by name, everything else is replaced. */
function lay<Under>(under: Under, over: unknown): Under {
  if (over === undefined) return under;
  const plain = (value: unknown): value is Record<string, unknown> => !!value && Object.getPrototypeOf(value) === Object.prototype;
  if (!plain(over) || !plain(under)) return over as Under;
  const both: Record<string, unknown> = { ...under };
  for (const [name, value] of Object.entries(over)) both[name] = lay(both[name], value);
  return both as Under;
}

/** The last answer again while nothing it was made from has changed: `rows` and the like keep their identity. */
function kept() {
  const all = new Map<string, { from: unknown[]; made: unknown }>();
  return <Made>(name: string, from: unknown[], make: () => Made): Made => {
    const before = all.get(name);
    if (before && before.from.every((one, place) => Object.is(one, from[place]))) return before.made as Made;
    const made = make();
    all.set(name, { from, made });
    return made;
  };
}

/** Read all the time, so nobody wants to know. */
const QUIET = /^(transport\.clock|words\.loanwordSpans|picture\.motion\.wordsOf|presenter\.given)/;

export type LiveTimeline = {
  now: () => { model: TimelineEditorModel; session: ClipSession };
  change: (next: TimelineChange) => void;
};

/**
 * `tell`: something is different, `now()` has it. `note`: a function of the model was called, by its path, for example
 * `("words.setText", 2, "แมว")`; of a list by the id or the place: `("chosen.commands.caption-split.run")`.
 */
export function openTimeline(name: TimelineSampleName, tell: () => void = nothing, note: (path: string, ...given: unknown[]) => void = nothing): LiveTimeline {
  const sample: TimelineSample = TIMELINE_SAMPLES[name];
  const facts: Facts = {
    base: "ready", uploaded: false, madeWith: "song", presenter: null, picturesOff: null, puttingPicturesIn: false, saved: false, agent: false, ...sample.facts,
  };
  const base = CLIP_SAMPLES[facts.base]().session;
  const { durationMs } = base;
  const madeMusic = facts.madeWith === "song" ? base.music
    : { value: { ...base.music.value, track: null }, changed: false, baseHasMusic: facts.madeWith === "own song" };
  const videoRef = base.player.videoRef as { current: HTMLVideoElement | null };

  let clip: SampleClip = {
    captions: base.captions, captionIds: base.captions.map((_, place) => `caption-${place}`), overrides: base.overrides, windows: base.windows,
    settings: Object.fromEntries(base.windows.map(({ index }) => [index, { fit: "cover", transition: "cut", followsDefault: true, enabled: true }])),
    transitionDefault: "cut", tailHoldMs: 0, look: base.look, cardLen: base.cardLen,
    headline: base.headline as HeadlineHookConfig, logo: base.logo, music: null, musicBefore: null, style: null,
    hidden: { presenter: false, captions: false, logo: false }, byAgent: [],
  };
  clip = { ...clip, ...sample.clip?.(clip) };
  let desk: Desk = {
    name: base.name, save: "saved", selection: null, tab: "style", toolOpen: false, wish: null, zoom: 0, snap: true, scope: "all",
    playing: false, muted: true, volume: .8, opening: false, advice: false, presenterTool: null, said: null, notices: [], question: null, conflict: null,
    exportOpen: false, exporting: { step: "ask", note: null }, withoutMusicToo: false, pointed: null, ...sample.desk?.(clip),
  };
  const first = clip;
  let past: SampleClip[] = [];
  let future: SampleClip[] = [];
  /** The clip as it was before the movement that is under way. */
  let held: SampleClip | null = null;
  let typing: string | null = null;
  /** Stock and own files that were chosen, wherever they are now. */
  let chosenFiles: Pick<ClipWindow, "picture" | "keyword">[] = [];
  let turns = 0;
  let over: Pick<TimelineChange, "model" | "session"> = {};

  // ── Time ──
  let timeMs = 0;
  let frame = 0;
  const listeners = new Set<() => void>();
  const endMs = () => durationMs + clip.tailHoldMs;
  const clock = { now: () => timeMs, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
  /** The model is another one only when the red line changed what can be pressed. */
  let pressed = "";
  /** One jump at a time: Chrome never arrives when a film is sent somewhere else and back while it is still on its way. */
  const windFilm = () => {
    const film = videoRef.current;
    if (film?.seeking) film.addEventListener("seeked", windFilm, { once: true });
    else if (film && film.currentTime !== timeMs / 1_000) film.currentTime = timeMs / 1_000;
  };
  const stand = (ms: number, wind: boolean) => {
    timeMs = Math.round(Math.max(0, Math.min(endMs(), ms)));
    if (wind) windFilm();
    listeners.forEach((listener) => listener());
    draw();
  };
  const goTo = (ms: number, wind = true) => {
    // A film that only says where it stands already is no jump.
    if (Math.abs(ms - timeMs) >= 1) pointer.end();
    stand(ms, wind);
  };
  const play = (on: boolean) => {
    if (on === desk.playing) return;
    set({ playing: on, ...(on ? {} : { opening: false }) });
    const film = videoRef.current;
    if (!on) { film?.pause(); cancelAnimationFrame(frame); return; }
    if (timeMs >= endMs()) goTo(0);
    void film?.play().catch(nothing);
    let last = performance.now();
    const step = (at: number) => {
      const film = videoRef.current;
      if (!film?.seeking) goTo(film && !film.paused ? film.currentTime * 1_000 : timeMs + at - last, false);
      last = at;
      if (desk.opening && timeMs >= 3_000) { play(false); goTo(0); return; }
      if (timeMs >= endMs()) return play(false);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  // ── Changing ──
  const say = (words: string) => set({ said: { turn: turns += 1, words } });
  const set = (next: Partial<Desk>) => { pointer.end(); desk = { ...desk, ...next }; draw(); };
  /** `same`: goes on with the step before it, when that was the same thing (typing in one card). */
  const edit = (next: Partial<SampleClip>, same: string | null = null) => {
    pointer.end();
    if (!held && !(same && same === typing)) past = [...past, clip];
    typing = same;
    future = [];
    clip = { ...clip, ...next };
    desk = {
      ...desk, save: "saving",
      selection: stillThere(),
      exporting: desk.exporting.step === "ready" || desk.exporting.step === "failed" || desk.exporting.step === "empty-caption" ? { step: "ask", note: null } : desk.exporting,
    };
    draw();
  };
  /** Undo and redo. What was chosen stays chosen while it is there. */
  const step = (from: SampleClip[], to: SampleClip[]) => {
    const next = from.at(-1);
    if (!next) return null;
    typing = null;
    const now = clip;
    clip = next;
    desk = { ...desk, selection: stillThere() };
    return { from: from.slice(0, -1), to: [...to, now] };
  };

  // ── Rows ──
  const wholeClip = () => ({ startMs: 0, endMs: durationMs });
  const headlineEnd = (of = clip) => Math.min(of.headline.durationMs, durationMs);
  const pictureReason = () => facts.picturesOff ?? (facts.puttingPicturesIn ? "กำลังใส่ภาพใหม่ รอสักครู่" : null);
  const musicReason = () => base.rights.music ? null : "คลิปนี้เปลี่ยนเพลงไม่ได้";
  const musicNow = ({ music }: Pick<SampleClip, "music">): ClipSession["music"] => ({ ...madeMusic, value: music ?? madeMusic.value, changed: music !== null });
  const withoutMusic = (of: SampleClip): Partial<SampleClip> =>
    hasMusic(musicNow(of)) ? { music: { ...musicNow(of).value, track: null, ducking: false }, musicBefore: of.music } : {};
  /** What plays, or would when it is switched on again. Null: there is nothing. */
  const songOf = (of: SampleClip) => [musicNow(of), musicNow({ music: of.musicBefore })].find(hasMusic)?.value ?? null;
  const setMusic = (patch: Partial<BackgroundMusicEdit>) =>
    edit(patch.track === null ? withoutMusic(clip) : { music: { ...musicNow(clip).value, ...(patch.track ? { ducking: true } : {}), ...patch } });
  const still = { start: null, end: null, whole: null };
  const memo = kept();
  const rowsNow = () => memo("rows", [clip.captions, clip.captionIds, clip.windows, clip.headline, clip.music, clip.musicBefore, clip.hidden, clip.byAgent, clip.settings], () => rowsOf(clip));
  /** `of`: the clip, or a copy of it with a command done. */
  const rowsOf = (of: SampleClip): TimelineRows => {
    const byAgent = (id: string) => of.byAgent.includes(id);
    const pictures = of.windows.map((window, place) => {
      const id = `picture-${window.index}`;
      const joint = (other: ClipWindow | undefined, touches: boolean) => other && touches ? able(pictureReason()) : null;
      const [before, after] = [of.windows[place - 1], of.windows[place + 1]];
      return {
        id, startMs: window.startMs, endMs: window.endMs, windowIndex: window.index, number: place + 1, waits: window.edit !== null, byAgent: byAgent(id),
        enabled: of.settings[window.index]?.enabled !== false,
        strip: window.picture && { src: window.picture.src, still: window.picture.still, startSec: window.picture.atSec ?? 0 },
        moves: { start: joint(before, before?.endMs === window.startMs), end: joint(after, after?.startMs === window.endMs), whole: null },
      };
    });
    const spans = facts.uploaded ? [wholeClip()] : base.presenterSpans;
    const song = songOf(of);
    return {
      pictures: { shown: null, cards: pictures },
      captions: {
        shown: { ...CAN, on: !of.hidden.captions, set: (on) => edit({ hidden: { ...clip.hidden, captions: !on } }) },
        cards: of.captions.map((one, index) => ({
          id: of.captionIds[index], startMs: one.startMs, endMs: one.endMs, index, number: index + 1, text: one.text, empty: !one.text.trim(),
          picture: of.windows.find((window) => window.startMs <= one.startMs && one.startMs < window.endMs)?.picture ?? null,
          moves: { start: CAN, end: CAN, whole: CAN }, byAgent: byAgent(of.captionIds[index]),
        })),
      },
      headline: {
        shown: of.headline.headline ? { ...CAN, on: of.headline.enabled, set: (on) => edit({ headline: { ...clip.headline, enabled: on } }) } : null,
        cards: of.headline.headline ? [{ id: "headline-0", startMs: 0, endMs: headlineEnd(of), text: of.headline.headline, moves: { start: null, end: CAN, whole: null }, byAgent: byAgent("headline-0") }] : [],
      },
      presenter: facts.presenter && {
        shown: {
          ...able(facts.presenter.canHide ? null : avatarLayerUnavailableReason({ isUploadedPresenter: facts.uploaded })),
          on: !of.hidden.presenter, set: (on) => { if (facts.presenter?.canHide) edit({ hidden: { ...clip.hidden, presenter: !on } }); },
        },
        cards: spans.map((span, place) => ({ ...span, id: `presenter-${place}`, moves: still, byAgent: false })),
      },
      voice: {
        shown: null,
        cards: [{ ...wholeClip(), id: "voice-0", spoken: speechSegments({ captions: first.captions }), src: facts.uploaded ? null : "/voice/sample.mp3", moves: still, byAgent: false }],
      },
      music: {
        shown: song && {
          ...able(musicReason()), on: hasMusic(musicNow(of)),
          set: (on) => { if (!musicReason() && on !== hasMusic(musicNow(clip))) edit(on ? { music: clip.musicBefore } : withoutMusic(clip)); },
        },
        cards: song ? [{
          ...wholeClip(), id: "music-0", src: song.track, moves: still, byAgent: false,
          title: song.track === null ? "เพลงของคลิปนี้" : song.track === base.music.value.track ? "เพลงสบาย ๆ" : backgroundMusicTrackFilename(song.track)!.filename.replace(/\.\w+$/, ""),
        }] : [],
      },
    };
  };
  const cardsOf = (row: TimelineRowId) => rowsNow()[row]?.cards ?? [];
  const stillThere = () => desk.selection && cardsOf(desk.selection.row).some(({ id }) => id === desk.selection!.id) ? desk.selection : null;

  const move = (what: TimelineMove): number | null => {
    if (what.row === "captions") {
      const captions = clip.captions.slice();
      // From the first on: each stays between the one before it and the next one that does not move.
      for (const { index, startMs, endMs: end } of [...what.cards].sort((one, other) => one.index - other.index)) {
        const until = what.cards.some((one) => one.index === index + 1) ? durationMs : captions[index + 1]?.startMs ?? durationMs;
        const from = Math.max(captions[index - 1]?.endMs ?? 0, Math.min(startMs, until - TIMELINE.captionMinMs));
        captions[index] = { ...captions[index], startMs: from, endMs: Math.min(until, Math.max(from + TIMELINE.captionMinMs, end)) };
      }
      const [{ index }] = what.cards;
      const before = clip.captions[index];
      edit({ captions });
      return captions[index].endMs !== before.endMs && captions[index].startMs === before.startMs ? captions[index].endMs : captions[index].startMs;
    }
    if (what.row === "headline") {
      const durationMs = clampHeadlineHookDurationMs(what.endMs, base.durationMs);
      edit({ headline: { ...clip.headline, durationMs, timeChosen: true } });
      return durationMs;
    }
    const moved = pictureReason() ? null : moveBrollBoundary(clip.windows, what.leftIndex, what.timeMs);
    if (!moved) return null;
    edit({
      windows: clip.windows.map((window) => {
        const change = moved.changes.find(({ index }) => index === window.index);
        if (!change) return window;
        const next = { ...window, ...change };
        return { ...next, edit: { ...window.edit, startSec: next.startMs / 1_000, endSec: next.endMs / 1_000 } };
      }),
    });
    return moved.boundaryMs;
  };
  const withoutColoursFrom = (index: number, by: number) => Object.fromEntries(Object.entries(clip.overrides)
    .flatMap(([at, colours]) => Number(at) < index ? [[at, colours]] : Number(at) + by > index ? [[Number(at) + by, colours]] : []));

  // ── Commands of the chosen thing ──
  const chosenCaption = () => desk.selection?.row === "captions" ? clip.captionIds.indexOf(desk.selection.id) : -1;
  const chosenPicture = () => desk.selection?.row === "pictures" ? clip.windows.findIndex(({ index }) => `picture-${index}` === desk.selection!.id) : -1;
  /** What a command makes of the clip, for the press and for its preview. Null: it opens something, or needs more than that. */
  const madeBy = (id: TimelineCommandId): Partial<SampleClip> | null => {
    const index = chosenCaption();
    if (id === "caption-merge") return {
      captions: mergeCaptionWithNext(clip.captions, index), captionIds: clip.captionIds.filter((_, at) => at !== index + 1), overrides: withoutColoursFrom(index + 1, -1),
    };
    if (id === "caption-delete") return {
      captions: clip.captions.filter((_, at) => at !== index), captionIds: clip.captionIds.filter((_, at) => at !== index), overrides: withoutColoursFrom(index, -1),
    };
    if (id === "headline-remove") return { headline: { ...clip.headline, enabled: false } };
    if (id === "presenter-shown") return clip.hidden.presenter ? null : { hidden: { ...clip.hidden, presenter: true } };
    if (id === "music-remove") return withoutMusic(clip);
    return null;
  };
  const command = (id: TimelineCommandId, name: string, reason: string | null, run: () => void): TimelineCommand =>
    ({ id, name, ...able(reason), run: () => { if (reason === null) run(); } });
  /** The joint that makes a picture longer by this much, and where it lands. Null: it cannot move. */
  const jointBy = (place: number, ms: number) => {
    // The last one has no joint at its end: it gets shorter and longer at its start.
    const last = place === clip.windows.length - 1;
    const [left, right] = last ? [clip.windows[place - 1], clip.windows[place]] : [clip.windows[place], clip.windows[place + 1]];
    if (!left || !right || left.endMs !== right.startMs) return null;
    const moved = moveBrollBoundary(clip.windows, left.index, left.endMs + (last ? -ms : ms));
    return moved && moved.boundaryMs !== left.endMs ? { left, right, fromMs: left.endMs, toMs: moved.boundaryMs } : null;
  };
  const wish = (next: { tab: "picture"; part: "choices" } | { tab: "headline"; part: "words" } | { tab: "music"; part: "songs" }) =>
    set({ tab: next.tab, toolOpen: true, wish: { ...next, turn: turns += 1 } });
  const commandsNow = (): TimelineEditorModel["chosen"] => {
    const { selection } = desk;
    const card = selection && cardsOf(selection.row).find(({ id }) => id === selection.id);
    if (!selection || !card) return null;
    if (selection.row === "captions") {
      const index = clip.captionIds.indexOf(card.id);
      const long = card.endMs - card.startMs >= TIMELINE.captionSplitMinMs;
      const onIt = timeMs > card.startMs && timeMs < card.endMs;
      return {
        name: `ซับ ${index + 1}`,
        commands: [
          command("caption-split", "แยกตรงเส้นแดง", !onIt ? "เลื่อนเส้นแดงมาที่ซับนี้ก่อน" : !long ? "ซับนี้สั้นเกินจะแยก" : null, () => {
            const [left, right] = splitCaption(clip.captions, index, loanwordSpans(clip.captions[index].text)).slice(index);
            if (!right || left.text === clip.captions[index].text) return say("ซับนี้มีคำเดียว แยกไม่ได้");
            const cut = Math.max(card.startMs + TIMELINE.captionMinMs, Math.min(card.endMs - TIMELINE.captionMinMs, timeMs));
            edit({
              captions: [...clip.captions.slice(0, index), { ...left, endMs: cut }, { ...right, startMs: cut }, ...clip.captions.slice(index + 1)],
              captionIds: [...clip.captionIds.slice(0, index + 1), `new-${turns += 1}`, ...clip.captionIds.slice(index + 1)],
              overrides: withoutColoursFrom(index + 1, 1),
            });
          }),
          command("caption-merge", "รวมกับถัดไป", index === clip.captions.length - 1 ? "นี่คือซับสุดท้าย" : null, () => edit(madeBy("caption-merge")!)),
          command("caption-delete", "ลบ", clip.captions.length === 1 ? "คลิปต้องมีซับอย่างน้อยหนึ่งแผ่น" : null, () => {
            edit(madeBy("caption-delete")!);
            set({ selection: { row: "captions", id: clip.captionIds[Math.min(index, clip.captionIds.length - 1)] } });
          }),
        ],
      };
    }
    if (selection.row === "pictures") {
      const place = clip.windows.findIndex(({ index }) => `picture-${index}` === card.id);
      const by = (ms: number): [string | null, () => void] => {
        const joint = jointBy(place, ms);
        return [
          pictureReason() ?? (joint ? null : ms < 0 ? "ภาพนี้สั้นสุดแล้ว" : "ภาพนี้ยาวสุดแล้ว"),
          () => { move({ row: "pictures", leftIndex: joint!.left.index, timeMs: joint!.toMs }); },
        ];
      };
      return {
        name: `ภาพ ${place + 1}`,
        commands: [
          command("picture-change", "เปลี่ยนภาพ", facts.picturesOff, () => wish({ tab: "picture", part: "choices" })),
          command("picture-shorter", "สั้นลง", ...by(-TIMELINE.pictureStepMs)),
          command("picture-longer", "ยาวขึ้น", ...by(TIMELINE.pictureStepMs)),
        ],
      };
    }
    if (selection.row === "headline") return {
      name: "พาดหัว",
      commands: [
        command("headline-write", "แก้คำ", null, () => wish({ tab: "headline", part: "words" })),
        command("headline-remove", "เอาออก", clip.headline.enabled ? null : "คลิปนี้ไม่มีพาดหัวแล้ว", () => edit(madeBy("headline-remove")!)),
      ],
    };
    if (selection.row === "presenter") {
      const fixed = facts.uploaded ? "พิธีกรอยู่ในวิดีโอที่อัปโหลด ย้ายไม่ได้" : null;
      const { shown } = rowsNow().presenter!;
      return {
        name: "พิธีกร",
        commands: [
          command("presenter-corner", "ย้ายมุม", fixed, () => set({ presenterTool: "corner" })),
          command("presenter-place", "ปรับตำแหน่ง", fixed, () => set({ presenterTool: "place" })),
          command("presenter-shown", clip.hidden.presenter ? "แสดง" : "ซ่อน", shown!.reason, () => shown!.set(clip.hidden.presenter)),
        ],
      };
    }
    if (selection.row === "voice") return { name: "เสียงพูด", commands: [] };
    return {
      name: "เพลง",
      commands: [
        command("music-change", "เปลี่ยนเพลง", musicReason(), () => wish({ tab: "music", part: "songs" })),
        command("music-remove", "เอาออก", musicReason() ?? (hasMusic(musicNow(clip)) ? null : "คลิปนี้ไม่มีเพลงแล้ว"), () => edit(madeBy("music-remove")!)),
      ],
    };
  };

  // ── What the command under pointer or focus would do ──
  const shownBy = (of: SampleClip) => ({
    layerVisibility: { avatar: !of.hidden.presenter, subtitles: !of.hidden.captions, logo: !of.hidden.logo },
    subtitleSuppressionEndMs: of.headline.enabled ? headlineEnd(of) : 0,
  });
  const previewOf = (id: TimelineCommandId): CommandPreview | null => {
    const pressed = commandsNow()?.commands.find((one) => one.id === id);
    if (!pressed?.available) return null;
    if (id === "picture-shorter" || id === "picture-longer") {
      const { left, right, fromMs, toMs } = jointBy(chosenPicture(), id === "picture-longer" ? TIMELINE.pictureStepMs : -TIMELINE.pictureStepMs)!;
      const startMs = Math.min(fromMs, toMs);
      // Whoever wins the stretch: the left one goes on, the right one begins sooner.
      const wins = toMs > fromMs ? left : right;
      const { picture } = wins;
      return {
        id, done: null,
        mark: {
          row: "pictures", startMs, endMs: Math.max(fromMs, toMs), words: id === "picture-longer" ? "+" : "−",
          strip: picture && { src: picture.src, still: picture.still, startSec: (picture.atSec ?? 0) + (wins === left ? (startMs - left.startMs) / 1_000 : 0) },
        },
      };
    }
    const next = madeBy(id);
    if (!next) return null;
    const copy = { ...clip, ...next };
    const cards = rowsNow().captions.cards;
    const rows = rowsOf(copy);
    const numbered = { ...rows, captions: { ...rows.captions, cards: rows.captions.cards.map((card) => ({ ...card, number: cards.find((one) => one.id === card.id)!.number })) } };
    const [card, after] = cards.slice(Math.max(0, chosenCaption()));
    return {
      id,
      done: {
        words: `ถ้ากด${pressed.name}`, rows: numbered,
        selection: rows[desk.selection!.row]?.cards.some((one) => one.id === desk.selection!.id) ? desk.selection : null,
        clip: { shown: { captions: copy.captions, overrides: copy.overrides }, windows: copy.windows, headline: copy.headline, player: shownBy(copy) },
      },
      mark: id === "caption-delete" ? { row: "captions", startMs: card.startMs, endMs: card.endMs, words: "ไม่มีซับ", strip: null }
        : id === "caption-merge" ? { row: "captions", startMs: card.startMs, endMs: after.endMs, words: null, strip: null } : null,
    };
  };
  const pointer = commandPointer({
    may: (id) => !desk.playing && !held && previewOf(id) !== null,
    show: (pointed) => { if (pointed !== desk.pointed) { desk = { ...desk, pointed }; draw(); } },
  });

  // ── "ใช้ซ้ำจากคลิปนี้" ──
  /** Not an AI picture that waits, and not a scene drawn by code. */
  const reusable = (): PictureInClip[] => {
    const at = chosenPicture();
    const all = new Map<string, PictureInClip>();
    const put = (picture: ClipPicture | null, number?: number) => {
      if (!picture || picture.atSec !== undefined) return;
      const one = all.get(picture.src) ?? { src: picture.src, picture, numbers: [], inUse: false };
      all.set(picture.src, number ? { ...one, numbers: [...one.numbers, number], inUse: one.inUse || number === at + 1 } : one);
    };
    clip.windows.forEach(({ picture, edit: waiting }, place) => { if (waiting?.kind !== "ai") put(picture, place + 1); });
    [...clip.windows, ...first.windows].forEach((window) => { if (window.first.state === "there") put(window.first.picture); });
    [...first.windows.filter(({ edit: waiting }) => waiting?.kind !== "ai"), ...chosenFiles].forEach(({ picture }) => put(picture));
    return [...all.values()];
  };

  // ── The model ──
  const addReason = () => clip.captions.some((one) => timeMs > one.startMs - TIMELINE.captionMinMs && timeMs < one.endMs) ? "ตรงนี้มีซับแล้ว"
    : timeMs > durationMs - TIMELINE.captionMinMs ? "ท้ายคลิปเหลือเวลาไม่พอ" : null;
  const savedLooks = <Look,>(list: Look[], use: (look: Look) => void) =>
    ({ loading: false, busy: false, list: facts.saved ? list : [], use, save: { ...CAN, run: async () => true }, remove: async () => {} });
  const make = (): TimelineEditorModel => {
    const rows = rowsNow();
    const [pictureAt, captionAt, chosen] = [chosenPicture(), chosenCaption(), commandsNow()];
    const one = desk.scope === "one" && captionAt >= 0;
    const colours = { textColor: clip.look.textColor, accentColor: clip.look.accentColor, ...(one ? clip.overrides[captionAt] : {}) };
    const [undo, redo] = [past.length ? null : "ยังไม่มีอะไรให้ย้อน", future.length ? null : "ไม่มีอะไรให้ทำซ้ำ"];
    const settings = (index: number, patch: Partial<PictureSettings>) => ({ ...clip.settings, [index]: { ...clip.settings[index], ...patch } });
    const { rights } = base;
    const words = memo("words", [clip.captions, clip.overrides, addReason()], (): TimelineEditorModel["words"] => ({
      captions: clip.captions, overrides: clip.overrides,
      setText: (index, text) => edit({ captions: clip.captions.map((caption, at) => at === index ? { ...caption, text } : caption) }, `text ${clip.captionIds[index]}`),
      add: {
        ...able(addReason()),
        run: () => {
          if (addReason()) return;
          const after = clip.captions.findIndex(({ startMs }) => startMs > timeMs);
          const index = after < 0 ? clip.captions.length : after;
          const id = `new-${turns += 1}`;
          const end = Math.min(timeMs + 1_000, clip.captions[index]?.startMs ?? durationMs);
          edit({
            captions: [...clip.captions.slice(0, index), { text: "", startMs: timeMs, endMs: end }, ...clip.captions.slice(index)],
            captionIds: [...clip.captionIds.slice(0, index), id, ...clip.captionIds.slice(index)], overrides: withoutColoursFrom(index, 1),
          });
          set({ selection: { row: "captions", id }, tab: "subtitle" });
        },
      },
      loanwordSpans, spoken: null,
    }));
    return {
      projectId: base.projectId, name: desk.name, uploaded: facts.uploaded,
      setName: (next) => { if (next.trim()) set({ name: next.trim().slice(0, 80) }); },
      save: { state: desk.save, now: async () => { set({ save: "saved" }); return true; } },
      history: {
        undo: { ...able(undo), run: () => { const done = step(past, future); if (done) { past = done.from; future = done.to; set({ save: "saving" }); } } },
        redo: { ...able(redo), run: () => { const done = step(future, past); if (done) { future = done.from; past = done.to; set({ save: "saving" }); } } },
      },
      transport: {
        clock, playing: desk.playing, durationMs: endMs(), toggle: () => play(!desk.playing), pause: () => play(false), seek: goTo,
        muted: desk.muted, setMuted: (muted) => set({ muted }), volume: desk.volume, setVolume: (volume) => set({ volume, muted: volume === 0 }),
        opening: {
          ...CAN, playing: desk.opening,
          run: () => { if (desk.opening) { play(false); goTo(0); return; } goTo(0); set({ opening: true }); play(true); },
          advice: desk.advice ? { words: "ภาพเปิดค่อนข้างมืด", keep: () => set({ advice: false }), fix: () => { set({ advice: false }); select({ row: "pictures", id: `picture-${clip.windows[0]?.index}` }); } } : null,
        },
      },
      rows, selection: desk.selection, select, chosen,
      commandPreview: { shown: memo("preview", [clip, desk.selection, desk.pointed], () => desk.pointed && previewOf(desk.pointed)), point: pointer.point },
      drag: {
        start: () => { pointer.end(); if (held && held !== clip) past = [...past, held]; held = clip; typing = null; },
        change: move,
        commit: () => { if (held && held !== clip) past = [...past, held]; held = null; draw(); },
        cancel: () => { pointer.end(); if (held) clip = held; held = null; draw(); },
      },
      view: { zoom: desk.zoom, setZoom: (zoom) => set({ zoom: Math.max(0, Math.min(1, zoom)) }), snap: desk.snap, setSnap: (snap) => set({ snap }) },
      words,
      panel: {
        tab: desk.tab, isOpen: desk.toolOpen, open: (next) => set({ tab: next, toolOpen: true }), close: () => set({ toolOpen: false }),
        wish: desk.wish, done: () => set({ wish: null }),
      },
      style: {
        activeId: clip.style, music: able(musicReason()),
        use: { ...CAN, run: (id, { music }) => edit({
          style: id, look: { ...clip.look, ...stylePackSubtitlePreset(activeStylePacks().find((pack) => pack.id === id)!) },
          headline: { ...clip.headline, artDirection: id }, ...(music && !musicReason() ? { music: { ...musicNow(clip).value, track: `/music/${id}.mp3` } } : {}),
        }) },
        openMotion: { ...able(facts.picturesOff), run: (themeId) => set({ tab: "picture", toolOpen: true, wish: { tab: "picture", part: "motion", themeId, turn: turns += 1 } }) },
      },
      picture: {
        right: able(facts.picturesOff), windows: clip.windows, settings: able(pictureReason()),
        chosen: pictureAt < 0 ? null : {
          window: clip.windows[pictureAt], number: pictureAt + 1,
          settings: memo("settings", [clip.settings, clip.transitionDefault, pictureAt], () => {
            const own = clip.settings[clip.windows[pictureAt].index];
            return own.followsDefault ? { ...own, transition: clip.transitionDefault } : own;
          }),
          shorter: chosen!.commands.find(({ id }) => id === "picture-shorter")!, longer: chosen!.commands.find(({ id }) => id === "picture-longer")!,
        },
        reuse: {
          list: memo("reuse", [clip.windows, chosenFiles, pictureAt], reusable),
          use: (index, src) => {
            const reason = pictureReason();
            if (reason) { say(reason); return false; }
            const known = [...clip.windows, ...first.windows, ...chosenFiles].find((item) => item.picture?.src === src);
            const picture = reusable().find((item) => item.src === src)?.picture;
            const now = clip.windows.find((window) => window.index === index);
            if (!picture || !now) return false;
            if (now.picture?.src === src) return true;
            const made = first.windows.find((window) => window.index === index)!;
            const back = now.first.state === "there" && now.first.picture.src === src;
            const kept = Object.fromEntries(Object.entries(now.edit ?? {}).filter(([key]) => !PICTURE_KEYS.some((one) => one === key)));
            edit({
              settings: settings(index, { enabled: true }),
              windows: clip.windows.map((window): ClipWindow => window.index !== index ? window : back
                ? { ...window, enabled: true, picture, keyword: made.keyword, first: { state: "shown" }, edit: Object.keys(kept).length ? kept : null }
                : {
                    ...window, enabled: true, picture, keyword: known?.keyword ?? null,
                    edit: { ...kept, src, clipDuration: 6.9, stillImage: picture.still, ...(now.enabled ? {} : { enabled: true }) },
                    first: window.first.state === "shown" && window.picture ? { state: "there", picture: window.picture } : window.first,
                  }),
            });
            return true;
          },
        },
        request: { accountId: base.accountId, projectId: base.projectId, videoJobId: base.baseJobId!, ...base.pictureSearch },
        choose: (index, choice) => {
          if (facts.picturesOff) { say(facts.picturesOff); return false; }
          if (choice.kind === "stock" || choice.kind === "upload") chosenFiles = [...chosenFiles, {
            picture: { src: choice.src, still: choice.kind === "upload" && !!choice.stillImage }, keyword: choice.kind === "stock" ? choice.keyword : null,
          }];
          edit({
            windows: clip.windows.map((window) => {
              if (window.index !== index) return window;
              const made = first.windows.find((one) => one.index === index)!;
              if (choice.kind === "original") return { ...window, picture: made.picture, edit: null, first: { state: "shown" } };
              const isStill = choice.kind === "ai" || (choice.kind === "upload" && choice.stillImage);
              return {
                ...window, enabled: true, picture: { src: choice.src, still: isStill }, keyword: choice.kind === "stock" ? choice.keyword : null,
                first: { state: "there", picture: made.picture }, edit: { ...window.edit, src: choice.src, kind: choice.kind, clipDuration: choice.clipDuration },
              };
            }),
            settings: settings(index, { enabled: true }),
          });
          return true;
        },
        change: (changes) => {
          const reason = pictureReason();
          if (reason) { say(reason); return false; }
          let next = clip.settings;
          const windows = clip.windows.map((window) => {
            const change = changes.find(({ windowIndex }) => windowIndex === window.index)?.change;
            if (!change) return window;
            const { fit, enabled } = change;
            next = { ...next, [window.index]: { ...next[window.index], ...(fit && { fit }), ...(enabled !== undefined && { enabled }) } };
            return { ...window, edit: { ...window.edit, ...change }, enabled: enabled ?? window.enabled, picture: change.src ? { src: change.src, still: !!change.stillImage } : change.motionTemplate ? null : window.picture };
          });
          edit({ windows, settings: next });
          return true;
        },
        setTransition: (index, transition) => edit({ settings: settings(index, transition === "default" ? { followsDefault: true } : { followsDefault: false, transition }) }),
        transitionDefault: { value: clip.transitionDefault, set: (transitionDefault) => edit({ transitionDefault }) },
        ownFile: able(rights.ownFile ? null : "แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้"),
        ai: rights.aiPicture, aiReason: rights.aiPicture ? null : "คลิปนี้สร้างภาพด้วย AI ไม่ได้", setAiLeft: nothing,
        motion: {
          now: pictureAt < 0 ? null : clip.windows[pictureAt].edit?.motionTemplate ?? null,
          wordsOf: (index) => {
            const window = clip.windows.find((item) => item.index === index);
            return window ? clip.captions.filter((item) => item.startMs < window.endMs && item.endMs > window.startMs).map((item) => item.text).join(" ") : "";
          },
          brandCi: {}, look: undefined,
        },
        tailHoldMs: clip.tailHoldMs, setTailHoldMs: (tailHoldMs) => edit({ tailHoldMs }),
      },
      subtitle: {
        look: clip.look, madeLook: base.madeLook, set: (patch) => edit({ look: { ...clip.look, ...patch } }),
        scope: { value: one ? "one" : "all", set: (scope) => set({ scope }), one: able(captionAt < 0 ? "เลือกซับก่อน" : null) },
        colors: colours,
        setColor: (which, colour) => edit(one
          ? { overrides: { ...clip.overrides, [captionAt]: { ...clip.overrides[captionAt], [which]: colour } } }
          : { look: { ...clip.look, [which]: colour } }),
        cardLen: clip.cardLen, setCardLen: (cardLen) => edit({ cardLen }),
        found: { pointNumbers: false, statCards: { count: 0, words: null } },
        saved: savedLooks([{ id: "saved-1", kind: "subtitle" as const, name: "ซับประจำร้าน", createdAt: DAY, updatedAt: DAY, config: { ...stylePackSubtitlePreset(activeStylePacks()[0]) } }], (look) => edit({ look: { ...clip.look, ...look.config } })),
      },
      headline: {
        value: clip.headline, set: (patch) => edit({ headline: { ...clip.headline, ...patch } }),
        shownAtPercent: !clip.headline.enabled ? null : clip.headline.anchor === "bottom" ? 100 - headlineHookOffsetPercent(clip.headline) : headlineHookOffsetPercent(clip.headline),
        automaticTime: { on: !clip.headline.timeChosen, use: () => edit({ headline: { ...clip.headline, durationMs: autoHeadlineHookDurationMs(durationMs), timeChosen: undefined } }) },
        ideas: { state: "idle", words: null, list: [], ask: { ...CAN, run: nothing }, use: (idea) => edit({ headline: { ...clip.headline, ...idea, enabled: true } }) },
        saved: savedLooks([{ id: "saved-2", kind: "headline" as const, name: "พาดหัวข่าว", createdAt: DAY, updatedAt: DAY, config: { preset: "viral", durationMs: 3_000, topPercent: 18 } }], (look) => edit({ headline: { ...clip.headline, ...look.config } })),
      },
      logo: {
        right: { state: name === "logoRightNotKnown" ? "resolving" : rights.logo ? "eligible" : "locked", retry: null },
        value: clip.logo, set: (patch) => edit({ logo: patch && clip.logo ? { ...clip.logo, ...patch } : null }),
        shown: { ...able(clip.logo ? null : "คลิปนี้ยังไม่มีโลโก้"), on: !!clip.logo && !clip.hidden.logo, set: (on) => edit({ hidden: { ...clip.hidden, logo: !on } }) },
        file: {
          asset: clip.logo ? TILE_LOGO : null, loading: false, saving: false, unsaved: false, error: null,
          upload: async () => { edit(withLogo()); return true; },
        },
        saveAsDefault: async () => true, retrySave: null,
        saved: savedLooks([{ id: "saved-3", kind: "logo" as const, name: "โลโก้มุมขวา", createdAt: DAY, updatedAt: DAY, config: withLogo().logo! }], (look) => edit({ logo: look.config })),
      },
      music: {
        right: able(musicReason()), ownFile: able(rights.ownFile ? null : "แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้"),
        isOn: hasMusic(musicNow(clip)), value: musicNow(clip).value, isFirst: clip.music === null, set: setMusic,
        level: able(musicReason() ?? (musicNow(clip).value.track ? null : hasMusic(musicNow(clip)) ? "เพลงนี้ปรับความดังไม่ได้" : "ยังไม่มีเพลง")),
        backToFirst: madeMusic.baseHasMusic ? { ...able(clip.music === null ? "ใช้เพลงแรกอยู่แล้ว" : null), run: () => { if (clip.music) edit({ music: null }); } } : null,
        sceneSound: { ...CAN, on: clip.look.sfxMode === "subtle", set: (on) => edit({ look: { ...clip.look, sfxMode: on ? "subtle" : "none" } }) },
      },
      presenter: facts.presenter && {
        open: desk.presenterTool, close: () => set({ presenterTool: null }), placed: (_, moved) => { set({ presenterTool: null }); say(moved ? "ย้ายพิธีกรแล้ว" : "ที่ใหม่ยังไม่ได้ลงในไฟล์"); },
        given: facts.uploaded ? null : {
          avatarId: "sample-avatar", avatarMode: "bookend-both", introSecs: 3, tailSecs: 3, avatarVideoUrl: base.player.previewVideoUrl, tailAvatarUrl: null,
          bgVideoUrl: base.player.previewVideoUrl, logoOverlay: clip.logo ?? undefined, logoAsset: clip.logo ? TILE_LOGO : null, jobId: base.baseJobId,
        },
      },
      say, said: desk.said, notices: desk.notices.map((item) => item.dismiss ? { ...item, dismiss: () => set({ notices: desk.notices.filter(({ id }) => id !== item.id) }) } : item),
      question: desk.question && {
        ...desk.question, yes: { ...desk.question.yes, run: () => set({ question: null }) }, no: { ...desk.question.no, run: () => set({ question: null }) },
      },
      conflict: desk.conflict && { ...desk.conflict, keepMine: () => set({ conflict: null }), takeNewest: () => set({ conflict: null }) },
      exporting: {
        isOpen: desk.exportOpen, open: () => set({ exportOpen: true }), close: () => set({ exportOpen: false }), state: desk.exporting,
        hasMusic: hasMusic(musicNow(clip)),
        withoutMusicToo: !hasMusic(musicNow(clip)) ? null : { ...CAN, on: desk.withoutMusicToo, set: (withoutMusicToo) => set({ withoutMusicToo }) },
        start: {
          ...able(desk.exporting.step === "making" || desk.exporting.step === "pictures" ? "กำลังทำไฟล์อยู่" : null),
          run: () => {
            if (desk.exporting.step === "making" || desk.exporting.step === "pictures") return;
            const empty = clip.captions.findIndex(({ text }) => !text.trim());
            if (empty < 0) return set({ exporting: { step: clip.windows.some((window) => window.edit) ? "pictures" : "making", percent: null } as TimelineExportState });
            set({ exporting: { step: "empty-caption", cardId: clip.captionIds[empty] } });
            select({ row: "captions", id: clip.captionIds[empty] });
          },
        },
        handedOver: desk.exporting.step === "ready", expiringGrant: null,
      },
      links: {
        back: nothing, go: nothing, openProject: nothing, newProject: { ...CAN, run: nothing }, oldLook: nothing, saveAsBrand: { ...CAN, run: nothing },
      },
    };
  };
  const select = (selection: TimelineSelection | null) => {
    const card: (ClipSpan & { id: string }) | undefined = selection ? cardsOf(selection.row).find(({ id }) => id === selection.id) : undefined;
    set({ selection: card ? selection : null, ...(card && TAB_OF[selection!.row] ? { tab: TAB_OF[selection!.row] } : {}) });
    if (card && (timeMs < card.startMs || timeMs >= card.endMs)) goTo(card.startMs ? card.startMs + 20 : 0);
  };

  // ── What is given out ──
  const wrapped = new WeakMap<object, unknown>();
  /** The same thing with every call noted. What has no function in it stays the very object it is. */
  const noted = (value: unknown, path: string): unknown => {
    if (typeof value === "function") return QUIET.test(path) ? value : (...given: unknown[]) => { note(path, ...given); return value(...given); };
    if (!value || typeof value !== "object" || QUIET.test(path)) return value;
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return value;
    if (wrapped.has(value)) return wrapped.get(value);
    const entries = Object.entries(value).map(([key, item]) => {
      const called = Array.isArray(value) && item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string" ? (item as { id: string }).id : key;
      return [key, noted(item, path ? `${path}.${called}` : called)] as const;
    });
    const changed = entries.some(([key, item]) => item !== (value as Record<string, unknown>)[key]);
    const made = !changed ? value : Array.isArray(value) ? entries.map(([, item]) => item) : Object.fromEntries(entries);
    wrapped.set(value, made);
    return made;
  };
  let model: TimelineEditorModel;
  let session: ClipSession;
  let drawn: unknown[] = [];
  function refresh() {
    pressed = [addReason(), ...(commandsNow()?.commands.map(({ reason }) => reason) ?? [])].join("|");
    const from = [clip, desk, past, future, held, pressed, over];
    if (!drawn.length || drawn.some((one, place) => one !== from[place])) model = noted(lay(make(), over.model), "") as TimelineEditorModel;
    drawn = from;
    session = lay({
      ...base, name: desk.name, captions: clip.captions, overrides: clip.overrides, shown: { captions: clip.captions, overrides: clip.overrides },
      windows: clip.windows, look: clip.look, cardLen: clip.cardLen, tailHoldMs: clip.tailHoldMs, headline: clip.headline, logo: clip.logo,
      logoFile: { ...base.logoFile, asset: clip.logo ? TILE_LOGO : null }, music: musicNow(clip),
      save: desk.save, puttingPicturesIn: facts.puttingPicturesIn,
      agentChanges: facts.agent ? { windows: [clip.windows[1].index], text: [clip.captions[4]], other: ["headline"] } : null,
      player: {
        ...base.player, timeMs, playing: desk.playing, previewMuted: desk.muted, brollTransitionDefault: clip.transitionDefault,
        setTimeMs: (next) => goTo(typeof next === "function" ? next(timeMs) : next, false), setPlaying: (next) => set({ playing: typeof next === "function" ? next(desk.playing) : next }),
        togglePreviewMute: () => set({ muted: !desk.muted }),
        ...shownBy(clip),
      },
    } satisfies ClipSession, over.session);
  }
  function draw() {
    refresh();
    tell();
  }
  refresh();
  return {
    now: () => ({ model, session }),
    change: (next) => {
      over = { model: next.model ? lay(over.model ?? {}, next.model) : over.model, session: next.session ? lay(over.session ?? {}, next.session) : over.session };
      if (next.clip) clip = { ...clip, ...next.clip };
      if (next.desk) desk = { ...desk, ...next.desk };
      if (next.timeMs === undefined) draw();
      else stand(next.timeMs, true);
    },
  };
}
