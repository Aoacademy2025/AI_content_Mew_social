/**
 * What this browser remembers about the files it asked for (redesign step 4), and the addresses of a clip's pages.
 * Run: npm run verify:asked-files
 */
import assert from "node:assert/strict";
import { askedFiles, rememberAsked, rememberHanded } from "../src/lib/asked-files";
import { clipEditHref, clipHref, detailEditorHref, startMsOf } from "../src/components/clip/clip-href";
import { clipDay } from "../src/components/clip/clip-props";

const HOUR = 3_600_000;
const START = Date.parse("2026-12-25T05:00:00Z");
let now = START;
Date.now = () => now;

class Storage {
  kept = new Map<string, string>();
  getItem(key: string) { return this.kept.get(key) ?? null; }
  setItem(key: string, value: string) { this.kept.set(key, value); }
  removeItem(key: string) { this.kept.delete(key); }
}
/** Another tab of the same browser has the same storage. */
let storage = new Storage();
const browser = (localStorage: () => unknown) => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: Object.defineProperty({}, "localStorage", { get: localStorage }) });
};
const checks: [string, () => void][] = [
  ["asked, handed over once, and never asked for again by a reload", () => {
    const file = { jobId: "job-1", projectId: "clip-1" };
    assert.deepEqual(askedFiles("ann"), []);
    rememberAsked("ann", file);
    assert.deepEqual(askedFiles("ann"), [{ ...file, state: "asked", at: START }]);
    now += 60_000;
    assert.equal(rememberHanded("ann", file), true, "the first one hands it over");
    assert.deepEqual(askedFiles("ann"), [{ ...file, state: "handed", at: START + 60_000 }]);
    assert.equal(rememberHanded("ann", file), false, "a second tab, or the page after a reload, does not");
    rememberAsked("ann", file);
    assert.equal(askedFiles("ann")[0].state, "handed", "the same file asked for again: it was handed over already");
  }],
  ["a file that was there at once was never asked for", () => {
    assert.equal(rememberHanded("ann", { jobId: "job-1", projectId: "clip-1" }), true);
    assert.deepEqual(askedFiles("ann").map(({ state }) => state), ["handed"]);
  }],
  ["several files: the newest first, each on its own", () => {
    for (const number of [1, 2, 3]) { rememberAsked("ann", { jobId: `job-${number}`, projectId: `clip-${number % 2}` }); now += 1_000; }
    rememberHanded("ann", { jobId: "job-1", projectId: "clip-1" });
    assert.deepEqual(askedFiles("ann").map(({ jobId, projectId, state }) => [jobId, projectId, state]),
      [["job-1", "clip-1", "handed"], ["job-3", "clip-1", "asked"], ["job-2", "clip-0", "asked"]]);
  }],
  ["every account has its own, and nobody has none", () => {
    const file = { jobId: "job-1", projectId: "clip-1" };
    rememberAsked("ann", file);
    assert.deepEqual([askedFiles("ben"), askedFiles(null)], [[], []]);
    assert.equal(rememberHanded("ben", file), true);
    assert.equal(askedFiles("ann")[0].state, "asked");
    const before = JSON.stringify([...storage.kept]);
    rememberAsked(null, file);
    assert.equal(rememberHanded(null, file), true, "not known yet who is here: the file is handed over all the same");
    assert.equal(JSON.stringify([...storage.kept]), before);
  }],
  ["who is here is known a moment later: what was noted before is kept then, once, whoever asks first", () => {
    const [one, two, three] = [1, 2, 3].map((number) => ({ jobId: `job-${number}`, projectId: "clip-1" }));
    rememberAsked("ann", one);
    rememberAsked(undefined, two);
    now += 1_000;
    assert.equal(rememberHanded(undefined, one), true);
    assert.equal(rememberHanded(undefined, one), false, "not twice, also while nobody is known");
    rememberAsked(null, three);
    assert.deepEqual([askedFiles("ann").map(({ jobId, state, at }) => [jobId, state, at])], [[["job-3", "asked", START + 1_000], ["job-1", "handed", START + 1_000], ["job-2", "asked", START]]]);
    assert.equal(rememberHanded("ann", one), false, "handed over before it was known");
    assert.deepEqual([askedFiles("ben"), askedFiles(null)], [[], []], "nobody else gets them");
    // Another tab handed it over meanwhile: asked for here is not news.
    rememberHanded("ann", two);
    rememberAsked(null, two);
    assert.equal(askedFiles("ann").find(({ jobId }) => jobId === "job-2")!.state, "handed");
  }],
  ["after 24 hours it is forgotten, and leaves the storage with the next file", () => {
    rememberAsked("ann", { jobId: "job-1", projectId: "clip-1" });
    now += 24 * HOUR - 1;
    assert.equal(askedFiles("ann").length, 1);
    now += 1;
    assert.deepEqual(askedFiles("ann"), []);
    rememberAsked("ann", { jobId: "job-2", projectId: "clip-1" });
    assert.ok(![...storage.kept.values()].join().includes("job-1"));
    // The clock of the computer was put back by two days.
    now -= 48 * HOUR;
    assert.deepEqual(askedFiles("ann"), []);
  }],
  ["no storage, a full one, or something else in it: the page works, only the memory is missing", () => {
    const file = { jobId: "job-1", projectId: "clip-1" };
    const works = () => {
      rememberAsked("ann", file);
      assert.deepEqual(askedFiles("ann"), []);
      assert.equal(rememberHanded("ann", file), true);
    };
    browser(() => { throw new Error("denied"); });
    works();
    browser(() => null);
    works();
    const full = new Storage();
    full.setItem = () => { throw new Error("full"); };
    browser(() => full);
    works();
    Reflect.deleteProperty(globalThis, "window");
    works();
    browser(() => storage);
    rememberAsked("ann", file);
    const [key] = storage.kept.keys();
    const good = { ...file, state: "asked", at: now };
    for (const [other, left] of [
      ["", 0], ["{", 0], ["null", 0], ["7", 0], ["{}", 0], ["[]", 0], [JSON.stringify([null, 7, "job-1", []]), 0],
      [JSON.stringify([{ ...good, jobId: 1 }, { ...good, projectId: null }, { ...good, state: "gone" }, { ...good, at: "now" }, good]), 1],
    ] as const) {
      storage.setItem(key, other);
      assert.equal(askedFiles("ann").length, left, other);
    }
    storage.setItem(key, "{");
    rememberAsked("ann", file);
    assert.equal(askedFiles("ann").length, 1, "what cannot be read does not stop the next one");
  }],
  ["the addresses of a clip, and the row the edit page opens at", () => {
    assert.deepEqual([clipHref("a/b"), clipEditHref("a"), clipEditHref("a", 0), clipEditHref("a", 12_340), clipEditHref("a", 3_100.4), detailEditorHref("a b")],
      ["/clip/a%2Fb", "/clip/a/edit", "/clip/a/edit", "/clip/a/edit?t=12.34", "/clip/a/edit?t=3.1", "/video-editor?projectId=a%20b&detail=1"]);
    assert.deepEqual(["12.34", "0", "", " ", null, undefined, "x", "-1", "Infinity"].map(startMsOf), [12_340, 0, null, null, null, null, null, null, null]);
    for (const ms of [1, 999, 18_699, 599_999]) assert.equal(startMsOf(new URL(clipEditHref("a", ms), "http://x").searchParams.get("t")), ms, "there and back");
    assert.equal(clipDay("2026-12-25T17:30:00Z"), "26 ธ.ค.", "the day in Thailand");
  }],
  ["optional receipt fingerprint: kept across late sign-in, cleared on hand-over, rejected when malformed", () => {
    const valid = "a".repeat(64);
    const other = "0123456789abcdef".repeat(4);
    rememberAsked("ann", { jobId: "job-1", projectId: "clip-1", fingerprint: valid });
    assert.deepEqual(askedFiles("ann"), [{ jobId: "job-1", projectId: "clip-1", state: "asked", at: START, fingerprint: valid }]);
    rememberAsked(undefined, { jobId: "job-2", projectId: "clip-1", fingerprint: other });
    assert.equal(askedFiles("ann").find(({ jobId }) => jobId === "job-2")?.fingerprint, other, "survives late Clerk sign-in");
    rememberAsked("ann", { jobId: "job-3", projectId: "clip-1", fingerprint: "not-a-sha256" });
    assert.deepEqual(askedFiles("ann").find(({ jobId }) => jobId === "job-3"), { jobId: "job-3", projectId: "clip-1", state: "asked", at: START });
    rememberHanded("ann", { jobId: "job-1", projectId: "clip-1" });
    assert.deepEqual(askedFiles("ann").find(({ jobId }) => jobId === "job-1"), { jobId: "job-1", projectId: "clip-1", state: "handed", at: START });
    const [key] = storage.kept.keys();
    storage.setItem(key, JSON.stringify([
      { jobId: "bad-fp", projectId: "clip-1", state: "asked", at: START, fingerprint: "short" },
      { jobId: "bad-type", projectId: "clip-1", state: "asked", at: START, fingerprint: 42 },
      { jobId: "legacy", projectId: "clip-1", state: "asked", at: START },
      { jobId: "good", projectId: "clip-1", state: "asked", at: START, fingerprint: valid },
    ]));
    assert.deepEqual(askedFiles("ann").map(({ jobId, fingerprint }) => [jobId, fingerprint]), [["legacy", undefined], ["good", valid]]);
  }],
];

let failed = 0;
for (const [name, run] of checks) {
  storage = new Storage();
  now = START;
  browser(() => storage);
  try {
    run();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${name}\n${error instanceof Error ? error.message : String(error)}\n`);
  }
}
console.log(`\n${failed ? "FAILED" : "PASS"}: ${checks.length - failed} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
