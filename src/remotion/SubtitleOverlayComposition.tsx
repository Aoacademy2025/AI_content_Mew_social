import { positionOpeningTitle } from "../lib/title-placement";
import { settleCaptions } from "../lib/overlay-caption-placement";
import React from "react";
import { AbsoluteFill, Audio, Freeze, Img, OffthreadVideo, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import { logoOverlayFrame } from "../lib/logo-overlay";
import { headlineHookEndFrame, headlineStartFrame } from "../lib/headline-hook";
import { bgmEnvelopeGainAt, normalizeAudioMix, speechSegments } from "../lib/background-music";
import { planStatCardsForCaptions } from "../lib/stat-cards";
import { effectiveSfxMode, getTransitionSfxDataUrl, planTransitionSfxCues } from "../lib/transition-sfx";
import type { SubtitleOverlayConfig, SubtitleStylePreset, SubtitleTextEffect } from "./types";
import { AnimatedSubtitle } from "./ShortVideoComposition";
import { HeadlineHookOverlay } from "./HeadlineHookOverlay";
import { StatCardOverlay } from "./StatCardOverlay";
import { StoryOverlayLayer } from "./StoryOverlayLayer";
import { normalizeStoryOverlays, planStoryOverlaySfxCues } from "../lib/story-overlays";
import {
  coordinateSubtitlePopups,
  normalizeFaceBoxes,
  type FaceBox,
} from "../lib/face-safe-placement";
import { setDynamicLoanwords } from "../lib/thai-loanwords";
import { rememberedPlan } from "./remembered-plan";
import { setDynamicCompounds } from "../lib/thai-compounds";

/**
 * Burns subtitles onto a pre-rendered video using the EXACT same subtitle
 * renderer (renderSubtitle + AnimatedSubtitle) as ShortVideoComposition,
 * so what users see in Render preview matches what gets burned in.
 */
export function SubtitleOverlayComposition({
  videoUrl,
  keywordPopups,
  headlineHook: requestedTitle,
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
  shotFaceZones,
  motionCards,
  presenterTurns,
  bgmFile,
  bgmVolume = 0.12,
  audioMix,
  logoOverlay,
  tailHoldFrames = 0,
  omitBaseVideo = false,
  fastBurnStaticCardFrames,
  thaiWordBreaks,
  look,
}: SubtitleOverlayConfig) {
  if (thaiWordBreaks) {
    setDynamicLoanwords(thaiWordBreaks.loanwords, thaiWordBreaks.denylist);
    setDynamicCompounds(thaiWordBreaks.compounds, thaiWordBreaks.denylist);
  }
  const currentFrame = useCurrentFrame();
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const resolvedStoryOverlays = rememberedPlan("stories", [storyOverlays, durationInFrames, fps], () => normalizeStoryOverlays(storyOverlays, (durationInFrames / fps) * 1000));
  const resolveFaceBoxesAtMs = (ms: number): readonly FaceBox[] | undefined => {
    if (!shotFaceZones?.length) return undefined;
    const hit = shotFaceZones.find((z) => ms >= z.startMs && ms < z.endMs);
    return hit?.faceBoxes?.length ? normalizeFaceBoxes(hit.faceBoxes) : undefined;
  };
  const resolvedFont = fontFamily || "'Kanit', 'Noto Sans Thai', sans-serif";
  const preset: SubtitleStylePreset = subtitleStylePreset ?? "stroke";
  const textEffect: SubtitleTextEffect = subtitleTextEffect ?? "pop";
  const accentColor = subtitleAccentColor ?? "#FFE500";
  const headlineHook = requestedTitle && (faceSafePlacement || requestedTitle.wholeClip)
    ? rememberedPlan("burn title", [requestedTitle, shotFaceZones, keywordPopups], () => positionOpeningTitle(requestedTitle, faceSafePlacement ? shotFaceZones : undefined, keywordPopups.length ? keywordPopups[0]?.topPercent : null))
    : requestedTitle;
  const hookStartFrame = headlineStartFrame(headlineHook, fps);
  const hookEndFrame = headlineHookEndFrame(headlineHook, fps, durationInFrames);
  // EP5 U7: the music was changed after creation. The base carries voice + the OLD music baked
  // together, so it is muted and the voice track is mixed with the new music instead.
  const mix = normalizeAudioMix(audioMix);
  // EP5 backlog #14: `durationInFrames` already includes the hold (buildV2BurnConfig adds it).
  // `baseDurationInFrames` is where the ORIGINAL video/captions end; freezing only kicks in past
  // it, so tailHoldFrames=0 (today's default) leaves every frame unfrozen — identical output.
  const baseDurationInFrames = Math.max(1, durationInFrames - tailHoldFrames);
  const lastFrame = Math.max(0, baseDurationInFrames - 1);

  const plannedStatCards = subtitleStatCards
    ? rememberedPlan("burn numbers", [keywordPopups, fps, look, hookEndFrame, baseDurationInFrames, faceSafePlacement, shotFaceZones, motionCards, presenterTurns, headlineHook, accentColor], () => planStatCardsForCaptions(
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
          totalDurationMs: (baseDurationInFrames / fps) * 1000,
          shots: faceSafePlacement ? shotFaceZones : undefined,
          motionCards,
          presenterTurns,
          titleTopPercent: headlineHook?.enabled ? headlineHook.topPercent : undefined,
          accentColor,
        },
      ))
    : [];

  const baseSfxCues = effectiveSfxMode(sfxMode) === "subtle"
    ? (sfxCues && sfxCues.length > 0
      ? sfxCues
      : planTransitionSfxCues({
          sfxMode: "subtle",
          hasOpeningHook: Boolean(headlineHook?.enabled && !hookStartFrame && hookEndFrame > 0),
          headlineStartMs: headlineHook?.enabled ? headlineHook.startMs : undefined,
          punchCueTimesSec: keywordPopups
            .filter((p) => p.isHighlight)
            .map((p) => p.start / fps),
          totalDurationSec: (hookStartFrame ? durationInFrames : baseDurationInFrames) / fps,
        }))
    : (sfxCues && sfxCues.length > 0 ? sfxCues : []);
  const storySfxCues = planStoryOverlaySfxCues(resolvedStoryOverlays, baseDurationInFrames / fps);
  const activeSfxCues = [...baseSfxCues, ...storySfxCues];
  const hookEndMs = headlineHook?.enabled && hookEndFrame > 0 ? (hookEndFrame / fps) * 1000 : 0;
  const coordinatedSubtitles = rememberedPlan("burn captions", [keywordPopups, fps, faceSafePlacement, shotFaceZones, headlineHook, hookEndFrame, resolvedStoryOverlays, motionCards, look], () => settleCaptions(coordinateSubtitlePopups({
    popups: keywordPopups,
    fps,
    faceSafePlacement: faceSafePlacement !== false,
    resolveFaceBoxesAtMs,
    headlineHook,
    hookEndFrame,
    storyOverlays: resolvedStoryOverlays,
  }), { fps, headlineHook, hookEndFrame, motionCards, look }));

  // HERO-150 fast-burn static master mode: render ONLY the requested resting subtitle card
  // (without logo/hook/stat layers) so Node can synthesize its 2D entrance/exit animation frames.
  const staticCardIndex =
    omitBaseVideo && fastBurnStaticCardFrames
      ? fastBurnStaticCardFrames[String(currentFrame)]
      : undefined;
  if (typeof staticCardIndex === "number") {
    const entry = coordinatedSubtitles[staticCardIndex];
    const capPreset = entry?.popup.stylePreset ?? preset;
    return (
      <AbsoluteFill style={{ backgroundColor: "transparent", fontFamily: resolvedFont, overflow: "hidden" }}>
        {entry && (
          <AnimatedSubtitle
            popup={entry.popup}
            preset={capPreset}
            resolvedFont={resolvedFont}
            captionDurFrames={entry.dur}
            textEffect={textEffect}
            accentColor={accentColor}
            shadow={subtitleShadow}
            outline={subtitleOutline}
            outlineSize={subtitleOutlineSize}
            highlightKeywords={subtitleHighlightKeywords}
            sequenceStartFrame={entry.visibleStart}
            staticResting
            look={look}
          />
        )}
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill style={{ backgroundColor: omitBaseVideo ? "transparent" : "#000", fontFamily: resolvedFont, overflow: "hidden" }}>

      {/* Background video — plays WITH its original audio (TTS / voice), unless the music
          was changed (then its baked mix is replaced by `mix` below; the new music is outside
          the Freeze, so it keeps playing through the tail hold). Past baseDurationInFrames (the
          tail hold), it freezes on the last frame instead of going black/ending early.
          Skipped when `omitBaseVideo === true` (fast burn composites RGBA PNGs over base MP4 via ffmpeg). */}
      {!omitBaseVideo && (
        <Freeze frame={lastFrame} active={(f) => f >= baseDurationInFrames}>
          <OffthreadVideo
            src={videoUrl}
            muted={mix ? true : undefined}
            style={{ position: "absolute", top: 0, left: 0, width, height, objectFit: "cover" }}
          />
        </Freeze>
      )}

      {!omitBaseVideo && (mix ? (
        <>
          <Audio src={mix.voiceFile} volume={mix.voiceVolume} />
          {/* "extend": the volume callback gets the absolute frame across loops, so the duck
              envelope + end fade-out stay on the timeline's clock after the track wraps. */}
          {mix.bgmFile && (() => {
            const totalDurationMs = (durationInFrames / fps) * 1_000;
            return (
              <Audio
                src={mix.bgmFile}
                loop
                loopVolumeCurveBehavior="extend"
                volume={(frame) => bgmEnvelopeGainAt((frame / fps) * 1_000, totalDurationMs, {
                  volume: mix.bgmVolume,
                  ducking: Boolean(mix.ducking && mix.duckSegments?.length),
                  segments: mix.duckSegments,
                })}
              />
            );
          })()}
        </>
      ) : (
        /* Background music — mixed in here so the avatar path (whose composite has
           voice only) still gets BGM in the final burned video, with automatic speech
           ducking + smooth 250ms fade-in & 650ms fade-out. */
        bgmFile && (() => {
          const totalDurationMs = (durationInFrames / fps) * 1_000;
          const autoDuckSegments = speechSegments({
            captions: keywordPopups.map((p) => ({
              startMs: (p.start / fps) * 1_000,
              endMs: (p.end / fps) * 1_000,
            })),
          });
          return (
            <Audio
              src={bgmFile}
              loop
              loopVolumeCurveBehavior="extend"
              volume={(frame) => bgmEnvelopeGainAt((frame / fps) * 1_000, totalDurationMs, {
                volume: bgmVolume ?? 0.12,
                ducking: autoDuckSegments.length > 0,
                segments: autoDuckSegments,
              })}
            />
          );
        })()
      ))}

      {/* EP5/S2 #3: Subtle transition sound effects (-18 dB) */}
      {!omitBaseVideo && activeSfxCues.map((cue, idx) => {
        const fromFrame = Math.max(0, Math.round(cue.timeSec * fps));
        const durFrames = Math.max(1, Math.round(cue.durationSec * fps));
        return (
          <Sequence key={`sfx-${idx}-${fromFrame}`} from={fromFrame} durationInFrames={durFrames} layout="none">
            <Audio src={getTransitionSfxDataUrl(cue.kind)} volume={cue.volumeLinear} />
          </Sequence>
        );
      })}

      {logoOverlay && (() => {
        const box = logoOverlayFrame({
          position: logoOverlay.position,
          sizePct: logoOverlay.sizePct,
          intrinsic: { width: logoOverlay.intrinsicWidth, height: logoOverlay.intrinsicHeight },
          frameWidth: width,
          frameHeight: height,
        });
        return (
          <Img
            data-logo-overlay="true"
            src={logoOverlay.src}
            style={{ position: "absolute", ...box, objectFit: "contain", opacity: logoOverlay.opacity }}
          />
        );
      })()}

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

      {/* Subtitles — use the same coordinated Sequence + AnimatedSubtitle as ShortVideoComposition */}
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
    </AbsoluteFill>
  );
}
