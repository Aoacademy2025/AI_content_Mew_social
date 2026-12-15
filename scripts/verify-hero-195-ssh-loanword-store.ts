#!/usr/bin/env tsx
/**
 * HERO-195 Regression Verifier:
 * 1. `parseSshLoanwordStoreEnvelope` accepts valid `{ ok: true, store: { words, denylist, compounds, pendingCompounds } }`
 *    and fails closed on `{ ok: false }`, missing `store`, or malformed JSON.
 * 2. `ops-daily-clip-quality-audit.ts` uses `ssh <host> loanword-store` in `--source=ssh` mode
 *    instead of querying `SiteConfig.value` via `sql-ro`.
 * 3. `docs/ops/ops-guardrails-runbook.md` documents `loanword-store` in the `heroai-audit-ro` command list.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as auditCli from "./ops-daily-clip-quality-audit";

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

const parser = (auditCli as Record<string, unknown>).parseSshLoanwordStoreEnvelope as
  | ((stdout: string) => { words: string[]; denylist: string[]; compounds?: string[]; pendingCompounds?: string[] })
  | undefined;

check("1. parseSshLoanwordStoreEnvelope parses valid loanword-store envelope", () => {
  assert.equal(typeof parser, "function", "parseSshLoanwordStoreEnvelope must be exported");
  const parsed = parser!(JSON.stringify({
    ok: true,
    key: "thaiLoanwordsAuto",
    found: true,
    store: {
      words: ["คอมเมนต์", "แอดมิน"],
      denylist: ["เกินลิ"],
      compounds: ["กฎฟิสิกส์"],
      pendingCompounds: ["คำรอตรวจ"],
    },
  }));
  assert.deepEqual(parsed.words, ["คอมเมนต์", "แอดมิน"]);
  assert.deepEqual(parsed.denylist, ["เกินลิ"]);
  assert.deepEqual(parsed.compounds, ["กฎฟิสิกส์"]);
  assert.deepEqual(parsed.pendingCompounds, ["คำรอตรวจ"]);
});

check("2. parseSshLoanwordStoreEnvelope handles empty/not-found store cleanly", () => {
  assert.equal(typeof parser, "function");
  const parsed = parser!(JSON.stringify({
    ok: true,
    key: "thaiLoanwordsAuto",
    found: false,
    store: { words: [], denylist: [], compounds: [], pendingCompounds: [] },
  }));
  assert.deepEqual(parsed.words, []);
  assert.deepEqual(parsed.denylist, []);
  assert.deepEqual(parsed.compounds, []);
  assert.deepEqual(parsed.pendingCompounds, []);
});

check("3. parseSshLoanwordStoreEnvelope fails closed on { ok: false }, missing store, or bad JSON", () => {
  assert.equal(typeof parser, "function");
  assert.throws(() => parser!(JSON.stringify({ ok: false, error: "disallowed subcommand" })));
  assert.throws(() => parser!(JSON.stringify({ ok: true })));
  assert.throws(() => parser!(JSON.stringify({ ok: true, store: [] })));
  assert.throws(() => parser!("not json"));
  assert.throws(() => parser!(""));
});

check("4. ops-daily-clip-quality-audit.ts wires loanword-store subcommand on --source=ssh", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "scripts/ops-daily-clip-quality-audit.ts"), "utf8");
  assert.ok(src.includes('"loanword-store"'), "must call ssh <host> loanword-store");
  assert.ok(src.includes("querySshLoanwordStoreReadOnly"), "must define and pass querySshLoanwordStoreReadOnly");
});

check("5. ops-guardrails-runbook.md documents loanword-store subcommand", () => {
  const runbook = fs.readFileSync(path.join(process.cwd(), "docs/ops/ops-guardrails-runbook.md"), "utf8");
  assert.ok(runbook.includes("loanword-store"), "runbook must list loanword-store");
});

if (!process.exitCode) {
  console.log(`\nALL ${passed} HERO-195 checks passed`);
}
