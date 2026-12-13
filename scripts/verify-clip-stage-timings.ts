import assert from "node:assert/strict";
import { aggregateClipStageTimings } from "../src/lib/render/clip-stage-timings";

const report = aggregateClipStageTimings({
  runs: [
    { pipelineRunId: "mcp_a", renderJobIds: ["r_a"] },
    { pipelineRunId: "mcp_b", renderJobIds: ["r_b"] },
    { pipelineRunId: "mcp_c", renderJobIds: [] },
    { pipelineRunId: "mcp_a", renderJobIds: ["r_a"] }, // replayed snapshot row must not double-count
  ],
  events: [
    { name: "pipeline_step_done", source: "server", step: "tts", durationMs: 120, properties: { pipelineRunId: "mcp_a" } },
    { name: "pipeline_step_done", source: "client", step: "tts", durationMs: 1, properties: { pipelineRunId: "mcp_a" } },
    { name: "pipeline_step_done", source: "server", step: "tts", durationMs: 160, properties: { pipelineRunId: "mcp_b" } },
    { name: "pipeline_step_done", source: "server", step: "fetchStock", durationMs: 240, properties: { pipelineRunId: "mcp_a" } },
    { name: "subtitle_acoustic_done", source: "server", value: 40, properties: { jobId: "a" } },
    { name: "render_server_started", source: "server", properties: { jobId: "r_a", renderQueueWaitMs: 30 } },
    { name: "render_server_done", source: "server", durationMs: 400, properties: { jobId: "r_a" } },
    { name: "render_server_done", source: "server", durationMs: 900, properties: { jobId: "r_b" } },
    { name: "render_server_done", source: "server", durationMs: 9999, properties: { jobId: "other" } },
    { name: "pipeline_step_done", source: "server", step: "tts", durationMs: 50, properties: { pipelineRunId: "mcp_c" } },
    { name: "pipeline_step_done", source: "server", step: "tts", durationMs: 70, properties: { pipelineRunId: "mcp_c" } },
  ],
});
assert.equal(report.runs, 3);
assert.deepEqual(report.stages.tts, { samples: 2, unknown: 1, medianMs: 140, p95Ms: 160 });
assert.deepEqual(report.stages.queue, { samples: 1, unknown: 2, medianMs: 30, p95Ms: 30 });
assert.deepEqual(report.stages.render, { samples: 2, unknown: 1, medianMs: 650, p95Ms: 900 });
assert.deepEqual(report.stages.brollFetch, { samples: 1, unknown: 2, medianMs: 240, p95Ms: 240 });
assert.deepEqual(report.stages.alignment, { samples: 1, unknown: 2, medianMs: 40, p95Ms: 40 });
assert.deepEqual(report.stages.brollProcessing, { samples: 0, unknown: 3, medianMs: null, p95Ms: null });
assert.deepEqual(report.stages.upload, { samples: 0, unknown: 3, medianMs: null, p95Ms: null });
assert.equal(JSON.stringify(report).includes("mcp_a"), false, "aggregate output must contain no IDs");
console.log("clip stage timing aggregation: pass");
