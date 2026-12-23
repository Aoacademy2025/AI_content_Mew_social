import { prisma } from "@/lib/prisma";
import { withTransientSqliteRetry } from "@/lib/sqlite-retry";
import { normalizeEditorExportDraft, type EditorExportDraft } from "@/lib/editor-export-snapshot";
import { MAX_EDITOR_PROJECT_DRAFT_BYTES } from "@/lib/editor-projects";
import { resolveMcpChain } from "@/lib/mcp/chain-export";
import {
  parsePendingEditDraft,
  savePendingEditDraft,
  type PendingEditDraft,
} from "@/lib/mcp/pending-edit-draft";
import { parseVideoJobOutput } from "@/lib/mcp/video-job";
import { VIDEO_JOB_INFLIGHT_STATUSES } from "@/lib/mcp/video-job-status";
import { effectiveSfxMode, isSfxMode } from "@/lib/transition-sfx";
import type { V2SubConfig } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";

/**
 * The web editor as a second writer of the Pending Edit Draft (ADR 0064 amendment, 2026-12-23).
 *
 * It owns five fields only: captions, card colours, subtitle style, card length and tail hold.
 * Over an agent's draft it replaces those five and nothing else; with no draft for the current
 * base it creates a `webOnly` one. Every write is a compare-and-swap on `pendingEditRevision`,
 * so a save never lands on top of an edit the browser has not seen.
 */

export const WEB_SUBTITLE_DRAFT_MAX_BYTES = 256 * 1024;

export type SaveWebSubtitleDraftError =
  | "disabled"
  | "invalid_draft"
  | "draft_too_large"
  | "not_found"
  | "base_changed"
  | "render_in_flight"
  | "draft_elsewhere"
  | "stale_revision";

export type SaveWebSubtitleDraftResult =
  | { ok: true; revision: number; webOnly: boolean }
  | { ok: false; status: 400 | 404 | 409 | 413 | 503; error: SaveWebSubtitleDraftError };

function refuse(
  status: 400 | 404 | 409 | 413 | 503,
  error: SaveWebSubtitleDraftError,
): SaveWebSubtitleDraftResult {
  return { ok: false, status, error };
}

type SubtitleFields = Pick<
  PendingEditDraft,
  "captions" | "captionOverrides" | "subtitleConfig" | "cardLen" | "tailHoldMs"
>;

function subtitleFields(draft: EditorExportDraft | PendingEditDraft): SubtitleFields {
  return {
    captions: draft.captions,
    captionOverrides: draft.captionOverrides,
    subtitleConfig: draft.subtitleConfig as V2SubConfig,
    cardLen: draft.cardLen,
    tailHoldMs: draft.tailHoldMs ?? 0,
  };
}

type ParsedInput = { baseJobId: string; expectedRevision: number | null; fields: SubtitleFields };

function parseInput(value: unknown): ParsedInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const { baseJobId, expectedRevision } = input;
  if (typeof baseJobId !== "string" || !baseJobId || baseJobId.length > 128) return null;
  if (expectedRevision !== null
    && !(typeof expectedRevision === "number" && Number.isInteger(expectedRevision) && expectedRevision >= 0)) return null;
  if (typeof input.tailHoldMs !== "number") return null;
  const draft = normalizeEditorExportDraft({
    version: 1,
    captions: input.captions,
    originalCaptions: [],
    subtitleConfig: input.subtitleConfig,
    cardLen: input.cardLen,
    captionOverrides: input.captionOverrides,
    tailHoldMs: input.tailHoldMs,
  });
  return draft ? { baseJobId, expectedRevision, fields: subtitleFields(draft) } : null;
}

/** A B-roll re-render of this project that has not ended. When it finishes it moves the draft to
 *  its own output by compare-and-swap, so a save landing meanwhile would make it fail. */
async function brollRerenderInFlight(userId: string, projectId: string): Promise<boolean> {
  const jobs = await prisma.videoJob.findMany({
    where: { userId, projectId, type: "create", status: { in: [...VIDEO_JOB_INFLIGHT_STATUSES] } },
    select: { inputJson: true },
  });
  return jobs.some((job) => {
    try {
      return (JSON.parse(job.inputJson) as { mode?: unknown } | null)?.mode === "broll-rerender";
    } catch {
      return false;
    }
  });
}

export async function saveWebSubtitleDraft(
  userId: string,
  projectId: string,
  body: unknown,
): Promise<SaveWebSubtitleDraftResult> {
  // Off switch: the editor then keeps subtitle drafts in the browser only, as before.
  if (process.env.EDITOR_SUBTITLE_SERVER_SAVE === "0") return refuse(503, "disabled");
  const input = parseInput(body);
  if (!input) return refuse(400, "invalid_draft");
  const { baseJobId, expectedRevision, fields } = input;

  // Twice: a save that lost the compare-and-swap looks again, so it is answered by what is stored
  // now (often its own earlier attempt).
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const project = await prisma.editorProject.findFirst({
      where: { id: projectId, userId, status: { not: "archived" } },
      select: { activeJobId: true, pendingEditJson: true, pendingEditRevision: true },
    });
    if (!project) return refuse(404, "not_found");
    if (project.activeJobId !== baseJobId) return refuse(409, "base_changed");
    const base = await prisma.videoJob.findFirst({
      where: { id: baseJobId, userId, projectId, status: "done" },
      select: { outputJson: true },
    });
    const preview = parseVideoJobOutput(base?.outputJson ?? null)?.preview;
    if (!preview || !Array.isArray(preview.captions)) return refuse(409, "base_changed");

    const stored = parsePendingEditDraft(project.pendingEditJson);
    const live = stored?.baseJobId === baseJobId ? stored : null;
    // Nothing to write. Over an agent's draft only when this page knows its latest revision:
    // the agent may have changed something other than the subtitles, which the page must load.
    if (live && (live.webOnly || expectedRevision === project.pendingEditRevision)
      && JSON.stringify(subtitleFields(live)) === JSON.stringify(fields)) {
      return { ok: true, revision: project.pendingEditRevision, webOnly: live.webOnly === true };
    }
    if (await brollRerenderInFlight(userId, projectId)) return refuse(409, "render_in_flight");
    if (stored && !live && !stored.webOnly) return refuse(409, "draft_elsewhere");
    if (live && expectedRevision !== project.pendingEditRevision) return refuse(409, "stale_revision");

    let next: PendingEditDraft;
    if (live) {
      next = { ...live, ...fields };
    } else {
      const chain = await resolveMcpChain(userId, baseJobId);
      next = {
        version: 1,
        rootJobId: chain?.kind === "held" ? chain.root.id : baseJobId,
        baseJobId,
        originalCaptions: preview.captions,
        ...fields,
        windowEdits: [],
        webOnly: true,
      };
    }
    // Sound effects live twice: the web exports `subtitleConfig.sfxMode`, an agent's export the
    // draft's own `sfxMode` (absent = the render's). Follow the web only when it changed the
    // setting, by the rule of the MCP edit tools, so an agent's choice is not undone by typing.
    const baseSfx = (preview.config as { sfxMode?: unknown } | undefined)?.sfxMode;
    const previousSfx = live ? live.subtitleConfig.sfxMode ?? (isSfxMode(baseSfx) ? baseSfx : undefined) : undefined;
    const sfxMode = fields.subtitleConfig.sfxMode;
    if (sfxMode !== undefined && sfxMode !== previousSfx) {
      if (sfxMode === effectiveSfxMode(baseSfx)) delete next.sfxMode;
      else next.sfxMode = sfxMode;
    }

    const json = JSON.stringify(next);
    if (Buffer.byteLength(json, "utf8") > MAX_EDITOR_PROJECT_DRAFT_BYTES) return refuse(413, "draft_too_large");
    // Never report "saved" for a draft no reader would accept back.
    if (!parsePendingEditDraft(json)) return refuse(400, "invalid_draft");
    if (await withTransientSqliteRetry(() => savePendingEditDraft(userId, projectId, project.pendingEditRevision, next))) {
      return { ok: true, revision: project.pendingEditRevision + 1, webOnly: next.webOnly === true };
    }
  }
  return refuse(409, "stale_revision");
}
