/**
 * One press on "สร้างคลิป": the project is made (`prepare`), then the job is asked for. No React.
 *
 * The danger is a request whose answer never came: it may have started a clip. So an attempt keeps its key until
 * every job request that was sent under it has had an answer, and the server can then never make two clips of it.
 * It is kept for the next page from the press on: a page that was left goes on and sends its job, and the page after it
 * must not start the same clip under another key.
 * - nothing changed since: the same body goes out again, with the same key;
 * - something changed: a new project (the earlier `projectId` is left out, so a late first request cannot mix two
 *   clips) under the same key. When the server says the key is taken, the first request did start: that clip opens;
 * - the same goes for `prepare`: one that names a project and has no answer may still write in it, so from then on this
 *   attempt names none;
 * - a definite refusal leaves no job behind. Only when nothing is unanswered does the next press get a new key.
 *
 * The page may be old by the time of the press: another tab can have used the last minute. So every press counts with
 * the numbers that the server has just read, also when it sends an earlier request again, and stops when the clip would
 * cost more credits than the person agreed to.
 */
import {
  buildCreateJobBody,
  createJobInputFromDraft,
  storedVoiceSpeed,
  type CreateTile,
} from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import { PRESET_WEIGHTS } from "@/app/(dashboard)/video-editor/_v2/mix-presets";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { getTelemetrySessionId } from "@/lib/client-telemetry";
import {
  CREATE_PICTURES,
  createReceipt,
  withNumbers,
  type CreateAdjust,
  type CreateNumbers,
  type CreatePageData,
  type CreatePictures,
  type CreateReceipt,
  type CreateRefusal,
  type CreateTileData,
} from "@/lib/create-page";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { apiErrorCode, apiErrorMessage } from "@/lib/quota-error";
import { askMe, fetchMe, resolveBrandVisualClientAccess, type MeData } from "@/lib/use-me";

/** What the person has on the page. */
export type ClipRequest = {
  tileId: CreateTile;
  script: string;
  scriptFromAi: boolean;
  /** A Gemini voice, or "account"; null = the voice of the chosen clip. */
  voice: string | null;
  adjust: CreateAdjust;
};

/** What a clip costs depends on these and on its words. */
type ClipFacts = Pick<CreateTileData, "pictures" | "pictureCount" | "voiceSpeed">;

type JobRequest = {
  body: string;
  /** What the person had on the page, as JSON. */
  request: string;
  projectId: string;
  facts: ClipFacts;
  /** The credits the person agreed to. */
  credits: number;
};

export type Attempt = {
  id: string;
  /** The project of an earlier press that was refused: it is filled again. */
  projectId: string | null;
  /** The last job request, when no answer came. It is sent again exactly as it was. */
  sent: JobRequest | null;
  /** Under this key a clip may still start: a job request has had no answer, or a page that was left is about to send
   *  one. No project is named then, because that request may still be on its way to it. */
  unanswered: boolean;
  /** What the press under way asks for, as JSON, until `sent` says it; null when a clip of other words may start too. */
  pressed: string | null;
};

export function newAttempt(projectId: string | null = null): Attempt {
  return { id: crypto.randomUUID(), projectId, sent: null, unanswered: false, pressed: null };
}

export type StartResult =
  /** `request`: what the clip was made of, as JSON; null when that is not known any more. */
  | { kind: "started"; jobId: string; projectId: string | null; notices: string[]; request: string | null }
  | { kind: "refused"; refusal: CreateRefusal }
  /** The clip would cost more credits than the person agreed to. Nothing was sent. */
  | { kind: "costs_more"; count: CreateReceipt }
  /** Someone else is signed in by now. Nothing was sent. */
  | { kind: "other_account" };

/** Also for reading the page and the account. */
export const ANSWER_WAIT_MS = 30_000;
const JOB_WAIT_MS = 60_000;

/** Who is signed in; null = no answer in time. `now`: only what the server says at this moment, never the last known account. */
export function readAccount(now: boolean): Promise<MeData | null> {
  const signal = AbortSignal.timeout(ANSWER_WAIT_MS);
  return Promise.race([
    now ? askMe() : fetchMe(),
    new Promise<null>((resolve) => signal.addEventListener("abort", () => resolve(null))),
  ]);
}

type Answer = { status: number; ok: boolean; body: unknown };

/** null = no answer: the net was cut, or it took too long. */
export async function post(path: string, body: string, waitMs: number): Promise<Answer | null> {
  try {
    const response = await authenticatedFetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(waitMs),
    });
    return { status: response.status, ok: response.ok, body: await response.json().catch(() => null) };
  } catch {
    return null;
  }
}

function text(body: unknown, field: string): string | null {
  const value = body && typeof body === "object" ? (body as Record<string, unknown>)[field] : null;
  return typeof value === "string" && value ? value : null;
}

/** Only words made for the person get through. */
export function refusalOf(answer: Answer | null): CreateRefusal {
  if (!answer) return {};
  return {
    error: apiErrorCode(answer.body) ?? undefined,
    message: customerApiErrorMessage({ message: apiErrorMessage(answer.body, "") }, "") || undefined,
  };
}

function prepare(body: Record<string, unknown>): Promise<Answer | null> {
  return post("/api/create-page/prepare", JSON.stringify(body), ANSWER_WAIT_MS);
}

function numbersOf(answer: Answer): CreateNumbers | null {
  const { minutes, credits, aiImages } = (answer.body ?? {}) as Partial<CreateNumbers>;
  return minutes && aiImages ? { minutes, credits: credits ?? null, aiImages } : null;
}

/** The clip that `prepare` says this attempt has already started. */
function clipOf(answer: Answer, { sent, pressed }: Attempt): StartResult | null {
  const jobId = text(answer.body, "jobId");
  if (!jobId) return null;
  const projectId = text(answer.body, "projectId");
  return { kind: "started", jobId, projectId, notices: [], request: sent?.projectId === projectId ? sent.request : pressed };
}

/** The clip of an attempt whose job request had no answer: null when none has started (or no answer again). */
export async function startedClip(attempt: Attempt): Promise<StartResult | null> {
  const answer = await prepare({ attemptId: attempt.id, lookupOnly: true });
  return answer?.ok ? clipOf(answer, attempt) : null;
}

export function picturesOfDraft(draft: Record<string, unknown>, isAdmin: boolean): CreatePictures {
  if (draft.motionThemeId) return CREATE_PICTURES.drawn;
  if (draft.brollSource === "kie-image") return CREATE_PICTURES.ai;
  if (draft.brollSource !== "automix") return CREATE_PICTURES.stock;
  return draft.mixPreset === "full" && !isAdmin
    ? { source: "automix", weights: PRESET_WEIGHTS.full }
    : CREATE_PICTURES.mix;
}

/** What the clip of this draft costs is counted from the draft, not from what the page asked for. */
function factsOfDraft(draft: Record<string, unknown>, isAdmin: boolean): ClipFacts {
  return {
    pictures: picturesOfDraft(draft, isAdmin),
    pictureCount: typeof draft.targetClipCount === "number" && draft.targetClipCount > 0 ? draft.targetClipCount : null,
    voiceSpeed: storedVoiceSpeed(draft.ttsSpeed),
  };
}

/** The job request for the project that `prepare` has just made; null when that answer has no project. */
function jobRequestOf(prepared: unknown, input: { attempt: Attempt; request: string; agreed: { minutes: number; credits: number }; me: MeData }): JobRequest | null {
  const { attempt, request, agreed, me } = input;
  const { projectId, draft, hasPersistedVisualPin } = prepared as {
    projectId?: string; draft?: Record<string, unknown>; hasPersistedVisualPin?: boolean;
  };
  if (!projectId || !draft) return null;
  const isAdmin = me.role === "ADMIN" && me.internalAiTester === true;
  const body = JSON.stringify(buildCreateJobBody(createJobInputFromDraft(draft, {
    idempotencyKey: `create-${attempt.id}`,
    confirmedMeteredMinutes: agreed.minutes,
    projectId,
    hasPersistedVisualPin: hasPersistedVisualPin === true,
    brandVisualAllowed: resolveBrandVisualClientAccess(me),
    isAdmin,
  })));
  return { body, request, projectId, facts: factsOfDraft(draft, isAdmin), credits: agreed.credits };
}

export async function startClip(input: {
  attempt: Attempt;
  /** Whose page this is; null when that was never known. */
  accountId: string | null;
  request: ClipRequest;
  data: CreatePageData;
  /** What the person saw and agreed to. For a request that is sent again: `attempt.sent.credits`. */
  agreed: { minutes: number; credits: number };
  /** Called at the press, before a job request goes out and after its answer: a reload or another page loses nothing. */
  keep: (attempt: Attempt) => void;
  /** Called with the numbers of now as soon as they are read. */
  learn: (numbers: CreateNumbers) => void;
}): Promise<StartResult> {
  const { attempt, request, agreed, keep } = input;
  const wanted = JSON.stringify(request);
  /** No job request went out: the attempt is what it was before this press. */
  const stop = (result: StartResult, now = attempt): StartResult => {
    keep(now);
    return result;
  };

  // From here on a clip may start, whatever happens to this page.
  keep({ ...attempt, unanswered: true, pressed: attempt.unanswered && attempt.pressed !== wanted ? null : wanted });
  const me = await readAccount(true);
  if (!me) return stop({ kind: "refused", refusal: {} });
  if (input.accountId && me.id !== input.accountId) return stop({ kind: "other_account" });

  // The same request once more needs no new project, only what is true now: did it start, and what would it cost.
  const again = attempt.sent?.request === wanted ? attempt.sent : null;
  const ready = await prepare(again ? { attemptId: attempt.id, lookupOnly: true } : {
    attemptId: attempt.id,
    target: "job",
    tileId: request.tileId,
    script: request.script,
    scriptFromAi: request.scriptFromAi,
    ...(request.voice ? { voice: request.voice } : {}),
    adjust: request.adjust,
    ...(attempt.projectId && !attempt.unanswered ? { projectId: attempt.projectId } : {}),
    telemetrySession: getTelemetrySessionId(),
  });
  if (!ready?.ok) {
    const refused: StartResult = { kind: "refused", refusal: refusalOf(ready) };
    if (!ready || ready.status >= 500) return stop(refused, { ...attempt, projectId: null });
    return stop(refused, apiErrorCode(ready.body) === "attempt_used_up" && !attempt.unanswered ? newAttempt() : attempt);
  }
  const clip = clipOf(ready, attempt);
  if (clip) return clip;
  const numbers = numbersOf(ready);
  if (!numbers) return stop({ kind: "refused", refusal: {} });
  input.learn(numbers);

  const sent = again ? { ...again, credits: agreed.credits } : jobRequestOf(ready.body, { attempt, request: wanted, agreed, me });
  if (!sent) return stop({ kind: "refused", refusal: {} });
  const count = createReceipt({ data: withNumbers(input.data, numbers), tile: sent.facts, script: request.script, adjust: {} });
  if (numbers.credits && count.receipt.totalEstimatedCredits > agreed.credits) return stop({ kind: "costs_more", count });

  const { projectId } = sent;
  const { notices } = ready.body as { notices?: string[] };
  const pending: Attempt = { ...attempt, sent, unanswered: true, pressed: null };
  keep(pending);

  const answer = await post("/api/videos/jobs", sent.body, JOB_WAIT_MS);
  const jobId = answer?.ok ? text(answer.body, "jobId") : null;
  if (jobId) return { kind: "started", jobId, projectId, notices: notices ?? [], request: wanted };
  const refused: StartResult = { kind: "refused", refusal: refusalOf(answer) };
  if (!answer || answer.ok || answer.status >= 500 || answer.status === 429 || answer.status === 408) return refused;
  if (apiErrorCode(answer.body) === "idempotency_conflict") return await startedClip(pending) ?? { kind: "refused", refusal: {} };

  // A definite no: this request left no job behind. An earlier one may still have.
  keep(attempt.unanswered ? { ...pending, sent: null } : newAttempt(projectId));
  return refused;
}
