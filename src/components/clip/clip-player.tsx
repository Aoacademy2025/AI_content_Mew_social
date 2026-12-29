"use client";

/**
 * The clip with everything that will be in its file. The layers are those of the editor's preview, so this picture, the
 * editor and the file agree. They only show here: nothing on them can be dragged.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HeadlineHookPreview } from "@/app/(dashboard)/video-editor/_v2/HeadlineHookPreview";
import { LogoOverlayPreview } from "@/app/(dashboard)/video-editor/_v2/LogoOverlayPreview";
import { StagedBrollPreview } from "@/app/(dashboard)/video-editor/_v2/StagedBrollPreview";
import { StatCardPreview } from "@/app/(dashboard)/video-editor/_v2/StatCardPreview";
import { V2CaptionOverlay } from "@/app/(dashboard)/video-editor/_v2/V2CaptionOverlay";
import type { V2Caption } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { headlineClipMs } from "@/lib/headline-hook";
import { useClipsMayPlay } from "@/components/create/use-calm";
import { SubtitleFonts } from "@/components/subtitle-fonts";
import type { ClipPlayerProps } from "./clip-props";
import "./clip.css";

const fixed = () => {};
/** The air around the words in their box does not shrink with the clip: in a smaller one they are drawn at this width. */
const WORDS_DRAWN_AT_PX = 340;
const NO_WORDS: V2Caption[] = [];

export function ClipPlayer({ session, autoPlay, children }: ClipPlayerProps) {
  const { player, windows, shown, look } = session;
  const { videoRef, previewVideoUrl, previewMuted, togglePreviewMute, timeMs, playing } = player;
  const edits = useMemo(() => new Map(windows.flatMap(({ index, edit }) => edit ? [[index, edit] as const] : [])), [windows]);

  const film = useRef<HTMLDivElement>(null);
  /** How much smaller than that the clip is. */
  const [small, setSmall] = useState(1);
  useLayoutEffect(() => {
    const box = film.current!;
    const watch = new ResizeObserver(() => setSmall(Math.min(1, box.clientWidth / WORDS_DRAWN_AT_PX || 1)));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);

  const mayStart = useClipsMayPlay();
  /** Whose choice the sound is: ours until it was seen to be off, then that of the person. */
  const sound = useRef<"untouched" | "switched off" | "theirs">("untouched");
  /** The clip that was started: with new pictures in it, it is another one. */
  const started = useRef("");
  useEffect(() => {
    if (!autoPlay || !previewVideoUrl) return;
    if (!previewMuted && sound.current !== "theirs") {
      if (sound.current === "untouched") togglePreviewMute();
      sound.current = "switched off";
      return;
    }
    sound.current = "theirs";
    if (started.current === previewVideoUrl) return;
    started.current = previewVideoUrl;
    const video = videoRef.current;
    if (!video || !mayStart) return;
    // A browser starts a clip by itself only without sound.
    if (previewMuted) video.muted = true;
    void video.play().catch(() => {});
  }, [autoPlay, mayStart, previewMuted, previewVideoUrl, togglePreviewMute, videoRef]);

  const titleClipMs = headlineClipMs(session.headline, session.durationMs, session.tailHoldMs);
  return (
    <div className="cl-film" ref={film}>
      <SubtitleFonts />
      <video
        ref={videoRef}
        src={previewVideoUrl || undefined}
        aria-label={session.name || undefined}
        playsInline
        loop={autoPlay}
        onTimeUpdate={(event) => player.setTimeMs(event.currentTarget.currentTime * 1_000)}
        onPlay={() => player.setPlaying(true)}
        onPause={() => player.setPlaying(false)}
        onVolumeChange={(event) => player.onPreviewVideoVolumeChange(event.currentTarget)}
        onLoadedMetadata={player.syncPreviewVideoAudio}
        onError={player.onVideoError}
      />
      {/* The last file has all of it in its picture already. */}
      {session.status !== "file_only" && previewVideoUrl && (
        <div className="cl-layers" aria-hidden="true">
          <StagedBrollPreview presenter={player.stagedPresenter}
            config={player.previewConfig} transition={player.brollTransitionDefault}
            timeMs={timeMs} playing={playing} spans={windows} edits={edits} videoRef={videoRef}
          />
          <LogoOverlayPreview value={session.logo ?? undefined} asset={session.logoFile.asset} visible={player.layerVisibility.logo} />
          <HeadlineHookPreview
            hook={session.headline} totalDurationMs={titleClipMs} videoRef={videoRef} playing={playing} onTopPercent={fixed}
          />
          <StatCardPreview cards={player.plannedStatCards} videoRef={videoRef} timeMs={timeMs} playing={playing} fontFamily={look.fontFamily} />
          <div className="cl-subs" style={small < 1 ? { width: `${100 / small}%`, height: `${100 / small}%`, transform: `scale(${small})` } : undefined}>
            <V2CaptionOverlay
              captions={player.layerVisibility.subtitles ? shown.captions : NO_WORDS} overrides={shown.overrides} cfg={look}
              videoRef={videoRef} playing={playing} onVerticalPos={fixed} suppressUntilMs={player.subtitleSuppressionEndMs}
              statCards={player.plannedStatCards} headlineHook={session.headline} motionCards={player.motionCards} words={player.words}
              clipMs={titleClipMs}
            />
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
