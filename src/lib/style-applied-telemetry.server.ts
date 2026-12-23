import "server-only";

import { recordTelemetryEventOnce } from "@/lib/telemetry";

const TELEMETRY_SESSION = /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|sess_[0-9a-z]+_[0-9a-z]+)$/i;
/** As the client event route keeps it. The pattern alone has no end. */
const MAX_TELEMETRY_SESSION_CHARS = 120;

/**
 * Counts one new project that was made with a style, for the public apply button and the Create page.
 *
 * It links only a successful new project to the browser's existing telemetry session. Project keys stay
 * server-side: a client event cannot set a database dedupe key. A failure here never stops the person.
 */
export async function recordStyleApplied(input: {
  userId: string;
  projectId: string;
  slug: string;
  /** As the browser sent it. Without a well-formed one nothing is written. */
  telemetrySession: unknown;
}): Promise<void> {
  const session = input.telemetrySession;
  if (typeof session !== "string" || session.length > MAX_TELEMETRY_SESSION_CHARS || !TELEMETRY_SESSION.test(session)) return;
  await recordTelemetryEventOnce(input.userId, `style_apply:${input.projectId}`, {
    name: "style_applied",
    source: "server",
    sessionId: session,
    status: "done",
    properties: { slug: input.slug },
  }).catch(() => null);
}
