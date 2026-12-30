import { positionOpeningTitle } from "../lib/title-placement";
import { rememberedPlan } from "./remembered-plan";
import {clipGrade as GRADE_FILTER} from "./MotionBackdrop";
import React, { useCallback, useRef } from "react";
import { backgroundGradientCss } from "../lib/render-background";
import {
  AbsoluteFill,
  Audio,
  Easing,
  Freeze,
  Img,
  Loop,
  OffthreadVideo,
  Sequence,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { ShortVideoConfig, SubtitleStylePreset, SubtitleTextEffect } from "./types";
import { firstLookMotionStyle, subtitleMotionStyle } from "../lib/subtitle-motion";
import { isCurrentLook, type Look } from "../lib/look";
import { renderSubtitle } from "./renderSubtitle";
import { BROLL_SEQUENCE_GUARD_FRAMES } from "../lib/broll-coverage";
import { isStillBroll, resolveBrollPlaybackPlan } from "../lib/broll-playback";
import { effectiveBrollFit, movementAtFrame, movementClock, type MovementClock, type BrollFit } from "../lib/broll-window-style";
import { bgmEnvelopeGainAt, speechSegments } from "../lib/background-music";
import { headlineHookEndFrame, headlineStartFrame } from "../lib/headline-hook";
import { planStatCardsForCaptions, type StatCardItem } from "../lib/stat-cards";
import { overlayCaptionTop, settleCaptions } from "../lib/overlay-caption-placement";
import { cardArtContext, cardsBefore } from "../lib/motion-session";
import { cardDips, captionsSpeakForCard, captionTrackPopups, clipEnding, firstLookCaptionCover, overlayMotionCards, pictureCutAfter } from "../lib/motion-visible-copy";
import { effectiveSfxMode, getTransitionSfxDataUrl, planTransitionSfxCues } from "../lib/transition-sfx";
import { HeadlineHookOverlay } from "./HeadlineHookOverlay";
import { StatCardOverlay } from "./StatCardOverlay";
import { StoryOverlayLayer } from "./StoryOverlayLayer";
import { normalizeStoryOverlays, planStoryOverlaySfxCues } from "../lib/story-overlays";
import {
  coordinateSubtitlePopups,
  normalizeFaceBoxes,
  type FaceBox,
} from "../lib/face-safe-placement";
import { captionCoversMotion } from "./ClipMotionArt";
import { MotionBrollScene } from "./MotionBrollScene";
import {
  isMotionBrollUri,
  normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
  type MotionTemplateConfig,
} from "../lib/motion-broll-catalog";
import { setDynamicLoanwords } from "../lib/thai-loanwords";
import { setDynamicCompounds } from "../lib/thai-compounds";

// Re-export for backwards compatibility with any other importers
export { renderSubtitle };

// CROSSFADE_FRAMES: how many frames both clips are visible simultaneously.
const CROSSFADE_FRAMES = 8;

if (process.env.NODE_ENV !== "production" && BROLL_SEQUENCE_GUARD_FRAMES < CROSSFADE_FRAMES + 2) {
  throw new Error("B-roll sequence guard must cover the crossfade and decoder end guard");
}

// U3 "contain": the letterbox bands show the same frame, blurred and darkened, behind the
// whole picture. A CSS blur on a 1080x1920 layer made a contain window render 2-3x slower in
// software (measured 2026-10-12), so each decoded frame is instead drawn into a tiny canvas
// (blurred + darkened there, ~5k pixels) and the browser's bilinear upscale of that canvas is
// the blur: about +27% CPU on a contain window (one more full-frame draw), nothing elsewhere.
const CONTAIN_BACKDROP_WIDTH = 54;
const CONTAIN_BACKDROP_HEIGHT = 96;
const CONTAIN_BACKDROP_FILTER = "blur(2px) brightness(0.5) saturate(1.1)";
const CONTAIN_BACKDROP_OVERSCAN = 4;

/** Cover-crop `frame` into the tiny backdrop canvas. */
function paintContainBackdrop(canvas: HTMLCanvasElement | null, frame: CanvasImageSource) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  const source = frame as { naturalWidth?: number; naturalHeight?: number; videoWidth?: number; videoHeight?: number; width?: number; height?: number };
  const sourceWidth = source.naturalWidth || source.videoWidth || Number(source.width) || 0;
  const sourceHeight = source.naturalHeight || source.videoHeight || Number(source.height) || 0;
  if (sourceWidth <= 0 || sourceHeight <= 0) return;
  // Overscan by the blur radius so the canvas edges blur into picture, not into transparency.
  const pad = CONTAIN_BACKDROP_OVERSCAN;
  const targetWidth = canvas.width + pad * 2;
  const targetHeight = canvas.height + pad * 2;
  const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const cropWidth = targetWidth / scale;
  const cropHeight = targetHeight / scale;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.filter = CONTAIN_BACKDROP_FILTER;
  ctx.drawImage(
    frame,
    (sourceWidth - cropWidth) / 2,
    (sourceHeight - cropHeight) / 2,
    cropWidth,
    cropHeight,
    -pad,
    -pad,
    targetWidth,
    targetHeight,
  );
}

// ─── VideoClip ────────────────────────────────────────────────────────────────
const KB_DRIFT_VECTORS: readonly [number, number][] = [
  [-12, -8],
  [12, -6],
  [-10, 8],
  [10, 8],
];

// Minimum usable clip length (frames) to cross-dissolve loop seams instead of hard-wrapping.
const MIN_SMOOTH_LOOP_FRAMES = 20;
const MAX_LOOP_CROSSFADE_FRAMES = 12;

type VideoClipPassProps = {
  src: string;
  safeStart: number;
  endAt: number;
  passDurFrames: number;
  fadeInFrames: number;
  clipIndex: number;
  activeKb: boolean;
  freezeFirstFrame?: boolean;
  freezeAfterLocalFrame?: number | null;
  playbackRate?: number;
  fit: BrollFit;
  timelineAligned: boolean;
  skipGrade: boolean;
};

function VideoClipPass({
  src,
  safeStart,
  endAt,
  passDurFrames,
  fadeInFrames,
  clipIndex,
  activeKb,
  freezeFirstFrame = false,
  freezeAfterLocalFrame = null,
  playbackRate = 1,
  fit,
  timelineAligned,
  skipGrade,
}: VideoClipPassProps) {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();

  const kbSpan = Math.max(1, passDurFrames);
  const kbProgress = activeKb
    ? interpolate(frame, [0, kbSpan], [0, 1], { easing: Easing.linear, extrapolateLeft: "clamp", extrapolateRight: "clamp" })
    : 0;
  const zoomAmp = freezeFirstFrame ? 0.105 : 0.065;
  const kbScale = activeKb
    ? (clipIndex % 2 === 0 ? 1.0 + zoomAmp * kbProgress : 1.0 + zoomAmp - zoomAmp * 0.85 * kbProgress)
    : 1;
  const [driftTargetX, driftTargetY] = KB_DRIFT_VECTORS[clipIndex % KB_DRIFT_VECTORS.length]!;
  const kbTx = activeKb ? (kbScale - 1.005 > 0 ? driftTargetX * (kbProgress - 0.5) : 0) : 0;
  const kbTy = activeKb ? (kbScale - 1.005 > 0 ? driftTargetY * (kbProgress - 0.5) : 0) : 0;

  const passOpacity = fadeInFrames > 0
    ? interpolate(frame, [0, fadeInFrames], [0, 1], { easing: Easing.inOut(Easing.ease), extrapolateLeft: "clamp", extrapolateRight: "clamp" })
    : 1;

  const backdropRef = useRef<HTMLCanvasElement>(null);
  const onContainFrame = useCallback((videoFrame: CanvasImageSource) => {
    paintContainBackdrop(backdropRef.current, videoFrame);
  }, []);

  const safeRate = Number.isFinite(playbackRate) && playbackRate >= 0.25 && playbackRate <= 2.5 ? playbackRate : 1;
  const effectiveEndAt = freezeFirstFrame ? 2 : Math.max(endAt, safeStart + passDurFrames + 2);
  const rawVideo = (
    <OffthreadVideo
      src={src}
      startFrom={freezeFirstFrame ? 0 : safeStart}
      endAt={effectiveEndAt}
      playbackRate={safeRate !== 1 ? safeRate : undefined}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width,
        height,
        objectFit: fit === "contain" ? "contain" : "cover",
        ...(!timelineAligned && !skipGrade ? { filter: GRADE_FILTER } : {}),
      }}
      {...(fit === "contain" ? { onVideoFrame: onContainFrame } : {})}
      muted
    />
  );

  const videoNode = freezeFirstFrame ? (
    <Freeze frame={0}>{rawVideo}</Freeze>
  ) : freezeAfterLocalFrame !== null && freezeAfterLocalFrame >= 0 ? (
    <Freeze frame={freezeAfterLocalFrame} active={(f) => f >= freezeAfterLocalFrame}>
      {rawVideo}
    </Freeze>
  ) : (
    rawVideo
  );

  const freezePopProgress =
    freezeAfterLocalFrame !== null && freezeAfterLocalFrame >= 0 && frame >= freezeAfterLocalFrame
      ? interpolate(frame - freezeAfterLocalFrame, [0, 7], [0, 1], {
          easing: Easing.out(Easing.cubic),
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        })
      : 0;
  const combinedScale = kbScale * (1 + 0.038 * freezePopProgress);

  const foreground = (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width,
        height,
        ...(activeKb || freezePopProgress > 0
          ? {
              transform: `translate3d(${kbTx.toFixed(2)}px, ${kbTy.toFixed(2)}px, 0) scale(${combinedScale.toFixed(5)})`,
              transformOrigin: "center center",
            }
          : {}),
      }}
    >
      {videoNode}
    </div>
  );

  const content = fit === "contain" ? (
    <>
      <canvas
        ref={backdropRef}
        width={CONTAIN_BACKDROP_WIDTH}
        height={CONTAIN_BACKDROP_HEIGHT}
        style={{ position: "absolute", top: 0, left: 0, width, height }}
      />
      {foreground}
      {!timelineAligned && <CinematicOverlay />}
    </>
  ) : (
    <>
      {foreground}
      {!timelineAligned && <CinematicOverlay />}
    </>
  );

  return fadeInFrames > 0 ? (
    <AbsoluteFill style={{ opacity: passOpacity }}>{content}</AbsoluteFill>
  ) : (
    <AbsoluteFill>{content}</AbsoluteFill>
  );
}

type VideoClipProps = {
  clock?: MovementClock;
  src: string;
  startFrom: number;
  segDurFrames: number;
  tailFrames: number;
  headFrames: number;
  staysUnder?: boolean;
  clipDurFrames: number | null;
  clipIndex: number;
  kenBurns?: boolean;
  stillImage?: boolean;
  keepClipAudio?: boolean;
  clipAudioVolume?: number;
  playbackRate?: number;
  freezeAtEndFrames?: number;
  fit?: BrollFit;
  timelineAligned?: boolean;
  skipGrade?: boolean;
};

function VideoClip(props: VideoClipProps) {
  const {
    src, startFrom, segDurFrames, tailFrames, headFrames, staysUnder = false, clipDurFrames, clipIndex,
    kenBurns = false, stillImage = false, keepClipAudio = false, clipAudioVolume = 1,
    playbackRate = 1, freezeAtEndFrames = 0, fit = "cover", timelineAligned = false, skipGrade = false,
  } = props;
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const backdropRef = useRef<HTMLCanvasElement>(null);
  const onContainFrame = useCallback((videoFrame: CanvasImageSource) => {
    paintContainBackdrop(backdropRef.current, videoFrame);
  }, []);

  const totalFrames = Math.max(1, segDurFrames + tailFrames);
  const safeRate = Number.isFinite(playbackRate) && playbackRate >= 0.25 && playbackRate <= 2.5 ? playbackRate : 1;
  const activeKb = (kenBurns || stillImage) && !timelineAligned && fit !== "contain";
  const sourceConsumedFrames = Math.max(1, Math.ceil(totalFrames * safeRate));
  const playback = resolveBrollPlaybackPlan({ startFrom, totalFrames: sourceConsumedFrames, clipDurFrames });
  const freezeAfterLocalFrame = freezeAtEndFrames > 0 ? Math.max(0, segDurFrames - freezeAtEndFrames) : null;

  const ease = Easing.inOut(Easing.ease);
  const fadeIn = headFrames > 0 ? interpolate(frame, [0, headFrames], [0, 1], { easing: ease, extrapolateRight: "clamp" }) : 1;
  const fadeOut = tailFrames > 0 && !staysUnder
    ? interpolate(frame, [segDurFrames, segDurFrames + tailFrames], [1, 0], { easing: ease, extrapolateLeft: "clamp", extrapolateRight: "clamp" })
    : 1;
  const opacity = Math.min(fadeIn, fadeOut);

  if (props.clock) {
    const { scale, x, y } = movementAtFrame(props.clock, frame);
    const style = { width, height, objectFit: "cover" as const, ...(!skipGrade ? { filter: GRADE_FILTER } : {}) };
    return (
      <AbsoluteFill style={{ opacity, overflow: "hidden" }}>
        <AbsoluteFill style={{ transform: `scale(${scale})`, transformOrigin: `${100 * x}% ${100 * y}%` }}>
          {/\.(png|jpe?g|webp)(?:[?#]|$)/i.test(src)
            ? <Img src={src} style={style} />
            : <Freeze frame={0}><OffthreadVideo src={src} startFrom={0} endAt={2} muted style={style} /></Freeze>}
        </AbsoluteFill>
        <CinematicOverlay />
      </AbsoluteFill>
    );
  }

  if (stillImage && !timelineAligned) {
    const kbProgress = activeKb ? interpolate(frame, [0, totalFrames], [0, 1], { easing: Easing.linear, extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : 0;
    const kbScale = activeKb ? (clipIndex % 2 === 0 ? 1.0 + 0.105 * kbProgress : 1.105 - 0.105 * 0.85 * kbProgress) : 1;
    const [dx, dy] = KB_DRIFT_VECTORS[clipIndex % KB_DRIFT_VECTORS.length]!;
    const stillVideo = (
      <Freeze frame={0}>
        <OffthreadVideo
          src={src}
          startFrom={0}
          endAt={2}
          style={{ position: "absolute", top: 0, left: 0, width, height, objectFit: fit === "contain" ? "contain" : "cover", ...(!skipGrade ? { filter: GRADE_FILTER } : {}) }}
          {...(fit === "contain" ? { onVideoFrame: onContainFrame } : {})}
          muted
        />
      </Freeze>
    );
    return (
      <AbsoluteFill style={{ opacity }}>
        {fit === "contain" && <canvas ref={backdropRef} width={CONTAIN_BACKDROP_WIDTH} height={CONTAIN_BACKDROP_HEIGHT} style={{ position: "absolute", top: 0, left: 0, width, height }} />}
        <div style={{ position: "absolute", top: 0, left: 0, width, height, ...(activeKb ? { transform: `translate3d(${(dx * (kbProgress - 0.5)).toFixed(2)}px, ${(dy * (kbProgress - 0.5)).toFixed(2)}px, 0) scale(${kbScale.toFixed(5)})`, transformOrigin: "center center" } : {}) }}>
          {stillVideo}
        </div>
        <CinematicOverlay />
      </AbsoluteFill>
    );
  }

  const loopFrames = playback.loopDurationInFrames;
  if (loopFrames && loopFrames >= MIN_SMOOTH_LOOP_FRAMES) {
    const loopCf = Math.min(MAX_LOOP_CROSSFADE_FRAMES, Math.floor(loopFrames / 4));
    const stride = Math.max(1, loopFrames - loopCf);
    const passes: Array<{ passIdx: number; from: number; dur: number; fadeInFrames: number }> = [];
    for (let p = 0, from = 0; from < totalFrames && p < 24; p += 1, from += stride) {
      const dur = Math.min(loopFrames, totalFrames - from);
      if (dur <= 0) break;
      passes.push({ passIdx: p, from, dur, fadeInFrames: p === 0 ? 0 : Math.min(loopCf, dur) });
    }
    return (
      <AbsoluteFill style={{ opacity }}>
        {passes.map((pass) => (
          <Sequence key={`loop-pass-${pass.passIdx}-${pass.from}`} from={pass.from} durationInFrames={pass.dur} layout="none">
            <VideoClipPass
              src={src}
              safeStart={playback.safeStart}
              endAt={playback.safeStart + pass.dur}
              passDurFrames={loopFrames}
              fadeInFrames={pass.fadeInFrames}
              clipIndex={clipIndex + pass.passIdx}
              activeKb={activeKb}
              fit={fit}
              timelineAligned={timelineAligned}
              skipGrade={skipGrade}
            />
          </Sequence>
        ))}
      </AbsoluteFill>
    );
  }

  const playNativeClipAudio = keepClipAudio && !playback.loopDurationInFrames;
  const singlePass = (
    <VideoClipPass
      src={src}
      safeStart={playback.safeStart}
      endAt={playback.endAt}
      passDurFrames={loopFrames ?? totalFrames}
      fadeInFrames={0}
      clipIndex={clipIndex}
      activeKb={activeKb}
      freezeAfterLocalFrame={freezeAfterLocalFrame}
      playbackRate={safeRate}
      fit={fit}
      timelineAligned={timelineAligned}
      skipGrade={skipGrade}
    />
  );

  return (
    <AbsoluteFill style={{ opacity }}>
      {playback.loopDurationInFrames ? (
        <Loop durationInFrames={playback.loopDurationInFrames} layout="none">
          {singlePass}
        </Loop>
      ) : singlePass}
      {playNativeClipAudio && (
        <Audio
          src={src}
          startFrom={playback.safeStart}
          endAt={Math.max(playback.endAt, playback.safeStart + totalFrames + 2)}
          playbackRate={safeRate !== 1 ? safeRate : undefined}
          volume={(f) => {
            const target = Math.max(0, Math.min(1.5, clipAudioVolume));
            const inRamp = Math.min(1, f / 3);
            const outRamp = totalFrames > 4 ? Math.min(1, Math.max(0, (totalFrames - f) / 4)) : 1;
            return target * Math.min(inRamp, outRamp);
          }}
        />
      )}
    </AbsoluteFill>
  );
}

// ─── Cinematic overlay ────────────────────────────────────────────────────────
function CinematicOverlay() {
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{
        position: "absolute",
        inset: 0,
        background: "rgba(20, 10, 40, 1)",
        opacity: 0.06,
        mixBlendMode: "multiply",
      }} />
      <div style={{
        position: "absolute",
        inset: 0,
        background: "radial-gradient(ellipse 120% 80% at center, transparent 55%, rgba(0,0,0,0.35) 100%)",
      }} />
    </AbsoluteFill>
  );
}

// ─── Subtitle rendering ───────────────────────────────────────────────────────
// Moved to ./renderSubtitle.tsx so the editor preview imports the SAME function.
// Re-exported at the top of this file for callers that already imported it from here.
// ─────────────────────────────────────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- duplicate impl removed (see ./renderSubtitle.tsx)
function __removed_legacy_renderSubtitle(
  text: string,
  color: string,
  size: number,
  isHighlight: boolean,
  preset: SubtitleStylePreset,
  fontFamily: string,
  fontWeight: number = 900,
  frame = 0,
  captionDurFrames = 1,
  textEffect: SubtitleTextEffect = "pop",
  accentColor = "#FFE500",
) {
  const charCount = text.length;
  const lengthScale = charCount <= 6 ? 1 : charCount <= 12 ? 0.9 : charCount <= 20 ? 0.78 : 0.68;
  const scaledSize = Math.round(size * lengthScale);

  const base: React.CSSProperties = {
    fontFamily,
    fontSize: `${scaledSize}px`,
    fontWeight,
    lineHeight: 1.25,
    display: "block",
    textAlign: "center",
    width: "100%",
    letterSpacing: "0.01em",
    whiteSpace: "normal",
    wordBreak: "break-all",
    overflowWrap: "anywhere",
    color,
  };

  // ── Caption Styles that fully own their own rendering (ignore Text Effect) ────
  // These presets have fixed colors/design — Text Effect only controls animation container
  const LOCKED_PRESETS: SubtitleStylePreset[] = [
    "classic-yellow", "hormozi", "beast", "neon-green", "neon-red", "neon-blue",
    "pastel", "retro", "box-white", "box-yellow", "news",
  ];

  // ── Text Effects that render special inline content ────────────────────────
  // Only apply if preset is NOT locked (locked presets own their own render)
  if (!LOCKED_PRESETS.includes(preset)) {
    if (textEffect === "glow-pulse") {
      const r = parseInt(color.slice(1, 3), 16);
      const g = parseInt(color.slice(3, 5), 16);
      const b = parseInt(color.slice(5, 7), 16);
      const pulse = 0.6 + 0.4 * Math.sin((frame / captionDurFrames) * Math.PI * 4);
      return (
        <span style={{
          ...base,
          textShadow: `0 0 ${20 + pulse * 20}px rgba(${r},${g},${b},${0.7 + pulse * 0.3}), 0 0 ${40 + pulse * 30}px rgba(${r},${g},${b},0.5), 0 2px 4px rgba(0,0,0,0.8)`,
        }}>{text}</span>
      );
    }

    if (textEffect === "highlight") {
      const tokens = text.split(/\s+/).filter(w => w.length > 0);
      const totalChars = tokens.reduce((s, w) => s + w.length, 0) || 1;
      const cumulative: number[] = [];
      let cum = 0;
      for (const w of tokens) { cum += w.length / totalChars; cumulative.push(cum); }
      const progress = captionDurFrames > 0 ? frame / captionDurFrames : 1;
      const activeIdx = cumulative.findIndex(c => progress < c);
      const active = activeIdx === -1 ? tokens.length - 1 : activeIdx;
      const stroke = "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 8px rgba(0,0,0,0.95)";
      return (
        <span style={{ ...base, display: "inline", textShadow: stroke }}>
          {tokens.map((word, i) => (
            <React.Fragment key={i}>
              <span style={{
                background: i === active ? accentColor : "transparent",
                color: i === active ? "#000" : color,
                borderRadius: 4,
                padding: i === active ? "0 0.15em" : undefined,
                boxDecorationBreak: "clone",
                WebkitBoxDecorationBreak: "clone",
              } as React.CSSProperties}>{word}</span>
              {i < tokens.length - 1 ? " " : null}
            </React.Fragment>
          ))}
        </span>
      );
    }

    if (textEffect === "karaoke") {
      const tokens = text.split(/\s+/).filter(w => w.length > 0);
      const totalChars = tokens.reduce((s, w) => s + w.length, 0) || 1;
      const cumulative: number[] = [];
      let cum = 0;
      for (const w of tokens) { cum += w.length / totalChars; cumulative.push(cum); }
      const progress = captionDurFrames > 0 ? frame / captionDurFrames : 1;
      const activeIdx = cumulative.findIndex(c => progress < c);
      const active = activeIdx === -1 ? tokens.length - 1 : activeIdx;
      const stroke = "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 8px rgba(0,0,0,0.95)";
      const inner = (
        <span style={{ ...base, display: "inline", textShadow: stroke }}>
          {tokens.map((word, i) => (
            <React.Fragment key={i}>
              <span style={{
                color: i === active ? accentColor : `${color}60`,
                fontWeight: i === active ? fontWeight : Math.min(fontWeight, 500),
              }}>{word}</span>
              {i < tokens.length - 1 ? " " : null}
            </React.Fragment>
          ))}
        </span>
      );
      if (preset === "box") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.65)", padding: "6px 20px 8px", borderRadius: 4 }}>{inner}</div>;
      if (preset === "box-rounded") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.72)", padding: "8px 24px 10px", borderRadius: 16 }}>{inner}</div>;
      if (preset === "karaoke-box") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.75)", padding: "8px 22px 10px", borderRadius: 12 }}>{inner}</div>;
      return inner;
    }

    if (textEffect === "typewriter") {
      const totalChars = text.length;
      const charsToShow = Math.min(totalChars, Math.floor((frame / Math.max(1, captionDurFrames)) * totalChars) + 1);
      const stroke = "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 8px rgba(0,0,0,0.95)";
      const inner = (
        <span style={{ ...base, display: "inline", textShadow: stroke }}>
          <span style={{ color }}>{text.slice(0, charsToShow)}</span>
          <span style={{ color: "transparent" }}>{text.slice(charsToShow)}</span>
        </span>
      );
      if (preset === "box") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.65)", padding: "6px 20px 8px", borderRadius: 4 }}>{inner}</div>;
      if (preset === "box-rounded") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.72)", padding: "8px 24px 10px", borderRadius: 16 }}>{inner}</div>;
      return inner;
    }
  }

  // bounce / quick / fade / slide / flip / glow-pulse on locked presets — fall through to preset switch

  switch (preset) {
    case "plain":
      return <span style={{ ...base }}>{text}</span>;
    case "shadow":
      return <span style={{ ...base, textShadow: "0 4px 16px rgba(0,0,0,1), 0 2px 4px rgba(0,0,0,0.9)" }}>{text}</span>;
    case "box":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.65)", padding: "6px 20px 8px", borderRadius: 4 }}>
          <span style={{ ...base, textShadow: "0 2px 8px rgba(0,0,0,0.9)" }}>{text}</span>
        </div>
      );
    case "box-rounded":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.72)", padding: "8px 24px 10px", borderRadius: 16 }}>
          <span style={{ ...base, textShadow: "0 2px 8px rgba(0,0,0,0.8)" }}>{text}</span>
        </div>
      );
    case "glow": {
      const r = parseInt(color.slice(1, 3), 16);
      const g = parseInt(color.slice(3, 5), 16);
      const b = parseInt(color.slice(5, 7), 16);
      return (
        <span style={{
          ...base,
          textShadow: `0 0 20px rgba(${r},${g},${b},0.9), 0 0 40px rgba(${r},${g},${b},0.6), 0 2px 4px rgba(0,0,0,0.8)`,
        }}>{text}</span>
      );
    }
    case "outline-only":
      return (
        <span style={{
          ...base,
          color: "#fff",
          WebkitTextStroke: `3px ${color}`,
          paintOrder: "stroke fill",
        } as React.CSSProperties}>{text}</span>
      );

    case "neon-green":
      return <span style={{ ...base, color: "#00ff88", textShadow: "0 0 8px #00ff88, 0 0 20px #00ff88, 0 2px 4px rgba(0,0,0,0.9)" }}>{text}</span>;

    case "neon-red":
      return <span style={{ ...base, color: "#ff3344", textShadow: "0 0 8px #ff3344, 0 0 20px #ff1133, 0 2px 4px rgba(0,0,0,0.9)" }}>{text}</span>;

    case "neon-blue":
      return <span style={{ ...base, color: "#00cfff", textShadow: "0 0 8px #00cfff, 0 0 20px #0099ff, 0 2px 4px rgba(0,0,0,0.9)" }}>{text}</span>;

    case "bold-shadow":
      return <span style={{ ...base, fontWeight, textShadow: "0 6px 0 rgba(0,0,0,0.9), 0 10px 20px rgba(0,0,0,0.8), 0 2px 0 rgba(0,0,0,1)" }}>{text}</span>;

    case "karaoke-box":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.75)", padding: "8px 22px 10px", borderRadius: 12 }}>
          <span style={{ ...base }}>{text}</span>
        </div>
      );

    case "pop-outline": {
      const cInv = color === "#ffffff" || color === "#fff" ? "#000000" : "#ffffff";
      return <span style={{ ...base, WebkitTextStroke: `2px ${cInv}`, paintOrder: "stroke fill" } as React.CSSProperties}>{text}</span>;
    }

    case "pastel":
      return <span style={{ ...base, color: "#ffb3d9", textShadow: "0 2px 8px rgba(255,100,180,0.5), 0 1px 0 rgba(0,0,0,0.5)" }}>{text}</span>;

    case "classic-yellow":
      return (
        <span style={{
          ...base, color: "#FFE500",
          textShadow: "-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 4px 12px rgba(0,0,0,0.9)",
          WebkitTextStroke: "1.5px #000", paintOrder: "stroke fill",
        } as React.CSSProperties}>{text}</span>
      );

    case "hormozi":
      return (
        <span style={{
          ...base, color: "#ff2244", fontStyle: "italic", fontWeight,
          textShadow: "-2px -2px 0 #fff, 2px -2px 0 #fff, -2px 2px 0 #fff, 2px 2px 0 #fff, 0 4px 16px rgba(200,0,30,0.6)",
          WebkitTextStroke: "1px #fff", paintOrder: "stroke fill",
        } as React.CSSProperties}>{text}</span>
      );

    case "beast":
      return (
        <span style={{
          ...base, color: "#ffffff",
          textShadow: "-2px -2px 0 #ff8800, 2px -2px 0 #ff8800, -2px 2px 0 #ff8800, 2px 2px 0 #ff8800, 0 0 20px rgba(255,140,0,0.5)",
          WebkitTextStroke: "2px #ff8800", paintOrder: "stroke fill",
        } as React.CSSProperties}>{text}</span>
      );

    case "box-white":
      return (
        <div style={{ display: "inline-block", background: "#ffffff", padding: "6px 20px 8px", borderRadius: 4 }}>
          <span style={{ ...base, color: "#111111", textShadow: "none" }}>{text}</span>
        </div>
      );

    case "box-yellow":
      return (
        <div style={{ display: "inline-block", background: "#FFE500", padding: "6px 20px 8px", borderRadius: 6 }}>
          <span style={{ ...base, color: "#111111", textShadow: "none" }}>{text}</span>
        </div>
      );

    case "retro":
      return (
        <span style={{
          ...base, color: "#ff6600",
          textShadow: "2px 2px 0 #cc3300, 4px 4px 0 rgba(150,0,0,0.5), 0 6px 16px rgba(200,50,0,0.4)",
        }}>{text}</span>
      );

    case "sharp-outline":
      return (
        <span style={{
          ...base, color: "#ffffff",
          WebkitTextStroke: `3px ${color}`, paintOrder: "stroke fill",
          textShadow: "0 3px 10px rgba(0,0,0,0.8)",
        } as React.CSSProperties}>{text}</span>
      );

    case "news":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.88)", padding: "5px 18px 7px" }}>
          <span style={{ ...base, color: "#ffffff", textShadow: "none", letterSpacing: "0.05em" }}>{text}</span>
        </div>
      );

    case "stroke":
    default:
      return (
        <span style={{
          ...base,
          textShadow:
            "-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 3px 8px rgba(0,0,0,0.95)",
          WebkitTextStroke: "2px #000",
          paintOrder: "stroke fill",
        } as React.CSSProperties}>{text}</span>
      );
  }
}

// ─── Animated subtitle ────────────────────────────────────────────────────────
export function AnimatedSubtitle({
  popup,
  preset,
  resolvedFont,
  captionDurFrames,
  textEffect = "pop",
  accentColor = "#FFE500",
  shadow = false,
  outline = false,
  outlineSize = 2,
  highlightKeywords = false,
  sequenceStartFrame,
  statCards,
  staticResting = false,
  look,
}: {
  popup: NonNullable<ShortVideoConfig["keywordPopups"]>[number];
  preset: SubtitleStylePreset;
  resolvedFont: string;
  captionDurFrames: number;
  textEffect?: SubtitleTextEffect;
  accentColor?: string;
  shadow?: boolean;
  outline?: boolean;
  outlineSize?: number;
  highlightKeywords?: boolean;
  sequenceStartFrame?: number;
  statCards?: readonly StatCardItem[];
  /** Fast-burn static master render (HERO-150): draw the settled resting frame (scale=1,
   *  translateY=-50%, opacity=1) so Node can synthesize 2D entrance/exit animation frames. */
  staticResting?: boolean;
  look?: Look;
}) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const topPercent = overlayCaptionTop(
    popup.text, popup.topPercent ?? 72, (((sequenceStartFrame ?? popup.start) + frame) / fps) * 1000,
    statCards,
  );
  if (topPercent === null) return null;

  const { transform, ...motion } = (isCurrentLook(look) ? subtitleMotionStyle : firstLookMotionStyle)({
    textEffect,
    localFrame: staticResting ? -1 : frame,
    captionDurFrames,
    fps,
    contiguousPrev: popup.contiguousPrev,
    contiguousNext: popup.contiguousNext,
  });

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div style={{
        position: "absolute",
        top: `${topPercent}%`,
        left: 0,
        right: 0,
        transform: `translateY(-50%) ${transform}`,
        transformOrigin: "center center",
        ...motion,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
      }}>
        {/* Width MUST match the editor preview (page.tsx uses left:4% / right:4%
            → 92% usable). Earlier this was maxWidth 80% with 10% padding each
            side, leaving only 60% usable → captions that fit on one line in the
            preview wrapped to two lines in the burned MP4. */}
        <div style={{ width: "92%", textAlign: "center", display: "flex", justifyContent: "center", alignItems: "center" }}>
          {renderSubtitle(popup.text, popup.color, popup.size, popup.isHighlight, preset, resolvedFont, popup.fontWeight ?? 900, frame, captionDurFrames, textEffect, popup.accentColor ?? accentColor, {
            shadow,
            outline,
            outlineSize,
            highlightKeywords,
            look,
            pointNumber: popup.pointNumber,
            ...(popup.words?.length
              ? {
                  wordTimings: popup.words.map((w) => {
                    const origin = sequenceStartFrame ?? popup.start;
                    return {
                      word: w.word,
                      startFrame: Math.max(0, w.startFrame - origin),
                      endFrame: Math.max(1, w.endFrame - origin),
                    };
                  }),
                }
              : {}),
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
}

// ─── Fade to black at end ─────────────────────────────────────────────────────
function EndFade({ totalFrames, fadeFrames }: { totalFrames: number; fadeFrames: number }) {
  const frame = useCurrentFrame();
  const fadeStart = totalFrames - fadeFrames;
  const opacity = interpolate(frame, [fadeStart, totalFrames], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  if (opacity <= 0) return null;
  return <AbsoluteFill style={{ background: "#000", opacity, pointerEvents: "none" }} />;
}

// ─── Main composition ─────────────────────────────────────────────────────────
export function ShortVideoComposition({
  bgVideos,
  keywordPopups,
  headlineHook: requestedTitle,
  voiceFile,
  voiceVolume = 1,
  bgmFile,
  bgmVolume = 0.12,
  bgmDuckSegments,
  fontFamily,
  subtitleStylePreset = "stroke",
  subtitleTextEffect = "pop",
  subtitleAccentColor = "#FFE500",
  subtitleShadow = false,
  subtitleOutline = false,
  subtitleOutlineSize = 2,
  subtitleHighlightKeywords = false,
  subtitleStatCards = false,
  sfxMode = "none",
  sfxCues,
  storyOverlays,
  faceSafePlacement = true,
  kenBurns = false,
  watermark = false,
  backgroundColors,
  brollTransition,
  thaiWordBreaks,
  captionTrack,
  cardNeighbours,
  cardDip,
  look,
}: ShortVideoConfig) {
  if (thaiWordBreaks) {
    setDynamicLoanwords(thaiWordBreaks.loanwords, thaiWordBreaks.denylist);
    setDynamicCompounds(thaiWordBreaks.compounds, thaiWordBreaks.denylist);
  }
  const { fps, durationInFrames } = useVideoConfig();
  const totalDurationMs = (durationInFrames / fps) * 1000;
  const resolvedStoryOverlays = rememberedPlan("stories", [storyOverlays, durationInFrames, fps], () => normalizeStoryOverlays(storyOverlays, totalDurationMs));
  const resolveFaceBoxesAtMs = (ms: number): readonly FaceBox[] | undefined => {
    const sec = ms / 1000;
    const hit = bgVideos.find((v) => v.brollEnabled !== false && sec >= v.start && sec < v.end);
    return hit?.faceBoxes?.length ? normalizeFaceBoxes(hit.faceBoxes) : undefined;
  };
  // EP5 #11: the last window set to "cut" ends the video on a hard cut instead of the fade.
  const { cut: endsOnCut, fadeFrames } = clipEnding({ bgVideos, brollTransition, look });

  const resolvedFont = fontFamily || "'Kanit', 'Noto Sans Thai', sans-serif";
  const preset = subtitleStylePreset ?? "stroke";
  const textEffect: SubtitleTextEffect = subtitleTextEffect ?? "pop";
  const accentColor = subtitleAccentColor ?? "#FFE500";
  const headlineHook = requestedTitle && (faceSafePlacement || requestedTitle.wholeClip)
    ? rememberedPlan("title", [requestedTitle, bgVideos, keywordPopups, fps], () => positionOpeningTitle(requestedTitle, faceSafePlacement ? bgVideos : undefined, keywordPopups.length ? keywordPopups[0]?.topPercent : null, bgVideos,
      keywordPopups.map(p => ({ text: p.text, startMs: p.start / fps * 1000, endMs: p.end / fps * 1000 })),
      keywordPopups.flatMap(p => p.words ?? []).map(w => ({ startMs: w.startFrame / fps * 1000, endMs: w.endFrame / fps * 1000 }))))
    : requestedTitle;
  const hookStartFrame = headlineStartFrame(headlineHook, fps);
  const hookEndFrame = headlineHookEndFrame(headlineHook, fps, durationInFrames);

  const baseSfxCues = effectiveSfxMode(sfxMode) === "subtle"
    ? (sfxCues && sfxCues.length > 0
      ? sfxCues
      : planTransitionSfxCues({
          sfxMode: "subtle",
          hasOpeningHook: Boolean(headlineHook?.enabled && !hookStartFrame && hookEndFrame > 0),
          headlineStartMs: headlineHook?.enabled ? headlineHook.startMs : undefined,
          brollStartTimesSec: bgVideos
            .filter((v) => v.brollEnabled !== false && Boolean(v.src))
            .map((v) => v.start),
          punchCueTimesSec: keywordPopups
            .filter((p) => p.isHighlight)
            .map((p) => p.start / fps),
          totalDurationSec: durationInFrames / fps,
        }))
    : (sfxCues && sfxCues.length > 0 ? sfxCues : []);
  const storySfxCues = planStoryOverlaySfxCues(resolvedStoryOverlays, durationInFrames / fps);
  const activeSfxCues = [...baseSfxCues, ...storySfxCues];
  const hookEndMs = headlineHook?.enabled && hookEndFrame > 0 ? (hookEndFrame / fps) * 1000 : 0;
  const { placedSubtitles, spokenCaptions, coordinatedSubtitles, plannedStatCards } = rememberedPlan("captions", [
    keywordPopups, fps, faceSafePlacement, bgVideos, headlineHook, hookEndFrame, resolvedStoryOverlays, captionTrack,
    durationInFrames, brollTransition, look, subtitleStatCards, accentColor,
  ], () => {
    const placedSubtitles = coordinateSubtitlePopups({
      popups: keywordPopups,
      fps,
      faceSafePlacement: faceSafePlacement !== false,
      resolveFaceBoxesAtMs,
      headlineHook,
      hookEndFrame,
      storyOverlays: resolvedStoryOverlays,
    });
    // A base video is rendered without captions. `captionTrack` tells its cards what the
    // captions will say, so a card and the captions over it never repeat each other.
    const spokenCaptions = placedSubtitles.length || !isCurrentLook(look) ? placedSubtitles : captionTrackPopups(captionTrack, fps);
    const motionCards = placedSubtitles.length
      ? overlayMotionCards({ bgVideos, durationInFrames, brollTransition, look }, { captions: placedSubtitles, fps, titleEndMs: hookEndMs }) : [];
    const coordinatedSubtitles = settleCaptions(placedSubtitles, { fps, headlineHook, hookEndFrame, motionCards, look });
    const plannedStatCards = subtitleStatCards
      ? planStatCardsForCaptions(
          keywordPopups.map((p) => ({
            text: p.text,
            startMs: (p.start / fps) * 1000,
            endMs: (p.end / fps) * 1000,
            tag: p.tag,
          })),
          {
            enabled: true,
            look,
            headlineHookEndMs: (hookEndFrame / fps) * 1000,
            headlineStartMs: headlineHook?.startMs,
            totalDurationMs,
            shots: faceSafePlacement ? bgVideos : undefined,
            motionCards: motionCards.length ? motionCards : null,
            titleTopPercent: headlineHook?.enabled ? headlineHook.topPercent : undefined,
            accentColor,
          },
        )
      : [];
    return { placedSubtitles, spokenCaptions, coordinatedSubtitles, plannedStatCards };
  });

  return (
    <AbsoluteFill style={{
      // HERO-42: with no B-roll the backdrop IS the picture, so it is painted from
      // the account's brand palette. Every other source keeps the black backdrop the
      // clips sit on, so nothing changes for them.
      ...(backgroundColors?.length
        ? { background: backgroundGradientCss(backgroundColors) }
        : { backgroundColor: "#000" }),
      fontFamily: resolvedFont,
      overflow: "hidden",
    }}>

      {/* ── Stock video / Motion B-Roll clips ─────────────────────────────── */}
      {(() => {
        // 1. Convert bgVideos to integer frame ranges
        type Seg = {
          src: string;
          startFrame: number;
          endFrame: number;
          clipOffset: number;
          clipDuration: number | null;
          brollEnabled: boolean;
          transition?: unknown;
          fit: BrollFit;
          timelineAligned: boolean;
          clock?: MovementClock;
          alreadyAnimatedStill: boolean;
          isUploadedMovingVideo: boolean;
          motionTemplate: MotionTemplateConfig | null;
          keepClipAudio: boolean;
          clipAudioVolume: number;
          playbackRate: number;
          freezeAtEndFrames: number;
        };
        const segs: Seg[] = [];
        for (const rawV of bgVideos) {
          const uriTemplateId = parseMotionTemplateIdFromUri(rawV.src);
          const motionTemplate = (rawV.motionTemplate || uriTemplateId)
            ? normalizeMotionTemplateConfig(rawV.motionTemplate, uriTemplateId ?? undefined)
            : null;
          const v = !rawV.src && motionTemplate
            ? { ...rawV, src: `motion://${motionTemplate.templateId}` }
            : rawV;
          const startFrame = Math.max(0, Math.round(v.start * fps));
          const endFrame   = Math.max(startFrame + 1, Math.round(v.end * fps));
          const clipDuration = v.clipDuration && v.clipDuration > 0 ? v.clipDuration : null;
          const clipOffset   = v.clipOffset ?? 0;
          const alreadyAnimatedStill = isStillBroll(v);
          // Preserve deliberate same-source splits: each split may reset clipOffset to
          // zero so its requested frames stay inside the probed source duration.
          segs.push({
            src: v.src,
            startFrame,
            endFrame,
            clipOffset,
            clipDuration,
            // HERO-44: an unfilled window has no src; <OffthreadVideo> throws on one.
            brollEnabled: v.brollEnabled !== false && Boolean(v.src),
            transition: v.transition,
            fit: effectiveBrollFit(v.fit),
            timelineAligned: v.timelineAligned === true,
            clock: movementClock(v, fps),
            alreadyAnimatedStill,
            // Uploaded real moving clips already carry natural handheld/subject motion;
            // adding artificial Ken Burns drift fights camera pans and hurts crispness.
            isUploadedMovingVideo: v.provider === "upload" && !alreadyAnimatedStill,
            motionTemplate,
            keepClipAudio: v.keepClipAudio === true,
            clipAudioVolume: typeof v.clipAudioVolume === "number" && Number.isFinite(v.clipAudioVolume) ? v.clipAudioVolume : 1,
            playbackRate: typeof v.playbackRate === "number" && Number.isFinite(v.playbackRate) ? v.playbackRate : 1,
            freezeAtEndFrames: typeof v.freezeAtEndFrames === "number" && v.freezeAtEndFrames > 0 ? Math.round(v.freezeAtEndFrames) : 0,
          });
        }
        // EP5 #11: a window set to "cut" ends on a hard cut — no dissolve into the next one.
        const cutAfter = pictureCutAfter(segs, brollTransition, look);
        const dips = cardDips(segs, segs.map((seg) => seg.endFrame - seg.startFrame), look);

        // 2. Render each segment as a Sequence
        //    - Each clip's Sequence starts AT its hard-cut frame (no early start)
        //    - Each clip's Sequence extends CROSSFADE_FRAMES PAST its endFrame (tail)
        //      so the next clip can dissolve in over it
        //    - The next clip fades in over its first CROSSFADE_FRAMES (head)
        //    - Result: both clips are always visible during the transition → no black gap
        return segs.map((v, i) => {
          const isLast        = i === segs.length - 1;
          const segDurFrames  = v.endFrame - v.startFrame; // nominal duration
          // #7 adaptive crossfade: cap the dissolve at 1/3 of the SHORTER clip at each
          // boundary so a short clip is never swallowed. tail(i) and head(i+1) use the
          // same value (min of the two clip lengths) so the overlap is symmetric.
          const cfAt = (a: number, b: number) => Math.min(CROSSFADE_FRAMES, Math.floor(Math.min(a, b) / 3));
          const nextDur = isLast ? 0 : segs[i + 1].endFrame - segs[i + 1].startFrame;
          const prevDur = i === 0 ? 0 : segs[i - 1].endFrame - segs[i - 1].startFrame;
          const tailFrames = isLast || cutAfter[i] || !v.brollEnabled || !segs[i + 1].brollEnabled
            ? 0
            : cfAt(segDurFrames, nextDur);
          // The next picture fades in over this one. Were this one to fade as well, whatever lies
          // behind them both (a light brand colour) would flash through.
          const staysUnder = isCurrentLook(look) && tailFrames > 0 && segs[i + 1].startFrame <= v.endFrame;
          const headFrames = i === 0 || cutAfter[i - 1] || !v.brollEnabled || !segs[i - 1].brollEnabled
            ? 0
            : cfAt(prevDur, segDurFrames);

          const clipDurFrames = v.clipDuration ? Math.max(1, Math.round(v.clipDuration * fps)) : null;
          const clipOffsetFrames = Math.round(v.clipOffset * fps);
          const startFromFrame = clipDurFrames
            ? ((clipOffsetFrames % clipDurFrames) + clipDurFrames) % clipDurFrames
            : 0;

          // Sequence starts at the hard-cut frame, runs for segDurFrames + tailFrames
          const seqFrom = v.startFrame;
          const seqDur  = segDurFrames + tailFrames;

          if (!v.brollEnabled) return null;

          if (v.motionTemplate || isMotionBrollUri(v.src)) {
            const fallbackId = parseMotionTemplateIdFromUri(v.src) ?? "doodle.hook-character";
            const hookOverCards = Boolean(headlineHook?.enabled && !hookStartFrame)
              && ((headlineHook as { topPercent?: number }).topPercent ?? 20) <= 45;
            const hookOverlapsMotion = hookOverCards && hookEndFrame > 0 && seqFrom < hookEndFrame;
            return (
              <Sequence key={`${i}-${v.src}-${v.startFrame}`} from={seqFrom} durationInFrames={seqDur} layout="none">
                <MotionBrollScene
                  motionTemplate={v.motionTemplate}
                  artContext={cardNeighbours?.artContext ?? cardArtContext(bgVideos, i)}
                  cardsBefore={cardNeighbours?.cardsBefore ?? (isCurrentLook(look) ? cardsBefore(bgVideos, i, { fps, captions: spokenCaptions, titleEndFrame: hookOverCards ? hookEndFrame : 0 }) : undefined)}
                  backdrop={bgVideos[i].motionBackdrop}
                  fallbackTemplateId={fallbackId}
                  segDurFrames={segDurFrames}
                  tailFrames={tailFrames}
                  headFrames={headFrames}
                  staysUnder={staysUnder}
                  dip={cardDip ?? dips[i]}
                  suppressTopHeader={hookOverlapsMotion}
                  titleUntilMs={hookOverlapsMotion ? (hookEndFrame - seqFrom) / fps * 1000 : undefined}
                  captionCues={spokenCaptions
                    .filter(c => c.visibleStart >= v.startFrame && c.visibleStart < v.endFrame)
                    .map(c => ({ text: c.popup.text, from: c.visibleStart - seqFrom }))}
                  coveredByCaptions={!isCurrentLook(look)
                    ? (!!v.motionTemplate?.brandCi?.direction || v.motionTemplate?.templateId === "bento.feature-matrix")
                      && firstLookCaptionCover(v.motionTemplate.props?.subtitle, placedSubtitles, v.startFrame, v.endFrame, fps)
                    : captionsSpeakForCard(v.motionTemplate, spokenCaptions, v.startFrame, v.endFrame, fps)
                      || v.motionTemplate?.templateId === "bento.feature-matrix" && captionCoversMotion(
                        v.motionTemplate.props?.subtitle, placedSubtitles, v.startFrame, v.endFrame, fps,
                      )}
                  look={look}
                />
              </Sequence>
            );
          }

          return (
            <Sequence key={`${i}-${v.src}-${v.startFrame}`} from={seqFrom} durationInFrames={seqDur} layout="none">
              <VideoClip
                src={v.src}
                startFrom={startFromFrame}
                segDurFrames={segDurFrames}
                tailFrames={tailFrames}
                headFrames={headFrames}
                staysUnder={staysUnder}
                clipDurFrames={clipDurFrames}
                clipIndex={i}
                kenBurns={kenBurns && !v.alreadyAnimatedStill && !v.isUploadedMovingVideo}
                clock={v.clock}
                stillImage={v.alreadyAnimatedStill}
                keepClipAudio={v.keepClipAudio}
                clipAudioVolume={v.clipAudioVolume}
                playbackRate={v.playbackRate}
                freezeAtEndFrames={v.freezeAtEndFrames}
                fit={v.fit}
                timelineAligned={v.timelineAligned}
              />
            </Sequence>
          );
        });
      })()}

      {/* TTS voice */}
      {voiceFile && <Audio src={voiceFile} volume={voiceVolume} />}

      {/* Background music — auto-ducked under BOTH speech AND native clip audio (`keepClipAudio`) */}
      {bgmFile && (() => {
        const clipAudioSpans = bgVideos
          .filter((v) => v.brollEnabled !== false && v.keepClipAudio === true && v.end > v.start)
          .map((v) => ({ startMs: v.start * 1000, endMs: v.end * 1000 }));
        const baseDuckSpans = bgmDuckSegments?.length
          ? bgmDuckSegments
          : keywordPopups.map((p) => ({
              startMs: (p.start / fps) * 1000,
              endMs: (p.end / fps) * 1000,
            }));
        const resolvedDuckSegments = (baseDuckSpans.length > 0 || clipAudioSpans.length > 0)
          ? speechSegments({ captions: [...baseDuckSpans, ...clipAudioSpans] })
          : [];
        const targetVol = bgmVolume ?? 0.12;
        return (
          <Audio
            src={bgmFile}
            loop
            loopVolumeCurveBehavior="extend"
            volume={(f) =>
              bgmEnvelopeGainAt((f / fps) * 1000, totalDurationMs, {
                volume: targetVol,
                ducking: resolvedDuckSegments.length > 0,
                segments: resolvedDuckSegments,
              })
            }
          />
        );
      })()}

      {/* EP5/S2 #3 + Story Director event SFX (-18 dB) */}
      {activeSfxCues.map((cue, idx) => {
        const fromFrame = Math.max(0, Math.round(cue.timeSec * fps));
        const durFrames = Math.max(1, Math.round(cue.durationSec * fps));
        return (
          <Sequence key={`sfx-${idx}-${fromFrame}`} from={fromFrame} durationInFrames={durFrames} layout="none">
            <Audio src={getTransitionSfxDataUrl(cue.kind)} volume={cue.volumeLinear} />
          </Sequence>
        );
      })}

      {/* Transparent Story Overlays on top of real footage (coordinated with subtitles & hooks) */}
      {resolvedStoryOverlays.length > 0 && (
        <StoryOverlayLayer
          overlays={resolvedStoryOverlays}
          defaultAccentColor={accentColor}
          fontFamily={resolvedFont}
          resolveFaceBoxesAtMs={resolveFaceBoxesAtMs}
          activeSubtitleBands={coordinatedSubtitles}
          headlineHookEndMs={hookEndMs}
          headlineStartMs={headlineHook?.startMs}
        />
      )}

      {headlineHook?.enabled && hookEndFrame > hookStartFrame && (
        <Sequence from={hookStartFrame} durationInFrames={hookEndFrame - hookStartFrame} layout="none">
          <HeadlineHookOverlay hook={headlineHook} durationInFrames={hookEndFrame - hookStartFrame} />
        </Sequence>
      )}

      {plannedStatCards.length > 0 && (
        <StatCardOverlay cards={plannedStatCards} fontFamily={resolvedFont} />
      )}

      {/* Subtitles (face-safe + coordinated so they never overlap Hero Freeze cards or center faces) */}
      {coordinatedSubtitles.map(({ popup: adjustedPopup, visibleStart, dur }) => {
        if (dur <= 0) return null;
        const capPreset = adjustedPopup.stylePreset ?? preset;
        return (
          <Sequence key={`sub-${adjustedPopup.start}-${adjustedPopup.end}-${visibleStart}`} from={visibleStart} durationInFrames={dur} layout="none">
            <AnimatedSubtitle
              popup={adjustedPopup}
              preset={capPreset}
              resolvedFont={resolvedFont}
              captionDurFrames={dur}
              textEffect={textEffect}
              accentColor={accentColor}
              shadow={subtitleShadow}
              outline={subtitleOutline}
              outlineSize={subtitleOutlineSize}
              highlightKeywords={subtitleHighlightKeywords}
              sequenceStartFrame={visibleStart}
              statCards={plannedStatCards}
              look={look}
            />
          </Sequence>
        );
      })}

      {/* Fade to black at end (unless the last window ends on a hard cut) */}
      {!endsOnCut && <EndFade totalFrames={durationInFrames} fadeFrames={fadeFrames} />}

      {/* FREE-tier watermark — sits above all content, invisible on paid plans */}
      {watermark && (
        <Img
          src={staticFile("watermark.png")}
          style={{
            position: "absolute",
            bottom: "4%",
            right: "4%",
            width: "12%",
            opacity: 0.9,
            mixBlendMode: "screen",
            pointerEvents: "none",
          }}
        />
      )}
    </AbsoluteFill>
  );
}
