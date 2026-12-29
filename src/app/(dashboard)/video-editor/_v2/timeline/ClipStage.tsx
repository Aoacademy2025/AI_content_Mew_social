"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SubtitleFonts } from "@/components/subtitle-fonts";
import { headlineClipMs } from "@/lib/headline-hook";
import { AvatarAdjustOverlay } from "../AvatarAdjustOverlay";
import { HeadlineHookPreview } from "../HeadlineHookPreview";
import { LogoOverlayPreview } from "../LogoOverlayPreview";
import { StagedBrollPreview } from "../StagedBrollPreview";
import { StatCardPreview } from "../StatCardPreview";
import type { V2Caption } from "../subtitle-style";
import { V2CaptionOverlay } from "../V2CaptionOverlay";
import type { ClipStageProps } from "./types";
import { useModalDialog } from "./use-modal-dialog";
import "./frame.css";

/** The air around subtitle words in their box does not shrink with the clip: draw at this width and scale down. */
const WORDS_DRAWN_AT_PX = 340;
const SEEK_TOLERANCE_MS = 100;
const NO_WORDS: V2Caption[] = [];
const noop = () => {};

export function ClipStage({ model, session, phone }: ClipStageProps) {
  const previewDone = !phone ? (model.commandPreview.shown?.done ?? null) : null;
  const showPresenterTool = !previewDone && Boolean(model.presenter?.open && model.presenter.given);
  const locked = Boolean(previewDone) || showPresenterTool;
  const presenterRef = useRef<HTMLDivElement>(null);
  useModalDialog({ open: phone && showPresenterTool, dialogRef: presenterRef, onEscape: model.presenter?.close });

  useEffect(() => {
    if (showPresenterTool && !phone) presenterRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus({ preventScroll: true });
  }, [showPresenterTool, phone]);

  const effective = useMemo(() => {
    if (!previewDone) return session;
    return {
      ...session,
      ...previewDone.clip,
      player: { ...session.player, ...previewDone.clip.player },
    };
  }, [session, previewDone]);

  const { player, windows, shown, look } = effective;
  const { videoRef, previewVideoUrl, timeMs, playing } = player;
  const titleClipMs = headlineClipMs(effective.headline, effective.durationMs, effective.tailHoldMs);

  const edits = useMemo(
    () => new Map(windows.flatMap(({ index, edit }) => (edit ? [[index, edit] as const] : []))),
    [windows],
  );

  // Track the latest clock target so a lagged `timeupdate` from an older seek cannot overwrite a newer jump.
  const pendingSeekMsRef = useRef<number | null>(null);
  const clampToVideoMs = useCallback((targetMs: number, video: HTMLVideoElement) => {
    const durMs = Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1_000 : Infinity;
    return Math.min(targetMs, durMs);
  }, []);

  useEffect(() => {
    pendingSeekMsRef.current = null;
  }, [previewVideoUrl]);

  useEffect(() => {
    const syncClock = () => {
      const targetMs = model.transport.clock.now();
      const video = videoRef.current;
      if (!video) return;
      const expectedMs = clampToVideoMs(targetMs, video);
      pendingSeekMsRef.current =
        Math.abs(video.currentTime * 1_000 - expectedMs) > SEEK_TOLERANCE_MS ? targetMs : null;
    };
    return model.transport.clock.subscribe(syncClock);
  }, [model.transport.clock, videoRef, clampToVideoMs]);

  // A new film stands at its start: after an export with new pictures, and when a turned tablet gets the other layout.
  // It goes to where the red line is.
  const transportRef = useRef(model.transport);
  useLayoutEffect(() => { transportRef.current = model.transport; });
  useLayoutEffect(() => {
    const { clock, playing, pause, seek } = transportRef.current;
    const at = clock.now();
    if (playing) pause();
    if (at > 0) seek(at);
  }, [previewVideoUrl]);

  // Scale the subtitle box on small clips, matching `clip-player.tsx`
  const screenRef = useRef<HTMLDivElement>(null);
  const [small, setSmall] = useState(1);
  useLayoutEffect(() => {
    const box = screenRef.current;
    if (!box) return;
    const measure = () => setSmall(Math.min(1, box.clientWidth / WORDS_DRAWN_AT_PX || 1));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  // Wrap subtitle & headline drags lazily in one undo step (`drag.start` on first move, `drag.commit` on release)
  // so a plain press creates zero undo steps, and track the active pointerId so a second finger never splits the drag.
  const subPointerIdRef = useRef<number | null>(null);
  const subDraggedRef = useRef(false);
  const headPointerIdRef = useRef<number | null>(null);
  const headDraggedRef = useRef(false);

  useEffect(() => {
    if (!locked) return;
    if (subDraggedRef.current || headDraggedRef.current) {
      subPointerIdRef.current = null;
      subDraggedRef.current = false;
      headPointerIdRef.current = null;
      headDraggedRef.current = false;
      model.drag.cancel();
    }
  }, [locked, model.drag]);

  useEffect(() => {
    const cancelSubtitle = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || subPointerIdRef.current === null) return;
      event.preventDefault();
      subPointerIdRef.current = null;
      if (subDraggedRef.current) model.drag.cancel();
      subDraggedRef.current = false;
    };
    window.addEventListener("keydown", cancelSubtitle, true);
    return () => window.removeEventListener("keydown", cancelSubtitle, true);
  }, [model.drag]);

  const handleVerticalPos = useCallback(
    (pos: number) => {
      if (locked) return;
      if (subPointerIdRef.current !== null && !subDraggedRef.current) {
        subDraggedRef.current = true;
        model.drag.start();
      }
      model.subtitle.set({ verticalPos: pos });
    },
    [model.drag, model.subtitle, locked],
  );

  const handleHeadlineTop = useCallback(
    (topPercent: number) => {
      if (locked) return;
      if (headPointerIdRef.current !== null && !headDraggedRef.current) {
        headDraggedRef.current = true;
        model.drag.start();
      }
      model.headline.set({ topPercent });
    },
    [model.drag, model.headline, locked],
  );

  const screen = (
    <div ref={screenRef} className="te-stage-screen" data-phone={phone ? "true" : undefined}>
      <SubtitleFonts />
      {/* No `muted` here: the session decides when the film itself is heard. Beside a changed song it stays quiet. */}
      <video
        ref={videoRef}
        src={previewVideoUrl || undefined}
        className="te-stage-video"
        aria-label={model.name || "ตัวอย่างคลิป"}
        playsInline
        onTimeUpdate={(event) => {
          const video = event.currentTarget;
          if (video.seeking) return;
          const videoMs = video.currentTime * 1_000;
          const pendingMs = pendingSeekMsRef.current;
          if (pendingMs !== null) {
            const expectedPendingMs = clampToVideoMs(pendingMs, video);
            const arrived =
              Math.abs(videoMs - expectedPendingMs) <= SEEK_TOLERANCE_MS ||
              (!video.paused && videoMs > expectedPendingMs);
            if (!arrived) return;
            pendingSeekMsRef.current = null;
          }
          if (video.paused) {
            const expectedDesiredMs = clampToVideoMs(model.transport.clock.now(), video);
            if (Math.abs(videoMs - expectedDesiredMs) > SEEK_TOLERANCE_MS) return;
          }
          player.setTimeMs(videoMs);
        }}
        onSeeked={(event) => {
          const video = event.currentTarget;
          const videoMs = video.currentTime * 1_000;
          const pendingMs = pendingSeekMsRef.current;
          if (pendingMs !== null) {
            const expectedPendingMs = clampToVideoMs(pendingMs, video);
            if (
              Math.abs(videoMs - expectedPendingMs) <= SEEK_TOLERANCE_MS ||
              (!video.paused && videoMs > expectedPendingMs)
            ) {
              pendingSeekMsRef.current = null;
            }
          }
          if (pendingSeekMsRef.current === null && Number.isFinite(videoMs)) {
            player.setTimeMs(videoMs);
          }
        }}
        onPlay={(event) => {
          if (!event.currentTarget.seeking) pendingSeekMsRef.current = null;
          player.setPlaying(true);
        }}
        onPause={() => player.setPlaying(false)}
        onEnded={(event) => {
          pendingSeekMsRef.current = null;
          const videoMs = event.currentTarget.currentTime * 1_000;
          if (Number.isFinite(videoMs)) player.setTimeMs(videoMs);
          player.setPlaying(false);
        }}
        onVolumeChange={(event) => player.onPreviewVideoVolumeChange(event.currentTarget)}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          if (pendingSeekMsRef.current !== null) {
            const expectedMs = clampToVideoMs(pendingSeekMsRef.current, video);
            if (Math.abs(video.currentTime * 1_000 - expectedMs) <= SEEK_TOLERANCE_MS) {
              pendingSeekMsRef.current = null;
            }
          }
          player.syncPreviewVideoAudio();
        }}
        onError={() => {
          pendingSeekMsRef.current = null;
          player.onVideoError();
        }}
      />

      {effective.status !== "file_only" && previewVideoUrl ? (
        <div className="te-stage-layers" data-te-clip-layers="" aria-hidden="true" inert={showPresenterTool}>
          <StagedBrollPreview presenter={player.stagedPresenter}
            config={player.previewConfig}
            transition={player.brollTransitionDefault}
            timeMs={timeMs}
            playing={playing}
            spans={windows}
            edits={edits}
            videoRef={videoRef}
          />
          <LogoOverlayPreview
            value={effective.logo ?? undefined}
            asset={effective.logoFile.asset}
            visible={player.layerVisibility.logo}
          />
          <div
            className="te-stage-head-drag"
            data-locked={locked ? "true" : undefined}
            onPointerDownCapture={(event) => {
              if (locked) return;
              if (headPointerIdRef.current !== null && headPointerIdRef.current !== event.pointerId) {
                event.stopPropagation();
                return;
              }
              headPointerIdRef.current = event.pointerId;
              headDraggedRef.current = false;
            }}
            onPointerMoveCapture={(event) => {
              if (headPointerIdRef.current !== null && headPointerIdRef.current !== event.pointerId) {
                event.stopPropagation();
              }
            }}
            onPointerUpCapture={(event) => {
              if (headPointerIdRef.current !== event.pointerId) {
                if (headPointerIdRef.current !== null) event.stopPropagation();
                return;
              }
              const committed = headDraggedRef.current;
              headPointerIdRef.current = null;
              headDraggedRef.current = false;
              if (committed) model.drag.commit();
            }}
            onPointerCancelCapture={(event) => {
              if (headPointerIdRef.current !== event.pointerId) {
                if (headPointerIdRef.current !== null) event.stopPropagation();
                return;
              }
              const cancelled = headDraggedRef.current;
              headPointerIdRef.current = null;
              headDraggedRef.current = false;
              if (cancelled) model.drag.cancel();
            }}
          >
            <HeadlineHookPreview
              hook={effective.headline}
              totalDurationMs={titleClipMs}
              videoRef={videoRef}
              playing={playing}
              onTopPercent={locked ? noop : handleHeadlineTop}
            />
          </div>
          <StatCardPreview
            cards={player.plannedStatCards}
            videoRef={videoRef}
            timeMs={timeMs}
            playing={playing}
            fontFamily={look.fontFamily}
          />
          {!phone && !locked && player.layerVisibility.subtitles ? (
            <div className="te-stage-sub-guide" style={{ top: `${look.verticalPos}%` }} />
          ) : null}
          <div
            className="te-stage-sub-drag"
            data-locked={locked ? "true" : undefined}
            style={
              small < 1
                ? { width: `${100 / small}%`, height: `${100 / small}%`, transform: `scale(${small})` }
                : undefined
            }
            onPointerDownCapture={(event) => {
              if (locked) return;
              if (subPointerIdRef.current !== null && subPointerIdRef.current !== event.pointerId) {
                event.stopPropagation();
                return;
              }
              subPointerIdRef.current = event.pointerId;
              subDraggedRef.current = false;
            }}
            onPointerMoveCapture={(event) => {
              // The overlay still holds pointer capture until release, even after Escape.
              if (subPointerIdRef.current !== event.pointerId) event.stopPropagation();
            }}
            onPointerUpCapture={(event) => {
              if (subPointerIdRef.current !== event.pointerId) {
                if (subPointerIdRef.current !== null) event.stopPropagation();
                return;
              }
              const committed = subDraggedRef.current;
              subPointerIdRef.current = null;
              subDraggedRef.current = false;
              if (committed) model.drag.commit();
            }}
            onPointerCancelCapture={(event) => {
              if (subPointerIdRef.current !== event.pointerId) {
                if (subPointerIdRef.current !== null) event.stopPropagation();
                return;
              }
              const cancelled = subDraggedRef.current;
              subPointerIdRef.current = null;
              subDraggedRef.current = false;
              if (cancelled) model.drag.cancel();
            }}
          >
            <V2CaptionOverlay
              captions={player.layerVisibility.subtitles ? shown.captions : NO_WORDS}
              overrides={shown.overrides}
              cfg={look}
              videoRef={videoRef}
              playing={playing}
              onVerticalPos={locked ? noop : handleVerticalPos}
              suppressUntilMs={player.subtitleSuppressionEndMs}
              statCards={player.plannedStatCards}
              headlineHook={effective.headline}
              motionCards={player.motionCards}
              words={player.words}
              clipMs={titleClipMs}
              dragScale={small}
            />
          </div>
        </div>
      ) : null}

      {showPresenterTool && model.presenter?.given ? (
        <div
          ref={presenterRef}
          data-te-presenter-tool=""
          data-phone={phone ? "true" : undefined}
          role={phone ? "dialog" : "group"}
          aria-modal={phone || undefined}
          aria-label="ปรับตำแหน่งพิธีกร"
          tabIndex={phone ? -1 : undefined}
        >
          <AvatarAdjustOverlay
            {...model.presenter.given}
            silentToast
            onClose={model.presenter.close}
            onDone={(videoUrl, kept) => model.presenter?.placed(videoUrl, kept ?? true)}
          />
        </div>
      ) : null}
    </div>
  );

  if (phone) return screen;

  return (
    <div className="te-stage-wrap">
      <div
        className="te-stage-frame"
        data-te-striped={previewDone ? "" : undefined}
      >
        {screen}
      </div>
    </div>
  );
}
