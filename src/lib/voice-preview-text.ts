import type { GeminiVoice } from "./gemini-voices";

export function voicePreviewText(gender?: GeminiVoice["gender"]) {
  const greeting = gender === "Female" ? "สวัสดีค่ะ " : gender === "Male" ? "สวัสดีครับ " : "";
  return greeting + "นี่คือตัวอย่างเสียงสำหรับวิดีโอของคุณ";
}
