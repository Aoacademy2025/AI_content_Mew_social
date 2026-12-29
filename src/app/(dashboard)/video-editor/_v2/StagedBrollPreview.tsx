"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { mergeWindowEdits } from "@/lib/broll-rerender";
import { matchMotionFrames } from "@/lib/motion-frames";
import { browserFrameReader } from "@/lib/motion-frames.browser";
import { movementAtFrame } from "@/lib/broll-window-style";
import type { BrollVideo, MotionBackdrop } from "@/remotion/types";
import type { WindowEdit } from "./usePostPhaseEditor";
import {
  type MotionTemplateConfig,
  isMotionBrollUri,
  normalizeMotionTemplateConfig,
  parseMotionTemplateIdFromUri,
} from "@/lib/motion-broll-catalog";
import { captionsSpeakForCard, captionTrackPopups } from "@/lib/motion-visible-copy";
import { MotionBackdropLayer } from "@/remotion/MotionBackdrop";
import { paintMotionBrollCanvas } from "@/remotion/MotionBrollScene";
import { stagedBrollOverlayAt, type StagedBrollSpan } from "@/lib/staged-broll-preview";

const IMAGE_FILE = /\.(png|jpe?g|webp)(?:[?#]|$)/i;
const FILLS = "pointer-events-none absolute inset-0 h-full w-full";

/** Visual-only preview of a staged B-roll file or procedural Motion / HyperFrames scene. The base video keeps the audio. */
export function StagedBrollPreview({
  config,
  transition,
  timeMs,
  playing,
  spans,
  edits,
  videoRef,
}: {
  config: unknown;
  transition: string;
  timeMs: number;
  playing: boolean;
  spans: readonly StagedBrollSpan[];
  edits: ReadonlyMap<number, WindowEdit>;
  /** The film. A camera movement follows it from frame to frame while it plays. */
  videoRef?: RefObject<HTMLVideoElement | null>;
}) {
  // Resolve only on an edit, never on playhead updates. Discard stale results
  // when the creator changes either neighbor before its seek finishes.
  const [matched, setMatched] = useState<{
    source: typeof edits;
    base: unknown;
    transition: string;
    rows: Map<number, WindowEdit>;
    plates: Map<MotionTemplateConfig, MotionBackdrop>;
    fps: number;
  } | null>(null);
  useEffect(() => {
    const base = config as { bgVideos?: unknown[]; fps?: number } | null;
    if (
      !Array.isArray(base?.bgVideos) ||
      !Array.from(edits.values()).some((e) => e.motionTemplate?.brandCi?.followFootage)
    )
      return;
    // While splits or deletes wait the windows are given as the next file has them.
    const place = spans.some((span) => span.place !== undefined) ? new Map(spans.map(({ index }, at) => [index, at])) : null;
    const merged = place ? { bgVideos: spans.map(({ window }) => window!) } : mergeWindowEdits(
      base.bgVideos,
      Array.from(edits, ([index, e]) => ({
        ...e,
        index,
        start: e.startSec,
        end: e.endSec,
      })),
    );
    if ("error" in merged) return;
    const controller = new AbortController();
    const rows = merged.bgVideos as unknown as BrollVideo[];
    const fps = typeof base.fps === "number" && base.fps > 0 ? base.fps : 30;
    void matchMotionFrames(rows, fps, transition, browserFrameReader(controller.signal)).then((result) => {
      if (controller.signal.aborted) return;
      const next = new Map(edits);
      const plates = new Map<MotionTemplateConfig, MotionBackdrop>();
      for (const [index, edit] of edits) {
        const row = result[place ? place.get(index) ?? -1 : index];
        if (edit.motionTemplate && row?.motionTemplate)
          next.set(index, { ...edit, motionTemplate: row.motionTemplate });
        const bg = row?.motionBackdrop;
        const motion = row?.motionTemplate;
        if (motion && bg) plates.set(motion, bg);
      }
      setMatched({ source: edits, base: config, transition, rows: next, plates, fps });
    });
    return () => controller.abort();
  }, [config, edits, spans, transition]);
  const current =
    matched?.source === edits && matched.base === config && matched.transition === transition ? matched.rows : edits;
  const staged = stagedBrollOverlayAt(timeMs, spans, current, config as { bgVideos?: unknown; fps?: unknown } | null);
  // A card that takes its colours from the pictures beside it has them only in `current`.
  const card = staged?.next && current !== edits
    ? current.get(spans.find((span) => timeMs >= span.startMs && timeMs < span.endMs)?.index ?? -1)?.motionTemplate : undefined;
  const overlay = staged && card ? { ...staged, motionTemplate: card } : staged;
  const backdrop =
    overlay?.motionTemplate && matched?.rows === current ? matched.plates.get(overlay.motionTemplate) : undefined;
  const src = overlay?.src ?? null;
  const offsetSec = overlay?.offsetSec ?? 0;
  const durationSec = overlay?.durationSec ?? 3;
  const isMotion = Boolean(src && isMotionBrollUri(src));
  const next = overlay?.next;
  const held = Boolean(next?.held);
  const exact = Boolean(next);
  const ref = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const motionConfig = useMemo(() => {
    if (!isMotion || !src) return null;
    if (overlay?.motionTemplate) return overlay.motionTemplate;
    const tid = parseMotionTemplateIdFromUri(src);
    return tid ? normalizeMotionTemplateConfig({ templateId: tid }) : null;
  }, [isMotion, overlay?.motionTemplate, src]);

  useEffect(() => {
    const element = ref.current;
    if (!element || !src || isMotion) return;
    if (Math.abs(element.currentTime - offsetSec) > (exact && !playing ? 0.02 : 0.35)) {
      element.currentTime = offsetSec;
    }
    if (playing && !held) void element.play().catch(() => {});
    else element.pause();
  }, [src, offsetSec, playing, isMotion, held, exact]);

  // The camera, by the same clock and the same path as in the file.
  const cameraRef = useRef<HTMLDivElement | null>(null);
  const moving = overlay?.moving;
  const [movement, offset, frames, startSec, fps] = [
    moving?.clock.movement, moving?.clock.offset ?? 0, moving?.clock.frames ?? 1, moving?.startSec ?? 0, moving?.fps ?? 30,
  ];
  useLayoutEffect(() => {
    const box = cameraRef.current;
    if (!box || !movement) return;
    const show = (sec: number) => {
      const { scale, x, y } = movementAtFrame({ movement, offset, frames }, Math.floor(sec * fps + 0.001) - Math.round(startSec * fps));
      box.style.transform = `scale(${scale})`;
      box.style.transformOrigin = `${100 * x}% ${100 * y}%`;
    };
    show(timeMs / 1_000);
    if (!playing || !videoRef) return;
    let frame = requestAnimationFrame(function run() {
      if (videoRef.current) show(videoRef.current.currentTime);
      frame = requestAnimationFrame(run);
    });
    return () => cancelAnimationFrame(frame);
  }, [movement, offset, frames, startSec, fps, timeMs, playing, videoRef, src]);

  const progress = Math.max(0, Math.min(1, offsetSec / Math.max(0.2, durationSec)));
  const startFrame = Math.round((timeMs / 1000 - offsetSec) * 30);
  // The new base video is made the same way: a card leaves its words to the captions.
  const coveredByCaptions = useMemo(() => captionsSpeakForCard(
    motionConfig, captionTrackPopups((config as { captionTrack?: unknown } | null)?.captionTrack, 30),
    startFrame, startFrame + Math.round(durationSec * 30), 30, (config as { look?: unknown } | null)?.look ?? null,
  ), [config, durationSec, motionConfig, startFrame]);
  const look = (config as { look?: unknown } | null)?.look;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !motionConfig) return;
    paintMotionBrollCanvas(canvas, motionConfig, progress, { overFootage: !!backdrop, coveredByCaptions, durationMs: durationSec * 1000, look });
  }, [motionConfig, progress, backdrop, coveredByCaptions, durationSec, look]);

  if (!overlay) return null;
  if (isMotion && motionConfig) {
    return (
      <>
        {backdrop && matched && (
          <MotionBackdropLayer
            backdrop={backdrop}
            progress={progress}
            previewFps={matched.fps}
            offsetSec={offsetSec}
            playing={playing}
          />
        )}
        <canvas
          key={overlay.src}
          ref={canvasRef}
          width={540}
          height={960}
          data-staged-broll-preview="true"
          data-motion-template-id={motionConfig.templateId}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover"
        />
      </>
    );
  }
  if (next) {
    const shown = `${FILLS} ${next.contain ? "object-contain" : "object-cover"}`;
    const picture = IMAGE_FILE.test(overlay.src) ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img key={overlay.src} src={overlay.src} alt="" data-staged-broll-preview="true" className={shown} />
    ) : (
      <video key={overlay.src} ref={ref} src={overlay.src} muted playsInline preload="auto" data-staged-broll-preview="true" className={shown} />
    );
    return (
      <div className={`${FILLS} overflow-hidden bg-black`}>
        <div ref={cameraRef} data-movement={movement} className="absolute inset-0" key={movement ?? "none"}>
          {picture}
        </div>
      </div>
    );
  }
  return (
    <video
      key={overlay.src}
      ref={ref}
      src={overlay.src}
      muted
      playsInline
      data-staged-broll-preview="true"
      className="pointer-events-none absolute inset-0 h-full w-full object-cover"
    />
  );
}
