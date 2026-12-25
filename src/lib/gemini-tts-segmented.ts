import type { GeminiTtsCallResult } from "@/lib/gemini-tts-provider.server";

export const DEFAULT_MANAGED_GEMINI_TTS_CONCURRENCY = 3;
export const MAX_GEMINI_TTS_CONCURRENCY = 4;

/**
 * Resolve segment-level synthesis concurrency for Gemini TTS (HERO-216).
 * - BYOK keys stay strictly serial (`1`) so free-tier RPM limits are never burst.
 * - Managed platform keys default to `3` (overridable via `GEMINI_TTS_SEGMENT_CONCURRENCY`,
 *   clamped to `[1, 4]`) so 3–6 min multi-segment scripts stay well inside the segmented budget
 *   and keep exact per-segment subtitle timing instead of falling open to a slow single call.
 */
export function resolveGeminiTtsSegmentConcurrency(
  mode: "managed" | "byok",
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (mode !== "managed") return 1;
  const raw = Number(env.GEMINI_TTS_SEGMENT_CONCURRENCY);
  if (!Number.isFinite(raw)) return DEFAULT_MANAGED_GEMINI_TTS_CONCURRENCY;
  return Math.max(1, Math.min(MAX_GEMINI_TTS_CONCURRENCY, Math.floor(raw)));
}

export type SynthesizeGeminiTtsSegmentsResult =
  | {
      ok: true;
      pcms: Buffer[];
      durations: number[];
      sampleRate: number;
      modelLock: string | undefined;
    }
  | {
      ok: false;
      failOpen: string;
      firstChunkError?: { status: number; errBody: string };
    };

/**
 * Synthesize Gemini TTS chunks while preserving model-lock and exact chunk order:
 * 1. Chunk 0 runs alone first to pin `modelLock` and `sampleRate` (never mix models mid-clip).
 * 2. Chunks 1..N-1 run with bounded `concurrency`, failing fast on the first segment error,
 *    sample-rate drift, or expired `deadline` so no extra calls launch after abort.
 */
export async function synthesizeGeminiTtsSegments<TChunk extends { text: string }>(input: {
  chunks: readonly TChunk[];
  initialModelLock?: string;
  concurrency: number;
  deadline?: number;
  now?: () => number;
  synthesizeOne: (
    index: number,
    chunk: TChunk,
    modelLock: string | undefined,
  ) => Promise<GeminiTtsCallResult>;
  finalizePcm: (pcm: Buffer, sampleRate: number) => Buffer;
  measureDurationMs: (pcmBytes: number, sampleRate: number) => number;
  onSegmentDone?: (info: { index: number; total: number; durationMs: number; text: string }) => void;
}): Promise<SynthesizeGeminiTtsSegmentsResult> {
  const {
    chunks,
    initialModelLock,
    deadline,
    synthesizeOne,
    finalizePcm,
    measureDurationMs,
    onSegmentDone,
  } = input;
  const now = input.now ?? Date.now;
  const total = chunks.length;
  if (total === 0) {
    return { ok: false, failOpen: "empty chunks" };
  }

  // Segment 0 runs first so all subsequent chunks lock to the exact same model and sample rate.
  const first = await synthesizeOne(0, chunks[0], initialModelLock);
  if (!first.ok) {
    return {
      ok: false,
      failOpen: `segment 1/${total} failed (${first.status})`,
      firstChunkError: { status: first.status, errBody: first.errBody },
    };
  }

  const modelLock = initialModelLock ?? first.model;
  const sampleRate = first.sampleRate;
  const pcms = new Array<Buffer>(total);
  const durations = new Array<number>(total);

  const firstFinal = finalizePcm(first.pcm, sampleRate);
  pcms[0] = firstFinal;
  durations[0] = Math.round(measureDurationMs(firstFinal.length, sampleRate));
  onSegmentDone?.({ index: 0, total, durationMs: durations[0], text: chunks[0].text });

  if (total === 1) {
    return { ok: true, pcms, durations, sampleRate, modelLock };
  }

  const workerCount = Math.min(Math.max(1, Math.floor(input.concurrency)), total - 1);
  let nextIndex = 1;
  let abortedFailOpen: string | null = null;

  const runWorker = async () => {
    while (!abortedFailOpen && nextIndex < total) {
      const idx = nextIndex++;
      if (deadline !== undefined && now() >= deadline) {
        abortedFailOpen = `segment ${idx + 1}/${total} failed (408)`;
        break;
      }
      const res = await synthesizeOne(idx, chunks[idx], modelLock);
      if (abortedFailOpen) break;
      if (!res.ok) {
        abortedFailOpen = `segment ${idx + 1}/${total} failed (${res.status})`;
        break;
      }
      if (res.sampleRate !== sampleRate) {
        abortedFailOpen = `sample rate changed mid-clip (${sampleRate} → ${res.sampleRate})`;
        break;
      }
      const finalSeg = finalizePcm(res.pcm, res.sampleRate);
      pcms[idx] = finalSeg;
      durations[idx] = Math.round(measureDurationMs(finalSeg.length, res.sampleRate));
      onSegmentDone?.({ index: idx, total, durationMs: durations[idx], text: chunks[idx].text });
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  if (abortedFailOpen) {
    return { ok: false, failOpen: abortedFailOpen };
  }

  return { ok: true, pcms, durations, sampleRate, modelLock };
}

/**
 * Regenerate cps-outlier segments with bounded concurrency, preserving exact slot assignment
 * and respecting the shared `deadline`.
 */
export async function regenerateGeminiTtsOutliers<TChunk extends { text: string }>(input: {
  outlierIndices: readonly number[];
  chunks: readonly TChunk[];
  pcms: Buffer[];
  durations: number[];
  sampleRate: number;
  concurrency: number;
  deadline?: number;
  now?: () => number;
  synthesizeOne: (index: number, chunk: TChunk) => Promise<GeminiTtsCallResult>;
  finalizePcm: (pcm: Buffer, sampleRate: number) => Buffer;
  measureDurationMs: (pcmBytes: number, sampleRate: number) => number;
  onRegenerated?: (info: { index: number; durationMs: number }) => void;
}): Promise<void> {
  const {
    outlierIndices,
    chunks,
    pcms,
    durations,
    sampleRate,
    deadline,
    synthesizeOne,
    finalizePcm,
    measureDurationMs,
    onRegenerated,
  } = input;
  if (outlierIndices.length === 0) return;
  const now = input.now ?? Date.now;
  const workerCount = Math.min(Math.max(1, Math.floor(input.concurrency)), outlierIndices.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < outlierIndices.length) {
      if (deadline !== undefined && now() >= deadline) break;
      const idx = outlierIndices[cursor++];
      const res = await synthesizeOne(idx, chunks[idx]);
      if (res.ok && res.sampleRate === sampleRate) {
        const finalGuard = finalizePcm(res.pcm, sampleRate);
        pcms[idx] = finalGuard;
        durations[idx] = Math.round(measureDurationMs(finalGuard.length, sampleRate));
        onRegenerated?.({ index: idx, durationMs: durations[idx] });
      }
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
}
