/**
 * HERO-205 — the last subtitle card ends with the speech, not with the audio file.
 * Fixtures are the anonymized timings of real customer upload clips (2026-12-16..19).
 * Run: tsx scripts/verify-hero-205-caption-speech-tail.ts
 */
import { readFileSync } from "node:fs";
import {
  CAPTION_SPEECH_TAIL_PAD_MS,
  captionTailTargetMs,
  clampLastCaptionToSpeechEnd,
} from "../src/lib/caption-speech-tail";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed += 1;
}
const lastEnd = (prevEnd: number, start: number, end: number, audio: number, spoken?: number) =>
  clampLastCaptionToSpeechEnd(
    [{ startMs: prevEnd - 2_000, endMs: prevEnd }, { startMs: start, endMs: end }],
    audio,
    spoken,
  ).at(-1)!.endMs;

// Real clips: last card stretched over a silent outro → trimmed to speech end + pad.
check("upload 41.3 s clip: card ends at speech end + pad",
  lastEnd(28_985, 29_895, 41_300, 41_300, 33_632) === 33_632 + CAPTION_SPEECH_TAIL_PAD_MS);
check("upload 91.5 s clip: card ends at speech end + pad",
  lastEnd(72_351, 72_931, 91_520, 91_520, 83_742) === 83_742 + CAPTION_SPEECH_TAIL_PAD_MS);
check("upload 69.3 s clip (real CTA line): card ends at speech end + pad",
  lastEnd(61_300, 61_820, 69_270, 69_270, 63_514) === 63_514 + CAPTION_SPEECH_TAIL_PAD_MS);

// Old protection kept: a card Gemini ended early is still stretched — to the speech end.
check("short card is stretched to speech end, not audio end",
  lastEnd(28_000, 29_000, 31_000, 41_300, 33_632) === 33_632 + CAPTION_SPEECH_TAIL_PAD_MS);

// No measured trailing silence → unchanged behaviour (stretch to the audio end).
check("no trailing silence (spoken == audio): stretch to audio end",
  lastEnd(38_000, 38_500, 40_000, 41_300, 41_300) === 41_300);
check("no speech coverage: stretch to audio end", lastEnd(38_000, 38_500, 40_000, 41_300) === 41_300);
check("TTS-like 100 ms tail: target capped at the audio end",
  captionTailTargetMs(41_300, 41_200) === 41_300);

// A card that starts after the speech end keeps a readable minimum, never vanishes.
check("late card keeps 1 s on screen", lastEnd(33_000, 34_000, 41_300, 41_300, 33_632) === 35_000);
// Never past the audio.
check("overshoot clamps to audio end", lastEnd(38_000, 38_500, 45_000, 41_300) === 41_300);
check("invalid spokenEnd ignored", captionTailTargetMs(41_300, Number.NaN) === 41_300);

// Route wiring: every last-card stretch uses the speech-end target.
const route = readFileSync(new URL("../src/app/api/videos/transcribe/route.ts", import.meta.url), "utf8");
check("route no longer defines the audio-end stretch", !route.includes("function clampLastCaptionToAudioEnd"));
check("route clamps the last card to the speech end on both paths",
  (route.match(/clampLastCaptionToSpeechEnd\(/g) ?? []).length === 2);
check("sanitizeCaptionsTimeline gets the speech-end target at both call sites",
  (route.match(/captionTailTargetMs\(/g) ?? []).length === 2);
check("sanitizeCaptionsTimeline stretches only to the tail target",
  route.includes("const stretchTo = Math.min(totalMs, tailTargetMs);"));

if (failed > 0) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nHERO-205 caption speech tail: all checks passed");
