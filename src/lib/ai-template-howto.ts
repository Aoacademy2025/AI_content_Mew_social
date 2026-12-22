/**
 * HERO-212: Shared metadata and chapter timestamps for the 3-minute 16:9
 * screen-recorded Thai walkthrough of AI Templates.
 *
 * Asset: `public/showcase/ai-templates-howto-16x9.mp4` (1920x1080, 3:09, +faststart)
 * Poster: `public/showcase/ai-templates-howto-16x9.jpg`
 */

export const AI_TEMPLATES_HOWTO_VIDEO_SRC = "/showcase/ai-templates-howto-16x9.mp4";
export const AI_TEMPLATES_HOWTO_POSTER_SRC = "/showcase/ai-templates-howto-16x9.jpg";
export const AI_TEMPLATES_HOWTO_DURATION_LABEL = "3 นาที";
export const AI_TEMPLATES_HOWTO_DURATION_SHORT = "3:09";

export interface AiTemplatesHowtoChapter {
  readonly id: string;
  readonly time: string;
  readonly seconds: number;
  readonly title: string;
  readonly detail: string;
}

export const AI_TEMPLATES_HOWTO_CHAPTERS: readonly AiTemplatesHowtoChapter[] = [
  {
    id: "overview",
    time: "00:00",
    seconds: 0,
    title: "AI Templates คืออะไร",
    detail: "ต่างจากคลังสไตล์บนเว็บยังไง ไม่เสียนาทีและไร้ลายน้ำ",
  },
  {
    id: "download",
    time: "00:30",
    seconds: 30,
    title: "รับชุดฟรี & โหลดไฟล์ ZIP",
    detail: "กดรับชุดฟรี 0 เครดิต โหลดจาก My Templates แล้วแตกโฟลเดอร์",
  },
  {
    id: "claude-render",
    time: "01:18",
    seconds: 78,
    title: "เปิดใน Claude / Codex & ลองเรนเดอร์",
    detail: "เลือกโฟลเดอร์ในแท็บ Code แล้วพิมพ์สั่งภาษาไทยจนได้คลิป",
  },
  {
    id: "custom-clip",
    time: "02:09",
    seconds: 129,
    title: "ใส่บทจาก HERO Script ทำคลิปจริง",
    detail: "เปลี่ยนเป็นบทพูดของคุณเองแล้วส่งออก MP4 แนวตั้ง 9:16 พร้อมโพสต์",
  },
] as const;

/**
 * Resolve the active chapter index for a given playback position in seconds.
 */
export function resolveActiveHowtoChapter(
  currentTimeSec: number,
  chapters: readonly AiTemplatesHowtoChapter[] = AI_TEMPLATES_HOWTO_CHAPTERS,
): number {
  if (!Number.isFinite(currentTimeSec) || currentTimeSec < 0 || chapters.length === 0) {
    return 0;
  }
  let active = 0;
  for (let i = 0; i < chapters.length; i += 1) {
    if (currentTimeSec + 0.25 >= chapters[i]!.seconds) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}
