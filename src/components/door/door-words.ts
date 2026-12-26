/** The clip that sits on the paper when nobody has chosen one. */
export const FIRST_CLIP = "unboxing";

/** Samples a person can have touched on the home page: `/register?clip=<id>`. Anything else in the address is ignored. */
const CLIPS = ["unboxing", "ayutthaya", "chaophraya", "coffee-comic", "first-100k", "rainy-chat"];

export function chosenClip(search: string): string | null {
  const clip = new URLSearchParams(search).get("clip");
  return clip && CLIPS.includes(clip) ? clip : null;
}

/** The headline. "Make a clip like this one" is said only to someone who chose a clip. */
export const DOOR_WORDS: Record<"login" | "register" | "chosen" | "failed", { text: string; k?: number }[]> = {
  login: [{ text: "เข้าสู่ระบบ", k: 1.3 }],
  register: [{ text: "ทำคลิปแรก" }, { text: "ฟรีได้เลย", k: 1.12 }],
  chosen: [{ text: "อยากได้แบบนี้" }, { text: "มาทำกันเลย", k: 1.12 }],
  failed: [{ text: "เข้าไม่สำเร็จ" }, { text: "ลองอีกครั้ง", k: 1.2 }],
};
