/**
 * HERO-145 regression verification:
 *   1. `createRenderProgressForwarder` forwards integer % / phase changes immediately,
 *      suppresses high-frequency sub-interval duplicate ticks, and forwards periodic
 *      same-percentage liveness heartbeats (>= 9s) so 10s compositor heartbeats
 *      (even with Node timer jitter) always refresh `render-worker.ts`'s `lastProgressAt`.
 *   2. Simulates a 360s Stage 3 fast-broll/fast-burn FFmpeg pass parked at 75% under
 *      `render-worker.ts`'s 120s stall watchdog (`STALL_MS = 120_000ms`) — confirms
 *      zero false stall cancellations.
 *   3. Verifies `src/lib/render/run-render.ts` wires `createRenderProgressForwarder`
 *      into `renderFastSubtitleBurn`, `renderFastBrollComposition`, and `renderMedia`
 *      with no raw `p !== lastProgress` dedup left behind.
 *
 * Run: npx tsx scripts/verify-hero-145-render-heartbeat.ts
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createRenderProgressForwarder,
  RENDER_PROGRESS_HEARTBEAT_INTERVAL_MS,
} from "../src/lib/render/progress-forwarder";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed += 1;
    console.log(`PASS: ${name}${detail ? ` (${detail})` : ""}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// 1. Unit behavior: percent changes, sub-interval suppression, jitter-safe heartbeat, phase change, reset
{
  let clock = 1_000_000;
  const events: Array<{ pct: number; phase: string; ts: number }> = [];
  const forwarder = createRenderProgressForwarder(
    (pct, phase) => {
      events.push({ pct, phase, ts: clock });
    },
    { now: () => clock },
  );

  check(
    "heartbeat interval is strictly below 10s compositor timer to tolerate Node timer jitter",
    RENDER_PROGRESS_HEARTBEAT_INTERVAL_MS > 0 && RENDER_PROGRESS_HEARTBEAT_INTERVAL_MS < 10_000,
    `interval=${RENDER_PROGRESS_HEARTBEAT_INTERVAL_MS}ms`,
  );

  // Initial report forwards immediately
  assert.equal(forwarder.report(75, "rendering"), true);
  // Rapid duplicate ticks within interval are suppressed (no DB write spam)
  clock += 50;
  assert.equal(forwarder.report(75.2, "rendering"), false);
  clock += 5_000;
  assert.equal(forwarder.report(75, "rendering"), false);
  // Slightly-early 10s timer tick (9,995ms elapsed since last forward) MUST forward
  clock += 4_945; // total elapsed = 9_995ms >= 9_000ms
  assert.equal(forwarder.report(75, "rendering"), true);

  check(
    "sub-interval duplicates are suppressed while jittered 10s heartbeat forwards",
    events.length === 2 && events[0]!.pct === 75 && events[1]!.pct === 75,
    `forwarded=${events.length}`,
  );

  // Phase change with identical percentage forwards immediately
  clock += 100;
  assert.equal(forwarder.report(75, "encoding"), true);
  check(
    "phase change with same percentage forwards immediately",
    events.length === 3 && events[2]!.phase === "encoding",
  );

  // Percent change forwards immediately
  clock += 100;
  assert.equal(forwarder.report(76, "encoding"), true);
  check(
    "integer percentage change forwards immediately",
    events.length === 4 && events[3]!.pct === 76,
  );

  // Reset allows re-emitting the same percentage/phase immediately on fallback to renderMedia
  clock += 50;
  forwarder.reset();
  assert.equal(forwarder.report(76, "encoding"), true);
  check(
    "reset clears prior progress state for fallback paths",
    events.length === 5,
  );
}

// 2. End-to-end 120s stall watchdog simulation: 360s stuck at 75% with 10s compositor heartbeat
{
  const STALL_MS = 120_000;
  const WATCHDOG_MS = 10_000;
  const COMPOSITOR_HEARTBEAT_MS = 10_000;
  let clock = 0;
  let lastProgressAt = 0;
  let maxSilenceMs = 0;
  let stallTriggered = false;
  let forwardedCount = 0;

  const forwarder = createRenderProgressForwarder(
    () => {
      forwardedCount += 1;
      lastProgressAt = clock;
    },
    { now: () => clock },
  );

  // Stage 3 starts at 75%
  forwarder.report(75, "rendering");

  // Advance 360 virtual seconds in 1s steps (simulating 60-segment xfade batching)
  for (let sec = 1; sec <= 360; sec += 1) {
    clock = sec * 1_000;
    if (sec % (COMPOSITOR_HEARTBEAT_MS / 1_000) === 0) {
      forwarder.report(75, "rendering");
    }
    if (sec % (WATCHDOG_MS / 1_000) === 0) {
      const silence = clock - lastProgressAt;
      if (silence > maxSilenceMs) maxSilenceMs = silence;
      if (silence > STALL_MS) {
        stallTriggered = true;
      }
    }
  }

  check(
    "360s Stage 3 render at constant 75% never trips 120s stall watchdog",
    !stallTriggered && maxSilenceMs <= COMPOSITOR_HEARTBEAT_MS && forwardedCount === 37,
    `stallTriggered=${stallTriggered}, maxSilenceMs=${maxSilenceMs}, forwarded=${forwardedCount}`,
  );
}

// 3. Source-level wiring guard on `src/lib/render/run-render.ts`
{
  const runRenderPath = path.join(process.cwd(), "src/lib/render/run-render.ts");
  const src = fs.readFileSync(runRenderPath, "utf8");

  const hasImport = src.includes("createRenderProgressForwarder");
  const reportCallCount = (src.match(/progressForwarder\.report\(/g) ?? []).length;
  const resetCallCount = (src.match(/progressForwarder\.reset\(\)/g) ?? []).length;
  const hasRawDedup = /if\s*\(\s*p\s*!==\s*lastProgress\s*\)/.test(src);

  check(
    "run-render.ts routes fastBurn, fastBroll, and renderMedia through createRenderProgressForwarder",
    hasImport && reportCallCount === 3 && resetCallCount >= 4 && !hasRawDedup,
    `reportCalls=${reportCallCount}, resetCalls=${resetCallCount}, hasRawDedup=${hasRawDedup}`,
  );
}

if (failed > 0) {
  console.error(`\nHERO-145 verification FAILED (${passed} passed, ${failed} failed)`);
  process.exit(1);
}
console.log(`\nHERO-145 verification PASSED (${passed} checks)`);
