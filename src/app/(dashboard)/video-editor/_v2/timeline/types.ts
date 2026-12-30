/**
 * The contract of the detailed editor (`docs/plans/2026-12-29-timeline-editor.md`): what the page knows about a clip and
 * may do with it (`TimelineEditorModel`), and the props of every part. Each part is built and looked at alone on the
 * sample models of `scripts/fixtures/timeline-editor.ts`; `TimelineEditor` is handed the parts and puts them together.
 *
 * The rules all parts keep:
 * - A part imports no part of another task and calls no hook of the old editor. Shared are this file, `MoreSettings`,
 *   the pure files in `src/lib`, the kit (`src/components/create/kit.tsx`) and the preview layers of the clip pages.
 * - What belongs to the CLIP is in the model. What belongs to the account or to a library is asked by the part itself,
 *   as on the clip edit page: the song list, a picture search, the project list, minutes and credits.
 * - Whatever can be off is `Able`. It is drawn off limits and says its `reason` when pressed (`press`). Never nothing.
 *   Something that does not exist for this clip at all is null: then it is not drawn.
 * - A setter shows its change at once and returns nothing, unless it says so. The page saves by itself (`save`), and
 *   every change is one step of `history`. Changes of one hand movement (a slider, a card, the subtitles on the clip)
 *   stand between `drag.start()` and `drag.commit()` and are one step together.
 * - Times are whole milliseconds of the clip unless a name says seconds. Two come from the old editor and are seconds too:
 *   `clipDuration` of a picture (`PictureChoice`, `WindowEdit`: how long its film is) and `ClipPicture.atSec`.
 * - The model keeps its identity while only the time runs, and `rows`, `words.captions` and `picture.windows` theirs
 *   until something in them changes, so parts and rows can be memoised. Whoever shows the time reads `clock` (`useTime`).
 * - While pointer or keyboard focus is on a command, a computer shows what it would do (`commandPreview`). The model holds
 *   which command that is and a copy of the rows with it done. Buttons only report (`pointsAt`), the others only draw.
 *   Nothing is changed: no save, no request, no step, and what is in the model stays the very same objects.
 * - Fields marked "Round 2" are missing until the server can do it. Missing means: not drawn.
 */
import {
  useSyncExternalStore, type ComponentProps, type ComponentType, type FocusEvent, type PointerEvent, type ReactNode,
} from "react";
import type { AiPictureOrder } from "@/lib/ai-picture-orders";
import type { BackgroundMusicEdit, SpeechSegment } from "@/lib/background-music";
import type { BrollFit, BrollTransition, BrollTransitionEdit } from "@/lib/broll-window-style";
import type { HeadlineHookConfig, HeadlineHookSuggestion } from "@/lib/headline-hook";
import type { LogoEntitlementState } from "@/lib/logo-entitlement";
import type { LogoOverlayConfig } from "@/lib/logo-overlay";
import type { MotionBrandCi, MotionTemplateConfig, MotionThemeId } from "@/lib/motion-broll-catalog";
import type { HeroSocialHandoffInput } from "@/lib/social-post-handoff";
import type { ActiveStylePackId } from "@/lib/style-pack-catalog";
import type { LoanwordSpan } from "@/lib/thai-loanwords";
import type { HeadlineEditorStylePreset, LogoEditorStylePreset, SubtitleEditorStylePreset } from "@/lib/editor-style-preset-contract";
import type { AvatarAdjustOverlay } from "../AvatarAdjustOverlay";
import type {
  AiPictureRight,
  ClipPicture,
  ClipSaveState,
  ClipSession,
  ClipSpan,
  ClipWindow,
  PictureChoice,
} from "../clip-session-types";
import type { V2Caption, V2CardLen, V2CardOverrides, V2SubConfig } from "../subtitle-style";
import type { LogoOverlayEditor } from "../useLogoOverlayEditor";
import type { PostPhaseEditor, WindowEdit } from "../usePostPhaseEditor";

// ── Small shared things ────────────────────────────────────────────────────

/** Can it be used now? If not, `reason` is the Thai sentence that is said when it is pressed. */
export type Able = { available: true; reason: null } | { available: false; reason: string };

/** Something to press. `run` does nothing while it is off limits. */
export type Command<Given extends unknown[] = []> = Able & { run: (...given: Given) => void };

/** Something that is on or off. */
export type Switch = Able & { on: boolean; set: (on: boolean) => void };

/** Which of the two layouts is on the screen, by the names the usage events have for them. */
export const surface = () => (window.innerWidth < TIMELINE.computerFromPx ? "mobile" : "desktop");

/** Presses it, or says why it cannot be pressed (`TimelineEditorModel.say`). For every button of the page. */
export function press<Given extends unknown[]>(command: Command<Given>, say: (words: string) => void, ...given: Given) {
  if (command.available) command.run(...given);
  else say(command.reason);
}

/** Numbers that more than one part goes by. Limits of a tool are in its own file in `src/lib`. */
export const TIMELINE = {
  /** The shortest a caption may become, by its own edge, by its neighbour's or by a split. */
  captionMinMs: 300,
  /** A caption can be split from here on: two halves of the shortest. */
  captionSplitMinMs: 600,
  /** A caption's edge moves in these steps. */
  captionStepMs: 10,
  /** "สั้นลง" and "ยาวขึ้น" of a picture. */
  pictureStepMs: 500,
  /** Left and right arrow on a chosen card or edge, and with Shift. */
  keyStepMs: 100,
  keyLongStepMs: 1_000,
  /** "ช่วยวางชิด" pulls from this near. */
  snapPx: 8,
  /** So long the pointer or the focus is on a command before its preview comes. */
  previewAfterMs: 120,
  /** So far the pointer moves after a press before another preview comes. */
  previewAgainPx: 4,
  /** From this width on the page has all columns; below it the caption list stands behind a button. */
  wideFromPx: 1_280,
  /** Below this width it is the phone layout. */
  computerFromPx: 1_024,
} as const;

// ── Time ───────────────────────────────────────────────────────────────────

/**
 * Where the red line is. Apart from the model, because it changes with every frame while the clip plays. While it
 * plays, listeners are called once per frame. For a component: `useTime(clock)`; for a line that only moves: `subscribe`.
 */
export type TimelineClock = { now: () => number; subscribe: (listener: () => void) => () => void };

export const useTime = (clock: TimelineClock) => useSyncExternalStore(clock.subscribe, clock.now, clock.now);

export type TimelineTransport = {
  clock: TimelineClock;
  playing: boolean;
  /** What the clip lasts with `picture.tailHold`. This is the end of the ruler. */
  durationMs: number;
  /** Keys: space. */
  toggle: () => void;
  pause: () => void;
  /** Stays inside the clip. A movement of the red line calls it for every step. Keys: arrows, 1 s, while no card has the focus. */
  seek: (ms: number) => void;
  /** Sound while watching. Not in the file. */
  muted: boolean;
  setMuted: (muted: boolean) => void;
  /** 0 to 1 */
  volume: number;
  setVolume: (volume: number) => void;
  /** "ดู 3 วิแรก": plays the opening and goes back to where it was. A second press stops it. */
  opening: Command & {
    playing: boolean;
    /** After it: the opening looks dark. `keep`: "คงไว้"; `fix`: "แก้ช็อตแรก", chooses the first picture. Null: nothing to say. */
    advice: { words: string; keep: () => void; fix: () => void } | null;
  };
};

// ── Rows and cards of the time line ────────────────────────────────────────

/** From top to bottom. Their names on the page: ภาพ, ซับ, พาดหัว, พิธีกร, เสียงพูด, เพลง. */
export type TimelineRowId = "pictures" | "captions" | "headline" | "presenter" | "voice" | "music";

export type TimelineCard = ClipSpan & {
  /** Stays the same while it is the same card, also when cards before it come and go. For keys, focus and selection. */
  id: string;
  /**
   * What of it can be taken by the hand. Null: nothing to take there, no grip is drawn. `end` of a picture is the joint
   * with the next one, `start` the joint with the one before.
   */
  moves: { start: Able | null; end: Able | null; whole: Able | null };
  /** An AI agent changed it and the person has not since: the small sign "AI แก้". */
  byAgent: boolean;
};

/** A film or image and the second of it that stands at the start of the card. */
export type FilmStrip = { src: string; still: boolean; startSec: number };

export type PictureCard = TimelineCard & {
  /** `ClipWindow.index`: the number the functions of `picture` want. */
  windowIndex: number;
  /** `ClipWindow.place`: only while splits or deletes wait. */
  place?: number;
  /** The "4" of "ภาพ 4". */
  number: number;
  /** Where its small frames come from. A waiting picture has its own file. Null: plain colour. */
  strip: FilmStrip | null;
  /** Chosen or moved, and not in the clip yet. */
  waits: boolean;
  /** Switched off: presenter or ground shows. */
  enabled: boolean;
};

export type CaptionCard = TimelineCard & {
  /** Its place in `words.captions`, from 0: the number the functions of `words` want. */
  index: number;
  /** The "1" of "ซับ 1". */
  number: number;
  text: string;
  /** Without letters. It is marked, and no file can be made with it. */
  empty: boolean;
  /** For the list: the picture that is on screen at its start. */
  picture: ClipPicture | null;
};

export type HeadlineCard = TimelineCard & { text: string };
/** One stretch with the presenter: the whole clip, or its beginning and end. */
export type PresenterCard = TimelineCard;
/** One, as long as the voice. */
export type VoiceCard = TimelineCard & {
  /** Where somebody speaks. The row is drawn from it when `src` cannot be read. */
  spoken: SpeechSegment[];
  /** The file, for its wave. Null: it is only inside the film. */
  src: string | null;
};
/** One, over the whole clip: the song begins again when it is shorter. */
export type MusicCard = TimelineCard & {
  /** The name of the song. "เพลงของคลิปนี้" for the clip's own when that is no file of the library. */
  title: string;
  /** Its file, for its wave. Null: it is only inside the film. */
  src: string | null;
};

export type TimelineRow<Card extends TimelineCard = TimelineCard> = {
  cards: Card[];
  /**
   * The eye or speaker beside its name. Null: this row has none. Off, the row stays with its cards drawn quietly, and
   * on again brings everything back (the song with its loudness, the headline with its words).
   */
  shown: Switch | null;
};

export type TimelineRows = {
  /** One after the other without a gap, or with one where the presenter fills the screen. [] for a clip without. */
  pictures: TimelineRow<PictureCard>;
  captions: TimelineRow<CaptionCard>;
  /** No card: there is no headline. */
  headline: TimelineRow<HeadlineCard>;
  /** Null: the clip has no presenter, the row is not drawn. */
  presenter: TimelineRow<PresenterCard> | null;
  voice: TimelineRow<VoiceCard>;
  /**
   * `shown.on` is `MusicTool.isOn`. Off, the card is the song that comes back. No card, and `shown` null: there is no
   * music and no song to bring back.
   */
  music: TimelineRow<MusicCard>;
};

export type TimelineSelection = { row: TimelineRowId; id: string };

// ── Moving things ──────────────────────────────────────────────────────────

/** Where something was moved to. The time line has already kept the limits and "ช่วยวางชิด"; the model checks them again. */
export type TimelineMove =
  /** The card and, when it took time from it, its neighbour. By `CaptionCard.index`. */
  | { row: "captions"; cards: ({ index: number } & ClipSpan)[] }
  /** The joint after this window, both pictures move. */
  | { row: "pictures"; leftIndex: number; timeMs: number }
  /** Its end. Round 2: also its start, and both. */
  | { row: "headline"; endMs: number; startMs?: number };

/**
 * One movement of the hand is one step of undo, whatever it changes. `start`, any number of `change` or of other setters
 * of the model, then `commit` or `cancel`. A key press is a movement of its own. Only one runs at a time: a second
 * `start` ends the first with `commit`.
 */
export type TimelineDrag = {
  start: () => void;
  /** Shows it at once. Gives the time the moved edge (or the start of the whole card) landed on; null: it did not move. */
  change: (move: TimelineMove) => number | null;
  commit: () => void;
  /** Everything is as it was at `start`. Esc, a lost pointer, a second finger. */
  cancel: () => void;
};

// ── Commands and history ───────────────────────────────────────────────────

/** Names are the full ones of the plan, "แยกตรงเส้นแดง". The part gives each its sign. */
export type TimelineCommandId =
  | "caption-split" | "caption-merge" | "caption-delete"
  | "picture-change" | "picture-shorter" | "picture-longer"
  | "headline-write" | "headline-remove"
  | "presenter-corner" | "presenter-place" | "presenter-shown"
  | "music-change" | "music-remove"
  /** Round 2 */
  | "picture-split" | "picture-delete" | "headline-here" | "voice-muted";

export type TimelineCommand = Command & { id: TimelineCommandId; name: string };

/**
 * What a command would do, while pointer or keyboard focus is on it. Only commands that act at once have one, and only
 * while they are available:
 *
 * | command                                                    | `done` | `mark`                                                 |
 * |------------------------------------------------------------|--------|--------------------------------------------------------|
 * | caption-merge                                              | yes    | both cards, no words                                   |
 * | caption-delete                                             | yes    | the card, "ไม่มีซับ"                                    |
 * | headline-remove, music-remove, presenter-shown when "ซ่อน" | yes    | null                                                   |
 * | picture-shorter                                            | null   | what it loses, "−", film of the picture that takes it  |
 * | picture-longer                                             | null   | what it wins, "+", film of this picture                |
 * | Round 2: picture-delete                                    | yes    | the card, "ภาพ 2 เล่นต่อ", of the first "ภาพ 2 เริ่มแทน" |
 * | Round 2: headline-here                                     | yes    | its new time, no words                                 |
 *
 * A picture gets shorter and longer at its end, the last one of the clip at its start.
 */
export type CommandPreview = {
  id: TimelineCommandId;
  /** The clip as it would be. Null: rows, list and clip stay as they are, only `mark` is drawn and no words are said. */
  done: {
    /** "ถ้ากดรวมกับถัดไป": the name of the command. In the top bar, at the place of the save state. */
    words: string;
    /** Only to look at. Cards keep the `id` and the `number` they have in `model.rows`; a card that would go is missing. */
    rows: TimelineRows;
    /** Null when the chosen card would go: nothing is marked as chosen in the copy. */
    selection: TimelineSelection | null;
    /** What the clip shows then: `{ ...session, ...clip, player: { ...session.player, ...clip.player } }`. */
    clip: Pick<ClipSession, "shown" | "windows" | "headline"> & {
      player: Pick<ClipSession["player"], "layerVisibility" | "subtitleSuppressionEndMs">;
    };
  } | null;
  /** The stretch it is about, drawn over its row. */
  mark: (ClipSpan & { row: TimelineRowId; words: string | null; strip: FilmStrip | null }) | null;
};

type PointerPlace = { clientX: number; clientY: number };

export type TimelineCommandPreview = {
  /** Null: none is shown. The model is another one when it comes and when it goes, not in between. */
  shown: CommandPreview | null;
  /**
   * Pointer or focus is on this command; null: on it no more. Buttons do not call it directly: `pointsAt`. The model
   * decides what comes of it, by the rules of `commandPointer`. The frame says null when the computer layout goes, because
   * a button that is taken away under the pointer cannot say so.
   */
  point: (id: TimelineCommandId | null, where?: PointerPlace) => void;
};

/**
 * Lets a command button report that it is pointed at: `<button {...pointsAt(model, command.id)}>`. For the middle bar
 * and the two length buttons of ภาพ. Fingers and the phone layout report nothing.
 */
export function pointsAt({ commandPreview: { point } }: Pick<TimelineEditorModel, "commandPreview">, id: TimelineCommandId) {
  const computer = () => window.matchMedia(`(min-width: ${TIMELINE.computerFromPx}px)`).matches;
  const pointer = (to: TimelineCommandId | null) => ({ pointerType, clientX, clientY }: PointerEvent) => {
    if (pointerType !== "touch" && computer()) point(to, { clientX, clientY });
  };
  return {
    onPointerMove: pointer(id),
    onPointerLeave: pointer(null),
    // A click gives the focus too. That one does not count.
    onFocus: ({ currentTarget }: FocusEvent) => { if (currentTarget.matches(":focus-visible") && computer()) point(id); },
    onBlur: () => point(null),
  };
}

/**
 * When a preview comes and goes, for whoever makes the model: task 3 and the samples.
 * `may`: has this command a preview now? No while it is off limits, while the clip plays and while something is dragged.
 * `show`: this one from now on; null: none. It may be told null when none is shown.
 *
 * It comes after `previewAfterMs`, and at once when another one was there until just now. `end` takes it away: before
 * every change of the clip (a press too, and undo), and when something is chosen, a tab is opened, the red line goes
 * elsewhere, the clip plays, a drag starts or the page goes away. After that the same command shows nothing until it was left and the
 * pointer has really moved: a button that comes to lie under a resting pointer is not pointed at. `point(null)` also stops
 * the time that is still running.
 */
export function commandPointer({ may, show }: { may: (id: TimelineCommandId) => boolean; show: (id: TimelineCommandId | null) => void }) {
  type At = { id: TimelineCommandId; where?: PointerPlace };
  let at: At | null = null;
  let ended: (At & { left: boolean }) | null = null;
  let shown = false;
  let leftAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const away = () => {
    clearTimeout(timer);
    at = null;
    shown = false;
    show(null);
  };
  return {
    point: (given: TimelineCommandId | null, where?: PointerPlace) => {
      if (ended) {
        ended.left ||= given !== ended.id;
        const rests = where && ended.where
          && Math.hypot(where.clientX - ended.where.clientX, where.clientY - ended.where.clientY) < TIMELINE.previewAgainPx;
        if (!ended.left || rests) return;
        ended = null;
      }
      if (given && given === at?.id) { at = { id: given, where: where ?? at.where }; return; }
      const id = given && may(given) ? given : null;
      if (!id) {
        if (shown) leftAt = performance.now();
        if (at) away();
        return;
      }
      clearTimeout(timer);
      at = { id, where };
      const now = () => { if (may(id)) { shown = true; show(id); } };
      if (shown || performance.now() - leftAt < TIMELINE.previewAfterMs) now();
      else timer = setTimeout(now, TIMELINE.previewAfterMs);
    },
    end: () => {
      if (at) ended = { ...at, left: false };
      leftAt = -Infinity;
      away();
    },
  };
}

export type TimelineHistory = {
  /** "ย้อนกลับ": Ctrl/Cmd+Z. Like `redo` it leaves chosen what is still there; when that card is gone nothing is chosen. */
  undo: Command;
  /** "ทำซ้ำ": Ctrl/Cmd+Shift+Z, Ctrl+Y */
  redo: Command;
};

// ── The six tools ──────────────────────────────────────────────────────────

/** สไตล์, ภาพ, ซับ, พาดหัว, โลโก้, เพลง */
export type TimelineTab = "style" | "picture" | "subtitle" | "headline" | "logo" | "music";

/**
 * What a command or another tab wants of a panel. The panel goes there, puts the focus into it and calls `panel.done()`.
 * `turn` is another number each time, so the same wish works twice.
 */
export type PanelWish = { turn: number } & (
  /** "เปลี่ยนภาพ": the choices of the chosen picture. */
  | { tab: "picture"; part: "choices" }
  /** From สไตล์: the motion scenes, with this theme open. */
  | { tab: "picture"; part: "motion"; themeId: MotionThemeId }
  /** "แก้คำ" */
  | { tab: "headline"; part: "words" }
  /** "เปลี่ยนเพลง" */
  | { tab: "music"; part: "songs" }
);

export type PanelState = {
  tab: TimelineTab;
  /** Phone: false while no tool is slid in. A computer always shows one and ignores it. */
  isOpen: boolean;
  open: (tab: TimelineTab) => void;
  /** Phone: "เสร็จ". */
  close: () => void;
  wish: PanelWish | null;
  done: () => void;
};

/** Looks the account has saved of one kind ("ชุดที่บันทึกไว้"). */
export type SavedLooks<Look> = {
  loading: boolean;
  /** One is being saved or deleted. */
  busy: boolean;
  list: readonly Look[];
  /** Puts it on the clip, one step. */
  use: (look: Look) => void;
  /** Saves what the clip has now. Off limits when there are 20. False: it did not work, the reason was said. Names have 1 to 40 letters. */
  save: Able & { run: (name: string) => Promise<boolean> };
  /** The part asks first. */
  remove: (look: Look) => Promise<void>;
};

/** สไตล์. The packs themselves: `activeStylePacks()`. */
export type StyleTool = {
  /** The one the clip has now. Null: none, or changed since. */
  activeId: ActiveStylePackId | null;
  /** Subtitles, headline, end of pictures and sound of scenes in one step; with `music` also the pack's song. */
  use: Command<[pack: ActiveStylePackId, options: { music: boolean }]>;
  /** "เปลี่ยนเพลงด้วย" is not offered when the clip cannot change its music. */
  music: Able;
  /** Motion B-Roll quick themes (`featuredMotionThemes()`): opens ภาพ at its motion part with this theme. */
  openMotion: Command<[theme: MotionThemeId]>;
};

/** ซับ. Looks, fonts, colours, effects and card lengths to choose from: `_v2/subtitle-style.ts`. */
export type SubtitleTool = {
  look: V2SubConfig;
  /** "แบบของคลิปนี้": what the clip was made with. */
  madeLook: V2SubConfig;
  /**
   * Whatever of `V2SubConfig` is not a colour of one card: preset, effect, font, weight, size 30 to 160, outline with
   * thickness 1 to 8, shadow, height 10 to 95, `highlightKeywords`, `numberPoints`, `statCards`.
   */
  set: (patch: Partial<V2SubConfig>) => void;
  /**
   * "ใช้กับ": all cards, or only the chosen one. `one` is off limits while no caption is chosen. A card can have only two
   * things of its own, text and accent colour (`V2CardOverrides`). Font, weight (400, 600, 900), size and everything else
   * of `set` is always for all cards.
   */
  scope: { value: "all" | "one"; set: (value: "all" | "one") => void; one: Able };
  /** The colours the scope has now. */
  colors: { textColor: string; accentColor: string };
  /** Text or accent colour, `#rrggbb`, for the scope. */
  setColor: (which: "textColor" | "accentColor", color: string) => void;
  /** Takes the chosen caption's own colours away, so it follows the colours of all again. */
  clearColor?: () => void;
  /** "จังหวะคำ": cuts all cards anew, one step. */
  cardLen: V2CardLen;
  setCardLen: (cardLen: V2CardLen) => void;
  /** What the two switches would find in this clip: said beside them. */
  found: { pointNumbers: boolean; statCards: { count: number; words: string | null } };
  saved: SavedLooks<SubtitleEditorStylePreset>;
};

/** พาดหัว. Looks, fonts and limits: `src/lib/headline-hook.ts`. */
export type HeadlineTool = {
  /** `enabled: false` is no headline; its words stay for when it comes back. */
  value: HeadlineHookConfig;
  /** Words, second line, on and off, look, font, weight, both sizes, place (`anchor`, `offsetPercent`), time (`durationMs`). */
  set: (patch: Partial<HeadlineHookConfig>) => void;
  /** How far from the top its middle really stands, in %, after it made room for subtitles and edges. Null: no headline. */
  shownAtPercent: number | null;
  /** "Auto": as long as its words need. */
  automaticTime: { on: boolean; use: () => void };
  /** AI suggestions from the script of the clip. */
  ideas: {
    state: "idle" | "loading" | "success" | "error";
    /** With `error`: why. */
    words: string | null;
    list: readonly HeadlineHookSuggestion[];
    ask: Command;
    use: (idea: HeadlineHookSuggestion) => void;
  };
  saved: SavedLooks<HeadlineEditorStylePreset>;
  /** Round 2. "ทั้งคลิป" for a clip of any length. */
  wholeClip?: Switch;
};

/** โลโก้. Positions and limits: `src/lib/logo-overlay.ts`. */
export type LogoTool = {
  /** May this account put a logo on a clip? `locked`: the plan has none ("ดูแพ็กเกจ"). `resolving`: not known yet. */
  right: { state: LogoEntitlementState; /** It takes long: "ลองอีกครั้ง". Null: nothing to press. */ retry: (() => void) | null };
  /** Null: no logo on this clip. */
  value: LogoOverlayConfig | null;
  /** Corner and other positions, size 8 to 35 %, opacity 0.2 to 1, on and off. Null: takes it from the clip. */
  set: (patch: Partial<LogoOverlayConfig> | null) => void;
  /** "แสดงโลโก้": the layer that has no row in the time line. Off, everything about the logo stays as it is. */
  shown: Switch;
  /** The file behind it. `error` is Thai. `upload` puts it on the clip by itself; false: it did not work. */
  file: Pick<LogoOverlayEditor, "asset" | "loading" | "saving" | "unsaved" | "error" | "upload">;
  /** After a new file: only for this clip, or for all new ones ("ตั้งเป็นโลโก้หลัก"). False: it did not work. */
  saveAsDefault: () => Promise<boolean>;
  /** The clip shows it and the project has not kept it: once more. Null: nothing to do. */
  retrySave: (() => void) | null;
  saved: SavedLooks<LogoEditorStylePreset>;
};

/**
 * Is there music in the clip? The one rule for the row, the panel and the file. `track` alone does not say it: the clip's
 * own song may be no file of the library. It has `track: null` too, and plays until the music is changed.
 */
export const hasMusic = ({ value, changed, baseHasMusic }: ClipSession["music"]) => value.track !== null || (baseHasMusic && !changed);

/** เพลง. The part asks `/api/music` for the songs, stops them when `transport.playing` begins and pauses the clip before it plays one. */
export type MusicTool = {
  /** Can the music of this clip be changed at all? */
  right: Able;
  /** Own files. Off limits with the words about the plan. */
  ownFile: Able;
  /** There is music (`hasMusic`): `rows.music.shown.on` and `exporting.hasMusic` say the same. */
  isOn: boolean;
  /** `track: null` while it is on: the clip's own song, which has no name in the library. */
  value: BackgroundMusicEdit;
  /** Nothing was changed: the music the clip was made with, or none when it was made without. */
  isFirst: boolean;
  /**
   * Song, loudness, lower under speech (`ducking`). `track: null` ("ไม่ใส่เพลง"), the switch of the row and "เอาออก" are
   * the same: the song goes quiet. The switch brings back what played last, with its loudness and `ducking`; if the page
   * does not know that any more, the song the clip was made with.
   */
  set: (patch: Partial<BackgroundMusicEdit>) => void;
  /** Loudness and `ducking`. Off limits without a song of the library: a change would take away the clip's own. */
  level: Able;
  /** Back to the music the clip was made with. Null: it had none. */
  backToFirst: Command | null;
  /** ปรับเพิ่ม: a soft sound when the scene changes (`sfxMode`). */
  sceneSound: Switch;
  /** Round 2. Loudness of the voice, 0 to 2. */
  voiceVolume?: Able & { value: number; set: (value: number) => void };
};

/** What of one picture can be set beside the picture itself. */
export type PictureSettings = {
  fit: BrollFit;
  /** How it ends, by itself or by the default of the project. */
  transition: BrollTransition;
  followsDefault: boolean;
  enabled: boolean;
};

/** One picture of "ใช้ซ้ำจากคลิปนี้". */
export type PictureInClip = {
  /** Metadata of the source for a single change across multiple windows. Duration in seconds, absent for stills. */
  clipDuration?: number;
  keyword?: string | null;
  /** Its file. No other in the list has it. */
  src: string;
  picture: ClipPicture;
  /** The numbers ("ภาพ 4") of the pictures that show it, from first to last. []: it is at no place now, but was before. */
  numbers: number[];
  /** The chosen picture shows it. */
  inUse: boolean;
};

/** Waiting pictures cannot go in now: `TimelineExportState` "pictures-later" and the notice of that name. */
export const PICTURES_LATER = "ใส่ภาพใหม่ครบ 10 ครั้งในชั่วโมงนี้แล้ว ลองใหม่อีกครั้งภายหลัง ภาพที่เลือกไว้ยังอยู่";

/**
 * ภาพ. Its requests (search, upload, AI) are the part's own.
 *
 * What is free: to choose, reuse, move, set and save pictures costs no credits and no minutes. (An AI picture is paid for
 * when it is made.) They go into the clip before a file is made (`exporting.start`), all that wait in one job. The server
 * gives a person 10 such jobs an hour for nothing, all clips, today's editor and AI agents counted together
 * (`src/lib/rerender-skip-budget.ts`), and takes minutes for the next one. THIS editor never spends a minute on it: the
 * eleventh is refused, nothing is charged, and the pictures stay chosen and saved. `PICTURES_LATER` says so, and it can
 * be tried again later. A clip without waiting pictures needs no such job: its file can be made all the same.
 *
 * For task 3, because the server cannot do that yet:
 * - `POST /api/videos/jobs` with `mode: "broll-rerender"` takes one more, optional field, which only the detailed editor
 *   sends. With it the job is marked as those of agents are (`mcpMustBeFree`, read by `videoJobMustBeFree`), so it is
 *   refused before anything is reserved. Better still is to ask before a job is made. Without it nothing changes.
 * - The refusal has a code of its own, so that the page can tell it from a job that failed (`pictures_failed`).
 *   `PICTURES_LATER` is only for the full hour. A job that is not free for another reason is a failure with other words.
 * - Test over the real routes: ten jobs in an hour go in and the eleventh is refused. After it minutes, credits and usage
 *   are what they were, and the draft still has its pictures. An hour later the same pictures go in. The same eleventh
 *   job without the field is charged as today.
 */
/**
 * One place of the clip, whatever number it has by now: halves get other numbers when one of them goes and when the
 * pictures are put in. `index` is its number at this moment, null while it is not there. `id` never changes.
 */
export type PicturePlace = { readonly id: number; readonly index: number | null };
export type PictureTool = {
  /** May pictures of this clip be changed? With the words of the plan when not. */
  right: Able;
  windows: ClipWindow[];
  /**
   * The chosen one. Null: none is chosen, and the panel says so. `shorter` and `longer`: − and + beside its length, the
   * very commands of the middle bar. They report with `pointsAt` too.
   */
  chosen: { window: ClipWindow; number: number; settings: PictureSettings; shorter: TimelineCommand; longer: TimelineCommand } | null;
  /**
   * Edges and settings (`fit`, `enabled`, how a picture ends), off limits while pictures are being put into the clip
   * ("กำลังใส่ภาพใหม่ รอสักครู่"). Only they are: another picture can be chosen or reused meanwhile. It is shown at once,
   * waits, and goes in once, with the next job.
   */
  settings: Able;
  /** For the requests of the part. An attempt to make an AI picture is kept per account, project and window. */
  request: Pick<ClipSession, "accountId" | "projectId"> & { videoJobId: string } & ClipSession["pictureSearch"];
  /**
   * Shows the picture in clip and time line at once, also where it was switched off. `choice.clipDuration` is in SECONDS:
   * the length of the film as the search or the upload gave it, for a still that of its place. A choice that the clip cannot take
   * now is kept and given again by the model. False: this picture cannot be used at all, and the reason was said. That
   * pictures are being put in is no such reason.
   *
   * What comes later than the press is given to the place it was asked for (`placeAt`), not to a number. When that is
   * gone the answer is false, no other place gets the picture, and the person is told where it is kept.
   */
  choose: (at: number | PicturePlace, choice: PictureChoice, order?: AiPictureOrder) => boolean;
  placeAt: (windowIndex: number) => PicturePlace;
  /** "ใช้ซ้ำจากคลิปนี้": a picture that is in this clip already, at the chosen place too. */
  reuse: {
    /**
     * Each file once, in the order of the clip, then those that are at no place now: what the clip was made with, what is
     * covered by a waiting picture, and stock and own files chosen since the page was opened. Every kind that the server
     * takes at another place is in it: stock film and photo, own file, and an AI picture that is in the clip. Not in it:
     * - an AI picture that still waits, also when another choice covers it: it is bound to the place it was made for
     *   until it has been put into the clip;
     * - a scene drawn by code: it has no file, and its words belong to its place;
     * - the person's own film under the clip: at another place it would not fit the voice.
     * []: there is nothing to reuse, and the choice is not drawn.
     */
    list: PictureInClip[];
    /**
     * As `choose` in everything: shown at once, waits, goes in once, one step, also while other pictures are being put in.
     * To choose it is free; what is not free for ever is to put it in (above). The picture in use stays as it is, and the
     * place's own first picture is `{ kind: "original" }`. False: this picture cannot be used at all, the reason was said.
     *
     * For task 3: it is a change of the window with the file's own `src`, `clipDuration`, `stillImage` and `keyword`,
     * `enabled: true` where it was switched off, and without `kind` and `imageJobId`. Without a `kind` the server
     * (`src/lib/pending-broll-media.server.ts`) takes every file of the list, whatever it is. With one it takes only what
     * it has on record as just that: "stock" what the person picked in the search, "upload" their own upload, "ai" with
     * its `imageJobId` a picture made for this very place or one that has been put into a clip. (The file that stands at
     * this place already is taken either way.) So a `kind` is right for some files and refused for others, above all for
     * the pictures the clip was made with.
     */
    use: (windowIndex: number, src: string) => boolean;
  };
  /**
   * Changes of one or more pictures as one step: a motion scene, `fit`, on and off, one source for many, two that change
   * places. What a change does not name stays as it is. False: not now, the reason was said. While pictures are being put
   * in, a list in which every change brings a picture or a scene, and none moves an edge, goes the way of `choose`. Any
   * other is off limits (`settings`).
   */
  change: (changes: { windowIndex: number; change: WindowEdit }[]) => boolean;
  /** `default`: ends as the project says again. A setting too: not while pictures are being put in. */
  setTransition: (windowIndex: number, transition: BrollTransitionEdit) => void;
  /** How every picture ends that has no end of its own. Likewise. */
  transitionDefault: { value: BrollTransition; set: (value: BrollTransition) => void };
  /** "ใช้ไฟล์ของฉัน". Off limits with the words about the plan. */
  ownFile: Able;
  /** Null: an AI picture cannot be made for this clip, and `aiReason` says why. */
  ai: AiPictureRight | null;
  aiReason: string | null;
  /** What the answer that made one says is left. */
  setAiLeft: (left: Pick<AiPictureRight, "balance" | "allowanceLeft">) => void;
  motion: {
    /** The scene of the chosen picture, the waiting one first. Null: it is none. */
    now: MotionTemplateConfig | null;
    /** The same of any picture, for two that change places. */
    sceneOf: (windowIndex: number) => MotionTemplateConfig | null;
    /** What is said while a picture is on screen: the words of a new scene. */
    wordsOf: (windowIndex: number) => string;
    /** Colours and letters a new scene takes from this clip. */
    brandCi: Partial<MotionBrandCi>;
    /** The rules the clip is drawn by, for `withLookText` and the small pictures of the scenes. */
    look: unknown;
  };
  /** "ค้างภาพท้ายคลิป", 0 to 3_000 ms. */
  tailHoldMs: number;
  setTailHoldMs: (ms: number) => void;
  /** Round 2. "การขยับ" of the chosen picture. Null: not for this one. */
  movement?: { value: PictureMovement | null; set: (value: PictureMovement) => void } | null;
};

/** Round 2: นิ่ง, เข้าใกล้, ถอยออก, ไปซ้าย, ไปขวา, ขึ้นบน. */
export type PictureMovement = "still" | "in" | "out" | "left" | "right" | "up";

// ── Words ──────────────────────────────────────────────────────────────────

export type TimelineWords = {
  /** The cards as they are changed and saved. `rows.captions` has their ids. */
  captions: V2Caption[];
  overrides: V2CardOverrides;
  /** Typing in one card is one step until another card or tool is touched. */
  setText: (index: number, text: string) => void;
  /** "เพิ่มซับ", at the red line. The new card is chosen and open. Off limits where fewer than `captionMinMs` are free. */
  add: Command;
  /** Never cut inside one of these: borrowed words and names. */
  loanwordSpans: (text: string) => LoanwordSpan[];
  /** When each word is said. Null: the clip does not know it. */
  spoken: { word: string; startMs: number; endMs: number }[] | null;
};

// ── Presenter ──────────────────────────────────────────────────────────────

export type PresenterTool = {
  /** The tool that lies over the clip: "ย้ายมุม" or "ปรับตำแหน่ง". Null: closed. The commands open it. */
  open: "corner" | "place" | null;
  /** Also while a finished placement waits for the answer to a save conflict. */
  placing?: boolean;
  close: () => void;
  /** What the tool works on. Null: this clip's presenter cannot be moved, and the commands say why. */
  given: Omit<ComponentProps<typeof AvatarAdjustOverlay>, "onDone" | "onClose"> | null;
  /** The clip with the presenter at the new place. `kept: false`: the job could not keep the place, and the page says so. */
  placed: (videoUrl: string, kept: boolean) => void;
};

// ── What is said over the page ─────────────────────────────────────────────

/**
 * One strip under the top bar. Most urgent first, and only the first is shown:
 * the save failed, no net, pictures that cannot go in now, newer subtitles on this device, changes of an AI agent, a note
 * about the subtitles, spoken length.
 */
export type TimelineNotice = {
  /** "pictures-later": the export box was closed on that state. Its words are `PICTURES_LATER`. */
  id: "save-failed" | "offline" | "unplaced-ai" | "newer-subtitles" | "agent" | "subtitle-note" | "spoken-length" | "presenter-place" | "pictures-failed" | "pictures-later" | "export";
  tone: "trouble" | "news";
  words: string;
  /** At most two. */
  buttons: ({ name: string } & Command)[];
  /** The close sign. Null: it stays until it is over. */
  dismiss: (() => void) | null;
  /** The voice of the clip, to be heard ("spoken-length"). */
  listen?: string;
};

/** A question that must be answered before anything goes on. Esc is `no`. */
export type TimelineQuestion = {
  words: string;
  /** A second, quieter line. */
  more: string | null;
  yes: { name: string; run: () => void };
  no: { name: string; run: () => void };
  /** The answer is on its way. */
  busy: boolean;
};

/** Two versions of the project: this browser's and a newer one of the server. Nothing is chosen for the person. */
export type TimelineConflict = {
  /** "ฉบับในเครื่อง" and the one of the server, with when each was changed (ISO) when that is known. */
  mine: { name: string; changedAt: string | null };
  newest: { name: string; changedAt: string | null };
  keepMine: () => void;
  takeNewest: () => void;
  /** Which answer is under way. `refresh`: the newest is read again first. */
  busy: "mine" | "newest" | "refresh" | null;
  /** The newest must be read again before one can be chosen: `refresh`. */
  refresh: (() => void) | null;
  error: string | null;
};

// ── Making the file ────────────────────────────────────────────────────────

/** The states of the plan's "Export box", 1 to 6. */
export type TimelineExportState =
  /** 1. `note`: why it is back here, for example that a change stopped it. */
  | { step: "ask"; note: string | null }
  /** 2. "กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที", then the file by itself. */
  | { step: "pictures" }
  /** 3. Null: the job has not said a number yet. */
  | { step: "making"; percent: number | null }
  /** 4. */
  | {
      step: "ready";
      /** "ดาวน์โหลดอีกครั้ง" */
      again: () => void;
      /** "ไฟล์สำหรับใส่เสียงใน TikTok". Null: there is none. */
      tiktokSound: (() => void) | null;
      /** "ตั้งเวลาโพสต์" */
      schedulePost: (() => void) | null;
      /** "ทำตอนต่อไป" */
      followUp: Command;
      changeOrder?: () => void;
    }
  /** 6. `words`: the server's own Thai sentence, else "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ". `plans`: a link to the prices helps. */
  | { step: "failed"; words: string; plans: boolean; signIn?: boolean }
  /**
   * 6. No file was made: pictures wait, and none can be put in for nothing this hour. `words` is `PICTURES_LATER`. Nothing
   * is lost and nothing was charged. `start` ("ลองอีกครั้ง") can be pressed and may bring the same answer.
   */
  | { step: "pictures-later"; words: string }
  /** 6. "มีซับที่ยังว่างอยู่". The page has gone to the card already. */
  | { step: "empty-caption"; cardId: string };

export type TimelineExport = {
  isOpen: boolean;
  open: () => void;
  /** The work goes on, and "ส่งออกคลิป" shows its progress. */
  close: () => void;
  state: TimelineExportState;
  /** "ไฟล์ปกติ มีเพลง" or "ไฟล์ปกติ ไม่มีเพลง": `MusicTool.isOn` */
  hasMusic: boolean;
  /** "คลิปแถมไม่มีเพลง สำหรับ TikTok". Null: the clip has no music, so there is nothing to leave out. */
  withoutMusicToo: Switch | null;
  /** "เริ่มส่งออก" and "ลองอีกครั้ง". While a file is made a second press starts nothing. */
  start: Command;
  /** A file was handed over since the page was opened: from now on the offer for a first clip may be asked for. */
  handedOver: boolean;
  /** Today's notice about an allowance that runs out. */
  expiringGrant: ClipSession["expiringGrant"];
};

/** What `use-timeline-export.ts` (task 7) works with. */
export type TimelineExportInput = {
  session: Pick<
    ClipSession,
    | "projectId" | "accountId" | "name" | "baseJobId" | "latestFile" | "changes" | "exportNow" | "thenMakeFile"
    | "setThenMakeFile" | "afterPicturesAreIn" | "puttingPicturesIn" | "windows" | "agentChanges" | "captions" | "expiringGrant"
    | "offline" | "saveNow"
  > & {
    status?: ClipSession["status"];
    draftRevision?: number | null;
    project?: { canRunProjectOperation: () => boolean; activeExportJobId: string | null };
    /** Picture count includes changes to transitions. The banner also covers edits without individual marks. */
    editor?: Pick<PostPhaseEditor, "pendingBrollEditCount"> & Partial<Pick<PostPhaseEditor,
      "firstEmptyCaption" | "pendingEditBanner" | "dualTikTokExport" | "setDualTikTokExport" | "baseUrl" | "work" | "voiceVolume"
    >>;
  };
  model: Omit<TimelineEditorModel, "exporting">;
  withoutMusicToo: Switch | null;
  /** "ทำไฟล์ให้เลย" was chosen when the clip was ordered. `done` puts the wish away: it counts once. */
  byItself: { wanted: boolean; done: () => void };
  /** The words for "ตั้งเวลาโพสต์". */
  socialPost: Omit<HeroSocialHandoffInput, "videoUrl"> | null;
};
export type UseTimelineExport = (input: TimelineExportInput) => TimelineExport;

// ── Leaving the page ───────────────────────────────────────────────────────

/** Every way out saves first. When saving fails the person is asked (`question`). */
export type TimelineLinks = {
  /** The clip's own page: the back arrow and "ดูคลิปนี้". */
  back: () => void;
  /** Any other address of the studio: prices, help, "ดูในคลิปของฉัน", the account. */
  go: (href: string) => void;
  openProject: (projectId: string) => void;
  /** This project was just deleted: on to the next one, or to the clips, and nothing is saved into it any more. */
  deleted: (next: string | null) => void;
  /** "เริ่มโปรเจกต์ใหม่", "ทำคลิปใหม่" */
  newProject: Command;
  /** "กลับไปหน้าตาเดิม" */
  oldLook: () => void;
  /** "บันทึกเป็นแบรนด์ของฉัน". Null: this clip has no look that could become one. */
  saveAsBrand: Command | null;
};

// ── The model ──────────────────────────────────────────────────────────────

export type TimelineEditorModel = {
  projectId: string;
  name: string;
  /** Trimmed, 1 to 80 letters. An empty one is not taken and the old one stays. */
  setName: (name: string) => void;
  /** The clip was made from a film the person uploaded: the voice is their own, and there may be no script. */
  uploaded: boolean;

  save: {
    /** "saved" only when the server has everything. กำลังบันทึก / บันทึกแล้ว / ยังไม่ได้บันทึก */
    state: ClipSaveState;
    /** Saves now. True: the server has everything. */
    now: () => Promise<boolean>;
  };
  history: TimelineHistory;

  transport: TimelineTransport;
  rows: TimelineRows;
  /** Null: nothing is chosen. A card that goes away leaves its neighbour chosen, or nothing. */
  selection: TimelineSelection | null;
  /** Also opens the tab of the thing on a computer, and jumps to it when the red line stands elsewhere. */
  select: (selection: TimelineSelection | null) => void;
  /** What stands in the middle bar for the chosen thing, in its order. `name`: "ซับ 1". Null: nothing is chosen. */
  chosen: { name: string; commands: TimelineCommand[] } | null;
  /** What the command under pointer or focus would do. Buttons report with `pointsAt`; task 3 makes it. */
  commandPreview: TimelineCommandPreview;
  drag: TimelineDrag;
  view: {
    /** 0: the whole clip is in sight; 1: as near as it goes. The red line stays where it is on the screen. */
    zoom: number;
    setZoom: (zoom: number) => void;
    /** "ช่วยวางชิด" */
    snap: boolean;
    setSnap: (snap: boolean) => void;
  };

  words: TimelineWords;
  panel: PanelState;
  style: StyleTool;
  picture: PictureTool;
  subtitle: SubtitleTool;
  headline: HeadlineTool;
  logo: LogoTool;
  music: MusicTool;
  /** Null: the clip has none. */
  presenter: PresenterTool | null;

  /** One sentence for a moment at a fixed place, read out too: why something is off limits, or what just happened. */
  say: (words: string) => void;
  said: { turn: number; words: string } | null;
  notices: TimelineNotice[];
  question: TimelineQuestion | null;
  conflict: TimelineConflict | null;

  exporting: TimelineExport;
  links: TimelineLinks;
};

/** What task 3 makes of a session. The page adds `exporting` (task 7). */
export type TimelineEditorModelWithoutExport = Omit<TimelineEditorModel, "exporting">;

// ── The parts ──────────────────────────────────────────────────────────────

/** What every part gets. */
export type PartProps = { model: TimelineEditorModel };

/** Sizes the person can drag. Each border is drawn by the part it belongs to, as a `separator` with arrow keys. */
export type TimelineLayout = {
  /**
   * `list`: right border of the caption list; `panel`: left border of the panel; `timeline`: height, upper border of the
   * middle bar. Null: as designed. `set` keeps the limits and remembers it in this browser; null puts it back.
   */
  sizes: Record<"list" | "panel" | "timeline", { px: number | null; min: number; max: number; set: (px: number | null) => void }>;
  /** Below 1280 px: the list is behind a button that the list part itself draws. Null: it always stands there. */
  list: { isOpen: boolean; setOpen: (open: boolean) => void } | null;
};

/** Task 4. While a command is pointed at, `commandPreview.shown.done.words` stand at the place of the save state. */
export type TopBarProps = PartProps & {
  /** `MoreMenu`, at the place of "อื่น ๆ". */
  menu: ReactNode;
};
/** Task 4. "อื่น ๆ": the button and what it opens. The project list, help, notifications and the account are its own. */
export type MoreMenuProps = PartProps & { phone: boolean };
/** Task 4. The strip, what is said for a moment, the question and the two versions. */
export type NoticesProps = PartProps & { phone: boolean };
/**
 * Task 4. With `commandPreview.shown.done` it still has every card of `model.rows`: one that is missing in `done.rows` (by
 * `id`) is struck through, the others show words and picture of the copy.
 */
export type CaptionListProps = PartProps & { layout: TimelineLayout };
/** Task 4. The clip in its red frame. With `commandPreview.shown.done` it shows `done.clip`, and the frame is striped. */
export type ClipStageProps = PartProps & {
  /**
   * For the layers of the clip and `<video>`, as `ClipPlayer` takes it. It is another object with every tick of the time.
   * Only to look at: whatever the person changes goes through `model`, or undo does not know it.
   */
  session: ClipSession;
  /** Without frame, bar and tools: small beside the list, or over the whole screen. */
  phone: boolean;
};
/**
 * Task 4. Commands of the chosen thing, playing, undo, sound, "ช่วยวางชิด", zoom. Each command reports with `pointsAt`, and
 * looks pressed while `commandPreview.shown` is its own and has `done`.
 */
export type MiddleBarProps = PartProps & { layout: TimelineLayout };
/** Task 4. The six tabs and the place of the panel. */
export type PanelRailProps = PartProps & {
  layout: TimelineLayout;
  /** The panel of `model.panel.tab`. */
  children: ReactNode;
};
/**
 * Task 2. Black, with ruler, rows, red line and small map. While a command is pointed at it draws `done.rows` and
 * `done.selection` instead of the model's, and `mark` over its row. The red line and the scroll stay where they are.
 */
export type TimelineProps = PartProps & {
  /** The red line stands still in the middle, the rows move under it, targets are 44 px. */
  phone: boolean;
  /** Which rows are drawn. A phone begins with pictures and captions and shows the rest with "ทุกแถว". */
  rows: readonly TimelineRowId[];
};
/**
 * Tasks 5 and 6. What stands under a tab, its `MoreSettings` included. ภาพ (task 6) draws `picture.reuse`, and its two
 * length buttons report with `pointsAt`. A panel itself never shows a preview.
 */
export type PanelProps = PartProps & { phone: boolean };
/** Task 7. A box over the page while `model.exporting.isOpen`. */
export type ExportBoxProps = PartProps & { phone: boolean };
/** Task 8. The whole page below 1024 px. No `commandPreview` here; `picture.reuse` comes with the panel. */
export type PhoneEditorProps = PartProps & {
  session: ClipSession;
  parts: Omit<TimelineParts, "TopBar" | "CaptionList" | "MiddleBar" | "PanelRail" | "PhoneEditor">;
};

/**
 * What `TimelineEditor` is made of. A later task writes its own file with a component of the type named here, and it is
 * put into this record in one place (`TimelineEditorPage`).
 */
export type TimelineParts = {
  TopBar: ComponentType<TopBarProps>;
  MoreMenu: ComponentType<MoreMenuProps>;
  Notices: ComponentType<NoticesProps>;
  CaptionList: ComponentType<CaptionListProps>;
  ClipStage: ComponentType<ClipStageProps>;
  MiddleBar: ComponentType<MiddleBarProps>;
  PanelRail: ComponentType<PanelRailProps>;
  Timeline: ComponentType<TimelineProps>;
  panels: Record<TimelineTab, ComponentType<PanelProps>>;
  ExportBox: ComponentType<ExportBoxProps>;
  PhoneEditor: ComponentType<PhoneEditorProps>;
};

/** `TimelineEditor`: the frame. It knows widths and places, and nothing about the clip. */
export type TimelineEditorProps = PartProps & { session: ClipSession; parts: TimelineParts };

// ── The page and the entry ─────────────────────────────────────────────────

/** Why the page gives the old editor's shell back (`EditorEntry`). `jobId`: the job the page was showing. */
export type TimelineLeaving =
  /** Only the last file is left, or nothing: the shell has a screen for it. */
  | { why: "file_only" | "gone"; jobId: string | null }
  /** Both buttons of the spoken length: change the script, or see the price and make it again. */
  | { why: "again"; jobId: string | null; startAt: "script" | "receipt" };

export type TimelineEditorPageProps = {
  projectId: string;
  /** The page has saved what it could. After this call it is taken away. */
  onLeave: (leaving: TimelineLeaving) => void;
};
