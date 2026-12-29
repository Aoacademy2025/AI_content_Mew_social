"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import {
  draftPictures, normalizeAgentChanges, normalizeWebPendingEdit, savedPictures, withSavedPictures, NO_PICTURES,
  type WebPendingEdit,
} from "./pending-edit-view";
import {
  createSubtitleSaveQueue,
  subtitleSaveBody,
  type SubtitleSaveQueue,
  type SubtitleSaveStatus,
} from "./subtitle-save-queue";

/** After the 1st, 2nd, ... failed read of the draft; the last one repeats. */
const DRAFT_READ_RETRY_MS = [2_000, 5_000, 15_000, 30_000] as const;

/**
 * T8 (ADR 0064, G21): standalone, narrowly-scoped load of the project's Pending Edit Draft.
 *
 * Deliberately independent of `useV2Project.ts`'s bootstrap/autosave machinery:
 * `applyServerProjectMetadata` there is called from many PATCH/create response paths that don't
 * carry a `pendingEdit` field, so wiring this state into it risks silently clearing the banner
 * after an unrelated project edit. This hook owns its own minimal `GET /api/editor-projects/:id`
 * fetch instead, re-run whenever the project or its active base job changes.
 *
 * It also owns the queue that saves the creator's own subtitle edits into that draft (ADR 0064
 * amendment). `pendingEdit` follows every save, so an editor that mounts again (desktop/mobile
 * switch, back from an export) opens with the text last saved.
 */
export function usePendingEditDraft(
  projectId: string | null | undefined,
  activeJobId: string | null | undefined,
): {
  pendingEdit: WebPendingEdit | null;
  /** The last read failed: `pendingEdit: null` then means "not known", not "no draft". */
  pendingEditUnread: boolean;
  reloadPendingEdit: () => Promise<WebPendingEdit | null>;
  subtitleSave: SubtitleSaveQueue | null;
  subtitleSaveStatus: SubtitleSaveStatus;
  /** Nothing is saved at all, and the status says nothing of it: this browser's own copy is all there is. */
  subtitleSaveOff: boolean;
  /** The server takes no splits and no deletes. */
  structureOff: boolean;
} {
  const [pendingEdit, setPendingEdit] = useState<WebPendingEdit | null>(null);
  const [failedReads, setFailedReads] = useState(0);
  const requestRef = useRef(0);

  const reloadPendingEdit = useCallback(async (): Promise<WebPendingEdit | null> => {
    if (!projectId) {
      setPendingEdit(null);
      return null;
    }
    const requestId = (requestRef.current += 1);
    try {
      const res = await authenticatedFetch(`/api/editor-projects/${projectId}`, { cache: "no-store" });
      if (!res.ok) {
        // A failed reload must drop the stale draft/revision it already held — otherwise a
        // 409 stale_revision → reload → (transient failure) → export retry would resend the
        // same now-stale revision and loop on 409 forever instead of surfacing "no draft
        // loaded" (which the next successful reload or export call can recover from cleanly).
        if (requestRef.current === requestId) {
          setPendingEdit(null);
          setFailedReads((count) => (res.status === 404 ? 0 : count + 1));
        }
        return null;
      }
      const d = await res.json();
      const next = normalizeWebPendingEdit((d as { project?: { pendingEdit?: unknown } } | null)?.project?.pendingEdit);
      // Drop a stale response that resolved after a newer request already started.
      if (requestRef.current === requestId) {
        setPendingEdit(next);
        setFailedReads(0);
      }
      return next;
    } catch {
      if (requestRef.current === requestId) {
        setPendingEdit(null);
        setFailedReads((count) => count + 1);
      }
      return null;
    }
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!projectId || !activeJobId) {
        setPendingEdit(null);
        setFailedReads(0);
        return;
      }
      void reloadPendingEdit();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [projectId, reloadPendingEdit, activeJobId]);

  // The editor shows the render's own text until the draft is known: keep asking.
  useEffect(() => {
    if (failedReads === 0) return;
    const read = () => { void reloadPendingEdit(); };
    const timer = window.setTimeout(read, DRAFT_READ_RETRY_MS[Math.min(failedReads, DRAFT_READ_RETRY_MS.length) - 1]);
    window.addEventListener("online", read);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", read);
    };
  }, [failedReads, reloadPendingEdit]);

  // Kept with its queue: the status of another project's queue reads as idle.
  const [saveState, setSaveState] = useState<{ queue: SubtitleSaveQueue; status: SubtitleSaveStatus; off: boolean; structureOff: boolean } | null>(null);
  const subtitleSave = useMemo<SubtitleSaveQueue | null>(() => {
    if (!projectId) return null;
    // eslint-disable-next-line react-hooks/refs -- these run after a request, never while rendering
    const queue: SubtitleSaveQueue = createSubtitleSaveQueue({
      transport: async (request, { keepalive }) => {
        const res = await authenticatedFetch(`/api/editor-projects/${projectId}/subtitle-draft`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: subtitleSaveBody(request),
          keepalive,
        });
        return { status: res.status, body: await res.json().catch(() => null) };
      },
      onStatus: (status, off, structureOff) => setSaveState({ queue, status, off, structureOff }),
      onSaved: ({ baseJobId, state, originalCaptions }, { revision, webOnly, ...answer }, sent) => {
        // A read that started before this save must not bring the older draft back.
        requestRef.current += 1;
        // A `webOnly` answer is the whole draft. Otherwise a read that failed is still owed.
        setFailedReads((count) => (webOnly ? 0 : count && count + 1));
        const saved = {
          captions: state.captions,
          captionOverrides: state.overrides,
          subtitleConfig: state.cfg,
          cardLen: state.cardLen,
          tailHoldMs: state.tailHoldMs,
          originalCaptions,
        };
        setPendingEdit((current) => {
          const known = current && (current.baseJobId ?? baseJobId) === baseJobId ? current.draft : null;
          const pictures = (draft: typeof known) => sent && withSavedPictures(
            draft, savedPictures(draftPictures(draft), state.pictures ?? NO_PICTURES, sent, webOnly), sent,
          );
          if (webOnly) {
            // Pictures that were not in the save are still in the draft.
            const own = known?.webOnly ? known : null;
            const { windowEdits = [], windowMedia = [], requiredWindows = [], brollTransition } = own ?? {};
            return { revision, baseJobId, draft: { ...saved, webOnly, windowEdits, windowMedia, requiredWindows, brollTransition, ...pictures(own) } };
          }
          // Over an agent's draft the save replaced these fields and nothing else.
          return current && {
            revision, baseJobId, draft: {
              ...current.draft, ...saved, ...pictures(current.draft),
              ...("agentChanges" in answer ? { agentChanges: normalizeAgentChanges(answer.agentChanges) ?? undefined } : {}),
            },
          };
        });
      },
      // No editor on screen took it over: load the newer version for the next one that opens.
      onConflict: () => { void reloadPendingEdit(); },
    });
    return queue;
  }, [projectId, reloadPendingEdit]);

  useEffect(() => {
    if (!subtitleSave) return;
    subtitleSave.open();
    const { wake, pageHide } = subtitleSave;
    window.addEventListener("online", wake);
    window.addEventListener("pagehide", pageHide);
    return () => {
      window.removeEventListener("online", wake);
      window.removeEventListener("pagehide", pageHide);
      // Another project opens: send what is left, without waiting for the typing pause.
      subtitleSave.close();
    };
  }, [subtitleSave]);

  // Media imports settle independently of the draft revision; refresh only while needed.
  useEffect(() => {
    if (!pendingEdit?.draft.windowMedia?.some(window => window.status === "pending")) return;
    const timer = setTimeout(() => { void reloadPendingEdit(); }, 3_000);
    return () => clearTimeout(timer);
  }, [pendingEdit, reloadPendingEdit]);

  const { status: subtitleSaveStatus = "idle", off: subtitleSaveOff = false, structureOff = false } = (saveState?.queue === subtitleSave && saveState) || {};
  return { pendingEdit, pendingEditUnread: failedReads > 0, reloadPendingEdit, subtitleSave, subtitleSaveStatus, subtitleSaveOff, structureOff };
}
