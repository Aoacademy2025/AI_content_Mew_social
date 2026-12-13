import type { PublicStyleCommunityDetail } from "@/lib/style-community-contract";

export const MIN_ADAPT_TOPIC_CHARS = 3;
export const MAX_ADAPT_TOPIC_CHARS = 500;

export type AdaptedStyleScriptResult = {
  lines: string[];
  headline: string;
};

const BULLET_OR_NUMBER_PREFIX_RE = /^\s*(?:\d+[.)]\s*|[-•*–—]\s+)/;
const STAGE_DIRECTION_PREFIX_RE = /^\s*(?:\[[^\]]+\]|\([^)]+\))\s*:?\s*/;

/**
 * Normalizes LLM-returned lines into blank-line-free spoken segments (1 line = 1 segment).
 */
export function sanitizeAdaptedScriptLines(rawLines: unknown): string[] {
  const rawList = Array.isArray(rawLines)
    ? rawLines
    : typeof rawLines === "string"
      ? rawLines.split(/\r?\n/)
      : [];

  const cleaned: string[] = [];
  for (const entry of rawList) {
    if (typeof entry !== "string") continue;
    for (const part of entry.split(/\r?\n/)) {
      const stripped = part
        .replace(STAGE_DIRECTION_PREFIX_RE, "")
        .replace(BULLET_OR_NUMBER_PREFIX_RE, "")
        .replace(/\*\*/g, "")
        .trim();
      if (stripped.length > 0) {
        cleaned.push(stripped);
      }
    }
  }
  return cleaned.slice(0, 10);
}

/**
 * Pure validator for the 1-line AI Topic Swap JSON payload.
 * Requires 3..10 blank-line-free spoken Thai lines and a concise headline.
 */
export function validateAdaptedStyleScriptResponse(
  raw: unknown,
): AdaptedStyleScriptResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const lines = sanitizeAdaptedScriptLines(
    Array.isArray(record.lines) ? record.lines : record.script,
  );
  if (lines.length < 3 || lines.length > 10) return null;

  const rawHeadline = typeof record.headline === "string" ? record.headline.trim() : "";
  const cleanedHeadline = rawHeadline
    .replace(BULLET_OR_NUMBER_PREFIX_RE, "")
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .trim();
  const fallbackHeadline = lines[0]?.slice(0, 48).trim() ?? "";
  const headline = (cleanedHeadline || fallbackHeadline).slice(0, 80);
  if (!headline) return null;

  return { lines, headline };
}

/**
 * Builds the Gemini/OpenRouter prompt for 1-line AI Topic Swap tailored to a Style Blueprint.
 */
export function buildStyleTopicSwapPrompt(input: {
  topic: string;
  style: Pick<
    PublicStyleCommunityDetail,
    | "slug"
    | "thaiTitle"
    | "tagline"
    | "presentationMode"
    | "techniques"
    | "fitTags"
    | "anatomy"
    | "starterScriptBlueprint"
  >;
  targetDurationSec?: number;
}): string {
  const { style, topic } = input;
  const blueprint = style.starterScriptBlueprint;
  const durationRange = style.fitTags.recommendedDurationSec;
  const targetSec =
    typeof input.targetDurationSec === "number" && input.targetDurationSec >= 10
      ? Math.round(input.targetDurationSec)
      : Math.round((durationRange[0] + durationRange[1]) / 2);

  const anatomyLines = style.anatomy
    .slice(0, 8)
    .map((beat) => `- [${beat.atSec}s] ${beat.label}: ${beat.whyItWorks}`)
    .join("\n");

  const sampleScriptBlock = blueprint?.sampleScript
    ? `ตัวอย่างโครงบทต้นแบบของสไตล์นี้ (หัวข้อตัวอย่าง: ${blueprint.sampleTopic}):\n${blueprint.sampleScript}`
    : "ยังไม่มีบทตัวอย่าง ใช้จังหวะ Hook -> เนื้อหากระชับ -> CTA";

  const statCueInstruction =
    style.fitTags.hasNumbersOrStats || style.techniques.includes("insert_overlay")
      ? "- ใช้ Stat Card / ตัวเลขเฉพาะเมื่อหัวข้อที่ผู้ใช้ให้มีข้อมูลรองรับ คงค่า หน่วย ฐานเปรียบเทียบ และช่วงเวลาเดิม หากไม่มีตัวเลขให้เล่าด้วยข้อความ ไม่ต้องเติมสถิติให้ครบสูตร"
      : "";

  return [
    "คุณคือนักเขียนสคริปต์วิดีโอสั้นแนวตั้ง (TikTok/Reels/Shorts) ภาษาไทยสำหรับ HERO AI Creator Studio",
    `งานของคุณคือเขียนสคริปต์ใหม่ในหัวข้อ: "${topic}" ให้เดินตามโครงสร้าง จังหวะตัดต่อ และน้ำเสียงของสไตล์ "${style.thaiTitle}" (${style.slug})`,
    "",
    `คำอธิบายสไตล์: ${style.tagline}`,
    `รูปแบบการนำเสนอ: ${style.presentationMode} · ความยาวเป้าหมาย ~${targetSec} วินาที · โทน: ${style.fitTags.moods.join(", ") || "กระชับชวนดูจนจบ"}`,
    blueprint?.structureGuide ? `หลักโครงสร้างบทของสไตล์นี้: ${blueprint.structureGuide}` : "",
    blueprint?.cueNotes?.length ? `จุดสังเกตจังหวะ: ${blueprint.cueNotes.join(" · ")}` : "",
    anatomyLines ? `โครงจังหวะตัดต่อ (Style Anatomy):\n${anatomyLines}` : "",
    sampleScriptBlock,
    "",
    "กติกาเข้มงวด:",
    "- ส่งออกเป็น JSON object เท่านั้น รูปแบบ { \"lines\": string[], \"headline\": string }",
    "- lines ต้องมี 4 ถึง 8 บรรทัด เป็นประโยคพูดจริงภาษาไทยที่ลื่นไหลเป็นธรรมชาติ (1 element = 1 Segment)",
    "- ห้ามมีบรรทัดว่าง ห้ามใส่เลขข้อ (1., 2.) ห้ามใส่ bullet (-) ห้ามใส่คำกำกับฉาก เช่น [Cut to] หรือ (เสียงเอฟเฟกต์)",
    "- บรรทัดแรก (Hook) ต้องหยุดนิ้วได้ใน 3 วิแรก ไม่เกิน 20 คำ ตามสไตล์",
    "- ห้ามนำชื่อ ตัวเลข ผลลัพธ์ หรือคำกล่าวอ้างจากบทตัวอย่างมาเป็นข้อเท็จจริงของหัวข้อใหม่ ใช้ตัวอย่างเป็นโครงจังหวะเท่านั้น",
    "- รักษาคำปฏิเสธ เงื่อนไข และความไม่แน่นอนของหัวข้อ เช่น ไม่ ยังไม่ ถ้า อาจ โดยไม่ตัดจนความหมายเปลี่ยน",
    statCueInstruction,
    "- บรรทัดสุดท้ายปิดด้วยประเด็นชวนคิดหรือ CTA ที่กลมกลืน",
    "- headline เป็นพาดหัวสั้น 4-8 คำ สำหรับขึ้นแบนเนอร์บนคลิป",
  ]
    .filter(Boolean)
    .join("\n");
}
