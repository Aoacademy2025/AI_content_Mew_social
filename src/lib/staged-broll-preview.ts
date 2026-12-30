import type { BrollVideo, ShortVideoConfig } from "../remotion/types";
import { coverProbedBrollTimeline, type BrollCoverageAsset } from "./broll-coverage";
import { brollOverlap, brollSourceFrames, CROSSFADE_FRAMES, isStillBroll, resolveBrollPlaybackPlan } from "./broll-playback";
import { effectiveBrollTransition, movementClock } from "./broll-window-style";
import { applyDissolveLeadIn } from "./cutaway-composite";
import { planCutawayRecomposite, type CutawayRangeSec } from "./cutaway-plan";
import { isMotionBrollUri, type MotionTemplateConfig } from "./motion-broll-catalog";
import { clipEnding, pictureCutAfter, presenterSpans } from "./motion-visible-copy";
import { backgroundGradientCss } from "./render-background";

export type StagedBrollSpan = {
  index: number;
  startMs: number;
  endMs: number;
  baseIndex?: number;
  place?: number;
  window?: Record<string, unknown>;
};

type Edit = { src?: string; enabled?: boolean; motionTemplate?: MotionTemplateConfig; clipDuration?: number };
type BakedPresenter = NonNullable<Parameters<typeof presenterSpans>[0]> & { audioDurationMs?: number };
export type StagedPresenter = { src: string; ranges: CutawayRangeSec[] } | { baked: BakedPresenter };
type Film = Partial<ShortVideoConfig> & { fps?: number };
const imageFile = /\.(png|jpe?g|webp)(?:[?#]|$)/i;

function bakedSpans(preview: BakedPresenter, durationMs: number) {
  const { avatarMode, avatarIntroSecs, avatarTailSecs } = preview;
  // Even a small keyed presenter is part of the film. Old jobs may lack the times needed to uncover it safely.
  if ((avatarMode !== "bookend" && avatarMode !== "bookend-both") || !(Number(avatarIntroSecs) > 0)
    || (avatarMode === "bookend-both" && (!(Number(avatarTailSecs) > 0) || !(durationMs > 0)))) {
    return [{ startMs: 0, endMs: Infinity }];
  }
  return presenterSpans({ avatarMode, avatarIntroSecs, avatarTailSecs }, durationMs);
}

function coverage(rows: BrollCoverageAsset[], duration: number, fps: number) {
  // Use the same repair and loop decisions as the worker, with the stored lengths in place of a disk probe.
  const result = coverProbedBrollTimeline(rows.map(asset => ({
    asset, probeRequired: true, actualDurationSec: asset.clipDuration || duration + 1 + (asset.clipOffset ?? 0),
  })), duration, fps);
  return result.complete && !result.droppedAssetCount ? result.segments : rows;
}

function prepare(rows: BrollCoverageAsset[], film: Film, transition: unknown, fps: number, length: number) {
  const palette = film.backgroundColors;
  // A fill-yourself clip repairs only inside each filled window. The gaps keep the brand background.
  const segments = palette?.length ? rows.flatMap(row => {
    if (!row.src || row.brollEnabled === false) return [];
    const duration = row.end - row.start;
    return coverage([{ ...row, start: 0, end: duration }], duration, fps)
      .map(segment => ({ ...segment, start: row.start + segment.start, end: row.start + segment.end }));
  }) : coverage(rows, length / fps, fps);
  const shots = segments.map(row => ({
    ...row, startFrame: Math.round(row.start * fps), endFrame: Math.round(row.end * fps),
    brollEnabled: row.brollEnabled !== false && !!row.src, clock: movementClock(row, fps),
  }));
  const cuts = pictureCutAfter(shots, transition, film.look);
  const ending = clipEnding({ bgVideos: shots, brollTransition: transition, look: film.look });
  const prepared = shots.map((shot, index) => {
    const tail = brollOverlap(shot, shots[index + 1], cuts[index]);
    const frames = shot.endFrame - shot.startFrame + tail;
    const { clipDurFrames, startFromFrame } = brollSourceFrames(shot.clipOffset ?? 0, shot.clipDuration ?? null, fps);
    const playback = resolveBrollPlaybackPlan({ startFrom: startFromFrame, totalFrames: frames, clipDurFrames });
    const image = imageFile.test(shot.src);
    const scene = !!shot.motionTemplate || isMotionBrollUri(shot.src);
    const auto = !scene && !shot.clock && !shot.timelineAligned && shot.fit !== "contain" &&
      (image || (film.kenBurns && !isStillBroll(shot) && shot.provider !== "upload"));
    return { ...shot, tail, frames, playback, image, scene, drift: auto ? index % 4 : undefined };
  });
  return { shots: prepared, fade: ending.cut ? 0 : ending.fadeFrames };
}

type Shot = ReturnType<typeof prepare>["shots"][number];
function samePicture(a: Shot, b?: Shot) {
  return b && a.src === b.src && a.startFrame === b.startFrame && a.endFrame === b.endFrame &&
    a.fit === b.fit && a.brollEnabled === b.brollEnabled && a.drift === b.drift &&
    a.clipOffset === b.clipOffset && a.clipDuration === b.clipDuration &&
    a.clock?.movement === b.clock?.movement && a.clock?.offset === b.clock?.offset && a.clock?.frames === b.clock?.frames &&
    a.motionTemplate === b.motionTemplate;
}

export function stagedBrollPlan(
  config: unknown, spans: readonly StagedBrollSpan[], edits: ReadonlyMap<number, Edit>, transition: string,
  person?: StagedPresenter,
) {
  const film = (config ?? {}) as Film;
  const base = Array.isArray(film.bgVideos) ? film.bgVideos : [];
  const structural = spans.some(span => span.place !== undefined);
  if (!spans.length || (!structural && !edits.size && transition === effectiveBrollTransition(undefined, film.brollTransition))) return null;
  const fps = film.fps && film.fps > 0 ? film.fps : 30;
  const length = film.durationInFrames || Math.round(spans.at(-1)!.endMs * fps / 1000);
  const presenter = person && "src" in person ? person : undefined;
  const baked = person && "baked" in person ? bakedSpans(person.baked,
    film.durationInFrames ? film.durationInFrames * 1000 / fps : person.baked.audioDurationMs ?? 0) : [];
  const replacements = baked.length ? spans.flatMap(({ index, startMs, endMs }) => {
    const edit = edits.get(index);
    return edit?.src && edit.enabled !== false ? [{ startMs, endMs, src: edit.src, image: imageFile.test(edit.src), motionTemplate: edit.motionTemplate }] : [];
  }) : [];
  const sources = spans.map(span => base[span.baseIndex ?? span.index]);
  const rows = spans.map((span, i): BrollVideo => {
    const edit = edits.get(span.index);
    const row = (span.window ?? sources[i]) as BrollVideo | undefined;
    if (row && span.window) return edit?.motionTemplate ? { ...row, motionTemplate: edit.motionTemplate } : row;
    if (row && !edit) return row;
    return {
      ...row, start: span.startMs / 1000, end: span.endMs / 1000, src: edit?.src ?? row?.src ?? "",
      ...(edit?.src && { clipDuration: edit.clipDuration, clipOffset: 0, motionTemplate: edit.motionTemplate }),
      brollEnabled: edit?.enabled ?? row?.brollEnabled,
    };
  });
  const before = prepare(base.filter(Boolean), film, film.brollTransition, fps, length);
  const after = prepare(rows, film, transition, fps, length);
  const old = new Map(before.shots.map((shot, i) => [shot.startFrame, { shot, previous: before.shots[i - 1] }]));
  const shots = after.shots.map((shot, i) => {
    const was = old.get(shot.startFrame);
    const previous = after.shots[i - 1];
    const head = previous?.tail ?? 0;
    const oldHead = was?.previous?.tail ?? 0;
    // A changed tail affects the overlap at the start of the next shot, not this picture.
    const seam = head !== oldHead || (previous && !samePicture(previous, was?.previous)) ? Math.max(head, oldHead) : 0;
    const drawUntil = samePicture(shot, was?.shot) ? shot.startFrame + seam : shot.endFrame;
    return { ...shot, head, drawUntil };
  });
  const fadeFrom = length - (before.fade === after.fade ? 0 : Math.max(before.fade, after.fade));
  const ranges = presenter && planCutawayRecomposite(rows, presenter.ranges, sources).personRanges;
  const lead = (cut: unknown) => cut === "cut" ? 0 : CROSSFADE_FRAMES / fps;
  return {
    shots, fps, length, fade: after.fade, fadeFrom, presenter, baked, replacements,
    originalShots: before.shots,
    originalPeople: presenter ? applyDissolveLeadIn(presenter.ranges, lead(film.brollTransition)) : [],
    people: ranges ? applyDissolveLeadIn(ranges, lead(transition)) : [],
    background: film.backgroundColors?.length ? backgroundGradientCss(film.backgroundColors) : "black",
  };
}

type Plan = NonNullable<ReturnType<typeof stagedBrollPlan>>;
export type StagedLayer = {
  key: string; src: string; offsetSec: number; durationSec: number; opacity: number; frame: number;
  shot?: Shot; warm?: boolean; replacement?: Plan["replacements"][number];
};

function layer(shot: Shot, frame: number, fps: number, opacity: number): StagedLayer {
  const local = Math.max(0, frame - shot.startFrame);
  const { safeStart, loopDurationInFrames } = shot.playback;
  const played = loopDurationInFrames ? local % loopDurationInFrames : local;
  return {
    key: shot.startFrame + "-" + shot.src, src: shot.src, shot, frame: local, opacity,
    offsetSec: shot.clock || shot.image ? 0 : (shot.scene ? local : safeStart + played) / fps,
    durationSec: shot.frames / fps,
  };
}

export function stagedFrameAt(plan: Plan, timeMs: number, playing: boolean) {
  const { fps, length, shots, people, presenter } = plan;
  const frame = Math.min(length - 1, Math.max(0, Math.floor(timeMs * fps / 1000 + .001)));
  const second = frame / fps;
  const layers: StagedLayer[] = [];
  if (plan.baked.some(span => timeMs >= span.startMs && timeMs < span.endMs)) {
    // Preserve the existing editor's one exception: an explicit replacement plays from its own start.
    const file = plan.replacements.find(span => timeMs >= span.startMs && timeMs < span.endMs);
    if (file) layers.push({
      key: Math.round(file.startMs * fps / 1000) + "-" + file.src, src: file.src, replacement: file,
      offsetSec: (timeMs - file.startMs) / 1000, durationSec: Math.max(.2, (file.endMs - file.startMs) / 1000), opacity: 1,
      frame: frame - Math.round(file.startMs * fps / 1000),
    });
    return { layers, draw: !!file, fade: 0 };
  }
  const upcoming = people.find(range => second <= range.end);
  const person = upcoming && second >= upcoming.start;
  const uncover = plan.originalPeople.some(range => second >= range.start && second <= range.end);
  const at = shots.findIndex(shot => frame < shot.endFrame);
  const current = shots[at];
  const visible = current && frame >= current.startFrame;
  const next = visible ? shots[at + 1] : current;
  let draw = false;
  if (presenter && person) {
    if (!uncover) {
      draw = true;
      layers.push({ key: presenter.src, src: presenter.src, offsetSec: second, durationSec: length / fps, opacity: 1, frame });
    }
  } else if (uncover || frame >= plan.fadeFrom || (visible ? frame < current.drawUntil
    : plan.originalShots.some(shot => frame >= shot.startFrame && frame < shot.endFrame))) {
    draw = true;
    if (visible && current.brollEnabled) {
      const progress = current.head ? Math.min(1, (frame - current.startFrame) / current.head) : 1;
      if (progress < 1) layers.push(layer(shots[at - 1], frame, fps, 1));
      layers.push(layer(current, frame, fps, progress));
    }
  }
  if (playing && layers.length < 2) {
    if (presenter && !person && upcoming && upcoming.start - second <= .5) {
      layers.push({ key: presenter.src, src: presenter.src, offsetSec: upcoming.start, durationSec: length / fps, opacity: 0, frame, warm: true });
    } else if (next?.brollEnabled && next.startFrame < next.drawUntil && next.startFrame - frame <= fps / 2) {
      if (next.head && visible && !layers.length) layers.push({ ...layer(current, current.endFrame, fps, 0), warm: true });
      layers.push({ ...layer(next, next.startFrame, fps, 0), warm: true });
    } else if (!draw && visible && current.brollEnabled && plan.fadeFrom < length && plan.fadeFrom - frame <= fps / 2) {
      layers.push({ ...layer(current, plan.fadeFrom, fps, 0), warm: true });
    }
  }
  const fade = plan.fade && !person ? Math.max(0, 1 - (length - frame) / plan.fade) : 0;
  return { layers, draw, fade };
}
