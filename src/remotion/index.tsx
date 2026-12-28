import "./render-fonts.css";
import { withRenderFonts } from "./webfont-gate";
import { headlineHookFontCssFamily, resolvedTitleFont } from "../lib/headline-hook";
import { CAPTION_STYLES, DEFAULT_CAPTION_STYLE } from "./captionStyles";
import React from "react";
import { Composition, registerRoot } from "remotion";
import { getVideoMetadata } from "@remotion/media-utils";
import { VideoComposition } from "./VideoComposition";
import { AvatarComposition } from "./AvatarComposition";
import { ShortVideoComposition } from "./ShortVideoComposition";
import { SubtitleOverlayComposition } from "./SubtitleOverlayComposition";
import type { VideoCompositionProps, ShortVideoConfig, SubtitleOverlayConfig } from "./types";
import type { AvatarCompositionProps } from "./AvatarComposition";

const DEFAULT_FPS = 30;
const DEFAULT_DURATION_FRAMES = 1800; // 60s
const TAIL_BUFFER_S = 1; // extra 1s so avatar finishes lip-sync

// Remotion 4.x Composition requires <Schema, Props> — cast to bypass Zod schema requirement
type AnyFC = React.ComponentType<Record<string, unknown>>;

function overlayFonts({ fontFamily, headlineHook }: ShortVideoConfig | SubtitleOverlayConfig) {
  return [
    fontFamily || "Kanit", "Noto Sans Thai",
    headlineHook?.enabled ? headlineHookFontCssFamily(resolvedTitleFont(headlineHook)) : null,
  ];
}

/** A preview still draws both steps of an export in one: the pictures, and the burn over them. */
function ShortVideoWithBurn({ burn, ...base }: ShortVideoConfig) {
  return <><ShortVideoComposition {...base} />{burn && <SubtitleOverlayComposition {...burn} omitBaseVideo />}</>;
}

const ShortVideo = withRenderFonts(ShortVideoWithBurn, props => [
  ...overlayFonts(props),
  ...(props.burn ? overlayFonts(props.burn) : []),
  "Kanit",
  ...props.bgVideos.map(clip => clip.motionTemplate?.brandCi?.fontFamily),
  props.bgVideos.some(clip => clip.motionTemplate || clip.src?.startsWith("motion://")) ? "JetBrains Mono" : null,
]);
const Burn = withRenderFonts(SubtitleOverlayComposition, overlayFonts);
const Video = withRenderFonts(VideoComposition, () => ["Sarabun", "Noto Sans Thai"]);
const Avatar = withRenderFonts(AvatarComposition, props => [
  props.customCaptionStyle?.fontFamily ?? CAPTION_STYLES[props.captionStyleId ?? DEFAULT_CAPTION_STYLE]?.fontFamily,
  "Sarabun",
]);

const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="VideoComposition"
        component={Video as unknown as AnyFC}
        durationInFrames={DEFAULT_DURATION_FRAMES}
        fps={DEFAULT_FPS}
        width={1080}
        height={1920}
        defaultProps={
          {
            scenes: [],
            audioUrl: null,
          } as VideoCompositionProps as unknown as Record<string, unknown>
        }
      />
      <Composition
        id="AvatarComposition"
        component={Avatar as unknown as AnyFC}
        durationInFrames={DEFAULT_DURATION_FRAMES}
        fps={DEFAULT_FPS}
        width={1080}
        height={1920}
        calculateMetadata={async ({ props }) => {
          const url = (props as unknown as AvatarCompositionProps).avatarVideoUrl;
          if (!url) return {};
          try {
            const meta = await getVideoMetadata(url);
            const frames = Math.ceil((meta.durationInSeconds + TAIL_BUFFER_S) * DEFAULT_FPS);
            return { durationInFrames: Math.max(frames, DEFAULT_FPS) };
          } catch {
            return {};
          }
        }}
        defaultProps={
          {
            avatarVideoUrl: "",
            captions: [],
            captionStyleId: "tiktok",
          } as AvatarCompositionProps as unknown as Record<string, unknown>
        }
      />
      <Composition
        id="ShortVideoComposition"
        component={ShortVideo as unknown as AnyFC}
        durationInFrames={DEFAULT_DURATION_FRAMES}
        fps={DEFAULT_FPS}
        width={1080}
        height={1920}
        defaultProps={
          {
            bgVideos: [],
            keywordPopups: [],
            voiceFile: "",
            voiceVolume: 1,
            durationInFrames: DEFAULT_DURATION_FRAMES,
          } as ShortVideoConfig as unknown as Record<string, unknown>
        }
      />
      <Composition
        id="SubtitleOverlayComposition"
        component={Burn as unknown as AnyFC}
        durationInFrames={DEFAULT_DURATION_FRAMES}
        fps={DEFAULT_FPS}
        width={1080}
        height={1920}
        calculateMetadata={async ({ props }) => {
          const cfg = props as unknown as SubtitleOverlayConfig;
          if (cfg.omitBaseVideo && cfg.durationInFrames > 0) {
            return { durationInFrames: Math.round(cfg.durationInFrames) };
          }
          const url = cfg.videoUrl;
          if (!url) return {};
          try {
            const meta = await getVideoMetadata(url);
            const frames = Math.ceil(meta.durationInSeconds * DEFAULT_FPS);
            return { durationInFrames: Math.max(frames, DEFAULT_FPS) };
          } catch {
            return {};
          }
        }}
        defaultProps={
          {
            videoUrl: "",
            keywordPopups: [],
            durationInFrames: DEFAULT_DURATION_FRAMES,
          } as SubtitleOverlayConfig as unknown as Record<string, unknown>
        }
      />
    </>
  );
};

registerRoot(RemotionRoot);
