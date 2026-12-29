"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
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

const NO_WORDS: V2Caption[] = [];
const noop = () => {};

export function ClipStage({ model, session, phone }: ClipStageProps) {
  const previewDone = !phone ? (model.commandPreview.shown?.done ?? null) : null;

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

  // Sync mute & volume from model.transport onto the video element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = model.transport.muted;
    video.volume = Math.max(0, Math.min(1, model.transport.volume));
  }, [videoRef, model.transport.muted, model.transport.volume]);

  // Wrap subtitle drag in one undo step (`drag.start` / `drag.commit`)
  const draggingSubRef = useRef(false);
  const handleVerticalPos = useCallback(
    (pos: number) => {
      if (phone || previewDone) return;
      model.subtitle.set({ verticalPos: pos });
    },
    [model.subtitle, phone, previewDone],
  );

  const handleHeadlineTop = useCallback(
    (topPercent: number) => {
      if (phone || previewDone) return;
      model.headline.set({ topPercent });
    },
    [model.headline, phone, previewDone],
  );

  const showPresenterTool = !phone && !previewDone && Boolean(model.presenter?.open) && Boolean(model.presenter?.given);

  const screen = (
    <div className="te-stage-screen" data-phone={phone ? "true" : undefined}>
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
          <HeadlineHookPreview
            hook={effective.headline}
            totalDurationMs={effective.durationMs}
            videoRef={videoRef}
            playing={playing}
            onTopPercent={phone || previewDone ? noop : handleHeadlineTop}
          />
          <StatCardPreview
            cards={player.plannedStatCards}
            videoRef={videoRef}
            timeMs={timeMs}
            playing={playing}
            fontFamily={look.fontFamily}
          />
          {!phone && !previewDone && player.layerVisibility.subtitles ? (
            <div className="te-stage-sub-guide" style={{ top: `${look.verticalPos}%` }} />
          ) : null}
          <div
            className="te-stage-sub-drag"
            onPointerDownCapture={() => {
              if (phone || previewDone) return;
              draggingSubRef.current = true;
              model.drag.start();
            }}
            onPointerUpCapture={() => {
              if (!draggingSubRef.current) return;
              draggingSubRef.current = false;
              model.drag.commit();
            }}
            onPointerCancelCapture={() => {
              if (!draggingSubRef.current) return;
              draggingSubRef.current = false;
              model.drag.cancel();
            }}
          >
            <V2CaptionOverlay
              captions={player.layerVisibility.subtitles ? shown.captions : NO_WORDS}
              overrides={shown.overrides}
              cfg={look}
              videoRef={videoRef}
              playing={playing}
              onVerticalPos={phone || previewDone ? noop : handleVerticalPos}
              suppressUntilMs={player.subtitleSuppressionEndMs}
              statCards={player.plannedStatCards}
              headlineHook={effective.headline}
              motionCards={player.motionCards}
              words={player.words}
              clipMs={effective.durationMs}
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
