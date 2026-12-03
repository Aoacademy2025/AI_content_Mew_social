/**
 * Throttled progress + liveness-heartbeat forwarder for `runRender`.
 *
 * `render-worker.ts` derives its stall watchdog (`STALL_MS = 120_000ms`) exclusively
 * from invocations of `onProgress`. Fast FFmpeg compositors (`fast-broll-compositor.ts`
 * and `burn-overlay-compositor.ts`) run `heartbeatTimer` every 10s re-emitting the
 * current percentage during long FFmpeg stages (e.g. Stage 3 associative xfade batching
 * of 60 B-roll segments).
 *
 * A naive `if (rounded !== lastProgress)` deduplicator drops every repeated heartbeat,
 * causing the stall watchdog to SIGKILL healthy long renders at 75% (HERO-145).
 *
 * Forwarding whenever integer `pct` changes, `phase` changes, OR `>= 9_000ms` has
 * elapsed since the last forward guarantees every 10s compositor heartbeat (accounting
 * for Node timer jitter) reaches `render-worker` while still suppressing high-frequency
 * frame-by-frame DB writes.
 */
export const RENDER_PROGRESS_HEARTBEAT_INTERVAL_MS = 9_000;

export interface RenderProgressForwarder {
  report(pct: number, phase?: string): boolean;
  reset(): void;
}

export function createRenderProgressForwarder(
  emit: (pct: number, phase: string) => void,
  opts?: {
    heartbeatIntervalMs?: number;
    now?: () => number;
  },
): RenderProgressForwarder {
  const heartbeatIntervalMs = Math.max(
    1,
    opts?.heartbeatIntervalMs ?? RENDER_PROGRESS_HEARTBEAT_INTERVAL_MS,
  );
  const now = opts?.now ?? Date.now;

  let lastRoundedPct = -1;
  let lastPhase = "";
  let lastForwardedAt = Number.NEGATIVE_INFINITY;

  return {
    report(pct: number, phase = "rendering"): boolean {
      const rounded = Math.round(pct);
      const ts = now();
      const changed = rounded !== lastRoundedPct || phase !== lastPhase;
      const heartbeatDue = ts - lastForwardedAt >= heartbeatIntervalMs;
      if (!changed && !heartbeatDue) {
        return false;
      }
      lastRoundedPct = rounded;
      lastPhase = phase;
      lastForwardedAt = ts;
      emit(pct, phase);
      return true;
    },
    reset(): void {
      lastRoundedPct = -1;
      lastPhase = "";
      lastForwardedAt = Number.NEGATIVE_INFINITY;
    },
  };
}
