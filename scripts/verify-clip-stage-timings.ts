import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { aggregateClipStageTimings } from "../src/lib/render/clip-stage-timings";

test("existing aggregate coverage and privacy", () => {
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
  assert.deepEqual(report.stages.alignmentAcoustic, { samples: 1, unknown: 2, medianMs: 40, p95Ms: 40 });
  assert.deepEqual(report.stages.brollProcessing, { samples: 0, unknown: 3, medianMs: null, p95Ms: null });
  assert.deepEqual(report.stages.upload, { samples: 0, unknown: 3, medianMs: null, p95Ms: null });
  assert.equal(JSON.stringify(report).includes("mcp_a"), false, "aggregate output must contain no IDs");
});


type Input = Parameters<typeof aggregateClipStageTimings>[0];
type TimingEvent = Input["events"][number];
const run = { pipelineRunId: "mcp_synthetic", renderJobIds: ["synthetic-render"] };
const unknown = { samples: 0, unknown: 1, medianMs: null, p95Ms: null };
const measured = (ms: number) => ({ samples: 1, unknown: 0, medianMs: ms, p95Ms: ms });
const aggregate = (events: TimingEvent[], runs = [run]) => aggregateClipStageTimings({ runs, events });
const remote = (ms = 1200): TimingEvent => ({
  name: "subtitle_verification_done", source: "server", step: "captions", value: ms,
  properties: JSON.stringify({ pipelineRunId: run.pipelineRunId, jobId: "synthetic", provider: "gemini", durationMs: ms }),
});
const acoustic = (ms = 400): TimingEvent => ({
  name: "subtitle_acoustic_done", source: "server", step: "captions", value: ms,
  properties: JSON.stringify({ jobId: "synthetic" }),
});
const queue = (name: "render_server_started" | "render_server_done", ms: unknown = 30): TimingEvent => ({
  name, source: "server", durationMs: name === "render_server_done" ? 600 : undefined,
  properties: { jobId: "synthetic-render", renderQueueWaitMs: ms },
});

for (const [label, events, remoteMs, acousticMs] of [
  ["remote only", [remote()], 1200, null],
  ["acoustic only", [acoustic()], null, 400],
  ["concurrent remote and acoustic", [remote(), acoustic()], 1200, 400],
  ["explicit zero in both sources", [remote(0), acoustic(0)], 0, 0],
] as const) {
  test(`alignment: ${label}`, () => {
    const report = aggregate([...events]);
    assert.deepEqual(report.stages.alignmentRemote, remoteMs === null ? unknown : measured(remoteMs));
    assert.deepEqual(report.stages.alignmentAcoustic, acousticMs === null ? unknown : measured(acousticMs));
    assert.equal("alignment" in report.stages, false, "no combined alignment duration can be inferred");
    assert.match(report.note, /concurrent/);
  });
}

for (const [stage, event] of [["alignmentRemote", remote()], ["alignmentAcoustic", acoustic()]] as const) {
  for (const value of [-1, NaN, Infinity, "1200", null, undefined]) {
    test(`${stage}: malformed duration ${String(value)}`, () => {
      const p = JSON.parse(event.properties as string);
      delete p.durationMs;
      assert.deepEqual(aggregate([{ ...event, value: value as number, properties: p }]).stages[stage], unknown);
    });
  }
  for (const properties of ["{bad-json", "[]", "null", { pipelineRunId: "unlinked", jobId: "other" },
    { pipelineRunId: "unlinked", jobId: "synthetic" }, { pipelineRunId: run.pipelineRunId, jobId: "other" }]) {
    test(`${stage}: malformed or conflicting linkage ${JSON.stringify(properties)}`, () => {
      assert.deepEqual(aggregate([{ ...event, properties }]).stages[stage], unknown);
    });
  }
  test(`${stage}: duplicate observations stay unknown`, () => {
    assert.deepEqual(aggregate([event, event]).stages[stage], unknown);
    assert.deepEqual(aggregate([event, { ...event, value: 9999 }]).stages[stage], unknown);
  });
  test(`${stage}: client observations are excluded`, () => {
    assert.deepEqual(aggregate([{ ...event, source: "client" }]).stages[stage], unknown);
  });
  test(`${stage}: conflicting duration fields stay unknown`, () => {
    assert.deepEqual(aggregate([{ ...event, durationMs: 9999 }]).stages[stage], unknown);
  });
}

test("persisted nullable telemetry columns preserve available alignment measurements", () => {
  assert.deepEqual(aggregate([{ ...remote(), durationMs: null }]).stages.alignmentRemote, measured(1200));
  assert.deepEqual(aggregate([{ ...acoustic(), durationMs: null }]).stages.alignmentAcoustic, measured(400));
  assert.deepEqual(aggregate([{ ...remote(0), value: null, durationMs: null }]).stages.alignmentRemote, measured(0));
});

test("remote properties-only duration and acoustic duration fallback preserve zero", () => {
  assert.deepEqual(aggregate([{ ...remote(0), value: undefined }]).stages.alignmentRemote, measured(0));
  assert.deepEqual(aggregate([{ ...acoustic(), value: undefined, durationMs: 0 }]).stages.alignmentAcoustic, measured(0));
});

test("ambiguous remote does not discard independent acoustic evidence", () => {
  const report = aggregate([remote(), remote(), acoustic()]);
  assert.deepEqual(report.stages.alignmentRemote, unknown);
  assert.deepEqual(report.stages.alignmentAcoustic, measured(400));
});

for (const [label, events, expected] of [
  ["start only", [queue("render_server_started")], measured(30)],
  ["completion only", [{ ...queue("render_server_done"), properties: JSON.stringify(queue("render_server_done").properties) }], measured(30)],
  ["matching start and completion", [queue("render_server_started"), queue("render_server_done")], measured(30)],
  ["conflicting start and completion", [queue("render_server_started", 30), queue("render_server_done", 31)], unknown],
  ["zero start", [queue("render_server_started", 0)], measured(0)],
  ["zero completion", [queue("render_server_done", 0)], measured(0)],
  ["matching zero", [queue("render_server_started", 0), queue("render_server_done", 0)], measured(0)],
  ["conflicting zero", [queue("render_server_started", 0), queue("render_server_done", 1)], unknown],
  ["duplicate start", [queue("render_server_started"), queue("render_server_started"), queue("render_server_done")], unknown],
  ["duplicate completion", [queue("render_server_done"), queue("render_server_done")], unknown],
  ["missing start duration", [{ ...queue("render_server_started"), properties: { jobId: "synthetic-render" } }, queue("render_server_done")], measured(30)],
  ["missing completion duration", [queue("render_server_started"), { ...queue("render_server_done"), properties: { jobId: "synthetic-render" } }], measured(30)],
  ["malformed corroboration", [queue("render_server_started", "30"), queue("render_server_done")], unknown],
  ["client only", [{ ...queue("render_server_done"), source: "client" }], unknown],
  ["unlinked completion", [{ ...queue("render_server_done"), properties: { jobId: "other", renderQueueWaitMs: 30 } }], unknown],
] as const) {
  test(`queue: ${label}`, () => assert.deepEqual(aggregate([...events]).stages.queue, expected));
}
for (const value of [-1, NaN, Infinity, "30", null]) {
  test(`queue: malformed completion ${String(value)}`, () => {
    assert.deepEqual(aggregate([queue("render_server_done", value)]).stages.queue, unknown);
  });
}
test("queue/render: missing, multiple or shared job links remain ambiguous", () => {
  for (const renderJobIds of [[], ["synthetic-render", "second-render"]]) {
    const report = aggregate([queue("render_server_done")], [{ ...run, renderJobIds }]);
    assert.deepEqual(report.stages.queue, unknown);
    assert.deepEqual(report.stages.render, unknown);
  }
  const report = aggregate([queue("render_server_done")], [run, { ...run, pipelineRunId: "mcp_other" }]);
  assert.deepEqual(report.stages.queue, { ...unknown, unknown: 2 });
  assert.deepEqual(report.stages.render, { ...unknown, unknown: 2 });
});
test("completion fallback preserves one sample per deduplicated run and render duration", () => {
  const report = aggregate([queue("render_server_started"), queue("render_server_done")], [run, run]);
  assert.deepEqual(report.stages.queue, measured(30));
  assert.deepEqual(report.stages.render, measured(600));
});
test("aggregate output contains only fixed keys, numeric summaries and static policy text", () => {
  const sentinel = "PRIVATE_SYNTHETIC_SECRET";
  const report = aggregate([{ ...remote(), properties: { pipelineRunId: run.pipelineRunId, durationMs: 1200, text: sentinel, url: sentinel } },
    acoustic(), queue("render_server_done")]);
  assert.deepEqual(Object.keys(report).sort(), ["note", "runs", "stages"]);
  for (const summary of Object.values(report.stages)) {
    assert.deepEqual(Object.keys(summary).sort(), ["medianMs", "p95Ms", "samples", "unknown"]);
    assert.ok(Object.values(summary).every((value) => value === null || typeof value === "number"));
  }
  for (const privateValue of [sentinel, "mcp_synthetic", "synthetic-render", "gemini"]) {
    assert.equal(JSON.stringify(report).includes(privateValue), false);
  }
});

test("benchmark median uses both middle observations for even repetitions", () => {
  // Execute the actual summary expression without importing the media-rendering CLI.
  const source = readFileSync(new URL("./benchmark-fast-broll-stage.ts", import.meta.url), "utf8");
  const expression = source.match(/^    medianMs: (.+),$/m)?.[1];
  assert.ok(expression, "benchmark summary median expression missing");
  for (const [times, expected] of [[[100], 100], [[100, 200], 150], [[100, 101], 100.5], [[0, 100, 200], 100], [[0, 100, 200, 300], 150]] as const) {
    assert.equal(runInNewContext(expression, { times }), expected);
  }
});
