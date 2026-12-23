/**
 * "ลองอีกครั้ง" on a clip that failed: the same project, asked for once more. No React.
 *
 * The rules of `start-clip.ts` hold here too: one key until there is an answer. Here the key is made from the clip
 * that failed, so it need not be remembered: after a lost answer, a reload, in another tab or with two presses at
 * once, the server gets the same key and makes one clip. When that one fails, its own page has its own key.
 */
import { buildCreateJobBody, createJobInputFromDraft, storedVoiceSpeed } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import { picturesOfDraft, post, refusalOf, startedClip } from "@/components/create/start-clip";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { createReceipt, setPictures, type CreatePageData, type CreateReceipt, type CreateRefusal } from "@/lib/create-page";
import { apiErrorCode, QUOTA_EXCEEDED_CODE } from "@/lib/quota-error";
import { fetchMe, resolveBrandVisualClientAccess } from "@/lib/use-me";
import { failedAgoMs, isComingBack, type WaitJob } from "@/lib/wait-view";

export type RetryResult =
  | { kind: "started"; jobId: string }
  | { kind: "refused"; refusal: CreateRefusal }
  /** Nothing was sent. `balance` = the credits there are. */
  | { kind: "costs_more"; count: CreateReceipt; balance: number }
  /** It could not be paid, and the time or the pictures of the clip that failed are still on their way back. */
  | { kind: "returning" }
  /** The length of this clip is that of a file, or it has a presenter: the editor counts it and asks there. */
  | { kind: "editor" };

const READ_WAIT_MS = 30_000;
const JOB_WAIT_MS = 60_000;
/** The server's words for "there is not enough left". */
const UNPAID: readonly string[] = [QUOTA_EXCEEDED_CODE, "trial_allowance_exhausted"];

/** null = no answer. Never one that the browser kept: what it says about minutes and credits is counted. */
async function ask(method: "GET" | "PATCH", path: string, body?: unknown): Promise<{ status: number; ok: boolean; body: unknown; now: number } | null> {
  try {
    const response = await authenticatedFetch(path, {
      method,
      cache: "no-store",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(READ_WAIT_MS),
    });
    // The server's clock: the one on this computer may be wrong.
    const now = Date.parse(response.headers.get("date") ?? "") || Date.now();
    return { status: response.status, ok: response.ok, body: await response.json().catch(() => null), now };
  } catch {
    return null;
  }
}

/** Who is asking, read anew. null = no answer in time. */
function askWho(): ReturnType<typeof fetchMe> {
  return new Promise((resolve) => {
    const late = setTimeout(() => resolve(null), READ_WAIT_MS);
    void fetchMe(true).catch(() => null).then((me) => {
      clearTimeout(late);
      resolve(me);
    });
  });
}

const jobPath = (jobId: string) => `/api/videos/jobs/${encodeURIComponent(jobId)}`;

/** Was this other clip of the project asked for later? An older one that is finished becomes the clip of the project too. null = no answer. */
export async function isNewer(otherJobId: string, createdAt: string): Promise<boolean | null> {
  const other = await ask("GET", jobPath(otherJobId));
  if (other?.status === 404) return false;
  return other?.ok ? Date.parse((other.body as WaitJob).createdAt) > Date.parse(createdAt) : null;
}

/** Is what this clip took still on its way back? Asked anew: the page may have heard of it some time ago. */
async function comesBack(jobId: string): Promise<boolean> {
  const answer = await ask("GET", jobPath(jobId));
  if (!answer?.ok) return false;
  const job = answer.body as WaitJob;
  return isComingBack(job, failedAgoMs(job, answer.now, Infinity));
}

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

/** An AI presenter is paid with the person's own credits at another service: the editor says so first. */
export function hasPresenter(draft: Record<string, unknown> | null): boolean {
  return draft?.useAvatar === true && Boolean(draft.avatarId);
}

export async function retryClip(input: {
  jobId: string;
  /** When this clip was asked for. */
  createdAt: string;
  projectId: string;
  /** What the person agreed to; 0 before the question. */
  agreedCredits: number;
  /** Take stock pictures instead of AI ones, and keep that in the project. */
  stock?: boolean;
}): Promise<RetryResult> {
  const { jobId, projectId } = input;
  const path = `/api/editor-projects/${encodeURIComponent(projectId)}`;
  const nothing = (refusal: CreateRefusal = {}): RetryResult => ({ kind: "refused", refusal });

  // Read at each press, also at the one after a lost answer: minutes, credits and AI pictures may have changed.
  const [stored, page, me] = await Promise.all([ask("GET", path), ask("GET", "/api/create-page"), askWho()]);
  if (!stored?.ok) return nothing(refusalOf(stored));
  const project = (stored.body as { project: StoredProject }).project;
  if (project.activeJobId && project.activeJobId !== jobId) {
    const newer = await isNewer(project.activeJobId, input.createdAt);
    if (newer === null) return nothing();
    // A newer clip of this project is there already.
    if (newer) return { kind: "started", jobId: project.activeJobId };
  }
  if (!madeFromScript(project.draft) || hasPresenter(project.draft)) return { kind: "editor" };
  if (!page?.ok || !me) return nothing(refusalOf(page));
  const data = page.body as CreatePageData;

  let draft = project.draft as Record<string, unknown>;
  if (input.stock) {
    draft = { ...draft };
    // The number of AI pictures was counted for them; stock pictures follow the voice.
    if (draft.brollSource === "kie-image") draft.targetClipCount = 0;
    setPictures(draft, "stock");
    const { draftRevision } = project;
    // Refused when the project was changed since it was read: nothing a person wrote is lost.
    const saved = await ask("PATCH", path, { draft, draftRevision: draftRevision + 1, expectedDraftRevision: draftRevision });
    if (!saved?.ok) return nothing();
  }

  const isAdmin = me.role === "ADMIN" && me.internalAiTester === true;
  const count = createReceipt({
    data,
    tile: {
      pictures: picturesOfDraft(draft, isAdmin),
      pictureCount: typeof draft.targetClipCount === "number" && draft.targetClipCount > 0 ? draft.targetClipCount : null,
      voiceSpeed: storedVoiceSpeed(draft.ttsSpeed),
    },
    script: draft.script as string,
    adjust: {},
  });
  // Without credits there is nothing to ask about: the server says no by itself.
  const total = count.receipt.totalEstimatedCredits;
  if (data.credits && total > input.agreedCredits) {
    if (total > data.credits.left && await comesBack(jobId)) return { kind: "returning" };
    return { kind: "costs_more", count, balance: data.credits.left };
  }

  const attempt = { id: `retry-${jobId}`, projectId, sent: null, unansweredProjectId: projectId };
  const answer = await post("/api/videos/jobs", JSON.stringify(buildCreateJobBody(createJobInputFromDraft(draft, {
    idempotencyKey: `create-${attempt.id}`,
    confirmedMeteredMinutes: count.receipt.estMinutes,
    projectId,
    hasPersistedVisualPin: project.hasPersistedVisualPin,
    brandVisualAllowed: resolveBrandVisualClientAccess(me),
    isAdmin,
  }))), JOB_WAIT_MS);
  const started = answer?.ok ? (answer.body as { jobId?: unknown } | null)?.jobId : null;
  if (typeof started === "string" && started) return { kind: "started", jobId: started };
  // The key is taken by a request with other contents: an earlier press did start a clip.
  if (answer && apiErrorCode(answer.body) === "idempotency_conflict") {
    const earlier = await startedClip(attempt);
    return earlier?.kind === "started" ? { kind: "started", jobId: earlier.jobId } : nothing();
  }
  const refusal = refusalOf(answer);
  if (refusal.error && UNPAID.includes(refusal.error) && await comesBack(jobId)) return { kind: "returning" };
  return nothing(refusal);
}
