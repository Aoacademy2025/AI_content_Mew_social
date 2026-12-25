"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { detailEditorHref } from "@/components/clip/clip-href";
import { editorHref } from "@/components/making/editor-href";
import { currentStudioLook, useStudioLook } from "@/lib/use-studio-look";
import { trackEvent } from "@/lib/client-telemetry";
import { fetchMe, type MeData } from "@/lib/use-me";
import { isPaid, limitsForPlan } from "@/lib/plan-limits";
import { normalizeHexPalette } from "@/lib/hex-color";
import {
  brandPreviewSurfaceKey,
  clearPendingBrandPreviewOperation,
  markPendingBrandPreviewAutoResumeAttempt,
  pendingBrandPreviewCanAutoResume,
  readPendingBrandPreviewOperation,
  writePendingBrandPreviewOperation,
  type PendingBrandPreviewOperation,
  type PendingBrandPreviewSurface,
} from "@/lib/brand-preview-client-state";
import {
  createBlankBrandProfileSeed,
} from "@/lib/brand-profile-seed";
import { applyStylePackToPayload, clearStylePack } from "@/lib/style-pack-apply";
import { stylePack, type StylePackId } from "@/lib/style-pack-catalog";
import type { BrandProfilePayload } from "@/lib/brand-profile-library.server";
import { brandPreviewInputKey, createBrandSetupSeed, nextBrandName, type BrandSetupRequest, type BrandSetupResult } from "@/lib/brand-setup";
import { isBrandSetupResult, readBrandSetupReceipt, writeBrandSetupReceipt, clearBrandSetupReceipt, readBrandSetupDraft, writeBrandSetupDraft, clearBrandSetupDraft, readBrandSetupRequest, writeBrandSetupRequest, clearBrandSetupRequest, type BrandSetupDraft } from "@/lib/brand-setup-client-state";
import {
  brandPreviewGenerateRequest,
  brandPreviewQuoteBody,
  type BrandPreviewSource,
} from "./preview-request-body";
import {
  DefinitivePreviewRequestError,
  browserStorage,
  postPreviewWithRecovery,
  postRerollWithRecovery,
  recoverPreviewByRequestId,
  responseJson,
} from "./preview-recovery";
import type {
  BrandPayload,
  BrandProfile,
  LibraryResponse,
  Notice,
  PreviewBatch,
  ProjectVisualSeed,
  VisualProposal,
} from "./types";

/** `niche`, `audience`, `script.tone` and `visual.personality` are optional on
 * the surface; an empty value falls back to the blank-seed default so a
 * name-only brand still produces a complete, publishable payload. */
function withSeedFallbacks(draft: BrandPayload): BrandPayload {
  const blank = createBlankBrandProfileSeed();
  const niche = draft.niche.trim() ? draft.niche : blank.niche;
  const audience = draft.audience.trim() ? draft.audience : blank.audience;
  const tone = draft.script.tone.trim() ? draft.script.tone : blank.script.tone;
  const personality = draft.visual.personality.trim()
    ? draft.visual.personality
    : blank.visual.personality;
  const defaultTreatment = draft.visual.defaultTreatment?.trim()
    ? draft.visual.defaultTreatment
    : blank.visual.defaultTreatment;
  const treatmentPolicy = draft.visual.treatmentPolicy === "locked" ? "locked" : "adaptive";
  const lockedTreatmentPresetId = treatmentPolicy === "locked"
    ? (draft.visual.lockedTreatmentPresetId ?? blank.visual.lockedTreatmentPresetId)
    : null;
  if (
    niche === draft.niche
    && audience === draft.audience
    && tone === draft.script.tone
    && personality === draft.visual.personality
    && defaultTreatment === draft.visual.defaultTreatment
    && treatmentPolicy === draft.visual.treatmentPolicy
    && lockedTreatmentPresetId === draft.visual.lockedTreatmentPresetId
  ) {
    return draft;
  }
  return {
    ...draft,
    niche,
    audience,
    script: { ...draft.script, tone },
    visual: {
      ...draft.visual,
      personality,
      defaultTreatment,
      treatmentPolicy,
      lockedTreatmentPresetId,
    },
  };
}

function toStylePackPayload(payload: BrandPayload): BrandProfilePayload {
  return {
    ...payload,
    visual: {
      ...payload.visual,
      languageMode: payload.visual.languageMode ?? "none",
      peopleAndSetting: payload.visual.peopleAndSetting ?? "",
      memorableCues: payload.visual.memorableCues ?? [],
    },
  };
}

function fromStylePackPayload(payload: BrandProfilePayload): BrandPayload {
  return {
    ...payload,
    visual: { ...payload.visual, languageMode: payload.visual.languageMode ?? "none" },
  };
}

/** Everything the brand page knows and does. Both looks draw from it. */
export function useBrandLibrary() {
  const router = useRouter();
  // A way back into the editor stays in the editor: without this the new look would lead a finished clip to its page.
  const newLook = useStudioLook() === "poster";
  const backToClip = (projectId: string) => newLook ? detailEditorHref(projectId) : editorHref(projectId);
  const [editorOpen, setEditorOpen] = useState(false);
  const [returnProjectId, setReturnProjectId] = useState<string | null>(null);
  const [cleanDraftJson, setCleanDraftJson] = useState("");
  const [expectedRevision, setExpectedRevision] = useState<number | null>(null);
  const [recoverableDraft, setRecoverableDraft] = useState<BrandSetupDraft | null>(null);
  const [localSavedJson, setLocalSavedJson] = useState("");
  const [pendingNavigation, setPendingNavigation] = useState<(() => void) | null>(null);
  const [completedSetup, setCompletedSetup] = useState<BrandSetupResult | null>(null);
  const [pendingSetup, setPendingSetup] = useState<BrandSetupRequest | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const allowNavigation = useRef(false);
  const setupRunning = useRef(false);
  const [library, setLibrary] = useState<LibraryResponse | null>(null);
  const [me, setMe] = useState<MeData | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BrandPayload>(() => createBlankBrandProfileSeed());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [proposal, setProposal] = useState<VisualProposal | null>(null);
  const [preview, setPreview] = useState<PreviewBatch | null>(null);
  const [availabilityChoice, setAvailabilityChoice] = useState<string[]>([]);
  const [sourceProjectId, setSourceProjectId] = useState<string | null>(null);
  const [sourcePreflightId, setSourcePreflightId] = useState<string | null>(null);
  const [sourceVideoJobId, setSourceVideoJobId] = useState<string | null>(null);
  const [previewGenerationCount, setPreviewGenerationCount] = useState<number | null>(null);
  const [pendingRecoveryOperation, setPendingRecoveryOperation] = useState<PendingBrandPreviewOperation | null>(null);
  const resumedOperationForUserRef = useRef<string | null>(null);
  const measuredEntry = useRef(false);

  useEffect(() => {
    if (!library || loading || measuredEntry.current) return;
    measuredEntry.current = true;
    trackEvent("brand_setup_started", { path: "/brands", properties: { returning: library.profiles.length > 0, cohort: library.cohort ?? null } });
  }, [library, loading]);

  const activeProfile = useMemo(
    () => library?.profiles.find((profile) => profile.id === activeId) ?? null,
    [activeId, library],
  );
  const effectivePlan = me?.effectivePlan ?? me?.plan ?? "FREE";
  const planLimits = limitsForPlan(effectivePlan);
  const canCreateVideo = planLimits.allowVideoEditor || me?.role === "ADMIN";
  const allowElevenLabs = planLimits.allowElevenLabs || me?.role === "ADMIN";
  const allowLogoExport = isPaid(effectivePlan) || me?.role === "ADMIN";
  const heroScriptAllowed = me?.heroScriptAllowed === true || isPaid(effectivePlan) || me?.role === "ADMIN";

  const allowance = me?.starterAiImageAllowance;
  const payload = useMemo(
    () => withSeedFallbacks({
      ...draft,
      name: draft.name.trim() || nextBrandName(library?.profiles.filter((p) => p.id !== activeId).map((p) => p.name) ?? []),
    }),
    [draft, library, activeId],
  );
  const localSaved = localSavedJson === JSON.stringify(draft);
  const dirty = editorOpen && JSON.stringify(draft) !== cleanDraftJson;

  function clearLocalDraft() {
    const storage = browserStorage();
    if (storage && me?.id) clearBrandSetupDraft(storage, me.id, activeId, sourceProjectId);
    setCleanDraftJson(JSON.stringify(draft));
    setRecoverableDraft(null);
  }

  function navigateFromDraft(action: () => void) {
    if (pendingSetup || busy) return;
    if (dirty) setPendingNavigation(() => action);
    else action();
  }

  function keepDraftAndContinue() {
    const storage = browserStorage();
    if (!storage || !me?.id || !writeBrandSetupDraft(storage, { userId: me.id, profileId: activeId, projectId: sourceProjectId, expectedRevision, payload: draft, savedAt: Date.now() })) {
      setNotice({ tone: "error", text: "เก็บร่างในเครื่องไม่สำเร็จ กรุณาบันทึกก่อนออกจากหน้านี้" });
      return;
    }
    setPendingNavigation(null);
    pendingNavigation?.();
  }

  useEffect(() => {
    if (loading || !me?.id || !dirty || recoverableDraft || pendingSetup) return;
    const timer = window.setTimeout(() => {
      const storage = browserStorage();
      setLocalSavedJson(storage && writeBrandSetupDraft(storage, { userId: me.id!, profileId: activeId, projectId: sourceProjectId, expectedRevision, payload: draft, savedAt: Date.now() }) ? JSON.stringify(draft) : "");
    }, 350);
    return () => window.clearTimeout(timer);
  }, [loading, me?.id, dirty, draft, activeId, sourceProjectId, expectedRevision, recoverableDraft, pendingSetup]);

  useEffect(() => {
    if (!dirty && !pendingSetup) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (allowNavigation.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const onLink = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || allowNavigation.current || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || link.getAttribute("target") === "_blank" || !link.getAttribute("href")?.startsWith("/")) return;
      event.preventDefault(); event.stopPropagation();
      if (!pendingSetup) {
        const href = link.getAttribute("href");
        if (href?.startsWith("/")) setPendingNavigation(() => () => { allowNavigation.current = true; router.push(href); });
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", onLink, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", onLink, true); };
  }, [dirty, pendingSetup, router]);

  async function submitSetup(request: BrandSetupRequest, afterSaveHref?: string) {
    if (!me?.id || setupRunning.current) return;
    const operation = pendingSetup ?? request;
    const storage = browserStorage();
    if (!storage || !writeBrandSetupRequest(storage, me.id, operation)) {
      setNotice({ tone: "error", text: "บันทึกคำขอในเบราว์เซอร์ไม่ได้ กรุณาเปิดการจัดเก็บข้อมูลก่อนลองอีกครั้ง เพื่อให้ติดตามผลได้หากการเชื่อมต่อขาด" });
      return;
    }
    setupRunning.current = true;
    setPendingSetup(operation);
    setBusy("setup"); setNotice(null);
    try {
      const response = await fetch("/api/brand-library/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(operation),
        signal: AbortSignal.timeout(45_000),
      });
      if (!response.ok) {
        if ([400, 401, 403, 404, 409, 422].includes(response.status)) { clearBrandSetupRequest(storage, me.id); setPendingSetup(null); }
        const error = await response.json().catch(() => null);
        throw new Error(error?.error || "ยังยืนยันผลบันทึกไม่ได้ กดติดตามคำขอเดิมได้โดยไม่สร้างซ้ำ");
      }
      const result: unknown = await response.json();
      if (!isBrandSetupResult(result) || (operation.action !== "save" && !result.projectId)) throw new Error("ยังยืนยันข้อมูลคลิปไม่ได้ กรุณาติดตามคำขอเดิม");
      if (!writeBrandSetupReceipt(storage, me.id, result)) throw new Error("บันทึกสำเร็จแล้ว แต่เก็บทางไปต่อไม่ได้ กรุณาติดตามคำขอเดิม");
      setCompletedSetup(result);
      clearBrandSetupRequest(storage, me.id); setPendingSetup(null);
      clearLocalDraft();
      trackEvent("brand_setup_completed", { properties: { profileId: result.profileId, revisionId: result.revisionId, projectId: result.projectId } });
      if (result.projectId) {
        allowNavigation.current = true;
        router.push(backToClip(result.projectId));
      } else if (afterSaveHref) {
        clearBrandSetupReceipt(storage, me.id);
        setCompletedSetup(null);
        allowNavigation.current = true;
        router.push(afterSaveHref);
      } else {
        try { await load(result.profileId); }
        catch { setNotice({ tone: "error", text: "บันทึกแบรนด์แล้ว แต่โหลดคลังไม่สำเร็จ กรุณาลองโหลดคลังอีกครั้ง" }); return; }
        setEditorOpen(false);
        clearBrandSetupReceipt(storage, me.id); setCompletedSetup(null);
        setNotice({ tone: "ok", text: newLook ? "บันทึกแบรนด์แล้ว คลิปใหม่ใช้แบรนด์นี้ได้เลย" : "บันทึกแบรนด์แล้ว พร้อมใช้กับ Video Editor, Hero Script และ MCP" });
      }
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "บันทึกไม่สำเร็จ ร่างของคุณยังอยู่" });
    } finally { setupRunning.current = false; setBusy(null); }
  }

  function useSavedBrand(profile: BrandProfile) {
    if (!canCreateVideo) {
      router.push("/pricing?source=brands_library");
      return;
    }
    const revision = profile.revisions.find((item) => item.version === profile.activeRevisionNumber);
    if (!revision) return;
    void submitSetup({ requestId: crypto.randomUUID(), action: "use-brand", profileId: profile.id, revisionId: revision.id });
  }

  const previewSource = useMemo<BrandPreviewSource>(() => ({
    profileId: activeId,
    projectId: sourceProjectId,
    preflightId: sourcePreflightId,
  }), [activeId, sourceProjectId, sourcePreflightId]);
  const previewQuoteInput = useMemo(
    () => JSON.stringify(brandPreviewQuoteBody(previewSource, payload)),
    [payload, previewSource],
  );

  // ADR 0059: only an account the image gate admits can spend a preview, and
  // preview-quote is an image action behind that same gate.
  const canQuotePreview = editorOpen && previewExpanded && library?.imageAccess.canUse === true;

  useEffect(() => {
    if (!canQuotePreview) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setPreviewGenerationCount(null);
      void fetch("/api/brand-library/preview-quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: previewQuoteInput,
        signal: controller.signal,
      }).then(responseJson).then((value: { generationCount?: unknown }) => {
        const count = typeof value.generationCount === "number" ? value.generationCount : Number.NaN;
        setPreviewGenerationCount(Number.isInteger(count) && count >= 0 && count <= 3 ? count : 3);
      }).catch((error) => {
        if ((error as Error).name !== "AbortError") setPreviewGenerationCount(3);
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canQuotePreview, previewQuoteInput]);

  async function load(preferredId?: string) {
    const [libraryData, meData] = await Promise.all([
      fetch("/api/brand-library", { cache: "no-store" }).then(responseJson) as Promise<LibraryResponse>,
      fetchMe(true),
    ]);
    setLibrary(libraryData);
    setMe(meData);
    const storage = browserStorage();
    if (storage && meData?.id) {
      setPendingSetup(readBrandSetupRequest(storage, meData.id));
      setCompletedSetup(readBrandSetupReceipt(storage, meData.id));
    }
    setAvailabilityChoice((current) => libraryData.availabilitySelectionRequired
      ? current.filter((id) => libraryData.profiles.some((profile) => profile.id === id))
      : []);
    const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
    const requestedProjectId = params?.get("projectId")?.trim() || null;
    setReturnProjectId(params?.get("returnProjectId")?.trim() || null);
    const requestedPreflightId = params?.get("preflightId")?.trim() || null;
    const requestedVideoJobId = params?.get("videoJobId")?.trim() || null;
    let resolvedSourcePreflightId = requestedPreflightId;
    let resolvedSourceVisualContext: ProjectVisualSeed["context"] | null = null;
    if (!preferredId && params?.get("new") === "1") {
      let seeded = createBrandSetupSeed(libraryData.defaults, libraryData.profiles.map((item) => item.name));
      if (requestedProjectId) {
        seeded = { ...seeded, visual: createBlankBrandProfileSeed().visual };
        if (requestedVideoJobId) {
          const sourceJob = await fetch(`/api/videos/jobs/${encodeURIComponent(requestedVideoJobId)}`, {
            cache: "no-store",
          }).then(responseJson) as {
            status?: string;
            projectId?: string | null;
            contentPreflightId?: string | null;
            projectVisualContext?: ProjectVisualSeed["context"] | null;
          };
          const jobPreflightId = sourceJob.contentPreflightId?.trim() || null;
          if (
            sourceJob.status !== "done"
            || sourceJob.projectId !== requestedProjectId
            || !jobPreflightId
            || !sourceJob.projectVisualContext
            || (requestedPreflightId && requestedPreflightId !== jobPreflightId)
          ) {
            throw new Error("คลิปที่เลือกไม่ตรงกับข้อมูลฉากชุดนี้");
          }
          resolvedSourcePreflightId = jobPreflightId;
          resolvedSourceVisualContext = sourceJob.projectVisualContext;
        }
        const visualSeed = await fetch(`/api/editor-projects/${encodeURIComponent(requestedProjectId)}/visual-context${resolvedSourcePreflightId ? `?preflightId=${encodeURIComponent(resolvedSourcePreflightId)}` : ""}`, { cache: "no-store" })
          .then(responseJson) as ProjectVisualSeed;
        const exactContext = requestedVideoJobId
          ? resolvedSourceVisualContext
          : visualSeed.context ?? null;
        resolvedSourceVisualContext = exactContext;
        const language = exactContext?.brandVisualLanguage;
        resolvedSourcePreflightId = visualSeed.preflightId?.trim() || resolvedSourcePreflightId;
        seeded = {
          ...seeded,
          niche: visualSeed.contentDomain?.trim() || seeded.niche,
          visual: {
            ...seeded.visual,
            primaryVisualFormatId: exactContext?.visualFormatId ?? seeded.visual.primaryVisualFormatId,
            defaultTreatment: exactContext?.treatment?.trim() || seeded.visual.defaultTreatment,
            languageMode: language ? "defined" : "none",
            palette: Array.isArray(language?.palette) ? language.palette : seeded.visual.palette,
            personality: typeof language?.personality === "string" ? language.personality : seeded.visual.personality,
            peopleAndSetting: typeof language?.peopleAndSetting === "string" ? language.peopleAndSetting : undefined,
            memorableCues: Array.isArray(language?.memorableCues) ? language.memorableCues : undefined,
            visualNotes: typeof language?.visualNotes === "string" ? language.visualNotes : seeded.visual.visualNotes,
          },
        };
        const seededPackId = libraryData.stylePacks
          .find((pack) => pack.id === exactContext?.stylePack?.id)?.id ?? null;
        if (seededPackId) {
          seeded = fromStylePackPayload(
            applyStylePackToPayload(toStylePackPayload(seeded), stylePack(seededPackId)),
          );
        }
      }
      setActiveId(null);
      setSourceProjectId(requestedProjectId);
      setSourcePreflightId(resolvedSourcePreflightId);
      setSourceVideoJobId(requestedVideoJobId);
      setDraft(seeded);
      setCleanDraftJson(JSON.stringify(seeded));
      setExpectedRevision(null);
      setEditorOpen(true);
      if (storage && meData?.id) setRecoverableDraft(readBrandSetupDraft(storage, meData.id, null, requestedProjectId));
      setProposal(null);
      setPreview(null);
      setLoading(false);
      return;
    }
    setSourceProjectId(null);
    setSourcePreflightId(null);
    setSourceVideoJobId(null);
    // `?brand=<id>` opens that brand when the page opens; an id that is not here changes nothing.
    const asked = preferredId ? null : params?.get("brand");
    const opens = preferredId ?? libraryData.profiles.find((profile) => profile.id === asked)?.id;
    const requestedNextId = opens ?? activeId;
    const nextProfile = libraryData.profiles.find((profile) => profile.id === requestedNextId)
      ?? libraryData.profiles[0]
      ?? null;
    if (nextProfile) {
      openProfile(nextProfile, true, meData?.id);
      setEditorOpen(Boolean(opens));
    } else {
      setActiveId(null);
      const seed = createBrandSetupSeed(libraryData.defaults, []);
      setDraft(seed);
      setCleanDraftJson(JSON.stringify(seed));
      setExpectedRevision(null);
      setEditorOpen(true);
      if (storage && meData?.id) setRecoverableDraft(readBrandSetupDraft(storage, meData.id, null, null));
    }
    setLoading(false);
  }

  function toggleAvailability(profileId: string) {
    const cap = library?.cap ?? 0;
    setAvailabilityChoice((current) => {
      if (current.includes(profileId)) return current.filter((id) => id !== profileId);
      if (cap <= 1) return [profileId];
      return current.length < cap ? [...current, profileId] : current;
    });
  }

  async function confirmAvailability() {
    if (!library?.availabilitySelectionRequired || library.cap === null) return;
    setBusy("availability"); setNotice(null);
    try {
      await responseJson(await fetch("/api/brand-library/availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferredProfileIds: availabilityChoice }),
      }));
      await load(availabilityChoice[0]);
      setNotice({ tone: "ok", text: "บันทึกแบรนด์ที่ใช้กับงานใหม่แล้ว คลิปเดิมยังใช้แนวภาพรุ่นเดิมได้ครบ" });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "บันทึกแบรนด์ที่เลือกไม่สำเร็จ" });
    } finally { setBusy(null); }
  }

  useEffect(() => {
    // The shared HTML of the server is the old look. A person on the new one gets their page right after: that one loads.
    if (newLook !== (currentStudioLook() === "poster")) return;
    load().catch((error) => { setNotice({ tone: "error", text: error.message }); setLoading(false); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- fetch on mount

  const resumePendingBrandPreviewOperation = useCallback(async (
    operation: PendingBrandPreviewOperation,
  ) => {
    const userId = me?.id;
    const storage = browserStorage();
    if (!userId || operation.userId !== userId || !storage) return;
    setPendingRecoveryOperation(operation);
    setBusy(operation.kind === "preview" ? "preview" : `reroll:${operation.itemId}`);
    try {
      const value = operation.kind === "preview"
        ? await recoverPreviewByRequestId(operation.requestId, setPreview)
        : await postRerollWithRecovery(operation.itemId, operation.batchId, operation.requestId, setPreview);
      setPreview(value.batch);
      setEditorOpen(true);
      setPreviewExpanded(true);
      setPreviewKey(operation.kind === "preview" ? brandPreviewInputKey(JSON.parse(operation.surface.payloadJson)) : null);
      clearPendingBrandPreviewOperation(storage, userId, operation.requestId);
      setPendingRecoveryOperation(null);
      await fetchMe(true).then(setMe);
    } catch (error) {
      if (error instanceof DefinitivePreviewRequestError) {
        clearPendingBrandPreviewOperation(storage, userId, operation.requestId);
        setPendingRecoveryOperation(null);
      }
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "กู้คืนคำขอทดลองภาพไม่สำเร็จ",
      });
    } finally {
      setBusy(null);
    }
  }, [me?.id]);

  useEffect(() => {
    const userId = me?.id;
    const storage = browserStorage();
    if (loading || !userId || !storage || resumedOperationForUserRef.current === userId) return;
    resumedOperationForUserRef.current = userId;
    const operation = readPendingBrandPreviewOperation(storage, userId);
    if (!operation) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate interrupted preview/reroll from localStorage
    setPendingRecoveryOperation(operation);
    if (!pendingBrandPreviewCanAutoResume(operation)) {
      setNotice({
        tone: "error",
        text: "พบคำขอทดลองภาพเดิมที่ยังยืนยันผลไม่ได้ ระบบจะไม่เริ่มซ้ำอัตโนมัติ กดติดตามคำขอเดิมเมื่อต้องการตรวจอีกครั้ง",
      });
      return;
    }
    const attempted = markPendingBrandPreviewAutoResumeAttempt(operation);
    writePendingBrandPreviewOperation(storage, attempted);
    setPendingRecoveryOperation(attempted);
    void resumePendingBrandPreviewOperation(attempted);
  }, [loading, me?.id, resumePendingBrandPreviewOperation]);

  function openProfile(profile: BrandProfile, force = false, userId = me?.id) {
    if (!force && dirty) { navigateFromDraft(() => openProfile(profile, true, userId)); return; }
    setEditorOpen(true);
    setExpectedRevision(profile.draft?.baseRevisionNumber ?? profile.activeRevisionNumber);
    setPreviewKey(null);
    const storage = browserStorage();
    setRecoverableDraft(storage && userId ? readBrandSetupDraft(storage, userId, profile.id, null) : null);
    setSourceProjectId(null);
    setSourcePreflightId(null);
    setSourceVideoJobId(null);
    setActiveId(profile.id);
    const stored = profile.draft?.payload ?? profile.revisions[0]?.payload;
    const base = createBlankBrandProfileSeed();
    const next = stored ?? {
      ...base,
      name: profile.name,
      niche: profile.niche,
      audience: profile.audience,
      script: {
        ...base.script,
        tone: profile.tone,
        bannedWords: profile.bannedWords,
        ctaStyle: profile.ctaStyle,
        language: profile.language,
        analysisNotes: profile.analysisNotes,
        sampleText: profile.sampleText,
      },
    };
    setDraft(next);
    setCleanDraftJson(JSON.stringify(next));
    setProposal(null);
    setPreview(null);
    setNotice(null);
  }

  function startNew(force = false) {
    if (!library || !library.canCreate) return;
    if (!force && dirty) { navigateFromDraft(() => startNew(true)); return; }
    setEditorOpen(true);
    setExpectedRevision(null);
    const seed = createBrandSetupSeed(library.defaults, library.profiles.map((item) => item.name));
    setCleanDraftJson(JSON.stringify(seed));
    const storage = browserStorage();
    setRecoverableDraft(storage && me?.id ? readBrandSetupDraft(storage, me.id, null, null) : null);
    setSourceProjectId(null);
    setSourcePreflightId(null);
    setSourceVideoJobId(null);
    setActiveId(null);
    setDraft(seed);
    setProposal(null);
    setPreview(null);
    setNotice(null);
    trackEvent("brand_profile_create_started", { path: "/brands" });
  }

  /** ADR 0058: shared unlink point when a custom visual axis is edited. */
  function clearStylePackIfLinked(current: BrandPayload): BrandPayload {
    return current.visual.stylePackId
      ? fromStylePackPayload(clearStylePack(toStylePackPayload(current)))
      : current;
  }

  function updateVisual<K extends keyof BrandPayload["visual"]>(key: K, value: BrandPayload["visual"][K]) {
    const definesBrandLanguage = key === "palette"
      || key === "personality"
      || key === "visualNotes";
    const unlinksPack = key === "primaryVisualFormatId"
      || key === "treatmentPolicy"
      || key === "lockedTreatmentPresetId"
      || key === "palette"
      || key === "personality";
    setDraft((current) => {
      const base = unlinksPack ? clearStylePackIfLinked(current) : current;
      return {
        ...base,
        visual: {
          ...base.visual,
          [key]: value,
          ...(definesBrandLanguage ? { languageMode: "defined" as const } : {}),
        },
      };
    });
  }

  function selectStylePack(id: StylePackId | null) {
    setDraft((current) => fromStylePackPayload(
      id
        ? applyStylePackToPayload(toStylePackPayload(current), stylePack(id))
        : clearStylePack(toStylePackPayload(current)),
    ));
    trackEvent("brand_setup_style_changed", { properties: { packId: id } });
  }

  function selectVisualFormat(id: BrandPayload["visual"]["primaryVisualFormatId"]) {
    if (id === draft.visual.primaryVisualFormatId) return;
    updateVisual("primaryVisualFormatId", id);
    trackEvent("brand_setup_style_changed", { properties: { packId: null, formatId: id } });
  }

  function applyProposal(next: VisualProposal) {
    const palette = normalizeHexPalette(next.palette);
    if (!palette) {
      setNotice({ tone: "error", text: "AI ส่งสีมาไม่ใช่รูปแบบ HEX กรุณาขอคำแนะนำใหม่อีกครั้ง" });
      return;
    }
    setDraft((current) => {
      const base = clearStylePackIfLinked(current);
      return {
        ...base,
        visual: {
          ...base.visual,
          primaryVisualFormatId: next.primaryVisualFormatId,
          palette,
          personality: next.personality,
          visualNotes: next.visualNotes,
          languageMode: "defined",
        },
      };
    });
    setProposal(null);
  }

  async function uploadBrandMark(file: File) {
    if (!library) return;
    setBusy("brand-mark");
    setNotice(null);
    try {
      const form = new FormData();
      form.set("file", file);
      if (sourceProjectId) form.set("projectId", sourceProjectId);
      const value = await responseJson(await fetch("/api/user/brand-assets", {
        method: "POST",
        body: form,
      })) as { asset?: { id?: unknown; displayName?: unknown } };
      const id = typeof value.asset?.id === "string" ? value.asset.id : "";
      const name = typeof value.asset?.displayName === "string" ? value.asset.displayName : file.name;
      if (!id) throw new Error(newLook ? "ใส่โลโก้ไม่สำเร็จ ลองอีกครั้ง" : "อัปโหลดโลโก้ไม่สำเร็จ");
      setLibrary((current) => current ? {
        ...current,
        brandAssets: [
          { id, name },
          ...current.brandAssets.filter((asset) => asset.id !== id),
        ],
      } : current);
      setDraft((current) => ({
        ...current,
        brandMark: { ...current.brandMark, assetId: id, enabled: true },
      }));
      setNotice({ tone: "ok", text: newLook ? "ใส่โลโก้แล้ว ดูบนตัวอย่างได้เลย" : "อัปโหลดโลโก้แล้ว และแสดงบนตัวอย่าง 9:16 ทันที" });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : newLook ? "ใส่โลโก้ไม่สำเร็จ ลองอีกครั้ง" : "อัปโหลดโลโก้ไม่สำเร็จ" });
    } finally {
      setBusy(null);
    }
  }

  async function saveDraftOnly() {
    if (!activeId) return;
    setBusy("save");
    try {
      await responseJson(await fetch(`/api/brand-library/${activeId}/draft`, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload }),
      }));
      clearLocalDraft();
      await load(activeId);
      setNotice({ tone: "ok", text: "บันทึกร่างแล้ว งานเดิมและแนวภาพรุ่นที่ใช้อยู่ยังไม่เปลี่ยน" });
    } catch (error) { setNotice({ tone: "error", text: error instanceof Error ? error.message : "บันทึกไม่สำเร็จ" }); }
    finally { setBusy(null); }
  }

  async function publishOrCreate(goToEditor = false) {
    if (!sourceProjectId || activeId) {
      // FREE Build-to-Convert: FREE users cannot open Video Editor (403 on create-clip),
      // so save the Brand Kit first and route smoothly to /pricing?source=brands.
      if (goToEditor && !canCreateVideo) {
        await submitSetup(
          {
            requestId: crypto.randomUUID(),
            action: "save",
            ...(activeId ? { profileId: activeId, expectedRevision: expectedRevision ?? undefined } : {}),
            payload,
          },
          "/pricing?source=brands",
        );
        return;
      }
      await submitSetup({
        requestId: crypto.randomUUID(),
        action: goToEditor ? "create-clip" : "save",
        ...(activeId ? { profileId: activeId, expectedRevision: expectedRevision ?? undefined } : {}),
        payload,
      });
      return;
    }
    setBusy("publish"); setNotice(null);
    const originId = sourceProjectId;
    try {
      const created = await responseJson(await fetch("/api/brand-library/from-project-look", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload, projectId: originId, preflightId: sourcePreflightId, videoJobId: sourceVideoJobId }),
      }));
      const result = { ...created, projectId: originId };
      if (isBrandSetupResult(result)) {
        const storage = browserStorage();
        if (storage && me?.id) writeBrandSetupReceipt(storage, me.id, result);
        setCompletedSetup(result);
      }
      clearLocalDraft();
      if (goToEditor) {
        allowNavigation.current = true;
        router.push(backToClip(originId));
        return;
      }
      window.history.replaceState({}, "", "/brands");
      await load(created.profileId);
      setNotice({ tone: "ok", text: "บันทึกแบรนด์และใช้กับคลิปนี้แล้ว ภาพเดิมไม่ถูกสร้างซ้ำ" });
    } catch (error) { setNotice({ tone: "error", text: error instanceof Error ? error.message : "บันทึกไม่สำเร็จ ร่างของคุณยังอยู่" }); }
    finally { setBusy(null); }
  }

  async function archiveProfile(profile: BrandProfile) {
    if (busy !== null) return;
    setBusy(`archive:${profile.id}`);
    setNotice(null);
    try {
      await responseJson(await fetch(`/api/brand-library/${encodeURIComponent(profile.id)}`, {
        method: "DELETE",
      }));
      const nextId = library?.profiles.find((item) => item.id !== profile.id)?.id;
      await load(nextId);
      setEditorOpen(false);
      setNotice({
        tone: "ok",
        text: `ลบ ${profile.name} ออกจากคลังแล้ว คลิปเดิมยังใช้แนวภาพรุ่นเดิมได้`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "ลบแนวภาพไม่สำเร็จ" });
    } finally {
      setBusy(null);
    }
  }

  async function askVisualHelper() {
    setBusy("helper"); setProposal(null); setNotice(null);
    try {
      const value = await responseJson(await fetch("/api/brand-library/suggest-visual", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ niche: draft.niche, audience: draft.audience, sample: draft.visual.visualNotes }),
      }));
      setProposal(value.proposal);
    } catch (error) { setNotice({ tone: "error", text: error instanceof Error ? error.message : "ขอคำแนะนำไม่สำเร็จ" }); }
    finally { setBusy(null); }
  }

  async function previewLook() {
    setBusy("preview"); setPreview(null); setPreviewKey(brandPreviewInputKey(payload)); setNotice(null);
    const userId = me?.id;
    const storage = browserStorage();
    const surface: PendingBrandPreviewSurface = {
      profileId: activeId,
      payloadJson: JSON.stringify(payload),
      projectId: sourceProjectId,
      preflightId: sourcePreflightId,
      videoJobId: sourceVideoJobId,
    };
    const priorOperation = userId && storage
      ? readPendingBrandPreviewOperation(storage, userId)
      : null;
    const requestId = priorOperation?.kind === "preview"
      && brandPreviewSurfaceKey(priorOperation.surface) === brandPreviewSurfaceKey(surface)
      ? priorOperation.requestId
      : crypto.randomUUID();
    if (userId && storage) {
      const operation: PendingBrandPreviewOperation = {
        version: 2,
        kind: "preview",
        userId,
        requestId,
        surface,
        createdAt: new Date().toISOString(),
      };
      writePendingBrandPreviewOperation(storage, operation);
    }
    try {
      if (activeId) {
        await responseJson(await fetch(`/api/brand-library/${activeId}/draft`, {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ payload }),
        }));
      }
      const { endpoint, body } = brandPreviewGenerateRequest(previewSource, payload);
      const value = await postPreviewWithRecovery(endpoint, body, requestId, setPreview);
      setPreview(value.batch);
      if (userId && storage) clearPendingBrandPreviewOperation(storage, userId, requestId);
      setPendingRecoveryOperation(null);
      await fetchMe(true).then(setMe);
      trackEvent("brand_look_preview_viewed", { path: "/brands", properties: { status: value.batch.status } });
    } catch (error) {
      if (error instanceof DefinitivePreviewRequestError && userId && storage) {
        clearPendingBrandPreviewOperation(storage, userId, requestId);
        setPendingRecoveryOperation(null);
      }
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "ทดลองภาพไม่สำเร็จ" });
    }
    finally { setBusy(null); }
  }

  async function rerollPreviewItem(itemId: string) {
    setBusy(`reroll:${itemId}`); setNotice(null);
    const batchId = preview?.id;
    const userId = me?.id;
    const storage = browserStorage();
    if (!batchId) { setBusy(null); return; }
    const priorOperation = userId && storage
      ? readPendingBrandPreviewOperation(storage, userId)
      : null;
    const requestId = priorOperation?.kind === "reroll" && priorOperation.itemId === itemId
      ? priorOperation.requestId
      : crypto.randomUUID();
    if (userId && storage) {
      writePendingBrandPreviewOperation(storage, {
        version: 1,
        kind: "reroll",
        userId,
        requestId,
        batchId,
        itemId,
        createdAt: new Date().toISOString(),
      });
    }
    try {
      const value = await postRerollWithRecovery(itemId, batchId, requestId, setPreview);
      setPreview(value.batch);
      if (userId && storage) clearPendingBrandPreviewOperation(storage, userId, requestId);
      setPendingRecoveryOperation(null);
      await fetchMe(true).then(setMe);
    } catch (error) {
      if (error instanceof DefinitivePreviewRequestError && userId && storage) {
        clearPendingBrandPreviewOperation(storage, userId, requestId);
        setPendingRecoveryOperation(null);
      }
      setNotice({
        tone: "error",
        text: `${error instanceof Error ? error.message : "ลองภาพใหม่ไม่สำเร็จ"} — ภาพเดิมยังอยู่`,
      });
    } finally { setBusy(null); }
  }

  return {
    router, backToClip, editorOpen, setEditorOpen, returnProjectId, recoverableDraft, setRecoverableDraft,
    pendingNavigation, setPendingNavigation, completedSetup, setCompletedSetup, pendingSetup, previewKey,
    previewExpanded, setPreviewExpanded, library, me, activeId, draft, setDraft, setExpectedRevision, loading,
    setLoading, busy, notice, setNotice, proposal, preview, availabilityChoice, sourceProjectId,
    previewGenerationCount, pendingRecoveryOperation, activeProfile, canCreateVideo, allowElevenLabs,
    allowLogoExport, heroScriptAllowed, allowance, payload, localSaved, dirty, clearLocalDraft,
    navigateFromDraft, keepDraftAndContinue, submitSetup, useSavedBrand, load, toggleAvailability,
    confirmAvailability, resumePendingBrandPreviewOperation, openProfile, startNew, updateVisual,
    selectStylePack, selectVisualFormat, applyProposal, uploadBrandMark, saveDraftOnly, publishOrCreate,
    archiveProfile, askVisualHelper, previewLook, rerollPreviewItem,
  };
}
