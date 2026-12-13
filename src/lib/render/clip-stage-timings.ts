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
type Stage = "queue" | "tts" | "alignment" | "brollFetch" | "brollProcessing" | "renderRequest" | "render" | "upload";
type StageSummary = { samples: number; unknown: number; medianMs: number | null; p95Ms: number | null };
const STAGES: readonly Stage[] = ["queue", "tts", "alignment", "brollFetch", "brollProcessing", "renderRequest", "render", "upload"];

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
  // The worker's renderRequest contains the server render and queue wait. Alignment is
  // inside captions. These are diagnostic slices; summing their medians would double-count.
  const uniqueRuns = new Map<string, Run>();
  for (const run of input.runs) {
    if (!run.pipelineRunId) continue;
    const prior = uniqueRuns.get(run.pipelineRunId);
    uniqueRuns.set(run.pipelineRunId, {
      pipelineRunId: run.pipelineRunId,
      renderJobIds: [...new Set([...(prior?.renderJobIds ?? []), ...run.renderJobIds])],
    });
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
    const alignment = matches(
      (event, p) => event.name === "subtitle_acoustic_done" &&
        (p.pipelineRunId === run.pipelineRunId || `mcp_${p.jobId}` === run.pipelineRunId),
      (event) => event.value ?? event.durationMs,
    );
    const onlyRenderId = run.renderJobIds.length === 1 ? run.renderJobIds[0] : null;
    const queue = onlyRenderId ? matches(
      (event, p) => event.name === "render_server_started" && p.jobId === onlyRenderId,
      (_event, p) => p.renderQueueWaitMs,
    ) : null;
    const render = onlyRenderId ? matches(
      (event, p) => event.name === "render_server_done" && p.jobId === onlyRenderId,
      (event) => event.durationMs,
    ) : null;
    for (const [stage, ms] of Object.entries({ tts, alignment, brollFetch, renderRequest, queue, render }) as Array<[Stage, number | null]>) {
      if (ms !== null) samples[stage].push(ms);
    }
  }
  return {
    runs: uniqueRuns.size,
    stages: Object.fromEntries(STAGES.map((stage) => [stage, summarize(samples[stage], uniqueRuns.size)])) as Record<Stage, StageSummary>,
    note: "Stages are not additive: alignment is within captions; render and queue may be within renderRequest. fetchStock can include B-roll processing; processing and upload lack standalone server timings and remain unknown.",
  };
}
