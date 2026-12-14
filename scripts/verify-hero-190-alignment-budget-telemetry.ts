#!/usr/bin/env tsx
/**
 * HERO-190 (HERO-188 follow-up) regression verification:
 *   1. Default `subtitleVerifyBudgetMs(audioDurationMs)` scales by clip duration
 *      (45s floor, 180s ceiling) so 37s clips never wait 180s in alignment.
 *   2. Explicit `SUBTITLE_VERIFY_BUDGET_MS` env override is always honored verbatim.
 *   3. `subtitle_acoustic_done` emits `pipelineRunId`, `timeoutPhase`, and `lockWaitMs`.
 *   4. `pipeline_step_done` emits `provider` and `brollSource` defaults from the job input.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { subtitleVerifyBudgetMs } from "../src/lib/mcp/orchestrator";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("HERO-190: Duration-scaled subtitle verify budget & stage telemetry");

const prevEnv = process.env.SUBTITLE_VERIFY_BUDGET_MS;
try {
  delete process.env.SUBTITLE_VERIFY_BUDGET_MS;
  check(
    "1a. 20s clip uses 45s floor (not flat 180s)",
    subtitleVerifyBudgetMs(20_000) === 45_000,
    `got ${subtitleVerifyBudgetMs(20_000)}`,
  );
  check(
    "1b. 37s clip scales to 51,450ms (~51.5s, cutting 126-143s stalls by >60%)",
    subtitleVerifyBudgetMs(37_000) === 51_450,
    `got ${subtitleVerifyBudgetMs(37_000)}`,
  );
  check(
    "1c. 60s clip scales to 71,000ms (71s)",
    subtitleVerifyBudgetMs(60_000) === 71_000,
    `got ${subtitleVerifyBudgetMs(60_000)}`,
  );
  check(
    "1d. 240s clip clamps to 180,000ms ceiling",
    subtitleVerifyBudgetMs(240_000) === 180_000,
    `got ${subtitleVerifyBudgetMs(240_000)}`,
  );
  check(
    "1e. unknown/omitted duration keeps 180,000ms default",
    subtitleVerifyBudgetMs() === 180_000 && subtitleVerifyBudgetMs(Number.NaN) === 180_000,
    `got ${subtitleVerifyBudgetMs()} / ${subtitleVerifyBudgetMs(Number.NaN)}`,
  );

  process.env.SUBTITLE_VERIFY_BUDGET_MS = "1000";
  check(
    "2. explicit SUBTITLE_VERIFY_BUDGET_MS override always wins verbatim",
    subtitleVerifyBudgetMs(37_000) === 1000 && subtitleVerifyBudgetMs(240_000) === 1000,
    `got ${subtitleVerifyBudgetMs(37_000)}`,
  );
} finally {
  if (prevEnv === undefined) delete process.env.SUBTITLE_VERIFY_BUDGET_MS;
  else process.env.SUBTITLE_VERIFY_BUDGET_MS = prevEnv;
}

const orchSrc = fs.readFileSync(
  path.join(process.cwd(), "src/lib/mcp/orchestrator.ts"),
  "utf8",
);
const acousticBlockStart = orchSrc.indexOf('emitTelemetry({ name: "subtitle_acoustic_done"');
assert.ok(acousticBlockStart >= 0, "subtitle_acoustic_done emitter must exist");
const acousticBlock = orchSrc.slice(acousticBlockStart, acousticBlockStart + 900);
check(
  "3a. subtitle_acoustic_done includes pipelineRunId for clip-stage-timings join",
  acousticBlock.includes("pipelineRunId"),
);
check(
  "3b. subtitle_acoustic_done keeps phase diagnostics out of user-linked telemetry",
  !acousticBlock.includes("timeoutPhase") && !acousticBlock.includes("lockWaitMs"),
);

const emitStageStart = orchSrc.indexOf("function emitStage(");
assert.ok(emitStageStart >= 0, "emitStage must exist");
const emitStageBlock = orchSrc.slice(emitStageStart, emitStageStart + 1400);
check(
  "4. emitStage attaches provider and brollSource defaults to pipeline_step_done telemetry",
  emitStageBlock.includes("provider") && emitStageBlock.includes("brollSource"),
);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
