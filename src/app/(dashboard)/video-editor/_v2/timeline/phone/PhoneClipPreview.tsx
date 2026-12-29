"use client";

/**
 * Phone clip preview built directly on the real preview components used by `PostPhaseMobile.tsx`
 * (`StagedBrollPreview`, `LogoOverlayPreview`, `HeadlineHookPreview`, `StatCardPreview`,
 * `V2CaptionOverlay`, `AvatarAdjustOverlay`, `SubtitleFonts`) — no copied renderers.
 *
 * Implements `ClipStageProps` so `PhoneEditor` can receive either this component (task 8a) or the
 * shared `ClipStage` (task 8b) through `parts.ClipStage`.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SubtitleFonts } from "@/components/subtitle-fonts";
import { AvatarAdjustOverlay } from "../../AvatarAdjustOverlay";
import { HeadlineHookPreview } from "../../HeadlineHookPreview";
import { LogoOverlayPreview } from "../../LogoOverlayPreview";
import { StagedBrollPreview } from "../../StagedBrollPreview";
import { StatCardPreview } from "../../StatCardPreview";
import { V2CaptionOverlay } from "../../V2CaptionOverlay";
import type { V2Caption } from "../../subtitle-style";
import type { ClipStageProps } from "../types";

const NO_CAPTIONS: V2Caption[] = [];
/** Minimum virtual width for subtitle rendering so 1080px typography scales smoothly into small phone frames. */
const SUBS_SCALE_BASE_PX = 340;
const noop = () => {};

export function PhoneClipPreview({ model, session }: ClipStageProps) {
  const { player, windows, shown, look } = session;
  const { videoRef, previewVideoUrl, timeMs, playing } = player;

  const edits = useMemo(
    () => new Map(windows.flatMap(({ index, edit }) => (edit ? [[index, edit] as const] : []))),
    [windows],
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const [subScale, setSubScale] = useState(1);

  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => setSubScale(Math.min(1, node.clientWidth / SUBS_SCALE_BASE_PX || 1));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const handleSubtitlePos = useCallback(
    (pos: number) => {
      model.subtitle.set({ verticalPos: pos });
    },
    [model.subtitle],
  );

  const presenter = model.presenter;
  const adjustingPresenter = Boolean(presenter?.open && presenter.given);

  return (
    <div ref={stageRef} className="te-ph-clip-screen">
      <SubtitleFonts />
      <video
        ref={videoRef}
        src={previewVideoUrl || undefined}
        aria-label={model.name || "วิดีโอตัวอย่าง"}
        playsInline
        muted={model.transport.muted}
        onTimeUpdate={(event) => player.setTimeMs(event.currentTarget.currentTime * 1_000)}
        onPlay={() => player.setPlaying(true)}
        onPause={() => player.setPlaying(false)}
        onVolumeChange={(event) => player.onPreviewVideoVolumeChange(event.currentTarget)}
        onLoadedMetadata={player.syncPreviewVideoAudio}
        onError={player.onVideoError}
      />
      {session.status !== "file_only" && previewVideoUrl && !adjustingPresenter && (
        <div className="te-ph-clip-layers" aria-hidden="true">
          <StagedBrollPreview
            config={player.previewConfig}
            transition={player.brollTransitionDefault}
            timeMs={timeMs}
            playing={playing}
            spans={windows}
            edits={edits}
          />
          <LogoOverlayPreview
            value={session.logo ?? undefined}
            asset={session.logoFile.asset}
            visible={player.layerVisibility.logo}
          />
          <HeadlineHookPreview
            hook={session.headline}
            totalDurationMs={session.durationMs}
            videoRef={videoRef}
            playing={playing}
            onTopPercent={noop}
          />
          <StatCardPreview
            cards={player.plannedStatCards}
            videoRef={videoRef}
            timeMs={timeMs}
            playing={playing}
            fontFamily={look.fontFamily}
          />
          <div
            className="te-ph-clip-subs"
            style={
              subScale < 1
                ? { width: `${100 / subScale}%`, height: `${100 / subScale}%`, transform: `scale(${subScale})` }
                : undefined
            }
          >
            <V2CaptionOverlay
              captions={player.layerVisibility.subtitles ? shown.captions : NO_CAPTIONS}
              overrides={shown.overrides}
              cfg={look}
              videoRef={videoRef}
              playing={playing}
              onVerticalPos={handleSubtitlePos}
              suppressUntilMs={player.subtitleSuppressionEndMs}
              statCards={player.plannedStatCards}
              headlineHook={session.headline}
              motionCards={player.motionCards}
              words={player.words}
              clipMs={session.durationMs}
            />
          </div>
        </div>
      )}
      {adjustingPresenter && presenter?.given && (
        <AvatarAdjustOverlay
          {...presenter.given}
          onClose={presenter.close}
          onDone={(url) => presenter.placed(url, true)}
        />
      )}
    </div>
  );
}
