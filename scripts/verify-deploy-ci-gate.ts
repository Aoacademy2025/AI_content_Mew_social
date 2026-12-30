/**
 * The deploy ships only what GitHub has really tested (`deploy/ci-gate.py`, step 1b of `deploy/deploy.sh`).
 * The real program runs here against a small server that answers as GitHub does.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

type Run = { name: string; status: string; conclusion: string | null; started_at: string; id: number };
type World = { runs: Record<string, Run[]>; pulls?: unknown; tree?: string; broken?: number };
const MAIN = "a".repeat(40), HEAD = "b".repeat(40), TREE = "c".repeat(40);
const PYTHON = process.platform === "win32" ? "python" : "python3";

let ids = 0;
const run = (name: string, conclusion: string | null, minute = 0): Run => ({
  name, conclusion, status: conclusion ? "completed" : "in_progress", id: ++ids,
  started_at: `2026-12-30T10:${String(minute).padStart(2, "0")}:00Z`,
});
const all = (conclusion: string | null, minute = 0) => ["Build", "Clip pages"].map((name) => run(name, conclusion, minute));
const pull = (change: object = {}) => [{ number: 829, merged_at: "2026-12-30T10:38:26Z", merge_commit_sha: MAIN, head: { sha: HEAD }, base: { ref: "main" }, ...change }];

async function gate(world: World): Promise<{ code: number; said: string }> {
  const server = createServer((request, response) => {
    const url = new URL(request.url!, "http://x");
    const path = url.pathname.replace("/repos/Aoacademy2025/AI_content_Mew_social/", "");
    const send = (body: unknown, status = 200) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(body)); };
    if (world.broken) return send({ message: "API rate limit exceeded" }, world.broken);
    const asked = /^commits\/(\w+)\/check-runs$/.exec(path);
    if (asked) {
      const runs = world.runs[asked[1]] ?? [], size = Number(url.searchParams.get("per_page")), page = Number(url.searchParams.get("page"));
      return send({ total_count: runs.length, check_runs: runs.slice((page - 1) * size, page * size) });
    }
    if (path === `commits/${MAIN}/pulls`) return send(world.pulls ?? []);
    if (path === `git/commits/${HEAD}`) return send({ tree: { sha: world.tree ?? TREE } });
    send({ message: "Not Found" }, 404);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    return await new Promise((done) => execFile(PYTHON, ["deploy/ci-gate.py", MAIN, TREE, "--api", `http://127.0.0.1:${(server.address() as AddressInfo).port}`],
      { env: { ...process.env, no_proxy: "127.0.0.1" } }, (error, out, err) => done({ code: error ? Number(error.code) : 0, said: out + err })));
  } finally { server.close(); }
}

const cases: Array<[name: string, world: World, code: 0 | 1, says: RegExp]> = [
  ["all green on the commit", { runs: { [MAIN]: all("success") } }, 0, /all 2 GitHub checks passed on this commit/],
  ["skipped by the merge, then run by hand and green", { runs: { [MAIN]: [...all("skipped"), ...all("success", 5)] } }, 0, /passed on this commit/],
  ["skipped by the merge, then run by hand and red", { runs: { [MAIN]: [...all("skipped"), run("Build", "success", 5), run("Clip pages", "failure", 5)], [HEAD]: all("success") }, pulls: pull() }, 1, /RED on a+ \(Clip pages=failure\)/],
  ["red, and a later run is green", { runs: { [MAIN]: [...all("success", 9), ...all("failure", 1)] } }, 0, /passed on this commit/],
  ["green, and a later run is red", { runs: { [MAIN]: [...all("failure", 9), ...all("success", 1)] } }, 1, /RED/],
  ["a run that was cancelled", { runs: { [MAIN]: [run("Build", "success"), run("Clip pages", "cancelled")] } }, 1, /Clip pages=cancelled/],
  ["still running", { runs: { [MAIN]: [...all("skipped"), run("Build", null, 5)] }, pulls: pull() }, 1, /still running on a+ \(Build\)/],
  ["only skipped, and no pull request", { runs: { [MAIN]: all("skipped") } }, 1, /did not run[\s\S]*gh workflow run ci\.yml/],
  ["one check only skipped, the other green", { runs: { [MAIN]: [run("Build", "success"), run("Clip pages", "skipped")] } }, 1, /did not run/],
  ["no checks at all", { runs: {} }, 1, /did not run/],
  ["merged with green checks and the same files", { runs: { [MAIN]: all("skipped"), [HEAD]: all("success") }, pulls: pull() }, 0, /passed on pull request #829 \(b{8}\), which holds exactly these files/],
  ["merged with red checks", { runs: { [MAIN]: all("skipped"), [HEAD]: [run("Build", "success"), run("Clip pages", "failure")] }, pulls: pull() }, 1, /RED on pull request #829/],
  ["merged while its checks were running", { runs: { [MAIN]: all("skipped"), [HEAD]: all(null) }, pulls: pull() }, 1, /still running on pull request #829/],
  ["merged with checks that were skipped too", { runs: { [MAIN]: all("skipped"), [HEAD]: all("skipped") }, pulls: pull() }, 1, /neither on a+ nor on pull request #829/],
  ["merged green, but main had moved on", { runs: { [MAIN]: all("skipped"), [HEAD]: all("success") }, pulls: pull(), tree: "d".repeat(40) }, 1, /never tested together[\s\S]*gh workflow run ci\.yml/],
  ["the pull request only contains the commit", { runs: { [MAIN]: all("skipped"), [HEAD]: all("success") }, pulls: pull({ merge_commit_sha: HEAD }) }, 1, /not the merge of one pull request/],
  ["the pull request is still open", { runs: { [MAIN]: all("skipped"), [HEAD]: all("success") }, pulls: pull({ merged_at: null }) }, 1, /not the merge of one pull request/],
  ["merged into another branch", { runs: { [MAIN]: all("skipped"), [HEAD]: all("success") }, pulls: pull({ base: { ref: "next" } }) }, 1, /not the merge of one pull request/],
  ["a red check on the second page", { runs: { [MAIN]: [...Array.from({ length: 100 }, (_, at) => run(`check ${at}`, "success")), run("last", "failure")] } }, 1, /last=failure/],
  ["GitHub refuses", { runs: {}, broken: 403 }, 1, /could not read the CI status/],
  ["GitHub answers something else", { runs: { [MAIN]: [{ name: "Build" } as Run] } }, 1, /could not read the CI status/],
];

async function main() {
  await Promise.all(cases.map(async ([name, world, code, says]) => {
    const got = await gate(world);
    assert.equal(got.code, code, `${name}: ${got.said}`);
    assert.match(got.said, says, name);
    assert.match(got.said, code ? /^ERROR: / : /^OK: /, name);
    console.log(`  ok  ${name}: ${code ? "refused" : "goes on"}`);
  }));

  const deploy = readFileSync("deploy/deploy.sh", "utf8").replace(/\r\n/g, "\n");
  const step = deploy.slice(deploy.indexOf("=== [1b/6]"), deploy.indexOf("MAINTENANCE_PAGE_DIR="));
  assert.match(step, /if \[ "\$DEPLOY_SKIP_CI_CHECK" = "1" \]; then\n[^\n]*\nelse\n[^\n]*\n  python3 "\$APP_DIR\/deploy\/ci-gate\.py" "\$\(git rev-parse HEAD\)" "\$\(git rev-parse 'HEAD\^\{tree\}'\)" \|\| exit 1\nfi/);
  assert.ok(deploy.indexOf("ci-gate.py") > deploy.indexOf("git pull origin") && deploy.indexOf("ci-gate.py") < deploy.indexOf("Mandatory render drain"));
  console.log("  ok  deploy.sh asks it after the pull, before anything is changed, and stops at a no");
  console.log(`PASS: ${cases.length + 1} checks`);
}
main().catch((error) => { console.error(error); process.exit(1); });
