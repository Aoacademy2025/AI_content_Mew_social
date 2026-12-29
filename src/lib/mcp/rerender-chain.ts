import { prisma } from "@/lib/prisma";
import { isMcpHeldRoot, isRetryableMcpChainEnqueueError, REFUSAL_COPY } from "@/lib/mcp/chain-export";
import { mcpExportKey } from "@/lib/mcp/chain-key";
import { enqueueEditorExport } from "@/lib/editor-export-enqueue";
import { resolveBrandVisualAccess } from "@/lib/brand-visual-rollout.server";
import { GENERIC_ERROR_COPY } from "@/lib/error-copy";
import { INTERNAL_JOB_FAILURE_CODE } from "@/lib/mcp/video-job";
import {
  draftHasBrollChanges,
  loadPendingEditState,
  savePendingEditDraft,
  toBurnConfig,
  toEditorSnapshotDraft,
  type PendingEditState,
} from "@/lib/mcp/pending-edit-draft";

/**
 * T13 (ADR 0064/0065, G19/G21): the hop from an MCP B-roll re-render to the Held Preview's export.
 *
 * `export_video` with window edits enqueues a free `broll-rerender` of the project's current
 * base (`mcp-rerender:<root>:<rev>`) carrying `mcpExportAfterRerender: true`. When that
 * re-render is done (it is then the project's `activeJobId`), this hop:
 *  1. rebases the Pending Edit Draft onto it — `baseJobId` = the re-render (G21: the web Post
 *     phase then loads the draft for it), dropping exactly the window edits it applied — then
 *  2. enqueues the export from it, keyed `mcp-export:<root>:<rev after the rebase>`, so a later
 *     `export_video` at that revision replays it.
 *
 * Every trigger runs the same idempotent hop: the orchestrator's finish (the normal path), the
 * worker watchdog sweep (`recoverLostMcpRerenderExports`, after a restart or a deploy drain) and
 * get_video_status / export_video (on read). An export of the re-render that already exists —
 * a real one or a refusal marker — ends it. Nothing here charges: the export is flagged
 * `mcpMustBeFree` and burns onto a re-render the render route recorded as free (G4).
 */

export type McpRerenderHopResult =
  | { kind: "not_applicable" }
  /** The project moved on to another render; this re-render is no longer the base. */
  | { kind: "superseded" }
  /** A transient condition (deploy drain, busy database, a concurrent draft write): retried later. */
  | { kind: "deferred"; reason: "busy" | "stale" }
  | { kind: "exists"; exportJobId: string }
  | { kind: "enqueued"; exportJobId: string }
  /** A permanent refusal, recorded as a failed export marker under the export key. */
  | { kind: "refused"; code: string; exportJobId: string };

function jobInput(inputJson: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(inputJson) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** A finished-or-not MCP B-roll re-render whose export the server owes (server-set flag). */
export function isMcpExportAfterRerender(row: { type: string; inputJson: string }): boolean {
  if (row.type !== "create") return false;
  const input = jobInput(row.inputJson);
  return input?.mode === "broll-rerender"
    && input.mcpExportAfterRerender === true
    && typeof input.mcpRootJobId === "string";
}

/** An export (or refusal marker) of re-render `rerenderJobId`, linked to `rootJobId`. */
async function exportOfRerender(userId: string, projectId: string, rootJobId: string, rerenderJobId: string) {
  const rows = await prisma.videoJob.findMany({
    where: {
      userId,
      projectId,
      type: "export",
      inputJson: { contains: `"sourceJobId":${JSON.stringify(rerenderJobId)}` },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
    select: { id: true, inputJson: true },
  });
  return rows.find((row) => {
    const input = jobInput(row.inputJson);
    return input?.sourceJobId === rerenderJobId && input.mcpRootJobId === rootJobId;
  }) ?? null;
}

function errorCodeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** A permanent refusal: a failed export marker under the export key (never a charge). */
async function writeRefusalMarker(input: {
  userId: string;
  projectId: string;
  rootJobId: string;
  rerenderJobId: string;
  idempotencyKey: string;
  code: string;
  message: string;
}): Promise<McpRerenderHopResult> {
  try {
    const marker = await prisma.videoJob.create({
      data: {
        userId: input.userId,
        projectId: input.projectId,
        type: "export",
        status: "failed",
        inputJson: JSON.stringify({
          mode: "export",
          sourceJobId: input.rerenderJobId,
          mcpRootJobId: input.rootJobId,
          mcpMustBeFree: true,
          mcpChainMarker: true,
        }),
        idempotencyKey: input.idempotencyKey,
        errorCode: input.code,
        errorMessage: input.message,
        finishedAt: new Date(),
      },
      select: { id: true },
    });
    return { kind: "refused", code: input.code, exportJobId: marker.id };
  } catch (error) {
    if (errorCodeOf(error) !== "P2002") throw error;
    const existing = await prisma.videoJob.findUnique({
      where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
      select: { id: true },
    });
    if (!existing) throw error;
    return { kind: "exists", exportJobId: existing.id };
  }
}

/**
 * The hop for one finished re-render. Idempotent; safe to run from every trigger. Throws only
 * on an unexpected database error (callers use the `Safely` wrapper).
 */
export async function continueMcpRerenderChain(input: {
  userId: string;
  rerenderJobId: string;
}): Promise<McpRerenderHopResult> {
  const { userId } = input;
  const rerender = await prisma.videoJob.findFirst({
    where: { id: input.rerenderJobId, userId },
    select: { id: true, type: true, status: true, inputJson: true, projectId: true },
  });
  if (!rerender || rerender.status !== "done" || !rerender.projectId || !isMcpExportAfterRerender(rerender)) {
    return { kind: "not_applicable" };
  }
  const projectId = rerender.projectId;
  const rerenderInput = jobInput(rerender.inputJson) ?? {};
  const rootJobId = rerenderInput.mcpRootJobId as string;
  const root = await prisma.videoJob.findFirst({
    where: { id: rootJobId, userId, projectId },
    select: { id: true, type: true, status: true, inputJson: true, projectId: true },
  });
  if (!root || root.status !== "done" || !isMcpHeldRoot(root)) return { kind: "not_applicable" };

  const existing = await exportOfRerender(userId, projectId, root.id, rerender.id);
  if (existing) return { kind: "exists", exportJobId: existing.id };

  const project = await prisma.editorProject.findFirst({
    where: { id: projectId, userId },
    select: { activeJobId: true, pendingEditRevision: true },
  });
  if (!project || project.activeJobId !== rerender.id) return { kind: "superseded" };

  // 1. Rebase the draft onto the re-render. CAS; a concurrent hop that already rebased is a
  //    no-op here, so both converge on the same revision (and the same export key).
  const applied = new Set(
    (Array.isArray(rerenderInput.mcpAppliedDraftWindowEdits) ? rerenderInput.mcpAppliedDraftWindowEdits : [])
      .map((edit) => JSON.stringify(edit)),
  );
  let state: PendingEditState | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const loaded = await loadPendingEditState(userId, root);
    if (!loaded.ok) {
      return writeRefusalMarker({
        userId, projectId, rootJobId: root.id, rerenderJobId: rerender.id,
        idempotencyKey: mcpExportKey(root.id, project.pendingEditRevision),
        code: loaded.code,
        message: REFUSAL_COPY[loaded.code] ?? GENERIC_ERROR_COPY,
      });
    }
    if (!loaded.state.stored || loaded.state.draft.baseJobId === rerender.id) {
      state = loaded.state;
      break;
    }
    // A structural render rebases inside the completion transaction, before the new
    // numbers become visible. Never replay old numbers against a different base.
    if (Array.isArray(rerenderInput.windowEdits) && rerenderInput.windowEdits.some(
      e => e?.splitFrom !== undefined || e?.removed,
    )) return { kind: "superseded" };
    const draft = {
      ...loaded.state.draft,
      baseJobId: rerender.id,
      windowEdits: loaded.state.draft.windowEdits.filter((edit) => !applied.has(JSON.stringify(edit))),
    };
    // EP5 #11 / #4: the project default transition and/or presenter punchZoom this re-render wrote into its config is no longer pending.
    if (draft.brollTransition !== undefined && draft.brollTransition === rerenderInput.brollTransition) {
      delete draft.brollTransition;
    }
    if (draft.punchZoom !== undefined && draft.punchZoom === rerenderInput.punchZoom) {
      delete draft.punchZoom;
    }
    if (await savePendingEditDraft(userId, loaded.state.projectId, loaded.state.revision, draft)) {
      state = { ...loaded.state, revision: loaded.state.revision + 1, draft };
      break;
    }
  }
  if (!state) return { kind: "deferred", reason: "stale" };

  // 2. Export from the re-render at the rebased revision.
  const idempotencyKey = mcpExportKey(root.id, state.revision);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { kind: "not_applicable" };
  const rootInput = jobInput(root.inputJson) ?? {};
  const script = (state.base.preview.fullText?.trim()
    || (typeof rootInput.script === "string" ? rootInput.script.trim() : "")).slice(0, 20_000);

  // A concurrent trigger may have enqueued while this one rebased.
  const raced = await exportOfRerender(userId, projectId, root.id, rerender.id);
  if (raced) return { kind: "exists", exportJobId: raced.id };

  try {
    const editorSnapshot = toEditorSnapshotDraft(state.draft, state.base.preview);
    const result = await enqueueEditorExport({
      user,
      brandVisualAccess: await resolveBrandVisualAccess(user),
      sourceJobId: rerender.id,
      subtitleOverlayConfig: toBurnConfig(state.draft, state.base),
      editorSnapshot,
      idempotencyKey,
      ...(script ? { exportScript: script } : {}),
      exportSceneCount: editorSnapshot.captions.length,
      rootJobId: root.id,
      // G12: clear the draft on success only when nothing is left pending in it — window
      // edits the agent added while the re-render ran stay for the next export_video.
      ...(!draftHasBrollChanges(state.draft) ? { pendingEditRevision: state.revision } : {}),
      ...(state.draft.backgroundMusic ? { backgroundMusic: state.draft.backgroundMusic } : {}),
      ...(state.draft.voiceVolume !== undefined ? { voiceVolume: state.draft.voiceVolume } : {}),
      // The customer already ordered this export (export_video); the server finishes it.
      inflightCap: false,
      projectTransition: "while_in_flight",
    });
    if (!result.ok) {
      return writeRefusalMarker({
        userId, projectId, rootJobId: root.id, rerenderJobId: rerender.id, idempotencyKey,
        code: result.error, message: result.message ?? REFUSAL_COPY[result.error] ?? GENERIC_ERROR_COPY,
      });
    }
    return { kind: "enqueued", exportJobId: result.job.id };
  } catch (error) {
    const code = errorCodeOf(error);
    if (code === "P2002") {
      const row = await prisma.videoJob.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey } },
        select: { id: true },
      });
      if (row) return { kind: "exists", exportJobId: row.id };
    }
    if (code === "stale_export_source") return { kind: "superseded" };
    if (isRetryableMcpChainEnqueueError(error)) return { kind: "deferred", reason: "busy" };
    const refusalCode = code === "project_not_found" ? code : INTERNAL_JOB_FAILURE_CODE;
    if (refusalCode === INTERNAL_JOB_FAILURE_CODE) {
      // Class name only — an error message can carry script text or media paths.
      console.warn(`[mcp-chain] rerender export hop failed permanently for job ${rerender.id}: ${error instanceof Error ? error.name : typeof error}`);
    }
    return writeRefusalMarker({
      userId, projectId, rootJobId: root.id, rerenderJobId: rerender.id, idempotencyKey,
      code: refusalCode, message: REFUSAL_COPY[refusalCode] ?? GENERIC_ERROR_COPY,
    });
  }
}

/** Never throws: the hop must never fail the re-render that just finished. */
export async function continueMcpRerenderChainSafely(input: {
  userId: string;
  rerenderJobId: string;
}): Promise<McpRerenderHopResult | null> {
  try {
    return await continueMcpRerenderChain(input);
  } catch (error) {
    console.warn(
      `[mcp-chain] rerender export hop failed for job ${input.rerenderJobId} (${error instanceof Error ? error.name : "unknown"}); recovery will retry`,
    );
    return null;
  }
}

// ── watchdog recovery ─────────────────────────────────────────────────────────────────────

const RERENDER_RECOVERY_LOOKBACK_MS = 24 * 60 * 60_000;
/** Flagged re-renders read per sweep. */
const RERENDER_RECOVERY_PAGE = 200;
/** Hops attempted per sweep. */
const RERENDER_RECOVERY_BATCH = 50;
/** Ceiling on the export rows read to tell which of a page's re-renders are already covered. */
const RERENDER_RECOVERY_EXPORT_SCAN = 1_000;

/**
 * Round-robin position (finishedAt, id) for the next sweep in this worker process. A hop that never
 * closes (its root is gone, it keeps deferring) is only revisited after every other candidate,
 * so it can never starve a lost hop behind it. A restart starts over from the oldest.
 */
let recoveryCursor: { finishedAt: Date; id: string } | null = null;

/**
 * Lost-hop recovery for the worker's sweep: every recently finished MCP re-render that is still
 * its project's current render, owes an export and has none gets the same idempotent hop.
 * Bounded per sweep (one page of candidates, at most a batch of hops, export lookups scoped to the
 * page), oldest first, resuming after the last candidate it reached. Returns the re-render ids
 * whose hop this sweep closed (enqueued or refused-with-marker).
 */
export async function recoverLostMcpRerenderExports(now: Date = new Date()): Promise<string[]> {
  const since = new Date(now.getTime() - RERENDER_RECOVERY_LOOKBACK_MS);
  const after = recoveryCursor && recoveryCursor.finishedAt >= since ? recoveryCursor : null;
  const page = await prisma.videoJob.findMany({
    where: {
      status: "done",
      type: "create",
      inputJson: { contains: "\"mcpExportAfterRerender\":true" },
      finishedAt: { gte: since },
      ...(after
        ? { OR: [{ finishedAt: { gt: after.finishedAt } }, { finishedAt: after.finishedAt, id: { gt: after.id } }] }
        : {}),
    },
    orderBy: [{ finishedAt: "asc" }, { id: "asc" }],
    take: RERENDER_RECOVERY_PAGE,
    select: { id: true, userId: true, type: true, inputJson: true, projectId: true, finishedAt: true },
  });
  // A full page continues after its last row next sweep; a short one reached the newest row, so
  // the next sweep starts over from the oldest.
  const last = page[page.length - 1];
  recoveryCursor = page.length === RERENDER_RECOVERY_PAGE && last?.finishedAt ? { finishedAt: last.finishedAt, id: last.id } : null;

  const flagged = page.filter((row) => row.projectId && isMcpExportAfterRerender(row));
  if (flagged.length === 0) return [];
  // A re-render the project has moved on from (superseded) owes nothing: skipped without a hop.
  const current = await prisma.editorProject.findMany({
    where: { activeJobId: { in: flagged.map((row) => row.id) } },
    select: { id: true, activeJobId: true },
  });
  const isCurrent = new Set(current.map((project) => `${project.id}\n${project.activeJobId}`));
  const live = flagged.filter((row) => isCurrent.has(`${row.projectId}\n${row.id}`));
  if (live.length === 0) return [];

  // Scoped to this page's re-renders (at most a hop export + a refusal marker each); the ceiling
  // only guards a pathological page — a row it cuts off just reads as missing and its hop says
  // "exists".
  const exports = await prisma.videoJob.findMany({
    where: {
      type: "export",
      userId: { in: [...new Set(live.map((row) => row.userId))] },
      createdAt: { gte: since },
      inputJson: { contains: "\"mcpRootJobId\":" },
      OR: live.map((row) => ({ inputJson: { contains: `"sourceJobId":${JSON.stringify(row.id)}` } })),
    },
    take: RERENDER_RECOVERY_EXPORT_SCAN,
    select: { userId: true, inputJson: true },
  });
  const covered = new Set(exports.flatMap((row) => {
    const input = jobInput(row.inputJson);
    return typeof input?.mcpRootJobId === "string" ? [`${row.userId}\n${String(input.sourceJobId ?? "")}`] : [];
  }));
  const missing = live.filter((row) => !covered.has(`${row.userId}\n${row.id}`));

  const recovered: string[] = [];
  for (const [attempt, rerender] of missing.entries()) {
    if (attempt === RERENDER_RECOVERY_BATCH) {
      // Batch spent: the next sweep resumes right after the last hop attempted.
      const previous = missing[attempt - 1];
      if (previous.finishedAt) recoveryCursor = { finishedAt: previous.finishedAt, id: previous.id };
      break;
    }
    const result = await continueMcpRerenderChainSafely({ userId: rerender.userId, rerenderJobId: rerender.id });
    if (result?.kind === "enqueued" || result?.kind === "refused") recovered.push(rerender.id);
  }
  return recovered;
}
