/** Run with npx tsx scripts/verify-subtitle-save-queue.ts. Virtual time, no browser or network. */
import assert from "node:assert/strict";
import { createSubtitleSaveQueue, type SubtitleSaveReply, type SubtitleSaveRequest, type SubtitleSaveStatus } from "@/app/(dashboard)/video-editor/_v2/subtitle-save-queue";
import { DEFAULT_V2_SUB } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";

type Flight = {
  request: SubtitleSaveRequest;
  resolve: (reply: SubtitleSaveReply) => void;
  reject: () => void;
  late?: SubtitleSaveReply;
};
const words = (r: SubtitleSaveRequest) => Number(r.state.captions[0].text);
const picture = (r: SubtitleSaveRequest) => r.additions?.windows?.[0]?.index;
const failed = { status: 500, body: {} };

async function run(seed: number) {
  let random = seed;
  const pick = (n: number) => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) % n);
  const timers = new Map<number, { at: number; run: () => void }>();
  const flights: Flight[] = [];
  const trace: string[] = [];
  let now = 0, id = 0, revision = 0, text = 0, image = 0, acknowledged = 0;
  let serverText = 0, serverImage = 0, lastSent = 0;
  let status: SubtitleSaveStatus = "idle";
  let conflict = false;
  // Model the editor's recovery copy. A "saved" notification lets the page throw it away.
  let copy: number[] | null = null;
  const queue = createSubtitleSaveQueue({
    clock: {
      setTimeout(run, ms) { timers.set(++id, { at: now + ms, run }); return id; },
      clearTimeout(key) { timers.delete(Number(key)); },
    },
    transport(request, { keepalive }) {
      trace.push(`${keepalive ? "leave" : "send"} ${words(request)}+${picture(request) ?? "-"}@${request.expectedRevision}`);
      assert.ok(words(request) >= lastSent, `older words sent after newer words, seed ${seed}: ${trace.join(", ")}`);
      lastSent = words(request);
      return new Promise((resolve, reject) => flights.push({ request, resolve, reject }));
    },
    onStatus(next) { status = next; if (next === "saved") copy = null; },
    onConflict() { conflict = true; },
    onSaved(_item, _saved, sent) { acknowledged = sent?.windows?.[0]?.index ?? acknowledged; },
  });
  queue.openBase("job");
  function edit(type: boolean) {
    if (type) ++text; else ++image;
    const index = image;
    copy = [text, image];
    trace.push(type ? "type" : "picture");
    queue.push({
      baseJobId: "job", expectedRevision: 0, originalCaptions: [],
      state: { captions: [{ text: String(text), startMs: 0, endMs: 1 }], overrides: {}, cfg: DEFAULT_V2_SUB, cardLen: "1", tailHoldMs: 0 },
      additions: () => index === acknowledged ? undefined : { windows: [{ index, edit: null }] },
    });
  }
  // Revision check and idempotent replay. A commit and its answer can be separated by any number of turns.
  function commit(request: SubtitleSaveRequest): SubtitleSaveReply {
    const next = words(request), added = picture(request);
    if (request.expectedRevision === revision) {
      assert.ok(next >= serverText, "server went backwards");
      serverText = next;
      serverImage = added ?? serverImage;
      ++revision;
    } else if (serverText !== next || (added !== undefined && serverImage !== added)) {
      return { status: 409, body: { error: "stale_revision" } };
    }
    return { status: 200, body: { revision, webOnly: true } };
  }
  async function settle() { for (let i = 0; i < 5; ++i) await Promise.resolve(); }
  async function answer(kind: "ok" | "fail" | "cut" | "lost" | "late", at = 0) {
    const flight = flights[at];
    if (!flight) return;
    trace.push(kind + at);
    if (kind === "late" && !flight.late) { flight.late = commit(flight.request); return; }
    flights.splice(at, 1);
    if (kind === "cut" || kind === "lost") {
      if (kind === "lost" && !flight.late) commit(flight.request);
      flight.reject();
    } else flight.resolve(flight.late ?? (kind === "fail" ? failed : commit(flight.request)));
    await settle();
  }
  async function timer() {
    const first = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!first) return;
    timers.delete(first[0]);
    now = first[1].at;
    trace.push("timer");
    first[1].run();
    await settle();
  }
  try {
    edit(true); edit(false); await timer();
    if (seed < 5) {
      // A slow words-only request outlives the picture delay. B's keepalive never arrives.
      await answer("fail"); await timer(); await timer();
      edit(true); queue.pageHide(); await answer("cut", 1); queue.wake();
      await answer((["ok", "fail", "cut", "lost", "late"] as const)[seed]);
    } else {
      for (let i = 0; i < 60 && !conflict; ++i) {
        const event = pick(13);
        if (event <= 1) edit(event === 0);
        else if (event < 5) await timer();
        else if (event === 5) queue.pageHide();
        else if (event === 6) { trace.push("resume"); queue.wake(); }
        else await answer((["ok", "fail", "cut", "lost", "late", "ok"] as const)[event - 7], pick(flights.length || 1));
      }
    }
    // Restore connectivity. All outstanding answers, including keepalives, must settle in bounded work.
    const limit = flights.length + 12;
    for (let i = 0; i < limit && (flights.length || timers.size); ++i) {
      if (flights.length) await answer("ok"); else await timer();
    }
    assert.equal(flights.length + timers.size, 0, "saves keep repeating");
    if (conflict) {
      assert.equal(status, "error");
      assert.deepEqual(copy, [text, image], "conflict must leave the latest edit for recovery");
    } else {
      assert.equal(status, "saved");
      assert.deepEqual([serverText, serverImage], [text, image], "missing words or picture");
    }
  } catch (error) {
    throw new Error(`seed ${seed}: ${trace.join(", ")}`, { cause: error });
  }
}

export async function verifySubtitleSaveQueue() {
  for (let seed = 0; seed < 2_005; ++seed) await run(seed);
  console.log("Passed 5 late-answer cases and 2,000 seeded save orders.");
}
if (process.argv[1]?.endsWith("verify-subtitle-save-queue.ts")) void verifySubtitleSaveQueue();
