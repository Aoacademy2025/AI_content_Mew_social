/**
 * The three looks and three sizes of ซับ, the values of the plan's table. `verify-subtitle-preview-pause-parity.ts` draws
 * each of them as the page and as the file.
 */
import type { V2SubConfig } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";

const WHITE = { textColor: "#FFFFFF", highlightKeywords: false };

export const SUBTITLE_LOOKS = [
  { value: "plain", words: "ปกติ", patch: { preset: "box-rounded", effect: "fade", ...WHITE } },
  { value: "words", words: "เน้นคำ", patch: { preset: "stroke", effect: "karaoke", accentColor: "#FFA02E", ...WHITE } },
  { value: "bare", words: "ไม่มีกรอบ", patch: { preset: "shadow", effect: "fade", ...WHITE } },
] as const satisfies readonly { value: string; words: string; patch: Partial<V2SubConfig> }[];

export const SUBTITLE_SIZES = [
  { value: "s", words: "เล็ก", fontSize: 72 },
  { value: "m", words: "กลาง", fontSize: 86 },
  { value: "l", words: "ใหญ่", fontSize: 104 },
] as const;
