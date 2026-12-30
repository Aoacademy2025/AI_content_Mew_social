"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  avatarSetupProblem,
  buildCreateJobBody,
  disclosedAiSlotsForCreateJob,
  storyRealMomentsSec,
} from "./create-job-body";
import type { V2Project } from "./useV2Project";
import type { ParsedVideoJobOutput } from "@/lib/mcp/video-job";
import type { SceneRerollCapability } from "@/lib/scene-reroll-capability";
import { isProviderErrorCode, type ProviderErrorCode } from "@/lib/provider-errors";
import type { HeygenProviderAction } from "@/lib/heygen-readiness";
import type { RequiredKeyType } from "@/components/ui/api-key-modal";
import type { ProjectMediaState } from "@/lib/media-retention";
import type {
  EditorExportDraft,
  FailedEditorExportRecovery,
} from "@/lib/editor-export-snapshot";
import { estimateClipSecV2, reusableAutoMixAiSlotCount } from "./estimate";
import { mediaStateFromJobPoll, previewMediaStateAfterVideoError } from "./ExpiredPreviewView";
import {
  fingerprintVideoJobRequest,
  type VideoJobOperation,
} from "@/lib/video-job-idempotency";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import {
  apiErrorCode,
  apiErrorMessage,
  parseQuotaExceeded,
  QUOTA_EXCEEDED_CODE,
  quotaExceededText,
  type QuotaExceededInfo,
} from "@/lib/quota-error";
import { avatarFullDurationViolation } from "@/lib/avatar-duration";
import { createClientPoller, type ClientPoller } from "@/lib/client-polling";
import { restorePostExportEditorState } from "./export-edit-state";
import type { BackgroundMusicEdit } from "@/lib/background-music";
import type { ClipLatestFile } from "./clip-session-types";

/**
 * Editor v2 background-render job (P4b) — submit → poll → done/failed + resume.
 * jobId persists ใน localStorage: ปิดแท็บได้ งานวิ่งต่อบน server (mcp-video-worker)
 * กลับมา = resume สถานะอัตโนมัติ ("ปิดหน้าได้ งานทำต่อ" ตามดีไซน์ 5b — ของจริง)
 */

const STORAGE_KEY = "editor-v2-job";
const POLL_MS = 5000;
// Exported so other v2 editor hooks (e.g. useEditorStylePresets) can reuse the same
// copy when they gate on p.canRunProjectOperation() instead of inventing new wording.
export const PROJECT_OPERATION_BLOCKED_MESSAGE = "โปรเจกต์ยังไม่พร้อม กรุณาจัดการการกู้คืนข้อมูลก่อน";

function storageKey(projectId: string | null | undefined) {
  return projectId ? `${STORAGE_KEY}:${projectId}` : STORAGE_KEY;
}

function browserStorage() {
  if (typeof window === "undefined") return null;
  const storage = window.localStorage;
  return storage && typeof storage.getItem === "function" ? storage : null;
}

export type V2JobPhase = "idle" | "submitting" | "rendering" | "done" | "failed";

export function pollResponseIsCurrent({
  responseGeneration,
  currentGeneration,
  responseJobId,
  currentJobId,
  responseRequestId,
  lastAppliedRequestId,
}: {
  responseGeneration: number;
  currentGeneration: number;
  responseJobId: string;
  currentJobId: string | null;
  responseRequestId: number;
  lastAppliedRequestId: number;
}): boolean {
  return (
    responseGeneration === currentGeneration &&
    responseJobId === currentJobId &&
    responseRequestId > lastAppliedRequestId
  );
}

export interface V2JobState {
  phase: V2JobPhase;
  jobId: string | null;
  jobType: string | null;
  projectId: string | null;
  contentPreflightId?: string | null;
  sceneRerollCapability?: SceneRerollCapability | null;
  currentStep: string | null;
  progress: number;
  queuePosition: number | null;
  errorMessage: string | null;
  errorCode: string | null;
  errorProvider: string | null;
  output: ParsedVideoJobOutput | null;
  failedExportRecovery?: FailedEditorExportRecovery | null;
  mediaState: ProjectMediaState | null;
}

const IDLE: V2JobState = { phase: "idle", jobId: null, jobType: null, projectId: null, currentStep: null, progress: 0, queuePosition: null, errorMessage: null, errorCode: null, errorProvider: null, output: null, mediaState: null };

export type SubmitExportInput = {
  sourceJobId: string;
  subtitleOverlayConfig: unknown;
  editorSnapshot?: EditorExportDraft;
  script?: string;
  sceneCount?: number;
  /** T8 (ADR 0064, G21): the Pending Edit Draft revision the Post phase loaded, if any —
   *  omitted when no draft was loaded. A mismatch on the server comes back as `staleRevision`. */
  expectedPendingRevision?: number;
  /** The detailed editor: the version of the project it shows. Another one on the server is a `staleRevision` too. */
  expectedProjectRevision?: number;
  /** Asked once after a `stale_revision` refusal: the newer revision, when it is the page's own
   *  save of exactly this text. The export then goes out once more with it. "none" (clip pages):
   *  the page's own export has cleared the draft, so it goes out once more without a revision. */
  newerOwnRevision?: () => Promise<number | "none" | null>;
  /** EP5 U7: music changed in the Post phase — omitted = the base render's own audio. */
  backgroundMusic?: BackgroundMusicEdit;
  /** How loud the voice is, 0 to 2 — omitted = as the base render has it. */
  voiceVolume?: number;
};

export type SubmitResult = {
  ok: boolean;
  /** Nothing was sent: the person has changed what the file is to be made of. */
  stopped?: boolean;
  message?: string;
  warning?: string;
  code?: ProviderErrorCode | "render_receipt_changed";
  provider?: string;
  actions?: HeygenProviderAction[];
  missingKey?: RequiredKeyType;
  // jobs/route.ts's ElevenLabs guard is two checks deep: missing key (→ missingKey
  // above) THEN missing voice ID — the second returns { error: "missing_voice_id" }
  // with no missingKey field. Kept separate from missingKey (not overloaded onto it)
  // because the user already has a key here — ApiKeyModal is the wrong surface for it.
  missingVoiceId?: boolean;
  /**
   * Set only for a `quota_exceeded` refusal, parsed out of EITHER response envelope
   * (`/api/videos/render`'s `{ error: { code, … } }` or `/api/videos/jobs`'s flat
   * `{ error: "quota_exceeded", … }`). Its presence is the shell's signal to open the
   * upgrade path instead of a dead-end toast.
   */
  quota?: QuotaExceededInfo;
  /**
   * T8 (ADR 0064, G21): the export's `expectedPendingRevision` no longer matches the project's
   * stored revision — the MCP agent changed the draft while the web was editing. The caller
   * reloads the draft and tells the user, rather than treating this as a generic failure.
   */
  staleRevision?: boolean;
  /** Clip pages: the job that was accepted, and whether that file was there already. */
  jobId?: string;
  reused?: boolean;
  /** Clip pages: the status a refusal came with. 0 = there was no answer. */
  status?: number;
};

/** One answer of `GET /api/videos/jobs/:id`. */
type JobAnswer = {
  id: string; projectId?: string | null; contentPreflightId?: string | null; sceneRerollCapability?: SceneRerollCapability | null; type?: string | null; status: string; currentStep: string | null; progress: number;
  queuePosition?: number | null;
  errorMessage: string | null; errorCode?: string | null; errorProvider?: string | null; output?: ParsedVideoJobOutput | null; failedExportRecovery?: FailedEditorExportRecovery | null; mediaState?: ProjectMediaState | null;
  /** Only on `?opening=1`: what an export that is still being made holds. */
  runningExport?: FailedEditorExportRecovery | null;
  idempotencyKey?: string | null; idempotencyFingerprint?: string | null;
};

const hasEnded = (status: string) => status === "done" || status === "failed" || status === "canceled";

/** The export as a clip page shows it. Null when its file is no longer kept. */
function latestFileOf(d: JobAnswer): ClipLatestFile | null {
  if (d.status === "done" && (d.mediaState?.status === "expired" || d.mediaState?.status === "missing")) return null;
  const output = d.status === "done" ? d.output : null;
  const failed = d.status !== "done" && hasEnded(d.status);
  return {
    jobId: d.id,
    state: failed ? "failed" : output ? "ready" : "making",
    percent: !failed && !output && d.progress > 0 ? Math.min(100, Math.round(d.progress)) : null,
    videoId: output?.videoId ?? null,
    videoUrl: output?.videoUrl ?? null,
    tiktokSoundVideoUrl: output?.tiktokSoundVideoUrl ?? null,
    errorCode: failed ? d.errorCode ?? null : null,
    message: failed ? d.errorMessage : null,
    expiresAt: output && d.mediaState?.status === "available" ? d.mediaState.expiresAt : null,
  };
}

function isHeygenProviderAction(value: unknown): value is HeygenProviderAction {
  return value === "open_heygen" || value === "switch_faceless";
}

// Maps the server's missing_key vocabulary (jobs/route.ts:511/518/522) onto the
// ApiKeyModal's RequiredKeyType. "broll" is the Pexels-OR-Pixabay case → "pexels"
// (its ApiKeyModal copy already reads "ใช้สำหรับดาวน์โหลด Stock video", which fits
// either provider). Unrecognized values are ignored rather than surfaced.
function mapMissingKey(value: unknown): RequiredKeyType | undefined {
  if (value === "elevenlabs") return "elevenlabs";
  if (value === "gemini") return "gemini";
  if (value === "broll") return "pexels";
  return undefined;
}
type OwnedSubmitAttempt = {
  kind: "create" | "export";
  projectId: string | null;
  idempotencyKey: string;
  idempotencyFingerprint: string | null;
  fingerprintPromise: Promise<string>;
  body: Record<string, unknown>;
  baselineActiveJobId: string | null;
  baselineActiveExportJobId: string | null;
  baselineStoredJobId: string | null;
  promise: Promise<SubmitResult> | null;
};

function createSubmitIdempotencyKey(kind: OwnedSubmitAttempt["kind"]): string {
  return `editor-v2-${kind}-${globalThis.crypto.randomUUID()}`;
}

function operationForAttempt(kind: OwnedSubmitAttempt["kind"]): VideoJobOperation {
  return kind === "export" ? "export" : "preview";
}

function responseMatchesAttempt(
  response: {
    idempotencyKey?: unknown;
    idempotencyFingerprint?: unknown;
    projectId?: unknown;
    type?: unknown;
  },
  attempt: OwnedSubmitAttempt,
  requireJobContext: boolean,
): boolean {
  if (
    !attempt.idempotencyFingerprint
    || response.idempotencyKey !== attempt.idempotencyKey
    || response.idempotencyFingerprint !== attempt.idempotencyFingerprint
  ) return false;
  if (!requireJobContext) return true;
  return (
    response.projectId === attempt.projectId
    && (attempt.kind === "export" ? response.type === "export" : response.type !== "export")
  );
}

function storedJobId(projectId: string | null | undefined): string | null {
  try { return browserStorage()?.getItem(storageKey(projectId)) ?? null; }
  catch { return null; }
}

/**
 * `clip` (clip pages): the base job stays the job of the page, also of a clip that was exported and
 * after an export was sent from here. The export is only followed, as `latestFile`.
 */
export function useV2Job(p: V2Project, clip?: {
  /** Reads the draft of the edit. The clip opens with it, not a moment before. Never changes, never throws. */
  readDraft: () => Promise<unknown>;
}) {
  const { noteActiveJobId } = p;
  const forClip = clip !== undefined;
  const readDraft = clip?.readDraft;
  const [job, setJob] = useState<V2JobState>(IDLE);
  const pollRef = useRef<ClientPoller | null>(null);
  const jobIdRef = useRef<string | null>(null);
  const lastPreviewJobIdRef = useRef<string | null>(null);
  const pollGenerationRef = useRef(0);
  const pollRequestSequenceRef = useRef(0);
  const lastAppliedPollRequestRef = useRef(0);
  const previewMediaStateRef = useRef(p.previewMediaState);
  const submitAttemptRef = useRef<OwnedSubmitAttempt | null>(null);
  /** Clip pages: the jobs this page has read or made. A project that names another one was changed elsewhere. */
  const openedRef = useRef<{ reopened: number; jobs: Set<string> } | null>(null);

  useEffect(() => {
    previewMediaStateRef.current = p.previewMediaState;
  }, [p.previewMediaState]);

  const stopPolling = useCallback(() => {
    pollGenerationRef.current += 1;
    pollRef.current?.stop();
    pollRef.current = null;
  }, []);

  const applyStatus = useCallback((d: JobAnswer) => {
    // done/failed ห้ามลบ jobId ที่จำไว้ — ไม่งั้นออกจากหน้าแล้วกลับมา งาน "หาย" ทั้งที่
    // วิดีโอ+ซับยังอยู่ (บั๊กที่ Mew เจอตอน QA 07-03). ลบเฉพาะตอนผู้ใช้สั่งเอง (reset:
    // เริ่มโปรเจกต์ใหม่ / กลับไปตั้งค่า) หรือ Burn เสร็จใน P6.
    if (d.type !== "export" && d.output?.preview) {
      lastPreviewJobIdRef.current = d.id;
    }
    if (d.type !== "export" && d.projectId) {
      noteActiveJobId?.(d.id, d.projectId);
    }
    const ownedAttempt = submitAttemptRef.current;
    if (ownedAttempt && responseMatchesAttempt(d, ownedAttempt, true)) {
      submitAttemptRef.current = null;
    }
    if (d.status === "done") {
      stopPolling();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("hero-first-clip-completed", { detail: { jobId: d.id, projectId: d.projectId, type: d.type } }));
      }
      setJob({
        phase: "done", jobId: d.id, jobType: d.type ?? null, projectId: d.projectId ?? null, contentPreflightId: d.contentPreflightId ?? null, sceneRerollCapability: d.sceneRerollCapability ?? null,
        currentStep: d.currentStep, progress: 100, queuePosition: null, errorMessage: null, errorCode: null, errorProvider: null, output: d.output ?? null,
        // A fresh job poll is authoritative. Project detail is only a compatibility
        // fallback for a rolling deploy where the poll response lacks mediaState.
        mediaState: mediaStateFromJobPoll(d.mediaState, previewMediaStateRef.current),
      });
    } else if (d.status === "failed" || d.status === "canceled") {
      stopPolling();
      setJob({ phase: "failed", jobId: d.id, jobType: d.type ?? null, projectId: d.projectId ?? null, contentPreflightId: d.contentPreflightId ?? null, sceneRerollCapability: d.sceneRerollCapability ?? null, currentStep: d.currentStep, progress: d.progress ?? 0, queuePosition: null, errorMessage: d.errorMessage ?? "งานไม่สำเร็จ", errorCode: d.errorCode ?? null, errorProvider: d.errorProvider ?? null, output: null, failedExportRecovery: d.failedExportRecovery ?? null, mediaState: null });
    } else {
      setJob({ phase: "rendering", jobId: d.id, jobType: d.type ?? null, projectId: d.projectId ?? null, contentPreflightId: d.contentPreflightId ?? null, sceneRerollCapability: d.sceneRerollCapability ?? null, currentStep: d.currentStep, progress: d.progress ?? 0, queuePosition: d.queuePosition ?? null, errorMessage: null, errorCode: null, errorProvider: null, output: null, mediaState: null });
    }
  }, [noteActiveJobId, stopPolling]);

  const pollOnce = useCallback(async (
    jobId: string,
    generation: number,
    requestId: number,
    signal: AbortSignal,
    completePollRequest?: () => void,
  ) => {
    try {
      const res = await authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(jobId)}`, { signal });
      if (!pollResponseIsCurrent({
        responseGeneration: generation,
        currentGeneration: pollGenerationRef.current,
        responseJobId: jobId,
        currentJobId: jobIdRef.current,
        responseRequestId: requestId,
        lastAppliedRequestId: lastAppliedPollRequestRef.current,
      })) return;
      if (res.status === 404) {
        lastAppliedPollRequestRef.current = requestId;
        completePollRequest?.();
        stopPolling();
        try { browserStorage()?.removeItem(storageKey(p.projectId)); } catch {}
        setJob(IDLE);
        return;
      }
      if (!res.ok) throw new Error(`video_job_poll_${res.status}`);
      const d = await res.json();
      if (!pollResponseIsCurrent({
        responseGeneration: generation,
        currentGeneration: pollGenerationRef.current,
        responseJobId: jobId,
        currentJobId: jobIdRef.current,
        responseRequestId: requestId,
        lastAppliedRequestId: lastAppliedPollRequestRef.current,
      })) return;
      lastAppliedPollRequestRef.current = requestId;
      completePollRequest?.();
      applyStatus(d);
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
      throw error;
    }
  }, [applyStatus, p.projectId, stopPolling]);

  const startPolling = useCallback((jobId: string) => {
    stopPolling();
    jobIdRef.current = jobId;
    const generation = pollGenerationRef.current;
    const poller = createClientPoller({
      task: (signal, complete) => {
        const requestId = ++pollRequestSequenceRef.current;
        return pollOnce(jobId, generation, requestId, signal, complete);
      },
      isActive: () => (
        generation === pollGenerationRef.current
        && jobIdRef.current === jobId
      ),
      isVisible: () => document.visibilityState === "visible",
      nextDelayMs: ({ isVisible, failures }) => (
        failures >= 3 ? 30_000 : isVisible ? POLL_MS : 30_000
      ),
    });
    pollRef.current = poller;
    poller.start();
  }, [pollOnce, stopPolling]);

  useEffect(() => {
    const wake = () => {
      if (document.visibilityState === "visible") pollRef.current?.wake();
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  // Resume from the server project row first. localStorage is only a per-project fallback
  // for older/in-flight rows that predate activeJobId/activeExportJobId wiring.
  useEffect(() => {
    if (!p.projectReady || forClip) return;
    const serverJobId =
      (p.projectStatus === "exporting" || p.projectStatus === "exported")
        ? p.activeExportJobId
        : p.activeJobId;
    let stored: string | null = null;
    try { stored = browserStorage()?.getItem(storageKey(p.projectId)) ?? null; } catch {}
    // A failed Export transitions the project back to `post`, but its exact editor
    // snapshot remains on activeExportJobId. Prefer that row only when this browser's
    // durable pointer still names it. Once the user returns to Post we repoint storage
    // to the source preview, so a later/newer create job cannot be shadowed by an old export.
    const failedExportResumeId = p.projectStatus === "post"
      && stored === p.activeExportJobId
      ? stored
      : null;
    const nextJobId = failedExportResumeId ?? serverJobId ?? stored;
    if (nextJobId && (nextJobId !== jobIdRef.current || pollRef.current === null)) {
      // Resume candidates can predate the current POST or belong to a different
      // operation. Polling is safe, but only matching key+fingerprint evidence in
      // applyStatus may release an ambiguous attempt descriptor.
      startPolling(nextJobId);
    } else if (!nextJobId && !submitAttemptRef.current) {
      stopPolling();
      jobIdRef.current = null;
      setJob(IDLE);
    }
    return stopPolling;
  }, [forClip, p.projectReady, p.projectId, p.projectStatus, p.activeJobId, p.activeExportJobId, startPolling, stopPolling]);

  /** ยิงงานจริง (previewMode ฝั่ง server) จาก project state ปัจจุบัน */
  const submit = useCallback(async (confirmedMeteredMinutes?: number): Promise<SubmitResult> => {
    const existingAttempt = submitAttemptRef.current;
    if (existingAttempt?.kind !== undefined && existingAttempt.kind !== "create") {
      return { ok: false, message: "มีคำขอส่งออกก่อนหน้าที่ยังยืนยันผลไม่ได้ กรุณาลองส่งออกซ้ำ" };
    }
    if (existingAttempt && existingAttempt.projectId !== (p.projectId ?? null)) {
      return { ok: false, message: "มีคำขอเรนเดอร์ของโปรเจกต์ก่อนหน้าที่ยังยืนยันผลไม่ได้ กรุณากลับไปโปรเจกต์เดิมแล้วลองซ้ำ" };
    }
    if (existingAttempt?.promise) return existingAttempt.promise;
    if (!p.canRunProjectOperation()) return { ok: false, message: PROJECT_OPERATION_BLOCKED_MESSAGE };
    const avatarProblem = avatarSetupProblem(p);
    if (avatarProblem) return { ok: false, message: avatarProblem };
    const realMomentsSec = storyRealMomentsSec(p);
    const fullAvatarDurationViolation = avatarFullDurationViolation({
      mode: p.mode === "script" && p.useAvatar && realMomentsSec === null ? p.avatarMode : null,
      durationSec: realMomentsSec ?? estimateClipSecV2(p.mode === "script" ? p.script : "", p.ttsSpeed),
    });
    if (fullAvatarDurationViolation) {
      return {
        ok: false,
        message: `${fullAvatarDurationViolation.message} — ${fullAvatarDurationViolation.userAction}`,
      };
    }
    const idempotencyKey = existingAttempt?.idempotencyKey ?? createSubmitIdempotencyKey("create");
    const disclosedAiSlots = disclosedAiSlotsForCreateJob(p);
    let reusableAiImages = 0;
    // R7: this fetch exists ONLY to size an AI-image-cost disclosure (how many
    // reusable AI images offset maxAiImages) — an unadmitted pin renders stock
    // regardless of what maxAiImages says, so it reads the admitted predicate.
    if (
      !existingAttempt
      && disclosedAiSlots !== null
      && (p.brandVisualAllowed || p.hasAdmittedVisualPin)
      && p.projectId
      && p.brandContentPreflightId
    ) {
      try {
        const response = await authenticatedFetch(
          `/api/editor-projects/${encodeURIComponent(p.projectId)}/visual-context?preflightId=${encodeURIComponent(p.brandContentPreflightId)}`,
          { cache: "no-store" },
        );
        if (!response.ok) {
          return { ok: false, message: "ยืนยันจำนวนฉากที่ต้องสร้างใหม่ไม่สำเร็จ กรุณาลองอีกครั้ง" };
        }
        const visual = await response.json() as {
          reusableAiSceneIndices?: number[];
        };
        reusableAiImages = reusableAutoMixAiSlotCount(
          disclosedAiSlots,
          Array.isArray(visual.reusableAiSceneIndices) ? visual.reusableAiSceneIndices : [],
        );
      } catch {
        return { ok: false, message: "ยืนยันจำนวนฉากที่ต้องสร้างใหม่ไม่สำเร็จ กรุณาลองอีกครั้ง" };
      }
    }
    const body = existingAttempt?.body ?? buildCreateJobBody({
      ...p,
      idempotencyKey,
      confirmedMeteredMinutes,
      reusableAiImages,
    });
    const attempt: OwnedSubmitAttempt = existingAttempt ? { ...existingAttempt } : {
      kind: "create",
      projectId: p.projectId ?? null,
      idempotencyKey,
      idempotencyFingerprint: null,
      fingerprintPromise: fingerprintVideoJobRequest(operationForAttempt("create"), body),
      body,
      baselineActiveJobId: p.activeJobId ?? null,
      baselineActiveExportJobId: p.activeExportJobId ?? null,
      baselineStoredJobId: storedJobId(p.projectId),
      promise: null,
    };
    const ownedPromise = (async (): Promise<SubmitResult> => {
      setJob((j) => ({ ...j, phase: "submitting", errorMessage: null, errorCode: null, errorProvider: null }));
      let retryAmbiguous = true;
      try {
        attempt.idempotencyFingerprint ??= await attempt.fingerprintPromise;
        const res = await authenticatedFetch("/api/videos/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(attempt.body),
        });
        const d = await res.json().catch(() => null);
        if (!res.ok || !d?.jobId) {
          // Read the code through the shared parser: `d.error` is a plain string on this
          // route today but an envelope object on the render route, and a `===` compare
          // against the raw value silently misses the envelope (issue #298).
          const errorCode = apiErrorCode(d);
          const quota = parseQuotaExceeded(d);
          retryAmbiguous = res.status >= 500
            || res.ok
            || res.status === 429
            || errorCode === "too_many_jobs"
            || errorCode === QUOTA_EXCEEDED_CODE;
          setJob((j) => ({ ...j, phase: "idle" }));
          const fallback = `ส่งงานไม่สำเร็จ (${res.status})`;
          return {
            ok: false,
            message: quota
              ? quotaExceededText(quota, fallback)
              : apiErrorMessage(d, fallback),
            code: isProviderErrorCode(d?.code)
              ? d.code
              : errorCode === "render_receipt_changed"
                ? "render_receipt_changed"
                : undefined,
            provider: typeof d?.provider === "string" ? d.provider : undefined,
            actions: Array.isArray(d?.actions) ? d.actions.filter(isHeygenProviderAction) : undefined,
            missingKey: mapMissingKey(d?.missingKey),
            missingVoiceId: errorCode === "missing_voice_id",
            ...(quota ? { quota } : {}),
          };
        }
        if (!responseMatchesAttempt(d, attempt, false)) {
          setJob((j) => ({ ...j, phase: "idle" }));
          return { ok: false, message: "ยังยืนยันตัวตนของงานที่สร้างไม่ได้ กรุณาลองคำขอเดิมอีกครั้ง" };
        }
        retryAmbiguous = false;
        p.noteActiveJobId?.(d.jobId, attempt.projectId);
        try { browserStorage()?.setItem(storageKey(attempt.projectId), d.jobId); } catch {}
        setJob({ phase: "rendering", jobId: d.jobId, jobType: "create", projectId: attempt.projectId, currentStep: null, progress: 0, queuePosition: null, errorMessage: null, errorCode: null, errorProvider: null, output: null, mediaState: null });
        startPolling(d.jobId);
        return { ok: true, warning: typeof d?.warning === "string" ? d.warning : undefined };
      } catch {
        setJob((j) => ({ ...j, phase: "idle" }));
        return { ok: false, message: "เครือข่ายมีปัญหา — ลองใหม่อีกครั้ง" };
      } finally {
        if (submitAttemptRef.current === attempt) {
          if (retryAmbiguous) attempt.promise = null;
          else submitAttemptRef.current = null;
        }
      }
    })();
    attempt.promise = ownedPromise;
    submitAttemptRef.current = attempt;
    return ownedPromise;
  }, [p, startPolling]);

  /** ส่งออกแบบ background job: worker เป็นเจ้าของ burn + save Gallery + project status */
  const submitExport = useCallback(async (input: SubmitExportInput): Promise<SubmitResult> => {
    let existingAttempt = submitAttemptRef.current;
    if (existingAttempt?.kind !== undefined && existingAttempt.kind !== "export") {
      return { ok: false, message: "มีคำขอเรนเดอร์ก่อนหน้าที่ยังยืนยันผลไม่ได้ กรุณาลองเรนเดอร์ซ้ำ" };
    }
    if (existingAttempt && existingAttempt.projectId !== (p.projectId ?? null)) {
      return { ok: false, message: "มีคำขอส่งออกของโปรเจกต์ก่อนหน้าที่ยังยืนยันผลไม่ได้ กรุณากลับไปโปรเจกต์เดิมแล้วลองซ้ำ" };
    }
    if (existingAttempt?.promise) return existingAttempt.promise;
    if (!p.canRunProjectOperation()) return { ok: false, message: PROJECT_OPERATION_BLOCKED_MESSAGE };
    if (!input.sourceJobId) return { ok: false, message: "ไม่พบวิดีโอต้นฉบับ" };
    const exportBody = (key: string, expectedPendingRevision: number | undefined): Record<string, unknown> => ({
      idempotencyKey: key,
      mode: "export",
      sourceJobId: input.sourceJobId,
      subtitleOverlayConfig: input.subtitleOverlayConfig,
      ...(input.editorSnapshot ? { editorSnapshot: input.editorSnapshot } : {}),
      ...(input.script ? { script: input.script } : {}),
      ...(typeof input.sceneCount === "number" ? { exportSceneCount: input.sceneCount } : {}),
      ...(typeof expectedPendingRevision === "number" ? { expectedPendingRevision } : {}),
      ...(typeof input.expectedProjectRevision === "number" ? { expectedProjectRevision: input.expectedProjectRevision } : {}),
      ...(input.backgroundMusic ? { backgroundMusic: input.backgroundMusic } : {}),
      ...(input.voiceVolume === undefined ? {} : { voiceVolume: input.voiceVolume }),
      ...(forClip ? { reuseUnchanged: true } : {}),
    });
    // An open order is sent again as it was. A clip page does so only while it still says the same:
    // with anything changed since, the old order would make a file without the change.
    if (forClip && existingAttempt
      && JSON.stringify(existingAttempt.body) !== JSON.stringify(exportBody(existingAttempt.idempotencyKey, input.expectedPendingRevision))
    ) existingAttempt = null;
    const idempotencyKey = existingAttempt?.idempotencyKey ?? createSubmitIdempotencyKey("export");
    const body = existingAttempt?.body ?? exportBody(idempotencyKey, input.expectedPendingRevision);
    // On a clip page the base stays on screen: the export is not the job of the page.
    const setExportJob: typeof setJob = forClip ? () => {} : setJob;
    const attempt: OwnedSubmitAttempt = existingAttempt ? { ...existingAttempt } : {
      kind: "export",
      projectId: p.projectId ?? null,
      idempotencyKey,
      idempotencyFingerprint: null,
      fingerprintPromise: fingerprintVideoJobRequest(operationForAttempt("export"), body),
      body,
      baselineActiveJobId: p.activeJobId ?? null,
      baselineActiveExportJobId: p.activeExportJobId ?? null,
      baselineStoredJobId: storedJobId(p.projectId),
      promise: null,
    };
    const ownedPromise = (async (): Promise<SubmitResult> => {
      setExportJob((j) => ({ ...j, phase: "submitting", errorMessage: null, errorCode: null, errorProvider: null }));
      let retryAmbiguous = true;
      try {
        attempt.idempotencyFingerprint ??= await attempt.fingerprintPromise;
        lastPreviewJobIdRef.current = typeof attempt.body.sourceJobId === "string"
          ? attempt.body.sourceJobId
          : input.sourceJobId;
        const post = () => authenticatedFetch("/api/videos/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(attempt.body),
        });
        let res = await post();
        let d = await res.json().catch(() => null);
        if (!res.ok && apiErrorCode(d) === "stale_revision") {
          // Our own save may have been answered too late to be in this request.
          const revision = await input.newerOwnRevision?.();
          if (revision !== null && revision !== undefined) {
            // The refused request created nothing, so its key is still free. The body is that of
            // this call: a replayed older attempt would export older text.
            // A clip page may have got here with an order whose answer was lost and which did create
            // the file, so its key may be taken: a new one.
            if (forClip) attempt.idempotencyKey = createSubmitIdempotencyKey("export");
            attempt.body = exportBody(attempt.idempotencyKey, revision === "none" ? undefined : revision);
            attempt.fingerprintPromise = fingerprintVideoJobRequest(operationForAttempt("export"), attempt.body);
            attempt.idempotencyFingerprint = await attempt.fingerprintPromise;
            lastPreviewJobIdRef.current = input.sourceJobId;
            res = await post();
            d = await res.json().catch(() => null);
          }
        }
        if (!res.ok || !d?.jobId) {
          const errorCode = apiErrorCode(d);
          const quota = parseQuotaExceeded(d);
          retryAmbiguous = res.status >= 500
            || res.ok
            || res.status === 429
            || errorCode === "too_many_jobs"
            || errorCode === QUOTA_EXCEEDED_CODE;
          setExportJob((j) => ({ ...j, phase: jobIdRef.current ? "done" : "idle" }));
          // A clip page has its own words for what it is not told.
          const fallback = forClip ? "" : `ส่งออกไม่สำเร็จ (${res.status})`;
          return {
            ok: false,
            message: quota ? quotaExceededText(quota, fallback) : apiErrorMessage(d, fallback),
            ...(quota ? { quota } : {}),
            ...(errorCode === "stale_revision" || errorCode === "stale_project" ? { staleRevision: true } : {}),
            ...(forClip ? { status: res.status } : {}),
          };
        }
        if (!responseMatchesAttempt(d, attempt, false)) {
          setExportJob((j) => ({ ...j, phase: jobIdRef.current ? "done" : "idle" }));
          return { ok: false, message: "ยังยืนยันตัวตนของงานส่งออกไม่ได้ กรุณาลองคำขอเดิมอีกครั้ง" };
        }
        retryAmbiguous = false;
        if (forClip) return { ok: true, jobId: d.jobId, reused: d.reused === true };
        try { browserStorage()?.setItem(storageKey(attempt.projectId), d.jobId); } catch {}
        setJob({ phase: "rendering", jobId: d.jobId, jobType: "export", projectId: attempt.projectId, currentStep: null, progress: 0, queuePosition: null, errorMessage: null, errorCode: null, errorProvider: null, output: null, mediaState: null });
        startPolling(d.jobId);
        return { ok: true };
      } catch {
        setExportJob((j) => ({ ...j, phase: jobIdRef.current ? "done" : "idle" }));
        return { ok: false, message: "เครือข่ายมีปัญหา — ลองใหม่อีกครั้ง", ...(forClip ? { status: 0 } : {}) };
      } finally {
        if (submitAttemptRef.current === attempt) {
          if (retryAmbiguous) attempt.promise = null;
          else submitAttemptRef.current = null;
        }
      }
    })();
    attempt.promise = ownedPromise;
    submitAttemptRef.current = attempt;
    return ownedPromise;
  }, [forClip, p.canRunProjectOperation, p.projectId, startPolling]);

  /** ยกเลิก — สำเร็จเฉพาะงานที่ยังอยู่ในคิว (ยังไม่เริ่มทำ) */
  const cancel = useCallback(async (): Promise<{ ok: boolean; message?: string }> => {
    const id = jobIdRef.current ?? job.jobId;
    if (!id) return { ok: false };
    try {
      const res = await authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        stopPolling();
        const keyProjectId = job.projectId ?? p.projectId;
        const previewJobId = lastPreviewJobIdRef.current ?? p.activeJobId;
        if (job.jobType === "export" && previewJobId) {
          try { browserStorage()?.setItem(storageKey(keyProjectId), previewJobId); } catch {}
          startPolling(previewJobId);
          return { ok: true };
        }
        try { browserStorage()?.removeItem(storageKey(keyProjectId)); } catch {}
        setJob(IDLE);
        return { ok: true };
      }
      const d = await res.json().catch(() => null);
      return { ok: false, message: d?.message ?? "งานเริ่มทำไปแล้ว — ยกเลิกไม่ได้" };
    } catch {
      return { ok: false, message: "เครือข่ายมีปัญหา" };
    }
  }, [job.jobId, job.jobType, job.projectId, p.activeJobId, p.projectId, startPolling, stopPolling]);

  /** เคลียร์ state (หลัง done/failed → กลับไปตั้งค่า) */
  const reset = useCallback(() => {
    stopPolling();
    lastPreviewJobIdRef.current = null;
    try { browserStorage()?.removeItem(storageKey(job.projectId ?? p.projectId)); } catch {}
    setJob(IDLE);
  }, [job.projectId, p.projectId, stopPolling]);

  /** Adopt a NEW job as the active one after an in-place free re-render (broll-rerender).
   *  Repoints jobId + the localStorage resume key at the new job so (a) a tab refresh resumes
   *  IT — not the pre-edit job — and (b) the next re-render chains onto it (applyWindowEdits
   *  reads job.jobId as sourceJobId). The caller already holds the finished output and swapped
   *  the video/config in place, so this stays phase "done" without re-polling and does NOT
   *  touch caption/subtitle state. projectId is unchanged (the new job inherited the source's). */
  const adoptJob = useCallback((next: { id: string; projectId?: string | null; contentPreflightId?: string | null; mediaState?: ProjectMediaState | null }) => {
    stopPolling();
    openedRef.current?.jobs.add(next.id);
    jobIdRef.current = next.id;
    lastPreviewJobIdRef.current = next.id;
    noteActiveJobId?.(next.id, next.projectId ?? p.projectId);
    try { browserStorage()?.setItem(storageKey(next.projectId ?? p.projectId), next.id); } catch {}
    setJob((j) => ({
      ...j,
      jobId: next.id,
      jobType: j.jobType ?? "create",
      projectId: next.projectId ?? j.projectId,
      contentPreflightId: next.contentPreflightId ?? j.contentPreflightId ?? null,
      ...(forClip && next.mediaState ? { mediaState: next.mediaState } : {}),
    }));
  }, [forClip, noteActiveJobId, p.projectId, stopPolling]);

  const resumeJob = useCallback((jobId: string) => {
    if (!jobId) return;
    try { browserStorage()?.setItem(storageKey(p.projectId), jobId); } catch {}
    startPolling(jobId);
  }, [p.projectId, startPolling]);

  /** Return from a failed Export to its exact submitted editor snapshot when available.
   * Legacy exports fall back to polling the preview source that Export attempted.
   * `p.activeJobId` can still be the pre-edit project value in this mounted client after an
   * in-place B-roll re-render was adopted, so it is only a legacy fallback. */
  const resumeFailedExportPreview = useCallback(() => {
    const restored = restorePostExportEditorState(
      job,
      lastPreviewJobIdRef.current ?? p.activeJobId,
    );
    if (restored?.jobId) {
      stopPolling();
      jobIdRef.current = restored.jobId;
      lastPreviewJobIdRef.current = restored.jobId;
      try { browserStorage()?.setItem(storageKey(p.projectId), restored.jobId); } catch {}
      setJob(restored);
      return;
    }
    const previewJobId = lastPreviewJobIdRef.current ?? p.activeJobId;
    if (!previewJobId) return;
    try { browserStorage()?.setItem(storageKey(p.projectId), previewJobId); } catch {}
    startPolling(previewJobId);
  }, [job, p.activeJobId, p.projectId, startPolling, stopPolling]);

  /** Restore the exact native editor state captured by a completed export. The active
   * source id moves back to the preview job for future edits/exports, while localStorage
   * deliberately keeps the durable export id so a refresh can recover this snapshot again. */
  const resumeExportEditSnapshot = useCallback(() => {
    const restored = restorePostExportEditorState(job, p.activeJobId);
    if (!restored?.jobId) return;
    stopPolling();
    jobIdRef.current = restored.jobId;
    lastPreviewJobIdRef.current = restored.jobId;
    setJob(restored);
  }, [job, p.activeJobId, stopPolling]);

  const markPreviewMissing = useCallback(() => {
    // Invalidate any response that began before the player reported the incident.
    // Usually done jobs have already stopped polling, but this also closes the
    // overlap window during slow/out-of-order network responses.
    stopPolling();
    setJob((current) => current.phase === "done"
      ? { ...current, mediaState: previewMediaStateAfterVideoError(current.mediaState) }
      : current);
  }, [stopPolling]);

  // ── Clip pages ─────────────────────────────────────────────────────────────

  const [latestFile, setLatestFile] = useState<ClipLatestFile | null>(null);
  /** `failed`: it could not be read. It is asked again until it can. */
  const [clipRead, setClipRead] = useState<"loading" | "failed" | "read">("loading");
  /** Goes up with every reading of the clip: whatever shows it starts from `job` again. */
  const [opening, setOpening] = useState(0);
  /** The export that ended last while this page followed it. */
  const [endedFile, setEndedFile] = useState<{ jobId: string } | null>(null);
  const [reopened, setReopened] = useState(0);
  const openPollRef = useRef<ClientPoller | null>(null);
  const filePollRef = useRef<ClientPoller | null>(null);
  /** Who waits for the clip to be read again. */
  const openWaitersRef = useRef<((opened: boolean) => void)[]>([]);
  const settleOpening = useCallback((opened: boolean) => {
    for (const settle of openWaitersRef.current.splice(0)) settle(opened);
  }, []);

  const follow = useCallback((ref: { current: ClientPoller | null }, step: (signal: AbortSignal) => Promise<boolean>) => {
    ref.current?.stop();
    const poller = createClientPoller({
      task: async (signal) => { if (await step(signal)) poller.stop(); },
      isActive: () => ref.current === poller,
      isVisible: () => document.visibilityState === "visible",
      nextDelayMs: ({ isVisible, failures }) => (failures >= 3 || !isVisible ? 30_000 : POLL_MS),
    });
    ref.current = poller;
    poller.start();
  }, []);

  const readJob = useCallback(async (jobId: string, signal: AbortSignal, opening = false): Promise<JobAnswer | null> => {
    const res = await authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(jobId)}${opening ? "?opening=1" : ""}`, { signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`video_job_poll_${res.status}`);
    return await res.json() as JobAnswer;
  }, []);

  /** Follows an export by its id. The key it is stored under may be the server's own. */
  const followFile = useCallback((jobId: string) => {
    openedRef.current?.jobs.add(jobId);
    setLatestFile((file) => (file?.jobId === jobId ? file : {
      jobId, state: "making", percent: null, videoId: null, videoUrl: null, tiktokSoundVideoUrl: null, errorCode: null, message: null, expiresAt: null,
    }));
    follow(filePollRef, async (signal) => {
      const d = await readJob(jobId, signal);
      if (signal.aborted) return false;
      setLatestFile(d && latestFileOf(d));
      if (d && !hasEnded(d.status)) return false;
      setEndedFile({ jobId });
      return true;
    });
  }, [follow, readJob]);

  const openClip = useCallback((activeJobId: string | null, exportJobId: string | null) => {
    const draftRead = readDraft?.();
    follow(openPollRef, async (signal) => {
      try {
        const [active, file] = await Promise.all([
          activeJobId ? readJob(activeJobId, signal) : null, exportJobId ? readJob(exportJobId, signal, true) : null, draftRead,
        ]);
        // Ready, failed or still being made: the draft was cleared for it, so it holds the newest words.
        const order = file?.failedExportRecovery ?? file?.runningExport;
        const snapshot = file?.output?.editSnapshot ?? order?.editSnapshot;
        const madeFrom = file?.output?.sourceJobId ?? order?.sourceJobId ?? null;
        const base = activeJobId || !madeFrom ? active : await readJob(madeFrom, signal);
        if (signal.aborted) return false;
        // Still made, or failed: the page of a clip that is not there yet shows it.
        if (base && base.status !== "done") {
          settleOpening(false);
          return hasEnded(base.status);
        }
        jobIdRef.current = base?.id ?? null;
        if (base) {
          openedRef.current?.jobs.add(base.id);
          noteActiveJobId?.(base.id, base.projectId ?? p.projectId);
          try { browserStorage()?.setItem(storageKey(p.projectId), base.id); } catch {}
        }
        // What was exported from this base is how the clip was left. After that only the draft is newer.
        const left = base?.output && snapshot && (madeFrom ?? base.id) === base.id ? snapshot : null;
        // Placement replaces the presenter film on the same job. The snapshot still owns the words.
        const presenterFilm = base?.output?.preview?.avatarVideoUrl ? base.output.videoUrl : null;
        setJob(base ? {
          ...IDLE, phase: "done", jobId: base.id, jobType: base.type ?? null, projectId: base.projectId ?? null,
          contentPreflightId: base.contentPreflightId ?? null, sceneRerollCapability: base.sceneRerollCapability ?? null, progress: 100,
          output: left ? { ...base.output!, videoUrl: presenterFilm || left.videoUrl, preview: left.preview, editSnapshot: left } : base.output ?? null,
          mediaState: mediaStateFromJobPoll(base.mediaState, previewMediaStateRef.current),
        } : IDLE);
        // A clip made without a stop in between is its own file.
        const made = file ?? (base?.output?.videoId ? base : null);
        setLatestFile(made && latestFileOf(made));
        setClipRead("read");
        setOpening((count) => count + 1);
        if (file && !hasEnded(file.status)) followFile(file.id);
        settleOpening(true);
        return true;
      } catch (error) {
        if (!signal.aborted) {
          setClipRead((read) => (read === "read" ? read : "failed"));
          settleOpening(false);
        }
        throw error;
      }
    });
  }, [follow, followFile, noteActiveJobId, p.projectId, readDraft, readJob, settleOpening]);

  useEffect(() => {
    if (!forClip) return;
    if (!p.projectReady) {
      settleOpening(false);
      return;
    }
    const before = openedRef.current;
    const again = before?.reopened !== reopened;
    const isNew = (jobId: string | null | undefined): jobId is string => Boolean(jobId) && !before?.jobs.has(jobId!);
    const [newBase, newFile] = [isNew(p.activeJobId), isNew(p.activeExportJobId)];
    if (!again && !newBase && !newFile) return;
    openedRef.current = {
      reopened, jobs: new Set([...(before?.jobs ?? []), p.activeJobId, p.activeExportJobId].filter((id): id is string => Boolean(id))),
    };
    if (again || newBase) openClip(p.activeJobId ?? null, p.activeExportJobId ?? null);
    else followFile(p.activeExportJobId!);
  }, [followFile, forClip, openClip, p.activeExportJobId, p.activeJobId, p.projectReady, reopened, settleOpening]);

  useEffect(() => {
    if (!forClip) return;
    const polls = [openPollRef, filePollRef];
    const wake = () => {
      if (document.visibilityState === "visible") for (const poll of polls) poll.current?.wake();
    };
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      for (const poll of polls) poll.current?.stop();
      openedRef.current = null;
      settleOpening(false);
    };
  }, [forClip, settleOpening]);

  /** Reads the clip again, with the jobs the project names now. False: it could not be read, and is tried on. */
  const reopenClip = useCallback(() => new Promise<boolean>((settle) => {
    openWaitersRef.current.push(settle);
    setReopened((count) => count + 1);
  }), []);

  /** This page made that job itself: that the project names it is no reason to read the clip again. */
  const knowJob = useCallback((jobId: string) => { openedRef.current?.jobs.add(jobId); }, []);

  return {
    job,
    submit,
    submitExport,
    cancel,
    reset,
    adoptJob,
    resumeJob,
    resumeFailedExportPreview,
    resumeExportEditSnapshot,
    markPreviewMissing,
    latestFile,
    clipRead,
    opening,
    endedFile,
    followFile,
    reopenClip,
    knowJob,
  };
}
