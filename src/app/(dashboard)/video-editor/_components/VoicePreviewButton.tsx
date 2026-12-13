"use client";

import React from "react";
import { Loader2, Pause, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { TtsProvider } from "@/lib/tts-providers";
import { resolveGeminiVoice, type GeminiVoice } from "@/lib/gemini-voices";
import { startPlayback } from "@/lib/media-playback";
import { voicePreviewText } from "@/lib/voice-preview-text";
import { HERO_VOICE_NAME } from "@/lib/hero-voice-brand";

type PreviewResponse = {
  voiceUrl?: string;
  error?: string;
  missingKey?: string;
  code?: string;
};

type VoicePreviewProps = {
  provider: TtsProvider;
  geminiVoiceName: string;
  geminiVoiceStyle?: string;
  voiceId: string;
  omniVoiceId?: string;
  omniPreviewUrl?: string;
  onPlanError?: (msg: string) => void;
  onRequestError?: (data: PreviewResponse) => boolean;
  className?: string;
};

export function VoicePreviewButton(props: VoicePreviewProps) {
  const { provider, geminiVoiceName, geminiVoiceStyle = "neutral", voiceId, omniVoiceId, omniPreviewUrl } = props;
  const voice = resolveGeminiVoice(geminiVoiceName);
  // Each selection owns its request, audio and replay URL, even when switching A → B → A.
  const selection = provider === "gemini" ? [voice.id, geminiVoiceStyle]
    : provider === "omnivoice" ? [omniVoiceId, omniPreviewUrl] : [voiceId.trim()];
  return <Preview key={JSON.stringify([provider, ...selection])} {...props} voice={voice} />;
}

function Preview({
  provider, voice, geminiVoiceStyle = "neutral", voiceId, omniPreviewUrl,
  onPlanError, onRequestError, className,
}: VoicePreviewProps & { voice: GeminiVoice }) {
  const [loading, setLoading] = React.useState(false);
  const [playing, setPlaying] = React.useState(false);
  const [previewUrl, setPreviewUrl] = React.useState("");
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const request = React.useRef<AbortController | null>(null);

  React.useLayoutEffect(() => () => {
    request.current?.abort();
    audioRef.current?.pause();
    audioRef.current = null;
  }, []);

  async function playUrl(url: string) {
    audioRef.current?.pause();
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      setLoading(false);
      setPlaying(false);
    };
    audio.onerror = () => {
      if (audioRef.current !== audio) return;
      audioRef.current = null;
      setPreviewUrl("");
      setLoading(false);
      setPlaying(false);
      toast.error("เล่นเสียงตัวอย่างไม่สำเร็จ");
    };
    setLoading(true);
    const started = await startPlayback(audio);
    if (audioRef.current !== audio) return;
    setPlaying(started);
    setLoading(false);
    if (!started) toast.error("เบราว์เซอร์ไม่อนุญาตให้เล่นเสียง ลองกดอีกครั้ง");
  }

  async function runPreview() {
    if (playing) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlaying(false);
      return;
    }
    if (previewUrl) {
      await playUrl(previewUrl);
      return;
    }
    if (provider === "elevenlabs" && !voiceId.trim()) {
      toast.error("ใส่ ElevenLabs Voice ID ก่อนฟังตัวอย่าง");
      return;
    }
    if (provider === "omnivoice") {
      if (!omniPreviewUrl) {
        toast.error(`ยังเตรียมเสียงตัวอย่าง ${HERO_VOICE_NAME} ไม่สำเร็จ`);
        return;
      }
      setPreviewUrl(omniPreviewUrl);
      await playUrl(omniPreviewUrl);
      return;
    }

    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const endpoint = provider === "gemini"
        ? "/api/videos/tts-gemini"
        : "/api/videos/tts";
      const res = await fetch(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(provider === "gemini"
          ? { preview: true, text: voicePreviewText(voice.gender), voiceName: voice.id, ...(geminiVoiceStyle !== "neutral" ? { style: geminiVoiceStyle } : {}) }
          : { preview: true, text: voicePreviewText(), voiceId: voiceId.trim(), languageCode: "th" }),
      });
      const data = await res.json().catch(() => ({} as PreviewResponse)) as PreviewResponse;
      if (controller.signal.aborted) return;
      if (!res.ok && onRequestError?.(data)) return;
      if (res.status === 403 && onPlanError) {
        onPlanError(data.error ?? "ฟีเจอร์นี้ใช้ได้เฉพาะแผน Pro");
        return;
      }
      if (!res.ok || !data.voiceUrl) {
        if (data.missingKey === "gemini" || data.code === "KEY_REQUIRED") toast.error("เพิ่ม Gemini API key ใน Settings ก่อน");
        else if (data.missingKey === "elevenlabs") toast.error("เพิ่ม ElevenLabs API key ใน Settings ก่อน");
        else toast.error(data.error ?? "สร้างเสียงตัวอย่างไม่สำเร็จ");
        return;
      }
      setPreviewUrl(data.voiceUrl);
      await playUrl(data.voiceUrl);
    } catch {
      if (!controller.signal.aborted) toast.error("สร้างเสียงตัวอย่างไม่สำเร็จ");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={runPreview}
      disabled={loading}
      aria-busy={loading}
      aria-pressed={playing}
      aria-label={loading ? "กำลังเตรียมเสียงตัวอย่าง" : playing ? "หยุดเสียงตัวอย่าง" : "ฟังเสียงตัวอย่าง"}
      className={cn(
        "mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 lg:min-h-9",
        playing
          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
          : "border-[#2a2a36] bg-[#1a1a22] text-slate-400 hover:border-violet-500/35 hover:text-violet-300",
        loading && "cursor-wait opacity-70",
        className,
      )}
      title={playing ? "หยุดเสียงตัวอย่าง" : "ฟังเสียงตัวอย่าง"}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : playing ? <Pause className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
      {loading ? "กำลังสร้าง..." : playing ? "หยุดตัวอย่าง" : "ฟังตัวอย่าง"}
    </button>
  );
}
