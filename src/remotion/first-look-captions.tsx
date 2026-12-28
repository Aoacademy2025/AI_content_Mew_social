import React from "react";
import { baseGraphemeCount } from "../lib/card-line-budget";
import {
  NUMBER_WORD_RE,
  UNIT_CLASSIFIER_RE,
  cleanToken,
  scoreSubtitleTokenForHighlight,
} from "../lib/subtitle-keyword-highlight";
import { computeProtectedSubtitleSpans } from "../lib/subtitle-text-sanitization";
import {
  KARAOKE_NUMERIC_MIN_ACTIVE_FRAMES,
  THAI_SCRIPT_CHAR,
  WORD_JOINER,
  activeTokenIndex,
  applyDisplayLineBreak,
  cachedTokenLines,
  getSegmenter,
  hexToRgb,
  mergeTextShadow,
  protectSubtitleWordBreaks,
  resolveSubtitleFontSize,
  stripWordControls,
  type SubtitleDecorationOptions,
  type TokenPart,
} from "./renderSubtitle";
import type { SubtitleStylePreset, SubtitleTextEffect } from "./types";

/**
 * Captions of a design saved without `look`. Customers approved these exact plates, strokes and
 * highlighted words, so this file changes only to fix something that is broken in them.
 * `renderSubtitle` calls it inside `withLookText`; nothing else should.
 */

const UNSPACED_THAI_PREFIX_PARTICLES = new Set((
  "ที่ ที ทีละ ก็ จะ ให้ ใน แต่ และ หรือ ของ ได้ ไม่ แค่ ว่า กับ จาก ถึง การ ความ"
).split(" "));

const UNSPACED_THAI_SUFFIX_PARTICLES = new Set((
  "ครับ ค่ะ คะ นะ เลย ด้วย เอง กัน"
).split(" "));

/**
 * Merges tiny unspaced Thai function particles (e.g. `ที`, `ที่`, `ก็`, `จะ`, `ให้`, `ใน`)
 * with their adjacent unspaced Thai content word so word-by-word highlight/karaoke advances
 * on natural prosodic words instead of flashing 1-syllable function particles. Never merges
 * across whitespace or into numeric tokens.
 */
function mergeUnspacedThaiParticles(parts: TokenPart[]): TokenPart[] {
  if (parts.length <= 1) return parts;
  const pass1: TokenPart[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i]!;
    const next = parts[i + 1];
    const curClean = stripWordControls(cur.text);
    const nextClean = next ? stripWordControls(next.text) : "";
    if (
      cur.isWordLike
      && next?.isWordLike
      && THAI_SCRIPT_CHAR.test(curClean)
      && THAI_SCRIPT_CHAR.test(nextClean)
      && !/\p{N}/u.test(curClean)
      && !/\p{N}/u.test(nextClean)
      && UNSPACED_THAI_PREFIX_PARTICLES.has(curClean)
      && baseGraphemeCount(curClean + nextClean) <= 10
    ) {
      pass1.push({ text: cur.text + WORD_JOINER + next.text, isWordLike: true });
      i += 1;
      continue;
    }
    pass1.push({ ...cur });
  }
  const pass2: TokenPart[] = [];
  for (let i = 0; i < pass1.length; i++) {
    const cur = pass1[i]!;
    const prev = pass2.at(-1);
    const curClean = stripWordControls(cur.text);
    const prevClean = prev ? stripWordControls(prev.text) : "";
    if (
      prev?.isWordLike
      && cur.isWordLike
      && THAI_SCRIPT_CHAR.test(prevClean)
      && THAI_SCRIPT_CHAR.test(curClean)
      && !/\p{N}/u.test(prevClean)
      && !/\p{N}/u.test(curClean)
      && UNSPACED_THAI_SUFFIX_PARTICLES.has(curClean)
      && baseGraphemeCount(prevClean + curClean) <= 10
    ) {
      prev.text += WORD_JOINER + cur.text;
      continue;
    }
    pass2.push(cur);
  }
  return pass2;
}

function segmentParts(s: string, mergeParticles = true): TokenPart[] {
  const seg = getSegmenter("th", "word");
  if (seg) {
    const protectedSpans = computeProtectedSubtitleSpans(s);
    const out: TokenPart[] = [];
    for (const { segment, index, isWordLike } of seg.segment(s)) {
      const wordLike = isWordLike === true && segment.trim().length > 0;
      const prev = out.at(-1);
      // If this segment and the previous segment fall inside the same protected compound
      // (e.g. ครีเอเตอร์ or คำอธิบาย), merge them so highlight/karaoke treats the whole compound as one word.
      const inSameProtected =
        prev &&
        wordLike &&
        prev.isWordLike &&
        protectedSpans.some((sp) => index > sp.start && index < sp.end);
      if (inSameProtected && prev) {
        prev.text += segment;
      } else {
        out.push({
          text: segment,
          isWordLike: wordLike,
        });
      }
    }
    if (out.length > 0) {
      const numericMerged = mergeNumericAffixTokens(out);
      return mergeParticles ? mergeUnspacedThaiParticles(numericMerged) : numericMerged;
    }
  }

  const pieces = s.match(/\s+|[\p{L}\p{M}\p{N}]+|[^\s\p{L}\p{M}\p{N}]+/gu) ?? [];
  return mergeNumericAffixTokens(
    pieces.map((part) => ({
      text: part,
      isWordLike: /[\p{L}\p{N}]/u.test(part),
    })),
  );
}

function mergeNumericAffixTokens(parts: readonly TokenPart[]): TokenPart[] {
  const merged: TokenPart[] = [];
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i];
    const next = parts[i + 1];
    if (
      !cur.isWordLike
      && /^[+$฿€¥]+$/u.test(cur.text)
      && next?.isWordLike
      && /^[\d\u0E50-\u0E59]/u.test(next.text)
    ) {
      let combinedText = cur.text + next.text;
      let skip = 1;
      const afterNext = parts[i + 2];
      if (afterNext && !afterNext.isWordLike && /^%$/u.test(afterNext.text)) {
        combinedText += afterNext.text;
        skip = 2;
      }
      merged.push({ text: combinedText, isWordLike: true });
      i += skip;
      continue;
    }
    if (
      cur.isWordLike
      && /[\d\u0E50-\u0E59]$/u.test(cur.text)
      && next
      && !next.isWordLike
      && /^%$/u.test(next.text)
    ) {
      merged.push({ text: cur.text + next.text, isWordLike: true });
      i += 1;
      continue;
    }
    merged.push({ ...cur });
  }
  return merged;
}

function selectHighlightedTokenIndices(
  tokens: readonly TokenPart[],
  maxHighlights = 2,
): Set<number> {
  const wordTokens = tokens.filter((part) => part.isWordLike)
    .map((part, wordIdx) => ({ wordIdx, score: scoreSubtitleTokenForHighlight(part.text) }));

  const candidates = wordTokens
    .filter((item) => item.score > 0 && (wordTokens.length > 1 || item.score >= 75))
    .sort((a, b) => b.score - a.score || a.wordIdx - b.wordIdx);

  if (candidates.length === 0) return new Set();

  // Highlight up to 2 tokens only when comparing two numeric/quantity anchors (score >= 100,
  // e.g. "300% ใน 7 วัน" or "สามชั่วโมง เหลือ สิบนาที"); for non-numeric power words, cap at 1
  // focal keyword per card so the subtitle never looks like random multi-colored patchwork.
  const hasMultipleNumericStats = candidates.filter((item) => item.score >= 100).length >= 2;
  const baseCap = wordTokens.length <= 2
    ? 1
    : Math.min(maxHighlights, Math.max(1, Math.floor(wordTokens.length / 2)));
  const effectiveCap = hasMultipleNumericStats ? baseCap : Math.min(1, baseCap);

  const chosen = new Set<number>();
  for (const candidate of candidates) {
    if (chosen.size >= effectiveCap) break;
    chosen.add(candidate.wordIdx);
  }

  return chosen;
}

function expandUnitCompanionIndices(
  parts: readonly TokenPart[],
  highlightedWordIndices: ReadonlySet<number>,
): Set<number> {
  if (highlightedWordIndices.size === 0) return new Set();
  const expanded = new Set(highlightedWordIndices);
  const wordPartIndices: { wordIdx: number; partIdx: number; clean: string }[] = [];
  let wordIdx = 0;
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]!.isWordLike) continue;
    wordPartIndices.push({ wordIdx, partIdx: i, clean: cleanToken(parts[i]!.text) });
    wordIdx += 1;
  }
  for (let k = 0; k < wordPartIndices.length - 1; k++) {
    const cur = wordPartIndices[k]!;
    const nxt = wordPartIndices[k + 1]!;
    if (!highlightedWordIndices.has(cur.wordIdx)) continue;
    if (!NUMBER_WORD_RE.test(cur.clean)) continue;
    if (!UNIT_CLASSIFIER_RE.test(nxt.clean)) continue;
    const between = parts.slice(cur.partIdx + 1, nxt.partIdx).map((p) => p.text).join("");
    if (/^\s*$/u.test(between)) {
      expanded.add(nxt.wordIdx);
    }
  }
  return expanded;
}

const tokenLines = (text: string, mergeParticles = true) => (
  cachedTokenLines(text, mergeParticles ? "first-m" : "first-h", (line) => segmentParts(line, mergeParticles))
);

export function renderFirstLookSubtitle(
  text: string,
  color: string,
  size: number,
  isHighlight: boolean,
  preset: SubtitleStylePreset,
  fontFamily: string,
  fontWeight: number = 900,
  frame = 0,
  captionDurFrames = 1,
  textEffect: SubtitleTextEffect = "pop",
  accentColor = "#FFE500",
  decorations: SubtitleDecorationOptions = {},
) {
  const scaledSize = resolveSubtitleFontSize(text, size);
  // T2: a display-only balanced break, inserted before protection so karaoke/highlight's
  // tokenLines() and typewriter's grapheme reveal (both below, keyed off sourceText) see
  // the same `\n` that CSS `pre-line` turns into a second line. Budgeted from the size the
  // BURN draws on the 1080-wide frame — the unscaled design size passed as lineBudgetSize
  // (preview) or `size` itself (burn), run through the same fit-mode resolution as the drawn
  // font — so a scaled preview and the burn break identically, in the configured-size mode
  // and in the NEXT_PUBLIC_SUBTITLE_FIT_V2=0 rollback alike (PR-A review B1, T2 review F1).
  const lineBudgetSize = resolveSubtitleFontSize(text, decorations.lineBudgetSize ?? size);
  const withLineBreak = applyDisplayLineBreak(text, lineBudgetSize);
  const sourceText = withLineBreak;
  text = protectSubtitleWordBreaks(withLineBreak);
  const hasThai = THAI_SCRIPT_CHAR.test(sourceText);
  // Thai display fonts (Kanit / Prompt) at weight 900 ("Black") close inner consonant loops
  // (ก ถ ภ พ ม ย ร ล ว อ ฮ) and fuse upper vowels + tone marks into blobs. Calibrate Thai
  // rendering optically so 900 ("หนา") renders as crisp SemiBold (600), keeping open loops
  // and crystal-clear tone marks while preserving stored config values.
  const opticalWeight = hasThai
    ? (fontWeight >= 800 ? 600 : fontWeight >= 600 ? 500 : 400)
    : fontWeight;
  const outlineSize = Math.max(1, Math.min(12, Math.round(decorations.outlineSize ?? (hasThai ? 1 : 2))));
  const manualShadow = decorations.shadow
    ? (hasThai
        ? "0 3px 12px rgba(0,0,0,0.86), 0 1px 3px rgba(0,0,0,0.78)"
        : "0 5px 14px rgba(0,0,0,0.95), 0 2px 4px rgba(0,0,0,0.9)")
    : undefined;

  const withDecorations = (style: React.CSSProperties): React.CSSProperties => {
    if (!decorations.shadow && !decorations.outline) return style;
    const next: React.CSSProperties = { ...style };
    if (decorations.outline && style.WebkitTextStroke !== "0px transparent") {
      next.WebkitTextStroke = `${outlineSize}px rgba(0,0,0,0.9)`;
      next.paintOrder = "stroke fill";
    }
    if (manualShadow && style.textShadow !== "none") {
      next.textShadow = mergeTextShadow(next.textShadow, manualShadow);
    }
    return next;
  };

  // NOTE: renderSubtitle renders the TEXT + per-character/word effects only
  // (glow-pulse / highlight / karaoke / typewriter). The container ENTRANCE
  // animation (pop/bounce/slide/flip scale+translate) is owned by the caller —
  // AnimatedSubtitle for render, and a matching wrapper in the editor preview —
  // so do NOT add entrance transforms here, or render would double-animate.

  const base: React.CSSProperties = {
    fontFamily,
    fontSize: `${scaledSize}px`,
    fontWeight: opticalWeight,
    lineHeight: hasThai ? 1.38 : 1.25,
    display: "block",
    textAlign: "center",
    width: "100%",
    letterSpacing: hasThai ? "0.015em" : "0.01em",
    whiteSpace: "pre-line",
    // Never use overflow-wrap:anywhere here: it allows Chromium to cut Thai
    // proper names at an arbitrary character when the line is nearly full.
    wordBreak: "keep-all",
    overflowWrap: "normal",
    color,
  };

  // Caption Styles that fully own their own rendering (ignore Text Effect)
  const LOCKED_PRESETS: SubtitleStylePreset[] = [
    "classic-yellow", "hormozi", "beast", "neon-green", "neon-red", "neon-blue",
    "pastel", "retro", "box-yellow", "news",
  ];

  // ── Text Effects that render special inline content ────────────────────────
  if (!LOCKED_PRESETS.includes(preset)) {
    if (textEffect === "glow-pulse") {
      const { r, g, b } = hexToRgb(color);
      const pulse = 0.6 + 0.4 * Math.sin((frame / captionDurFrames) * Math.PI * 4);
      return (
        <span style={withDecorations({
          ...base,
          textShadow: `0 0 ${20 + pulse * 20}px rgba(${r},${g},${b},${0.7 + pulse * 0.3}), 0 0 ${40 + pulse * 30}px rgba(${r},${g},${b},0.5), 0 2px 4px rgba(0,0,0,0.8)`,
        })}>{text}</span>
      );
    }

    if (textEffect === "highlight") {
      const isWhiteCard = preset === "box-white";
      const isDarkCard = preset === "box" || preset === "box-rounded" || preset === "karaoke-box";
      const accentRgb = hexToRgb(accentColor);
      const wrapHighlightCard = (inner: React.ReactNode) => {
        if (isWhiteCard) {
          return (
            <div style={{
              display: "inline-block",
              background: "#FFFFFF",
              border: "3px solid rgba(17,24,39,0.88)",
              boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
              padding: "16px 32px 18px",
              borderRadius: 20,
              maxWidth: "92%",
            }}>
              {inner}
            </div>
          );
        }
        if (preset === "box-rounded" || preset === "karaoke-box") {
          return (
            <div style={{
              display: "inline-block",
              background: "rgba(10, 15, 28, 0.86)",
              border: "1.5px solid rgba(255,255,255,0.16)",
              boxShadow: "0 10px 28px rgba(0,0,0,0.45)",
              padding: "14px 30px 16px",
              borderRadius: 20,
              maxWidth: "90%",
            }}>
              {inner}
            </div>
          );
        }
        if (preset === "box") {
          return (
            <div style={{ display: "inline-block", background: "rgba(10, 15, 28, 0.82)", padding: "10px 24px 12px", borderRadius: 12 }}>
              {inner}
            </div>
          );
        }
        return inner;
      };
      const baseTextColor = isWhiteCard ? "#111827" : color;
      if (frame < 0) {
        return wrapHighlightCard(<span style={withDecorations({ ...base, color: baseTextColor, display: "inline", textShadow: isWhiteCard ? "none" : undefined })}>{text}</span>);
      }
      const lines = tokenLines(text);
      const active = activeTokenIndex(lines, frame, captionDurFrames, 0, decorations.wordTimings);
      if (active < 0) {
        return wrapHighlightCard(<span style={withDecorations({ ...base, color: baseTextColor, display: "inline", textShadow: isWhiteCard ? "none" : undefined })}>{text}</span>);
      }
      // Keep consistent light-on-dark polarity on dark cards & video footage: instead of
      // flipping the active word into harsh black-on-yellow (which glares and smears Thai
      // vowels), illuminate the active word in crisp `accentColor` over a soft tinted glass pill.
      let tokenIdx = 0;
      const activeTextWeight = hasThai ? Math.min(700, opticalWeight + 100) : Math.max(opticalWeight, 700);
      return wrapHighlightCard(
        <span style={{ ...base, color: baseTextColor, display: "inline", textShadow: "none", WebkitTextStroke: "0px transparent" }}>
          {lines.map((line, lineIdx) => (
            <React.Fragment key={lineIdx}>
              {line.parts.map((part, partIdx) => {
                if (!part.isWordLike) {
                  return <React.Fragment key={`${lineIdx}-${partIdx}`}>{part.text}</React.Fragment>;
                }
                const currentIdx = tokenIdx++;
                const isActive = currentIdx === active;
                const activeBg = isWhiteCard
                  ? `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.34)`
                  : isDarkCard
                    ? `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.18)`
                    : "rgba(10, 15, 28, 0.78)";
                const activeFg = isWhiteCard ? "#0F172A" : accentColor;
                return (
                  <span key={`${lineIdx}-${partIdx}`} data-active-word={isActive ? "true" : undefined} style={{
                    background: isActive ? activeBg : "transparent",
                    color: isActive ? activeFg : baseTextColor,
                    fontWeight: isActive ? activeTextWeight : opticalWeight,
                    borderRadius: "0.26em",
                    padding: isActive ? "0.05em 0.2em 0.08em" : undefined,
                    textShadow: isWhiteCard
                      ? "none"
                      : isActive
                        ? `0 1px 8px rgba(0,0,0,0.72), 0 0 18px rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.24)`
                        : isDarkCard
                          ? "0 1px 4px rgba(0,0,0,0.55)"
                          : "0 2px 8px rgba(0,0,0,0.92)",
                    WebkitTextStroke: isActive || isWhiteCard || isDarkCard ? "0px transparent" : "1px rgba(0,0,0,0.78)",
                    paintOrder: "stroke fill",
                    boxDecorationBreak: "clone",
                    WebkitBoxDecorationBreak: "clone",
                  } as React.CSSProperties}>{part.text}</span>
                );
              })}
              {lineIdx < lines.length - 1 ? <br /> : null}
            </React.Fragment>
          ))}
        </span>,
      );
    }

    if (textEffect === "karaoke") {
      const stroke = "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 8px rgba(0,0,0,0.95)";
      const lines = tokenLines(text);
      const wrapKaraoke = (inner: React.ReactNode) => {
        if (preset === "box") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.65)", padding: "6px 20px 8px", borderRadius: 4 }}>{inner}</div>;
        if (preset === "box-rounded") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.72)", padding: "8px 24px 10px", borderRadius: 16 }}>{inner}</div>;
        if (preset === "karaoke-box") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.75)", padding: "8px 22px 10px", borderRadius: 12 }}>{inner}</div>;
        return inner;
      };
      if (frame < 0) {
        return wrapKaraoke(
          <span style={withDecorations({ ...base, display: "inline", textShadow: stroke })}>{text}</span>,
        );
      }
      const active = activeTokenIndex(
        lines,
        frame,
        captionDurFrames,
        KARAOKE_NUMERIC_MIN_ACTIVE_FRAMES,
        decorations.wordTimings,
      );
      if (active < 0) {
        return wrapKaraoke(
          <span style={withDecorations({ ...base, display: "inline", textShadow: stroke })}>{text}</span>,
        );
      }
      let tokenIdx = 0;
      const inner = (
        <span style={withDecorations({ ...base, display: "inline", textShadow: stroke })}>
          {lines.map((line, lineIdx) => (
            <React.Fragment key={lineIdx}>
              {line.parts.map((part, partIdx) => {
                if (!part.isWordLike) {
                  return <React.Fragment key={`${lineIdx}-${partIdx}`}>{part.text}</React.Fragment>;
                }
                const currentIdx = tokenIdx++;
                const isActive = currentIdx === active;
                return (
                  <span key={`${lineIdx}-${partIdx}`} style={{
                    // Keep every token readable throughout playback. Karaoke is
                    // communicated by the accent color, not by making future
                    // words translucent against unpredictable video footage.
                    color: isActive ? accentColor : color,
                    fontWeight: isActive ? fontWeight : Math.min(fontWeight, 500),
                  }}>{part.text}</span>
                );
              })}
              {lineIdx < lines.length - 1 ? <br /> : null}
            </React.Fragment>
          ))}
        </span>
      );
      return wrapKaraoke(inner);
    }

    if (textEffect === "typewriter") {
      // Reveal a complete grapheme: UTF-16 slicing can separate Thai tone marks
      // from their base or cut a surrogate/ZWJ emoji between differently colored spans.
      // Without Segmenter, show the whole caption rather than corrupting its text.
      const segmenter = getSegmenter("th", "grapheme");
      const graphemes = segmenter ? Array.from(segmenter.segment(sourceText)) : [];
      const count = frame < 0
        ? graphemes.length
        : Math.max(0, Math.min(graphemes.length, Math.floor((frame / Math.max(1, captionDurFrames)) * graphemes.length) + 1));
      const lastVisible = graphemes[count - 1];
      const charsToShow = !segmenter || frame < 0
        ? sourceText.length
        : lastVisible ? lastVisible.index + lastVisible.segment.length : 0;
      const stroke = "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 8px rgba(0,0,0,0.95)";
      const inner = (
        <span style={withDecorations({ ...base, display: "inline", textShadow: stroke })}>
          <span style={{ color }}>{protectSubtitleWordBreaks(sourceText.slice(0, charsToShow))}</span>
          <span style={{ visibility: "hidden" }}>{protectSubtitleWordBreaks(sourceText.slice(charsToShow))}</span>
        </span>
      );
      if (preset === "box") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.65)", padding: "6px 20px 8px", borderRadius: 4 }}>{inner}</div>;
      if (preset === "box-rounded") return <div style={{ display: "inline-block", background: "rgba(0,0,0,0.72)", padding: "8px 24px 10px", borderRadius: 16 }}>{inner}</div>;
      return inner;
    }
  }
  void isHighlight; // legacy parameter — coloring is now driven by `color`

  // EP5 #2: Auto-highlight 1–2 salient keywords/numbers per card with accentColor.
  const renderContent = (cardTextColor = color): React.ReactNode => {
    if (!decorations.highlightKeywords) return text;
    // Keep conjunctions/particles separate so keyword highlighting never colors adjacent "และ"/"หรือ"/"ที่".
    const lines = tokenLines(text, false);
    const allParts = lines.flatMap((line) => line.parts);
    const baseHighlighted = selectHighlightedTokenIndices(allParts, 2);
    const highlighted = expandUnitCompanionIndices(allParts, baseHighlighted);
    if (highlighted.size === 0) return text;
    const resolvedAccent = cardTextColor.trim().toUpperCase() === accentColor.trim().toUpperCase()
      ? (accentColor.trim().toUpperCase() === "#FFFFFF" ? "#FFE500" : "#FFFFFF")
      : accentColor;
    const keywordWeight = hasThai ? Math.min(700, opticalWeight + 100) : Math.max(opticalWeight, 800);
    let tokenIdx = 0;
    return lines.map((line, lineIdx) => (
      <React.Fragment key={lineIdx}>
        {line.parts.map((part, partIdx) => {
          if (!part.isWordLike) {
            return <React.Fragment key={`${lineIdx}-${partIdx}`}>{part.text}</React.Fragment>;
          }
          const currentIdx = tokenIdx++;
          if (!highlighted.has(currentIdx)) {
            return <React.Fragment key={`${lineIdx}-${partIdx}`}>{part.text}</React.Fragment>;
          }
          return (
            <span
              key={`${lineIdx}-${partIdx}`}
              data-keyword-highlight="true"
              style={{
                color: resolvedAccent,
                fontWeight: keywordWeight,
              }}
            >
              {part.text}
            </span>
          );
        })}
        {lineIdx < lines.length - 1 ? "\n" : null}
      </React.Fragment>
    ));
  };

  // bounce / quick / fade / slide / flip / glow-pulse on locked presets — fall through to preset switch

  switch (preset) {
    case "plain":
      return <span style={withDecorations({ ...base })}>{renderContent(color)}</span>;
    case "shadow":
      return <span style={withDecorations({ ...base, textShadow: "0 4px 16px rgba(0,0,0,1), 0 2px 4px rgba(0,0,0,0.9)" })}>{renderContent(color)}</span>;
    case "box":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.65)", padding: "6px 20px 8px", borderRadius: 4 }}>
          <span style={withDecorations({ ...base, textShadow: "0 2px 8px rgba(0,0,0,0.9)" })}>{renderContent(color)}</span>
        </div>
      );
    case "box-rounded":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.72)", padding: "8px 24px 10px", borderRadius: 16 }}>
          <span style={withDecorations({ ...base, textShadow: "0 2px 8px rgba(0,0,0,0.8)" })}>{renderContent(color)}</span>
        </div>
      );
    case "glow": {
      const { r, g, b } = hexToRgb(color);
      return (
        <span style={withDecorations({
          ...base,
          textShadow: `0 0 20px rgba(${r},${g},${b},0.9), 0 0 40px rgba(${r},${g},${b},0.6), 0 2px 4px rgba(0,0,0,0.8)`,
        })}>{renderContent(color)}</span>
      );
    }
    case "outline-only":
      return (
        <span style={withDecorations({
          ...base,
          color: "#fff",
          WebkitTextStroke: `3px ${color}`,
          paintOrder: "stroke fill",
        } as React.CSSProperties)}>{renderContent("#ffffff")}</span>
      );

    case "neon-green":
      return <span style={withDecorations({ ...base, color: "#00ff88", textShadow: "0 0 8px #00ff88, 0 0 20px #00ff88, 0 0 40px #00cc66" })}>{renderContent("#00ff88")}</span>;

    case "neon-red":
      return <span style={withDecorations({ ...base, color: "#ff3344", textShadow: "0 0 8px #ff3344, 0 0 20px #ff1133, 0 0 40px #cc0022" })}>{renderContent("#ff3344")}</span>;

    case "neon-blue":
      return <span style={withDecorations({ ...base, color: "#00cfff", textShadow: "0 0 8px #00cfff, 0 0 20px #0099ff, 0 0 40px #0055cc" })}>{renderContent("#00cfff")}</span>;

    case "bold-shadow":
      return <span style={withDecorations({ ...base, fontWeight, textShadow: "0 6px 0 rgba(0,0,0,0.9), 0 10px 20px rgba(0,0,0,0.8), 0 2px 0 rgba(0,0,0,1)" })}>{renderContent(color)}</span>;

    case "karaoke-box":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.75)", padding: "8px 22px 10px", borderRadius: 12 }}>
          <span style={withDecorations({ ...base })}>{renderContent(color)}</span>
        </div>
      );

    case "pop-outline": {
      const cInv = color === "#ffffff" || color === "#fff" || color === "#FFFFFF" ? "rgba(8, 12, 22, 0.88)" : "#ffffff";
      return (
        <span style={withDecorations({
          ...base,
          WebkitTextStroke: `${hasThai ? "1.3px" : "2px"} ${cInv}`,
          paintOrder: "stroke fill",
          textShadow: "0 3px 12px rgba(0,0,0,0.78)",
        } as React.CSSProperties)}>{renderContent(color)}</span>
      );
    }

    case "pastel":
      return <span style={withDecorations({ ...base, color: "#ffb3d9", textShadow: "0 2px 8px rgba(255,100,180,0.5), 0 1px 0 rgba(0,0,0,0.5)" })}>{renderContent("#ffb3d9")}</span>;

    case "classic-yellow":
      return (
        <span style={withDecorations({
          ...base, color: "#FFE500",
          textShadow: "-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 4px 12px rgba(0,0,0,0.9)",
          WebkitTextStroke: "1.5px #000", paintOrder: "stroke fill",
        } as React.CSSProperties)}>{renderContent("#FFE500")}</span>
      );

    case "hormozi":
      return (
        <span style={withDecorations({
          ...base, color: "#ff2244", fontStyle: "italic", fontWeight,
          textShadow: "-2px -2px 0 #fff, 2px -2px 0 #fff, -2px 2px 0 #fff, 2px 2px 0 #fff, 0 4px 16px rgba(200,0,30,0.6)",
          WebkitTextStroke: "1px #fff", paintOrder: "stroke fill",
        } as React.CSSProperties)}>{renderContent("#ff2244")}</span>
      );

    case "beast":
      return (
        <span style={withDecorations({
          ...base, color: "#ffffff",
          textShadow: "-2px -2px 0 #ff8800, 2px -2px 0 #ff8800, -2px 2px 0 #ff8800, 2px 2px 0 #ff8800, 0 0 20px rgba(255,140,0,0.5)",
          WebkitTextStroke: "2px #ff8800", paintOrder: "stroke fill",
        } as React.CSSProperties)}>{renderContent("#ffffff")}</span>
      );

    case "box-white":
      return (
        <div style={{
          display: "inline-block",
          background: "#FFFFFF",
          border: "4px solid #111827",
          boxShadow: "0 6px 0 rgba(17,24,39,0.28), 0 10px 24px rgba(0,0,0,0.35)",
          padding: "10px 28px 12px",
          borderRadius: 16,
          maxWidth: "88%",
        }}>
          <span style={withDecorations({ ...base, color: "#111827", textShadow: "none", WebkitTextStroke: "0px transparent" })}>{renderContent("#111827")}</span>
        </div>
      );

    case "box-yellow":
      return (
        <div style={{ display: "inline-block", background: "#FFE500", padding: "6px 20px 8px", borderRadius: 6 }}>
          <span style={withDecorations({ ...base, color: "#111111", textShadow: "none" })}>{renderContent("#FFE500")}</span>
        </div>
      );

    case "retro":
      return (
        <span style={withDecorations({
          ...base, color: "#ff6600",
          textShadow: "2px 2px 0 #cc3300, 4px 4px 0 rgba(150,0,0,0.5), 0 6px 16px rgba(200,50,0,0.4)",
        })}>{renderContent("#ff6600")}</span>
      );

    case "sharp-outline":
      return (
        <span style={withDecorations({
          ...base, color: "#ffffff",
          WebkitTextStroke: `3px ${color}`, paintOrder: "stroke fill",
          textShadow: "0 3px 10px rgba(0,0,0,0.8)",
        } as React.CSSProperties)}>{renderContent("#ffffff")}</span>
      );

    case "news":
      return (
        <div style={{ display: "inline-block", background: "rgba(0,0,0,0.88)", padding: "5px 18px 7px" }}>
          <span style={withDecorations({ ...base, color: "#ffffff", textShadow: "none", letterSpacing: "0.05em" })}>{renderContent("#ffffff")}</span>
        </div>
      );

    case "stroke":
    default:
      return (
        <span style={withDecorations({
          ...base,
          WebkitTextStroke: hasThai ? "1.3px rgba(0,0,0,0.88)" : "2px #000",
          paintOrder: "stroke fill",
          textShadow: hasThai ? "0 3px 10px rgba(0,0,0,0.72)" : undefined,
        } as React.CSSProperties)}>{renderContent(color)}</span>
      );
  }
}
