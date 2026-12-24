"use client";

import { useEffect } from "react";
import { usePendingEditDraft } from "./usePendingEditDraft";
import { useV2Job } from "./useV2Job";
import { useV2Project } from "./useV2Project";

/**
 * One clip on screen: its project, its job, and the draft of its edit. Every page that shows a clip
 * gets them here, so all of them ask the server for the same things and save in the same way.
 */
export function useClipSession(options?: Parameters<typeof useV2Project>[0]) {
  const p = useV2Project(options);
  // T8 (ADR 0064, G21): a standalone load of the project's Pending Edit Draft, scoped to the
  // job the Post phase currently opens. Kept independent of useV2Project's own bootstrap/autosave
  // state (see usePendingEditDraft's own comment for why).
  const draft = usePendingEditDraft(p.projectId, p.activeJobId);
  const { pendingEdit, reloadPendingEdit, subtitleSave } = draft;
  const clipJob = useV2Job(p);
  const { job } = clipJob;
  // A finished export clears the draft it exported: never open the editor with the old copy.
  const exportEnded = job.jobType === "export" && (job.phase === "done" || job.phase === "failed");
  useEffect(() => {
    if (exportEnded) void reloadPendingEdit();
  }, [exportEnded, reloadPendingEdit]);

  const postPhaseProjectProps = {
    accountId: p.accountId,
    projectId: p.projectId,
    narrativeSourceKind: p.mode === "upload" ? "upload-transcript" as const : p.narrativeSourceKind,
    logoOverlay: p.logoOverlay,
    onLogoOverlayChange: p.setLogoOverlay,
    initialSubtitleConfig: p.brandSubtitleDefault,
    // "Save this look as a Brand" is a LIBRARY action, open to every plan
    // since `from-project-look` moved to `requireBrandLibraryUser` (wave 1b
    // D1) — not an AI-image affordance, so it follows library access.
    brandLibraryAllowed: p.brandLibraryAllowed,
    layerVisibility: p.layerVisibility,
    onLayerVisibilityChange: p.setLayerVisibility,
    headlineHook: p.headlineHook,
    onHeadlineHookChange: p.setHeadlineHook,
    backgroundMusic: p.backgroundMusic,
    onBackgroundMusicChange: p.setBackgroundMusic,
    logoEligible: p.canUseLogoOverlay,
    logoEntitlement: p.logoEntitlement,
    logoEntitlementStalled: p.logoEntitlementStalled,
    logoEntitlementRetrying: p.logoEntitlementRetrying,
    retryEntitlement: p.retryEntitlement,
    projectSaveStatus: p.saveStatus,
    onRetryProjectSave: p.retryProjectSave,
    // M2: lets the style-preset "apply" toast check readiness before claiming success
    // for a logo change that p.setLogoOverlay would otherwise drop silently.
    canRunProjectOperation: p.canRunProjectOperation,
    // Step-2 preferences follow the project into the editor so a per-window
    // swap searches with the same qualifier the render used (F7 cause #3).
    brollRegionPreference: p.brollRegionPreference,
    // The pinned Style Pack follows the project into the post-render editor so a
    // per-window swap searches with the SAME footage style Step 2 reported. The
    // retired legacy style is deliberately NOT threaded: no surface can show or
    // change it any more, so no surface may keep searching with it either.
    projectStylePack: p.projectStylePack,
    initialTemplateId: p.templateId,
    onTemplateSelect: p.setTemplateId,
    // T8 (ADR 0064, G21): the unexported draft for this project's current base job, if any. One
    // that belongs to an earlier render says nothing about the video on screen.
    pendingEdit: pendingEdit?.baseJobId && pendingEdit.baseJobId !== job.jobId ? null : pendingEdit,
    onReloadPendingEdit: reloadPendingEdit,
    subtitleSave,
    autoExportOnReady: Boolean(p.autoExportAfterPreview),
    onAutoExportTriggered: () => p.setAutoExportAfterPreview?.(false),
  };

  return { project: p, clipJob, draft, postPhaseProjectProps };
}
