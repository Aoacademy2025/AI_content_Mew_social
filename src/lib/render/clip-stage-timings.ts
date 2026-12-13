/** Aggregate server-side clip timings from an offline, explicitly linked event snapshot. */
type Run = { pipelineRunId: string; renderJobIds: string[] };
type Event = {
  name: string;
  source?: string | null;
  step?: string | null;
  durationMs?: number | null;
  value?: number | null;
  properties?: Record<string, unknown> | string | null;
};
type Stage = "queue" | "tts" | "alignmentRemote" | "alignmentAcoustic" | "brollFetch" | "brollProcessing" | "renderRequest" | "render" | "upload";
type StageSummary = { samples: number; unknown: number; medianMs: number | null; p95Ms: number | null };
const STAGES: readonly Stage[] = ["queue", "tts", "alignmentRemote", "alignmentAcoustic", "brollFetch", "brollProcessing", "renderRequest", "render", "upload"];

function props(event: Event): Record<string, unknown> {
  if (typeof event.properties === "string") {
    try {
      const parsed: unknown = JSON.parse(event.properties);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch { return {}; }
  }
  return event.properties && typeof event.properties === "object" ? event.properties : {};
}
function validMs(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}
// Repeated fields are corroboration only when every supplied value agrees. Missing
// fields are allowed; malformed values (including null) never become measured zero.
function consistentMs(values: unknown[]): number | null {
  const supplied = values.filter((value) => value !== undefined);
  return supplied.length > 0 && supplied.every((value) => value === supplied[0]) ? validMs(supplied[0]) : null;
}
function summarize(samples: number[], total: number): StageSummary {
  const ordered = [...samples].sort((a, b) => a - b);
  return {
    samples: ordered.length,
    unknown: total - ordered.length,
    medianMs: ordered.length ? Math.round((ordered[Math.floor((ordered.length - 1) / 2)]! + ordered[Math.floor(ordered.length / 2)]!) / 2) : null,
    p95Ms: ordered.length ? ordered[Math.ceil(ordered.length * 0.95) - 1]! : null,
  };
}

export function aggregateClipStageTimings(input: { runs: Run[]; events: Event[] }): {
  runs: number;
  stages: Record<Stage, StageSummary>;
  note: string;
} {
  // The worker's renderRequest contains the server render and queue wait. Remote and
  // acoustic alignment can run concurrently inside captions; never combine their durations.
  const uniqueRuns = new Map<string, Run>();
  for (const run of input.runs) {
    if (!run.pipelineRunId) continue;
    const prior = uniqueRuns.get(run.pipelineRunId);
    uniqueRuns.set(run.pipelineRunId, {
      pipelineRunId: run.pipelineRunId,
      renderJobIds: [...new Set([...(prior?.renderJobIds ?? []), ...run.renderJobIds])],
    });
  }
  const renderOwners = new Map<string, number>();
  for (const run of uniqueRuns.values()) {
    for (const id of run.renderJobIds) renderOwners.set(id, (renderOwners.get(id) ?? 0) + 1);
  }
  const samples = Object.fromEntries(STAGES.map((stage) => [stage, [] as number[]])) as Record<Stage, number[]>;
  const serverEvents = input.events.filter((event) => event.source === "server");
  for (const run of uniqueRuns.values()) {
    const matches = (predicate: (event: Event, p: Record<string, unknown>) => boolean, measure: (event: Event, p: Record<string, unknown>) => unknown): number | null => {
      const found = serverEvents.filter((event) => predicate(event, props(event)));
      // Multiple attempts or duplicated observations cannot be attributed unambiguously.
      return found.length === 1 ? validMs(measure(found[0]!, props(found[0]!))) : null;
    };
    const worker = (step: string) => matches(
      (event, p) => event.name === "pipeline_step_done" && event.step === step && p.pipelineRunId === run.pipelineRunId,
      (event) => event.durationMs,
    );
    const tts = worker("tts");
    const brollFetch = worker("fetchStock");
    const renderRequest = worker("render");
    const alignment = (name: string) => matches(
      (event, p) => event.name === name &&
        (p.pipelineRunId === run.pipelineRunId || (typeof p.jobId === "string" && `mcp_${p.jobId}` === run.pipelineRunId)) &&
        (p.pipelineRunId === undefined || p.pipelineRunId === run.pipelineRunId) &&
        (p.jobId === undefined || (typeof p.jobId === "string" && `mcp_${p.jobId}` === run.pipelineRunId)),
      // Persisted telemetry columns are nullable; an unused column is not conflicting evidence.
      (event, p) => consistentMs([event.value ?? undefined, event.durationMs ?? undefined, p.durationMs]),
    );
    const alignmentRemote = alignment("subtitle_verification_done");
    const alignmentAcoustic = alignment("subtitle_acoustic_done");
    const onlyRenderId = run.renderJobIds.length === 1 && renderOwners.get(run.renderJobIds[0]!) === 1
      ? run.renderJobIds[0] : null;
    const queueEvents = onlyRenderId ? serverEvents.filter((event) =>
      (event.name === "render_server_started" || event.name === "render_server_done") && props(event).jobId === onlyRenderId,
    ) : [];
    // At most one start and one completion can corroborate the same queue duration.
    // Repeated event types could be retries; a missing field may fall back, a conflict may not.
    const queue = new Set(queueEvents.map((event) => event.name)).size === queueEvents.length
      ? consistentMs(queueEvents.map((event) => props(event).renderQueueWaitMs)) : null;
    const render = onlyRenderId ? matches(
      (event, p) => event.name === "render_server_done" && p.jobId === onlyRenderId,
      (event) => event.durationMs,
    ) : null;
    for (const [stage, ms] of Object.entries({ tts, alignmentRemote, alignmentAcoustic, brollFetch, renderRequest, queue, render }) as Array<[Stage, number | null]>) {
      if (ms !== null) samples[stage].push(ms);
    }
  }
  return {
    runs: uniqueRuns.size,
    stages: Object.fromEntries(STAGES.map((stage) => [stage, summarize(samples[stage], uniqueRuns.size)])) as Record<Stage, StageSummary>,
    note: "Stages are not additive: alignmentRemote (verification) and alignmentAcoustic are separate potentially concurrent attempts within captions, not combined wall time; render and queue may be within renderRequest. fetchStock can include B-roll processing; processing and upload lack standalone server timings and remain unknown.",
  };
}
