import { prepareHeroVoiceSpeechText } from "@/lib/hero-voice-speech";

export type SubtitleContentComparison =
  | { status: "equivalent"; presentationChanged: boolean }
  | { status: "content_mismatch"; captionIndex: number };

const THAI_DIGITS = "๐๑๒๓๔๕๖๗๘๙";

function normalizeThaiCanonicalUnicode(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\u0E4D\u0E32/gu, "\u0E33")
    .replace(/\u0E40\u0E40/gu, "\u0E41")
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/gu, "");
}

function canonicalVisibleText(value: string): string {
  return normalizeThaiCanonicalUnicode(value).replace(/\s+/gu, "");
}

/**
 * Cards are stored without the space that follows them, so a repeat mark at a card edge
 * joins straight onto the next card ("ง่าย ๆ" + "แค่" → "ง่าย ๆแค่"). The speech normalizer
 * only repeats the word when the mark stands alone, so the space is put back before it reads
 * the text; otherwise the same words compare as different.
 */
function separateRepeatMarks(value: string): string {
  return value.replace(/(ๆ+)(?=[\p{L}\p{N}])/gu, "$1 ");
}

function canonicalSpokenContent(value: string): string {
  return normalizeThaiCanonicalUnicode(prepareHeroVoiceSpeechText(separateRepeatMarks(value)))
    .toLocaleLowerCase("th")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

function canonicalAuthoredContent(value: string): string {
  return normalizeThaiCanonicalUnicode(value)
    .replace(/[๐-๙]/gu, (digit) => String(THAI_DIGITS.indexOf(digit)))
    .toLocaleLowerCase("th")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

/**
 * Compare editable subtitle text with the immutable Narration Master.
 * Presentation-only punctuation, whitespace, casing, and card boundaries are
 * allowed; a different spoken claim is not.
 */
export function compareSubtitleContentToNarration(
  narrationText: string,
  captions: readonly Pick<{ text: string }, "text">[],
): SubtitleContentComparison {
  const renderedText = captions.map((caption) => caption.text).join("");
  if (canonicalVisibleText(renderedText) === canonicalVisibleText(narrationText)) {
    return { status: "equivalent", presentationChanged: false };
  }

  const narrationContent = canonicalSpokenContent(narrationText);
  const renderedContent = canonicalSpokenContent(renderedText);
  const narrationAuthoredContent = canonicalAuthoredContent(narrationText);
  const renderedAuthoredContent = canonicalAuthoredContent(renderedText);

  if (
    renderedAuthoredContent === narrationAuthoredContent
    && renderedContent === narrationContent
  ) {
    return {
      status: "equivalent",
      presentationChanged: canonicalVisibleText(renderedText) !== canonicalVisibleText(narrationText),
    };
  }

  let renderedPrefix = "";
  for (let index = 0; index < captions.length; index += 1) {
    renderedPrefix += captions[index].text;
    if (
      !narrationAuthoredContent.startsWith(canonicalAuthoredContent(renderedPrefix))
      || !narrationContent.startsWith(canonicalSpokenContent(renderedPrefix))
    ) {
      return { status: "content_mismatch", captionIndex: index };
    }
  }

  return {
    status: "content_mismatch",
    captionIndex: Math.max(0, captions.length - 1),
  };
}
