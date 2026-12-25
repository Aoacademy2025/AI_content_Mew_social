import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { prisma } from "@/lib/prisma";
import { apiError } from "@/lib/api-error";
import { DEFAULT_GEMINI_VOICE, resolveGeminiVoiceId } from "@/lib/gemini-voices";
import { resolveGeminiKey, KeyRequiredError } from "@/lib/gemini-key";
import { checkMinuteQuota, reserveMinutes } from "@/lib/minute-limits";
import { shouldCheckTtsMinuteQuota } from "@/lib/tts-minute-admission";
import {
  reserveAiAudioMinutes,
  refundAiAudioMinutes,
  reconcileAiAudioMinutes,
  estimateTtsAudioMinutes,
} from "@/lib/ai-spend-limits";
import { walletFundingForCurrentRequest } from "@/lib/mcp/video-job-funding";
import { getGeminiErrorInfo } from "@/lib/gemini-errors";
import {
  callGeminiTts,
  geminiNoAudioFailure,
  GEMINI_TTS_NO_AUDIO,
  GEMINI_TTS_38_MODEL,
} from "@/lib/gemini-tts-provider.server";
import {
  resolveGeminiTtsSegmentConcurrency,
  synthesizeGeminiTtsSegments,
  regenerateGeminiTtsOutliers,
} from "@/lib/gemini-tts-segmented";
import { resolveGeminiVoiceStyle, applyVoiceStyle } from "@/lib/gemini-voice-styles";
import { finalizeTtsPcm } from "@/lib/pcm-tail-fade";
import { isInternalAiBetaEnabledFor } from "@/lib/internal-ai-access";
import { recordTelemetryEvent } from "@/lib/telemetry";
import {
  splitScriptForTts,
  mergeSegmentTiming,
  charsPerSecGuard,
  pcmDurationMs,
} from "@/lib/tts-timing";
import path from "path";
import fs from "fs";
import { execFile } from "child_process";
import { getFfmpegPath } from "@/lib/ffmpeg-path";
import {
  cachedVoicePreview,
  getVoicePreviewCachePath,
  normalizeVoicePreviewText,
} from "@/lib/voice-preview-cache";

export const maxDuration = 300;
export const runtime = "nodejs";

// Time budget for the segmented pass. It must leave room for the single-call
// fail-open below to still complete inside the proxy window when segments
// keep hitting free-tier RPM waits.
const SEGMENTED_BUDGET_MS = 240_000;

// Map a failed call to the exact user-facing responses this route has always
// returned (text unchanged — the editor surfaces these verbatim).
// `managed` = true when Gemini runs on the platform key (MANAGED_GEMINI=1).
// In that case a failure is a platform issue — don't tell the user to fix their key.
function geminiErrorResponse(status: number, errBody: string, managed = false) {
  if (errBody === GEMINI_TTS_NO_AUDIO) {
    const failure = geminiNoAudioFailure(managed);
    return NextResponse.json(failure.body, { status: failure.status });
  }
  if (status === 401) {
    if (managed) {
      return NextResponse.json({
        error: "ระบบ TTS ขัดข้องชั่วคราว — กรุณาลองใหม่อีกครั้งหรือแจ้งทีมงาน",
      }, { status: 503 });
    }
    return NextResponse.json({
      error: "Gemini API Key ไม่ถูกต้อง — Key นี้ไม่มีสิทธิ์ใช้ TTS preview models (ลองทั้ง 3 models แล้ว). กรุณาสร้าง key ใหม่จาก aistudio.google.com แล้วใส่ใน Settings",
      missingKey: "gemini",
    }, { status: 401 });
  }
  if (status === 403) {
    if (managed) {
      return NextResponse.json({
        error: "ระบบ TTS ขัดข้องชั่วคราว — กรุณาลองใหม่อีกครั้งหรือแจ้งทีมงาน",
        retryable: false,
      }, { status: 503 });
    }
    // Distinguish "API not enabled" from "key valid but lacks TTS access"
    const isApiDisabled = errBody.includes("SERVICE_DISABLED") || errBody.includes("has not been used") || errBody.includes("PERMISSION_DENIED");
    if (isApiDisabled) {
      return NextResponse.json({
        error: "Generative Language API ยังไม่ได้เปิดในโปรเจกต์ Google Cloud ของคุณ → เข้า console.cloud.google.com → APIs & Services → Library → ค้น 'Generative Language API' → Enable",
        retryable: false,
      }, { status: 403 });
    }
    return NextResponse.json({
      error: "Gemini key นี้ไม่มีสิทธิ์ใช้ TTS preview models — ลองสร้าง key ใหม่ที่ aistudio.google.com/apikey หรือสลับเป็น ElevenLabs",
      retryable: false,
    }, { status: 403 });
  }
  if (status === 404) {
    return NextResponse.json({
      error: "ไม่พบ Gemini TTS model ที่ใช้งานได้ในบัญชีของคุณ — ลองสลับเป็น ElevenLabs ก่อน",
      retryable: false,
    }, { status: 404 });
  }
  if (status === 429) {
    const info = getGeminiErrorInfo(errBody, status);
    return NextResponse.json({
      error: info.userMessage,
      retryable: info.retryable,
      provider: "gemini",
      reason: info.kind,
    }, { status: info.status });
  }
  const info = getGeminiErrorInfo(errBody, status);
  if (info.kind !== "unknown") {
    return NextResponse.json({
      error: info.userMessage,
      retryable: info.retryable,
      provider: "gemini",
      reason: info.kind,
    }, { status: info.status });
  }
  return NextResponse.json({
    error: `Gemini TTS ฝั่ง Google ขัดข้องชั่วคราว (${status}) — ลองอีก 1-2 นาที หรือสลับเป็น ElevenLabs`,
    retryable: true,
  }, { status: 503 });
}

// PCM s16le mono → WAV (44-byte header, same layout this route always wrote)
function wavFromPcm(pcmBuffer: Buffer, sampleRate: number): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  const wavHeader = Buffer.alloc(44);
  wavHeader.write("RIFF", 0);
  wavHeader.writeUInt32LE(36 + pcmBuffer.length, 4);
  wavHeader.write("WAVE", 8);
  wavHeader.write("fmt ", 12);
  wavHeader.writeUInt32LE(16, 16);           // subchunk1 size
  wavHeader.writeUInt16LE(1, 20);            // PCM format
  wavHeader.writeUInt16LE(numChannels, 22);
  wavHeader.writeUInt32LE(sampleRate, 24);
  wavHeader.writeUInt32LE(byteRate, 28);
  wavHeader.writeUInt16LE(blockAlign, 32);
  wavHeader.writeUInt16LE(bitsPerSample, 34);
  wavHeader.write("data", 36);
  wavHeader.writeUInt32LE(pcmBuffer.length, 40);

  return Buffer.concat([wavHeader, pcmBuffer]);
}

function saveWav(wavBuffer: Buffer): { voiceUrl: string; filePath: string } {
  const rendersDir = path.join(process.cwd(), "public", "renders");
  fs.mkdirSync(rendersDir, { recursive: true });
  const filename = `tts-${Date.now()}.wav`;
  const filePath = path.join(rendersDir, filename);
  fs.writeFileSync(filePath, wavBuffer);
  return { voiceUrl: `/api/renders/${filename}`, filePath };
}

// Real pauses via ffmpeg silencedetect (same detector the transcribe route uses
// for chunk planning). Returns both the midpoints (legacy) and the full
// intervals (start/end ms); card boundaries snap to the pause END (speech onset)
// so a caption appears exactly when its words are spoken. Failure → empty (the
// snap is a polish, never a dependency).
function detectSilences(wavPath: string): Promise<{ midpoints: number[]; intervals: { startMs: number; endMs: number }[] }> {
  return new Promise((resolve) => {
    execFile(getFfmpegPath(), [
      "-i", wavPath,
      "-af", "silencedetect=noise=-30dB:d=0.25",
      "-f", "null", "-",
    ], { maxBuffer: 20 * 1024 * 1024, timeout: 30_000 }, (_err, _stdout, stderr) => {
      const midpoints: number[] = [];
      const intervals: { startMs: number; endMs: number }[] = [];
      const re = /silence_start:\s*([\d.]+)[\s\S]*?silence_end:\s*([\d.]+)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stderr || "")) !== null) {
        const start = parseFloat(m[1]);
        const end = parseFloat(m[2]);
        if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
          midpoints.push(Math.round(((start + end) / 2) * 1000));
          intervals.push({ startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) });
        }
      }
      midpoints.sort((a, b) => a - b);
      intervals.sort((a, b) => a.startMs - b.startMs);
      resolve({ midpoints, intervals });
    });
  });
}

// POST /api/videos/tts-gemini
// Body: { text, voiceName? }
// Returns: { voiceUrl, audioDurationMs, timing? }
//   timing (additive — old clients ignore it) = exact-by-arithmetic subtitle
//   timing derived from per-segment PCM durations. Absent when the segmented
//   pass failed and we fell back to a single uninstrumented call — the editor
//   then uses the transcribe fallback as before.
export async function POST(req: Request) {
  // AI-audio ceiling reserve tracking (managed mode). The route reserves an
  // estimate up front (atomic) and settles it (reconcile on success / refund on
  // failure). These outer vars let the top-level catch refund a still-held
  // reserve if generation throws — so a failed call never leaks ceiling minutes
  // (parity with the old "charge only after success"). All no-ops under BYOK.
  let aiReserveUserId: string | null = null;
  let aiReservedMin = 0;
  let aiReserveEnforce = false;
  let aiReserveSettled = true;
  try {
    const authUser = await getCurrentUser();
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = await req.json().catch(() => null);
    const { text, voiceName = DEFAULT_GEMINI_VOICE, preview = false } = body ?? {};
    if (!text?.trim()) return NextResponse.json({ error: "text required" }, { status: 400 });
    const selectedVoice = resolveGeminiVoiceId(voiceName);

    // Get user's Gemini key (managed or BYOK)
    const user = await prisma.user.findUnique({
      where: { id: authUser.id },
      select: { geminiKey: true, plan: true, email: true },
    });
    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });

    // 3.8 + style beta: internal cohort (duckyhero + @aoacademy.co) until
    // GEMINI_TTS_38_PUBLIC=1. Everyone else gets byte-identical behavior:
    // standard chain + style ignored. Server-enforced — UI hiding alone is not
    // the gate.
    const tts38Beta = isInternalAiBetaEnabledFor(
      { email: user.email },
      process.env.GEMINI_TTS_38_PUBLIC === "1",
    );
    const voiceStyle = tts38Beta ? resolveGeminiVoiceStyle(body?.style).id : "neutral";
    const preferFirst = tts38Beta ? GEMINI_TTS_38_MODEL : undefined;
    // Styled calls pin to 2.5-flash: only that model treats the English
    // direction prefix as direction (3.x reads it aloud; no TTS model accepts
    // systemInstruction). Neutral keeps the 3.8-first chain. modelLock wins
    // over preferFirst when set, so the pin holds for the whole clip.
    const styledModelLock = voiceStyle !== "neutral" ? "gemini-2.5-flash-preview-tts" : undefined;
    let apiKey: string;
    let geminiMode: "managed" | "byok";
    try {
      const resolved = resolveGeminiKey(user);
      apiKey = resolved.key;
      geminiMode = resolved.mode;
    } catch (e) {
      if (e instanceof KeyRequiredError) {
        return NextResponse.json({ code: "KEY_REQUIRED", action: "/settings?tab=api-keys" }, { status: 409 });
      }
      throw e;
    }

    // Telemetry: key mode adoption (fire-and-forget — must not block or throw)
    recordTelemetryEvent(authUser.id, {
      name: "gemini_key_mode",
      category: "product",
      source: "server",
      properties: { mode: geminiMode, plan: user.plan },
    }).catch(() => {});

    // Managed mode = server Gemini key = OUR spend → enforce the AI-audio ceiling.
    // BYOK (enforceAi=false) → reserve always-allows with NO DB touch + reconcile is
    // a no-op (byte-identical).
    const enforceAi = geminiMode === "managed";

    // Settle helpers for the up-front AI-audio reserve. markReserved arms the
    // outer-scope refund tracking; settleReconcile adjusts the held reserve to the
    // real audio length on success; settleRefund gives the whole reserve back on a
    // failure return. enforceAi=false → reconcile is a no-op and refund is skipped,
    // so BYOK touches the DB exactly as before (byte-identical).
    const markReserved = (minutes: number) => {
      aiReserveUserId = authUser.id;
      aiReservedMin = minutes;
      aiReserveEnforce = enforceAi;
      aiReserveSettled = false;
    };
    const settleRefund = async () => {
      if (!aiReserveSettled && aiReserveEnforce && aiReservedMin > 0) {
        await refundAiAudioMinutes(authUser.id, aiReservedMin).catch(() => {});
      }
      aiReserveSettled = true;
    };
    const settleReconcile = async (actualMinutes: number) => {
      await reconcileAiAudioMinutes(authUser.id, aiReservedMin, actualMinutes, { enforce: enforceAi });
      aiReserveSettled = true;
    };

    if (preview === true) {
      const previewText = normalizeVoicePreviewText(text);
      const cache = getVoicePreviewCachePath({
        provider: "gemini",
        userId: authUser.id,
        // Style rides in the hashed key only when styled, so existing neutral
        // previews keep hitting their cache byte-identically.
        voiceKey: voiceStyle === "neutral" ? selectedVoice : `${selectedVoice}:${voiceStyle}`,
        text: previewText,
        ext: "wav",
        // v3: v2 may contain WAV headers/C2PA rendered as PCM or trimmed speech.
        // Regenerate with decoded samples; leave existing media untouched.
        cacheVersion: "v3",
      });
      const cached = cachedVoicePreview(cache.filePath, cache.voiceUrl);
      if (cached) return NextResponse.json({ ...cached, preview: true });

      // Cache MISS = fresh server-key spend. Reserve an ESTIMATE up front (atomic)
      // so randomized preview text can't loop-burn Gemini past the ceiling via a
      // read-only peek (the audit's CRITICAL preview hole) — concurrent previews
      // now each consume a real slice of the ceiling. Reconciled to the real audio
      // length after success; refunded on failure. enforceAi=false (BYOK) → no DB
      // touch (byte-identical).
      const previewEstMin = estimateTtsAudioMinutes(previewText);
      const previewReserve = await reserveAiAudioMinutes(authUser.id, previewEstMin, { enforce: enforceAi });
      if (!previewReserve.allowed) return NextResponse.json({ code: "QUOTA_AI_AUDIO", message: previewReserve.message }, { status: 429 });
      markReserved(previewEstMin);
      // Styled preview rides the pinned 2.5-flash model (prefix honored as
      // direction there); estimate/reconcile below use the original text. A
      // styled failure falls back to neutral rather than erroring the user —
      // tone is beta polish, voice is the product.
      const styledPreviewText = applyVoiceStyle(previewText, voiceStyle);
      let r = await callGeminiTts(apiKey, styledPreviewText, selectedVoice, styledModelLock, undefined, {}, preferFirst);
      if (!r.ok && styledModelLock) {
        console.warn(`[tts-gemini] styled preview failed (${r.status}) — falling back to neutral`);
        r = await callGeminiTts(apiKey, previewText, selectedVoice, undefined, undefined, {}, preferFirst);
      }
      if (!r.ok) { await settleRefund(); return geminiErrorResponse(r.status, r.errBody, geminiMode === "managed"); }
      // Finalize decoded PCM BEFORE measuring: durations
      // must describe the bytes actually written, or subtitles drift.
      const finalPreviewPcm = finalizeTtsPcm(r.pcm, r.sampleRate);
      fs.writeFileSync(cache.filePath, wavFromPcm(finalPreviewPcm, r.sampleRate));
      await settleReconcile(pcmDurationMs(finalPreviewPcm.length, r.sampleRate) / 60_000);
      return NextResponse.json({
        voiceUrl: cache.voiceUrl,
        audioDurationMs: Math.round(pcmDurationMs(finalPreviewPcm.length, r.sampleRate)),
        preview: true,
        cached: false,
      });
    }

    // Legacy-only fail-fast check. With MINUTE_QUOTA=1 the queued base render owns
    // the atomic minutes-or-credits settlement; blocking here would reject users
    // who intentionally bought overflow credits before that settlement can run.
    if (shouldCheckTtsMinuteQuota(geminiMode, process.env.MINUTE_QUOTA === "1")) {
      const quota = await checkMinuteQuota(authUser.id);
      if (!quota.allowed) {
        return NextResponse.json({ code: "QUOTA_MINUTES", message: quota.message }, { status: 409 });
      }
    }

    // IRON RULE: fullText is the one string both TTS and subtitles see.
    // Chunks are exact contiguous slices of it (concat === fullText).
    const fullText: string = (text as string).trim();

    // AI-audio ceiling (managed): bounds server-Gemini TTS spend independently of
    // render minutes (TTS is a separate, loopable endpoint, and there is NO global
    // render queue so concurrent re-rolls really race). Reserve an ESTIMATE from the
    // script up front — ATOMICALLY — so racing calls can't all pass a read-only peek
    // and overshoot the ceiling (transcribe already reserves atomically). Reconciled
    // to the real audio length after generation; refunded in full on any failure.
    // enforceAi=false (BYOK) → no DB touch (byte-identical).
    const estMin = estimateTtsAudioMinutes(fullText);
    const walletFunding = enforceAi
      ? await walletFundingForCurrentRequest(authUser.id)
      : { allowed: false as const };
    const aiReserve = await reserveAiAudioMinutes(authUser.id, estMin, {
      enforce: enforceAi,
      allowOverCeiling: walletFunding.allowed,
    });
    if (!aiReserve.allowed) return NextResponse.json({ code: "QUOTA_AI_AUDIO", message: aiReserve.message }, { status: 429 });
    markReserved(estMin);

    const chunks = splitScriptForTts(fullText);
    const deadline = Date.now() + SEGMENTED_BUDGET_MS;
    const segmentConcurrency = resolveGeminiTtsSegmentConcurrency(geminiMode);
    console.log(`[tts-gemini] script ${fullText.length} chars → ${chunks.length} segment(s) (concurrency=${segmentConcurrency})`);

    // ---- Segmented pass (a 1-chunk short clip is the same flow, just N=1) ----
    // HERO-216: Segment 0 locks modelLock/sampleRate; remaining segments run with bounded
    // concurrency for managed keys (3 default) and serial (1) for BYOK free-tier safety.
    const segmented = await synthesizeGeminiTtsSegments({
      chunks,
      initialModelLock: styledModelLock,
      concurrency: segmentConcurrency,
      deadline: chunks.length > 1 ? deadline : undefined,
      synthesizeOne: (_idx, chunk, lockedModel) =>
        callGeminiTts(
          apiKey,
          applyVoiceStyle(chunk.text, voiceStyle),
          selectedVoice,
          lockedModel,
          chunks.length > 1 ? deadline : undefined,
          {},
          preferFirst,
        ),
      finalizePcm: finalizeTtsPcm,
      measureDurationMs: pcmDurationMs,
      onSegmentDone: ({ index, total, durationMs, text: chunkText }) => {
        const spoken = chunkText.replace(/\s+/g, "").length;
        console.log(`[tts-gemini] seg ${index + 1}/${total}: ${durationMs}ms, ${spoken} chars, ${(spoken / Math.max(durationMs, 1) * 1000).toFixed(1)} cps`);
      },
    });

    if (!segmented.ok && chunks.length === 1 && segmented.firstChunkError) {
      // A 1-chunk clip has no fallback that differs from what just failed —
      // surface the mapped error exactly like the old single-call route.
      await settleRefund();
      return geminiErrorResponse(
        segmented.firstChunkError.status,
        segmented.firstChunkError.errBody,
        geminiMode === "managed",
      );
    }

    let pcms: Buffer[] | null = segmented.ok ? segmented.pcms : null;
    const durations: number[] = segmented.ok ? segmented.durations : [];
    const sampleRate = segmented.ok ? segmented.sampleRate : 0;
    const modelLock: string | undefined = segmented.ok ? segmented.modelLock : styledModelLock;
    let failOpen = segmented.ok ? "" : segmented.failOpen;

    // ---- Deterministic desync guard: retry segments whose speaking rate is
    // an outlier (API returned truncated/repeated audio for that chunk) ----
    if (pcms && chunks.length > 1) {
      const GUARD_ROUNDS = 3; // 2 regeneration rounds, then fail open
      for (let round = 1; round <= GUARD_ROUNDS; round++) {
        const outliers = charsPerSecGuard(chunks.map((c, i) => ({ text: c.text, durationMs: durations[i] })));
        if (outliers.length === 0) break;
        if (round === GUARD_ROUNDS) {
          failOpen = `guard still failing after retries: [${outliers.join(", ")}]`;
          pcms = null;
          break;
        }
        console.warn(`[tts-gemini] guard round ${round}: segments off cps median: [${outliers.join(", ")}] — retrying those`);
        await regenerateGeminiTtsOutliers({
          outlierIndices: outliers,
          chunks,
          pcms,
          durations,
          sampleRate,
          concurrency: segmentConcurrency,
          deadline,
          synthesizeOne: (_idx, chunk) =>
            callGeminiTts(apiKey, applyVoiceStyle(chunk.text, voiceStyle), selectedVoice, modelLock, deadline, {}, preferFirst),
          finalizePcm: finalizeTtsPcm,
          measureDurationMs: pcmDurationMs,
          onRegenerated: ({ index, durationMs }) => {
            console.log(`[tts-gemini] guard: seg ${index + 1} regenerated → ${durationMs}ms`);
          },
        });
      }
    }

    // ---- Fail-open: segmented pass broke → one plain call, no timing.
    // The editor sees no `timing` and uses the transcribe fallback, i.e.
    // exactly the pre-PR-B behavior. Users never lose TTS to this feature. ----
    if (!pcms) {
      console.warn(`[tts-gemini] fail-open → single call (${failOpen})`);
      let r = await callGeminiTts(apiKey, applyVoiceStyle(fullText, voiceStyle), selectedVoice, styledModelLock, undefined, {}, preferFirst);
      if (!r.ok && styledModelLock) {
        console.warn(`[tts-gemini] styled fail-open failed (${r.status}) — falling back to neutral`);
        r = await callGeminiTts(apiKey, fullText, selectedVoice, undefined, undefined, {}, preferFirst);
      }
      if (!r.ok) { await settleRefund(); return geminiErrorResponse(r.status, r.errBody, geminiMode === "managed"); }
      const finalFailOpen = finalizeTtsPcm(r.pcm, r.sampleRate);
      const failOpenDurationMs = Math.round(pcmDurationMs(finalFailOpen.length, r.sampleRate));
      // Write the WAV FIRST, then reserve render minutes — same MON-6 ordering as
      // the success path: a failed disk write can't leak render minutes because the
      // reserve never runs, and the still-un-settled AI-audio reserve is refunded by
      // the outer catch on a throw.
      const { voiceUrl, filePath } = saveWav(wavFromPcm(finalFailOpen, r.sampleRate));
      // Reserve minutes AFTER the WAV exists (managed users only).
      // When MINUTE_QUOTA is on, the render route reserves minutes by output duration
      // instead — skip here so the same video isn't charged twice (TTS + render).
      // Flag off → unchanged: managed still reserves at TTS time.
      if (geminiMode === "managed" && process.env.MINUTE_QUOTA !== "1") {
        const minutes = Math.max(1, Math.ceil(failOpenDurationMs / 60_000));
        const reserved = await reserveMinutes(authUser.id, minutes);
        if (!reserved.allowed) {
          try { fs.unlinkSync(filePath); } catch {}
          await settleRefund();
          return NextResponse.json({ code: "QUOTA_MINUTES", message: reserved.message }, { status: 409 });
        }
        // Telemetry: minute burn (fire-and-forget)
        recordTelemetryEvent(authUser.id, {
          name: "minute_reserve",
          category: "product",
          source: "server",
          properties: { minutes, remaining: reserved.remaining, plan: user.plan },
        }).catch(() => {});
      }
      await settleReconcile(failOpenDurationMs / 60_000);
      return NextResponse.json({
        voiceUrl,
        audioDurationMs: failOpenDurationMs,
      });
    }

    // ---- Success: concat PCM, write one WAV, return exact timing ----
    // Round cumulative sample boundaries, not individual durations: fractional
    // milliseconds otherwise accumulate across segments and drift from the WAV.
    let totalPcmBytes = 0;
    const segments = mergeSegmentTiming(chunks.map((c, i) => {
      const startMs = Math.round(pcmDurationMs(totalPcmBytes, sampleRate));
      totalPcmBytes += pcms[i].length;
      return { text: c.text, durationMs: Math.round(pcmDurationMs(totalPcmBytes, sampleRate)) - startMs };
    }));
    const audioDurationMs = Math.round(pcmDurationMs(totalPcmBytes, sampleRate));
    // Write the WAV FIRST, then reserve render minutes. If the disk write throws
    // (disk-full — real on this box), reserveMinutes never runs, so a failed save
    // can't leak render minutes to the outer catch (MON-6). The AI-audio reserve is
    // still un-settled at this point, so a throw here refunds it via the catch. On a
    // quota-minutes loss we unlink the just-written WAV so nothing is orphaned.
    const { voiceUrl, filePath } = saveWav(wavFromPcm(Buffer.concat(pcms), sampleRate));
    // Reserve minutes AFTER the WAV exists (managed users only).
    // When MINUTE_QUOTA is on, the render route reserves minutes by output duration
    // instead — skip here so the same video isn't charged twice (TTS + render).
    // Flag off → unchanged: managed still reserves at TTS time.
    if (geminiMode === "managed" && process.env.MINUTE_QUOTA !== "1") {
      const minutes = Math.max(1, Math.ceil(audioDurationMs / 60_000));
      const reserved = await reserveMinutes(authUser.id, minutes);
      if (!reserved.allowed) {
        try { fs.unlinkSync(filePath); } catch {}
        await settleRefund();
        return NextResponse.json({ code: "QUOTA_MINUTES", message: reserved.message }, { status: 409 });
      }
      // Telemetry: minute burn (fire-and-forget)
      recordTelemetryEvent(authUser.id, {
        name: "minute_reserve",
        category: "product",
        source: "server",
        properties: { minutes, remaining: reserved.remaining, plan: user.plan },
      }).catch(() => {});
    }
    await settleReconcile(audioDurationMs / 60_000);
    const sil = await detectSilences(filePath).catch(() => ({ midpoints: [] as number[], intervals: [] as { startMs: number; endMs: number }[] }));
    console.log(`[tts-gemini] done: ${chunks.length} segment(s), ${audioDurationMs}ms total, ${sil.intervals.length} silences`);
    return NextResponse.json({
      voiceUrl,
      audioDurationMs,
      timing: { provider: "gemini" as const, segments, chars: null, silences: sil.midpoints, silenceIntervals: sil.intervals },
    });
  } catch (error) {
    // Generation threw after the up-front reserve → refund it so a crash never
    // leaks ceiling minutes (managed only; BYOK never held a reserve).
    if (!aiReserveSettled && aiReserveEnforce && aiReserveUserId && aiReservedMin > 0) {
      await refundAiAudioMinutes(aiReserveUserId, aiReservedMin).catch(() => {});
    }
    console.error("[tts-gemini] top-level error:", error);
    return apiError({ route: "POST /api/videos/tts-gemini", error, notifyUser: true });
  }
}
