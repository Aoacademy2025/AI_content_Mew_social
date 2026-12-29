/**
 * What stands in the time line, and what the commands of the middle bar do with it. Only reads: `use-timeline-editor.ts`
 * holds the clip and changes it.
 */
import type { BackgroundMusicEdit } from "@/lib/background-music";
import { MIN_BROLL_TIMELINE_WINDOW_MS, moveBrollBoundary } from "@/lib/broll-timeline-boundary";
import { shiftCaptionOverrides } from "@/lib/caption-card-editing";
import { deleteWindow, splitWindow, windowsNow } from "@/lib/broll-windows-now";
import { subtitleWaitsForHeadline } from "@/lib/face-safe-placement";
import { headlineClipMs, headlineTiming, isTimedHeadline, moveHeadlineTime, type HeadlineHookConfig } from "@/lib/headline-hook";
import type { AgentChanges, ClipPicture, ClipSession, ClipSpan, ClipWindow, ClipWords } from "../clip-session-types";
import type { WindowEdit } from "../usePostPhaseEditor";
import { mergeCaptionWithNext, splitTimeReason, type V2Caption, type V2CardOverrides } from "../subtitle-style";
import {
  hasMusic, TIMELINE, type Able, type CommandPreview, type FilmStrip, type PictureInClip, type TimelineCommand, type TimelineCommandId,
  type TimelineMove, type TimelineRows, type TimelineSelection,
} from "./types";

export const CAN: Able = { available: true, reason: null };
export const able = (reason: string | null): Able => (reason === null ? CAN : { available: false, reason });

/** Pictures are being put into the clip. */
export const GOING_IN = "กำลังใส่ภาพใหม่ รอสักครู่";
export const SPLIT_REASONS = {
  "off-card": "เลื่อนเส้นแดงมาที่ซับนี้ก่อน", short: "ซับนี้สั้นเกินจะแยก", "one-word": "ซับนี้มีคำเดียว แยกไม่ได้",
} as const;

// ── The clip ───────────────────────────────────────────────────────────────

/** The clip as the time line draws it: as it is now, or as a command would make it. */
export type ClipNow = {
  captions: V2Caption[];
  /** One for each caption. */
  captionIds: string[];
  overrides: V2CardOverrides;
  windows: ClipWindow[];
  headline: HeadlineHookConfig;
  music: ClipSession["music"];
  /** What plays, or would when it is switched on again. Null: there is nothing. */
  song: BackgroundMusicEdit | null;
  /** Loudness of the voice, 0 to 2. */
  voice: number;
  layers: { avatar: boolean; subtitles: boolean; logo: boolean };
};

/** What no command changes, with the reasons for what is off limits. Null: it is not. */
export type ClipFacts = {
  /** Without `tailHoldMs`. */
  durationMs: number;
  tailHoldMs: number;
  uploaded: boolean;
  /** Null: the clip has no presenter. */
  presenterSpans: readonly ClipSpan[] | null;
  canHidePresenter: string | null;
  canMovePresenter: string | null;
  canChangePictures: string | null;
  /** Edges and settings, also while pictures are being put in. */
  canSetPictures: string | null;
  /** Splits and deletes, beside what `canSetPictures` says. */
  canCutPictures: string | null;
  /** The windows of the present base, and what waits for them. Splits and deletes are made of the two. */
  base: { windows: readonly unknown[]; edits: ReadonlyMap<number, WindowEdit> };
  canChangeMusic: string | null;
  canChangeVoice: string | null;
  voice: { src: string | null; spoken: ClipSpan[] };
  songTitle: (track: string | null) => string;
  songFile: (track: string | null) => string | null;
  byAgent: AgentChanges | null;
  /** Subtitle cards as the file shows them. */
  shownWords: (words: ClipWords) => ClipWords;
  /** There is a place in these words where a card can be cut in two. */
  canCut: (text: string) => boolean;
  /** Where the subtitles stand, in % from the top. */
  subtitleTop: number;
};

/** The switches beside the names of the rows. They live as long as the page. */
export type RowSwitches = Record<"captions" | "headline" | "presenter" | "voice" | "music", (on: boolean) => void>;

export type ClipView = { clip: ClipNow; facts: ClipFacts; rows: TimelineRows; selection: TimelineSelection | null };

/** Where the title stands. One with a time of its own may stand over the held end too. */
export function headlineSpan({ headline }: Pick<ClipNow, "headline">, { durationMs, tailHoldMs }: Pick<ClipFacts, "durationMs" | "tailHoldMs">): ClipSpan {
  if (!isTimedHeadline(headline)) return { startMs: 0, endMs: Math.min(headline.leaveAtMs ?? headline.durationMs, durationMs) };
  const time = headlineTiming(headline, headlineClipMs(headline, durationMs, tailHoldMs));
  return { startMs: time.startMs, endMs: time.startMs + time.durationMs };
}
export const WHOLE_CLIP_TITLE = "พาดหัวอยู่ทั้งคลิป ปิดทั้งคลิปก่อนแล้วค่อยย้าย";

/** Stays the same when an earlier split is taken away: a new half is known by the window it was cut from. */
export const pictureId = ({ index, baseIndex = index }: Pick<ClipWindow, "index" | "baseIndex">) =>
  (baseIndex === index ? `picture-${index}` : `picture-${baseIndex}-2`);

// ── Keeping what did not change ────────────────────────────────────────────

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype);

/** `next`, with everything in it that says the same as before being the very same object as before. */
export function keep<T>(before: unknown, next: T): T {
  if (Object.is(before, next) || !isPlain(before) || !isPlain(next) || Array.isArray(before) !== Array.isArray(next)) return next;
  const names = Object.keys(next);
  const kept = names.map((name) => keep(before[name], next[name]));
  const same = names.length === Object.keys(before).length && names.every((name, place) => name in before && Object.is(kept[place], before[name]));
  if (same) return before as T;
  return (Array.isArray(next) ? kept : Object.fromEntries(names.map((name, place) => [name, kept[place]]))) as T;
}

// ── Ids of the cards ───────────────────────────────────────────────────────

const sameCard = (one: V2Caption | undefined, other: V2Caption | undefined) =>
  !!one && !!other && one.text === other.text && one.startMs === other.startMs && one.endMs === other.endMs;

/**
 * The ids of a list that came from somewhere else. As many cards as before are the same cards, whatever is in them: a
 * save, a moved edge and an agent's new word change no id. Of a longer or shorter one, those at both ends that are still
 * the same keep theirs.
 */
export function alignIds(before: { captions: V2Caption[]; ids: string[] } | null, captions: V2Caption[], fresh: () => string): string[] {
  if (!before) return captions.map(fresh);
  const { captions: old, ids } = before;
  if (old.length === captions.length) return ids;
  const fewer = Math.min(old.length, captions.length);
  let front = 0;
  while (front < fewer && sameCard(old[front], captions[front])) front += 1;
  let end = 0;
  while (end < fewer - front && sameCard(old[old.length - 1 - end], captions[captions.length - 1 - end])) end += 1;
  const middle = captions.length - front - end;
  // A card that was cut or joined goes on under its own id.
  const goesOn = old.length - front - end > 0 && middle > 0 ? [ids[front]] : [];
  return [...ids.slice(0, front), ...goesOn, ...Array.from({ length: middle - goesOn.length }, fresh), ...ids.slice(old.length - end)];
}

// ── Rows ───────────────────────────────────────────────────────────────────

const stripOf = (picture: ClipPicture | null): FilmStrip | null => picture && { src: picture.src, still: picture.still, startSec: picture.atSec ?? 0 };
const FIXED = { start: null, end: null, whole: null };

export function rowsOf(clip: ClipNow, facts: ClipFacts, set: RowSwitches): TimelineRows {
  const { windows, headline, music, song, layers } = clip;
  const { durationMs, presenterSpans, byAgent } = facts;
  const wholeClip = { startMs: 0, endMs: durationMs };
  const titleMoves = able(headline.wholeClip ? WHOLE_CLIP_TITLE : null);
  const joint = (other: ClipWindow | undefined, touches: boolean) => (other && touches ? able(facts.canSetPictures) : null);
  return {
    pictures: {
      shown: null,
      cards: windows.map((window, place) => {
        const [before, after] = [windows[place - 1], windows[place + 1]];
        return {
          id: pictureId(window), ...(window.place === undefined ? {} : { place: window.place }), startMs: window.startMs, endMs: window.endMs, windowIndex: window.index, number: place + 1,
          strip: stripOf(window.picture), waits: window.edit !== null, enabled: window.enabled,
          byAgent: byAgent?.windows.includes(window.index) ?? false,
          moves: { start: joint(before, before?.endMs === window.startMs), end: joint(after, after?.startMs === window.endMs), whole: null },
        };
      }),
    },
    captions: {
      shown: { ...CAN, on: layers.subtitles, set: set.captions },
      cards: clip.captions.map(({ text, startMs, endMs }, index) => ({
        id: clip.captionIds[index], startMs, endMs, index, number: index + 1, text, empty: !text.trim(),
        picture: windows.find((window) => window.startMs <= startMs && startMs < window.endMs)?.picture ?? null,
        moves: { start: CAN, end: CAN, whole: CAN },
        byAgent: byAgent?.text.some((span) => span.startMs < endMs && span.endMs > startMs) ?? false,
      })),
    },
    headline: {
      shown: headline.headline.trim() ? { ...CAN, on: headline.enabled, set: set.headline } : null,
      cards: headline.headline.trim() ? [{
        id: "headline-0", ...headlineSpan(clip, facts), text: headline.headline,
        moves: { start: titleMoves, end: titleMoves, whole: titleMoves },
        byAgent: byAgent?.other.includes("headline") ?? false,
      }] : [],
    },
    presenter: presenterSpans && {
      shown: { ...able(facts.canHidePresenter), on: layers.avatar, set: set.presenter },
      cards: presenterSpans.map((span, place) => ({ ...span, id: `presenter-${place}`, moves: FIXED, byAgent: false })),
    },
    // A voice that is only inside the film has no switch.
    voice: { shown: facts.canChangeVoice === null ? { ...CAN, on: clip.voice > 0, set: set.voice } : null, cards: [{ ...wholeClip, ...facts.voice, id: "voice-0", moves: FIXED, byAgent: false }] },
    music: {
      shown: song && { ...able(facts.canChangeMusic), on: hasMusic(music), set: set.music },
      cards: song ? [{
        ...wholeClip, id: "music-0", title: facts.songTitle(song.track), src: facts.songFile(song.track), moves: FIXED,
        byAgent: byAgent?.other.includes("music") ?? false,
      }] : [],
    },
  };
}

export const cardOf = (rows: TimelineRows, selection: TimelineSelection | null) =>
  (selection && rows[selection.row]?.cards.find(({ id }) => id === selection.id)) || null;
export const chosenCaption = ({ clip, selection }: Pick<ClipView, "clip" | "selection">) =>
  selection?.row === "captions" ? clip.captionIds.indexOf(selection.id) : -1;
/** Its place in `windows`, not its `index`. */
export const chosenPicture = ({ clip, selection }: Pick<ClipView, "clip" | "selection">) =>
  selection?.row === "pictures" ? clip.windows.findIndex((window) => pictureId(window) === selection.id) : -1;

// ── Words ──────────────────────────────────────────────────────────────────

/** Cards, their ids and their colours: they change together. */
export type Words = Pick<ClipNow, "captions" | "captionIds" | "overrides">;

const withoutCard = ({ captionIds, overrides }: Words, index: number): Pick<Words, "captionIds" | "overrides"> => ({
  captionIds: captionIds.filter((_, at) => at !== index),
  overrides: shiftCaptionOverrides(overrides, { from: index + 1, delta: -1, dropIndex: index }),
});
export const mergeWords = (words: Words, index: number): Words =>
  ({ captions: mergeCaptionWithNext(words.captions, index), ...withoutCard(words, index + 1) });
export const deleteWords = (words: Words, index: number): Words =>
  ({ captions: words.captions.filter((_, at) => at !== index), ...withoutCard(words, index) });
/** `captions`: with this card cut in two. Both halves have its colours. */
export const splitWords = (words: Words, index: number, captions: V2Caption[], id: string): Words => {
  const overrides = shiftCaptionOverrides(words.overrides, { from: index + 1, delta: 1 });
  if (words.overrides[index]) overrides[index + 1] = { ...words.overrides[index] };
  return { captions, captionIds: [...words.captionIds.slice(0, index + 1), id, ...words.captionIds.slice(index + 1)], overrides };
};

/** Why no card can be added here. */
export const addReason = ({ captions }: Pick<Words, "captions">, timeMs: number, durationMs: number): string | null =>
  captions.some((one) => timeMs > one.startMs - TIMELINE.captionMinMs && timeMs < one.endMs) ? "ตรงนี้มีซับแล้ว"
    : timeMs > durationMs - TIMELINE.captionMinMs ? "ท้ายคลิปเหลือเวลาไม่พอ" : null;
/** An empty card at this time, as long as there is room, at most a second. */
export function addWords(words: Words, timeMs: number, durationMs: number, id: string): { words: Words; index: number } {
  const after = words.captions.findIndex(({ startMs }) => startMs > timeMs);
  const index = after < 0 ? words.captions.length : after;
  const card: V2Caption = { text: "", startMs: timeMs, endMs: Math.min(timeMs + 1_000, words.captions[index]?.startMs ?? durationMs), tag: "body" };
  return {
    index,
    words: {
      captions: [...words.captions.slice(0, index), card, ...words.captions.slice(index)],
      captionIds: [...words.captionIds.slice(0, index), id, ...words.captionIds.slice(index)],
      overrides: shiftCaptionOverrides(words.overrides, { from: index, delta: 1 }),
    },
  };
}

/**
 * Cards at their new times, each between the one before it and the next one that does not move, never shorter than
 * `captionMinMs`. `landed`: where the moved edge came to stand, or the start of the whole card. Null: there is no such card.
 */
export function moveWords(
  captions: V2Caption[], cards: Extract<TimelineMove, { row: "captions" }>["cards"], durationMs: number,
): { captions: V2Caption[]; landed: number } | null {
  if (!cards.length || cards.some(({ index }) => !captions[index])) return null;
  const next = captions.slice();
  for (const { index, startMs, endMs } of [...cards].sort((one, other) => one.index - other.index)) {
    const until = cards.some((one) => one.index === index + 1) ? durationMs : next[index + 1]?.startMs ?? durationMs;
    const from = Math.round(Math.max(next[index - 1]?.endMs ?? 0, Math.min(startMs, until - TIMELINE.captionMinMs)));
    next[index] = { ...next[index], startMs: from, endMs: Math.round(Math.min(until, Math.max(from + TIMELINE.captionMinMs, endMs))) };
  }
  const [was, is] = [captions[cards[0].index], next[cards[0].index]];
  return { captions: next, landed: is.endMs !== was.endMs && is.startMs === was.startMs ? is.endMs : is.startMs };
}

// ── Commands ───────────────────────────────────────────────────────────────

/** The joint that makes a picture longer by this much, and where it lands. Null: it cannot move. */
export function jointBy(windows: readonly ClipWindow[], place: number, ms: number) {
  // The last one has no joint at its end: it gets shorter and longer at its start.
  const last = place === windows.length - 1;
  const [left, right] = last ? [windows[place - 1], windows[place]] : [windows[place], windows[place + 1]];
  if (!left || !right || left.endMs !== right.startMs) return null;
  const moved = moveBrollBoundary(windows, left.index, left.endMs + (last ? -ms : ms));
  return moved && moved.boundaryMs !== left.endMs ? { left, right, fromMs: left.endMs, toMs: moved.boundaryMs } : null;
}

const SHORTEST_PICTURE_MS = MIN_BROLL_TIMELINE_WINDOW_MS;
type CutRoom = { fromMs: number; toMs: number } | null;
/** By the pictures of a clip as they are now: they are another object after every change. */
const cutRooms = new WeakMap<ClipFacts["base"], Map<string, CutRoom>>();
/** Where this window can be cut, by a trial at both ends of the room. Asked with every step of the red line, so it is found
 *  once for each layout. Null: nowhere. */
function cutRoom({ base }: ClipFacts, { index, startMs, endMs }: ClipWindow): CutRoom {
  const rooms = cutRooms.get(base) ?? new Map<string, CutRoom>();
  cutRooms.set(base, rooms);
  const name = `${index} ${startMs} ${endMs}`;
  const known = rooms.get(name);
  if (known !== undefined) return known;
  const [first, last] = [startMs + SHORTEST_PICTURE_MS, endMs - SHORTEST_PICTURE_MS];
  // The film may stand between two milliseconds there.
  const canCut = (ms: number) => ms >= first && ms <= last && splitWindow(base.windows, base.edits, index, ms) !== null;
  const fromMs = [first, first + 1].find(canCut);
  const toMs = [last, last - 1].find(canCut);
  const room = fromMs === undefined || toMs === undefined ? null : { fromMs, toMs };
  rooms.set(name, room);
  return room;
}
/** Why the chosen picture cannot be cut at this time. */
export function pictureSplitReason({ clip, facts, selection }: Pick<ClipView, "clip" | "facts" | "selection">, timeMs: number): string | null {
  const window = clip.windows[chosenPicture({ clip, selection })];
  if (!window) return null;
  const off = facts.canSetPictures ?? facts.canCutPictures;
  if (off) return off;
  const { index, baseIndex = index } = window;
  if (baseIndex !== index || clip.windows.some((one) => one !== window && one.baseIndex === index)) return "ใส่ภาพที่แยกไว้ลงคลิปก่อน แล้วแยกต่อได้";
  const cutMs = Math.round(timeMs);
  if (cutMs < window.startMs || cutMs > window.endMs) return "เลื่อนเส้นแดงมาที่ภาพนี้ก่อน";
  if (window.endMs - window.startMs < 2 * SHORTEST_PICTURE_MS) return "ภาพนี้สั้นเกินจะแยก";
  if (cutMs - window.startMs < SHORTEST_PICTURE_MS || window.endMs - cutMs < SHORTEST_PICTURE_MS) return "เส้นแดงใกล้ขอบภาพเกินไป";
  const room = cutRoom(facts, window);
  if (!room) return "แยกภาพตรงนี้ไม่ได้";
  return cutMs < room.fromMs || cutMs > room.toMs ? "เส้นแดงใกล้ขอบภาพเกินไป" : null;
}
/** Why the chosen picture cannot go. */
function pictureDeleteReason({ clip, facts, selection }: Pick<ClipView, "clip" | "facts" | "selection">): string | null {
  const off = facts.canSetPictures ?? facts.canCutPictures;
  if (off) return off;
  if (clip.windows.length < 2) return "คลิปต้องมีภาพอย่างน้อยหนึ่งภาพ";
  const window = clip.windows[chosenPicture({ clip, selection })];
  return window && deleteWindow(facts.base.windows, facts.base.edits, window.index) ? null : "ลบภาพนี้ไม่ได้";
}
/** The title with its start at this time, or as near as its length allows. */
export const headlineAt = (view: Pick<ClipView, "clip" | "facts">, timeMs: number) =>
  moveHeadlineTime(headlineSpan(view.clip, view.facts), "whole", timeMs, view.facts);
/** Why the title cannot start at this time. */
export function headlineHereReason(view: Pick<ClipView, "clip" | "facts">, timeMs: number): string | null {
  const { headline } = view.clip;
  if (!headline.enabled) return "เปิดพาดหัวก่อน";
  if (headline.wholeClip) return WHOLE_CLIP_TITLE;
  return headlineAt(view, timeMs).startMs === headlineSpan(view.clip, view.facts).startMs ? "พาดหัวอยู่ตรงนี้แล้ว" : null;
}

/** The pictures without this one. The one before it plays on; of the first, the next one begins sooner. */
function withoutWindow({ windows }: ClipNow, { base }: ClipFacts, place: number): ClipWindow[] {
  const edits = deleteWindow(base.windows, base.edits, windows[place].index);
  const rows = edits && windowsNow(base.windows, edits, windows);
  const left = windows.filter((_, at) => at !== place);
  // They keep their numbers here, so their cards stay the same cards.
  return rows?.length === left.length
    ? left.map((one, at) => ({ ...one, startMs: rows[at].startMs, endMs: rows[at].endMs, place: at, window: rows[at].window })) : left;
}

/** Without its music. The song is remembered (`song`). */
const silent = (clip: ClipNow): ClipNow => ({ ...clip, music: { ...clip.music, value: { ...clip.music.value, track: null, ducking: false }, changed: true } });

/** The clip with a command done. Null: it opens something, or needs more than that. */
function madeBy(id: TimelineCommandId, view: ClipView, timeMs: number): ClipNow | null {
  const { clip, selection } = view;
  const index = chosenCaption({ clip, selection });
  switch (id) {
    case "caption-merge": return { ...clip, ...mergeWords(clip, index) };
    case "caption-delete": return { ...clip, ...deleteWords(clip, index) };
    case "headline-remove": return { ...clip, headline: { ...clip.headline, enabled: false } };
    case "headline-here": {
      const { startMs, endMs } = headlineAt(view, timeMs);
      return { ...clip, headline: { ...clip.headline, startMs: startMs || undefined, durationMs: endMs - startMs, leaveAtMs: undefined } };
    }
    case "picture-delete": return { ...clip, windows: withoutWindow(clip, view.facts, chosenPicture(view)) };
    case "presenter-shown": return clip.layers.avatar ? { ...clip, layers: { ...clip.layers, avatar: false } } : null;
    case "music-remove": return silent(clip);
    default: return null;
  }
}

/** Why the chosen caption cannot be cut at this time. */
export const splitReason = (view: Pick<ClipView, "clip" | "facts" | "selection">, timeMs: number): string | null => {
  const card = view.clip.captions[chosenCaption(view)];
  const reason = splitTimeReason(card, timeMs) ?? (card && !view.facts.canCut(card.text) ? "one-word" : null);
  return reason && SPLIT_REASONS[reason];
};

/** `run` gives the same function for the same command every time. */
export function commandsOf(view: ClipView, timeMs: number, run: (id: TimelineCommandId) => () => void): { name: string; commands: TimelineCommand[] } | null {
  const { clip, facts, rows, selection } = view;
  if (!selection || !cardOf(rows, selection)) return null;
  const command = (id: TimelineCommandId, name: string, reason: string | null): TimelineCommand => ({ id, name, ...able(reason), run: run(id) });
  switch (selection.row) {
    case "captions": {
      const index = chosenCaption(view);
      return {
        name: `ซับ ${index + 1}`,
        commands: [
          command("caption-split", "แยกตรงเส้นแดง", splitReason(view, timeMs)),
          command("caption-merge", "รวมกับถัดไป", index === clip.captions.length - 1 ? "นี่คือซับสุดท้าย" : null),
          command("caption-delete", "ลบ", clip.captions.length === 1 ? "คลิปต้องมีซับอย่างน้อยหนึ่งแผ่น" : null),
        ],
      };
    }
    case "pictures": {
      const place = chosenPicture(view);
      const by = (ms: number) => facts.canSetPictures ?? (jointBy(clip.windows, place, ms) ? null : ms < 0 ? "ภาพนี้สั้นสุดแล้ว" : "ภาพนี้ยาวสุดแล้ว");
      return {
        name: `ภาพ ${place + 1}`,
        commands: [
          command("picture-change", "เปลี่ยนภาพ", facts.canChangePictures),
          command("picture-split", "แยกตรงเส้นแดง", pictureSplitReason(view, timeMs)),
          command("picture-shorter", "สั้นลง", by(-TIMELINE.pictureStepMs)),
          command("picture-longer", "ยาวขึ้น", by(TIMELINE.pictureStepMs)),
          command("picture-delete", "ลบ", pictureDeleteReason(view)),
        ],
      };
    }
    case "headline": return {
      name: "พาดหัว",
      commands: [
        command("headline-write", "แก้คำ", null),
        command("headline-here", "ย้ายมาตรงเส้นแดง", headlineHereReason(view, timeMs)),
        command("headline-remove", "เอาออก", clip.headline.enabled ? null : "คลิปนี้ไม่มีพาดหัวแล้ว"),
      ],
    };
    case "presenter": return {
      name: "พิธีกร",
      commands: [
        command("presenter-corner", "ย้ายมุม", facts.canMovePresenter),
        command("presenter-place", "ปรับตำแหน่ง", facts.canMovePresenter),
        command("presenter-shown", clip.layers.avatar ? "ซ่อน" : "แสดง", facts.canHidePresenter),
      ],
    };
    case "voice": return {
      name: "เสียงพูด", commands: [command("voice-muted", clip.voice > 0 ? "ปิดเสียงพูด" : "เปิดเสียงพูด", facts.canChangeVoice)],
    };
    case "music": return {
      name: "เพลง",
      commands: [
        command("music-change", "เปลี่ยนเพลง", facts.canChangeMusic),
        command("music-remove", "เอาออก", facts.canChangeMusic ?? (hasMusic(clip.music) ? null : "คลิปนี้ไม่มีเพลงแล้ว")),
      ],
    };
  }
}

/** What a command would do to the clip, without doing it (`CommandPreview`). Null: it is off limits, or has nothing to show. */
export function previewOf(id: TimelineCommandId, view: ClipView, timeMs: number, set: RowSwitches): CommandPreview | null {
  const { clip, facts, rows, selection } = view;
  const pressed = commandsOf(view, timeMs, () => () => {})?.commands.find((one) => one.id === id);
  if (!pressed?.available) return null;
  if (id === "picture-shorter" || id === "picture-longer") {
    const joint = jointBy(clip.windows, chosenPicture(view), id === "picture-longer" ? TIMELINE.pictureStepMs : -TIMELINE.pictureStepMs);
    if (!joint) return null;
    const { left, right, fromMs, toMs } = joint;
    const startMs = Math.min(fromMs, toMs);
    // Whoever wins the stretch: the left one goes on, the right one begins sooner.
    const strip = stripOf((toMs > fromMs ? left : right).picture);
    if (strip && toMs > fromMs) strip.startSec += (startMs - left.startMs) / 1_000;
    return { id, done: null, mark: { row: "pictures", startMs, endMs: Math.max(fromMs, toMs), words: id === "picture-longer" ? "+" : "−", strip } };
  }
  const copy = madeBy(id, view, timeMs);
  if (!copy) return null;
  const { cards } = rows.captions;
  const next = rowsOf(copy, facts, set);
  const numbers = new Map([...cards, ...rows.pictures.cards].map((card) => [card.id, card.number]));
  const numbered = <Card extends { id: string; number: number }>(some: Card[]) => some.map((one) => ({ ...one, number: numbers.get(one.id) ?? one.number }));
  const [card, after] = cards.slice(Math.max(0, chosenCaption(view)));
  const { headline } = copy;
  return {
    id,
    done: {
      words: `ถ้ากด${pressed.name}`,
      rows: {
        ...next, captions: { ...next.captions, cards: numbered(next.captions.cards) }, pictures: { ...next.pictures, cards: numbered(next.pictures.cards) },
      },
      selection: cardOf(next, selection) ? selection : null,
      clip: {
        shown: facts.shownWords(copy), windows: copy.windows, headline,
        player: {
          layerVisibility: copy.layers,
          subtitleSuppressionEndMs: headline.enabled && subtitleWaitsForHeadline(facts.subtitleTop, headline) ? headlineSpan(copy, facts).endMs : 0,
        },
      },
    },
    mark: id === "caption-delete" ? { row: "captions", startMs: card.startMs, endMs: card.endMs, words: "ไม่มีซับ", strip: null }
      : id === "caption-merge" ? { row: "captions", startMs: card.startMs, endMs: after.endMs, words: null, strip: null }
      : id === "headline-here" ? { row: "headline", ...headlineSpan(copy, facts), words: null, strip: null }
      : id === "picture-delete" ? deleted(rows, chosenPicture(view)) : null,
  };
}
const deleted = ({ pictures: { cards } }: TimelineRows, place: number): CommandPreview["mark"] => {
  const { startMs, endMs } = cards[place];
  return { row: "pictures", startMs, endMs, words: place ? `ภาพ ${place} เล่นต่อ` : "ภาพ 2 เริ่มแทน", strip: null };
};

// ── "ใช้ซ้ำจากคลิปนี้" ───────────────────────────────────────────────────────

/** A file with what the server or the search said about it. `clipDuration` in seconds, missing for a still. */
export type PictureFile = Pick<PictureInClip, "src" | "picture" | "keyword" | "clipDuration">;

/**
 * Every file that another place can take: those of the places first, then those at no place now. `film`: what is in the
 * clip, under what waits. `before`: what was chosen since the page was opened. `files`: what is known of each by its `src`.
 */
export function reusable({ windows, film, before, chosen }: {
  windows: readonly ClipWindow[];
  film: readonly (PictureFile | null)[];
  before: readonly PictureFile[];
  /** The place of the chosen picture, or -1. */
  chosen: number;
}): PictureInClip[] {
  const facts = new Map<string, PictureFile>();
  for (const file of [...film, ...before]) if (file) facts.set(file.src, { ...facts.get(file.src), ...file });
  const all = new Map<string, PictureInClip>();
  const add = (picture: ClipPicture | null, place = -1) => {
    // A moment of a film is a scene drawn by code or the person's own film.
    if (!picture || picture.atSec !== undefined) return;
    const { keyword = null, clipDuration } = facts.get(picture.src) ?? {};
    const one = all.get(picture.src)
      ?? { src: picture.src, picture, keyword, ...(picture.still || clipDuration === undefined ? {} : { clipDuration }), numbers: [], inUse: false };
    all.set(picture.src, place < 0 ? one : { ...one, numbers: [...one.numbers, place + 1], inUse: one.inUse || place === chosen });
  };
  windows.forEach(({ picture, edit }, place) => {
    if (edit?.src && edit.kind !== "ai" && !facts.has(edit.src)) facts.set(edit.src, { src: edit.src, picture: picture!, keyword: edit.keyword ?? null, clipDuration: edit.clipDuration });
    if (edit?.kind !== "ai") add(picture, place);
  });
  windows.forEach(({ first }) => { if (first.state === "there") add(first.picture); });
  film.forEach((file) => add(file?.picture ?? null));
  before.forEach((file) => add(file.picture));
  return [...all.values()];
}
