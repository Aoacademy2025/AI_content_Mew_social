import {
  SERVICE_SECRET_HEADER,
  SERVICE_ACTAS_HEADER,
  SERVICE_VIDEO_JOB_HEADER,
} from "@/lib/mcp/service-actor";
import { Agent, fetch as undiciFetch } from "undici";
import { INTERNAL_TRANSCRIBE_DEADLINE_HEADER } from "@/lib/transcribe-deadline";

const BASE = process.env.MCP_INTERNAL_BASE_URL || "http://127.0.0.1:3000";

// Pipeline endpoints can legitimately run for minutes. /api/videos/fetch-stock caps at
// 10 minutes, while /api/heygen/composite allows up to 60 minutes and may run several
// bounded ffmpeg steps. The client timeout must sit ABOVE the longest route cap; otherwise
// a slow-but-healthy request is abandoned while the server keeps working, and a retry can
// start the same expensive work again. Use one dispatcher that waits for the route result.
// (Agent + fetch come from the SAME undici import so the dispatcher is actually honored —
// handing a node_modules Agent to Node's built-in global fetch is not reliable.)
export const DEFAULT_PIPELINE_TIMEOUT_MS = 65 * 60 * 1000;

const PIPELINE_TIMEOUT_MS = (() => {
  const raw = Number(process.env.MCP_PIPELINE_TIMEOUT_MS);
  return Number.isFinite(raw) && raw >= 1000 ? Math.floor(raw) : DEFAULT_PIPELINE_TIMEOUT_MS;
})();
const pipelineDispatcher = new Agent({
  headersTimeout: PIPELINE_TIMEOUT_MS,
  bodyTimeout: PIPELINE_TIMEOUT_MS,
  connectTimeout: 30_000,
});

export interface PipelineCaller {
  /** opts.retries=0 for calls that SPEND scarce external/platform capacity (Kie,
   *  OmniVoice synthesis) —
   *  a transport-timeout retry there means paying for the whole batch again. */
  post<T>(path: string, body: unknown, opts?: {
    retries?: number;
    /** Optional cooperative cancellation for one internal request. */
    signal?: AbortSignal;
    /** Absolute wall-clock deadline, authenticated by the normal service headers. */
    deadlineMs?: number;
  }): Promise<T>;
  patch<T>(path: string, body: unknown): Promise<T>;
  get<T>(path: string, opts?: { retries?: number; signal?: AbortSignal }): Promise<T>;
}

export class PipelineHttpError extends Error {
  constructor(
    public readonly method: "POST" | "GET" | "PATCH",
    public readonly path: string,
    public readonly status: number,
    public readonly body: unknown,
  ) {
    const detail = typeof body === "string" ? body : (JSON.stringify(body) ?? String(body));
    super(`${method} ${path} → ${status}: ${detail.slice(0, 300)}`);
    this.name = "PipelineHttpError";
  }
}

export class PipelineResponseParseError extends Error {
  constructor(
    public readonly method: "POST" | "GET" | "PATCH",
    public readonly path: string,
    public readonly status: number,
  ) {
    super(`${method} ${path} → ${status}: invalid JSON response`);
    this.name = "PipelineResponseParseError";
  }
}

/**
 * A pipeline failure that carries a machine-readable `code` straight from the failing
 * endpoint's own error envelope (`{ error: { code, message, detail? } }` or a top-level
 * `{ code, message }`), so a caller (the orchestrator's failure mapping) never has to
 * fall back to a bare generic message with no code attached.
 *
 * Deliberately extends `PipelineHttpError` — NOT a plain `Error` — so every existing
 * `instanceof PipelineHttpError` / `error.name === "PipelineHttpError"` check (avatar-steps.ts,
 * hero-image-pipeline-retry.ts, pipelineFailureDetails) keeps matching unchanged: `.name`,
 * `.method`, `.path`, `.status`, `.body` are all inherited via `super()` and never touched here.
 * Only `.message` is overridden (to the envelope's own human-readable text instead of the
 * generic `METHOD path → status: ...` formatting) and `.code`/`.detail` are added on top.
 * `pollRender`'s two logical (non-HTTP) failures reuse the same class with synthetic
 * method/path/status fields purely for shape consistency — nothing reads them there.
 */
export class PipelineApiError extends PipelineHttpError {
  public readonly code: string;
  public readonly detail?: string;

  constructor(
    code: string,
    message: string,
    opts: { method?: "POST" | "GET" | "PATCH"; path?: string; status?: number; body?: unknown; detail?: string } = {},
  ) {
    super(opts.method ?? "POST", opts.path ?? "", opts.status ?? 0, opts.body ?? null);
    this.message = message;
    this.code = code;
    if (opts.detail !== undefined) this.detail = opts.detail;
  }
}

/** Extract `{code, message?, detail?}` from an endpoint's own error envelope shape:
 *  nested `{ error: { code, message, detail } }` or flat `{ code, message }`. Returns null
 *  when the body carries no machine code — the caller then falls back to a plain PipelineHttpError,
 *  exactly as before this change (no behavior change for uncoded bodies). */
function extractApiErrorEnvelope(body: unknown): { code: string; message?: string; detail?: string } | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const nested = record.error && typeof record.error === "object" && !Array.isArray(record.error)
    ? (record.error as Record<string, unknown>)
    : null;
  const code = typeof nested?.code === "string"
    ? nested.code
    : typeof record.code === "string"
      ? record.code
      : undefined;
  if (!code) return null;
  const message = typeof nested?.message === "string"
    ? nested.message
    : typeof record.message === "string"
      ? record.message
      : undefined;
  // The render route's quota envelope puts `detail` at the TOP level, sibling to `error`
  // (src/lib/quota-error.ts:4-7: `{ error: { code, message, ... }, detail }`) — check both.
  const detail = typeof nested?.detail === "string"
    ? nested.detail
    : typeof record.detail === "string"
      ? record.detail
      : undefined;
  return { code, message, detail };
}

export type PipelineFailureDetails = {
  message: string;
  code?: string;
  provider?: string;
  reason?: string;
  additional?: { images?: number; imageCredits?: number; renderCredits?: number; renderMinutes?: number };
};

/** Preserve structured endpoint failures when a background pipeline job becomes terminal. */
export function pipelineFailureDetails(error: unknown): PipelineFailureDetails | null {
  if (!(error instanceof PipelineHttpError)) return null;

  const body = error.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const nestedError = record.error;
  const message = typeof nestedError === "string"
    ? nestedError
    : nestedError && typeof nestedError === "object" && !Array.isArray(nestedError)
      ? (nestedError as Record<string, unknown>).message
      : undefined;
  const nestedCode = nestedError && typeof nestedError === "object" && !Array.isArray(nestedError)
    ? (nestedError as Record<string, unknown>).code
    : undefined;
  const confirmationRequired = record.code === "confirmation_required" || nestedCode === "confirmation_required";
  const code = confirmationRequired ? "confirmation_required" : typeof record.reason === "string"
    ? record.reason
    : typeof record.code === "string"
      ? record.code
      : typeof nestedCode === "string"
        ? nestedCode
        : undefined;
  const provider = typeof record.provider === "string" ? record.provider : undefined;

  if (typeof message !== "string" || message.trim().length === 0) return null;
  const additional: NonNullable<PipelineFailureDetails["additional"]> = {};
  if (confirmationRequired && record.additional && typeof record.additional === "object") {
    const values = record.additional as Record<string, unknown>;
    for (const key of ["images", "imageCredits", "renderCredits", "renderMinutes"] as const) {
      const value = values[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) additional[key] = value;
    }
  }
  return { message: message.trim(), ...(code ? { code } : {}), ...(provider ? { provider } : {}), ...(confirmationRequired ? { reason: typeof record.reason === "string" ? record.reason : "downstream_budget", additional } : {}) };
}

/** Decode the JSON contract shared by every internal pipeline endpoint. */
export function decodePipelineResponse<T>(
  method: "POST" | "GET" | "PATCH",
  path: string,
  status: number,
  text: string,
): T {
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      if (status >= 200 && status < 300) {
        // A 2xx HTML/text body is normally a transient proxy/upstream corruption, not a
        // valid pipeline result. Throw a transport-like error so withRetry can recover.
        throw new PipelineResponseParseError(method, path, status);
      }
      parsed = text;
    }
  }
  if (status < 200 || status >= 300) {
    const envelope = extractApiErrorEnvelope(parsed);
    if (envelope) {
      throw new PipelineApiError(envelope.code, envelope.message ?? `${method} ${path} → ${status}`, {
        method, path, status, body: parsed, detail: envelope.detail,
      });
    }
    throw new PipelineHttpError(method, path, status, parsed);
  }
  return parsed as T;
}

function statusFromPipelineError(error: unknown): number | null {
  if (error instanceof PipelineHttpError) return error.status;
  if (error instanceof PipelineResponseParseError) return null;
  // Compatibility with callers/tests that predate PipelineHttpError and throw the old
  // formatted Error. Without this, a deterministic 4xx was misclassified as transport
  // and executed three times after the typed-error migration.
  if (error instanceof Error) {
    const match = error.message.match(/^(?:POST|GET|PATCH)\s+\S+\s+→\s+(\d{3})(?::|\s|$)/);
    if (match) return Number(match[1]);
  }
  return null;
}

/** Retry transport errors + 5xx (NOT 4xx). 4xx are in-band errors (missing_key/quota) — never retry. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { retries?: number; sleep?: (ms: number) => Promise<void>; signal?: AbortSignal } = {},
): Promise<T> {
  const retries = opts.retries ?? 2;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try { return await fn(); }
    catch (e) {
      lastErr = e;
      if (opts.signal?.aborted) throw e;
      const status = statusFromPipelineError(e);
      const retriable = status === null || status >= 500; // transport error (no status) or 5xx
      if (!retriable || attempt === retries) throw e;
      await sleep(1000 * Math.pow(3, attempt)); // 1s, 3s
    }
  }
  throw lastErr;
}

/** A caller that authenticates every request as `userId` via the service seam. */
export function pipelineCaller(userId: string, videoJobId?: string): PipelineCaller {
  const baseHeaders = {
    "Content-Type": "application/json",
    [SERVICE_SECRET_HEADER]: process.env.MCP_SERVICE_SECRET ?? "",
    [SERVICE_ACTAS_HEADER]: userId,
    ...(videoJobId ? { [SERVICE_VIDEO_JOB_HEADER]: videoJobId } : {}),
  };
  async function req<T>(method: "POST" | "GET" | "PATCH", path: string, body?: unknown, opts?: {
    retries?: number;
    signal?: AbortSignal;
    deadlineMs?: number;
  }): Promise<T> {
    return withRetry(async () => {
      const headers = {
        ...baseHeaders,
        ...(Number.isFinite(opts?.deadlineMs)
          ? { [INTERNAL_TRANSCRIBE_DEADLINE_HEADER]: String(Math.floor(opts!.deadlineMs!)) }
          : {}),
      };
      const res = await undiciFetch(`${BASE}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        dispatcher: pipelineDispatcher,
        signal: opts?.signal,
      });
      const text = await res.text();
      return decodePipelineResponse<T>(method, path, res.status, text);
    }, { retries: opts?.retries, signal: opts?.signal });
  }
  return {
    post: (path, body, opts) => req("POST", path, body, opts),
    patch: (path, body) => req("PATCH", path, body),
    get: (path, opts) => req("GET", path, undefined, opts),
  };
}

/**
 * Classify a terminal RenderJob error message into a diagnostic machine code
 * instead of collapsing every failure into generic `render_worker_failed` or
 * `burn_unknown`. Unmatched worker errors still return `render_worker_failed`.
 */
export function classifyRenderErrorCode(rawError: string | null | undefined): string {
  if (!rawError) return "render_worker_failed";
  let text = rawError;
  const trimmed = rawError.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as { message?: unknown; code?: unknown };
      if (typeof parsed.code === "string" && /^[a-z0-9_:-]{2,64}$/i.test(parsed.code)) {
        return parsed.code;
      }
      if (typeof parsed.message === "string" && parsed.message.trim()) {
        text = parsed.message;
      }
    } catch {
      // Keep raw string when not valid JSON.
    }
  }
  if (/\b(?:render\s+cancelled|got\s+cancelled|cancelSignal|superseded|cancelled\s+by\s+user|aborted)\b/i.test(text)) {
    return "render_cancelled";
  }
  if (/stale\s+heartbeat|timed?\s*out|timeout|ETIMEDOUT|wallclock\s+cap/i.test(text)) {
    return "render_timeout";
  }
  if (/Missing\s+[\w\s-]{1,24}\s+asset|Stock\s+file\s+missing|\bENOENT\b|No\s+such\s+file\s+or\s+directory|base\s+(?:video|file)\s+missing/i.test(text)) {
    return "render_missing_asset";
  }
  if (/\bffmpeg\b|\bffprobe\b|fast-burn\s+produced\s+empty\s+MP4|exited\s+with\s+(?:code|status|signal)/i.test(text)) {
    return "render_ffmpeg_failed";
  }
  if (/\bENOSPC\b|no\s+space\s+left/i.test(text)) {
    return "render_disk_full";
  }
  if (/\bENOMEM\b|out\s+of\s+memory|Allocation\s+failed/i.test(text)) {
    return "render_oom";
  }
  return "render_worker_failed";
}

/** Poll /api/videos/render-progress until done/error or timeout. Returns the final videoUrl. */
export async function pollRender(
  caller: PipelineCaller,
  jobId: string,
  onProgress?: (pct: number, stage: string | null) => void,
  opts: { intervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void>; checkCanceled?: () => Promise<void> } = {},
): Promise<string> {
  const interval = opts.intervalMs ?? 1000;
  // The render worker allows one job up to 45 minutes, and a job may wait behind both
  // worker slots before it starts. Keep polling beyond that wall-clock budget; genuine
  // failures and user cancellation are still observed on every poll.
  const timeout = opts.timeoutMs ?? 60 * 60 * 1000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const start = Date.now();
  let consecutiveErrors = 0;
  const progressPath = `/api/videos/render-progress?jobId=${encodeURIComponent(jobId)}`;
  while (Date.now() - start < timeout) {
    // Cooperative cancel from the owning VideoJob — the hook throws to abort the poll.
    // OUTSIDE the try below so it can never be swallowed as a transient poll error.
    await opts.checkCanceled?.();
    try {
      const p = await caller.get<{ progress: number; videoUrl: string | null; error: string | null; stage: string | null }>(
        progressPath,
      );
      consecutiveErrors = 0;
      onProgress?.(Number.isFinite(p.progress) ? p.progress : 0, p.stage);
      if (p.stage === "done" && p.videoUrl) return p.videoUrl;
      if (p.stage === "error" || (p.error && p.progress < 0)) {
        const renderCode = classifyRenderErrorCode(p.error);
        throw new PipelineApiError(renderCode, `render failed: ${p.error ?? "unknown"}`, {
          method: "GET", path: progressPath, status: 200, body: p,
        });
      }
    } catch (e) {
      // A genuine "render failed" must propagate; transient poll blips (server restart, one
      // 5xx) are tolerated for a few rounds so a 90%-done render isn't killed by a hiccup.
      if (e instanceof Error && e.message.startsWith("render failed")) throw e;
      if (++consecutiveErrors > 5) {
        throw new PipelineApiError(
          "render_poll_failed",
          `render poll failed repeatedly: ${e instanceof Error ? e.message : "unknown"}`,
          { method: "GET", path: progressPath, status: 0 },
        );
      }
    }
    await sleep(interval);
  }
  throw new PipelineApiError("render_timeout", "render timed out", { method: "GET", path: progressPath });
}
