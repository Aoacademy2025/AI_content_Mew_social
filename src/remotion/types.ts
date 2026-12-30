import type { SubtitleAudioMix } from "../lib/background-music";
import type { Look } from "../lib/look";
import type { LogoPosition } from "../lib/logo-overlay";
import type { HeadlineHookConfig } from "../lib/headline-hook";
import type { BrollFit, BrollTransition, PictureMovement } from "../lib/broll-window-style";
import type { SfxMode, TransitionSfxCue } from "../lib/transition-sfx";
import type { MotionTemplateConfig } from "../lib/motion-broll-catalog";
import type { FaceBox } from "../lib/face-safe-placement";
import type { StoryOverlayItem } from "../lib/story-overlays";
import type { CardNeighbours } from "../lib/motion-session";
import type { CaptionTrackItem, CardDip, OverlayMotionCard } from "../lib/motion-visible-copy";

export type SceneEffect =
  | "zoom-in" | "zoom-out"
  | "pan-left" | "pan-right" | "pan-up" | "pan-down"
  | "ken-burns" | "ken-burns-2" | "ken-burns-3"
  | "diagonal-tl" | "diagonal-br"
  | "fade-in" | "pulse";

export interface SceneData {
  imageUrl: string | null;
  caption: string;     // Thai text from mapping
  time: string;        // e.g. "0-15" or "15-30"
  sceneTitle: string;
  effect?: SceneEffect;
}

/** Whisper segment — precise start/end in seconds */
export interface CaptionSegment {
  start: number;
  end: number;
  text: string;
}

export interface VideoCompositionProps {
  scenes: SceneData[];
  audioUrl?: string | null;
  /** If provided, overrides scene.mapping timing with Whisper-accurate timestamps */
  captionSegments?: CaptionSegment[] | null;
  /** Hide scene title label (used when rendering BG video for HeyGen) */
  hideTitle?: boolean;
  fps?: number;
  /** Show HERO watermark overlay (FREE-tier renders only) */
  watermark?: boolean;
}

// ── Short Video types ──────────────────────────────────────────────────────

export type MotionEdge = { src: string; frame: number; ungraded: boolean };
export type MotionBackdrop = {
  before: MotionEdge;
  after: MotionEdge;
  /** Absolute source frame for the first frame of this insert, only for continuous presenter video. */
  presenterStartFrame?: number;
};

export interface BrollVideo extends PictureMovement {
  /** Render-only. Reconstructed from successfully sampled visible neighbors. */
  motionBackdrop?: MotionBackdrop;
  src: string;         // absolute URL, /renders/xxx.mp4, or motion://<templateId>
  start: number;       // timeline position: seconds from video start
  end: number;         // timeline position: seconds from video start
  /** Explicit scene visibility. undefined = legacy/default visible; false = render neutral BG. */
  brollEnabled?: boolean;
  sourceIndex?: number; // originating semantic window ordinal
  clipOffset?: number; // where inside the source clip to start playing (seconds, default 0)
  clipDuration?: number; // actual source clip duration in seconds (for Loop)
  /** Continuous uploaded presenter media: source time must equal timeline time. */
  timelineAligned?: boolean;
  /** Uploaded still converted to a motion clip: repeat this image inside its selected window. */
  stillImage?: boolean;
  /** EP5 #11: how this window ends. Absent = the config's `brollTransition`, else "dissolve". */
  transition?: BrollTransition;
  /** U3: "contain" letterboxes the whole picture over a blurred copy. Absent = "cover". */
  fit?: BrollFit;
  /** Theme-locked procedural Motion / Canvas / HyperFrames scene template for this window. */
  motionTemplate?: MotionTemplateConfig;
  keyword?: string;
  title?: string;
  query?: string;
  /** Asset provenance survives into the post-render editor. Scene Reroll uses
   *  this server-authored value to distinguish an existing AI Visual Beat from
   *  Stock/Upload without inspecting filenames or accepting browser claims. */
  provider?: "pexels" | "pixabay" | "unsplash" | "kie-ai" | "runpod" | "wikimedia" | "flickr" | "nasa" | "met" | "motion" | "upload";
  contentProfile?: string;
  selectionReason?: string;
  relevanceScore?: number;
  /** HERO-173: this still was rendered as that many shots of one picture. Read by the
   *  daily clip audit only; playback does not use it. */
  stillShotCount?: number;
  /** Story Director: preserve and play native clip audio (speech Q&A, cheers, hugs) while auto-ducking BGM. */
  keepClipAudio?: boolean;
  /** Linear gain for native clip audio when `keepClipAudio` is true (0..1.5, default 1.0). */
  clipAudioVolume?: number;
  /** Playback rate for speed ramps (`0.55` smooth slow-mo peak action, `1.0` normal). */
  playbackRate?: number;
  /** Freeze the frame for the last N frames of this segment (e.g. `hero-freeze-card` shutter hold). */
  freezeAtEndFrames?: number;
  /** Detected or specified normalized face bounding boxes (0..1) in this shot for face-safe caption/sticker placement. */
  faceBoxes?: FaceBox[];
}

export type SubtitleStylePreset =
  | "stroke"        // classic thick black stroke (default)
  | "plain"         // no stroke, no shadow
  | "shadow"        // drop shadow only
  | "box"           // semi-transparent dark box behind text
  | "box-rounded"   // rounded pill box
  | "glow"          // color glow, no stroke
  | "outline-only"  // thin clean outline, no fill shadow
  | "neon-green"    // neon green glow
  | "neon-red"      // neon red glow
  | "neon-blue"     // neon electric blue glow
  | "bold-shadow"   // ultra bold + heavy drop shadow
  | "karaoke-box"   // word highlight in dark pill
  | "pop-outline"   // fill color + contrasting outline
  | "pastel"        // soft pastel pink
  | "classic-yellow"// yellow text + black stroke (Hormozi-style)
  | "hormozi"       // cream italic + dark rim and red shadow
  | "beast"         // white + orange stroke
  | "box-white"     // white box bg
  | "box-yellow"    // yellow box bg
  | "retro"         // retro orange/red gradient text
  | "sharp-outline" // clean white + thick colored outline
  | "news"          // white on dark banner
  | "karaoke"       // word-by-word highlight (legacy — use SubtitleTextEffect)
  | "typewriter";   // character-by-character reveal (legacy — use SubtitleTextEffect)

export type SubtitleTextEffect =
  | "pop"        // scale bounce (default)
  | "bounce"     // overshoot spring bounce
  | "fade"       // fade in/out only, no scale
  | "quick"      // ultra-fast snap in
  | "glow-pulse" // animated glow pulse
  | "slide"      // slide up from below
  | "flip"       // perspective Y-axis flip in
  | "highlight"  // highlight bar sweeps behind text
  | "karaoke"    // word-by-word highlight
  | "typewriter"; // character-by-character reveal

export interface PopupWordTiming {
  word: string;
  /** Timeline-absolute start frame. */
  startFrame: number;
  /** Timeline-absolute end frame. */
  endFrame: number;
}

export interface KeywordPopupItem {
  text: string;
  start: number;       // frame number
  end: number;         // frame number
  color: string;       // #FFFFFF | #FFD700 | #FF4444
  accentColor?: string; // highlight color for karaoke effect
  size: number;        // 85 | 95 | 110
  isHighlight: boolean;
  topPercent?: number; // default 38
  stylePreset?: SubtitleStylePreset;
  fontWeight?: number; // 300–900, default 900
  tag?: "hook" | "body" | "cta";
  /** Optional real word-level frame timings for frame-accurate Karaoke/Highlight sync. */
  words?: PopupWordTiming[];
  /** True when the preceding popup ends within <=2 frames (suppresses fade-in blink). */
  contiguousPrev?: boolean;
  /** True when the next popup starts within <=2 frames (suppresses fade-out blink). */
  contiguousNext?: boolean;
  /** Place in a list the script announces (1 to 7). Drawn beside the words, never part of them. */
  pointNumber?: number;
  /** `text` without the line break that was put in for display. Absent = there is none. */
  source?: string;
}

export interface ThaiWordBreakOverrides {
  loanwords: string[];
  compounds: string[];
  denylist: string[];
}

export interface SubtitleOverlayConfig {
  videoUrl: string;
  keywordPopups: KeywordPopupItem[];
  /** Look of the captions, karaoke and number cards. Absent = saved before the number existed. */
  look?: Look;
  durationInFrames: number;
  /** DB-backed dynamic Thai loanwords/compounds/denylist hydrated before render so
   *  Chromium line-breaking matches MCP worker and Editor V2 (fail-open to static seeds). */
  thaiWordBreaks?: ThaiWordBreakOverrides;
  /** EP5 backlog #14: hold the last frame for this many extra frames after
   *  `durationInFrames - tailHoldFrames` (0/absent = today's behaviour exactly — the video
   *  plays to its own end and stops there, no freeze). Already folded into `durationInFrames`
   *  by `buildV2BurnConfig`; subtitles never show in this window because their own timing
   *  never extends past the original (pre-hold) duration. */
  tailHoldFrames?: number;
  headlineHook?: HeadlineHookConfig | null;
  /** Legacy still-request flag. All bundled compositions now wait for local fonts. */
  awaitWebfonts?: boolean;
  /** Fast subtitle burn (`burn-overlay-compositor.ts`): render only transparent RGBA overlay
   *  layers (logo, headlineHook, statCards, subtitles) without mounting `<OffthreadVideo>` or
   *  `<Audio>`, so FFmpeg composites sparse PNG frames over the base MP4 in a single pass. */
  omitBaseVideo?: boolean;
  /** Internal fast-burn optimization (`burn-overlay-compositor.ts`, HERO-150): maps a
   *  timeline frame number (stringified key) to a `coordinatedSubtitles` index to render in
   *  its static resting state (scale=1, translateY=-50%, opacity=1, without logo/hook/stat
   *  layers) so 2D affine+opacity animation frames are synthesized in Node from 1 Chromium
   *  render per card instead of 14–17. Never set by legacy `renderMedia` or preview stills. */
  fastBurnStaticCardFrames?: Record<string, number>;
  fontFamily?: string;
  subtitleStylePreset?: SubtitleStylePreset;
  subtitleTextEffect?: SubtitleTextEffect;
  subtitleAccentColor?: string;
  subtitleShadow?: boolean;
  subtitleOutline?: boolean;
  subtitleOutlineSize?: number;
  subtitleHighlightKeywords?: boolean;
  subtitleStatCards?: boolean;
  sfxMode?: SfxMode;
  sfxCues?: TransitionSfxCue[];
  /** Story Director: transparent overlays rendered over real footage (`hero-freeze-card`, `chapter-pill`, `checklist-pop`, `countdown`, `callout-sticker`, `blooper-end`). */
  storyOverlays?: StoryOverlayItem[];
  /** Story Director: automatically shift captions & callout stickers away from detected `faceBoxes`. */
  faceSafePlacement?: boolean;
  /** Per-shot face boxes carried from base preview into burn/export (`startMs..endMs`). */
  shotFaceZones?: Array<{ startMs: number; endMs: number; faceBoxes: FaceBox[] }>;
  /** Motion cards baked into the base video, with the texts they show (`overlayMotionCards`).
   *  A caption is not drawn while its words can be read on one of them. Absent = always drawn. */
  motionCards?: OverlayMotionCard[];
  /** When a presenter is on screen, whose face no number card may cover. */
  presenterTurns?: { startMs: number; endMs: number }[];
  /** Dual Social Export: also mux a companion `_tiktok-nobgm.mp4` (`-c:v copy`, voice + clip audio + SFX at -14 LUFS, no BGM). */
  dualTikTokExport?: boolean;
  bgmFile?: string;
  bgmVolume?: number;
  /** Optional pre-computed speech spans (ms) for automatic BGM speech ducking on base renders. */
  bgmDuckSegments?: Array<{ startMs: number; endMs: number }>;
  /** EP5 U7: the music was changed after creation. The base video is muted and the voice track
   *  is re-mixed with the new music (optionally ducked). Absent = today's audio, untouched. */
  audioMix?: SubtitleAudioMix;
  logoOverlay?: {
    src: string;
    position: LogoPosition;
    sizePct: number;
    opacity: number;
    intrinsicWidth: number;
    intrinsicHeight: number;
  };
}

export interface ShortVideoConfig {
  bgVideos: BrollVideo[];
  /** HERO-42: painted behind the subtitles when the video has no B-roll at all.
   *  Absent for every other source, leaving the composition's black backdrop. */
  backgroundColors?: string[];
  /** Number of semantic B-roll windows requested before asset-pool reuse/splitting. */
  requestedBrollWindowCount?: number;
  /** HERO-156: Explicit AutoMix/Stock shot pacing target window (`2.5–4.5s/shot`) carried from
   *  generate-config into render preflight so gap repairs and fallback splits stay inside the
   *  target window while leaving presenter cutaways, MotionBrollScene beats, and user edits untouched. */
  brollPacingWindow?: { minSec: number; maxSec: number };
  /** EP5 #11 project default for every window without its own `transition`. Absent = "dissolve". */
  brollTransition?: BrollTransition;
  keywordPopups: KeywordPopupItem[];
  /** What the captions of the finished clip will say. The base video has no captions of its
   *  own; an illustration card leaves its words to them. Absent = the card keeps its text. */
  captionTrack?: CaptionTrackItem[];
  /** The cards around the only one of this config, when a card is rendered on its own. */
  cardNeighbours?: CardNeighbours;
  /** How this one card meets the drawn cards next to it, when it is rendered on its own. */
  cardDip?: CardDip;
  headlineHook?: HeadlineHookConfig | null;
  /** A preview still only: the export's burn, drawn over these pictures. */
  burn?: SubtitleOverlayConfig;
  voiceFile: string;
  voiceVolume: number;
  bgmFile?: string;
  bgmVolume?: number;
  /** Optional pre-computed speech spans (ms) for automatic BGM speech ducking on base renders. */
  bgmDuckSegments?: Array<{ startMs: number; endMs: number }>;
  flashFrames?: number[];
  durationInFrames: number;
  fontFamily?: string;
  subtitleStylePreset?: SubtitleStylePreset;
  subtitleTextEffect?: SubtitleTextEffect;
  subtitleAccentColor?: string;
  subtitleShadow?: boolean;
  subtitleOutline?: boolean;
  subtitleOutlineSize?: number;
  /** As in `SubtitleOverlayConfig`. */
  look?: Look;
  subtitleHighlightKeywords?: boolean;
  subtitleStatCards?: boolean;
  sfxMode?: SfxMode;
  sfxCues?: TransitionSfxCue[];
  /** Story Director: transparent overlays rendered over real footage. */
  storyOverlays?: StoryOverlayItem[];
  /** Story Director: automatically shift captions & callout stickers away from `bgVideos[].faceBoxes` (default true when `faceBoxes` exist). */
  faceSafePlacement?: boolean;
  /** Dual Social Export: also mux a companion `_tiktok-nobgm.mp4` (`-c:v copy`, voice + clip audio + SFX at -14 LUFS, no BGM). */
  dualTikTokExport?: boolean;
  /** Subtle Ken Burns motion (slow zoom) on b-roll so it isn't a static slideshow.
   *  Set by generate-config from env STOCK_KEN_BURNS; default off. */
  kenBurns?: boolean;
  /** Show HERO watermark overlay (FREE-tier renders only) */
  watermark?: boolean;
  /** Legacy still-request flag. All bundled compositions now wait for local fonts. */
  awaitWebfonts?: boolean;
  /** DB-backed dynamic Thai loanwords/compounds/denylist hydrated before render so
   *  Chromium line-breaking matches MCP worker and Editor V2 (fail-open to static seeds). */
  thaiWordBreaks?: ThaiWordBreakOverrides;
}

/** Parse "0-15" or "15-30" → { startSec, durationSec } */
export function parseTime(time: string): { startSec: number; durationSec: number } {
  const parts = time.split("-").map((s) => parseInt(s.trim(), 10));
  if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
    return { startSec: parts[0], durationSec: parts[1] - parts[0] };
  }
  const single = parseInt(time, 10);
  return { startSec: 0, durationSec: isNaN(single) ? 15 : single };
}
