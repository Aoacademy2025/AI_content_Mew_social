"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SubtitleFonts } from "@/components/subtitle-fonts";
import { AvatarAdjustOverlay } from "../AvatarAdjustOverlay";
import { HeadlineHookPreview } from "../HeadlineHookPreview";
import { LogoOverlayPreview } from "../LogoOverlayPreview";
import { StagedBrollPreview } from "../StagedBrollPreview";
import { StatCardPreview } from "../StatCardPreview";
import type { V2Caption } from "../subtitle-style";
import { V2CaptionOverlay } from "../V2CaptionOverlay";
import type { ClipStageProps } from "./types";
import "./frame.css";

/** The air around subtitle words in their box does not shrink with the clip: draw at this width and scale down. */
const WORDS_DRAWN_AT_PX = 340;
const NO_WORDS: V2Caption[] = [];
const noop = () => {};

export function ClipStage({ model, session, phone }: ClipStageProps) {
  const previewDone = !phone ? (model.commandPreview.shown?.done ?? null) : null;
  const locked = Boolean(phone || previewDone);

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

  const edits = useMemo(
    () => new Map(windows.flatMap(({ index, edit }) => (edit ? [[index, edit] as const] : []))),
    [windows],
  );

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

  // Sync mute & volume from model.transport onto the video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = model.transport.muted;
    video.volume = Math.max(0, Math.min(1, model.transport.volume));
  }, [videoRef, model.transport.muted, model.transport.volume]);

  // Wrap subtitle & headline drags lazily in one undo step (`drag.start` on first move, `drag.commit` on release)
  // so a plain press creates zero undo steps.
  const subDownRef = useRef(false);
  const subDraggedRef = useRef(false);
  const headDownRef = useRef(false);
  const headDraggedRef = useRef(false);

  useEffect(() => {
    if (!locked) return;
    if (subDraggedRef.current || headDraggedRef.current) {
      subDownRef.current = false;
      subDraggedRef.current = false;
      headDownRef.current = false;
      headDraggedRef.current = false;
      model.drag.cancel();
    }
  }, [locked, model.drag]);

  const handleVerticalPos = useCallback(
    (pos: number) => {
      if (locked) return;
      if (subDownRef.current && !subDraggedRef.current) {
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
      if (headDownRef.current && !headDraggedRef.current) {
        headDraggedRef.current = true;
        model.drag.start();
      }
      model.headline.set({ topPercent });
    },
    [model.drag, model.headline, locked],
  );

  const showPresenterTool = !locked && Boolean(model.presenter?.open) && Boolean(model.presenter?.given);

  const screen = (
    <div ref={screenRef} className="te-stage-screen" data-phone={phone ? "true" : undefined}>
      <SubtitleFonts />
      <video
        ref={videoRef}
        src={previewVideoUrl || undefined}
        className="te-stage-video"
        aria-label={model.name || "ตัวอย่างคลิป"}
        muted={model.transport.muted}
        playsInline
        onTimeUpdate={(event) => player.setTimeMs(event.currentTarget.currentTime * 1_000)}
        onPlay={() => player.setPlaying(true)}
        onPause={() => player.setPlaying(false)}
        onVolumeChange={(event) => player.onPreviewVideoVolumeChange(event.currentTarget)}
        onLoadedMetadata={player.syncPreviewVideoAudio}
        onError={player.onVideoError}
      />

      {effective.status !== "file_only" && previewVideoUrl ? (
        <div className="te-stage-layers" data-te-clip-layers="" aria-hidden="true">
          <StagedBrollPreview
            config={player.previewConfig}
            transition={player.brollTransitionDefault}
            timeMs={timeMs}
            playing={playing}
            spans={windows}
            edits={edits}
          />
          <LogoOverlayPreview
            value={effective.logo ?? undefined}
            asset={effective.logoFile.asset}
            visible={player.layerVisibility.logo}
          />
          <div
            className="te-stage-head-drag"
            data-locked={locked ? "true" : undefined}
            onPointerDownCapture={() => {
              if (locked) return;
              headDownRef.current = true;
              headDraggedRef.current = false;
            }}
            onPointerUpCapture={() => {
              const committed = headDraggedRef.current;
              headDownRef.current = false;
              headDraggedRef.current = false;
              if (committed) model.drag.commit();
            }}
            onPointerCancelCapture={() => {
              const cancelled = headDraggedRef.current;
              headDownRef.current = false;
              headDraggedRef.current = false;
              if (cancelled) model.drag.cancel();
            }}
          >
            <HeadlineHookPreview
              hook={effective.headline}
              totalDurationMs={effective.durationMs}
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
          {!locked && player.layerVisibility.subtitles ? (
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
            onPointerDownCapture={() => {
              if (locked) return;
              subDownRef.current = true;
              subDraggedRef.current = false;
            }}
            onPointerUpCapture={() => {
              const committed = subDraggedRef.current;
              subDownRef.current = false;
              subDraggedRef.current = false;
              if (committed) model.drag.commit();
            }}
            onPointerCancelCapture={() => {
              const cancelled = subDraggedRef.current;
              subDownRef.current = false;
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
              clipMs={effective.durationMs}
              dragScale={small}
            />
          </div>
        </div>
      ) : null}

      {showPresenterTool && model.presenter?.given ? (
        <div data-te-presenter-tool="">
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
