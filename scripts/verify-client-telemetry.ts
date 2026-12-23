import assert from "node:assert/strict";
import { getTelemetrySessionId, telemetryPath, trackEvent, trackEventsBatch } from "../src/lib/client-telemetry";

// HERO-86: storage access can throw at the getter, before getItem/setItem run.
const saved = new Map(["window", "navigator", "fetch"].map((key) => [
  key, Object.getOwnPropertyDescriptor(globalThis, key),
]));
const sessionKey = "heroTelemetrySessionId";
const denied = () => { throw new DOMException("Access is denied for this document.", "SecurityError"); };
const payloads: Blob[] = [];
let checks = 0;

function browser(storage: () => unknown, path = "/") {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { get localStorage() { return storage(); }, location: { pathname: path } },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { sendBeacon(url: string, payload: Blob) {
      assert.equal(url, "/api/telemetry");
      payloads.push(payload);
      return true;
    } },
  });
}

async function main() {
  try {
    for (const [name, storage] of [
      ["getter denied", denied],
      ["storage absent", () => null],
      ["getItem denied", () => ({ getItem: denied })],
      ["setItem denied", () => ({ getItem: () => null, setItem: denied })],
    ] as const) {
      for (const path of ["/", "/dashboard"]) {
        browser(storage, path);
        assert.equal(getTelemetrySessionId(), null, `${name}: no session is available`);
        assert.doesNotThrow(() => trackEvent("page_viewed"), `${name}: page-view telemetry must not throw`);
        const payload = JSON.parse(await payloads.pop()!.text());
        assert.equal(payload.sessionId, null);
        assert.equal(payload.name, "page_viewed");
        assert.equal(payload.path, path);
        checks++;
      }
    }

    // The address of a waiting page holds the id of a clip: every event is counted for the page, not for the clip.
    browser(() => null, "/making/a-clip");
    for (const send of [
      () => trackEvent("making_viewed"), () => trackEvent("page_viewed", { path: "/making/a-clip" }),
      () => trackEventsBatch([{ name: "web_vital", options: { path: "/making/a-clip" } }]),
      () => trackEvent("frontend_error", { properties: { path: "/making/a-clip" } }),
    ]) {
      send();
      const text = await payloads.pop()!.text();
      const payload = JSON.parse(text);
      assert.equal((payload.events?.[0] ?? payload).path, "/making");
      assert.ok(!text.includes("a-clip"), "no id in the event");
      checks++;
    }
    assert.deepEqual(["/making/a-clip", "/making", "/videos/a", "/video-editor"].map(telemetryPath), ["/making", "/making", "/videos/a", "/video-editor"]);

    const values = new Map<string, string>();
    let writes = 0;
    browser(() => ({
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { writes++; values.set(key, value); },
    }));
    const first = getTelemetrySessionId();
    assert.ok(first);
    assert.equal(values.get(sessionKey), first);
    assert.equal(getTelemetrySessionId(), first, "an existing session is reused");
    assert.equal(writes, 1, "the session is only created once");
    trackEvent("page_viewed");
    assert.equal(JSON.parse(await payloads.pop()!.text()).sessionId, first);
    checks++;

    // HERO-128: batched client telemetry sends multiple metrics in a single beacon.
    trackEventsBatch([
      { name: "web_vital", options: { category: "performance", path: "/dashboard", value: 1200, properties: { metric: "LCP" } } },
      { name: "web_vital", options: { category: "performance", path: "/dashboard", value: 0.02, properties: { metric: "CLS" } } },
    ]);
    const batchPayload = JSON.parse(await payloads.pop()!.text()) as { events: Array<{ name: string; sessionId: string }> };
    assert.equal(batchPayload.events.length, 2, "batch sends both events in one request");
    assert.equal(batchPayload.events[0].name, "web_vital");
    assert.equal(batchPayload.events[0].sessionId, first);
    checks++;

    // A browser whose delivery fails must still tolerate denied storage.
    browser(denied);
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { sendBeacon: () => false } });
    let fetches = 0;
    Object.defineProperty(globalThis, "fetch", { configurable: true, value: () => {
      fetches++;
      return Promise.reject(new TypeError("Failed to fetch"));
    } });
    assert.doesNotThrow(() => trackEvent("page_viewed"));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fetches, 1);
    checks++;

    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "navigator");
    assert.equal(getTelemetrySessionId(), null, "server-side execution has no browser session");
    assert.doesNotThrow(() => trackEvent("page_viewed"));
    assert.equal(fetches, 1, "server-side telemetry does not send a request");
    checks++;
    console.log(`client-telemetry: ${checks} scenarios passed`);
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
