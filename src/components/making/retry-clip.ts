/**
 * "ลองอีกครั้ง" on a clip that failed: the same project, asked for once more. No React.
 *
 * The rules of `start-clip.ts` hold here too: one key until there is an answer. Here the key is made from the clip
 * that failed, so it need not be remembered: after a lost answer, a reload, in another tab or with two presses at
 * once, the server gets the same key and makes one clip. When that one fails, its own page has its own key.
 */
import { refusalOf, requestOfDraft, send, sendJob, type StartResult } from "@/components/create/start-clip";
import { setPictures, type CreatePageData, type CreateReceipt, type CreateRefusal } from "@/lib/create-page";
import { fetchMe } from "@/lib/use-me";

export type RetryResult =
  | Exclude<StartResult, { kind: "costs_more" }>
  /** Nothing was sent. `balance` = the credits there are. */
  | { kind: "costs_more"; count: CreateReceipt; balance: number }
  /** The length of this clip is that of a file: the editor counts it and asks there. */
  | { kind: "editor" };

const WAIT_MS = 30_000;

type StoredProject = {
  draft: Record<string, unknown> | null;
  draftRevision: number;
  activeJobId: string | null;
  hasPersistedVisualPin: boolean;
};

/** A clip read from its words alone: its minutes and pictures can be counted here. */
export function madeFromScript(draft: Record<string, unknown> | null): boolean {
  return Boolean(draft && (draft.mode ?? "script") === "script" && draft.brollSource !== "external"
    && typeof draft.script === "string" && draft.script.trim()
    && !(Array.isArray(draft.storyBgVideos) && draft.storyBgVideos.length > 0));
}

export async function retryClip(input: {
  jobId: string;
  projectId: string;
  /** What the person agreed to; 0 before the question. */
  agreedCredits: number;
  /** Take stock pictures instead of AI ones, and keep that in the project. */
  stock?: boolean;
}): Promise<RetryResult> {
  const { jobId, projectId } = input;
  const path = `/api/editor-projects/${encodeURIComponent(projectId)}`;
  const nothing = (refusal: CreateRefusal = {}): RetryResult => ({ kind: "refused", refusal });

  const [stored, page, me] = await Promise.all([
    send("GET", path, null, WAIT_MS), send("GET", "/api/create-page", null, WAIT_MS), fetchMe(),
  ]);
  if (!stored?.ok) return nothing(refusalOf(stored));
  const project = (stored.body as { project: StoredProject }).project;
  // A newer clip of this project is there already.
  if (project.activeJobId && project.activeJobId !== jobId) {
    return { kind: "started", jobId: project.activeJobId, projectId, notices: [] };
  }
  if (!madeFromScript(project.draft)) return { kind: "editor" };
  if (!page?.ok || !me) return nothing(refusalOf(page));
  const data = page.body as CreatePageData;

  let draft = project.draft as Record<string, unknown>;
  if (input.stock) {
    draft = { ...draft };
    // The number of AI pictures was counted for them; stock pictures follow the voice.
    if (draft.brollSource === "kie-image") draft.targetClipCount = 0;
    setPictures(draft, "stock");
    const { draftRevision } = project;
    const saved = await send("PATCH", path, JSON.stringify({ draft, draftRevision: draftRevision + 1, expectedDraftRevision: draftRevision }), WAIT_MS);
    if (!saved?.ok) return nothing();
  }

  const attempt = { id: `retry-${jobId}`, projectId, sent: null, unansweredProjectId: null };
  const { count, body } = requestOfDraft({
    attempt, draft, projectId, hasPersistedVisualPin: project.hasPersistedVisualPin, data, me,
  });
  if (count.receipt.totalEstimatedCredits > input.agreedCredits) {
    return { kind: "costs_more", count, balance: data.credits?.left ?? 0 };
  }
  const result = await sendJob(attempt, { body, request: "", projectId }, () => {});
  return result.kind === "costs_more" ? nothing() : result;
}
