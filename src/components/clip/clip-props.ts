/**
 * Props of the parts of the finished-clip page and the edit page. The two pages are handed the parts instead of
 * importing them, so each part can be built and looked at alone. The clip itself is `ClipSession`.
 */
import type { ComponentType, ReactNode } from "react";
import type {
  AgentChanges,
  AiPictureRight,
  ClipRights,
  ClipRow,
  ClipSaveState,
  ClipSession,
  ClipWindow,
  ClipWindowEdit,
  ClipWords,
  PictureChoice,
} from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { BackgroundMusicEdit } from "@/lib/background-music";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import type { LogoOverlayConfig } from "@/lib/logo-overlay";

const day = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" });
/** The {date} of both pages, "26 ธ.ค.". */
export const clipDay = (iso: string) => day.format(new Date(iso));

// ── One press gives the file ───────────────────────────────────────────────

/** Where the file was handed over, as it is counted. */
export type ClipFileSurface = "finished_desktop" | "finished_mobile" | "edit_desktop" | "edit_mobile";

/**
 * The lines of the plan's table "what a press on ดาวน์โหลดคลิป does", in its order. `none`: there is nothing to hand
 * over (loading, gone, not found). `refused`: any other refusal.
 */
export type ClipFileState =
  | "none"
  | "ready"
  | "pictures"
  | "making"
  | "started"
  | "failed"
  | "changed_elsewhere"
  | "empty_row"
  | "too_many"
  | "not_in_plan"
  | "refused";

/** What `useClipFile` answers. */
export type ClipFile = {
  state: ClipFileState;
  /** Only with `making`, and only what the job reported. Null: show no number. */
  percent: number | null;
  /** The server's own Thai sentence for `not_in_plan` and `refused`. Null: use the words of `failed`. */
  message: string | null;
  /** The row without words, with `empty_row`. Else null. */
  rowIndex: number | null;
  /** The browser was given a file since this page was opened. No offer and no share before it. */
  handedOver: boolean;
  /** The main button, for every state in which it asks for the file (also "ลองอีกครั้ง"). A second press does nothing more. */
  press: () => void;
  /** "ดาวน์โหลดอีกครั้ง": the same file once more. Null while there is none to give. */
  again: (() => void) | null;
  /** "แชร์หรือเก็บลงรูปภาพ". Null until the file was fetched and this browser says that it can share it. */
  share: (() => void) | null;
  /** "ไฟล์สำหรับใส่เสียงใน TikTok". Null when the job has no such file. */
  tiktokSound: (() => void) | null;
  /** "ตั้งเวลาโพสต์". Null before the file was handed over. */
  schedulePost: (() => void) | null;
};

export type UseClipFile = (input: { session: ClipSession; surface: ClipFileSurface }) => ClipFile;

/** The main button with its words, the strip of a file being made, and the small links after it. */
export type ClipFileStatusProps = {
  file: ClipFile;
  /** Says "phone" where the words differ. */
  surface: ClipFileSurface;
  /** ISO, the {date} of `ready`. Null: that line is left out. */
  keepUntil: string | null;
  /** The button is quiet and says "รอเน็ตกลับมา". */
  offline: boolean;
  /** "แก้คลิป" of `empty_row`: the edit page opens at the row, or jumps there. */
  onFixRow: (rowIndex: number) => void;
  /** The page's own button beside "ดาวน์โหลดอีกครั้ง", in one row with it. The edit page gives none. */
  beside?: ReactNode;
};

/** Asks the server itself whether there is an offer for this person. Mounted only after a file was handed over. */
export type OfferStripProps = { page: "finished" | "edit" };

// ── The clip and its name ──────────────────────────────────────────────────

/**
 * The clip with everything that will be in the file: subtitles, headline, logo, stat cards, music and pictures that
 * wait. Buttons and the time bar belong to the page and work through `session.player`.
 */
export type ClipPlayerProps = {
  session: ClipSession;
  /** Starts by itself without sound and begins again at the end (finished-clip page). */
  autoPlay: boolean;
  /** What the page lays over the picture. */
  children?: ReactNode;
};

export type ClipNameProps = {
  name: string;
  /** Called once per change with 1 to 80 letters, never with an empty name. */
  onRename: (name: string) => void;
};

/** The rows beside the finished clip, three at a time. */
export type ClipRowsListProps = {
  rows: readonly ClipRow[];
  /** Where the player is, to mark the row. */
  timeMs: number;
  onJump: (startMs: number) => void;
  /** The edit page at that row ("แก้"). */
  editHref: (startMs: number) => string;
};

// ── Changing the clip ──────────────────────────────────────────────────────

/** One step back: what was there before the change. */
export type ClipStep =
  /** Typing in one row is one step, until another row or tool is touched. */
  | { kind: "words"; rowIndex: number; before: ClipWords }
  | { kind: "picture"; before: ClipWindowEdit }
  /** Both neighbours of the joint. `back`: deleted pictures lie between them and went along, so it is moved back instead. */
  | { kind: "joint"; before: [ClipWindowEdit, ClipWindowEdit]; back?: { leftIndex: number; ms: number } }
  | { kind: "look"; before: ClipSession["look"] }
  | { kind: "headline"; before: HeadlineHookConfig }
  | { kind: "logo"; before: LogoOverlayConfig | null }
  /** Null: the clip's own music. */
  | { kind: "music"; before: BackgroundMusicEdit | null };

/** The setters of the session, each remembered as a step. The edit page changes the clip only through these. */
export type ClipEdits = Pick<
  ClipSession,
  "setPicture" | "moveJoint" | "setLook" | "setHeadline" | "setLogo" | "setMusic"
> & {
  setRowText: (rowIndex: number, text: string) => void;
  /** False when it did not work; the reason is in `session.logoFile.error`. */
  uploadLogo: (file: File) => Promise<boolean>;
};

/**
 * `src/components/clip/use-clip-history.ts`. Holds the steps of this visit. Steps with pictures end when
 * `session.baseJobId` becomes another one: a download has put them into the clip.
 */
export type ClipHistory = {
  edits: ClipEdits;
  canUndo: boolean;
  /** "ย้อนกลับ" */
  undo: () => void;
};
export type UseClipHistory = (session: ClipSession) => ClipHistory;

/** กำลังบันทึก / บันทึกแล้ว / ยังไม่ได้บันทึก */
export type SaveSignProps = { save: ClipSaveState };

/** "เปลี่ยนภาพ" of one row that has a picture of its own. Searches when it is mounted, not before. */
export type PicturePickerProps = {
  /** An attempt to make an AI picture is kept per account, project and window. */
  accountId: string | null;
  projectId: string;
  /** `videoJobId` of the generate route. */
  baseJobId: string;
  row: ClipRow;
  window: ClipWindow;
  search: ClipSession["pictureSearch"];
  rights: Pick<ClipRights, "ownFile" | "aiPicture">;
  /** False: not now. It is given again when the clip can take it (`useGivePictures`). */
  onChange: (choice: PictureChoice) => boolean;
  /** After an AI picture was made: what the answer says is left. */
  onAiPictureLeft: (left: Pick<AiPictureRight, "balance" | "allowanceLeft">) => void;
  onClose: () => void;
};

/** One of the four tools: what opens under its button, and the present setting that the button itself shows. */
export type ClipTool<Props> = {
  Panel: ComponentType<Props>;
  now: (props: Props) => string;
};

export type SubtitleToolProps = {
  look: ClipSession["look"];
  /** "แบบของคลิปนี้" */
  madeLook: ClipSession["madeLook"];
  onChange: ClipEdits["setLook"];
};

export type HeadlineToolProps = {
  headline: HeadlineHookConfig;
  durationMs: number;
  /** `{ enabled: false }`: ไม่ใส่พาดหัว */
  onChange: ClipEdits["setHeadline"];
};

export type LogoToolProps = {
  logo: LogoOverlayConfig | null;
  file: Pick<ClipSession["logoFile"], "asset" | "loading" | "saving" | "error">;
  allowed: boolean;
  onUpload: ClipEdits["uploadLogo"];
  /** `null`: เอาโลโก้ออก */
  onChange: ClipEdits["setLogo"];
};

export type MusicToolProps = {
  music: ClipSession["music"];
  /** False: "คลิปนี้เปลี่ยนเพลงไม่ได้" */
  allowed: boolean;
  /** `{ track: null }`: ไม่ใส่เพลง */
  onChange: ClipEdits["setMusic"];
};

/** "ปรับจังหวะละเอียด", computer only. */
export type TimingStripProps = {
  windows: readonly ClipWindow[];
  durationMs: number;
  timeMs: number;
  onMove: ClipEdits["moveJoint"];
};

/** The strip "AI แก้คลิปนี้ไว้" with "กลับไปก่อน AI แก้", which asks first and then calls the route itself. */
export type AiChangesProps = {
  projectId: string;
  /** Sent as `expectedRevision`. */
  draftRevision: number;
  changes: AgentChanges;
  /** How many rows carry the tag. 0: only the headline, music or look was changed. */
  rowCount: number;
  /** The server went back: read the clip again. */
  onWentBack: () => void;
  /** 409 `stale_revision`: nothing was removed, something newer is there. */
  onChangedElsewhere: () => void;
};

/** Which rows an AI agent changed, by `ClipRow.index`. */
export type AgentRowsFn = (changes: AgentChanges | null, rows: readonly ClipRow[]) => ReadonlySet<number>;

// ── The two pages ──────────────────────────────────────────────────────────

export type ClipPageProps = {
  session: ClipSession;
  file: ClipFile;
  surface: Extract<ClipFileSurface, `finished_${string}`>;
  parts: {
    FileStatus: ComponentType<ClipFileStatusProps>;
    OfferStrip: ComponentType<OfferStripProps>;
  };
};

export type EditPageProps = {
  session: ClipSession;
  history: ClipHistory;
  file: ClipFile;
  surface: Extract<ClipFileSurface, `edit_${string}`>;
  /** From `?t=`: opens at the row that is said then. Null: at the first one. */
  startMs: number | null;
  parts: {
    Player: ComponentType<ClipPlayerProps>;
    Name: ComponentType<ClipNameProps>;
    FileStatus: ComponentType<ClipFileStatusProps>;
    OfferStrip: ComponentType<OfferStripProps>;
    PicturePicker: ComponentType<PicturePickerProps>;
    subtitle: ClipTool<SubtitleToolProps>;
    headline: ClipTool<HeadlineToolProps>;
    logo: ClipTool<LogoToolProps>;
    music: ClipTool<MusicToolProps>;
    TimingStrip: ComponentType<TimingStripProps>;
    AiChanges: ComponentType<AiChangesProps>;
    /** The tag "AI แก้" on a row. */
    AiTag: ComponentType;
    agentRows: AgentRowsFn;
  };
};
