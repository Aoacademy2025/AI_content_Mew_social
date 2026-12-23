/**
 * One press on "สร้างคลิป": the project is made (`prepare`), then the job is asked for. No React.
 *
 * The danger is a request whose answer never came: it may have started a clip. So an attempt keeps its key until
 * every job request that was sent under it has had an answer, and the server can then never make two clips of it:
 * - nothing changed since: the same body goes out again, with the same key;
 * - something changed: a new project (the earlier `projectId` is left out, so a late first request cannot mix two
 *   clips) under the same key. When the server says the key is taken, the first request did start: that clip opens;
 * - the same goes for `prepare`: one that names a project and has no answer may still write in it, so from then on this
 *   attempt names none;
 * - a definite refusal leaves no job behind. Only when nothing is unanswered does the next press get a new key.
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
  type CreateAdjust,
  type CreatePageData,
  type CreatePictures,
  type CreateReceipt,
  type CreateRefusal,
} from "@/lib/create-page";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { apiErrorCode, apiErrorMessage } from "@/lib/quota-error";
import { fetchMe, resolveBrandVisualClientAccess, type MeData } from "@/lib/use-me";

/** What the person has on the page. */
export type ClipRequest = {
  tileId: CreateTile;
  script: string;
  scriptFromAi: boolean;
  /** A Gemini voice, or "account"; null = the voice of the chosen clip. */
  voice: string | null;
  adjust: CreateAdjust;
};

export type Attempt = {
  id: string;
  /** The project of an earlier press that was refused: it is filled again. */
  projectId: string | null;
  /** The last job request, when no answer came. It is sent again exactly as it was. */
  sent: { body: string; request: string; projectId: string } | null;
  /** The project of the first job request without an answer; null = every request has had one. */
  unansweredProjectId: string | null;
};

export function newAttempt(projectId: string | null = null): Attempt {
  return { id: crypto.randomUUID(), projectId, sent: null, unansweredProjectId: null };
}

export type StartResult =
  | { kind: "started"; jobId: string; projectId: string | null; notices: string[] }
  | { kind: "refused"; refusal: CreateRefusal }
  /** The clip would cost more credits than the person agreed to. Nothing was sent. */
  | { kind: "costs_more"; count: CreateReceipt };

const PREPARE_WAIT_MS = 30_000;
const JOB_WAIT_MS = 60_000;

type Answer = { status: number; ok: boolean; body: unknown };

/** null = no answer: the net was cut, or it took too long. */
export async function send(method: "GET" | "POST" | "PATCH", path: string, body: string | null, waitMs: number): Promise<Answer | null> {
  try {
    const response = await authenticatedFetch(path, {
      method,
      ...(body === null ? {} : { headers: { "Content-Type": "application/json" }, body }),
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
  return send("POST", "/api/create-page/prepare", JSON.stringify(body), PREPARE_WAIT_MS);
}

/** The clip of an attempt whose job request had no answer: null when none has started (or no answer again). */
export async function startedClip(attempt: Attempt): Promise<StartResult | null> {
  const answer = await prepare({ attemptId: attempt.id, lookupOnly: true });
  const jobId = answer?.ok ? text(answer.body, "jobId") : null;
  return jobId ? { kind: "started", jobId, projectId: attempt.unansweredProjectId, notices: [] } : null;
}

function picturesOfDraft(draft: Record<string, unknown>, isAdmin: boolean): CreatePictures {
  if (draft.motionThemeId) return CREATE_PICTURES.drawn;
  if (draft.brollSource === "kie-image") return CREATE_PICTURES.ai;
  if (draft.brollSource !== "automix") return CREATE_PICTURES.stock;
  return draft.mixPreset === "full" && !isAdmin
    ? { source: "automix", weights: PRESET_WEIGHTS.full }
    : CREATE_PICTURES.mix;
}

/** The numbers of the clip that the draft really makes. */
function countDraft(data: CreatePageData, draft: Record<string, unknown>, isAdmin: boolean): CreateReceipt {
  return createReceipt({
    data,
    tile: {
      pictures: picturesOfDraft(draft, isAdmin),
      pictureCount: typeof draft.targetClipCount === "number" && draft.targetClipCount > 0 ? draft.targetClipCount : null,
      voiceSpeed: storedVoiceSpeed(draft.ttsSpeed),
    },
    script: typeof draft.script === "string" ? draft.script : "",
    adjust: {},
  });
}

/** The job request of a stored draft, and what its clip costs. */
export function requestOfDraft(input: {
  attempt: Attempt;
  draft: Record<string, unknown>;
  projectId: string;
  hasPersistedVisualPin: boolean;
  data: CreatePageData;
  me: MeData;
  /** The minutes the person saw; left out = those of the draft. */
  minutes?: number;
}): { count: CreateReceipt; body: string } {
  const { draft, me } = input;
  const isAdmin = me.role === "ADMIN" && me.internalAiTester === true;
  const count = countDraft(input.data, draft, isAdmin);
  const body = JSON.stringify(buildCreateJobBody(createJobInputFromDraft(draft, {
    idempotencyKey: `create-${input.attempt.id}`,
    confirmedMeteredMinutes: input.minutes ?? count.receipt.estMinutes,
    projectId: input.projectId,
    hasPersistedVisualPin: input.hasPersistedVisualPin,
    brandVisualAllowed: resolveBrandVisualClientAccess(me),
    isAdmin,
  })));
  return { count, body };
}

/** Sends the job request of an attempt, under the rules at the top of this file. */
export async function sendJob(
  attempt: Attempt,
  sent: NonNullable<Attempt["sent"]>,
  keep: (attempt: Attempt) => void,
  notices: string[] = [],
): Promise<StartResult> {
  const earlier = attempt.unansweredProjectId;
  // From here on a clip may have started, whatever happens to this page.
  attempt = { ...attempt, sent, unansweredProjectId: earlier ?? sent.projectId };
  keep(attempt);

  const answer = await send("POST", "/api/videos/jobs", sent.body, JOB_WAIT_MS);
  const jobId = answer?.ok ? text(answer.body, "jobId") : null;
  if (jobId) return { kind: "started", jobId, projectId: sent.projectId, notices };
  const refused: StartResult = { kind: "refused", refusal: refusalOf(answer) };
  if (!answer || answer.ok || answer.status >= 500 || answer.status === 429 || answer.status === 408) return refused;
  if (apiErrorCode(answer.body) === "idempotency_conflict") return await startedClip(attempt) ?? { kind: "refused", refusal: {} };

  // A definite no: this request left no job behind. An earlier one may still have.
  keep(earlier ? { ...attempt, sent: null } : newAttempt(sent.projectId));
  return refused;
}

export async function startClip(input: {
  attempt: Attempt;
  request: ClipRequest;
  data: CreatePageData;
  /** What the person saw and agreed to. */
  agreed: { minutes: number; credits: number };
  /** Called before a job request goes out and after its answer, so a reload in between loses nothing. */
  keep: (attempt: Attempt) => void;
}): Promise<StartResult> {
  const { attempt, request, data, agreed, keep } = input;
  const wanted = JSON.stringify(request);

  let sent = attempt.sent?.request === wanted ? attempt.sent : null;
  let notices: string[] = [];
  if (!sent) {
    const [me, answer] = await Promise.all([fetchMe(), prepare({
      attemptId: attempt.id,
      target: "job",
      tileId: request.tileId,
      script: request.script,
      scriptFromAi: request.scriptFromAi,
      ...(request.voice ? { voice: request.voice } : {}),
      adjust: request.adjust,
      ...(attempt.projectId && !attempt.unansweredProjectId ? { projectId: attempt.projectId } : {}),
      telemetrySession: getTelemetrySessionId(),
    })]);
    const refused: StartResult = { kind: "refused", refusal: refusalOf(answer) };
    if (!answer || answer.status >= 500) keep({ ...attempt, projectId: null });
    if (!answer?.ok || !me) {
      if (apiErrorCode(answer?.body) === "attempt_used_up" && !attempt.unansweredProjectId) keep(newAttempt());
      return refused;
    }
    const projectId = text(answer.body, "projectId");
    const jobId = text(answer.body, "jobId");
    if (jobId) return { kind: "started", jobId, projectId, notices };
    const { draft, notices: said, hasPersistedVisualPin } = answer.body as {
      draft?: Record<string, unknown>; notices?: string[]; hasPersistedVisualPin?: boolean;
    };
    if (!projectId || !draft) return refused;
    notices = said ?? [];

    const { count, body } = requestOfDraft({
      attempt, draft, projectId, hasPersistedVisualPin: hasPersistedVisualPin === true, data, me, minutes: agreed.minutes,
    });
    if (count.receipt.totalEstimatedCredits > agreed.credits) return { kind: "costs_more", count };
    sent = { body, request: wanted, projectId };
  }

  return sendJob(attempt, sent, keep, notices);
}
