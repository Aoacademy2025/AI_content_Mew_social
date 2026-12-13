import type { BrollVideo } from "../remotion/types";
import { isStillBroll, resolveBrollPlaybackPlan } from "./broll-playback";
import { effectiveBrollTransition } from "./broll-window-style";

export const FRAME_WIDTH = 36;
export const FRAME_HEIGHT = 64;
export const FRAME_BYTES = FRAME_WIDTH * FRAME_HEIGHT * 3;
type FrameStyle = { color: string; texture: number; movement: number };
export type Footage = { before: FrameStyle; after: FrameStyle };
export type ReadFrames = (src: string, times: number[], contain: boolean) => Promise<FrameStyle | null>;

export function validFootage(value: unknown): value is Footage {
  const v = value as Footage | null;
  return [v?.before, v?.after].every(
    (s) =>
      s &&
      typeof s.color === "string" &&
      /^#[\da-f]{6}$/i.test(s.color) &&
      [s.texture, s.movement].every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
  );
}

function hex(rgb: number[]) {
  return "#" + rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
}

export function mixFrameColor(from: string, to: string, amount: number) {
  return hex(
    [1, 3, 5].map((i) => parseInt(from.slice(i, i + 2), 16) * (1 - amount) + parseInt(to.slice(i, i + 2), 16) * amount),
  );
}

// Trim deep mattes and bright overlays. Keep only frame statistics, never source pixels.
export function frameStyle(bytes: Uint8Array): FrameStyle | null {
  if (bytes.length < FRAME_BYTES) return null;
  const colors: number[][] = [];
  let changes = 0,
    edges = 0;
  for (let i = 0; i < FRAME_BYTES; i += 3) {
    const r = bytes[i],
      g = bytes[i + 1],
      b = bytes[i + 2];
    const y = (r * 2 + g * 7 + b) / 10;
    if (y > 2 && y < 252) colors.push([r, g, b, y]);
    if (bytes.length >= FRAME_BYTES * 2) {
      const j = i + FRAME_BYTES;
      const luma = (bytes[j] * 2 + bytes[j + 1] * 7 + bytes[j + 2]) / 10;
      if (luma > 2 && luma < 252) colors.push([bytes[j], bytes[j + 1], bytes[j + 2], luma]);
    }
    if (i % (FRAME_WIDTH * 3)) edges += Math.abs(g - bytes[i - 2]);
    if (bytes.length >= FRAME_BYTES * 2) changes += Math.abs(g - bytes[i + 1 + FRAME_BYTES]);
  }
  if (colors.length < FRAME_WIDTH * FRAME_HEIGHT * 0.08) return null;
  colors.sort((a, b) => a[3] - b[3]);
  const middle = colors.slice(Math.floor(colors.length * 0.1), Math.ceil(colors.length * 0.9));
  // Opposing hues average to grey. Keep the trimmed scene brightness, but
  // favour a recurring hue over isolated saturated logos and tiny accents.
  const average = (set: number[][], k: number) => set.reduce((sum, c) => sum + c[k], 0) / set.length;
  const groups = Array.from({ length: 12 }, () => [] as number[][]);
  for (const pixel of middle) {
    const [r, g, b] = pixel;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 20) continue;
    const hue = Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b);
    groups[(Math.round((6 * hue) / Math.PI) + 12) % 12].push(pixel);
  }
  const dominant = groups.reduce((a, b) => (a.length >= b.length ? a : b));
  const weight = Math.min(0.72, Math.max(0, (dominant.length / middle.length - 0.1) * 2));
  const shift = weight ? average(middle, 3) - average(dominant, 3) : 0;
  const color = hex(
    [0, 1, 2].map((k) => {
      const base = average(middle, k);
      if (!weight) return base;
      return Math.max(0, Math.min(255, base * (1 - weight) + (average(dominant, k) + shift) * weight));
    }),
  );
  return {
    color,
    texture: Math.min(1, edges / (FRAME_WIDTH * FRAME_HEIGHT * 24)),
    movement: Math.min(1, changes / (FRAME_WIDTH * FRAME_HEIGHT * 32)),
  };
}

// Sample a short interval inside the actual edit, never across the cut. Match the
// composition's two-frame EOF guard, rate, frozen tail and repeat stride.
export function sampleTimes(v: BrollVideo, edge: "start" | "end", fps: number, tail: number) {
  if (isStillBroll(v) && !v.timelineAligned) return [0];
  const frames = Math.max(1, Math.round(v.end * fps) - Math.round(v.start * fps));
  const rate = v.playbackRate && v.playbackRate >= 0.25 && v.playbackRate <= 2.5 ? v.playbackRate : 1;
  const length = v.clipDuration && v.clipDuration > 0 ? Math.max(1, Math.round(v.clipDuration * fps)) : null;
  const offset = Math.round((v.clipOffset ?? 0) * fps);
  const plan = resolveBrollPlaybackPlan({
    startFrom: length ? ((offset % length) + length) % length : 0,
    totalFrames: Math.ceil((frames + tail) * rate),
    clipDurFrames: length,
  });
  const loop = plan.loopDurationInFrames;
  const stride = loop && loop >= 20 ? loop - Math.min(12, Math.floor(loop / 4)) : loop;
  const last = Math.max(0, frames - 1 - Math.max(0, Math.round(v.freezeAtEndFrames ?? 0)));
  const pad = Math.min(Math.round(fps * 0.08), Math.floor(last / 4));
  const at = edge === "end" ? last - pad : pad;
  const point = (f: number) => (plan.safeStart + (stride ? f % stride : f)) / fps;
  const sourceFrame = (n: number) => Math.round(n * (loop && loop >= 20 ? 1 : rate));
  const a = point(sourceFrame(at));
  const b = point(sourceFrame(Math.max(0, Math.min(last, at + (edge === "end" ? -1 : 1) * Math.round(0.16 * fps)))));
  return Math.abs(a - b) < 0.02 || Math.abs(a - b) > 0.5 ? [a] : [Math.min(a, b), Math.max(a, b)];
}

export async function matchMotionFrames(rows: BrollVideo[], fps: number, transition: unknown, read: ReadFrames) {
  const cache = new Map<string, ReturnType<ReadFrames>>();
  // Never honor a backdrop supplied by a saved config or an edit. A new
  // match can only use sources that passed the caller's local media checks.
  const out: BrollVideo[] = rows.map((v) => {
    if (!Object.hasOwn(v, "motionBackdrop")) return v;
    const { motionBackdrop: _stale, ...clean } = v;
    return clean;
  });
  const edges = new Map<number, number>();
  const visible = (v?: BrollVideo) => v?.brollEnabled !== false && !!v?.src;
  const isMotion = (v: BrollVideo) => !!v.motionTemplate || v.src?.startsWith("motion://");
  function sample(i: number, edge: "start" | "end") {
    const v = rows[i],
      next = rows[i + 1];
    if (!visible(v) || isMotion(v)) return null;
    const count = (row: BrollVideo) => Math.round(row.end * fps) - Math.round(row.start * fps);
    const tail =
      visible(next) && effectiveBrollTransition(v.transition, transition) !== "cut"
        ? Math.min(8, Math.floor(Math.min(count(v), count(next)) / 3))
        : 0;
    const times = sampleTimes(v, edge, fps, tail);
    if (!times.every((t) => Number.isFinite(t) && t >= 0)) return null;
    edges.set(i, Math.round((edge === "start" ? times[0] : times[times.length - 1]) * fps));
    const key = JSON.stringify([v.src, times, v.fit]);
    if (!cache.has(key))
      cache.set(
        key,
        read(v.src, times, v.fit === "contain").catch(() => null),
      );
    return cache.get(key);
  }
  // A run of adjacent Motion windows shares the two surrounding shots. Never
  // search through a disabled or empty window for a more distant colour.
  const touches = (i: number) =>
    visible(rows[i]) && visible(rows[i + 1]) && Math.abs(rows[i].end - rows[i + 1].start) <= 1 / fps;
  for (let i = 0; i < rows.length; i++) {
    if (!visible(rows[i]) || !isMotion(rows[i])) continue;
    const first = i;
    while (touches(i) && isMotion(rows[i + 1])) i++;
    const indices = [];
    for (let j = first; j <= i; j++) {
      const card = rows[j].motionTemplate;
      if (
        card?.brandCi?.direction &&
        card.brandCi.followFootage === true &&
        (card.copySource === "script" || card.props?.copySource === "script")
      )
        indices.push(j);
    }
    if (!indices.length) continue;
    const [before, after] = await Promise.all([
      touches(first - 1) ? sample(first - 1, "end") : null,
      touches(i) ? sample(i + 1, "start") : null,
    ]);
    if (!before && !after) continue;
    // Only an uploaded presenter has an explicit source-time == timeline-time
    // contract. Two trims of the same ordinary stock clip do not grant that.
    const left = rows[first - 1],
      right = rows[i + 1];
    const frame = (t: number) => Math.round(t * fps);
    // Leave room for an eight-frame dissolve and the decoder's two-frame EOF guard.
    const continuous =
      before &&
      after &&
      left.src === right.src &&
      !/\.(?:png|jpe?g|webp)(?:[?#]|$)/i.test(left.src) &&
      [left, right].every(
        (v) =>
          v.timelineAligned === true &&
          !isStillBroll(v) &&
          v.fit !== "contain" &&
          (v.playbackRate ?? 1) === 1 &&
          !v.freezeAtEndFrames &&
          frame(v.clipOffset ?? 0) === frame(v.start) &&
          typeof v.clipDuration === "number" &&
          Number.isFinite(v.clipDuration) &&
          frame(v.clipDuration) >= frame(right.start) + 10,
      ) &&
      frame(left.end) === frame(rows[first].start) &&
      indices.length === i - first + 1 &&
      indices.every((j) => frame(rows[j].end) === frame(rows[j + 1].start));
    const boundary = (at: number): FrameStyle => {
      if (!before || !after) return (before ?? after)!;
      const fraction = (at - rows[first].start) / (rows[i].end - rows[first].start);
      if (fraction <= 0) return before;
      if (fraction >= 1) return after;
      return {
        color: mixFrameColor(before.color, after.color, fraction),
        texture: before.texture + fraction * (after.texture - before.texture),
        movement: before.movement + fraction * (after.movement - before.movement),
      };
    };
    for (const j of indices) {
      const footage = { before: boundary(rows[j].start), after: boundary(rows[j].end) };
      const card = rows[j].motionTemplate!;
      out[j] = { ...out[j], motionTemplate: { ...card, brandCi: { ...card.brandCi, footage } } };
      // Without continuous presenter footage keep the original single-insert
      // treatment and hold only the two verified samples.
      const direction = card.brandCi!.direction;
      if (
        (first === i || continuous) &&
        before &&
        after &&
        left.fit !== "contain" &&
        right.fit !== "contain" &&
        (direction === "night" || direction === "wellness" || direction === "product" || direction === "editorial") &&
        !card.hyperframeCode &&
        !card.props?.hyperframeCode
      ) {
        const edge = (k: number) => ({
          src: rows[k].src,
          frame: edges.get(k)!,
          ungraded: rows[k].timelineAligned === true,
        });
        out[j].motionBackdrop = {
          before: edge(first - 1),
          after: edge(i + 1),
          ...(continuous ? { presenterStartFrame: frame(rows[j].start) } : {}),
        };
      }
    }
  }
  return out;
}
