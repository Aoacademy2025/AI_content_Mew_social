/**
 * What the finished-clip page (`/clip/<projectId>`) and the edit page (`/clip/<projectId>/edit`) know about a clip and
 * may do with it. Types only. `useClipSession({ forClip: true })` fills them from the editor's own hooks; the sample
 * sessions in `scripts/fixtures/clip-session.ts` fill them by hand.
 *
 * Times are milliseconds of the clip unless a name says seconds. A setter shows its change at once and returns nothing,
 * unless it says so: the session saves by itself and tells it in `save`. `rows`, `windows` and `captions` keep their identity while only the
 * time in the player runs, so a list of 150 rows can be memoised.
 */
import type { BackgroundMusicEdit } from "@/lib/background-music";
import type { WindowEdit as ServerWindowEdit } from "@/lib/broll-rerender";
import type { BrollRegionPreference } from "@/lib/broll-preferences";
import type { BrollTransition } from "@/lib/broll-window-style";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import type { LogoOverlayConfig } from "@/lib/logo-overlay";
import type { Look } from "@/lib/look";
import type { ProjectMediaState } from "@/lib/media-retention";
import type { MeData } from "@/lib/use-me";
import type { ProjectStylePack } from "./project-style-pack";
import type { SUBTITLE_DRAFT_RESTORE_COPY } from "./subtitle-draft-storage";
import type { V2Caption, V2CardLen, V2CardOverrides, V2SubConfig } from "./subtitle-style";
import type { LogoOverlayEditor } from "./useLogoOverlayEditor";
import type { ClipWorkParts, PostPhaseEditor, WindowEdit } from "./usePostPhaseEditor";
import type { useV2Project } from "./useV2Project";

// ── Rows, pictures, words ──────────────────────────────────────────────────

export type ClipSpan = { startMs: number; endMs: number };

/**
 * Something that can be shown small: `still` is an image file, everything else a film, also one that stands still.
 * `atSec`: only this moment of the film is the picture (a scene drawn by code, as the film of the clip shows it).
 */
export type ClipPicture = { src: string; still: boolean; atSec?: number };

/** Subtitle cards and their own colours. They change together: colours are kept by the place of a card in the list. */
export type ClipWords = { captions: V2Caption[]; overrides: V2CardOverrides };

/**
 * The picture the clip was FIRST made with ("ภาพเดิม"), which is not always the one in the present base.
 * `shown`: this window shows it, so there is nothing to go back to. `there`: another one is shown and this can come back.
 * `gone`: another one is shown and the file of the first is no longer kept.
 * Without `picture`: it can come back, but there is nothing to show of it.
 */
export type FirstPicture =
  | { state: "shown" }
  | { state: "there"; picture: ClipPicture | null }
  | { state: "gone" };

/** One picture of the clip and the time it is on screen. A joint that was moved is already in `startMs` and `endMs`. */
export type ClipWindow = ClipSpan & {
  /** The number the server knows it by. Not its place on the time line. */
  index: number;
  /** Its place among the others while splits or deletes wait. Without it the number says it. */
  place?: number;
  /** The window of the present base it is made of, and of the clip as it was first made. Missing: the same as `index`. */
  baseIndex?: number;
  originalIndex?: number;
  /** The window as the next file has it. Only while something waits. The preview draws from it. */
  window?: Record<string, unknown>;
  /** A movement can be chosen for the picture it shows, as far as the server has said. Only the detailed editor asks. */
  canMove?: boolean;
  /** What is on screen now: the waiting picture if there is one, else the one in the clip. Null for a scene drawn by code that is not in the film yet. */
  picture: ClipPicture | null;
  /** The word its picture was searched with. Null when it was not searched. */
  keyword: string | null;
  /** False when the picture is switched off and the presenter or the ground shows. */
  enabled: boolean;
  /** Changed and not yet put into the clip. Null when nothing waits. */
  edit: WindowEdit | null;
  first: FirstPicture;
};

/** One line beside the clip: a picture with the words said while it is on screen (`CONTEXT.md`, "Clip Row"). */
export type ClipRow = ClipSpan & {
  /** Its place in the list, from 0. This is the `rowIndex` of every function here. */
  index: number;
  /** The window it stands for. Null for a stretch without a picture of its own: presenter, or uploaded footage. */
  windowIndex: number | null;
  /** As in `ClipWindow`. Null also when it has no picture of its own. */
  picture: ClipPicture | null;
  keyword: string | null;
  /** Its words, joined. "" when nothing is said there ("ไม่มีคำพูด") or when the person emptied it. */
  text: string;
  /** Cards that begin in this row or hold some of its words. A card over the border is in both rows. */
  captionIndexes: number[];
  /** Another picture was chosen or a joint moved, and it is not in the clip yet. */
  waits: boolean;
};

/** `src/lib/clip-rows.ts` */
export type ClipRowsFn = (input: {
  windows: readonly ClipWindow[];
  captions: readonly V2Caption[];
  durationMs: number;
  presenterSpans: readonly ClipSpan[];
  /** The word rules the clip was made with. Without it a card is cut where it was before there were any. */
  wordLook?: Look;
}) => ClipRow[];

/** `src/lib/clip-row-edit.ts`. The words of the other rows never change. */
export type ApplyRowTextFn = (input: ClipWords & {
  rows: readonly ClipRow[];
  rowIndex: number;
  text: string;
  /** As the rows were made (`ClipRowsFn`). */
  wordLook?: Look;
}) => ClipWords;

/** What the picture picker hands over. The session keeps a joint, `fit` and `transition` the window already has. */
export type PictureChoice =
  | { kind: "stock"; src: string; keyword: string; clipDuration: number }
  | { kind: "upload"; src: string; clipDuration: number; stillImage: boolean }
  | { kind: "ai"; src: string; clipDuration: number; imageJobId: string }
  | { kind: "original" };

/** The whole waiting change of one window. `null`: nothing waits there. */
export type ClipWindowEdit = { index: number; edit: WindowEdit | null };

// ── The file ───────────────────────────────────────────────────────────────

/** The last file made of this clip, wherever it was asked for. */
export type ClipLatestFile = {
  jobId: string;
  state: "making" | "ready" | "failed";
  /** 1 to 100 as the job reports it. Null while it has not said a number above 0: then no number is shown. */
  percent: number | null;
  /** Null until it is ready. */
  videoId: string | null;
  videoUrl: string | null;
  /** The second file, without the music. Null when the job has none. */
  tiktokSoundVideoUrl: string | null;
  /** Why it failed, for example `duration_exceeded`. Null when it did not, or when the job gives no code. */
  errorCode: string | null;
  /** The server's own Thai sentence about the failure, or null. */
  message: string | null;
  /** ISO. Until when the file is kept. Null while it is made, or when that is not known. */
  expiresAt: string | null;
};

/**
 * Why a press gave no file job.
 * `empty_row`: `captionIndex` says which. `stale_revision`: changed from somewhere else. `pictures_failed`: putting the
 * pictures in failed. `pictures_stopped`: it was stopped. `pictures_later`: they can go in for nothing only so often an
 * hour, and this page never pays for it; what was chosen stays. `offline`: no net or no answer. `failed`: anything else.
 */
export type ClipExportCode =
  | "empty_row"
  | "too_many_jobs"
  | "forbidden"
  | "stale_revision"
  | "pictures_failed"
  | "pictures_stopped"
  | "pictures_later"
  | "offline"
  | "failed";

export type ClipExportResult =
  /** `reused`: nothing had changed, this is the file that was there. */
  | { ok: true; jobId: string; reused: boolean }
  | {
      ok: false;
      code: ClipExportCode;
      /** The server's own Thai sentence, or null. */
      message: string | null;
      /** Only with `empty_row`: the card without words. The hook knows no rows; `ClipFile.rowIndex` is the row of it. */
      captionIndex?: number;
    };

// ── An AI agent's changes ──────────────────────────────────────────────────

/** What an AI agent changed and the person has not changed since. Null instead of an empty one. */
export type AgentChanges = {
  /** `ClipWindow.index` */
  windows: number[];
  text: ClipSpan[];
  other: ("headline" | "music" | "look")[];
};

// ── On the wire (tasks 8a and 8b) ──────────────────────────────────────────

/** A window's change as `PUT .../subtitle-draft` takes it: the server's own names and seconds. */
export type WebWindowEdit = Omit<ServerWindowEdit, "index" | "replacementKind"> & {
  /** `original`: the first picture, taken by the server from its own record. Left out when only time, `fit` … change.
   *  `style`: a new half shows the picture the clip has now, not the one the draft has for its parent. */
  replacementKind?: ServerWindowEdit["replacementKind"] | "original" | "style";
};

/** `edit: null`: back to the picture in the present base. */
export type WebWindowEntry = { index: number; edit: WebWindowEdit | null };

/** A field that is there was changed by the person. `null`: taken away. */
export type WebDraftOverlays = {
  headlineHook?: HeadlineHookConfig | null;
  logoOverlay?: LogoOverlayConfig | null;
  backgroundMusic?: BackgroundMusicEdit | null;
  /** 0 to 2, 0 is silent. `null`: as the clip was made. */
  voiceVolume?: number | null;
};

/** What the body of `PUT /api/editor-projects/:id/subtitle-draft` may carry beside the words. */
export type WebDraftAdditions = {
  windows?: WebWindowEntry[];
  /** How one picture gives way to the next in the whole clip. Null: as the clip was made. */
  brollTransition?: BrollTransition | null;
  overlays?: WebDraftOverlays;
  /** The detailed editor chose these pictures: putting them in never costs a minute, whatever page does it. */
  freeOnly?: true;
};

/** Body of `DELETE /api/editor-projects/:id/pending-edit` ("กลับไปก่อน AI แก้"). */
export type DiscardPendingEditRequest = { expectedRevision: number };

/**
 * Its answers, in the shape of the PUT beside it. 200 `ok`; 401; 404 `not_found`; 400 `invalid_request`;
 * 409 `stale_revision` (something newer is there, nothing was removed) and `render_in_flight`; 500 `internal_error`.
 */
export type DiscardPendingEditAnswer =
  | { ok: true; revision: number }
  | { error: "Unauthorized" | "invalid_request" | "not_found" | "stale_revision" | "render_in_flight" | "internal_error" };

// ── The session ────────────────────────────────────────────────────────────

/**
 * `loading`: project or job is on its way, also while another page is about to open. The rows may be there already.
 * `ready`: the clip can be seen, changed and made into a file. `file_only`: the last file is all that is left.
 * `gone`: nothing is left. `not_found`: 404. `load_failed`: any other error, or no net.
 */
export type ClipStatus = "loading" | "ready" | "file_only" | "gone" | "not_found" | "load_failed";

/** `saved` only when the server has all of it: words, pictures, tools and name. */
export type ClipSaveState = "saved" | "saving" | "unsaved";

/** What `<video>` and the layers over it need, under the names of the editor's hook. */
export type ClipPlayback = Pick<
  PostPhaseEditor,
  | "videoRef"
  /** "" while there is none. With `file_only` it is the last file, which has all layers in it already. */
  | "previewVideoUrl"
  /** What the clip was made from. Null while loading and with `file_only`. */
  | "previewConfig"
  | "timeMs"
  | "setTimeMs"
  | "playing"
  | "setPlaying"
  /** The hook also plays voice and music apart from the picture, so the sound is switched here, not on the element. */
  | "previewMuted"
  | "togglePreviewMute"
  | "onPreviewVideoVolumeChange"
  | "syncPreviewVideoAudio"
  | "brollTransitionDefault"
  | "layerVisibility"
  | "plannedStatCards"
  /** No subtitles before this time: the headline stands there. */
  | "subtitleSuppressionEndMs"
  /** What the motion cards in the picture say, so the subtitles do not say it twice. */
  | "motionCards"
> & {
  stagedPresenter?: PostPhaseEditor["stagedBroll"]["presenter"];
  /** The file of the clip did not load. */
  onVideoError: () => void;
  /** When each word is said. A caption that lights word by word follows it. */
  words?: NonNullable<PostPhaseEditor["preview"]>["words"];
};

/** An AI picture can be made for this clip. */
export type AiPictureRight = {
  /** Credits for one, from the server's price list. */
  price: number;
  /** Null while it is not known. */
  balance: number | null;
  /** Pictures left of a trial. Null: this account pays with credits. */
  allowanceLeft: number | null;
};

/** What this account may do with this clip. False or null: the page says why, or does not show it. */
export type ClipRights = {
  /** Changing pictures at all (`NEXT_PUBLIC_BROLL_WINDOW_EDIT`, or an internal account). */
  pictures: boolean;
  logo: boolean;
  ownFile: boolean;
  /** False when the voice of the clip is not a file of its own: "คลิปนี้เปลี่ยนเพลงไม่ได้". */
  music: boolean;
  /** Null: not possible for this clip, the choice is not shown. */
  aiPicture: AiPictureRight | null;
};

export type ClipSession = {
  // Which clip
  projectId: string;
  /** Whose browser memory is used. Null until it is known, then nothing is remembered. The id of the database: the menu
   *  knows the person by Clerk's id, and `asked-files.ts` goes by that one. */
  accountId: string | null;
  status: ClipStatus;
  /** "" while loading or when it has none. */
  name: string;
  /** Trimmed and at most 80 letters. "" is not sent: the page puts the old one back. */
  setName: (name: string) => void;
  /** The render the changes are made on. Another one after a download has put changed pictures in. Null until known. */
  baseJobId: string | null;
  /** The clip was made from a file the person uploaded: its voice is their own. */
  uploaded: boolean;
  /** Whether the clip is still kept, and until when. Null until it is known. */
  media: ProjectMediaState | null;
  /** Reads project, job and draft again. The page stays on screen. */
  reload: () => void;

  // What is on screen
  player: ClipPlayback;
  /** 0 until it is known. Without `tailHoldMs`. */
  durationMs: number;
  /** [] until they are there, and with `file_only`. */
  rows: ClipRow[];
  /** Words as the person has them. This is what is changed and saved. */
  captions: V2Caption[];
  overrides: V2CardOverrides;
  /** The same words cut into cards as the file will show them. This is what the player shows. */
  shown: ClipWords;
  setWords: (next: ClipWords) => void;
  cardLen: V2CardLen;
  /** How long the last picture stays after the voice. */
  tailHoldMs: number;
  /** In the order of time. [] for a clip without pictures of its own. */
  windows: ClipWindow[];
  /** Shows the picture in the clip at once and lets it wait. False: the clip cannot take it now (others are being put in,
   *  a press makes its file, it is being read), so it is to be given again after that. */
  setPicture: (windowIndex: number, choice: PictureChoice) => boolean;
  /** Puts whole waiting changes back, for one step back. */
  setWindowEdits: (entries: ClipWindowEdit[]) => void;
  /** Moves the joint after `leftIndex` (`ClipWindow.index`). Gives the time it landed on, or null when it cannot move. */
  moveJoint: PostPhaseEditor["moveBrollBoundary"];
  /** Where the presenter fills the screen. */
  presenterSpans: ClipSpan[];

  /** For `ClipRowsFn` and `ApplyRowTextFn`. */
  wordLook?: Look;

  // The four tools
  look: V2SubConfig;
  /** "แบบของคลิปนี้": the look the clip was made with. */
  madeLook: V2SubConfig;
  setLook: (patch: Partial<V2SubConfig>) => void;
  /** `enabled: false` is no headline. */
  headline: PostPhaseEditor["headlineHook"];
  setHeadline: PostPhaseEditor["setHeadlineHook"];
  /** Null: no logo. */
  logo: LogoOverlayConfig | null;
  setLogo: (next: LogoOverlayConfig | null) => void;
  /** The picture behind `logo`, and choosing another one. `upload` puts the new one on the clip by itself. */
  logoFile: Pick<LogoOverlayEditor, "asset" | "loading" | "saving" | "error" | "upload">;
  /** `value` is what plays; `changed` is false while it is still the clip's own. `track: null` is no music. */
  music: Pick<PostPhaseEditor["backgroundMusic"], "value" | "changed" | "baseHasMusic">;
  /** `null`: back to the clip's own. */
  setMusic: (patch: Partial<BackgroundMusicEdit> | null) => void;
  /** 0 to 2, 0 is silent. Optional for fixtures; set by the real session so file receipts detect voice-level edits. */
  voiceVolume?: number;

  // Saving
  save: ClipSaveState;
  /** The browser has no net. Changes stay in this browser until it is back. */
  offline: boolean;
  /** Saves what waits now. True when the server has everything. For leaving to the detailed editor. */
  saveNow: () => Promise<boolean>;
  /** The number of the draft this page has seen. Null when there is no draft. */
  draftRevision: number | null;
  /** Null: nothing of an AI agent waits. */
  agentChanges: AgentChanges | null;

  // Notes over the page
  /** `SubtitleQaInlineBanner`'s sentence. Null: nothing to say. */
  subtitleNote: string | null;
  /** This browser has newer subtitles than the server. Null: it has not. */
  restore: (typeof SUBTITLE_DRAFT_RESTORE_COPY & { restore: () => void; discard: () => void }) | null;
  /** This browser has changes of the detailed editor that no server has. Only that editor can bring them back. Null: it has
   *  none, or this is that editor (`restore` offers them there). */
  detailedEdits: {
    /** `keep` was pressed before. */
    told: boolean;
    /** They go on waiting, and need not be mentioned again. */
    keep: () => void;
    discard: () => void;
  } | null;
  expiringGrant: NonNullable<MeData["expiringGrant"]> | null;

  rights: ClipRights;
  /** What an AI picture left, from the answer that made it. */
  setAiPictureLeft: (left: Pick<AiPictureRight, "balance" | "allowanceLeft">) => void;
  /** What the person chose when the clip was made. Goes with every search for a picture. */
  pictureSearch: { brollRegionPreference: BrollRegionPreference; stockMood: ProjectStylePack["stockMood"] | null };

  // The file
  /** Null: no file was ever made. */
  latestFile: ClipLatestFile | null;
  /** Goes up with everything the person changes that is in the file. Not with the name. */
  changes: number;
  /** Changed pictures are being put into the clip. Words typed now are kept in the browser and saved after it. */
  puttingPicturesIn: boolean;
  /** "Then make the file": remembered beside the sent picture change. Off again when the person changes something. */
  thenMakeFile: boolean;
  setThenMakeFile: (on: boolean) => void;
  /** What to do when a picture change that was found again after a reload is in. Run once, only with `thenMakeFile`. */
  afterPicturesAreIn: (run: (() => void) | null) => void;
  /** Saves, puts waiting pictures in, asks for the file. Shows no question and no toast. */
  exportNow: (options: { picturesConfirmed: true }) => Promise<ClipExportResult>;
};

/** What the hook gives. The page adds the rows (`ClipRowsFn`). */
export type ClipSessionFromHook = Omit<ClipSession, "rows">;

export type ClipSessionOptions = {
  projectId: string;
  /** The behaviour of the clip pages. Without it the hook is the old editor's. */
  forClip: true;
  /** Picture changes go to the server too. Off: they are only shown. */
  savePictures?: boolean;
  /** The detailed editor (`DetailedClipSession`). There from the first render, or never. */
  detailed?: boolean;
};

/**
 * Two versions of the project: its headline, logo, music, style and name were changed here, and somewhere else meanwhile.
 * Until one is chosen nothing of the project is saved, nothing can be changed and no file is made.
 */
export type ClipConflict = {
  /** ISO. Null: not known. */
  mineChangedAt: string | null;
  newestChangedAt: string | null;
  /** Which answer is on its way. `refresh`: the newest is being read again. */
  resolving: false | "local" | "server" | "refresh";
  /** The newest is not known for certain: `refresh` first, then a choice. */
  mustRefresh: boolean;
  error: string | null;
  keepMine: () => Promise<void>;
  takeNewest: () => Promise<void>;
  refresh: () => Promise<void>;
};

/** What the session of the detailed editor has beyond the one of the clip pages. */
export type DetailedClipSession = ClipSessionFromHook & {
  project: ReturnType<typeof useV2Project>;
  /** The hook of the old editor. To look at; what is changed with it goes through `change`. */
  editor: PostPhaseEditor;
  /**
   * The one way for a change made with `editor`, so that the session counts it (`changes`, "then make the file"). `run` gets
   * the newest editor and gives false when it changed nothing. False: nothing was changed, also while the clip is not ready
   * or `conflict` waits for an answer.
   */
  change: (run: (editor: PostPhaseEditor) => unknown) => boolean;
  /**
   * What a hand had moved and let go of goes back. Also while `conflict` waits for an answer, where nothing else can be
   * changed: the version of this page is without it then. False: it cannot now, and is to be asked for again.
   */
  takeBack: (parts: ClipWorkParts) => boolean;
  /** The project was taken away: nothing of this page is saved into it any more. The page goes elsewhere after this. */
  gone: () => void;
  /** A picture was chosen that the clip cannot take now. A press on its way makes no file without it (`pictures_stopped`). */
  pictureWaits: () => void;
  /** Null: there is one version. */
  conflict: ClipConflict | null;
  /** The server takes no splits and no deletes. Known from the first one it refused. */
  structureOff: boolean;
  /** Whether the voice of the clip is a file of its own, in the server's words. Null: it has not said it. */
  voiceAvailable: boolean | null;
  /** Why no AI picture can be made for this clip, in the server's words. Null: it can, or nobody said why not. */
  aiPictureReason: string | null;
};

export type UseClipSessionForClip = (options: ClipSessionOptions) => ClipSessionFromHook;
