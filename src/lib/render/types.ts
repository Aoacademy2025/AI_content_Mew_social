import type { ResolvedRenderInput } from "@/lib/render/run-render";

export type RenderJobType = "RENDER" | "BURN";
export type RenderJobStatus = "QUEUED" | "RUNNING" | "DONE" | "FAILED" | "CANCELLED";

/**
 * The persisted render payload = the JSON-serializable subset of ResolvedRenderInput.
 * The legacy route fully resolves a ResolvedRenderInput (req-bound asset resolution,
 * baseUrl, absolute URLs, duration/size overrides, bundle entry point) BEFORE enqueue;
 * everything in that shape is plain data/URLs/numbers and JSON-serializable EXCEPT
 * `bundleCache` — a process-level object passed by reference (it has methods) that
 * cannot cross to a separate worker process. So the payload stores every field except
 * `bundleCache`; the worker (next task) reconstructs the full input by adding its OWN
 * process-level bundleCache before calling runRender.
 */
export type RenderPayload = Omit<ResolvedRenderInput, "bundleCache">;

export type RenderResult = {
  videoUrl: string;
  /** Present when `dualTikTokExport` is requested: companion MP4 with identical video stream (`-c:v copy`) + voice/clip-audio/SFX at -14 LUFS and NO BGM. */
  tiktokSoundVideoUrl?: string;
};

export type RenderEngineKind = "fast-burn" | "fast-broll" | "hybrid-motion" | "remotion";

/**
 * HERO-193: Keep render fallback telemetry strictly Zero-PII and free of local file paths,
 * URLs, emails, or arbitrary error messages. Only short identifier-style codes pass through.
 */
export function sanitizeRenderFallbackReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Reject anything containing path separators, URLs, emails, or whitespace-delimited messages.
  if (/[\\/@\s]/.test(trimmed)) return null;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_.:-]/g, "").slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
}
