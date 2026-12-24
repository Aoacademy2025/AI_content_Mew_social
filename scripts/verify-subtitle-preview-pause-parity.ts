import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { renderSubtitle } from "../src/remotion/renderSubtitle";
import { subtitlePreviewEffectFrame } from "../src/app/(dashboard)/video-editor/_v2/subtitle-preview-frame";
import { DEFAULT_V2_SUB, buildV2BurnConfig, resolveV2FontWeight, type V2SubConfig } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { renderSubEl } from "../src/app/(dashboard)/video-editor/_components/subtitle-renderer";
import { SUBTITLE_LOOKS, SUBTITLE_SIZES } from "../src/components/clip/tools/subtitle-looks";

const fps = 30;
const elapsedMs = 1_833;
const captionDurationFrames = 90;
const text = "แต่เจ้าของธุรกิจต้องเห็นสัญญาณ";
const expectedFrame = Math.round((elapsedMs / 1000) * fps);

function visibleTypewriterText(frame: number): string {
  const markup = renderToStaticMarkup(renderSubtitle(
    text,
    "#fff",
    80,
    false,
    "stroke",
    "Kanit",
    900,
    frame,
    captionDurationFrames,
    "typewriter",
    "#FFE500",
  ));
  return markup.match(/<span style="color:#fff">([^<]*)<\/span>/)?.[1] ?? "";
}

const pausedFrame = subtitlePreviewEffectFrame({ elapsedMs, fps });

assert.equal(pausedFrame, expectedFrame, "paused preview must keep the current timeline frame");
assert.equal(
  visibleTypewriterText(pausedFrame),
  visibleTypewriterText(expectedFrame),
  "paused typewriter preview must match the text burned at the same frame",
);

console.log("PASS paused subtitle preview matches exported frame");

// ── The looks of the clip's edit page, in its three sizes: the page and the file draw the same words the same way. ──

/** The words as they stand, a line break where the drawing breaks them. */
const lines = (markup: string) => markup.replace(/<br\/?>/g, "\n").replace(/<[^>]*>/g, "");
const LONG = "แต่เจ้าของธุรกิจต้องเห็นสัญญาณก่อนคู่แข่งจะขยับตัวและเปลี่ยนเกมทั้งตลาด";
const drawn = new Map<string, string>();

for (const { value: look, patch } of SUBTITLE_LOOKS) {
  for (const { fontSize } of SUBTITLE_SIZES) {
    for (const tag of ["hook", "body"] as const) {
      const cfg: V2SubConfig = { ...DEFAULT_V2_SUB, ...patch, fontSize };
      const caption = { text: LONG, startMs: 0, endMs: 3_000, tag };
      const file = buildV2BurnConfig("clip.mp4", [caption], 3_000, cfg, fps);
      const popup = file.keywordPopups[0];
      const what = `${look} at ${fontSize}, ${tag}`;
      for (const frame of [0, 20, 75]) {
        // As `V2CaptionOverlay` asks for it; `scale` is the width of the film on the page against the 1080 of the file.
        const page = (scale: number) => renderToStaticMarkup(renderSubEl(
          caption.text, cfg.textColor, cfg.accentColor, tag === "hook", cfg.preset, cfg.fontFamily, cfg.fontSize, resolveV2FontWeight(cfg),
          scale, cfg.effect, frame, captionDurationFrames, cfg.shadow, cfg.outline, cfg.outlineSize, Boolean(cfg.highlightKeywords),
        ));
        // As the composition of the file asks for it.
        const burned = renderToStaticMarkup(renderSubtitle(
          popup.text, popup.color, popup.size, popup.isHighlight, file.subtitleStylePreset, file.fontFamily, popup.fontWeight,
          frame, captionDurationFrames, file.subtitleTextEffect, popup.accentColor,
          { shadow: file.subtitleShadow, outline: file.subtitleOutline, outlineSize: file.subtitleOutlineSize, highlightKeywords: Boolean(file.subtitleHighlightKeywords) },
        ));
        assert.equal(page(1), burned, `${what}, frame ${frame}: the page draws what the file gets`);
        assert.equal(lines(page(0.3)), lines(burned), `${what}, frame ${frame}: the small page breaks the lines where the file does`);
        if (frame === 20 && tag === "body") drawn.set(`${look} ${fontSize}`, burned);
      }
    }
  }
}
// Nine different pictures: a choice that looks like another one would be no choice.
assert.equal(new Set(drawn.values()).size, SUBTITLE_LOOKS.length * SUBTITLE_SIZES.length, "every look and size draws differently");

console.log("PASS the three looks in three sizes are drawn the same on the page and in the file");
