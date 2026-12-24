"use client";

/**
 * To the old editor, for what Create does not do itself. It goes through `prepare`, so the script and the chosen
 * clip go along. Nothing is started there and nothing is charged.
 */
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { getTelemetrySessionId } from "@/lib/client-telemetry";
import { refusalWords } from "@/lib/create-page";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { apiErrorCode, apiErrorMessage } from "@/lib/quota-error";
import { ANSWER_WAIT_MS, readAccount, type ClipRequest } from "./start-clip";

export type Handoff = { waiting: boolean; words: string | null };
export const NO_HANDOFF: Handoff = { waiting: false, words: null };

export type OpenEditor =
  | { kind: "opened"; href: string; notices: string[] }
  | { kind: "refused"; words: string }
  /** Someone else is signed in by now. Nothing was sent. */
  | { kind: "other_account" };

const NO_ANSWER: OpenEditor = { kind: "refused", words: "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง" };

export async function openEditor(input: {
  /** "upload": the person has their own clip. */
  target: "editor" | "upload";
  accountId: string | null;
  attemptId: string;
  /** The project of an earlier press that was refused: it is filled again. */
  projectId: string | null;
  request: ClipRequest;
}): Promise<OpenEditor> {
  const { target, accountId, attemptId, projectId, request } = input;
  const me = await readAccount(true);
  if (!me) return NO_ANSWER;
  if (accountId && me.id !== accountId) return { kind: "other_account" };
  const { voice, ...rest } = request;
  let response: Response;
  let body: unknown;
  try {
    response = await authenticatedFetch("/api/create-page/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        attemptId, target, ...rest, ...(voice ? { voice } : {}), ...(projectId ? { projectId } : {}),
        telemetrySession: getTelemetrySessionId(),
      }),
      signal: AbortSignal.timeout(ANSWER_WAIT_MS),
    });
    body = await response.json().catch(() => null);
  } catch {
    return NO_ANSWER;
  }
  const prepared = body as { projectId?: string; notices?: string[] } | null;
  if (response.ok && prepared?.projectId) {
    return { kind: "opened", href: `/video-editor?projectId=${encodeURIComponent(prepared.projectId)}`, notices: prepared.notices ?? [] };
  }
  const message = customerApiErrorMessage({ message: apiErrorMessage(body, "") }, "") || undefined;
  return { kind: "refused", words: refusalWords({ error: apiErrorCode(body) ?? undefined, message }).filter(Boolean).join(" ") };
}

/** In the sheet that asked for it. */
export function EditorStatus({ handoff }: { handoff: Handoff }) {
  return <p role="status">{handoff.waiting ? "กำลังเปิดหน้าถัดไป" : handoff.words}</p>;
}
