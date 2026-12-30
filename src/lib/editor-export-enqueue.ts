import { draftHasBrollChanges, parsePendingEditDraft, pendingEditForWebResolved, stillFreeOnly } from "@/lib/mcp/pending-edit-draft";
import { validateExternalMediaExport, validateExternalWindowEdits } from "@/lib/external-media.server";
import type { VideoJob } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  createVideoJob,
  parseVideoJobOutput,
  VIDEO_JOB_INFLIGHT_STATUSES,
} from "@/lib/mcp/video-job";
import { assertCurrentEditorExportSource } from "@/lib/editor-projects";
import { mergeWindowEdits, validateBrollRerenderRequest } from "@/lib/broll-rerender";
import { UNKNOWN_WINDOW_FILE_MESSAGE, windowWithUnknownFile } from "@/lib/own-broll-files.server";
import { createDurableExportWithStagedLogo } from "@/lib/logo-export.server";
import {
  createEditorExportSnapshot,
  EDITOR_STALE_REVISION_MESSAGE,
  sameSubtitleFields,
  type EditorExportSnapshot,
} from "@/lib/editor-export-snapshot";
import { normalizeHeadlineHook } from "@/lib/headline-hook";
import { projectHasAdmittedPersistedPin } from "@/lib/project-look.server";
import { isInternalAiBetaEnabledFor } from "@/lib/internal-ai-access";
import { baseVoiceVolume, isVoiceVolume } from "@/lib/background-music";
import { backgroundMusicVoiceFile, buildBackgroundMusicAudioMix } from "@/lib/background-music.server";

/**
 * T5 (ADR 0064): the editor's two follow-up job enqueues — the durable Export and the free
 * per-window B-roll re-render — extracted from the web jobs route so the route and the MCP
 * chain (ADR 0063 auto chain now, the Held Preview tools next) create exactly the same rows.
 *
 * Contract shared by both functions:
 *  - A refusal the route answers in-band comes back as `{ ok: false, status, error, message? }`
 *    with the route's existing status / code / Thai copy.
 *  - Everything else is THROWN unchanged for the caller to map: the coded
 *    `project_not_found` / `stale_export_source` from `assertCurrentEditorExportSource`,
 *    a duplicate idempotency key (Prisma P2002, the caller replays), BrandAssetError from logo
 *    staging, RenderDeployDrainError, and any database error.
 *  - `rootJobId` (G7) links a job spawned after an MCP Held Preview to that root: the input
 *    carries `mcpRootJobId` and `mcpMustBeFree: true` (G4 — the render route fails such a job
 *    instead of charging it). The root must be the caller's job on the source's project.
 */

export type EditorEnqueueUser = {
  id: string;
  plan: string;
  email?: string | null;
};

export type EditorEnqueueRefusal = {
  ok: false;
  status: number;
  error: string;
  message?: string;
  next?: string;
  windowIndices?: number[];
};

/** `reused`: the job was there already and holds the same content (only with `reuseUnchanged`). */
export type EditorEnqueueResult = { ok: true; job: VideoJob; reused?: true } | EditorEnqueueRefusal;

const MAX_INFLIGHT_JOBS = 3;
/** Each round lost means another press got its export in; after this many, a normal export. */
const MAX_REUSE_ROUNDS = 5;

function refuse(status: number, error: string, message?: string): EditorEnqueueRefusal {
  return { ok: false, status, error, ...(message ? { message } : {}) };
}

const SOURCE_NOT_FOUND_MESSAGE = "ไม่พบวิดีโอต้นฉบับ";
const TOO_MANY_JOBS_MESSAGE = "มีงานค้างอยู่หลายชิ้นแล้ว — รอให้เสร็จก่อนค่อยสั่งใหม่";

async function inflightCapReached(userId: string): Promise<boolean> {
  const inflight = await prisma.videoJob.count({ where: { userId, status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES] } } });
  return inflight >= MAX_INFLIGHT_JOBS;
}

/** Subtitles saved for this render, other than the ones being exported. An agent's draft counts
 *  too: the web saves the creator's text into it. */
async function otherSubtitlesSaved(
  userId: string,
  projectId: string,
  sourceJobId: string,
  exported: EditorExportSnapshot,
): Promise<boolean> {
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId },
    select: { activeJobId: true, pendingEditJson: true, pendingEditRevision: true },
  });
  const draft = parsePendingEditDraft(project?.pendingEditJson ?? null);
  if (!project || !draft || draft.baseJobId !== sourceJobId || sameSubtitleFields(draft, exported)) return false;
  // Only for a draft the page can load: otherwise every export would be refused for good.
  return (await pendingEditForWebResolved(userId, project)) !== null;
}

/** Picture changes that wait in the draft of this render, for a page that did not say it loaded them. */
async function pictureChangesWait(userId: string, projectId: string, sourceJobId: string): Promise<boolean> {
  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId },
    select: { activeJobId: true, pendingEditJson: true, pendingEditRevision: true },
  });
  const draft = parsePendingEditDraft(project?.pendingEditJson ?? null);
  if (!project || !draft || draft.baseJobId !== sourceJobId || !draftHasBrollChanges(draft)) return false;
  // As above: only for a draft the page can load.
  return (await pendingEditForWebResolved(userId, project)) !== null;
}

/** G7: the root must be this user's job on the same project as the job being spawned. */
async function rootBelongsToProject(userId: string, rootJobId: string, projectId: string | null): Promise<boolean> {
  if (!projectId) return false;
  const root = await prisma.videoJob.findFirst({
    where: { id: rootJobId, userId, projectId },
    select: { id: true },
  });
  return !!root;
}

function rootLinkInput(rootJobId: string | undefined): Record<string, unknown> {
  return rootJobId ? { mcpRootJobId: rootJobId, mcpMustBeFree: true } : {};
}

/**
 * The durable Export (`mode:"export"`). The burn config plus an optional native editor
 * snapshot draft are validated and joined to the server-owned preview of `sourceJobId`; the
 * worker then owns the burn, the Gallery save and the project transition.
 *
 * - `projectTransition: "always"` (web): the project moves to `exporting` right after the job
 *   is durable; a failure of that write propagates.
 * - `projectTransition: "while_in_flight"` (MCP chain): the write re-checks the export is
 *   still in flight in the same transaction and never fails the enqueue (ADR 0063 A2).
 */
export async function enqueueEditorExport(input: {
  user: EditorEnqueueUser;
  brandVisualAccess: { canUse: boolean };
  sourceJobId: string | undefined;
  subtitleOverlayConfig: unknown;
  /** The editor's native draft (`undefined` = none); becomes the export's editSnapshot. */
  editorSnapshot?: unknown;
  idempotencyKey: string;
  idempotencyFingerprint?: string | null;
  exportScript?: string;
  exportSceneCount?: number;
  rootJobId?: string;
  /** ADR 0063 auto chain marker, carried on the chained export's input. */
  mcpChainExport?: boolean;
  /** The in-flight cap (3) applies to customer-ordered work; the auto chain skips it. */
  inflightCap?: boolean;
  projectTransition?: "always" | "while_in_flight";
  /**
   * T6 (ADR 0064, G12): the Pending Edit Draft revision this export applies (MCP export_video).
   * Carried on the export's input; the worker clears the draft on success only while the
   * project is still at this revision.
   */
  pendingEditRevision?: number;
  /**
   * T8 (ADR 0064, G21): the web Post phase's CAS guard. When the editor loaded a Pending Edit
   * Draft, it sends back the revision it loaded; a mismatch here means the MCP agent changed the
   * draft while the web was editing, so the export is refused (`stale_revision`) rather than
   * silently overwriting or racing the agent's edit. Independent of `pendingEditRevision` above
   * (which only drives the G12 clear-on-export and is set by the MCP `export_video` tool) so this
   * guard never changes behaviour for that caller.
   */
  expectedPendingRevision?: number;
  /**
   * The web's detailed editor: the version of the project (`EditorProject.draftRevision`: headline, logo, music, style)
   * that this page shows. With another one on the server no file is made (`stale_project`). Absent: not asked.
   */
  expectedProjectRevision?: number;
  /**
   * EP5 U7: the music chosen after creation (`BackgroundMusicEdit`; `undefined`/`null` = keep the
   * base render's own audio, today's export). Validated here and turned into the burn's
   * `audioMix` from server-held data; a client-sent `audioMix` is never trusted.
   */
  backgroundMusic?: unknown;
  voiceVolume?: unknown;
  /**
   * The clip pages (plan 2026-12-24, section 2): answer with the export that already holds exactly
   * this content instead of making the file again, and refuse to export around picture changes the
   * page has not loaded. Without it nothing here changes: not the row, the key or the checks.
   */
  reuseUnchanged?: boolean;
}): Promise<EditorEnqueueResult> {
  const { user, sourceJobId, brandVisualAccess } = input;
  if (!sourceJobId) return refuse(400, "invalid_source", SOURCE_NOT_FOUND_MESSAGE);
  const rawOverlay = input.subtitleOverlayConfig;
  if (!rawOverlay || typeof rawOverlay !== "object" || Array.isArray(rawOverlay)) {
    return refuse(400, "invalid_export", "ข้อมูลซับสำหรับส่งออกไม่ถูกต้อง");
  }
  const rawLogoOverlay = (rawOverlay as Record<string, unknown>).logoOverlay;
  const subtitleOverlayConfig: Record<string, unknown> = { ...rawOverlay };
  delete subtitleOverlayConfig.logoOverlay;
  // The burn's audio mix is server-built below (or absent); never the client's.
  delete subtitleOverlayConfig.audioMix;

  const srcJob = await prisma.videoJob.findUnique({
    where: { id: sourceJobId },
    select: {
      userId: true,
      status: true,
      outputJson: true,
      projectId: true,
      contentPreflightId: true,
      projectVisualContextJson: true,
    },
  });
  if (!srcJob || srcJob.userId !== user.id) return refuse(404, "source_not_found", SOURCE_NOT_FOUND_MESSAGE);
  if (srcJob.status !== "done") return refuse(400, "source_not_ready", "วิดีโอต้นฉบับยังไม่พร้อม");
  if (!srcJob.projectId) return refuse(400, "project_required", "โปรเจกต์นี้ยังไม่พร้อมสำหรับส่งออกแบบทำงานเบื้องหลัง");
  const sourceProjectId = srcJob.projectId;
  await assertCurrentEditorExportSource(user.id, sourceProjectId, sourceJobId);
  const parsed = parseVideoJobOutput(srcJob.outputJson);
  if (!parsed?.preview) return refuse(400, "source_not_exportable", "วิดีโอต้นฉบับไม่มีข้อมูลสำหรับแก้ซับ/ส่งออก");
  const externalRefusal = await validateExternalMediaExport({ userId: user.id, sourceJobId });
  if (externalRefusal) return { ok: false, status: 409, ...externalRefusal };
  const editSnapshot = input.editorSnapshot === undefined
    ? undefined
    : createEditorExportSnapshot({
        draft: input.editorSnapshot,
        sourcePreview: parsed.preview,
        videoUrl: subtitleOverlayConfig.videoUrl,
      });
  if (input.editorSnapshot !== undefined && !editSnapshot) {
    return refuse(400, "invalid_editor_snapshot", "ข้อมูลสถานะล่าสุดของหน้าตัดต่อไม่ถูกต้อง");
  }

  let voice = input.voiceVolume;
  if (isVoiceVolume(voice)) {
    if (!backgroundMusicVoiceFile(parsed.preview)) {
      // A previous version's setting can still be present in a project autosave.
      const project = await prisma.editorProject.findFirst({
        where: { id: sourceProjectId, userId: user.id }, select: { draftJson: true },
      });
      try {
        if (JSON.parse(project?.draftJson ?? "null")?.voiceVolume === voice) voice = undefined;
      } catch {
        // Without a readable autosave, validate the requested gain as usual.
      }
    } else if (voice === baseVoiceVolume(parsed.preview.config)) {
      voice = undefined;
    }
  }
  if (input.backgroundMusic != null || voice !== undefined) {
    const mix = await buildBackgroundMusicAudioMix(user.id, input.backgroundMusic, parsed.preview, voice);
    if (!mix.ok) return refuse(400, mix.error, mix.message);
    subtitleOverlayConfig.audioMix = mix.audioMix;
    // The mix carries the music; a stray overlay BGM would be ignored by the burn anyway.
    delete subtitleOverlayConfig.bgmFile;
    delete subtitleOverlayConfig.bgmVolume;
  }

  const rawHeadlineHook = subtitleOverlayConfig.headlineHook;
  if (rawHeadlineHook !== undefined) {
    const overlayDurationFrames = Number(subtitleOverlayConfig.durationInFrames);
    const overlayDurationMs = Number.isFinite(overlayDurationFrames) && overlayDurationFrames > 0
      ? (overlayDurationFrames / 30) * 1_000
      : 0;
    const firstOverlayPopupTopPercent = Array.isArray(subtitleOverlayConfig.keywordPopups)
      ? Number((subtitleOverlayConfig.keywordPopups[0] as { topPercent?: unknown } | undefined)?.topPercent)
      : NaN;
    const exportSubtitleVerticalPos =
      typeof editSnapshot?.subtitleConfig?.verticalPos === "number"
      && Number.isFinite(editSnapshot.subtitleConfig.verticalPos)
      && editSnapshot.subtitleConfig.verticalPos >= 0
      && editSnapshot.subtitleConfig.verticalPos <= 100
        ? editSnapshot.subtitleConfig.verticalPos
        : Number.isFinite(firstOverlayPopupTopPercent)
          && firstOverlayPopupTopPercent >= 0
          && firstOverlayPopupTopPercent <= 100
          ? firstOverlayPopupTopPercent
          : undefined;
    const headlineHook = normalizeHeadlineHook(
      rawHeadlineHook,
      overlayDurationMs && rawHeadlineHook && typeof rawHeadlineHook === "object"
        && ("startMs" in rawHeadlineHook || "wholeClip" in rawHeadlineHook)
        ? overlayDurationMs : Math.max(parsed.preview.audioDurationMs, overlayDurationMs),
      exportSubtitleVerticalPos,
    );
    if (!headlineHook) {
      return refuse(400, "invalid_headline_hook", "ข้อมูลพาดหัวเปิดคลิปไม่ถูกต้อง");
    }
    if (headlineHook.enabled) subtitleOverlayConfig.headlineHook = headlineHook;
    else delete subtitleOverlayConfig.headlineHook;
  }

  if (input.rootJobId && !(await rootBelongsToProject(user.id, input.rootJobId, sourceProjectId))) {
    return refuse(404, "source_not_found", SOURCE_NOT_FOUND_MESSAGE);
  }
  // T8 (ADR 0064, G21): once a loaded draft's revision is confirmed still current, it becomes
  // the export's `pendingEditRevision` too — reusing the SAME G12 clear-on-match trigger the MCP
  // `export_video` tool drives (orchestrator.ts), rather than adding a second clear path. The web
  // never sends `pendingEditRevision` itself; only the MCP tool does.
  let effectivePendingEditRevision = input.pendingEditRevision;
  if (typeof input.expectedPendingRevision === "number") {
    const currentProject = await prisma.editorProject.findFirst({
      where: { id: sourceProjectId, userId: user.id },
      select: { pendingEditRevision: true },
    });
    if (!currentProject || currentProject.pendingEditRevision !== input.expectedPendingRevision) {
      return refuse(409, "stale_revision", EDITOR_STALE_REVISION_MESSAGE);
    }
    effectivePendingEditRevision = input.expectedPendingRevision;
  } else if (
    // A web page that has not loaded the draft (the read failed, or an auto-export was faster)
    // must not export around the edits saved in it. The agent paths name their root or revision.
    editSnapshot && !input.rootJobId && !input.mcpChainExport && input.pendingEditRevision === undefined
    && await otherSubtitlesSaved(user.id, sourceProjectId, sourceJobId, editSnapshot)
  ) {
    return refuse(409, "stale_revision", EDITOR_STALE_REVISION_MESSAGE);
  }
  if (typeof input.expectedProjectRevision === "number") {
    const project = await prisma.editorProject.findFirst({
      where: { id: sourceProjectId, userId: user.id },
      select: { draftRevision: true },
    });
    if (project?.draftRevision !== input.expectedProjectRevision) {
      return refuse(409, "stale_project", EDITOR_STALE_REVISION_MESSAGE);
    }
  }
  if (
    input.reuseUnchanged && effectivePendingEditRevision === undefined
    && await pictureChangesWait(user.id, sourceProjectId, sourceJobId)
  ) {
    return refuse(409, "stale_revision", EDITOR_STALE_REVISION_MESSAGE);
  }

  const projectVisualPin = srcJob.projectVisualContextJson
    ? {
        contentPreflightId: srcJob.contentPreflightId,
        projectVisualContextJson: srcJob.projectVisualContextJson,
      }
    : null;
  const logoStaging = async () => ({
    userId: user.id,
    plan: user.plan,
    // R12: the logo overlay stays a PRO/BUSINESS-plan feature. Wave 1b
    // opened PINNING to every plan, so the bare pin no longer implies
    // funded logo use — this reads the ADMITTED predicate, exactly
    // like the render path below.
    brandVisualAllowed: brandVisualAccess.canUse
      || await projectHasAdmittedPersistedPin({ userId: user.id, projectId: sourceProjectId }),
    projectId: sourceProjectId,
    rawLogoOverlay: rawLogoOverlay,
  });
  const createExport = async (idempotencyKey: string, exportWordList?: string) => createDurableExportWithStagedLogo({
    staging: await logoStaging(),
    createDurableJob: async (trustedLogo) => {
      if (trustedLogo) subtitleOverlayConfig.logoOverlay = trustedLogo;
      return createVideoJob(
        user.id,
        {
          mode: "export",
          sourceJobId,
          subtitleOverlayConfig,
          ...(editSnapshot ? { editSnapshot } : {}),
          exportScript: input.exportScript,
          exportSceneCount: input.exportSceneCount,
          ...(input.mcpChainExport ? { mcpChainExport: true } : {}),
          ...rootLinkInput(input.rootJobId),
          ...(typeof effectivePendingEditRevision === "number" ? { mcpPendingEditRevision: effectivePendingEditRevision } : {}),
          ...(exportWordList ? { exportWordList } : {}),
        },
        idempotencyKey,
        {
          projectId: sourceProjectId,
          type: "export",
          idempotencyFingerprint: input.idempotencyFingerprint ?? null,
          projectVisualPin,
        },
      );
    },
    afterDurableJobCreated: input.projectTransition === "while_in_flight"
      ? undefined
      : async (durableJob) => {
          await prisma.editorProject.updateMany({
            where: { id: sourceProjectId, userId: user.id },
            data: { activeExportJobId: durableJob.id, status: "exporting", lastOpenedAt: new Date() },
          });
        },
  });

  const tooManyJobs = async () => input.inflightCap !== false && (await inflightCapReached(user.id));
  // Loaded only when asked for: an old request never runs a line of it.
  const reuse = input.reuseUnchanged ? await import("@/lib/export-reuse") : null;
  const content = reuse
    ? await reuse.describeRequestedExport({
        logoStaging, sourceJobId, overlay: subtitleOverlayConfig, editSnapshot,
      })
    : null;
  let job: VideoJob | null = null;
  for (let round = 0; reuse && content && !job && round < MAX_REUSE_ROUNDS; round += 1) {
    // The key and the count of running jobs come BEFORE the search. An export that another press
    // starts in between is then found by the search or met at the unique key, never counted
    // against this one or made a second time.
    const reuseKey = await reuse.nextExportReuseKey(user.id, content);
    const full = await tooManyJobs();
    const found = await reuse.findReusableExport(user.id, sourceProjectId, content);
    if (found) {
      const handover = await reuse.giveExistingExport({
        userId: user.id, projectId: sourceProjectId, job: found, draftRevision: effectivePendingEditRevision,
      });
      if (handover === "given") return { ok: true, job: found, reused: true };
      if (handover === "changed") continue;
    }
    if (full) return refuse(429, "too_many_jobs", TOO_MANY_JOBS_MESSAGE);
    try {
      job = await createExport(reuseKey, await reuse.exportWordListStamp(content));
    } catch (error) {
      // Another press was first with this content: the next round finds its export.
      if ((error as { code?: string })?.code !== "P2002") throw error;
    }
  }
  if (!job) {
    if (await tooManyJobs()) return refuse(429, "too_many_jobs", TOO_MANY_JOBS_MESSAGE);
    job = await createExport(input.idempotencyKey);
  }

  if (input.projectTransition === "while_in_flight") {
    try {
      // ADR 0063 fix round 1 (A2): re-check the export's own status in the SAME transaction as
      // the project write. A concurrent cancel can already have canceled this just-created
      // export; an unconditional write would land the project on "exporting" pointing at a
      // terminal job. The export's own cancel/finish path re-settles the project either way.
      await prisma.$transaction(async (tx) => {
        const fresh = await tx.videoJob.findUnique({ where: { id: job.id }, select: { status: true } });
        if (fresh && (VIDEO_JOB_INFLIGHT_STATUSES as readonly string[]).includes(fresh.status)) {
          await tx.editorProject.updateMany({
            where: { id: sourceProjectId, userId: user.id },
            data: { activeExportJobId: job.id, status: "exporting", lastOpenedAt: new Date() },
          });
        }
      });
    } catch {
      // The export's own finish/fail transition re-links the project; never lose the job here.
      console.warn(`[editor-export] could not mark project exporting for job ${job.id}`);
    }
  }
  return { ok: true, job };
}

/**
 * The B-roll window-edit rollout gate for a re-render of `srcJob`: a Brand Visual scene edit, or
 * the window-edit rollout (public flag, else internal testers). Shared with MCP
 * `replace_broll_window` (T13) so it refuses before importing anything.
 */
export function brollWindowEditEnabled(
  user: EditorEnqueueUser,
  srcJob: { projectId: string | null; contentPreflightId: string | null; projectVisualContextJson: string | null },
): boolean {
  const brandVisualSceneEdit = Boolean(
    srcJob.projectId && srcJob.contentPreflightId && srcJob.projectVisualContextJson,
  );
  return brandVisualSceneEdit
    || isInternalAiBetaEnabledFor(user, process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT === "1");
}

/**
 * The free per-window B-roll re-render (`mode:"broll-rerender"`). Reuses the source job's TTS +
 * avatar and only swaps b-roll windows, so nothing new is fetched or charged here; the render
 * route's server-trusted `rerenderOf` skip is what makes the render itself free. Validates
 * shape + ownership, the rollout gate and the in-flight cap, then enqueues.
 */
export async function enqueueBrollRerender(input: {
  user: EditorEnqueueUser;
  sourceJobId: string | undefined;
  windowEdits: unknown;
  /** EP5 #11: optional new project default transition (may come with no window edits). */
  brollTransition?: unknown;
  /** EP5 #4: optional new presenter punch-in zoom setting (may come with no window edits). */
  punchZoom?: unknown;
  idempotencyKey: string;
  idempotencyFingerprint?: string | null;
  rootJobId?: string;
  /**
   * T13 (MCP export_video with window edits; needs `rootJobId`): when this re-render finishes,
   * the worker chains the Held Preview's export from it (`mcpExportAfterRerender`).
   * `appliedDraftWindowEdits` are the Pending Edit Draft entries this re-render applies; the
   * hop drops exactly those from the draft when it rebases the draft onto the re-render.
   */
  mcpExportAfter?: { appliedDraftWindowEdits: unknown[] };
  expectedPendingRevision?: number;
  /**
   * Refuse rather than charge: asked here, before a job is made, and once more by the render
   * route, because the free budget may be used up in between. Every web `broll-rerender` from
   * `POST /api/videos/jobs` passes `true`; the MCP path (`rootJobId`) pre-checks with its own words.
   */
  mustBeFree?: boolean;
}): Promise<EditorEnqueueResult> {
  const { user, sourceJobId } = input;
  if (!sourceJobId) return refuse(400, "invalid_source", SOURCE_NOT_FOUND_MESSAGE);
  const requestRes = validateBrollRerenderRequest(input.windowEdits, input.brollTransition, input.punchZoom);
  if ("error" in requestRes) return refuse(400, "invalid_edits", requestRes.error);

  const srcJob = await prisma.videoJob.findUnique({
    where: { id: sourceJobId },
    select: {
      userId: true,
      status: true,
      projectId: true,
      contentPreflightId: true,
      projectVisualContextJson: true,
      brandVisualAcceptanceJson: true,
    },
  });
  if (!srcJob || srcJob.userId !== user.id) return refuse(404, "source_not_found", SOURCE_NOT_FOUND_MESSAGE);
  if (srcJob.status !== "done") return refuse(400, "source_not_ready", "วิดีโอต้นฉบับยังไม่พร้อม (ยังเรนเดอร์ไม่เสร็จ)");
  if (!brollWindowEditEnabled(user, srcJob)) return refuse(404, "not_enabled");

  if (input.rootJobId && !(await rootBelongsToProject(user.id, input.rootJobId, srcJob.projectId))) {
    return refuse(404, "source_not_found", SOURCE_NOT_FOUND_MESSAGE);
  }
  const structural = requestRes.windowEdits.some(e => e.splitFrom !== undefined || e.removed);
  if (structural) {
    const source = await prisma.videoJob.findFirst({ where: { id: sourceJobId, userId: user.id }, select: { outputJson: true } });
    const config = parseVideoJobOutput(source?.outputJson ?? null)?.preview?.config as { bgVideos?: unknown[] } | undefined;
    const merged = mergeWindowEdits(config?.bgVideos ?? [], requestRes.windowEdits);
    if ("error" in merged) return refuse(400, "invalid_edits", merged.error);
  }
  const importRefusal = await validateExternalWindowEdits(user.id, sourceJobId, requestRes.windowEdits);
  if (importRefusal) return { ok: false, status: 409, ...importRefusal };
  const unknownFile = await windowWithUnknownFile(user.id, sourceJobId, requestRes.windowEdits);
  if (unknownFile !== null) return { ...refuse(400, "invalid_window_media", UNKNOWN_WINDOW_FILE_MESSAGE), windowIndices: [unknownFile] };
  const movement = requestRes.windowEdits.some(e => e.movement);
  if (movement) {
    const { movementsAllowed } = await import("./broll-movement.server");
    const { firstCreateJob } = await import("./mcp/pending-edit-draft");
    const source = await prisma.videoJob.findFirst({ where: { id: sourceJobId, userId: user.id }, select: { outputJson: true } });
    const preview = parseVideoJobOutput(source?.outputJson ?? null)?.preview;
    const first = srcJob.projectId ? await firstCreateJob(user.id, srcJob.projectId, sourceJobId) : null;
    if (!preview || !await movementsAllowed(user.id, preview, first?.preview ?? null, requestRes.windowEdits)) {
      return refuse(400, "invalid_edits", "ช่วงนี้ใช้การขยับภาพไม่ได้");
    }
  }
  let webPendingEditRevision: number | undefined;
  let mustBeFree = input.mustBeFree === true || ((structural || movement) && !input.rootJobId);
  if (structural && !srcJob.projectId && process.env.EDITOR_WINDOW_STRUCTURE === "0") return refuse(400, "invalid_edits");
  if ((!input.rootJobId || structural) && srcJob.projectId) {
    await assertCurrentEditorExportSource(user.id, srcJob.projectId, sourceJobId);
    const project = await prisma.editorProject.findFirst({ where: { id: srcJob.projectId, userId: user.id }, select: { pendingEditJson: true, pendingEditRevision: true } });
    const pending = parsePendingEditDraft(project?.pendingEditJson ?? null);
    if (structural || pending?.windowEdits.some(e => e.splitFrom !== undefined || e.removed)) {
      const { addsStructure } = await import("@/lib/broll-window-structure");
      const saved = pending?.baseJobId === sourceJobId ? pending.windowEdits : [];
      // Older clients must never apply just the fields they understand over a waiting split.
      if (addsStructure(requestRes.windowEdits, saved, false)) return refuse(409, "stale_revision", EDITOR_STALE_REVISION_MESSAGE);
      if (process.env.EDITOR_WINDOW_STRUCTURE === "0" && addsStructure(saved, requestRes.windowEdits)) return refuse(400, "invalid_edits");
    }
    if ((pending?.windowEdits.length || input.expectedPendingRevision !== undefined)
      && project?.pendingEditRevision !== input.expectedPendingRevision) return refuse(409, "stale_revision", EDITOR_STALE_REVISION_MESSAGE);
    if (structural) webPendingEditRevision = project?.pendingEditRevision;
    else if (pending && input.expectedPendingRevision !== undefined) webPendingEditRevision = input.expectedPendingRevision;
    // Saved subtitles follow the project to the new base even when this page never loaded them
    // (the read failed, or they were saved on another device since it opened).
    else if (pending?.baseJobId === sourceJobId) webPendingEditRevision = project?.pendingEditRevision;
    // Chosen in the detailed editor and still in the draft: that promise holds on every page.
    if (pending?.baseJobId === sourceJobId && stillFreeOnly(pending.freeOnly, requestRes)) mustBeFree = true;
  }
  if (await inflightCapReached(user.id)) return refuse(429, "too_many_jobs", TOO_MANY_JOBS_MESSAGE);

  if (mustBeFree) {
    const { assertMcpRenderFree, McpRenderNotFreeError, webRerenderNotFree } = await import("@/lib/mcp/render-free");
    const source = await prisma.videoJob.findUnique({ where: { id: sourceJobId }, select: { outputJson: true } });
    const { videoUrl, preview } = parseVideoJobOutput(source?.outputJson ?? null) ?? {};
    try {
      await assertMcpRenderFree({ userId: user.id, baseVideoUrl: videoUrl, rerender: { sourceConfig: preview?.config as Record<string, unknown> | undefined } });
    } catch (error) {
      if (!(error instanceof McpRenderNotFreeError)) throw error;
      const { code, message } = webRerenderNotFree(error.reason === "rerender_budget_exhausted");
      return refuse(409, code, message);
    }
  }

  // Inherit the SOURCE job's projectId (server-trusted — never a body projectId) so the
  // new job re-links the EditorProject on finish (finishJob sets activeJobId only when
  // job.projectId is set); otherwise reopening the project reverts to the pre-edit video.
  // srcJob.userId === user.id is already verified above, so this preserves the IDOR guard.
  const job = await createVideoJob(
    user.id,
    {
      mode: "broll-rerender",
      previewMode: true,
      sourceJobId,
      windowEdits: requestRes.windowEdits,
      ...(webPendingEditRevision !== undefined ? { webPendingEditRevision } : {}),
      ...(requestRes.brollTransition ? { brollTransition: requestRes.brollTransition } : {}),
      ...(typeof requestRes.punchZoom === "boolean" ? { punchZoom: requestRes.punchZoom } : {}),
      ...rootLinkInput(input.rootJobId),
      ...(mustBeFree ? { mcpMustBeFree: true } : {}),
      ...(input.rootJobId && input.mcpExportAfter
        ? {
            mcpExportAfterRerender: true,
            mcpAppliedDraftWindowEdits: input.mcpExportAfter.appliedDraftWindowEdits,
          }
        : {}),
    },
    input.idempotencyKey,
    {
      projectId: srcJob.projectId,
      idempotencyFingerprint: input.idempotencyFingerprint ?? null,
      projectVisualPin: srcJob.projectVisualContextJson ? {
        contentPreflightId: srcJob.contentPreflightId,
        projectVisualContextJson: srcJob.projectVisualContextJson,
      } : null,
      brandVisualAcceptanceJson: srcJob.brandVisualAcceptanceJson,
    },
  );
  return { ok: true, job };
}
