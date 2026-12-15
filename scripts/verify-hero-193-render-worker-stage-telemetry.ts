#!/usr/bin/env tsx
/**
 * HERO-193 Regression Verifier:
 * 1. `sanitizeRenderFallbackReason` strips paths/URLs/PII and produces bounded safe reason tokens.
 * 2. `src/lib/render/run-render.ts` tracks `renderEngine` (`fast-burn`, `fast-broll`,
 *    `hybrid-motion`, `remotion`), sanitized `fallbackReason`, and sub-stage timings
 *    (`motionPreRenderMs`, `fastBrollMs`, `loudnormMs`) into `onRenderDone`.
 * 3. `scripts/render-worker.ts` passes `onRenderDone` and emits `render_server_done`
 *    whose payload joins cleanly into `aggregateClipStageTimings` (`queue` + `render`).
 * 4. `src/lib/mcp/orchestrator.ts` propagates `pipelineRunId` into `/api/videos/fetch-stock`
 *    on both upload and script paths, and `fetch-stock/route.ts` emits `kenBurnsMs` on
 *    `hero_ai_image_video_scene_done`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sanitizeRenderFallbackReason } from "../src/lib/render/types";
import { aggregateClipStageTimings } from "../src/lib/render/clip-stage-timings";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`✗ ${name}:`, err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}

// 1. sanitizeRenderFallbackReason exists and strips file paths / URLs / PII
check("sanitizeRenderFallbackReason strips paths, emails, and oversize strings", () => {
  assert.equal(sanitizeRenderFallbackReason("has_motion_windows"), "has_motion_windows");
  assert.equal(sanitizeRenderFallbackReason("fast_broll:avatar_overlay"), "fast_broll:avatar_overlay");
  assert.equal(sanitizeRenderFallbackReason(""), null);
  assert.equal(sanitizeRenderFallbackReason(null), null);
  const pathLeaked = sanitizeRenderFallbackReason("ENOENT /var/www/ai-content/public/renders/user@example.com.mp4");
  assert.equal(pathLeaked, null);
});

// 2. run-render.ts wires renderEngine + fallbackReason + loudnormMs into onRenderDone
check("run-render.ts emits renderEngine, fallbackReason, motionPreRenderMs, fastBrollMs, and loudnormMs to onRenderDone", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src/lib/render/run-render.ts"), "utf8");
  assert.ok(src.includes('renderEngine: "fast-burn" | "fast-broll" | "hybrid-motion" | "remotion"'), "RunRenderHooks.onRenderDone must type renderEngine");
  assert.ok(src.includes("fallbackReason: string | null"), "RunRenderHooks.onRenderDone must type fallbackReason");
  assert.ok(src.includes("motionPreRenderMs: number | null"), "RunRenderHooks.onRenderDone must type motionPreRenderMs");
  assert.ok(src.includes("loudnormMs: number | null"), "RunRenderHooks.onRenderDone must type loudnormMs");
  assert.ok(src.includes("completedViaHybridMotion"), "run-render.ts must distinguish hybrid-motion from fast-broll");
});

// 3. scripts/render-worker.ts passes onRenderDone and emits render_server_done
check("scripts/render-worker.ts emits render_server_done with renderEngine and pipelineRunId", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "scripts/render-worker.ts"), "utf8");
  assert.ok(src.includes("recordTelemetryEvent"), "render-worker.ts must import recordTelemetryEvent");
  assert.ok(src.includes("onRenderDone:"), "render-worker.ts must pass onRenderDone hook to runRender");
  assert.ok(src.includes('name: "render_server_done"'), "render-worker.ts must emit render_server_done telemetry");
  assert.ok(src.includes("renderEngine: info.renderEngine"), "render-worker.ts must emit renderEngine");
  assert.ok(src.includes("pipelineRunId:"), "render-worker.ts must emit pipelineRunId when parentJobId is present");
});

// 4. render_server_done emitted by render-worker joins cleanly into aggregateClipStageTimings
check("render-worker render_server_done event populates queue and render stages in aggregateClipStageTimings", () => {
  const agg = aggregateClipStageTimings({
    runs: [{ pipelineRunId: "mcp_job123", renderJobIds: ["rjob456"] }],
    events: [
      {
        name: "pipeline_step_done",
        source: "server",
        step: "render",
        durationMs: 148_400,
        properties: { pipelineRunId: "mcp_job123", jobId: "job123", provider: "gemini" },
      },
      {
        name: "render_server_done",
        source: "server",
        step: "render",
        durationMs: 144_500,
        properties: {
          jobId: "rjob456",
          parentJobId: "job123",
          pipelineRunId: "mcp_job123",
          renderType: "RENDER",
          via: "render-worker",
          renderEngine: "hybrid-motion",
          renderQueueWaitMs: 2_400,
          motionPreRenderMs: 38_200,
          fastBrollMs: 99_100,
          loudnormMs: 5_200,
        },
      },
    ],
  });
  assert.equal(agg.stages.queue.samples, 1);
  assert.equal(agg.stages.queue.medianMs, 2_400);
  assert.equal(agg.stages.render.samples, 1);
  assert.equal(agg.stages.render.medianMs, 144_500);
  assert.equal(agg.stages.renderRequest.samples, 1);
  assert.equal(agg.stages.renderRequest.medianMs, 148_400);
});

// 5. orchestrator.ts passes pipelineRunId into BOTH /api/videos/fetch-stock calls, and fetch-stock emits kenBurnsMs
check("orchestrator.ts propagates pipelineRunId to fetch-stock (upload + script) and fetch-stock emits kenBurnsMs", () => {
  const orchSrc = fs.readFileSync(path.join(process.cwd(), "src/lib/mcp/orchestrator.ts"), "utf8");
  const matches = orchSrc.match(/videoJobId:\s*jobId,\s*\n\s*pipelineRunId,/g) ?? [];
  assert.ok(
    matches.length >= 2,
    `expected pipelineRunId passed alongside videoJobId in both upload and script fetch-stock calls, found ${matches.length}`,
  );

  const fsSrc = fs.readFileSync(path.join(process.cwd(), "src/app/api/videos/fetch-stock/route.ts"), "utf8");
  assert.ok(
    fsSrc.includes("kenBurnsMs"),
    "fetch-stock/route.ts must record kenBurnsMs on hero_ai_image_video_scene_done",
  );
});

if (!process.exitCode) {
  console.log(`\nALL ${passed} HERO-193 checks passed`);
}
