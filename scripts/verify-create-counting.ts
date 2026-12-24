/**
 * What the events of the Create page do to the numbers in /admin → Insights (redesign step 3): the page's own way of
 * sending, the real route that keeps an event and the real report, on a throwaway database. The report is not changed
 * and none of its rules are copied here.
 * Run: npm run verify:create-counting
 */
import assert from "node:assert/strict";
import { startCreatePageHarness } from "./create-page-harness";

async function main() {
  const harness = await startCreatePageHarness("create-counting");
  const { prisma, state, makeAccount } = harness;
  const telemetry = await import("../src/app/api/telemetry/route");
  const insights = await import("../src/app/api/admin/insights/route");
  const { trackEvent } = await import("../src/lib/client-telemetry");

  const report = async () => {
    state.actingUserId = admin.id;
    const response = await insights.GET(new Request("http://localhost/api/admin/insights?days=7"));
    assert.equal(response.status, 200, await response.clone().text());
    const { current } = await response.json() as { current: { totals: Record<string, number> } };
    return current.totals;
  };

  /** One visit in a browser of its own: what the page sends goes to the real route. */
  async function visit(user: { id: string }, path: string, events: [string, Record<string, unknown>?][]) {
    const kept = new Map<string, string>();
    const sent: Promise<Response>[] = [];
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
    state.actingUserId = user.id;
    const browser = {
      window: { localStorage: storage, location: { pathname: path } },
      navigator: { sendBeacon: (url: string, body: Blob) => {
        assert.equal(url, "/api/telemetry");
        sent.push(body.text().then((text) => telemetry.POST(new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": body.type }, body: text }))));
        return true;
      } },
    };
    for (const [name, value] of Object.entries(browser)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    try {
      for (const [name, properties] of events) trackEvent(name, { properties });
      for (const response of await Promise.all(sent)) assert.deepEqual(await response.json(), { ok: true, count: 1 });
    } finally {
      for (const name of Object.keys(browser)) Reflect.deleteProperty(globalThis, name);
    }
  }

  const admin = await makeAccount("team");
  const opened: [string, Record<string, unknown>][] = [["create_page_viewed", { state: "ready", tiles: "with_ai_images", lastClip: false }]];
  const before = await report();
  assert.deepEqual([before.editorSessions, before.editorOpens], [0, 0], "an empty report");

  await visit(await makeAccount("trial"), "/dashboard", opened);
  assert.equal(await prisma.telemetryEvent.count({ where: { name: "create_page_viewed", path: "/dashboard" } }), 1, "it was kept");
  let now = await report();
  assert.deepEqual([now.editorSessions, now.editorOpens], [0, 0], "only opened: no session of the editor");

  // Everything that is counted without a touch, from all the new pages and the slip.
  await visit(await makeAccount("trial"), "/making/some-clip", [
    ...opened, ["making_viewed", { state: "queue", step: 0 }], ["making_canceled", { state: "queue", step: 0 }], ["making_retried", { state: "failed", step: 1 }],
    ["clip_slip_pressed", { kind: "ready" }],
  ]);
  assert.equal(await prisma.telemetryEvent.count({ where: { path: "/making" } }), 5, "without the id of the clip");
  now = await report();
  assert.deepEqual([now.editorSessions, now.editorOpens], [0, 0], "waiting for a clip is no session of the editor either");

  await visit(await makeAccount("trial"), "/dashboard", [...opened, ["editor_create_engaged", { what: "tile" }]]);
  now = await report();
  assert.deepEqual([now.editorSessions, now.editorOpens], [1, 0], "the first real touch makes it one, and nobody opened the editor");

  await visit(await makeAccount("trial"), "/dashboard", [
    ...opened, ["editor_create_engaged", { what: "typing" }], ["editor_create_pressed", { tile: "unboxing", aiImages: false, asksCredits: false }],
    ["editor_create_refused", { reason: "too_many_jobs" }],
  ]);
  await visit(await makeAccount("trial"), "/dashboard", [...opened, ["editor_create_pressed", { tile: "unboxing", aiImages: false, asksCredits: false }]]);
  now = await report();
  assert.deepEqual([now.editorSessions, now.editorOpens], [3, 0], "a session is counted once, however much was done; a press is a touch");
  assert.equal(now.errors, 0, "a refusal is no error of ours");

  // The other way round: the report does count a visit to the old editor.
  await visit(await makeAccount("trial"), "/video-editor", [["editor_opened", {}]]);
  now = await report();
  assert.deepEqual([now.editorSessions, now.editorOpens], [4, 1]);

  await harness.close();
  console.log("verify-create-counting: PASS");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
