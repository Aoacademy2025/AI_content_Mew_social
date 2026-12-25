"use client";

/** Everything the script writer knows and does, for both looks: what is being written, what waits to be saved, the way to the editor. */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { fetchMe } from "@/lib/use-me";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import { limitsForPlan } from "@/lib/plan-limits";
import type { HeroScriptStarterTopic } from "@/lib/hero-script-presets";
import type { StudioLook } from "@/lib/studio-look";
import { currentStudioLook } from "@/lib/use-studio-look";
import type { BrandProfile, BrandProfilePanelHandle, DurationSec } from "./BrandProfilePanel";
import { hookContextKey, type HookChoice, type HookStepHandle } from "./HookStep";
import type { ScriptDraft, ScriptEditorStepHandle, ScriptSaveState } from "./ScriptEditorStep";
import type { SavedScript, ScriptLibraryItem, ScriptLibraryPage } from "./ScriptHistory";
import {
  readHeroScriptWritingPreferences,
  loadLatestHeroScriptDetail,
  writeHeroScriptWritingPreferences,
  type HeroScriptWritingPreferences,
} from "./hero-script-workspace-state";

type WorkspaceAction =
  | { kind: "new" }
  | { kind: "open"; item: ScriptLibraryItem }
  | { kind: "navigate"; projectId: string }
  | { kind: "handoff"; operation: HandoffOperation };

type HandoffOperation = {
  scriptId: string | null;
  workspaceDraft: ScriptDraft | null;
  posting: boolean;
  valid: boolean;
};

export function useHeroScriptWorkspace(look: StudioLook) {
  const router = useRouter();
  const [plan, setPlan] = useState("FREE");
  const [heroScriptCohort, setHeroScriptCohort] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [availableProfiles, setAvailableProfiles] = useState<BrandProfile[] | null>(null);
  const [activeTab, setActiveTab] = useState<"write" | "library">("write");
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  const [stylePreset, setStylePreset] = useState<string | null>(null);
  const [durationSec, setDurationSec] = useState<DurationSec>(60);
  const [preferredStructure, setPreferredStructure] = useState<string | null>(null);
  const [ctaStyleOverride, setCtaStyleOverride] = useState<string | null>(null);
  const [topic, setTopic] = useState("");
  const [selectedHook, setSelectedHook] = useState<HookChoice | null>(null);
  const [hookStepOpen, setHookStepOpen] = useState(false);
  const [hookStepLoading, setHookStepLoading] = useState(false);
  const [draft, setDraft] = useState<ScriptDraft | null>(null);
  const [recentDraft, setRecentDraft] = useState<ScriptLibraryItem | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [openingScriptId, setOpeningScriptId] = useState<string | null>(null);
  const [pendingReplacement, setPendingReplacement] = useState<WorkspaceAction | null>(null);
  const [replacementAfterSaveFailure, setReplacementAfterSaveFailure] = useState(false);
  const [handoffPhase, setHandoffPhase] = useState<"saving" | "posting" | null>(null);
  const [editorStatus, setEditorStatus] = useState<{
    saveState: ScriptSaveState;
    generating: boolean;
    compacting: boolean;
    sending: boolean;
  }>({ saveState: "idle", generating: false, compacting: false, sending: false });

  const hydratedAccountRef = useRef<string | null>(null);
  const workspaceChangedRef = useRef(false);
  const newWritingPreferencesRef = useRef<HeroScriptWritingPreferences>({ profileId: null, durationSec: 60, stylePreset: null });
  const draftRef = useRef<ScriptDraft | null>(null);
  const editorRef = useRef<ScriptEditorStepHandle>(null);
  const hookStepRef = useRef<HookStepHandle>(null);
  const brandPanelRef = useRef<BrandProfilePanelHandle>(null);
  const detailRequestRef = useRef(0);
  const openingScriptIdRef = useRef<string | null>(null);
  const handoffOperationRef = useRef<HandoffOperation | null>(null);
  const dialogActionRef = useRef(false);
  const libraryDirtyRef = useRef(false);
  const pendingHookFetchRef = useRef(false);

  const invalidateHandoff = useCallback(() => {
    const operation = handoffOperationRef.current;
    if (!operation) return;
    operation.valid = false;
    if (!operation.posting) {
      handoffOperationRef.current = null;
      setHandoffPhase(null);
    }
  }, []);

  const ownsHandoffAction = useCallback((action: WorkspaceAction) => action.kind !== "handoff"
    || (handoffOperationRef.current === action.operation && action.operation.valid), []);

  const cancelHandoffOperation = useCallback((operation: HandoffOperation) => {
    if (handoffOperationRef.current !== operation) return;
    operation.valid = false;
    if (!operation.posting) {
      handoffOperationRef.current = null;
      setHandoffPhase(null);
    }
  }, []);

  useEffect(() => { draftRef.current = draft; }, [draft]);

  useEffect(() => {
    fetchMe().then((me) => {
      if (me) setPlan((me.effectivePlan ?? me.plan) || "FREE");
      setHeroScriptCohort(typeof me?.heroScriptCohort === "string" ? me.heroScriptCohort : null);
      setAccountId(typeof me?.id === "string" ? me.id : null);
    });
  }, []);

  useEffect(() => {
    // The page HTML is the old look's: for a person on the new one it must not take the topic out of the address.
    if (typeof window === "undefined" || currentStudioLook() !== look) return;
    const params = new URLSearchParams(window.location.search);
    const seed = params.get("seriesSeed")?.trim();
    if (!seed) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("seriesSeed");
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
    const timer = window.setTimeout(() => {
      setTopic((prev) => prev.trim() ? prev : seed.slice(0, 280));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [look]);

  useEffect(() => {
    workspaceChangedRef.current = false;
    hydratedAccountRef.current = null;
    newWritingPreferencesRef.current = { profileId: null, durationSec: 60, stylePreset: null };
  }, [accountId]);

  useEffect(() => {
    if (!accountId || !availableProfiles) return;
    if (hydratedAccountRef.current === accountId) return;
    hydratedAccountRef.current = accountId;
    if (workspaceChangedRef.current) return;
    const preferences = readHeroScriptWritingPreferences(window.localStorage, accountId, availableProfiles);
    newWritingPreferencesRef.current = preferences;
    setSelectedProfileId(preferences.profileId);
    setDurationSec(preferences.durationSec);
    setStylePreset(preferences.profileId ? null : (preferences.stylePreset ?? null));
  }, [accountId, availableProfiles]);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    void authenticatedFetch("/api/scripts/library?status=draft&page=1&pageSize=1")
      .then(async (response) => response.ok ? response.json() as Promise<ScriptLibraryPage> : null)
      .then((page) => {
        if (!cancelled) setRecentDraft(page?.items?.[0] ?? null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [accountId]);

  // Trigger hook fetch right after HookStep mounts when user clicks "เลือก 5 Hook ก่อน".
  useEffect(() => {
    if (!hookStepOpen || !pendingHookFetchRef.current) return;
    pendingHookFetchRef.current = false;
    void hookStepRef.current?.fetchHooks();
  }, [hookStepOpen]);

  const rememberWritingPreferences = useCallback((
    profileId: string | null,
    nextDurationSec: DurationSec,
    nextStylePreset: string | null,
  ) => {
    const nextPrefs: HeroScriptWritingPreferences = {
      profileId,
      durationSec: nextDurationSec,
      ...(profileId ? {} : nextStylePreset ? { stylePreset: nextStylePreset } : {}),
    };
    newWritingPreferencesRef.current = nextPrefs;
    if (!accountId) return;
    writeHeroScriptWritingPreferences(window.localStorage, accountId, nextPrefs);
  }, [accountId]);

  const changeProfile = useCallback((profileId: string | null) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    const nextPreset = profileId ? null : stylePreset;
    if (selectedHook?.contextKey !== hookContextKey(topic, durationSec, profileId, nextPreset)) {
      setSelectedHook(null);
    }
    setSelectedProfileId(profileId);
    if (profileId) setStylePreset(null);
    rememberWritingPreferences(profileId, durationSec, nextPreset);
  }, [durationSec, invalidateHandoff, rememberWritingPreferences, selectedHook, stylePreset, topic]);

  const changeStylePreset = useCallback((presetKey: string | null) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    if (selectedHook?.contextKey !== hookContextKey(topic, durationSec, null, presetKey)) {
      setSelectedHook(null);
    }
    setStylePreset(presetKey);
    rememberWritingPreferences(null, durationSec, presetKey);
  }, [durationSec, invalidateHandoff, rememberWritingPreferences, selectedHook, topic]);

  const changeDuration = useCallback((nextDurationSec: DurationSec) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    if (selectedHook?.contextKey !== hookContextKey(topic, nextDurationSec, selectedProfileId, stylePreset)) {
      setSelectedHook(null);
    }
    setDurationSec(nextDurationSec);
    rememberWritingPreferences(selectedProfileId, nextDurationSec, stylePreset);
  }, [invalidateHandoff, rememberWritingPreferences, selectedHook, selectedProfileId, stylePreset, topic]);

  const restoreScript = useCallback((script: SavedScript) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    setSelectedProfileId(script.brandProfileId);
    setDurationSec(script.durationSec as DurationSec);
    setTopic(script.topic);
    setPreferredStructure(script.structure ?? null);
    setHookStepOpen(false);
    setSelectedHook({
      formula: script.hookFormula ?? "",
      text: script.hookText,
      contextKey: hookContextKey(script.topic, script.durationSec, script.brandProfileId, null),
    });
    const next: ScriptDraft = {
      id: script.id,
      brandProfileId: script.brandProfileId,
      topic: script.topic,
      durationSec: script.durationSec,
      hookFormula: script.hookFormula,
      structure: script.structure,
      hookText: script.hookText,
      bodyText: script.bodyText,
      ctaText: script.ctaText,
      status: script.status,
      editorProjectId: script.editorProjectId,
      editorProjectAvailable: script.editorProjectAvailable,
    };
    draftRef.current = next;
    setDraft(next);
    setActiveTab("write");
  }, [invalidateHandoff]);

  const changeTopic = useCallback((nextTopic: string) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    if (!nextTopic.trim()) setHookStepOpen(false);
    if (selectedHook?.contextKey !== hookContextKey(nextTopic, durationSec, selectedProfileId, stylePreset)) {
      setSelectedHook(null);
    }
    setTopic(nextTopic);
  }, [durationSec, invalidateHandoff, selectedHook, selectedProfileId, stylePreset]);

  const handleStarterTopicPick = useCallback((starter: HeroScriptStarterTopic) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    const nextPreset = selectedProfileId ? null : starter.presetKey;
    if (!selectedProfileId) setStylePreset(starter.presetKey);
    setDurationSec(starter.durationSec);
    setSelectedHook(null);
    setTopic(starter.topic);
    rememberWritingPreferences(selectedProfileId, starter.durationSec, nextPreset);
  }, [invalidateHandoff, rememberWritingPreferences, selectedProfileId]);

  const handleRequestHooks = useCallback(() => {
    if (!topic.trim()) return;
    if (hookStepOpen) {
      void hookStepRef.current?.fetchHooks();
    } else {
      pendingHookFetchRef.current = true;
      setHookStepOpen(true);
    }
  }, [hookStepOpen, topic]);

  const changeHook = useCallback((hook: HookChoice | null) => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    workspaceChangedRef.current = true;
    setSelectedHook(hook);
  }, [invalidateHandoff]);

  const changeDraft = useCallback((nextDraft: ScriptDraft | null) => {
    if (nextDraft) workspaceChangedRef.current = true;
    draftRef.current = nextDraft;
    setDraft(nextDraft);
  }, []);

  const resetWorkspace = useCallback(() => {
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    detailRequestRef.current += 1;
    openingScriptIdRef.current = null;
    setOpeningScriptId(null);
    const defaults = newWritingPreferencesRef.current;
    setSelectedProfileId(defaults.profileId);
    setStylePreset(defaults.profileId ? null : (defaults.stylePreset ?? null));
    setDurationSec(defaults.durationSec as DurationSec);
    setPreferredStructure(null);
    setCtaStyleOverride(null);
    setTopic("");
    setSelectedHook(null);
    setHookStepOpen(false);
    draftRef.current = null;
    setDraft(null);
    setActiveTab("write");
  }, [invalidateHandoff]);

  const openScript = useCallback(async (item: ScriptLibraryItem) => {
    openingScriptIdRef.current = item.id;
    setOpeningScriptId(item.id);
    const outcome = await loadLatestHeroScriptDetail<SavedScript>(item.id, detailRequestRef, authenticatedFetch);
    if (outcome.status === "applied") restoreScript(outcome.data);
    else if (outcome.status === "error") toast.error(outcome.message);
    if (openingScriptIdRef.current === item.id && outcome.status !== "stale") {
      openingScriptIdRef.current = null;
      setOpeningScriptId(null);
    }
  }, [restoreScript]);

  const executeWorkspaceAction = useCallback(async (action: WorkspaceAction) => {
    if (action.kind === "handoff") {
      const operation = action.operation;
      if (handoffOperationRef.current !== operation || !operation.valid || operation.posting) return;
      editorRef.current?.invalidateAsyncRequests();
      const scriptId = operation.scriptId ?? draftRef.current?.id;
      if (!scriptId) {
        handoffOperationRef.current = null;
        setHandoffPhase(null);
        return;
      }
      operation.scriptId = scriptId;
      operation.workspaceDraft = draftRef.current;
      operation.posting = true;
      setHandoffPhase("posting");
      const startedAt = performance.now();
      const ownsWorkspace = () => operation.valid
        && handoffOperationRef.current === operation
        && draftRef.current === operation.workspaceDraft;
      try {
        trackEvent("hero_script_handoff_requested", { status: "started" });
        const response = await authenticatedFetch(`/api/scripts/${encodeURIComponent(scriptId)}/send-to-editor`, { method: "POST" });
        if (!ownsWorkspace()) return;
        const payload = await response.json().catch(() => null);
        if (!ownsWorkspace()) return;
        if (!response.ok || typeof payload?.projectId !== "string") {
          trackEvent("hero_script_handoff_failed", {
            category: "error", status: "error", durationMs: performance.now() - startedAt,
            properties: { httpStatus: response.status },
          });
          toast.error(payload?.error || "ส่งไปตัดต่อไม่สำเร็จ");
          return;
        }
        libraryDirtyRef.current = true;
        if (draftRef.current?.id === scriptId) {
          const sentDraft: ScriptDraft = {
            ...draftRef.current,
            status: "sent",
            editorProjectId: payload.projectId,
            editorProjectAvailable: true,
          };
          draftRef.current = sentDraft;
          setDraft(sentDraft);
        }
        setRecentDraft((current) => current?.id === scriptId ? null : current);
        trackEvent("hero_script_handoff_completed", { status: "done", durationMs: performance.now() - startedAt });
        router.push(`/video-editor?projectId=${encodeURIComponent(payload.projectId)}`);
      } catch {
        if (ownsWorkspace()) {
          trackEvent("hero_script_handoff_failed", {
            category: "error", status: "error", durationMs: performance.now() - startedAt,
            properties: { failure: "network" },
          });
          toast.error("ส่งไปตัดต่อไม่สำเร็จ");
        }
      } finally {
        if (handoffOperationRef.current === operation) {
          handoffOperationRef.current = null;
          setHandoffPhase(null);
        }
      }
      return;
    }
    invalidateHandoff();
    editorRef.current?.invalidateAsyncRequests();
    if (action.kind === "new") resetWorkspace();
    else if (action.kind === "open") await openScript(action.item);
    else router.push(`/video-editor?projectId=${encodeURIComponent(action.projectId)}`);
  }, [invalidateHandoff, openScript, resetWorkspace, router]);

  const requestWorkspaceAction = useCallback(async (action: WorkspaceAction) => {
    if (!ownsHandoffAction(action)) return false;
    if (!draftRef.current && (topic.trim() || selectedHook)) {
      setReplacementAfterSaveFailure(false);
      setPendingReplacement(action);
      return false;
    }
    let savedLatest: boolean | undefined;
    try {
      savedLatest = !draftRef.current || await editorRef.current?.saveLatest();
    } catch (error) {
      if (action.kind !== "handoff") throw error;
      if (!ownsHandoffAction(action)) return false;
      setReplacementAfterSaveFailure(true);
      setPendingReplacement(action);
      return false;
    }
    if (!ownsHandoffAction(action)) return false;
    if (!savedLatest) {
      setReplacementAfterSaveFailure(true);
      setPendingReplacement(action);
      return false;
    }
    await executeWorkspaceAction(action);
    return true;
  }, [executeWorkspaceAction, ownsHandoffAction, selectedHook, topic]);

  const handleSaved = useCallback((savedDraft: ScriptDraft) => {
    libraryDirtyRef.current = true;
    if (savedDraft.status === "draft" && savedDraft.id) {
      setRecentDraft((current) => ({
        id: savedDraft.id!,
        topic: savedDraft.topic,
        brandProfileId: savedDraft.brandProfileId,
        brandName: current?.id === savedDraft.id ? current.brandName : null,
        durationSec: savedDraft.durationSec,
        status: savedDraft.status,
        editorProjectId: savedDraft.editorProjectId,
        editorProjectAvailable: savedDraft.editorProjectAvailable,
        createdAt: current?.id === savedDraft.id ? current.createdAt : new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));
    } else if (savedDraft.id) {
      setRecentDraft((current) => current?.id === savedDraft.id ? null : current);
    }
  }, []);

  const showLibrary = useCallback(() => {
    if (libraryDirtyRef.current) {
      libraryDirtyRef.current = false;
      setHistoryKey((key) => key + 1);
    }
    trackEvent("hero_script_library_viewed");
    setActiveTab("library");
  }, []);

  const createEditorProject = useCallback(async (scriptId: string | null) => {
    if (handoffOperationRef.current) return false;
    const operation: HandoffOperation = { scriptId, workspaceDraft: draftRef.current, posting: false, valid: true };
    handoffOperationRef.current = operation;
    setHandoffPhase("saving");
    await requestWorkspaceAction({ kind: "handoff", operation });
    return true;
  }, [requestWorkspaceAction]);

  const beforeDelete = useCallback(async (item: ScriptLibraryItem) => {
    if (draftRef.current?.id !== item.id) return true;
    return (await editorRef.current?.saveLatest()) ?? true;
  }, []);

  const handleDeleted = useCallback((id: string) => {
    if (openingScriptIdRef.current === id) {
      detailRequestRef.current += 1;
      openingScriptIdRef.current = null;
      setOpeningScriptId(null);
    }
    setRecentDraft((current) => current?.id === id ? null : current);
    if (draftRef.current?.id !== id) return;
    resetWorkspace();
  }, [resetWorkspace]);

  const canSendToEditor = limitsForPlan(plan).allowVideoEditor;
  const workspaceActionsBusy = handoffPhase !== null || editorStatus.generating || editorStatus.compacting || editorStatus.sending;

  // The question before something unsaved is left.
  function cancelReplacement() {
    if (pendingReplacement?.kind === "handoff") cancelHandoffOperation(pendingReplacement.operation);
    setPendingReplacement(null);
  }

  /** For a dialog that reports its own closing: one that closes because of a chosen answer is not a "no". */
  function closeReplacement() {
    if (dialogActionRef.current) {
      dialogActionRef.current = false;
      return;
    }
    cancelReplacement();
  }

  function saveReplacementAgain() {
    const replacement = pendingReplacement;
    dialogActionRef.current = true;
    setPendingReplacement(null);
    if (!replacement || !ownsHandoffAction(replacement)) return;
    void requestWorkspaceAction(replacement);
  }

  function dropAndGoOn() {
    const replacement = pendingReplacement;
    if (replacement?.kind === "handoff" && replacementAfterSaveFailure) return;
    if (!replacement || !ownsHandoffAction(replacement)) return;
    dialogActionRef.current = true;
    setPendingReplacement(null);
    void executeWorkspaceAction(replacement);
  }

  return {
    plan, heroScriptCohort, accountId, availableProfiles, setAvailableProfiles, activeTab, setActiveTab, showLibrary,
    selectedProfileId, changeProfile, stylePreset, changeStylePreset, durationSec, changeDuration,
    preferredStructure, setPreferredStructure, ctaStyleOverride, setCtaStyleOverride,
    topic, changeTopic, handleStarterTopicPick, handleRequestHooks,
    selectedHook, changeHook, hookStepOpen, hookStepLoading, setHookStepLoading,
    draft, draftRef, changeDraft, recentDraft, historyKey, openingScriptId,
    editorStatus, setEditorStatus, handoffPhase, handleSaved, createEditorProject, beforeDelete, handleDeleted,
    editorRef, hookStepRef, brandPanelRef, requestWorkspaceAction,
    pendingReplacement, replacementAfterSaveFailure, cancelReplacement, closeReplacement, saveReplacementAgain, dropAndGoOn,
    canSendToEditor, workspaceActionsBusy,
  };
}
