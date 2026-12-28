"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { mergeWindowEdits } from "@/lib/broll-rerender";
import { matchMotionFrames } from "@/lib/motion-frames";
import { browserFrameReader } from "@/lib/motion-frames.browser";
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

/** Visual-only preview of a staged B-roll file or procedural Motion / HyperFrames scene. The base video keeps the audio. */
export function StagedBrollPreview({
  config,
  transition,
  timeMs,
  playing,
  spans,
  edits,
}: {
  config: unknown;
  transition: string;
  timeMs: number;
  playing: boolean;
  spans: readonly StagedBrollSpan[];
  edits: ReadonlyMap<number, WindowEdit>;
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
    const merged = mergeWindowEdits(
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
        if (edit.motionTemplate && result[index]?.motionTemplate)
          next.set(index, { ...edit, motionTemplate: result[index].motionTemplate });
        const bg = result[index]?.motionBackdrop;
        const motion = result[index]?.motionTemplate;
        if (motion && bg) plates.set(motion, bg);
      }
      setMatched({ source: edits, base: config, transition, rows: next, plates, fps });
    });
    return () => controller.abort();
  }, [config, edits, transition]);
  const current =
    matched?.source === edits && matched.base === config && matched.transition === transition ? matched.rows : edits;
  const overlay = stagedBrollOverlayAt(timeMs, spans, current);
  const backdrop =
    overlay?.motionTemplate && matched?.rows === current ? matched.plates.get(overlay.motionTemplate) : undefined;
  const src = overlay?.src ?? null;
  const offsetSec = overlay?.offsetSec ?? 0;
  const durationSec = overlay?.durationSec ?? 3;
  const isMotion = Boolean(src && isMotionBrollUri(src));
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
    if (Math.abs(element.currentTime - offsetSec) > 0.35) {
      element.currentTime = offsetSec;
    }
    if (playing) void element.play().catch(() => {});
    else element.pause();
  }, [src, offsetSec, playing, isMotion]);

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
