"use client";

/**
 * Editor v2 shell — เฟสตั้งค่า (จอ 5a/4a) + จอเรนเดอร์ (5b, background จริงผ่าน VideoJob
 * preview mode P4a/P4b) + done/failed placeholder (เฟสแต่งซับเต็มรูปแบบ = P6)
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { XCircle, ChevronLeft, BookOpen, FolderOpen, Plus, Check, CheckCircle2, Download, Loader2, Trash2, Layers } from "lucide-react";
import { color, font } from "./tokens";
import { v2FontClass } from "./fonts";
import { StepIndicator, BtnPrimary, BtnSecondary, BtnGhost } from "./ui";
import { AccountMenu } from "@/components/layout/account-menu";
import { StudioHelp } from "@/components/layout/poster/studio-help";
import { SupportModal } from "@/components/ui/support-modal";
import { NotificationBell } from "@/components/layout/notification-bell";
import { QuotaStatus } from "@/components/quota-status";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useClipSession } from "./use-clip-session";
import type { V2VoiceEngine } from "./useV2Project";
import type { SubmitResult, V2JobState } from "./useV2Job";
import { ApiKeyModal, type RequiredKeyType } from "@/components/ui/api-key-modal";
import { UpgradeModal } from "@/components/ui/upgrade-modal";
import { trackEvent } from "@/lib/client-telemetry";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import {
  QUOTA_BUY_CREDITS_HREF,
  QUOTA_PRICING_HREF,
  quotaExceededText,
  type QuotaExceededInfo,
} from "@/lib/quota-error";
import { Step1Script } from "./Step1Script";
import { Step2Elements } from "./Step2Elements";
import { RenderingScreen } from "./RenderingScreen";
import { FirstClipExportedViewSignal } from "@/components/convert/first-clip-exported-view-signal";
import { emitFirstClipViewed } from "@/lib/first-clip-convert-events";
import { trackClipDownload } from "@/lib/clip-download-telemetry";
import { NarrationDurationReview } from "./NarrationDurationReview";
import { PostPhase, SubtitleQaInlineBanner } from "./PostPhase";
import { PostPhaseMobile } from "./PostPhaseMobile";
import { ExpiredPreviewView, prepareExpiredPreviewRerender, shouldShowUnavailablePreview } from "./ExpiredPreviewView";
import { RenderReceiptDialog } from "./RenderReceiptDialog";
import { EditorProjectRecoveryDialog } from "./EditorProjectRecoveryDialog";
import { StyleCommunityDrawer } from "@/components/style-community/StyleCommunityDrawer";
import { useIsMobile } from "./useIsMobile";
import { CREDITS_LIVE_CLIENT } from "../_hooks/useCreditsQuota";
import {
  PROJECT_STATUS_FILTER_LABEL,
  fetchRecentProjectMenu,
  filterProjectMenuItems,
  projectDeleteBlocked,
  projectMenuAgentLabel,
  projectMenuDate,
  projectStatusLabel,
  type ProjectMenuItem,
  type ProjectStatusFilter,
} from "./project-menu";
import { resolveVideoDownloadFilename } from "@/lib/video-export-name";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { classifyFailure, failureViewCopy } from "./failure-view";
import { fetchMe, type MeData } from "@/lib/use-me";
import { GrantExpiryBanner } from "@/components/billing/grant-expiry-banner";
import { isActiveStylePackId } from "@/lib/style-pack-catalog";
import { isMotionThemeId } from "@/lib/motion-broll-catalog";
import { findFlagshipMotionPreset } from "@/lib/video-template-apply";
import {
  buildHeroSocialHandoffUrl,
  buildSocialPostCaptionPack,
  HERO_AI_SOCIAL_SCHEDULER_URL,
} from "@/lib/social-post-handoff";
import { requiresFirstClipScript, type FirstClipPathDecision } from "@/lib/first-clip-path";
import { findFirstClipStarter, shouldApplyFirstClipStarterScript } from "@/lib/first-clip-starter";
import { useEditorDiagnostics } from "./useEditorDiagnostics";
import { useDynamicThaiLoanwords } from "@/lib/use-dynamic-thai-loanwords";

// Which submit path a missing-key error interrupted, so the retry (after saving a key,
// or after switching to Gemini) re-runs exactly that path — mirrors v1's
// `retryStep: keyof StepState | "runAll"` at video-editor/page.tsx:480.
type RetryAction = { kind: "render" } | { kind: "confirm"; minutes: number };

// The server renders the classic editor. The new look is put on its existing root at commit time, and on
// <html> for the menus and dialogs that open outside that root. Which session it is (`savePictures`) plays no part.
function markNewLook(root: HTMLDivElement | null) {
  if (!root) return;
  const page = document.documentElement;
  root.setAttribute("data-clip-detail", "");
  page.setAttribute("data-editor-look", "");
  return () => {
    root.removeAttribute("data-clip-detail");
    page.removeAttribute("data-editor-look");
  };
}

/** What `timeline/EditorEntry` adds for who has the new detailed editor. Without it this shell is the whole editor. */
type EntryProps = {
  /**
   * A clip that can be edited is not opened here: its project is written and the clip is handed over to this. "unknown":
   * the clip waits for the answer. Missing: it is opened here.
   */
  clipGoesTo?: "unknown" | ((projectId: string, jobId: string) => void);
  /** That editor gave the shell back for this job, so it is shown here and not handed over again. */
  givenBackJobId?: string | null;
  /** To make the clip again: at its script, or at the price. The finished clip is not opened. */
  startAt?: "script" | "receipt";
};

/** A project that is not written by then stays here, with its clip. */
const HANDOVER_WAIT_MS = 8_000;

export function EditorV2Shell({ savePictures, newLook = !!savePictures, clipGoesTo, givenBackJobId, startAt }: { savePictures?: boolean; newLook?: boolean } & EntryProps = {}) {
  // Hydrate DB-backed dynamic Thai loanwords & approved compounds so V2 subtitle
  // preview + manual split match the MCP worker and Remotion burn-in.
  useDynamicThaiLoanwords();
  const { project: p, clipJob, draft, postPhaseProjectProps } = useClipSession(savePictures ? { savePictures } : undefined);
  const { pendingEdit, pendingEditUnread, reloadPendingEdit, subtitleSave, subtitleSaveStatus } = draft;
  const {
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
  } = clipJob;
  const downloadFilename = resolveVideoDownloadFilename({
    projectTitle: p.projectTitle,
    script: p.mode === "script" ? p.script : null,
  });
  const router = useRouter();
  const [step, setStep] = useState<0 | 1>(0);
  const [helpOpen, setHelpOpen] = useState(false);
  const [firstClipPath, setFirstClipPath] = useState(false);
  const [firstClipPathReason, setFirstClipPathReason] = useState<FirstClipPathDecision["reason"]>("not_paid_equivalent");
  /** The server clears it just after the export reports "done", so a copy still held here is
   *  checked once more before the editor opens. So is one that could not be read; if that fails
   *  again the editor opens all the same, and the draft follows when it arrives. */
  const withLatestDraft = (openEditor: () => void) => {
    if (!pendingEdit && !pendingEditUnread) return openEditor;
    const projectId = p.projectId;
    return () => {
      void reloadPendingEdit().finally(() => {
        if (activeProjectIdRef.current === projectId) openEditor();
      });
    };
  };
  const recoveryConflict = p.recovery.status === "conflict" ? p.recovery : null;
  const localRevision = recoveryConflict?.local?.revision;
  const serverRevision = recoveryConflict?.server?.revision;
  const editorDiagnostics = useEditorDiagnostics({
    phase: job.phase === "done"
      ? "post"
      : job.phase === "rendering" || job.phase === "submitting"
        ? "rendering"
        : "setup",
    lifecycle: recoveryConflict
      ? "recovery-conflict"
      : p.projectInitialization === "ready"
        ? "ready"
        : p.projectInitialization === "empty" || p.projectInitialization === "creating-project"
          ? "new"
          : "loading",
    recoveryValidity: recoveryConflict
      ? recoveryConflict.local?.trusted && recoveryConflict.server?.trusted ? "valid" : "unknown"
      : p.recovery.status === "none" ? "none" : "unknown",
    recoveryVersion: recoveryConflict ? "unknown" : p.recovery.status === "none" ? "none" : "unknown",
    revisionRelation: typeof localRevision === "number" && typeof serverRevision === "number"
      ? localRevision === serverRevision
        ? "same"
        : localRevision < serverRevision ? "older" : "newer"
      : "unknown",
    saveState: p.saveStatus,
  });
  const isMobile = useIsMobile();
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projects, setProjects] = useState<ProjectMenuItem[]>([]);
  const [projectTotal, setProjectTotal] = useState(0);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [projectsReloadRevision, setProjectsReloadRevision] = useState(0);
  const [projectFilter, setProjectFilter] = useState<ProjectStatusFilter>("all");
  const [deleteProject, setDeleteProject] = useState<ProjectMenuItem | null>(null);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);
  const [styleDrawerOpen, setStyleDrawerOpen] = useState(false);
  const [styleDrawerModeTab, setStyleDrawerModeTab] = useState<"all_new" | "clip_style" | "motion_insert">("all_new");
  const emptyProjectState = p.projectInitialization === "empty";
  const editorBlocked = (p.projectInitialization !== "ready" && !emptyProjectState)
    || p.recovery.status !== "none";

  // Render Receipt (D5) — mandatory pre-render summary. Only interposed when the flag
  // is on; with it off handleRender submits directly (byte-identical to before).
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [confirmSubmitting, setConfirmSubmitting] = useState(false);
  const [regenerationProjectId, setRegenerationProjectId] = useState<string | null>(null);
  const reviewingRegeneration = !!p.projectId && regenerationProjectId === p.projectId;
  const [heygenQuotaAlert, setHeygenQuotaAlert] = useState<string | null>(null);
  // Missing-key preflight (Task 2): jobs/route.ts answers a Render/Confirm submit with
  // { error: "missing_key", missingKey } BEFORE creating any VideoJob — no client-side
  // key rules here, just open the modal from the response and retry the same submit path.
  const [missingKeyModal, setMissingKeyModal] = useState<{ type: RequiredKeyType; retry: RetryAction } | null>(null);
  // One step behind missingKey: the user HAS a key/engine picked but no Voice ID set —
  // jobs/route.ts returns this same { error: "missing_voice_id" } shape for BOTH
  // ElevenLabs (no voiceId) and OmniVoice/Hero Voice (no omniVoiceId), with no
  // discriminating field. `engine` is captured off p.voiceEngine at failure time (inside
  // handleSubmitResult, not read live at render) so the dialog can't drift if the user
  // later switches engines — ApiKeyModal is the wrong surface either way (nothing to
  // paste a key into), so this reuses the heygenQuotaAlert AlertDialog shape instead.
  const [missingVoiceIdAlert, setMissingVoiceIdAlert] = useState<{ message: string; retry: RetryAction; engine: V2VoiceEngine } | null>(null);
  // Plan quota ran out (issue #298). The submit response used to fall through to a toast
  // that stringified the error envelope — this holds the parsed facts so the modal can
  // show the Thai reason plus the route out (upgrade, and top-up when credits are live).
  const [quotaModal, setQuotaModal] = useState<QuotaExceededInfo | null>(null);
  const [expiringGrant, setExpiringGrant] = useState<MeData["expiringGrant"]>(null);
  // "ใช้เสียง Gemini แทน" switches voiceEngine (React state, applies next render) then
  // must resubmit — this ref+effect defers the resubmit until p.voiceEngine actually
  // reflects "gemini", since calling submit() synchronously would still close over the
  // pre-switch value.
  const pendingGeminiRetryRef = useRef<RetryAction | null>(null);
  const confirmingRef = useRef(false); // hard guard vs. double-click before re-render
  const activeProjectIdRef = useRef(p.projectId);
  const queryTemplateAppliedRef = useRef(false);
  const mountedRef = useRef(false);
  const archiveGenerationRef = useRef(0);
  const archiveAttemptRef = useRef<{
    token: symbol;
    generation: number;
    projectId: string;
  } | null>(null);
  activeProjectIdRef.current = p.projectId;

  useEffect(() => {
    mountedRef.current = true;
    archiveGenerationRef.current += 1;
    return () => {
      mountedRef.current = false;
      archiveGenerationRef.current += 1;
      archiveAttemptRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (queryTemplateAppliedRef.current || !p.projectReady) return;
    if (typeof window === "undefined") return;
    queryTemplateAppliedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const tplParam = params.get("templateId");
    const motionParam = params.get("motionThemeId");
    const sampleParam = params.get("sample");
    const sourceParam = params.get("source");
    const appliedStyleParam = params.get("appliedStyle");
    if (appliedStyleParam) {
      toast.success(`พร้อมใช้งานสไตล์ "${appliedStyleParam}" แล้ว — แก้บทหรือลอง AI สลับหัวข้อด้านบนได้เลย`);
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("appliedStyle");
      window.history.replaceState({}, "", `${cleanUrl.pathname}${cleanUrl.search}`);
    }
    const isDormantSource =
      sourceParam === "lapsed_payer_d21"
      || sourceParam === "lapsed_payer_d35"
      || sourceParam === "preview_stalled_d3";
    if (!tplParam && !motionParam && sampleParam !== "1" && !isDormantSource) return;

    const validMotionId = motionParam && isMotionThemeId(motionParam) ? motionParam : null;
    const motionPreset = findFlagshipMotionPreset(validMotionId);
    const validTemplateId = tplParam && isActiveStylePackId(tplParam)
      ? tplParam
      : (motionPreset?.templateId ?? null);
    if (validTemplateId && (sampleParam === "1" || validMotionId || !p.templateId)) {
      p.selectVideoTemplate(validTemplateId);
    }
    if (validMotionId) {
      p.setMotionThemeId(validMotionId);
    }
    const starter = findFirstClipStarter(validTemplateId);
    let appliedSample = false;
    const sampleText = motionPreset?.sampleScript ?? starter?.script ?? null;
    if (sampleParam === "1" && sampleText && shouldApplyFirstClipStarterScript(p.script)) {
      p.setMode("script");
      p.setScript(sampleText);
      appliedSample = true;
    }
    if (appliedSample) {
      toast.success("ใส่สคริปต์ตัวอย่างและสไตล์ให้แล้ว — แก้ข้อความหรือกดถัดไปได้เลย");
    }
    if (isDormantSource) {
      trackEvent("dormant_payer_restart_landed", {
        properties: {
          source: sourceParam,
          templateId: validTemplateId,
        },
      });
    }
    if (tplParam || motionParam || sampleParam === "1") {
      const url = new URL(window.location.href);
      url.searchParams.delete("sample");
      url.searchParams.delete("templateId");
      url.searchParams.delete("motionThemeId");
      window.history.replaceState({}, "", `${url.pathname}${url.search}`);
    }
  }, [p.projectReady, p.templateId, p.script, p.selectVideoTemplate, p.setMotionThemeId, p.setMode, p.setScript]);

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((data) => {
        if (!alive) return;
        const onPath = data?.firstClipPath === true;
        setFirstClipPath(onPath);
        setFirstClipPathReason(data?.firstClipPathReason ?? (onPath ? "on_path" : "not_paid_equivalent"));
        setExpiringGrant(data?.expiringGrant ?? null);
      })
      .catch(() => {
        if (alive) {
          setFirstClipPath(false);
          setFirstClipPathReason("not_paid_equivalent");
        }
      });
    return () => { alive = false; };
  }, []);

  const isRendering = job.phase === "rendering" || job.phase === "submitting";
  const firstClipScriptOnly = requiresFirstClipScript({ onPath: firstClipPath, reason: firstClipPathReason });
  const indicatorActive = job.phase === "done" ? 2 : isRendering ? 1 : step;
  const indicatorDone = job.phase === "done" ? [0, 1] : (isRendering || step === 1) ? [0] : [];

  const prevJobPhaseRef = useRef(job.phase);
  const savedDocumentTitleRef = useRef<string | null>(null);
  useEffect(() => {
    const prevPhase = prevJobPhaseRef.current;
    prevJobPhaseRef.current = job.phase;
    if (typeof document === "undefined") return;
    const READY_TAB_TITLE = "✅ พรีวิวพร้อมดาวน์โหลดแล้ว · HERO AI Studio";
    const previewJustFinished =
      (prevPhase === "rendering" || prevPhase === "submitting")
      && job.phase === "done"
      && Boolean(job.output?.preview);
    if (previewJustFinished && document.visibilityState === "hidden") {
      if (savedDocumentTitleRef.current === null && document.title !== READY_TAB_TITLE) {
        savedDocumentTitleRef.current = document.title;
      }
      document.title = READY_TAB_TITLE;
    }
  }, [job.phase, job.output?.preview]);

  useEffect(() => {
    if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    const READY_TAB_TITLE = "✅ พรีวิวพร้อมดาวน์โหลดแล้ว · HERO AI Studio";
    const restoreTitleIfVisible = () => {
      if (document.visibilityState === "visible" && savedDocumentTitleRef.current !== null) {
        if (document.title === READY_TAB_TITLE) {
          document.title = savedDocumentTitleRef.current;
        }
        savedDocumentTitleRef.current = null;
      }
    };
    document.addEventListener("visibilitychange", restoreTitleIfVisible);
    return () => {
      document.removeEventListener("visibilitychange", restoreTitleIfVisible);
      if (savedDocumentTitleRef.current !== null && document.title === READY_TAB_TITLE) {
        document.title = savedDocumentTitleRef.current;
      }
      savedDocumentTitleRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!projectMenuOpen) return;
    let alive = true;
    setProjectsLoading(true);
    setProjectsError(null);
    fetchRecentProjectMenu()
      .then((snapshot) => {
        if (!alive) return;
        setProjects(snapshot.projects);
        setProjectTotal(snapshot.total);
      })
      .catch((error) => {
        if (!alive) return;
        setProjectsError(error instanceof Error ? error.message : "โหลดรายการโปรเจกต์ไม่สำเร็จ กรุณาลองใหม่");
      })
      .finally(() => { if (alive) setProjectsLoading(false); });
    return () => { alive = false; };
  }, [projectMenuOpen, p.projectId, projectsReloadRevision]);

  useEffect(() => {
    if (!editorBlocked) return;
    setProjectMenuOpen(false);
    setDeleteProject(null);
    setReceiptOpen(false);
  }, [editorBlocked]);

  // Made again: the finished clip is put away as `onEdit` below does, also when the project opens it once more.
  const [makingAgain, setMakingAgain] = useState(!!startAt);
  const madeAgainRef = useRef(false);
  if (makingAgain && job.phase === "submitting") setMakingAgain(false);
  useEffect(() => {
    if (!makingAgain || editorBlocked || !p.projectReady) return;
    if (!madeAgainRef.current) {
      madeAgainRef.current = true;
      setRegenerationProjectId(p.projectId);
      reset();
      setStep(startAt === "receipt" ? 1 : 0);
      setReceiptOpen(startAt === "receipt");
    } else if (job.phase === "done") {
      reset();
    }
  }, [makingAgain, editorBlocked, p.projectReady, p.projectId, job.phase, reset, startAt]);

  // The new detailed editor: from the moment the clip is done nothing of the old one is mounted for it. It takes the clip
  // only when everything that was changed here is on the server. Otherwise the clip is opened here and stays: the draft
  // of this shell is then the only one that has the change, and its own save messages say so.
  const [keptJobId, setKeptJobId] = useState<string | null>(null);
  const handsOver = !!clipGoesTo && job.phase === "done" && !!job.output?.preview && !!job.jobId && job.jobId !== givenBackJobId
    && job.jobId !== keptJobId && !shouldShowUnavailablePreview(job.phase, job.mediaState);
  const handedOverRef = useRef<string | null>(null);
  const handoverTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { projectId, flushPendingProjectDraft } = p;
  const { jobId } = job;
  const handoverRef = useRef({ projectId, jobId, clipGoesTo });
  useEffect(() => { handoverRef.current = { projectId, jobId, clipGoesTo }; });
  useEffect(() => () => clearTimeout(handoverTimerRef.current), []);
  useEffect(() => {
    if (!handsOver || makingAgain || editorBlocked || clipGoesTo === "unknown") return;
    if (!projectId || !jobId || handedOverRef.current === jobId) return;
    handedOverRef.current = jobId;
    const tooLate = new Promise<false>((resolve) => { handoverTimerRef.current = setTimeout(() => resolve(false), HANDOVER_WAIT_MS); });
    void Promise.race([flushPendingProjectDraft().catch(() => false), tooLate]).then((isWritten) => {
      clearTimeout(handoverTimerRef.current);
      const now = handoverRef.current;
      if (!mountedRef.current || now.projectId !== projectId || now.jobId !== jobId) return;
      if (isWritten && typeof now.clipGoesTo === "function") now.clipGoesTo(projectId, jobId);
      else setKeptJobId(jobId);
    });
  }, [handsOver, makingAgain, editorBlocked, clipGoesTo, projectId, flushPendingProjectDraft, jobId]);
  const holdsClipBack = handsOver || (makingAgain && job.phase === "done");

  function handleSubmitResult(result: SubmitResult, retry: RetryAction) {
    if (result.ok) {
      if (result.warning) toast.warning(result.warning);
      return;
    }
    if (result.code === "render_receipt_changed") {
      if (!editorBlocked) setReceiptOpen(true);
      toast.info(result.message ?? "ประมาณการคลิปเปลี่ยนแล้ว กรุณาตรวจและยืนยันอีกครั้ง");
      return;
    }
    if (result.code === "quota" && result.provider === "heygen") {
      setHeygenQuotaAlert(result.message ?? "เครดิต HeyGen ไม่เพียงพอสำหรับสร้าง Avatar");
      return;
    }
    if (result.missingKey) {
      setMissingKeyModal({ type: result.missingKey, retry });
      return;
    }
    if (result.missingVoiceId) {
      // Capture the engine NOW, off the request that just failed — not later via
      // p.voiceEngine at render time, which the Gemini-switch escape hatch mutates.
      setMissingVoiceIdAlert({ message: result.message ?? "ต้องระบุ Voice ID", retry, engine: p.voiceEngine });
      return;
    }
    if (result.quota) {
      trackEvent("quota_hit", {
        category: "product",
        status: "info",
        properties: {
          kind: "minutes",
          plan: p.plan ?? null,
          onTrial: p.isActiveTrial,
          canBuyCredits: result.quota.canBuyCredits,
        },
      });
      setQuotaModal(result.quota);
      return;
    }
    toast.error(result.message ?? "ส่งงานไม่สำเร็จ");
  }

  async function handleRender() {
    if (editorBlocked) {
      setReceiptOpen(false);
      toast.error("โปรเจกต์กำลังโหลดหรือซิงค์ข้อมูล — รอสักครู่แล้วกดเรนเดอร์อีกครั้ง");
      return;
    }
    if (!p.canRunProjectOperation()) {
      toast.error("โปรเจกต์กำลังกู้คืน/โหลด — รอสักครู่แล้วกดเรนเดอร์อีกครั้ง");
      return;
    }
    if (!CREDITS_LIVE_CLIENT && !reviewingRegeneration) {
      const r = await submit();
      handleSubmitResult(r, { kind: "render" });
      return;
    }
    setReceiptOpen(true);
  }

  // Confirm from the receipt → the ONE real submit. Ref-guarded so a rapid double-click
  // can't fire submit twice before React re-renders the disabled button.
  async function handleConfirmRender(confirmedMeteredMinutes: number) {
    if (editorBlocked || !p.canRunProjectOperation()) {
      setReceiptOpen(false);
      toast.error("โปรเจกต์กำลังโหลดหรือซิงค์ข้อมูล — รอสักครู่แล้วกดเรนเดอร์อีกครั้ง");
      return;
    }
    if (confirmingRef.current) return;
    confirmingRef.current = true;
    setConfirmSubmitting(true);
    let reopenReceipt = false;
    try {
      const r = await submit(CREDITS_LIVE_CLIENT ? confirmedMeteredMinutes : undefined);
      if (r.ok) setRegenerationProjectId(null);
      reopenReceipt = !r.ok && r.code === "render_receipt_changed";
      handleSubmitResult(r, { kind: "confirm", minutes: confirmedMeteredMinutes });
    } finally {
      confirmingRef.current = false;
      setConfirmSubmitting(false);
      if (reopenReceipt && !editorBlocked) {
        setReceiptOpen(true);
      } else {
        setReceiptOpen(false); // ok → shell already swapped to RenderingScreen; fail → back to Step2
      }
    }
  }

  function runRetryAction(retry: RetryAction) {
    if (retry.kind === "confirm") void handleConfirmRender(retry.minutes);
    else void handleRender();
  }

  // Fires once p.voiceEngine actually reads back "gemini" after the modal's
  // "ใช้เสียง Gemini แทน" click called p.setVoiceEngine("gemini") — state updates are
  // async, so resubmitting synchronously in the click handler would still submit with
  // the pre-switch (ElevenLabs) engine.
  useEffect(() => {
    if (p.voiceEngine !== "gemini") return;
    const retry = pendingGeminiRetryRef.current;
    if (!retry) return;
    pendingGeminiRetryRef.current = null;
    runRetryAction(retry);
  }, [p.voiceEngine]);

  async function handleCancel() {
    const r = await cancel();
    if (!r.ok && r.message) toast.error(r.message);
  }

  async function handleNewProject() {
    if (!p.canRunProjectOperation() && !emptyProjectState) return;
    reset();
    setStep(0);
    const projectId = await p.resetProject();
    if (!projectId) return;
    const url = new URL(window.location.href);
    url.pathname = "/video-editor";
    url.searchParams.set("ui", "v2");
    url.searchParams.set("projectId", projectId);
    url.searchParams.delete("empty");
    window.history.replaceState({}, "", `${url.pathname}?${url.searchParams.toString()}`);
  }

  const followUpPendingRef = useRef(false);
  const [followUpPending, setFollowUpPending] = useState(false);
  async function handleFollowUpProject() {
    if (followUpPendingRef.current || !p.projectId || !p.canRunProjectOperation()) return;
    followUpPendingRef.current = true;
    setFollowUpPending(true);
    try {
      const response = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(p.projectId)}/follow-up`, { method: "POST" });
      const result = await response.json().catch(() => null) as { projectId?: unknown; fallbacks?: unknown } | null;
      if (!response.ok || typeof result?.projectId !== "string") throw new Error("follow_up_failed");
      trackEvent("editor_follow_up_started", { properties: { surface: "post_export" } });
      const url = new URL("/video-editor", window.location.origin);
      url.searchParams.set("ui", "v2");
      url.searchParams.set("projectId", result.projectId);
      if (Array.isArray(result.fallbacks) && result.fallbacks.length > 0) {
        url.searchParams.set("followUpFallback", result.fallbacks.filter((notice): notice is string => typeof notice === "string").join(" · ").slice(0, 1200));
      }
      // A full reload clears the source editor's in-memory draft and job state.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`${url.pathname}?${url.searchParams.toString()}`);
    } catch {
      toast.error("เริ่มคลิปตอนต่อไปไม่สำเร็จ กรุณาลองอีกครั้ง");
      followUpPendingRef.current = false;
      setFollowUpPending(false);
    }
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const notice = url.searchParams.get("followUpFallback");
    if (!notice) return;
    toast.message(notice.slice(0, 1200));
    url.searchParams.delete("followUpFallback");
    window.history.replaceState({}, "", `${url.pathname}?${url.searchParams.toString()}`);
  }, []);

  function openProject(projectId: string) {
    if (!p.canRunProjectOperation() && !emptyProjectState) return;
    if (!projectId || projectId === p.projectId) return;
    const url = new URL(window.location.href);
    url.pathname = "/video-editor";
    url.searchParams.set("ui", "v2");
    url.searchParams.set("projectId", projectId);
    url.searchParams.delete("empty");
    window.location.assign(`${url.pathname}?${url.searchParams.toString()}`);
  }

  function navigateAfterArchivedProject(projectId?: string) {
    const url = new URL(window.location.href);
    url.pathname = "/video-editor";
    url.searchParams.set("ui", "v2");
    if (projectId) {
      url.searchParams.set("projectId", projectId);
      url.searchParams.delete("empty");
    } else {
      url.searchParams.delete("projectId");
      url.searchParams.set("empty", "1");
    }
    window.location.assign(`${url.pathname}?${url.searchParams.toString()}`);
  }

  function requestDeleteProject(project: ProjectMenuItem) {
    if (!p.canRunProjectOperation() && !emptyProjectState) return;
    if (projectDeleteBlocked(project.status)) {
      toast.error("โปรเจกต์นี้กำลังทำงานอยู่ — รอให้เสร็จก่อนลบ");
      return;
    }
    setDeleteProject(project);
    setProjectMenuOpen(false);
  }

  async function handleDeleteProject() {
    if (!p.canRunProjectOperation() && !emptyProjectState) return;
    const project = deleteProject;
    if (!project || deletingProjectId) return;
    if (projectDeleteBlocked(project.status)) {
      setDeleteProject(null);
      toast.error("โปรเจกต์นี้กำลังทำงานอยู่ — รอให้เสร็จก่อนลบ");
      return;
    }
    const attempt = {
      token: Symbol("archive-project"),
      generation: archiveGenerationRef.current,
      projectId: project.id,
    };
    const ownsAttempt = () => (
      mountedRef.current
      && archiveGenerationRef.current === attempt.generation
      && archiveAttemptRef.current?.token === attempt.token
      && archiveAttemptRef.current.projectId === attempt.projectId
    );
    archiveAttemptRef.current = attempt;
    setDeletingProjectId(project.id);
    try {
      const res = await fetch(`/api/editor-projects/${encodeURIComponent(project.id)}`, { method: "DELETE" });
      if (!ownsAttempt()) return;
      const data = await res.json().catch(() => null);
      if (!ownsAttempt()) return;
      if (!res.ok) throw new Error(customerApiErrorMessage(data, "นำโปรเจกต์ออกไม่สำเร็จ กรุณาลองใหม่"));
      const fallbackProjects = projects.filter((item) => item.id !== project.id);
      let remainingProjects = fallbackProjects;
      let remainingTotal = Math.max(0, projectTotal - 1);
      try {
        const snapshot = await fetchRecentProjectMenu();
        remainingProjects = snapshot.projects.filter((item) => item.id !== project.id);
        remainingTotal = snapshot.total;
      } catch {
        toast.error("นำโปรเจกต์ออกแล้ว แต่โหลดรายการล่าสุดไม่สำเร็จ — กำลังใช้รายการที่มีอยู่");
      }
      if (!ownsAttempt()) return;
      setProjects(remainingProjects);
      setProjectTotal(remainingTotal);
      setDeleteProject(null);
      if (activeProjectIdRef.current === project.id) {
        if (!ownsAttempt()) return;
        if (!p.completeArchivedProject(project.id)) return;
        if (!ownsAttempt() || activeProjectIdRef.current !== project.id) return;
        const nextProject = remainingProjects[0];
        if (nextProject) {
          toast.success(`นำโปรเจกต์ออกแล้ว กำลังเปิด ${nextProject.title || "โปรเจกต์ถัดไป"}`);
          navigateAfterArchivedProject(nextProject.id);
        } else {
          toast.success("นำโปรเจกต์ออกแล้ว ตอนนี้ไม่มีโปรเจกต์ค้างอยู่");
          navigateAfterArchivedProject();
        }
        return;
      }
      toast.success("นำโปรเจกต์ออกจากรายการแล้ว");
    } catch (error) {
      if (!ownsAttempt()) return;
      toast.error(error instanceof Error ? error.message : "นำโปรเจกต์ออกไม่สำเร็จ");
    } finally {
      if (ownsAttempt()) {
        archiveAttemptRef.current = null;
        setDeletingProjectId(null);
      }
    }
  }

  const visibleProjects = filterProjectMenuItems(projects, projectFilter);
  // jobs/route.ts sends the identical { error: "missing_voice_id" } shape for
  // ElevenLabs (no voiceId, :514) and OmniVoice/Hero Voice (no omniVoiceId, :493) —
  // discriminate on the engine captured at failure time so the title/copy never
  // names a provider the user didn't actually pick, and only the ElevenLabs cost
  // pitch gets appended for the ElevenLabs case.
  const missingVoiceIdCopy = missingVoiceIdAlert ? {
    title: missingVoiceIdAlert.engine === "elevenlabs"
      ? "ต้องระบุ ElevenLabs Voice ID"
      : missingVoiceIdAlert.engine === "omnivoice"
        ? "ต้องเลือกเสียง Hero Voice"
        : "ต้องระบุ Voice ID",
    description: missingVoiceIdAlert.engine === "elevenlabs"
      ? `${missingVoiceIdAlert.message} — เสียง ElevenLabs ต้องใช้คีย์ของคุณเองและมีค่าใช้จ่าย — เสียง Gemini ใช้ได้ทันที ไม่ต้องตั้งค่า`
      : missingVoiceIdAlert.message,
  } : null;
  return (
    <div
      {...editorDiagnostics}
      ref={newLook ? markNewLook : undefined}
      className={`${v2FontClass} flex h-full min-h-0 flex-1 flex-col`}
      style={{ background: color.bg0, color: color.text }}
    >
      {p.projectInitialization !== "ready" && !emptyProjectState && p.recovery.status === "none" ? (
        <div
          role="status"
          aria-live="polite"
          data-editor-syncing-banner="true"
          className="flex shrink-0 items-center justify-center gap-2 px-4 py-2 text-[12px]"
          style={{
            background: "rgba(56,189,248,.10)",
            borderBottom: "1px solid rgba(56,189,248,.24)",
            color: color.infoText,
            fontFamily: font.body,
          }}
        >
          <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden="true" />
          <span>กำลังเตรียมโปรเจกต์ — ระบบกำลังโหลดและซิงค์ข้อมูลล่าสุด รอสักครู่ก่อนเริ่มเรนเดอร์</span>
        </div>
      ) : null}
      <div
        inert={editorBlocked ? true : undefined}
        aria-hidden={editorBlocked ? "true" : undefined}
        className="contents"
      >
      {/* Topbar 58px — single unified bar (full-screen editor: no dashboard chrome) */}
      <header
        data-editor-topbar=""
        className="flex h-[58px] shrink-0 items-center justify-between gap-2 px-4"
        style={{ borderBottom: `1px solid ${color.cardBorder}` }}
      >
        {/* ── Left: back → dashboard + (desktop) H logo + project name + subline ── */}
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            data-editor-recovery-focus-fallback="true"
            onClick={() => {
              if (!p.canRunProjectOperation() && !emptyProjectState) return;
              router.push("/dashboard");
            }}
            aria-label="กลับแดชบอร์ด"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[9px] transition-colors hover:brightness-125 lg:h-[34px] lg:w-[34px]"
            style={{ background: "rgba(255,255,255,.05)", color: color.textSecondary }}
          >
            <ChevronLeft size={20} strokeWidth={2.25} />
          </button>

          <div
            data-editor-mark=""
            className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-[9px] text-[14px] font-semibold text-white lg:flex"
            style={{ background: color.gradientPrimary, fontFamily: font.heading }}
          >
            {newLook
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src="/brand/icon.svg" alt="" width={28} height={28} />
              : "H"}
          </div>

          <DropdownMenu
            open={projectMenuOpen && !editorBlocked}
            onOpenChange={(open) => {
              if (open && !p.canRunProjectOperation() && !emptyProjectState) return;
              setProjectMenuOpen(open);
            }}
          >
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="เปิดรายการโปรเจกต์"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[9px] transition-colors hover:brightness-125 lg:h-[34px] lg:w-[34px]"
                style={{ background: "rgba(255,255,255,.05)", color: color.textSecondary }}
              >
                <FolderOpen size={16} strokeWidth={2.1} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-[292px] rounded-[10px] p-1.5"
              style={{ background: color.bg1, border: `1px solid ${color.cardBorder}`, color: color.text }}
            >
              <DropdownMenuLabel className="flex items-center justify-between gap-3 px-2 py-1.5" style={{ font: `600 11px ${font.heading}`, color: color.textFaint }}>
                <span>โปรเจกต์ล่าสุด</span>
                <span style={{ fontWeight: 400 }}>
                  {projectTotal > projects.length ? `${projects.length} จาก ${projectTotal}` : `${projectTotal} รายการ`}
                </span>
              </DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => void handleNewProject()}
                className="rounded-[8px] px-2.5 py-2"
                style={{ color: color.primary300, cursor: "pointer" }}
              >
                <Plus size={14} />
                <span style={{ fontSize: 12 }}>โปรเจกต์ใหม่</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator style={{ background: color.cardBorder }} />
              <div className="flex gap-1 px-1 py-1.5">
                {(Object.keys(PROJECT_STATUS_FILTER_LABEL) as ProjectStatusFilter[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setProjectFilter(key);
                    }}
                    className="rounded-[7px] px-2 py-1"
                    style={{
                      background: projectFilter === key ? color.selectedBg : "transparent",
                      border: `1px solid ${projectFilter === key ? color.selectedBorder : "transparent"}`,
                      color: projectFilter === key ? color.primary300 : color.textFaint,
                      cursor: "pointer",
                      fontSize: 10.5,
                    }}
                  >
                    {PROJECT_STATUS_FILTER_LABEL[key]}
                  </button>
                ))}
              </div>
              <DropdownMenuSeparator style={{ background: color.cardBorder }} />
              {projectsLoading ? (
                <DropdownMenuItem disabled className="rounded-[8px] px-2.5 py-2" style={{ color: color.textFaint }}>
                  <span style={{ fontSize: 12 }}>กำลังโหลด…</span>
                </DropdownMenuItem>
              ) : projectsError ? (
                <div className="flex items-center justify-between gap-3 rounded-[8px] px-2.5 py-2" role="alert">
                  <span style={{ fontSize: 11, color: color.danger }}>โหลดรายการไม่สำเร็จ</span>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setProjectsReloadRevision((value) => value + 1);
                    }}
                    className="rounded-[7px] px-2 py-1 focus-visible:outline-2 focus-visible:outline-offset-2"
                    style={{ color: color.link, background: color.selectedBg, border: `1px solid ${color.selectedBorder}`, fontSize: 11 }}
                  >
                    ลองใหม่
                  </button>
                </div>
              ) : visibleProjects.length === 0 ? (
                <DropdownMenuItem disabled className="rounded-[8px] px-2.5 py-2" style={{ color: color.textFaint }}>
                  <span style={{ fontSize: 12 }}>ไม่มีโปรเจกต์ในตัวกรองนี้</span>
                </DropdownMenuItem>
              ) : visibleProjects.map((project) => {
                const active = project.id === p.projectId;
                const deleteBlocked = projectDeleteBlocked(project.status);
                const deleting = deletingProjectId === project.id;
                const activityDate = projectMenuDate(project);
                const agentLabel = projectMenuAgentLabel(project);
                return (
                  <DropdownMenuItem
                    key={project.id}
                    onSelect={(event) => {
                      event.preventDefault();
                      openProject(project.id);
                    }}
                    className="rounded-[8px] px-2.5 py-2"
                    style={{ color: active ? color.primary300 : color.textSecondary, cursor: active ? "default" : "pointer" }}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                      {active ? <Check size={13} strokeWidth={2.4} /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate" style={{ fontSize: 12 }}>{project.title || "New Project"}</span>
                      {activityDate ? (
                        <span className="mt-0.5 block truncate" style={{ fontSize: 9.5, color: color.textFaintest }}>
                          แก้ไข {activityDate}
                        </span>
                      ) : null}
                      {agentLabel ? (
                        <span className="mt-0.5 block truncate" style={{ fontSize: 9.5, color: color.textFaintest }}>
                          {agentLabel}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0" style={{ fontSize: 10, color: color.textFaint }}>
                      {projectStatusLabel(project.status)}
                    </span>
                    <button
                      type="button"
                      aria-label="นำโปรเจกต์ออกจากรายการ"
                      aria-disabled={deleteBlocked || deleting}
                      title={deleteBlocked ? "รอให้งานเสร็จก่อนนำออก" : "นำออกจากรายการ"}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (deleting) return;
                        requestDeleteProject(project);
                      }}
                      className="ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-[7px] transition-colors lg:h-7 lg:w-7"
                      style={{
                        color: deleteBlocked ? color.textFaintest : color.textFaint,
                        cursor: deleteBlocked ? "not-allowed" : "pointer",
                        opacity: deleteBlocked ? 0.45 : 1,
                        background: "transparent",
                        border: "none",
                      }}
                    >
                      {deleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} strokeWidth={2} />}
                    </button>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <div className="flex min-w-0 flex-col leading-tight">
            {emptyProjectState ? (
              <span style={{ font: `500 13.5px ${font.heading}`, color: color.text }}>ยังไม่มีโปรเจกต์</span>
            ) : (
              <input
                aria-label="ชื่อโปรเจกต์"
                value={p.projectTitle}
                onChange={(event) => p.setProjectTitle(event.target.value.slice(0, 80))}
                onBlur={() => {
                  const trimmed = p.projectTitle.trim();
                  p.setProjectTitle(trimmed || "New Project");
                }}
                className="-mx-1.5 min-w-0 truncate rounded-[6px] border-0 bg-transparent px-1.5 py-0 outline-none transition-colors focus:bg-white/[.06] focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{ font: `500 13.5px ${font.heading}`, color: color.text }}
              />
            )}
            <div className="hidden items-center gap-1.5 lg:flex" style={{ fontSize: 10.5, color: color.textFaint }}>
              {emptyProjectState ? <span>ระบบจะสร้างเมื่อมิวกดเริ่ม</span> : (
                <SaveStatus
                  status={worseSaveStatus(p.saveStatus, subtitleSaveStatus)}
                  onRetry={() => {
                    if (p.saveStatus === "error") p.retryProjectSave();
                    if (subtitleSaveStatus === "error") subtitleSave?.retry();
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* ── Center: step indicator — desktop labels / mobile dots (logic unchanged) ── */}
        {/* desktop (≥lg): full step labels — เหมือนเดิมทุก px */}
        <div className="hidden lg:flex">
          <StepIndicator
            active={indicatorActive}
            done={indicatorDone}
            onStepClick={(i) => { if (!isRendering && job.phase !== "done" && i < step) setStep(i as 0 | 1); }}
          />
        </div>
        {/* mobile (<lg): compact numbered dots */}
        <div className="flex lg:hidden">
          <StepIndicator
            active={indicatorActive}
            done={indicatorDone}
            onStepClick={(i) => { if (!isRendering && job.phase !== "done" && i < step) setStep(i as 0 | 1); }}
            compact
          />
        </div>

        {/* ── Right: bell + help (desktop) + account menu (always; folds help/escape on mobile) ── */}
        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden lg:flex">
            <QuotaStatus variant="chip" refreshKey={job.phase === "done" ? 1 : 0} />
          </div>
          <div className="hidden items-center gap-3 lg:flex">
            {!firstClipPath && !emptyProjectState && !isRendering && job.phase !== "done" ? (
              <button
                type="button"
                onClick={() => {
                  setStyleDrawerModeTab(step === 1 ? "motion_insert" : "clip_style");
                  setStyleDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors hover:bg-white/10"
                style={{
                  borderColor: color.cardBorder,
                  color: color.primary300,
                  fontFamily: font.body,
                }}
              >
                <Layers size={13} />
                คลังสไตล์
              </button>
            ) : null}
            <NotificationBell />
            {/* A visible button on every path, the first-clip path included: new accounts are the
                ones who need it most (ticket cmxe94vyv03n3lc4d0nsxsm90 — the old grey text link
                was missed). Opens in a new tab so the project stays put. */}
            {!newLook && <Link
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors hover:bg-white/10"
              style={{ borderColor: color.cardBorder, color: color.primary300, fontFamily: font.body }}
            >
              <BookOpen size={13} />
              วิธีใช้งาน
            </Link>}
          </div>
          {newLook && <StudioHelp me={null} support={() => setHelpOpen(true)} />}
          {helpOpen && <SupportModal open onClose={() => setHelpOpen(false)} />}
          <AccountMenu
            extraItems={(
              <DropdownMenuItem asChild className="cursor-pointer lg:hidden">
                <Link href="/docs" target="_blank" rel="noopener noreferrer">
                  <BookOpen className="mr-2 h-4 w-4" />
                  วิธีใช้งาน
                </Link>
              </DropdownMenuItem>
            )}
          />
        </div>
      </header>

      <div
        data-editor-quota-row=""
        className="flex min-h-9 shrink-0 items-center justify-center px-2 py-1 lg:hidden"
        style={{ borderBottom: `1px solid ${color.cardBorder}`, background: color.bg1 }}
      >
        <QuotaStatus variant="chip" refreshKey={job.phase === "done" ? 1 : 0} />
      </div>

      {expiringGrant && !emptyProjectState && !isRendering && job.phase !== "done" ? (
        <div className="shrink-0 px-5 pt-2.5">
          <GrantExpiryBanner grant={expiringGrant} surface="editor" compact />
        </div>
      ) : null}

      {firstClipPath && !emptyProjectState && !isRendering && job.phase !== "done" && job.phase !== "failed" ? (
        <div
          className="shrink-0 px-7 py-2.5 text-[13px]"
          style={{
            background: color.selectedBg,
            borderBottom: `1px solid ${color.selectedBorder}`,
            color: color.primary300,
            fontFamily: font.body,
          }}
        >
          {p.mode === "upload"
            ? "คลิปแรก: อัปโหลดคลิปแนวตั้ง แล้วระบบจะทำซับและบีโรลให้อัตโนมัติ"
            : "คลิปแรก: วางสคริปต์แล้วกดสร้าง — ระบบใช้แบรนด์เดียวกันให้อัตโนมัติ"}
        </div>
      ) : null}

      {job.phase === "done" && job.output?.preview && p.mode === "script" &&
        Boolean(job.output.preview.voiceUrl) && !holdsClipBack &&
        !shouldShowUnavailablePreview(job.phase, job.mediaState) ? (
        <NarrationDurationReview
          targetSec={p.scriptTargetDurationSec}
          audioDurationMs={job.output.preview.audioDurationMs}
          voiceUrl={job.output.preview.voiceUrl}
          onEdit={() => {
            setRegenerationProjectId(p.projectId);
            reset();
            setStep(0);
          }}
          onRegenerate={() => {
            if (editorBlocked || !p.canRunProjectOperation()) {
              setReceiptOpen(false);
              toast.error("โปรเจกต์กำลังโหลดหรือซิงค์ข้อมูล — รอสักครู่แล้วกดเรนเดอร์อีกครั้ง");
              return;
            }
            setRegenerationProjectId(p.projectId);
            setReceiptOpen(true);
          }}
        />
      ) : null}

      {emptyProjectState ? (
        <EmptyProjectView onCreate={() => void handleNewProject()} />
      ) : isRendering ? (
        <RenderingScreen
          job={job}
          hasAvatar={p.mode !== "upload" && p.useAvatar && !!p.avatarId}
          uploadMode={p.mode === "upload"}
          exportMode={job.jobType === "export"}
          visualMode={p.brollSource === "kie-image" ? "ai-image" : p.brollSource === "automix" ? "automix" : "stock"}
          onCancel={handleCancel}
        />
      ) : holdsClipBack ? (
        <main className="min-h-0 flex-1" aria-busy="true" />
      ) : shouldShowUnavailablePreview(job.phase, job.mediaState) ? (
        <ExpiredPreviewView
          state={job.mediaState}
          onRerender={() => prepareExpiredPreviewRerender(reset, setStep)}
        />
      ) : job.phase === "done" ? (
        job.output?.preview ? (
          isMobile ? (
            <PostPhaseMobile {...postPhaseProjectProps} job={job} script={p.mode === "script" ? p.script : ""} onExportJob={submitExport} onAdoptJob={adoptJob} onNewProject={handleNewProject} onPreviewError={markPreviewMissing} internalAiTester={p.internalAiTester} sceneRerollEnabled={job.sceneRerollCapability?.available === true} sceneRerollUnavailableReason={job.sceneRerollCapability?.message ?? undefined} starterImageAllowance={p.starterAiImageAllowance} expiringGrant={expiringGrant} downloadFilename={downloadFilename} />
          ) : (
            <PostPhase {...postPhaseProjectProps} job={job} script={p.mode === "script" ? p.script : ""} onExportJob={submitExport} onAdoptJob={adoptJob} onNewProject={handleNewProject} onPreviewError={markPreviewMissing} internalAiTester={p.internalAiTester} sceneRerollEnabled={job.sceneRerollCapability?.available === true} sceneRerollUnavailableReason={job.sceneRerollCapability?.message ?? undefined} starterImageAllowance={p.starterAiImageAllowance} expiringGrant={expiringGrant} downloadFilename={downloadFilename} />
          )
        ) : (
          <ExportedView
            job={job}
            script={p.mode === "script" ? p.script : ""}
            headline={p.headlineHook?.headline}
            onNewProject={handleNewProject}
            onFollowUpProject={handleFollowUpProject}
            followUpPending={followUpPending}
            onEditPreview={(job.output?.sourceJobId ?? p.activeJobId)
              ? withLatestDraft(job.output?.editSnapshot
                ? resumeExportEditSnapshot
                : () => resumeJob((job.output?.sourceJobId ?? p.activeJobId)!))
              : undefined}
            expiringGrant={expiringGrant}
            downloadFilename={downloadFilename}
          />
        )
      ) : job.phase === "failed" ? (
        <FailedView
          job={job}
          exportMode={job.jobType === "export"}
          plan={p.plan ?? null}
          onTrial={p.isActiveTrial}
          onSwitchFaceless={() => {
            p.setUseAvatar(false);
            reset();
            setStep(1);
            toast.success("เปลี่ยนเป็น Faceless แล้ว — พร้อมลองสร้างใหม่");
          }}
          onBack={() => {
            if (job.jobType === "export") {
              resumeFailedExportPreview();
              return;
            }
            reset();
            setStep(1);
          }}
        />
      ) : step === 0 ? (
        <Step1Script
          p={p}
          onNext={() => setStep(1)}
          onExpressRender={() => void handleRender()}
          onOpenStyleDrawer={(mode = "clip_style") => {
            setStyleDrawerModeTab(mode);
            setStyleDrawerOpen(true);
          }}
          firstClipPath={firstClipPath}
          firstClipScriptOnly={firstClipScriptOnly}
        />
      ) : (
        <Step2Elements
          p={p}
          onRender={handleRender}
          onOpenStyleDrawer={(mode = "clip_style") => {
            setStyleDrawerModeTab(mode);
            setStyleDrawerOpen(true);
          }}
          firstClipPath={firstClipPath}
        />
      )}

      {(CREDITS_LIVE_CLIENT || reviewingRegeneration) && (
        <RenderReceiptDialog
          p={p}
          regeneration={reviewingRegeneration}
          open={receiptOpen && !editorBlocked}
          submitting={confirmSubmitting}
          onConfirm={(confirmedMeteredMinutes) => void handleConfirmRender(confirmedMeteredMinutes)}
          onCancel={() => { if (!confirmSubmitting) setReceiptOpen(false); }}
        />
      )}

      <AlertDialog open={!!heygenQuotaAlert} onOpenChange={(open) => { if (!open) setHeygenQuotaAlert(null); }}>
        <AlertDialogContent className="border" style={{ background: color.bg1, borderColor: color.cardBorder, color: color.text }}>
          <AlertDialogHeader>
            <AlertDialogTitle style={{ color: color.text }}>เครดิต HeyGen ไม่เพียงพอ</AlertDialogTitle>
            <AlertDialogDescription style={{ color: color.textSecondary }}>
              {heygenQuotaAlert} ระบบยังไม่ได้เริ่มสร้างคลิปและยังไม่ได้หักนาทีของแพ็กเกจ
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setHeygenQuotaAlert(null)}>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction asChild>
              <a href="https://app.heygen.com/settings?nav=API" target="_blank" rel="noreferrer">ไปที่ HeyGen</a>
            </AlertDialogAction>
            <AlertDialogAction
              onClick={() => {
                p.setUseAvatar(false);
                setHeygenQuotaAlert(null);
                toast.success("เปลี่ยนเป็น Faceless แล้ว — กดเริ่มสร้างอีกครั้งได้เลย");
              }}
            >
              ใช้แบบ Faceless
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!missingVoiceIdAlert} onOpenChange={(open) => { if (!open) setMissingVoiceIdAlert(null); }}>
        <AlertDialogContent className="border" style={{ background: color.bg1, borderColor: color.cardBorder, color: color.text }}>
          <AlertDialogHeader>
            <AlertDialogTitle style={{ color: color.text }}>{missingVoiceIdCopy?.title}</AlertDialogTitle>
            <AlertDialogDescription style={{ color: color.textSecondary }}>
              {missingVoiceIdCopy?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {/* Dismiss = go pick a Voice ID in Step2's own picker (ElevenLabs or Hero
                Voice, whichever engine failed). No retry is pending (only the
                Gemini-switch action below arms pendingGeminiRetryRef),
                so closing here leaves the editor idle on Step2 with nothing queued. */}
            <AlertDialogCancel onClick={() => setMissingVoiceIdAlert(null)}>ยกเลิก</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!missingVoiceIdAlert) return;
                pendingGeminiRetryRef.current = missingVoiceIdAlert.retry;
                setMissingVoiceIdAlert(null);
                p.setVoiceEngine("gemini");
              }}
            >
              ใช้เสียง Gemini แทน (ฟรี)
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {missingKeyModal && (
        <ApiKeyModal
          keyType={missingKeyModal.type}
          onClose={() => setMissingKeyModal(null)}
          onSaved={() => {
            const retry = missingKeyModal.retry;
            setMissingKeyModal(null);
            runRetryAction(retry);
          }}
          {...(missingKeyModal.type === "elevenlabs" ? {
            secondaryAction: {
              label: "ใช้เสียง Gemini แทน (ฟรี)",
              description: "เสียง ElevenLabs ต้องใช้คีย์ของคุณเองและมีค่าใช้จ่าย — เสียง Gemini ใช้ได้ทันที ไม่ต้องตั้งค่า",
              onClick: () => {
                pendingGeminiRetryRef.current = missingKeyModal.retry;
                p.setVoiceEngine("gemini");
                setMissingKeyModal(null);
              },
            },
          } : {})}
        />
      )}

      <UpgradeModal
        open={!!quotaModal}
        onClose={() => setQuotaModal(null)}
        title="โควต้าเรนเดอร์รอบนี้ใช้ครบแล้ว"
        message={quotaModal
          ? quotaExceededText(quotaModal, "โควต้าเรนเดอร์รอบนี้ใช้ครบแล้ว — อัปเกรดแพ็กเกจเพื่อสร้างคลิปต่อ")
          : undefined}
        minuteQuota
        ctaLabel="ดูแผนราคา — อัปเกรดเลย"
        pricingHref={QUOTA_PRICING_HREF}
        secondaryCta={quotaModal?.canBuyCredits
          ? { label: "เติมเครดิต", href: QUOTA_BUY_CREDITS_HREF }
          : undefined}
      />

      <AlertDialog
        open={!!deleteProject && !editorBlocked}
        onOpenChange={(open) => {
          if (open && !p.canRunProjectOperation() && !emptyProjectState) return;
          if (!open && !deletingProjectId) setDeleteProject(null);
        }}
      >
        <AlertDialogContent className="border" style={{ background: color.bg1, borderColor: color.cardBorder, color: color.text }}>
          <AlertDialogHeader>
            <AlertDialogTitle style={{ font: `600 16px ${font.heading}`, color: color.text }}>
              {deleteProject?.id === p.projectId ? "นำโปรเจกต์ที่เปิดอยู่ออกจากรายการ?" : "นำโปรเจกต์นี้ออกจากรายการ?"}
            </AlertDialogTitle>
            <AlertDialogDescription style={{ color: color.textSecondary, lineHeight: 1.7 }}>
              {deleteProject?.id === p.projectId
                ? "โปรเจกต์จะหายจากรายการนี้ ระบบจะเปิดโปรเจกต์ถัดไปให้ ถ้าไม่เหลือ จะหยุดที่หน้าว่างโดยไม่สร้าง New Project เพิ่ม วิดีโอใน Gallery จะยังอยู่"
                : "โปรเจกต์จะหายจากรายการนี้ แต่วิดีโอใน Gallery จะยังอยู่"}
              {deleteProject?.title ? `: ${deleteProject.title}` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={!!deletingProjectId}
              className="border hover:opacity-80"
              style={{ borderColor: color.cardBorder, background: "transparent", color: color.textSecondary }}
            >
              ยกเลิก
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={!!deletingProjectId}
              onClick={(event) => {
                event.preventDefault();
                void handleDeleteProject();
              }}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {deletingProjectId ? <span className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> กำลังนำออก…</span> : "นำออกจากรายการ"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
      <EditorProjectRecoveryDialog
        recovery={p.recovery}
        onRetryLoad={p.retryProjectBootstrap}
        onRetryConflictRefresh={p.retryConflictServerRefresh}
        onChooseLocal={p.chooseLocalProjectDraft}
        onChooseServer={p.chooseServerProjectDraft}
      />
      <StyleCommunityDrawer
        open={styleDrawerOpen}
        onClose={() => setStyleDrawerOpen(false)}
        initialModeTab={styleDrawerModeTab}
        projectId={p.projectId}
        onBeforeProjectApply={p.flushPendingProjectDraft}
        onProjectApplied={p.reloadProjectFromServer}
      />
    </div>
  );
}

function EmptyProjectView({ onCreate }: { onCreate: () => void }) {
  return (
    <main className="flex flex-1 items-center px-6 py-12 sm:px-10" aria-labelledby="empty-project-title">
      <div className="mx-auto w-full max-w-[620px]">
        <div className="mb-7 h-px w-16" style={{ background: color.primary500 }} />
        <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: color.primary300 }}>
          พื้นที่ทำงานว่าง
        </p>
        <h1
          id="empty-project-title"
          className="max-w-[520px] text-[clamp(1.75rem,5vw,3rem)] font-semibold leading-[1.08] tracking-[-0.035em]"
          style={{ color: color.text, fontFamily: font.heading }}
        >
          ไม่มีโปรเจกต์ค้างอยู่แล้ว
        </h1>
        <p className="mt-4 max-w-[500px] text-sm leading-7" style={{ color: color.textSecondary }}>
          โปรเจกต์ที่นำออกจะไม่เด้งกลับมาในรายการ และระบบจะยังไม่สร้าง New Project จนกว่ามิวจะพร้อมเริ่มงานถัดไป
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-4">
          <BtnPrimary onClick={onCreate} style={{ minHeight: 46 }}>
            <span className="flex items-center gap-2"><Plus size={15} /> สร้างโปรเจกต์ใหม่</span>
          </BtnPrimary>
          <Link href="/videos" className="text-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4" style={{ color: color.link }}>
            ดูงานใน Gallery
          </Link>
        </div>
      </div>
    </main>
  );
}

type SaveStatusValue = "idle" | "saving" | "saved" | "error";

/** One hint for two saves (the project and its subtitles): the one that needs attention. */
function worseSaveStatus(project: SaveStatusValue, subtitles: SaveStatusValue = "idle"): SaveStatusValue {
  return (["error", "saving", "saved"] as const).find((status) => project === status || subtitles === status) ?? "idle";
}

/** Autosave hint in the topbar subline — reflects useV2Project's debounced persist and the
 *  subtitle save. */
function SaveStatus({ status, onRetry }: {
  status: SaveStatusValue;
  onRetry: () => void;
}) {
  if (status === "saving") {
    return <span>กำลังบันทึก…</span>;
  }
  if (status === "saved") {
    return (
      <span className="inline-flex items-center gap-1" style={{ color: color.textSecondary }}>
        <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: color.success }} />
        บันทึกแล้ว
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1.5" style={{ color: color.danger }}>
        ยังไม่ได้บันทึก
        <button
          type="button"
          onClick={onRetry}
          style={{ color: color.link, background: "none", border: "none", padding: 0, cursor: "pointer" }}
        >
          ลองใหม่
        </button>
      </span>
    );
  }
  return <span>บันทึกอัตโนมัติ</span>;
}

function FailedView({ job, exportMode = false, plan, onTrial, onBack, onSwitchFaceless }: {
  job: V2JobState;
  exportMode?: boolean;
  plan: string | null;
  onTrial: boolean;
  onBack: () => void;
  onSwitchFaceless: () => void;
}) {
  // Classification + copy live in failure-view.ts (pure, unit-tested in
  // scripts/verify-hero-image-disclosure.ts) so the exact-code matching that fixed the
  // OMNIVOICE_PROVIDER_RATE_LIMITED false-positive stays covered by real fixtures,
  // not just a regex over this component's source.
  const kind = classifyFailure(job);
  const isHeygenQuota = kind === "heygen-quota";
  const isHeygenAvatarRejected = kind === "heygen-avatar-rejected";
  const isHeygenWorkspaceUnavailable = kind === "heygen-workspace-unavailable";
  const isProviderKey = kind === "provider-key";
  const isProviderQuota = kind === "provider-quota";
  const isHeygenKey = isProviderKey && job.errorProvider === "heygen";
  const isInsufficientCredits = kind === "insufficient-credits";
  const isPlanQuota = kind === "plan-quota";
  const isAiAudioQuota = kind === "ai-audio-quota";
  const { heading, body } = failureViewCopy(kind, job, exportMode);
  // Same funnel event as the submit-time refusal, so both quota dead-ends land in one
  // series. Keyed on the job id so a re-render of this screen can't inflate the count.
  const quotaTrackedJobRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isPlanQuota) return;
    const key = job.jobId ?? "unknown";
    if (quotaTrackedJobRef.current === key) return;
    quotaTrackedJobRef.current = key;
    trackEvent("quota_hit", {
      category: "product",
      status: "info",
      step: "failed-job",
      properties: { kind: "minutes", plan, onTrial, canBuyCredits: CREDITS_LIVE_CLIENT },
    });
  }, [isPlanQuota, job.jobId, plan, onTrial]);
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex max-w-[560px] flex-col items-center gap-4 text-center">
        <div className="flex items-center gap-2">
          <XCircle size={18} color={color.danger} />
          <span style={{ font: `600 16px ${font.heading}`, color: color.danger }}>{heading}</span>
        </div>
        <div style={{ fontSize: 12, color: color.textSecondary, lineHeight: 1.7 }}>
          {body}
        </div>
        {isHeygenQuota ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a href="https://app.heygen.com/settings?nav=API" target="_blank" rel="noreferrer">
              <BtnSecondary>เติมเครดิต HeyGen</BtnSecondary>
            </a>
            <BtnPrimary onClick={onSwitchFaceless}>เปลี่ยนเป็น Faceless แล้วลองใหม่</BtnPrimary>
          </div>
        ) : isHeygenAvatarRejected ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/settings">
              <BtnSecondary>เลือก Avatar ใหม่</BtnSecondary>
            </Link>
            <BtnPrimary onClick={onSwitchFaceless}>ปิด Avatar แล้วลองใหม่</BtnPrimary>
          </div>
        ) : isHeygenWorkspaceUnavailable ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <BtnPrimary onClick={onSwitchFaceless}>ปิด Avatar แล้วลองใหม่</BtnPrimary>
            <BtnSecondary onClick={onBack}>กลับไปตั้งค่า</BtnSecondary>
          </div>
        ) : isProviderKey || isProviderQuota ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/settings">
              <BtnSecondary>{isProviderKey ? "ตรวจสอบ API Key" : "ตรวจสอบบัญชีที่เชื่อม"}</BtnSecondary>
            </Link>
            {isHeygenKey
              ? <BtnPrimary onClick={onSwitchFaceless}>ปิด Avatar แล้วลองใหม่</BtnPrimary>
              : <BtnPrimary onClick={onBack}>{exportMode ? "กลับไปลองส่งออกใหม่" : "กลับไปตั้งค่า"}</BtnPrimary>}
          </div>
        ) : isPlanQuota ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {CREDITS_LIVE_CLIENT && (
              <Link href={QUOTA_BUY_CREDITS_HREF}>
                <BtnSecondary>เติมเครดิต</BtnSecondary>
              </Link>
            )}
            <Link href={QUOTA_PRICING_HREF}>
              <BtnSecondary>ดูแผนราคา</BtnSecondary>
            </Link>
            <BtnPrimary onClick={onBack}>{exportMode ? "กลับไปแก้ซับ แล้วลองส่งออกใหม่" : "กลับไปตั้งค่า แล้วลองใหม่"}</BtnPrimary>
          </div>
        ) : isAiAudioQuota ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {CREDITS_LIVE_CLIENT && (
              <Link href={QUOTA_BUY_CREDITS_HREF}>
                <BtnSecondary>เติมเครดิต</BtnSecondary>
              </Link>
            )}
            <Link href={QUOTA_PRICING_HREF}>
              <BtnSecondary>ดูแผนราคา</BtnSecondary>
            </Link>
            <BtnPrimary onClick={onBack}>{exportMode ? "กลับไปแก้ซับ แล้วลองส่งออกใหม่" : "กลับไปตั้งค่า แล้วลองใหม่"}</BtnPrimary>
          </div>
        ) : isInsufficientCredits ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/pricing?from=editor">
              <BtnSecondary>เติมเครดิต</BtnSecondary>
            </Link>
            <BtnPrimary onClick={onBack}>{exportMode ? "กลับไปแก้ซับ แล้วลองส่งออกใหม่" : "กลับไปตั้งค่า แล้วลองใหม่"}</BtnPrimary>
          </div>
        ) : (
          <BtnPrimary onClick={onBack}>{exportMode ? "กลับไปแก้ซับ แล้วลองส่งออกใหม่" : "กลับไปตั้งค่า แล้วลองใหม่"}</BtnPrimary>
        )}
      </div>
    </main>
  );
}

function ExportedView({ job, script, headline, onNewProject, onFollowUpProject, followUpPending, onEditPreview, expiringGrant, downloadFilename }: {
  job: V2JobState;
  script?: string;
  headline?: string;
  onNewProject: () => void;
  onFollowUpProject: () => void;
  followUpPending: boolean;
  onEditPreview?: () => void;
  expiringGrant?: MeData["expiringGrant"];
  downloadFilename: string;
}) {
  const videoUrl = job.output?.videoUrl ?? "";
  const exportedVideoRef = useRef<HTMLVideoElement | null>(null);

  return (
    <main className="flex min-h-0 flex-1 justify-center overflow-y-auto p-6">
      <div className="my-auto flex w-[520px] max-w-[92vw] flex-col items-center gap-4 text-center">
        <FirstClipExportedViewSignal />
        {expiringGrant ? (
          <div className="w-full">
            <GrantExpiryBanner grant={expiringGrant} surface="post-export" compact />
          </div>
        ) : null}
        {SubtitleQaInlineBanner ? (
          <div className="w-full">
            <SubtitleQaInlineBanner output={job.output} />
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <CheckCircle2 size={18} color={color.success} />
          <span style={{ font: `600 16px ${font.heading}`, color: color.success }}>ส่งออกสำเร็จ — อยู่ใน Gallery แล้ว</span>
        </div>
        {videoUrl ? (
          <video
            ref={exportedVideoRef}
            src={videoUrl}
            controls
            playsInline
            className="max-h-[52vh]"
            style={{ borderRadius: 12, border: `1px solid ${color.cardBorder}`, aspectRatio: "9/16" }}
          />
        ) : (
          <div style={{ fontSize: 12, color: color.textSecondary }}>ส่งออกเสร็จแล้ว แต่ไม่พบ URL วิดีโอในสถานะงาน</div>
        )}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {videoUrl && (
            <a href={videoUrl} download={downloadFilename} onClick={() => { emitFirstClipViewed(); trackClipDownload({ surface: "exported_view", kind: "clip", jobId: job.jobId, videoId: job.output?.videoId }); }}>
              <BtnPrimary><span className="flex items-center gap-2"><Download size={14} /> ดาวน์โหลด</span></BtnPrimary>
            </a>
          )}
          {job.output?.tiktokSoundVideoUrl && (
            <a
              href={job.output.tiktokSoundVideoUrl}
              download={downloadFilename.replace(/\.mp4$/i, "-forTikTokSound.mp4")}
              onClick={() => { emitFirstClipViewed(); trackClipDownload({ surface: "exported_view", kind: "tiktok_sound", jobId: job.jobId, videoId: job.output?.videoId }); }}
            >
              <BtnSecondary>
                <span className="flex items-center gap-2">
                  <Download size={14} /> ดาวน์โหลดไฟล์ TikTok (ไร้เพลง)
                </span>
              </BtnSecondary>
            </a>
          )}
          <BtnSecondary
            onClick={() => {
              emitFirstClipViewed();
              const vidDur = exportedVideoRef.current?.duration;
              const durationSec = typeof vidDur === "number" && Number.isFinite(vidDur) && vidDur > 0
                ? Math.round(vidDur)
                : undefined;
              const handoffInput = {
                videoUrl,
                title: downloadFilename.replace(/\.(mp4|mov)$/i, ""),
                script,
                headline,
                durationSec,
              };
              const pack = buildSocialPostCaptionPack(handoffInput);
              const handoffUrl = buildHeroSocialHandoffUrl(handoffInput);
              void navigator.clipboard?.writeText(pack.captionText).catch(() => {});
              toast.success(
                handoffUrl !== HERO_AI_SOCIAL_SCHEDULER_URL
                  ? "ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"
                  : "คัดลอกแคปชันแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์",
              );
              window.open(handoffUrl, "_blank", "noopener,noreferrer");
            }}
          >
            ตั้งเวลาโพสต์ลงโซเชียล (Hero AI)
          </BtnSecondary>
          <a href="/videos" onClick={emitFirstClipViewed}><BtnSecondary>ดูใน Gallery</BtnSecondary></a>
          {onEditPreview && <BtnGhost onClick={onEditPreview}>แก้ซับต่อ</BtnGhost>}
          <BtnSecondary onClick={onFollowUpProject} disabled={followUpPending}>
            {followUpPending ? "กำลังเปิดคลิปใหม่..." : "สร้างคลิปตอนต่อไป"}
          </BtnSecondary>
          <BtnGhost onClick={onNewProject}>เริ่มโปรเจกต์ใหม่</BtnGhost>
        </div>
      </div>
    </main>
  );
}
