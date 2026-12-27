import type { SubtitleTextEffect } from "../remotion/types";

// Keep spring math usable in the browser and Node without bundling Remotion.
type SpringPhysicsConfig = {
  mass: number;
  damping: number;
  stiffness: number;
};

const measuredSpringDurationCache = new Map<string, number>();

function advanceSpringStep(
  state: { lastTimestamp: number; current: number; velocity: number },
  now: number,
  config: SpringPhysicsConfig,
): { lastTimestamp: number; current: number; velocity: number } {
  const deltaTime = Math.min(now - state.lastTimestamp, 64);
  const c = config.damping;
  const m = config.mass;
  const k = config.stiffness;
  const v0 = -state.velocity;
  const x0 = 1 - state.current;
  const zeta = c / (2 * Math.sqrt(k * m));
  const omega0 = Math.sqrt(k / m);
  const t = deltaTime / 1000;

  if (zeta < 1) {
    const omega1 = omega0 * Math.sqrt(1 - zeta * zeta);
    const sin1 = Math.sin(omega1 * t);
    const cos1 = Math.cos(omega1 * t);
    const env = Math.exp(-zeta * omega0 * t);
    const frag1 = env * (sin1 * ((v0 + zeta * omega0 * x0) / omega1) + x0 * cos1);
    return {
      lastTimestamp: now,
      current: 1 - frag1,
      velocity:
        zeta * omega0 * frag1 - env * (cos1 * (v0 + zeta * omega0 * x0) - omega1 * x0 * sin1),
    };
  }
  const env = Math.exp(-omega0 * t);
  return {
    lastTimestamp: now,
    current: 1 - env * (x0 + (v0 + omega0 * x0) * t),
    velocity: env * (v0 * (t * omega0 - 1) + t * x0 * omega0 * omega0),
  };
}

function rawSpringPosition(frame: number, fps: number, config: SpringPhysicsConfig): number {
  let state = { lastTimestamp: 0, current: 0, velocity: 0 };
  const clamped = Math.max(0, frame);
  const floorFrame = Math.floor(clamped);
  const frac = clamped % 1;
  for (let f = 0; f <= floorFrame; f += 1) {
    const sampleFrame = f === floorFrame ? f + frac : f;
    state = advanceSpringStep(state, (sampleFrame / fps) * 1000, config);
  }
  return state.current;
}

function measureNaturalSpringFrames(fps: number, config: SpringPhysicsConfig): number {
  const key = `${fps}:${config.mass}:${config.damping}:${config.stiffness}`;
  const cached = measuredSpringDurationCache.get(key);
  if (cached !== undefined) return cached;

  const threshold = 0.005;
  let frame = 0;
  while (Math.abs(rawSpringPosition(frame, fps, config) - 1) >= threshold) {
    frame += 1;
  }
  let finishedFrame = frame;
  for (let i = 0; i < 20; i += 1) {
    frame += 1;
    if (Math.abs(rawSpringPosition(frame, fps, config) - 1) >= threshold) {
      i = 0;
      finishedFrame = frame + 1;
    }
  }
  measuredSpringDurationCache.set(key, finishedFrame);
  return finishedFrame;
}

/**
 * Pure-TS equivalent of Remotion's `spring({ frame, fps, config, durationInFrames })`
 * (`from=0, to=1`). Used by fast-burn synthetic 2D subtitle compositing.
 */
export function evalSubtitleSpring(
  frame: number,
  fps: number,
  config: SpringPhysicsConfig,
  durationInFrames: number,
): number {
  if (frame > durationInFrames) return 1;
  const naturalDuration = measureNaturalSpringFrames(fps, config);
  const scaledFrame = frame / (durationInFrames / naturalDuration);
  return rawSpringPosition(scaledFrame, fps, config);
}


// Frame caps bound the first reusable frame in the fast-burn scheduler.
const ENTRANCES = {
  pop:    { mass: 0.6, damping: 11, stiffness: 180, frames: 12, shrink: 0.12, lift: 8 },
  bounce: { mass: 0.5, damping: 8, stiffness: 220, frames: 18, shrink: 0.19, lift: 16 },
  quick:  { mass: 0.4, damping: 18, stiffness: 400, frames: 6, shrink: 0.1, lift: 5 },
  slide:  { mass: 0.7, damping: 16, stiffness: 140, frames: 16, shrink: 0, lift: 30 },
  flip:   { mass: 0.6, damping: 14, stiffness: 160, frames: 14, shrink: 0, lift: 0 },
};

type SubtitleMotionParams = {
  textEffect: SubtitleTextEffect;
  localFrame: number;
  captionDurFrames: number;
  fps: number;
  contiguousPrev?: boolean;
  contiguousNext?: boolean;
};

const resting = { scale: 1, translateY: 0, opacity: 1, rotateX: 0 };

export function getSubtitleMotion({
  textEffect, localFrame, captionDurFrames, fps, contiguousPrev, contiguousNext,
}: SubtitleMotionParams) {
  if (localFrame < 0 || captionDurFrames <= Math.ceil(fps * 0.2)) return resting;
  const frame = Math.min(localFrame, captionDurFrames - 1);
  // Reserve a stable read. Never dim the join between successive captions.
  // The compositor reuses frames up to the last three exit frames.
  const fade = textEffect === "fade";
  const ramp = Math.min(fade ? 8 : 4, Math.ceil(fps * (fade ? 0.2 : 0.1)), Math.floor(captionDurFrames / 4));
  const entry = contiguousPrev ? 1 : Math.min(1, (frame + 1) / (ramp + 1));
  const exit = contiguousNext ? 1 : Math.min(1, (captionDurFrames - frame) / (Math.min(3, ramp) + 1));
  const t = Math.min(entry, exit);
  // A soft fade still has to be read: most of the light comes in the first three frames.
  const opacity = fade ? Math.min(1 - (1 - entry) ** 3, exit) : 1 - 0.7 * (1 - t) ** 2;
  if (!Object.prototype.hasOwnProperty.call(ENTRANCES, textEffect)) return { ...resting, opacity };

  const spec = ENTRANCES[textEffect as keyof typeof ENTRANCES];
  const duration = Math.max(1, Math.min(spec.frames, Math.round(fps * spec.frames / 30), Math.floor(captionDurFrames * 0.42)));
  const amount = (1 - evalSubtitleSpring(frame, fps, spec, duration)) * (contiguousPrev ? 0.38 : 1);
  return {
    scale: 1 - spec.shrink * amount,
    translateY: spec.lift * amount,
    rotateX: textEffect === "flip" ? 48 * amount : 0,
    opacity,
  };
}

export function subtitleMotionStyle(params: SubtitleMotionParams, pixelScale = 1) {
  const { scale, translateY, rotateX, opacity } = getSubtitleMotion(params);
  const transform = rotateX
    ? `perspective(${800 * pixelScale}px) rotateX(${rotateX}deg)`
    : `translateY(${translateY * pixelScale}px) scale(${scale})`;
  return { transform, opacity };
}

// The entrances of caption designs saved without a `look`.
const FIRST_LOOK_SPRINGS = {
  pop: [{ mass: 0.6, damping: 10, stiffness: 180 }, 12],
  bounce: [{ mass: 0.5, damping: 6, stiffness: 220 }, 18],
  quick: [{ mass: 0.4, damping: 18, stiffness: 400 }, 6],
  slide: [{ mass: 0.7, damping: 14, stiffness: 140 }, 16],
  flip: [{ mass: 0.6, damping: 12, stiffness: 160 }, 14],
} as const;

/** Scale, shift and light of a design without a `look`. A turn and a glow are added by its style. */
export function getFirstLookMotion({
  textEffect, localFrame: frame, captionDurFrames, fps, contiguousPrev, contiguousNext,
}: SubtitleMotionParams) {
  if (frame < 0) return resting;
  const spring = (name: keyof typeof FIRST_LOOK_SPRINGS) =>
    evalSubtitleSpring(frame, fps, FIRST_LOOK_SPRINGS[name][0], FIRST_LOOK_SPRINGS[name][1]);
  const ramp = (frames: number) => Math.min(1, frame / frames);
  const exit = contiguousNext ? 1 : Math.max(0, Math.min(1, (captionDurFrames - frame) / 4));
  const opacity = Math.min(contiguousPrev ? 1 : ramp(5), exit);
  const enter = (value: number, shrink: number, lift: number) =>
    ({ ...resting, scale: 1 - (1 - value) * shrink, translateY: (1 - value) * lift, opacity });
  switch (textEffect) {
    case "pop": return enter(spring("pop"), 0.24, 6);
    case "bounce": return enter(spring("bounce"), 0.5, 14);
    case "quick": return enter(spring("quick"), 0.4, 8);
    case "fade": return { ...resting, opacity: Math.min(ramp(8), exit) };
    case "slide": return { ...enter(spring("slide"), 0, 40), opacity: Math.min(ramp(8), exit) };
    case "flip": return { ...resting, rotateX: (1 - spring("flip")) * 90, opacity: Math.min(ramp(6), exit) };
    case "glow-pulse": return { ...resting, opacity };
    case "highlight": return enter(spring("pop"), 0.08, 0);
    default: return enter(spring("pop"), 0.08, 4);
  }
}

export function firstLookMotionStyle(params: SubtitleMotionParams, pixelScale = 1) {
  const { scale, translateY, rotateX, opacity } = getFirstLookMotion(params);
  const { textEffect, localFrame, fps } = params;
  if (localFrame >= 0 && textEffect === "flip") {
    return { transform: `perspective(${600 * pixelScale}px) rotateX(${rotateX}deg)`, transformOrigin: "center top", opacity };
  }
  return {
    transform: `translateY(${translateY * pixelScale}px) scale(${scale})`, opacity,
    ...(localFrame >= 0 && textEffect === "glow-pulse"
      ? { filter: `brightness(${1 + 0.3 * Math.sin((localFrame / fps) * Math.PI * 3)})` } : {}),
  };
}
