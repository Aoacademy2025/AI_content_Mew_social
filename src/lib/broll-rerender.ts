// Pure merge/validation helpers for the free per-window b-roll re-render (job mode
// `broll-rerender`). No DB, no network — unit-tested by scripts/verify-broll-rerender.ts.
//
// Flow: after a user swaps, adjusts timing, or changes visibility of b-roll windows in Editor v2
// Post phase, the client batches the edits and the orchestrator merges them onto the SOURCE
// preview's `bgVideos[]`, then re-renders the base reusing the job's TTS/avatar (no minute
// charge — see the render route's `rerenderOf` skip).
//
// Invariants enforced here (violating any = broken subtitle timing or a charge/SSRF hole):
//  - timing edits may move only a shared boundary: the full timeline stays contiguous (apart
//    from an unchanged legacy generated frame gap) and keeps
//    its original outer bounds; surviving windows retain their order and captions stay fixed.
//  - optional `src` is the ONLY place a client-named asset path enters the re-render, so it
//    is whitelisted to a single flat `.mp4` under our own /api/renders or /api/stocks route
//    (no traversal, no external host, no nested path). Visibility-only edits do not need src.

import {
  BROLL_TIMELINE_TOLERANCE_MS,
  MIN_BROLL_TIMELINE_WINDOW_MS,
  boundaryMs,
} from "./broll-timeline-boundary";
import {
  isBrollFit,
  isBrollMovement,
  type BrollMovement,
  isBrollTransition,
  isBrollTransitionEdit,
  type BrollFit,
  type BrollTransition,
  type BrollTransitionEdit,
} from "./broll-window-style";
import {
  isMotionBrollUri,
  normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
  type MotionTemplateConfig,
} from "./motion-broll-catalog";

import { renderedWindowSpansMs } from "./broll-coverage";
import { MAX_BROLL_WINDOW_EDITS, hasStructure, legacyFrameGap, pictureLayout, type PicturePosition } from "./broll-window-structure";
export { MAX_BROLL_WINDOW_EDITS } from "./broll-window-structure";

// The finished-clip renderer uses RENDER_FPS = 30. Coverage ends each window
// at the first frame on or after its boundary (makeTargets in broll-coverage).
// Carry the frames actually shown, including when a cut falls between frames.
const renderFrame = (time: number) => Math.ceil(time * 30 - 1e-6);
function playedSeconds(start: number, end: number): number {
  return (renderFrame(end) - renderFrame(start)) / 30;
}

export type WindowEdit = {
  splitFrom?: number;
  removed?: true;
  index: number;
  /** Timeline seconds. Validated as one contiguous shared-boundary move during merge. */
  start?: number;
  /** Timeline seconds. Validated as one contiguous shared-boundary move during merge. */
  end?: number;
  src?: string;
  keyword?: string;
  /** Actual replacement duration from the server-side upload/select/generate response. */
  clipDuration?: number;
  /** Repeat an uploaded still-derived clip without substituting another scene. */
  stillImage?: boolean;
  /** Explicit per-window visibility. Tri-state in persisted config: undefined = legacy default. */
  enabled?: boolean;
  /** De-identified rejection class used only by server-owned quality telemetry. */
  replacementKind?: "stock" | "upload" | "ai" | "motion";
  /** Durable paid image candidate. It is promoted to the Visual Beat only after Apply succeeds. */
  imageJobId?: string;
  /** EP5 #11: how the window ends. "default" drops the window's own value (follow the project). */
  transition?: BrollTransitionEdit;
  /** U3: "cover" (crop to fill) or "contain" (letterbox over a blurred copy). */
  fit?: BrollFit;
  movement?: BrollMovement;
  /** Procedural Canvas / HyperFrames Motion B-Roll scene configuration. */
  motionTemplate?: MotionTemplateConfig;
};

/** The exact media/job pair an export must bind to after any pending B-roll apply. */
export type BrollExportSource = {
  jobId: string;
  videoUrl: string;
  compositeBaseUrl: string | null;
};

/**
 * Resolve the source used by Export without ever falling back to stale media.
 *
 * Pending window edits live in browser state until a free `broll-rerender` job succeeds.
 * Exporting the current source while edits are pending silently drops uploaded/selected B-roll,
 * so a failed apply returns `null` and aborts Export instead of using `current`.
 */
export async function resolveBrollExportSource(input: {
  pendingEditCount: number;
  current: BrollExportSource;
  applyPending: () => Promise<BrollExportSource | null>;
}): Promise<BrollExportSource | null> {
  if (input.pendingEditCount <= 0) return input.current;
  return input.applyPending();
}

// Single flat file under our own render/stock routes. `[\w.-]+` forbids `/` and (with the
// anchored, single-segment shape) any `..` traversal that would still contain a separator;
// a bare `..secret.mp4` can't traverse without a `/`, and the route serves flat basenames.
const SRC_RE = /^\/api\/(renders|stocks)\/[\w.-]+\.mp4$/;
const IMAGE_JOB_ID_RE = /^[a-z0-9_-]{8,120}$/iu;
const KEYWORD_MAX = 200;
const MAX_CLIP_DURATION_SECONDS = 24 * 60 * 60;
export const MOVEMENT_UNAVAILABLE = "ช่วงนี้ใช้การขยับภาพไม่ได้";
const TRANSITION_ERROR = "รูปแบบการเปลี่ยนฉาก b-roll ไม่ถูกต้อง";

/**
 * Validate + normalize the client-sent window edits. Returns the deduped edit list (last-wins
 * per index) or `{ error }` with a Thai message. Every item must change `src`, `enabled`, `start`,
 * `end`, `transition`, `movement` or `fit`. Rejects: non-array, 0 or more than MAX_BROLL_WINDOW_EDITS edits, non-integer/negative index, a supplied `src`
 * that isn't a single flat `.mp4` under /api/renders or /api/stocks (or a validated `motion://` URI), non-boolean `enabled`, and
 * a keyword without a replacement source.
 */
export function validateWindowEdits(edits: unknown): WindowEdit[] | { error: string } {
  if (!Array.isArray(edits)) return { error: "รูปแบบการแก้ b-roll ไม่ถูกต้อง" };
  if (edits.length < 1) return { error: "ไม่มีการแก้ b-roll" };
  if (edits.length > MAX_BROLL_WINDOW_EDITS) return { error: `แก้ b-roll ได้ครั้งละไม่เกิน ${MAX_BROLL_WINDOW_EDITS} จุด` };

  // Dedupe by index (last wins) while preserving encounter order of the survivors.
  const byIndex = new Map<number, WindowEdit>();
  for (const raw of edits) {
    if (typeof raw !== "object" || raw === null) return { error: "รายการแก้ b-roll ไม่ถูกต้อง" };
    const {
      index, src, keyword, clipDuration, enabled, start, end, replacementKind, imageJobId, stillImage, transition, fit, movement, motionTemplate, splitFrom, removed,
    } = raw as Record<string, unknown>;
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) {
      return { error: "ตำแหน่งช่วง b-roll ไม่ถูกต้อง" };
    }
    if ((splitFrom !== undefined && (typeof splitFrom !== "number" || !Number.isSafeInteger(splitFrom) || splitFrom < 0 || start === undefined))
      || (removed !== undefined && (removed !== true || splitFrom !== undefined || src !== undefined || enabled !== undefined || fit !== undefined || movement !== undefined || transition !== undefined))
      || (byIndex.has(index) && (hasStructure(byIndex.get(index)!) || splitFrom !== undefined || removed !== undefined))) {
      return { error: "รายการแยกหรือลบภาพไม่ถูกต้อง" };
    }
    const hasSrc = src !== undefined;
    const hasEnabled = enabled !== undefined;
    const hasStart = start !== undefined;
    const hasEnd = end !== undefined;
    const hasTransition = transition !== undefined;
    const hasFit = fit !== undefined;
    if (!removed && !hasSrc && !hasEnabled && !hasStart && !hasEnd && !hasTransition && !hasFit && movement === undefined) {
      return { error: "รายการแก้ b-roll ไม่มีการเปลี่ยนแปลง" };
    }
    if (hasTransition && !isBrollTransitionEdit(transition)) {
      return { error: TRANSITION_ERROR };
    }
    if (movement !== undefined && (!isBrollMovement(movement) || fit === "contain" || isMotionBrollUri(src))) {
      return { error: MOVEMENT_UNAVAILABLE };
    }
    if (hasFit && !isBrollFit(fit)) {
      return { error: "รูปแบบการจัดภาพ b-roll ไม่ถูกต้อง" };
    }
    const isMotionSrc = typeof src === "string" && isMotionBrollUri(src);
    if (hasSrc && (typeof src !== "string" || (!SRC_RE.test(src) && !isMotionSrc))) {
      return { error: "ไฟล์ b-roll ไม่ถูกต้อง (ต้องเป็นไฟล์ .mp4 ในระบบ)" };
    }
    if (hasEnabled && typeof enabled !== "boolean") {
      return { error: "สถานะเปิดปิด b-roll ไม่ถูกต้อง" };
    }
    if (
      (hasStart && (
        typeof start !== "number" || !Number.isFinite(start) || start < 0 || start > MAX_CLIP_DURATION_SECONDS
      ))
      || (hasEnd && (
        typeof end !== "number" || !Number.isFinite(end) || end <= 0 || end > MAX_CLIP_DURATION_SECONDS
      ))
    ) {
      return { error: "ช่วงเวลา b-roll ไม่ถูกต้อง" };
    }
    if (
      replacementKind !== undefined
      && (replacementKind !== "stock" && replacementKind !== "upload" && replacementKind !== "ai" && replacementKind !== "motion")
    ) {
      return { error: "ประเภทไฟล์ b-roll ที่ใช้แทนไม่ถูกต้อง" };
    }
    if (replacementKind !== undefined && !hasSrc) {
      return { error: "ประเภทไฟล์ b-roll ต้องส่งพร้อมไฟล์ที่ใช้แทน" };
    }
    if (
      imageJobId !== undefined
      && (
        typeof imageJobId !== "string"
        || !IMAGE_JOB_ID_RE.test(imageJobId)
        || replacementKind !== "ai"
        || !hasSrc
      )
    ) {
      return { error: "งานภาพ AI ที่รอใช้ไม่ถูกต้อง" };
    }
    let normalizedMotionTemplate: MotionTemplateConfig | undefined;
    if (motionTemplate !== undefined) {
      const parsed = normalizeMotionTemplateConfig(motionTemplate);
      if (!parsed || !isMotionSrc) {
        return { error: "ข้อมูลเทมเพลตโมชัน b-roll ไม่ถูกต้อง" };
      }
      normalizedMotionTemplate = parsed;
    } else if (isMotionSrc) {
      const tid = parseMotionTemplateIdFromUri(src);
      if (tid) normalizedMotionTemplate = normalizeMotionTemplateConfig({ templateId: tid }) ?? undefined;
    }
    if (keyword !== undefined && typeof keyword !== "string") {
      return { error: "คำค้น b-roll ไม่ถูกต้อง" };
    }
    if (keyword !== undefined && !hasSrc) {
      return { error: "คำค้น b-roll ต้องส่งพร้อมไฟล์ที่ใช้แทน" };
    }
    if (
      clipDuration !== undefined
      && (
        !hasSrc
        || typeof clipDuration !== "number"
        || !Number.isFinite(clipDuration)
        || clipDuration <= 0
        || clipDuration > MAX_CLIP_DURATION_SECONDS
      )
    ) {
      return { error: "ความยาวไฟล์ b-roll ไม่ถูกต้อง" };
    }
    if (stillImage !== undefined && (!hasSrc || typeof stillImage !== "boolean")) {
      return { error: "ชนิดภาพ b-roll ไม่ถูกต้อง" };
    }
    const trimmedKeyword = typeof keyword === "string" ? keyword.trim().slice(0, KEYWORD_MAX) : "";
    const edit: WindowEdit = {
      index,
      ...(typeof splitFrom === "number" ? { splitFrom } : {}),
      ...(removed === true ? { removed } : {}),
      ...(typeof start === "number" ? { start } : {}),
      ...(typeof end === "number" ? { end } : {}),
      ...(typeof src === "string" ? { src } : {}),
      ...(trimmedKeyword ? { keyword: trimmedKeyword } : {}),
      ...(typeof clipDuration === "number" ? { clipDuration } : {}),
      ...(typeof stillImage === "boolean" ? { stillImage } : {}),
      ...(typeof enabled === "boolean" ? { enabled } : {}),
      ...(replacementKind === "stock" || replacementKind === "upload" || replacementKind === "ai" || replacementKind === "motion"
        ? { replacementKind }
        : {}),
      ...(typeof imageJobId === "string" ? { imageJobId } : {}),
      ...(isBrollTransitionEdit(transition) ? { transition } : {}),
      ...(isBrollFit(fit) ? { fit } : {}),
      ...(isBrollMovement(movement) ? { movement } : {}),
      ...(normalizedMotionTemplate ? { motionTemplate: normalizedMotionTemplate } : {}),
    };
    byIndex.set(index, edit); // last-wins
  }
  return Array.from(byIndex.values());
}

/** One free re-render: the window edits plus an optional new project default transition and/or presenter punchZoom. */
export type BrollRerenderRequest = { windowEdits: WindowEdit[]; brollTransition?: BrollTransition; punchZoom?: boolean };

/**
 * Validate a whole `broll-rerender` request. A project default (`brollTransition`, EP5 #11) or
 * presenter zoom (`punchZoom`, EP5 #4) is a change on its own, so it may come with no window edits
 * at all; without either this is exactly `validateWindowEdits` (same errors, same result).
 */
export function validateBrollRerenderRequest(
  windowEdits: unknown,
  brollTransition: unknown,
  punchZoom?: unknown,
): BrollRerenderRequest | { error: string } {
  if (brollTransition !== undefined && !isBrollTransition(brollTransition)) return { error: TRANSITION_ERROR };
  if (punchZoom !== undefined && typeof punchZoom !== "boolean") return { error: "ตั้งค่าการซูมผู้พูดไม่ถูกต้อง" };
  const hasProjectLevelChange = isBrollTransition(brollTransition) || typeof punchZoom === "boolean";
  if (hasProjectLevelChange) {
    if (windowEdits === undefined || (Array.isArray(windowEdits) && windowEdits.length === 0)) {
      return {
        windowEdits: [],
        ...(isBrollTransition(brollTransition) ? { brollTransition } : {}),
        ...(typeof punchZoom === "boolean" ? { punchZoom } : {}),
      };
    }
  }
  const edits = validateWindowEdits(windowEdits);
  if ("error" in edits) return edits;
  return {
    windowEdits: edits,
    ...(isBrollTransition(brollTransition) ? { brollTransition } : {}),
    ...(typeof punchZoom === "boolean" ? { punchZoom } : {}),
  };
}

export type AppliedFirstPassVisualRejectionReason =
  | "stock_replacement"
  | "upload_replacement"
  | "broll_disabled";

/**
 * Classify an applied edit only when the SOURCE window was AI. Replacement
 * metadata describes the new asset and therefore cannot establish the
 * first-pass denominator by itself (for example Stock -> Stock in AutoMix).
 */
export function firstPassVisualRejectionReasonForWindow(
  sourceWindow: unknown,
  edit: WindowEdit,
): AppliedFirstPassVisualRejectionReason | null {
  if (!sourceWindow || typeof sourceWindow !== "object" || Array.isArray(sourceWindow)) return null;
  const source = sourceWindow as Record<string, unknown>;
  const provider = typeof source.provider === "string" ? source.provider : "";
  const src = typeof source.src === "string" ? source.src : "";
  const sourceWasAi = provider === "runpod" || provider === "kie-ai" || src.includes("/broll-ai-");
  if (!sourceWasAi) return null;
  if (edit.enabled === false) return "broll_disabled";
  if (edit.replacementKind === "stock") return "stock_replacement";
  if (edit.replacementKind === "upload") return "upload_replacement";
  return null;
}

/**
 * Apply validated edits onto the source preview's `bgVideos[]`. Returns a NEW array (source not
 * mutated) or `{ error }`. Every edit's index is bounds-checked against `bgVideos.length` first —
 * an out-of-range index rejects the WHOLE merge (no partial application). For each edited window:
 * optionally replace `src` (+ `keyword`), optionally persist `brollEnabled`, reset source
 * playback metadata only for replacements, and apply timing only when the resulting windows keep
 * the original outer bounds and one continuous shared-boundary timeline. Order is preserved.
 */
export function mergeWindowEdits(
  bgVideos: unknown[],
  edits: WindowEdit[],
  firstWindows?: Record<string, unknown>[],
): { bgVideos: Record<string, unknown>[]; layout?: PicturePosition[] } | { error: string } {
  if (!Array.isArray(bgVideos) || bgVideos.length === 0) {
    return { error: "วิดีโอต้นฉบับไม่มีข้อมูล b-roll ที่แก้ไขได้" };
  }
  if (!Array.isArray(edits) || edits.length > MAX_BROLL_WINDOW_EDITS || edits.some(e => !e || typeof e !== "object")) return { error: "รายการแก้ b-roll ไม่ถูกต้อง" };
  const layout = edits.some(hasStructure) ? pictureLayout(bgVideos, edits) : undefined;
  if (layout && "error" in layout) return layout;
  for (const e of edits) {
    if (!layout && Number.isSafeInteger(e.index) && e.index >= bgVideos.length) {
      return { error: `ตำแหน่งช่วง b-roll เกินจำนวนที่มี (${bgVideos.length} ช่วง)` };
    }
    if (!Number.isSafeInteger(e.index) || e.index < 0
      || (e.removed && (e.src !== undefined || e.enabled !== undefined || e.fit !== undefined || e.movement !== undefined || e.transition !== undefined))) {
      return { error: "ตำแหน่งช่วง b-roll ไม่ถูกต้อง" };
    }
  }
  const byIndex = new Map(edits.map((e) => [e.index, e]));
  // Track advancing playback offsets when one multi-second video is batch-assigned across
  // multiple consecutive windows, avoiding jarring 0.0s jump-cut loops on every window.
  const nextOffsetBySrc = new Map<string, number>();

  // The renderer may already have started the next shot early to cover a
  // short file. Keep that shot at the same frame after the short file goes.
  const previousSpans = layout && edits.some(e => e.removed)
    ? renderedWindowSpansMs(bgVideos, layout[layout.length - 1].end, 30) : undefined;
  const merged: Record<string, unknown>[] = [];
  for (let position = 0; position < (layout?.length ?? bgVideos.length); position++) {
    const row = layout?.[position];
    const i = row?.index ?? position;
    const v = bgVideos[row?.baseIndex ?? i];
    if (typeof v !== "object" || v === null) {
      // A non-object entry can only be edited safely if it's not targeted; an edit targeting it
      // has nothing to spread onto → reject rather than fabricate a window.
      if (byIndex.has(i)) return { error: `ช่วง b-roll ที่ ${i} เสียหาย` };
      merged.push(v as Record<string, unknown>);
      continue;
    }
    const base = { ...(v as Record<string, unknown>) };
    const e = byIndex.get(i);
    if (row) {
      // Only the picture that gained time or was split needs local playback.
      // Leave unrelated clips on their original repair policy.
      if (row.index !== row.baseIndex || layout![position + 1]?.baseIndex === row.baseIndex
        || row.start < Number(base.start) || row.end > Number(base.end)) {
        base.loopWindowEnd ??= Number(base.end);
      }
      if (row.baseIndex === layout![0].baseIndex && row.baseIndex > 0 && !base.timelineAligned) {
        base.resumeAt ??= Number(base.start);
      }
      if (previousSpans && byIndex.get(row.baseIndex - 1)?.removed && !base.timelineAligned
        && !base.clipOffset && base.brollEnabled !== false) {
        const prior = previousSpans.get(row.baseIndex);
        const start = renderFrame(Number(base.start));
        if (prior && Math.round(prior.startMs * 30 / 1000) < start && Math.round(prior.endMs * 30 / 1000) > start) {
          base.clipOffset = (start - Math.round(prior.startMs * 30 / 1000)) / 30;
        }
      }
      Object.assign(base, { start: row.start, end: row.end, originalIndex: row.originalIndex });
      if (row.index !== row.baseIndex) {
        const left = layout![position - 1];
        const from = typeof base.resumeAt === "number" && base.resumeAt <= row.start
          ? Math.max(left.start, base.resumeAt) : left.start;
        base.originalOffset = Number(base.originalOffset ?? 0) + playedSeconds(from, row.start);
        base.clipOffset = base.timelineAligned ? row.start : Number(base.clipOffset ?? 0) + playedSeconds(from, row.start);
      }
    }
    if (row && base.movement) {
      base.movementStart ??= (v as Record<string, unknown>).start;
      base.movementEnd ??= (v as Record<string, unknown>).end;
    }
    if (!e) { merged.push(base); continue; }
    if (!row && typeof e.start === "number") base.start = e.start;
    if (!row && typeof e.end === "number") base.end = e.end;
    // Restoring a moving original can name the very same file. Keep its
    // provider, duration and playback offset so omission restores legacy playback.
    const sameMovingPicture = e.src === base.src && base.movement && !e.movement;
    if (e.src && !sameMovingPicture) {
      // HERO-44: a window the customer was left to fill is hidden only because it had
      // nothing to show. Filling it makes it visible; a hidden window that already had
      // footage keeps its state, and an explicit `enabled` below still wins either way.
      if (!base.src && base.brollEnabled === false) base.brollEnabled = true;
      // Replacement: reset clip playback and strip metadata that describes the OLD asset.
      delete base.clipDuration;
      delete base.provider;
      delete base.title;
      delete base.query;
      delete base.selectionReason;
      delete base.relevanceScore;
      // `timelineAligned` belongs to the uploaded presenter clip: its source time IS the
      // timeline time. A replacement plays from its own start; inheriting the flag asks a
      // 5 s clip in a window at 6 s to play from its 6th second, so coverage drops it and
      // silently puts the presenter back.
      delete base.timelineAligned;
      delete base.resumeAt;
      delete base.stillImage;
      delete base.motionTemplate;
      // HERO-173: the shot count describes how the OLD clip was rendered.
      delete base.stillShotCount;
      base.src = e.src;
      if (isMotionBrollUri(e.src)) {
        base.provider = "motion";
        if (e.motionTemplate) {
          base.motionTemplate = e.motionTemplate;
        } else {
          const tid = parseMotionTemplateIdFromUri(e.src);
          const fallback = tid ? normalizeMotionTemplateConfig({ templateId: tid }) : null;
          if (fallback) base.motionTemplate = fallback;
        }
      }
      if (e.keyword) base.keyword = e.keyword;
      if (e.clipDuration !== undefined) base.clipDuration = e.clipDuration;
      if (e.stillImage === true) base.stillImage = true;
      const windowDur =
        typeof base.start === "number" && typeof base.end === "number" && base.end > base.start
          ? base.end - base.start
          : 0;
      if (
        e.stillImage !== true
        && !isMotionBrollUri(e.src)
        && typeof e.clipDuration === "number"
        && Number.isFinite(e.clipDuration)
        && e.clipDuration > 0
        && windowDur > 0
      ) {
        const maxStartOffset = Math.max(0, e.clipDuration - windowDur);
        const cursor = nextOffsetBySrc.get(e.src) ?? 0;
        const rawOffset = cursor > 0 && cursor + windowDur <= e.clipDuration + 0.05
          ? Math.min(cursor, maxStartOffset)
          : 0;
        const offset = Math.round(rawOffset * 1000) / 1000;
        base.clipOffset = offset;
        const nextCursor = offset + windowDur;
        nextOffsetBySrc.set(e.src, nextCursor < e.clipDuration - 0.1 ? nextCursor : 0);
      } else {
        base.clipOffset = 0;
      }
    }
    // A restored right half starts at its own frame of the first film, even after
    // an intervening replacement. Only a server record can supply the first offset.
    const first = typeof base.originalIndex === "number" ? firstWindows?.[base.originalIndex] : undefined;
    if (e.src && first?.src === e.src && !isMotionBrollUri(e.src)) {
      base.clipOffset = first.timelineAligned ? base.start : Number(first.clipOffset ?? 0) + Number(base.originalOffset ?? 0);
      if (first.timelineAligned) base.timelineAligned = true;
    } else if (row && row.index !== row.baseIndex && e.src && merged[position - 1].src === e.src) {
      base.clipOffset = Number(merged[position - 1].clipOffset ?? 0) + playedSeconds(layout![position - 1].start, row.start);
    }
    if (typeof e.enabled === "boolean") {
      // Keep true explicitly as well: Upload Avatar defaults alternate by window, so an explicit
      // true is required to turn B-roll ON over a window that used to show the uploaded speaker.
      base.brollEnabled = e.enabled;
    }
    // EP5 #11 / U3: style belongs to the window, so a replacement above keeps it.
    if (e.transition === "default") delete base.transition;
    else if (e.transition) base.transition = e.transition;
    if (e.fit) base.fit = e.fit;
    if (e.src || base.fit === "contain" || (e.movement && e.movement !== base.movement)) {
      delete base.movement;
      delete base.movementStart;
      delete base.movementEnd;
    }
    if (e.movement !== undefined) {
      if (!isBrollMovement(e.movement) || base.fit === "contain" || base.timelineAligned || base.motionTemplate
        || isMotionBrollUri(base.src) || (base.stillShotCount ?? 1) !== 1) return { error: MOVEMENT_UNAVAILABLE };
      base.movement = e.movement;
    }
    merged.push(base);
  }

  if (layout) {
    for (let i = 1; i < layout.length; i++) {
      const row = layout[i];
      if (row.index === row.baseIndex) continue;
      const left = merged[i - 1];
      const right = merged[i];
      // A waiting choice copied by changePictureStructure has no clock yet.
      if (left.movement && left.movement === right.movement && left.src === right.src) {
        left.movementStart = right.movementStart = left.movementStart ?? right.movementStart ?? left.start;
        left.movementEnd = right.movementEnd = left.movementEnd ?? right.movementEnd ?? right.end;
      }
    }
    return { bgVideos: merged, layout };
  }
  const timingEdits = edits.filter((edit) => edit.start !== undefined || edit.end !== undefined);
  if (timingEdits.length > 0) {
    const sourceFirst = bgVideos[0] as Record<string, unknown> | null;
    const sourceLast = bgVideos[bgVideos.length - 1] as Record<string, unknown> | null;
    const sourceStart = Number(sourceFirst?.start);
    const sourceEnd = Number(sourceLast?.end);
    const mergedStart = Number(merged[0]?.start);
    const mergedEnd = Number(merged[merged.length - 1]?.end);
    if (
      !Number.isFinite(sourceStart)
      || !Number.isFinite(sourceEnd)
      || Math.abs(boundaryMs(mergedStart) - boundaryMs(sourceStart)) > BROLL_TIMELINE_TOLERANCE_MS
      || Math.abs(boundaryMs(mergedEnd) - boundaryMs(sourceEnd)) > BROLL_TIMELINE_TOLERANCE_MS
    ) {
      return { error: "ปรับได้เฉพาะเส้นแบ่งด้านในของ B-roll" };
    }

    for (let index = 0; index < merged.length; index++) {
      const start = Number(merged[index]?.start);
      const end = Number(merged[index]?.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        return { error: "ช่วงเวลา B-roll หลังแก้ไขไม่ถูกต้อง" };
      }
      if (
        byIndex.has(index)
        && (byIndex.get(index)?.start !== undefined || byIndex.get(index)?.end !== undefined)
        && boundaryMs(end) - boundaryMs(start) < MIN_BROLL_TIMELINE_WINDOW_MS
      ) {
        return { error: "แต่ละช่วง B-roll ต้องยาวอย่างน้อย 1 วินาที" };
      }
      if (index > 0) {
        const previousEnd = Number(merged[index - 1]?.end);
        if (Math.abs(boundaryMs(previousEnd) - boundaryMs(start)) > BROLL_TIMELINE_TOLERANCE_MS) {
          const sourcePrevious = bgVideos[index - 1] as Record<string, unknown> | null;
          const sourceCurrent = bgVideos[index] as Record<string, unknown> | null;
          // HERO-72: legacy 30fps previews were accepted by coverage with one
          // missing frame. Preserve only that server-stored, untouched geometry;
          // never permit a client to introduce, shift, or resize a gap. Both
          // edges must lie on consecutive frame ticks, not an arbitrary offset.
          // New coverage fills this hole; the shared-boundary policy stays exact.
          const unchangedLegacyFrameGap = previousEnd === sourcePrevious?.end
            && start === sourceCurrent?.start && legacyFrameGap(previousEnd, start);
          if (!unchangedLegacyFrameGap) {
            return { error: "เส้นแบ่ง B-roll ต้องต่อเนื่องและห้ามซ้อนกัน" };
          }
        }
      }
    }
  }
  return { bgVideos: merged };
}

/**
 * Canonicalize a voice/audio URL for identity comparison: absolute→pathname (origin is
 * irrelevant — same file), strip any query/hash, and fold the `/renders/` ↔ `/api/renders/`
 * mirror to one form. Returns null for a non-string / empty value. Deliberately lenient: it
 * NEVER collapses two DIFFERENT files, so a benign relative/absolute reformat of the SAME audio
 * still compares equal. (Callers additionally accept a raw exact-string match, so a verbatim
 * value — the legit orchestrator path — always compares equal even without this.)
 */
function canonicalAudioUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let s = v.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    try { s = new URL(s).pathname; } catch { return s; }
  }
  const q = s.search(/[?#]/);
  if (q !== -1) s = s.slice(0, q);
  if (s.startsWith("/renders/")) s = "/api/renders/" + s.slice("/renders/".length);
  return s || null;
}

/**
 * Does the incoming render config match the paid SOURCE closely enough to ride the FREE
 * `rerenderOf` charge-skip in /api/videos/render? A legit per-window b-roll re-render swaps ONLY
 * `bgVideos` and reuses the source's voice + duration verbatim (see the orchestrator's
 * `rrBaseConfig` = `{ ...preview.config, bgVideos, keywordPopups: [] }`), so we require BOTH:
 *   - `durationInFrames` equal (and > 0) — binds the free render to the paid clip's length so a
 *     longer/expensive config can't ride the skip.
 *   - `voiceFile` (audio identity) equal — the client may NOT swap in a different soundtrack and
 *     still pay nothing. `voiceFile`/`durationInFrames` are the only two source-bound fields; the
 *     rest of the config (scenes/bgVideos/captions) is client-supplied and free to differ.
 *
 * Pure + total: any missing / NaN / mismatched field → `false`, so the route simply falls through
 * to NORMAL charging (never an error, same as every other invalid `rerenderOf` condition today).
 * Without a usable `voiceFile` in the source audio identity cannot be bound, so it is `false`. One
 * exception: a clip told with the real sound of its footage (Story Director "real-moments") has no
 * narration track at all. `fromWorker` says that the incoming config was made by our own worker out of
 * the source, never by a client; then "no voice in either" is the same audio.
 */
export function rerenderSkipEligible(args: {
  sourceConfig: Record<string, unknown> | null | undefined;
  incomingConfig: Record<string, unknown> | null | undefined;
  fromWorker?: boolean;
}): boolean {
  const { sourceConfig, incomingConfig, fromWorker } = args;
  if (typeof sourceConfig !== "object" || sourceConfig === null) return false;
  if (typeof incomingConfig !== "object" || incomingConfig === null) return false;

  // Duration-frame equality (the existing invariant).
  const srcFrames = Number(sourceConfig.durationInFrames);
  const inFrames = Number(incomingConfig.durationInFrames);
  if (!Number.isFinite(srcFrames) || srcFrames <= 0) return false;
  if (!Number.isFinite(inFrames) || inFrames <= 0) return false;
  if (srcFrames !== inFrames) return false;

  // Audio identity: the free re-render must reuse the paid clip's voice, not a swapped one.
  const srcVoice = sourceConfig.voiceFile;
  const inVoice = incomingConfig.voiceFile;
  if (fromWorker && !srcVoice && !inVoice) return true;
  if (typeof srcVoice !== "string" || !srcVoice.trim()) return false; // no source voice → ineligible
  if (typeof inVoice !== "string" || !inVoice.trim()) return false;
  if (srcVoice.trim() === inVoice.trim()) return true; // verbatim — the legit orchestrator path
  const a = canonicalAudioUrl(srcVoice);
  const b = canonicalAudioUrl(inVoice);
  return a !== null && a === b;
}
