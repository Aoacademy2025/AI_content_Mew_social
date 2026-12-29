"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { matchMotionFrames } from "@/lib/motion-frames";
import { browserFrameReader } from "@/lib/motion-frames.browser";
import { movementAtFrame } from "@/lib/broll-window-style";
import type { BrollVideo } from "@/remotion/types";
import type { WindowEdit } from "./usePostPhaseEditor";
import {
  isMotionBrollUri,
  normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
} from "@/lib/motion-broll-catalog";
import { captionsSpeakForCard, captionTrackPopups } from "@/lib/motion-visible-copy";
import { MotionBackdropLayer } from "@/remotion/MotionBackdrop";
import { paintMotionBrollCanvas } from "@/remotion/MotionBrollScene";
import { stagedBrollPlan, stagedFrameAt, type StagedBrollSpan, type StagedLayer, type StagedPresenter } from "@/lib/staged-broll-preview";
import { KB_DRIFT_VECTORS } from "@/lib/broll-playback";

const FILLS = "pointer-events-none absolute inset-0 h-full w-full";

/** Visual-only preview of a staged B-roll file or procedural Motion / HyperFrames scene. The base video keeps the audio. */
export function StagedBrollPreview({
  config,
  presenter,
  transition,
  timeMs,
  playing,
  spans,
  edits,
  videoRef,
}: {
  config: unknown;
  presenter?: StagedPresenter;
  transition: string;
  timeMs: number;
  playing: boolean;
  spans: readonly StagedBrollSpan[];
  edits: ReadonlyMap<number, WindowEdit>;
  /** The film. A camera movement follows it from frame to frame while it plays. */
  videoRef?: RefObject<HTMLVideoElement | null>;
}) {
  const plan = useMemo(() => stagedBrollPlan(config, spans, edits, transition, presenter),
    [config, spans, edits, transition, presenter]);
  const [matched, setMatched] = useState<{ plan: typeof plan; cards: Map<number, BrollVideo> } | null>(null);
  useEffect(() => {
    if (!plan || !plan.shots.some(shot => shot.motionTemplate?.brandCi?.followFootage)) return;
    const controller = new AbortController();
    void matchMotionFrames(plan.shots, plan.fps, transition, browserFrameReader(controller.signal)).then(rows => {
      if (controller.signal.aborted) return;
      const cards = new Map<number, BrollVideo>();
      rows.forEach((row, i) => { if (row.motionTemplate) cards.set(plan.shots[i].startFrame, row); });
      setMatched({ plan, cards });
    });
    return () => controller.abort();
  }, [plan, transition]);

  const [tick, setTick] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!plan || !playing || !videoRef) return;
    let frame: number;
    const run = () => {
      if (videoRef.current) setTick(Math.floor(videoRef.current.currentTime * plan.fps + .001));
      frame = requestAnimationFrame(run);
    };
    run();
    return () => cancelAnimationFrame(frame);
  }, [plan, playing, videoRef]);

  if (!plan) return null;
  const ms = playing && tick !== null ? tick * 1000 / plan.fps : timeMs;
  const { draw, layers, fade } = stagedFrameAt(plan, ms, playing);
  if (!draw && !layers.length) return null;
  return (
    <div className={`${FILLS} has-[[data-awaiting-frame]]:opacity-0`} style={{ background: draw ? plan.background : undefined }}>
      {layers.map(layer => (
        <Picture key={layer.key} layer={layer} playing={playing && !layer.warm} fps={plan.fps} config={config}
          card={layer.shot && matched?.plan === plan ? matched.cards.get(layer.shot.startFrame) : undefined} />
      ))}
      {draw && fade > 0 && <div className={FILLS} style={{ background: "black", opacity: fade }} />}
    </div>
  );
}

function Picture({ layer, playing, fps, config, card }: {
  layer: StagedLayer; playing: boolean; fps: number; config: unknown; card?: BrollVideo;
}) {
  const { shot, src, offsetSec, durationSec, frame } = layer;
  const video = useRef<HTMLVideoElement>(null);
  const painted = useRef<HTMLVideoElement | null>(null);
  const image = useRef<HTMLImageElement>(null);
  const bands = useRef<HTMLCanvasElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const backdrop = card?.motionBackdrop;
  const motionConfig = useMemo(() => {
    if (layer.replacement?.motionTemplate) return layer.replacement.motionTemplate;
    if (card?.motionTemplate) return card.motionTemplate;
    if (shot?.motionTemplate) return shot.motionTemplate;
    if (!isMotionBrollUri(src)) return null;
    const tid = parseMotionTemplateIdFromUri(src);
    return tid ? normalizeMotionTemplateConfig({ templateId: tid }) : null;
  }, [card, shot, src, layer.replacement]);

  const contain = shot?.fit === "contain";
  const held = !!shot?.clock;
  // Wait for both sides of a dissolve once. Later seeks keep the last frame the decoder painted.
  useLayoutEffect(() => {
    const element = video.current;
    const still = image.current;
    if (still) {
      const ready = () => still.toggleAttribute("data-awaiting-frame", !layer.warm && !still.naturalWidth);
      ready();
      still.addEventListener("load", ready);
      return () => still.removeEventListener("load", ready);
    }
    if (!element) return;
    const reset = () => {
      painted.current = null;
      element.toggleAttribute("data-awaiting-frame", !layer.warm);
    };
    const sync = () => {
      if (!element.readyState || element.error) return reset();
      const time = element.duration > 0 ? offsetSec % element.duration : offsetSec;
      if (Math.abs(element.currentTime - time) > (playing && !held ? .1 : .4 / fps)) element.currentTime = time;
      if (!playing || held) element.pause();
      else if (element.paused) void element.play().catch(() => {});
      if (!element.seeking && element.readyState >= 2) painted.current = element;
      element.toggleAttribute("data-awaiting-frame", !layer.warm && painted.current !== element);
    };
    sync();
    const cleared = ["emptied", "error"];
    const ready = ["loadedmetadata", "loadeddata", "seeked", "canplay"];
    for (const name of cleared) element.addEventListener(name, reset);
    for (const name of ready) element.addEventListener(name, sync);
    return () => {
      for (const name of cleared) element.removeEventListener(name, reset);
      for (const name of ready) element.removeEventListener(name, sync);
    };
  }, [fps, held, offsetSec, playing, layer.warm, src]);

  // The blurred bands reuse the foreground decoder, at the compositor’s 54 × 96 resolution.
  const paintBands = () => {
    const source = video.current ?? image.current;
    const context = bands.current?.getContext("2d");
    if (!source || !context) return;
    const width = video.current?.videoWidth ?? image.current?.naturalWidth ?? 0;
    const height = video.current?.videoHeight ?? image.current?.naturalHeight ?? 0;
    if (!width || !height || (video.current && video.current.readyState < 2)) return;
    const scale = Math.max(54 / width, 96 / height);
    context.drawImage(source, (54 - width * scale) / 2, (96 - height * scale) / 2, width * scale, height * scale);
  };
  useLayoutEffect(() => {
    if (contain) paintBands();
  }, [contain, frame]);

  const progress = Math.max(0, Math.min(1, offsetSec / durationSec));
  const startFrame = shot?.startFrame ?? Math.round((layer.replacement?.startMs ?? 0) * fps / 1000);
  // The new base video is made the same way: a card leaves its words to the captions.
  const coveredByCaptions = useMemo(() => captionsSpeakForCard(
    motionConfig, captionTrackPopups((config as { captionTrack?: unknown } | null)?.captionTrack, fps),
    startFrame, startFrame + Math.round(durationSec * fps), fps, (config as { look?: unknown } | null)?.look ?? null,
  ), [config, durationSec, fps, motionConfig, startFrame]);
  const look = (config as { look?: unknown } | null)?.look;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !motionConfig) return;
    paintMotionBrollCanvas(canvas, motionConfig, progress, { overFootage: !!backdrop, coveredByCaptions, durationMs: durationSec * 1000, look });
  }, [motionConfig, progress, backdrop, coveredByCaptions, durationSec, look]);

  const pose = shot?.clock && movementAtFrame(shot.clock, frame);
  const camera = pose ? { transform: `scale(${pose.scale})`, transformOrigin: `${100 * pose.x}% ${100 * pose.y}%` } : undefined;
  const grade = shot && !shot.timelineAligned && !motionConfig;
  const fit = `${FILLS} ${contain ? "object-contain" : "object-cover"}`;
  return (
    <div className={`${FILLS} overflow-hidden bg-black`} style={{ opacity: layer.opacity, filter: grade ? "contrast(1.2) brightness(.93)" : undefined }}>
      {motionConfig ? (
        <>
          {backdrop && <MotionBackdropLayer backdrop={backdrop} progress={progress} previewFps={fps} offsetSec={offsetSec} playing={playing} />}
          <canvas ref={canvasRef} width={540} height={960} data-staged-broll-preview="true"
            data-motion-template-id={motionConfig.templateId} className={FILLS} />
        </>
      ) : (
        <>
          {contain && <canvas ref={bands} width={54} height={96} className={FILLS}
            style={{ filter: "brightness(.5) blur(9px)" }} />}
          <div data-movement={shot?.clock?.movement} className="absolute inset-0" style={camera ?? drift(layer)}>
            {shot?.image || layer.replacement?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} ref={image} alt="" onLoad={paintBands} data-staged-broll-preview="true" className={fit} />
            ) : (
              <video ref={video} src={src} muted playsInline preload="auto" onLoadedData={paintBands} onSeeked={paintBands}
                data-staged-broll-preview="true" className={fit} />
            )}
          </div>
          {grade && <div className={FILLS} style={{ background: "radial-gradient(circle farthest-corner, transparent, #0002 50%, #0007)" }} />}
        </>
      )}
    </div>
  );
}

function drift({ shot, frame }: StagedLayer) {
  if (shot?.drift === undefined) return;
  const progress = frame / Math.max(1, shot.frames - 1);
  const zoom = shot.image ? .105 : .065;
  const scale = 1 + zoom * (shot.drift % 2 ? 1 - .85 * progress : progress);
  const [x, y] = KB_DRIFT_VECTORS[shot.drift];
  const shift = (distance: number, size: number) => Math.max((1 - scale) / 2, Math.min((scale - 1) / 2, distance * scale * (progress - .5) / size));
  return { transform: `translate(${100 * shift(x, 1080)}%, ${100 * shift(y, 1920)}%) scale(${scale})` };
}
