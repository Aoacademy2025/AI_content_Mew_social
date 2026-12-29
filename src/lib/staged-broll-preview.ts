/** Which staged B-roll asset covers the playhead. Pure: no render job and no file. */
import { isStillBroll, resolveBrollPlaybackPlan } from "./broll-playback";
import { movementClock, type MovementClock } from "./broll-window-style";
import { hasStructure } from "./broll-window-structure";
import { isMotionBrollUri, type MotionTemplateConfig } from "./motion-broll-catalog";

export type StagedBrollSpan = {
  index: number;
  startMs: number;
  endMs: number;
  /** The window of the present base it is made of, and how the next file has it (`windowsNow`). */
  baseIndex?: number;
  window?: Record<string, unknown>;
};

export type StagedBrollEdit = {
  src?: string;
  enabled?: boolean;
  motionTemplate?: MotionTemplateConfig;
  movement?: unknown;
  splitFrom?: number;
  removed?: true;
};

export type StagedBrollOverlay = {
  src: string;
  /** Where in the file it is. Of a scene drawn by code: how long it has been on screen. */
  offsetSec: number;
  durationSec: number;
  motionTemplate?: MotionTemplateConfig;
  /** The camera over a picture that stands still, and the second of the clip at which its window begins. */
  moving?: { clock: MovementClock; startSec: number; fps: number };
  /** Drawn from the window of the next file. `held`: the first frame is the whole picture. */
  next?: { held: boolean; contain: boolean };
};

type FilmWindow = Record<string, unknown> & { start: number; end: number; stillImage?: boolean; provider?: string };
const isWindow = (window: unknown): window is FilmWindow =>
  typeof (window as FilmWindow | undefined)?.start === "number" && typeof (window as FilmWindow).end === "number";
const isScene = (window: Record<string, unknown>) => Boolean(window.motionTemplate) || isMotionBrollUri(window.src as string);

/** The second of the file that is on screen, as the renderer reads it. */
function fileSecond(window: FilmWindow, timeSec: number, fps: number): number {
  const frames = Math.max(1, Math.round(window.end * fps) - Math.round(window.start * fps));
  const length = Number(window.clipDuration) > 0 ? Math.max(1, Math.round(Number(window.clipDuration) * fps)) : null;
  const plan = resolveBrollPlaybackPlan({
    startFrom: length ? Math.round(Number(window.clipOffset ?? 0) * fps) % length : 0, totalFrames: frames, clipDurFrames: length,
  });
  const played = Math.max(0, timeSec - window.start) * fps;
  return (plan.safeStart + (plan.loopDurationInFrames ? played % plan.loopDurationInFrames : played)) / fps;
}

/** The film of the clip shows something else at this time than the next file will. */
function filmDiffers(base: readonly unknown[], span: StagedBrollSpan, window: FilmWindow, timeSec: number, fps: number): boolean {
  const at = base.findIndex((item) => isWindow(item) && timeSec >= item.start - 0.0005 && timeSec < item.end - 0.0005);
  if (at !== span.baseIndex) return true;
  const shown = base[at] as FilmWindow;
  const [was, will] = [movementClock(shown, fps), movementClock(window, fps)];
  if (was || will) {
    const place = (clock: MovementClock, { start }: FilmWindow) => clock.offset - Math.round(start * fps);
    return !was || !will || was.movement !== will.movement || was.frames !== will.frames || place(was, shown) !== place(will, window);
  }
  if (isScene(window)) return Math.max(Math.abs(shown.start - window.start), Math.abs(shown.end - window.end)) * fps > 1;
  return !isStillBroll(window) && Math.abs(fileSecond(shown, timeSec, fps) - fileSecond(window, timeSec, fps)) * fps > 1.5;
}

export function stagedBrollOverlayAt(
  timeMs: number,
  spans: readonly StagedBrollSpan[],
  edits: ReadonlyMap<number, StagedBrollEdit>,
  /** The base the film was made of. Without it a waiting split, delete or movement is not drawn. */
  film?: { bgVideos?: unknown; fps?: unknown } | null,
): StagedBrollOverlay | null {
  if (!Number.isFinite(timeMs)) return null;
  const span = spans.find((item) => timeMs >= item.startMs && timeMs < item.endMs);
  if (!span) return null;
  const edit = edits.get(span.index);
  if (edit?.enabled === false) return null;
  const next = film && nextPictureAt(timeMs / 1_000, span, edit, edits, film);
  if (next) return next;
  const src = edit?.src?.trim();
  if (!src) return null;
  const durationSec = Math.max(0.2, (span.endMs - span.startMs) / 1000);
  return {
    src,
    offsetSec: Math.max(0, (timeMs - span.startMs) / 1000),
    durationSec,
    ...(edit?.motionTemplate ? { motionTemplate: edit.motionTemplate } : {}),
  };
}

/** Only a waiting movement, split or delete is drawn from the window of the next file. */
function nextPictureAt(
  timeSec: number, span: StagedBrollSpan, edit: StagedBrollEdit | undefined, edits: ReadonlyMap<number, StagedBrollEdit>,
  film: { bgVideos?: unknown; fps?: unknown },
): StagedBrollOverlay | null {
  const { window } = span;
  const structural = [...edits.values()].some(hasStructure);
  if ((!structural && !edit?.movement) || !isWindow(window) || !Array.isArray(film.bgVideos)) return null;
  const scene = isScene(window);
  const src = scene && !isMotionBrollUri(window.src as string)
    ? `motion://${(window.motionTemplate as MotionTemplateConfig).templateId}` : window.src;
  if (window.brollEnabled === false || typeof src !== "string" || !src) return null;
  const fps = typeof film.fps === "number" && film.fps > 0 ? film.fps : 30;
  if (!edit?.src && !edit?.movement && !filmDiffers(film.bgVideos, span, window, timeSec, fps)) return null;
  const clock = movementClock(window, fps);
  const held = Boolean(clock) || (!scene && isStillBroll(window));
  return {
    src,
    offsetSec: scene ? Math.max(0, timeSec - window.start) : held ? 0 : fileSecond(window, timeSec, fps),
    durationSec: Math.max(0.2, window.end - window.start),
    ...(window.motionTemplate ? { motionTemplate: window.motionTemplate as MotionTemplateConfig } : {}),
    ...(clock ? { moving: { clock, startSec: window.start, fps } } : {}),
    next: { held, contain: window.fit === "contain" },
  };
}
