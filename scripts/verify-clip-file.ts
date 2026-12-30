/**
 * What a press on ดาวน์โหลดคลิป does on the clip pages (redesign step 4): one press, one file, in every state.
 * The real machine behind `useClipFile` with a session that is changed by hand and a pretend browser; the words with the
 * real component. No browser and no network. Run: npm run verify:clip-file
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClipExportResult, ClipLatestFile, ClipSession } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types";
import type { ClipFile, ClipFileStatusProps, ClipFileSurface } from "../src/components/clip/clip-props";
import { askedFiles, rememberAsked, rememberHanded } from "../src/lib/asked-files";
import type { ClipDownload } from "../src/lib/clip-download-telemetry";
import { CLIP_SAMPLES, sampleFile, sampleSession, type ClipSampleName } from "./fixtures/clip-session";

const require = createRequire(import.meta.url);
/** The menu's own question about clips needs a signed-in browser. Here only whether it is told. */
const menu = require.resolve("../src/lib/use-active-clips");
require.cache[menu] = { id: menu, filename: menu, loaded: true, exports: { clipStarted: () => {} } } as never;
/** Who is here is told to the machine by hand. */
const clerk = require.resolve("@clerk/nextjs");
require.cache[clerk] = { id: clerk, filename: clerk, loaded: true, exports: { useAuth: () => ({ userId: ACCOUNT }) } } as never;
require.extensions[".css"] = () => {};
/** Where a button leads, and what the main button would do: rendered without a browser nothing can be pressed. */
const went: string[] = [];
const router = require.resolve("next/navigation");
require.cache[router] = { id: router, filename: router, loaded: true, exports: { useRouter: () => ({ push: (to: string) => { went.push(to); } }) } } as never;
const kitFile = require.resolve("../src/components/create/kit");
const kit = require(kitFile) as typeof import("../src/components/create/kit");
let pressMain: (() => void) | null = null;
require.cache[kitFile]!.exports = {
  ...kit,
  GoButton: (props: Parameters<typeof kit.GoButton>[0]) => {
    pressMain = (props.onClick as (() => void) | undefined) ?? null;
    return createElement(kit.GoButton, props);
  },
};

/** Clerk's id, as the menu knows the person. The session has the id of the database: another one. */
const ACCOUNT = "clerk-1";
const PROJECT = "clip-1";

class Storage {
  kept = new Map<string, string>();
  getItem(key: string) { return this.kept.get(key) ?? null; }
  setItem(key: string, value: string) { this.kept.set(key, value); }
  removeItem(key: string) { this.kept.delete(key); }
}
/** One browser: its memory is shared by all its tabs. */
let storage = new Storage();
Object.defineProperty(globalThis, "window", { configurable: true, value: Object.defineProperty({}, "localStorage", { get: () => storage }) });

const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

const file = (over: Partial<ClipLatestFile> = {}): ClipLatestFile => ({
  jobId: "file-1", state: "ready", percent: null, videoId: "video-1", videoUrl: "/renders/one.mp4", tiktokSoundVideoUrl: null,
  errorCode: null, message: null, expiresAt: null, ...over,
});
const making = (over: Partial<ClipLatestFile> = {}) => file({ state: "making", videoId: null, videoUrl: null, ...over });
const broken = (over: Partial<ClipLatestFile> = {}) => file({ state: "failed", videoId: null, videoUrl: null, ...over });

type Shareable = "yes" | "no" | "does not load";

async function main() {
  const { clipFileFingerprint, createClipFileMachine } = await import("../src/components/clip/use-clip-file");
  const { browserCanShare, fetchForSharing, shareFile } = await import("../src/components/clip/share-clip");
  const { ClipFileStatus } = await import("../src/components/clip/clip-file-status");
  /** Receipt of an unchanged sample clip, as an earlier visit on the clip page stores it. */
  const receipt = (over: Partial<ClipSession> = {}) => clipFileFingerprint(sampleSession({ projectId: PROJECT, accountId: "person-1", ...over }));

  /** One open page of the clip. `export` answers `exportNow`, by default when `answer` is called. */
  function openPage(over: Partial<ClipSession> = {}, { surface = "finished_desktop", canShare = "no", ...known }: { surface?: ClipFileSurface; canShare?: Shareable; accountId?: string } = {}) {
    const given: string[] = [];
    const counted: ClipDownload[] = [];
    const said: string[] = [];
    const opened: string[] = [];
    const copied: string[] = [];
    const loads: string[] = [];
    const shared: string[] = [];
    let told = 0;
    let exports = 0;
    let shareEnds: "done" | "closed" | "broken" = "done";
    const waiting: ((result: ClipExportResult) => void)[] = [];
    const marks: boolean[] = [];
    let recovered: (() => void) | null = null;

    const machine = createClipFileMachine({
      download: (url, name) => { given.push(`${url} as ${name}`); },
      count: (download) => { counted.push(download); },
      askedFiles, rememberAsked, rememberHanded,
      clipStarted: () => { told += 1; },
      canShare: () => canShare !== "no",
      fetchForSharing: async (url) => { loads.push(url); return canShare === "yes" ? ({ name: url } as File) : null; },
      share: async (one) => { shared.push(one.name); return shareEnds; },
      copy: (text) => { copied.push(text); },
      say: (words) => { said.push(words); },
      openTab: (url) => { opened.push(url); },
    });

    let session = sampleSession({
      projectId: PROJECT, accountId: "person-1",
      setThenMakeFile: (on) => { marks.push(on); change({ thenMakeFile: on }); },
      afterPicturesAreIn: (run) => { recovered = run; },
      exportNow: () => { exports += 1; return new Promise((resolve) => waiting.push(resolve)); },
      ...over,
    });
    /** As React does it: every new session is followed, and then again whenever the machine itself changed. */
    let who = "accountId" in known ? known.accountId : ACCOUNT;
    const follow = () => machine.follow({ session, surface, accountId: who });
    const change = (next: Partial<ClipSession>) => { session = { ...session, ...next }; follow(); };
    machine.subscribe(follow);
    let close = machine.open();
    follow();
    return {
      change,
      /** Clerk says who is here. */
      signedIn: () => { who = ACCOUNT; follow(); },
      now: (): ClipFile => machine.now({ session, surface }),
      state: () => machine.now({ session, surface }).state,
      press: () => machine.now({ session, surface }).press(),
      /** The oldest press that has no answer yet gets one. */
      answer: async (result: ClipExportResult) => { waiting.shift()!(result); await settle(); },
      recover: () => { assert.ok(recovered, "nobody waits for the pictures"); recovered(); },
      waitsForPictures: () => recovered !== null,
      close: () => close(),
      /** React in development takes a page off and puts it on again at once. */
      mountAgain: () => { close(); close = machine.open(); follow(); },
      shareEnds: (how: typeof shareEnds) => { shareEnds = how; },
      given, counted, said, opened, copied, loads, shared, marks,
      exports: () => exports,
      told: () => told,
    };
  }
  /** Clerk says a moment later who is here. */
  const LATE = { accountId: undefined as string | undefined };
  const OK = (jobId = "file-1", reused = false): ClipExportResult => ({ ok: true, jobId, reused });
  const NO = (code: Extract<ClipExportResult, { ok: false }>["code"], message: string | null = null, captionIndex?: number): ClipExportResult =>
    ({ ok: false, code, message, ...(captionIndex === undefined ? {} : { captionIndex }) });

  const checks: [string, () => void | Promise<void>][] = [

    // ── One press, one file ────────────────────────────────────────────────
    ["one press: made, handed over by itself once, counted when it is handed over", async () => {
      const page = openPage();
      assert.equal(page.state(), "ready");
      page.press();
      assert.equal(page.state(), "making", "the press shows at once");
      assert.equal(page.now().percent, null);
      await page.answer(OK());
      assert.deepEqual(askedFiles(ACCOUNT).map(({ jobId, projectId, state }) => [jobId, projectId, state]), [["file-1", PROJECT, "asked"]]);
      assert.equal(page.told(), 1, "the menu asks for the file too");
      assert.equal(page.state(), "making", "the job is not known yet");
      page.change({ latestFile: making() });
      page.change({ latestFile: making({ percent: 0 }) });
      assert.equal(page.now().percent, null, "0 is no news");
      page.change({ latestFile: making({ percent: 40 }) });
      assert.deepEqual([page.state(), page.now().percent], ["making", 40]);
      assert.deepEqual([page.given, page.counted], [[], []], "nothing is counted at the press");
      page.change({ latestFile: file() });
      assert.equal(page.state(), "started");
      assert.equal(page.now().handedOver, true);
      page.change({ latestFile: file() });
      page.change({ name: "ชื่อใหม่" });
      assert.deepEqual(page.given, ["/renders/one.mp4 as การ์ตูน Doodle.mp4"], "once, under the name of the clip");
      assert.deepEqual(page.counted, [{ surface: "finished_desktop", kind: "clip", videoId: "video-1", jobId: "file-1" }]);
      assert.equal(askedFiles(ACCOUNT)[0].state, "handed");
      assert.equal(page.exports(), 1);
    }],
    ["a double press, and presses while it is made, are one press", async () => {
      const page = openPage();
      const { press } = page.now();
      press(); press();
      page.press();
      page.recover();
      await page.answer(OK());
      page.press(); press();
      page.recover();
      page.change({ latestFile: making({ percent: 10 }) });
      page.press();
      assert.equal(page.exports(), 1);
      page.change({ latestFile: file() });
      assert.equal(page.given.length, 1);
    }],
    ["nothing was changed: the file that was there, at once", async () => {
      const page = openPage({ latestFile: file() });
      assert.deepEqual([page.state(), page.now().handedOver], ["ready", false], "a file nobody asked for here is not pushed on anybody");
      assert.deepEqual(page.given, []);
      page.press();
      await page.answer(OK("file-1", true));
      assert.equal(page.state(), "started");
      assert.equal(page.given.length, 1);
      assert.equal(page.told(), 0, "nothing is being made: the menu has nothing to ask");
    }],
    ["the same file again after a reload: a press is a press", async () => {
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT });
      rememberHanded(ACCOUNT, { jobId: "file-1", projectId: PROJECT });
      for (const reused of [true, false]) {
        const page = openPage({ latestFile: file() });
        assert.deepEqual([page.state(), page.given], ["ready", []], "a reload does not download twice");
        page.press();
        await page.answer(OK("file-1", reused));
        assert.deepEqual([page.state(), page.given.length], ["started", 1], "whatever the answer calls it");
        page.close();
      }
    }],
    ["a press after another change gives the new file, without opening the page again", async () => {
      const page = openPage({}, { surface: "edit_desktop" });
      page.press();
      await page.answer(OK());
      page.change({ latestFile: file() });
      assert.equal(page.state(), "started");
      page.change({ changes: 1 });
      assert.deepEqual([page.state(), page.now().handedOver, page.now().again], ["ready", true, null], "the button asks for a new one, the offer stays");
      page.press();
      assert.equal(page.state(), "making");
      await page.answer(OK("file-2"));
      assert.equal(page.state(), "making", "the old file is not taken for the new one");
      assert.equal(page.given.length, 1);
      page.change({ latestFile: making({ jobId: "file-2" }) });
      page.change({ latestFile: file({ jobId: "file-2", videoId: "video-2", videoUrl: "/renders/two.mp4" }) });
      assert.deepEqual([page.state(), page.given.length, page.counted[1].jobId], ["started", 2, "file-2"]);
    }],
    ["something changed while the file is made: the file comes, and the button asks for the next one", async () => {
      const page = openPage({ changes: 2 }, { surface: "edit_desktop" });
      page.press();
      await page.answer(OK());
      page.change({ latestFile: making(), changes: 3 });
      assert.equal(page.state(), "making");
      page.change({ latestFile: file() });
      assert.deepEqual([page.state(), page.now().handedOver, page.given.length], ["ready", true, 1]);
    }],
    ["the draft of an earlier visit: its pictures are not in the file that was handed over", () => {
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT, fingerprint: receipt() });
      const { windows } = CLIP_SAMPLES.pictureWaits().session;
      const page = openPage({ latestFile: file(), windows });
      assert.deepEqual([page.state(), page.now().handedOver, page.given.length], ["ready", false, 0]);
    }],
    ["after a reload, a file from older words, look, headline, logo, music, voice, transition, layers or pictures is never handed over or called started", async () => {
      const base = sampleSession();
      const variants: [string, Partial<ClipSession>][] = [
        ["words", { shown: { ...base.shown, captions: base.shown.captions.map((c, i) => i === 0 ? { ...c, text: "คำที่แก้แล้ว" } : c) } }],
        ["cardLen", { cardLen: "2" }],
        ["tailHoldMs", { tailHoldMs: 500 }],
        ["look", { look: { ...base.look, fontSize: 96 } }],
        ["layers", { player: { ...base.player, layerVisibility: { ...base.player.layerVisibility, subtitles: false } } }],
        ["headline", { headline: { ...base.headline, headline: "พาดหัวใหม่" } }],
        ["headline disabled", { headline: { ...base.headline, enabled: false } }],
        ["logo", { logo: { enabled: true, assetId: "logo-new", position: "top-left", sizePct: 16, opacity: 1 } }],
        ["music", { music: { ...base.music, value: { track: "/music/other.mp3", volume: 0.3, ducking: true }, changed: true } }],
        ["non-library music muted", { music: { value: { track: null, volume: 0.12, ducking: false }, changed: true, baseHasMusic: true } }],
        ["voiceVolume", { voiceVolume: 1.5 }],
        ["transition", { player: { ...base.player, brollTransitionDefault: "dissolve" } }],
        ["waiting picture", { windows: CLIP_SAMPLES.pictureWaits().session.windows }],
        ["new base picture", { baseJobId: "base-2", player: { ...base.player, previewVideoUrl: "/renders/base-2.mp4" } }],
      ];
      for (const [kind, edited] of variants) {
        storage = new Storage();
        const first = openPage(kind === "non-library music muted"
          ? { music: { value: { track: null, volume: 0.12, ducking: false }, changed: false, baseHasMusic: true } }
          : kind === "voiceVolume" ? { voiceVolume: 1 } : {});
        first.press();
        await first.answer(OK("file-1"));
        first.close();

        // Reload while the older file is still making, then it finishes: never shown as making/started or handed over.
        const whileMaking = openPage({ ...edited, latestFile: making({ jobId: "file-1", percent: 45 }) });
        assert.deepEqual([whileMaking.state(), whileMaking.now().handedOver, whileMaking.given], ["ready", false, []], `${kind}: making`);
        whileMaking.change({ latestFile: file({ jobId: "file-1" }) });
        assert.deepEqual([whileMaking.state(), whileMaking.now().handedOver, whileMaking.given], ["ready", false, []], `${kind}: finished while open`);
        whileMaking.close();

        // Reload after the older file already finished while closed: ordinary button, never handed over.
        const afterDone = openPage({ ...edited, latestFile: file({ jobId: "file-1" }) });
        assert.deepEqual([afterDone.state(), afterDone.now().handedOver, afterDone.given], ["ready", false, []], `${kind}: already done`);
        // One press makes the file of the present clip.
        afterDone.press();
        assert.equal(afterDone.state(), kind === "waiting picture" ? "pictures" : "making", `${kind}: press starts new file`);
        if (kind === "waiting picture") afterDone.change({ windows: base.windows, baseJobId: "base-2" });
        await afterDone.answer(OK("file-2"));
        afterDone.change({ latestFile: file({ jobId: "file-2", videoId: "video-2", videoUrl: "/renders/two.mp4" }) });
        assert.deepEqual([afterDone.state(), afterDone.given.length], ["started", 1], `${kind}: new file handed over`);
        afterDone.close();
      }
    }],
    ["an order without a receipt or with a corrupted receipt is not auto-handed, and one press gives the file", async () => {
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT });
      const page = openPage({ latestFile: file() });
      assert.deepEqual([page.state(), page.now().handedOver, page.given], ["ready", false, []], "no unverified auto-handover");
      page.press();
      await page.answer(OK("file-1", true));
      assert.deepEqual([page.state(), page.given.length, page.exports()], ["started", 1, 1], "one press reuses and gives the file");
      page.close();

      // A malformed receipt in browser storage is also ignored safely.
      storage = new Storage();
      storage.setItem(`studio-asked-files:${ACCOUNT}`, JSON.stringify([
        { jobId: "file-1", projectId: PROJECT, state: "asked", at: Date.now(), fingerprint: "corrupt" },
      ]));
      const corrupt = openPage({ latestFile: file() });
      assert.deepEqual([corrupt.state(), corrupt.given], ["ready", []]);
      corrupt.press();
      await corrupt.answer(OK("file-1", true));
      assert.deepEqual([corrupt.state(), corrupt.given.length], ["started", 1]);
      corrupt.close();
    }],
    ["edits arriving during exportNow are never signed into the receipt", async () => {
      const base = sampleSession();
      const editedWords = { ...base.shown, captions: base.shown.captions.map((c, i) => i === 0 ? { ...c, text: "แก้ระหว่างกด" } : c) };
      const page = openPage();
      page.press();
      page.change({ changes: 1, shown: editedWords });
      await page.answer(OK("file-1"));
      assert.equal(askedFiles(ACCOUNT)[0]?.fingerprint, undefined, "must not sign post-press edits");
      page.close();
      const reloaded = openPage({ shown: editedWords, latestFile: file({ jobId: "file-1" }) });
      assert.deepEqual([reloaded.state(), reloaded.given], ["ready", []]);
      reloaded.close();
    }],
    ["rename, playback time and async first-picture metadata never break a matching receipt", async () => {
      const base = sampleSession({ projectId: PROJECT, accountId: "person-1" });
      const first = openPage();
      first.press();
      await first.answer(OK("file-1"));
      first.close();

      // Reloaded with a new clip name, different playhead time, and async `first` picture info, plus late Clerk sign-in.
      const renamed = openPage({
        name: "ชื่อใหม่หลังรีโหลด",
        player: { ...base.player, timeMs: 7_500 },
        windows: base.windows.map((w, i) => i === 0 ? { ...w, first: { state: "gone" } } : w),
        latestFile: file({ jobId: "file-1" }),
      }, LATE);
      assert.deepEqual([renamed.state(), renamed.given], ["ready", []], "waits for Clerk");
      renamed.signedIn();
      assert.deepEqual([renamed.state(), renamed.given], ["started", ["/renders/one.mp4 as ชื่อใหม่หลังรีโหลด.mp4"]], "hands over once under the new name");
      // An external edit loaded into this visit (changes still 0) retires "started" back to "ready".
      renamed.change({ headline: { ...base.headline, headline: "เอเจนต์แก้พาดหัว" } });
      assert.equal(renamed.state(), "ready");
      renamed.close();
    }],
    ["a tool gets its value a moment after the clip is there: the file is still handed over, but not once the person changed something", async () => {
      const logo: ClipSession["logo"] = { enabled: true, assetId: "logo-1", position: "top-left", sizePct: 16, opacity: 1 };
      const first = openPage({ logo });
      first.press();
      await first.answer(OK("file-1"));
      first.close();
      const kept = [...storage.kept];
      const late = openPage({ logo: undefined, latestFile: file({ jobId: "file-1" }) });
      assert.deepEqual([late.state(), late.given], ["ready", []]);
      late.change({ logo });
      assert.deepEqual([late.state(), late.given.length], ["started", 1]);
      late.close();
      storage = new Storage();
      for (const [key, value] of kept) storage.setItem(key, value);
      const edited = openPage({ logo: undefined, latestFile: file({ jobId: "file-1" }) });
      edited.change({ logo, changes: 1 });
      assert.deepEqual([edited.state(), edited.given], ["ready", []], "nothing comes by itself in the middle of the work");
      edited.close();
    }],
    ["pressed before Clerk resolves, then Clerk resolves before latestFile arrives: reload still resumes making", async () => {
      const first = openPage({}, LATE);
      first.press();
      await first.answer(OK("file-1"));
      first.signedIn();
      first.close();
      const reloaded = openPage({ latestFile: making({ jobId: "file-1", percent: 33 }) });
      assert.deepEqual([reloaded.state(), reloaded.now().percent], ["making", 33]);
      reloaded.change({ latestFile: file({ jobId: "file-1" }) });
      assert.deepEqual([reloaded.state(), reloaded.given.length], ["started", 1]);
      reloaded.close();
    }],

    // ── Reload, two tabs, the net ──────────────────────────────────────────
    ["reload while it is made: goes on without a press, and hands it over once", () => {
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT, fingerprint: receipt() });
      const page = openPage({ status: "loading", latestFile: null }, LATE);
      assert.equal(page.state(), "none");
      page.change({ status: "ready", latestFile: making({ percent: 70 }) });
      assert.equal(page.state(), "ready", "it is not known yet who is here");
      page.signedIn();
      assert.deepEqual([page.state(), page.now().percent], ["making", 70]);
      page.change({ latestFile: file() });
      assert.deepEqual([page.state(), page.given.length, page.exports()], ["started", 1, 0]);
      page.close();
      const again = openPage({ latestFile: file() });
      assert.deepEqual([again.state(), again.given], ["ready", []]);
    }],
    ["pressed before it is known who is here: handed over once, and not again when it is known or after a reload", async () => {
      // Asked for on an earlier visit, so the browser has it as "on its way".
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT, fingerprint: receipt() });
      const page = openPage({ latestFile: file() }, LATE);
      page.press();
      await page.answer(OK("file-1", true));
      assert.deepEqual([page.state(), page.given.length], ["started", 1]);
      page.signedIn();
      page.change({ latestFile: file({ percent: 100 }) });
      assert.deepEqual([page.state(), page.given.length, askedFiles(ACCOUNT)[0].state], ["started", 1, "handed"]);
      page.close();
      assert.deepEqual(openPage({ latestFile: file() }).given, []);
    }],
    ["left before it is known who is here: the file is remembered for the menu", async () => {
      const page = openPage({}, LATE);
      page.press();
      page.close();
      await page.answer(OK());
      assert.deepEqual(askedFiles(ACCOUNT).map(({ jobId, state }) => [jobId, state]), [["file-1", "asked"]]);
    }],
    ["it gets known between the press and its answer: one file", async () => {
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT, fingerprint: receipt() });
      const page = openPage({ latestFile: file() }, LATE);
      page.press();
      page.signedIn();
      assert.deepEqual([page.state(), page.given.length], ["making", 0]);
      await page.answer(OK("file-1", true));
      page.change({ latestFile: file({ percent: 100 }) });
      assert.deepEqual([page.state(), page.given.length], ["started", 1]);
    }],
    ["opened later: a file that got ready meanwhile is handed over, one that failed says so", () => {
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT, fingerprint: receipt() });
      const page = openPage({ latestFile: file() });
      assert.deepEqual([page.state(), page.given.length], ["started", 1]);
      storage = new Storage();
      rememberAsked(ACCOUNT, { jobId: "file-1", projectId: PROJECT, fingerprint: receipt() });
      assert.equal(openPage({ latestFile: broken() }).state(), "failed");
    }],
    ["the page was left between press and answer: the file is remembered and not pushed on another page", async () => {
      const page = openPage();
      page.press();
      page.close();
      await page.answer(OK());
      assert.deepEqual([askedFiles(ACCOUNT)[0].state, page.told()], ["asked", 1]);
      const there = openPage({ latestFile: file({ jobId: "file-3" }) });
      there.press();
      there.close();
      await there.answer(OK("file-3", true));
      assert.deepEqual(there.given, [], "also when the file is there already");
      page.change({ latestFile: file() });
      assert.deepEqual(page.given, []);
      assert.equal(openPage({ latestFile: file() }).given.length, 1, "the next page hands it over");
    }],
    ["two tabs of the same clip, one press: one of them hands it over, both say so", async () => {
      const [first, second] = [openPage(), openPage()];
      first.press();
      await first.answer(OK());
      for (const page of [first, second]) page.change({ latestFile: making() });
      assert.deepEqual([first.state(), second.state()], ["making", "making"]);
      for (const page of [second, first]) page.change({ latestFile: file() });
      assert.deepEqual([first.state(), second.state()], ["started", "started"]);
      assert.deepEqual([first.given.length + second.given.length, first.counted.length + second.counted.length], [1, 1]);
    }],
    ["both tabs pressed while it is made: still one file", async () => {
      const [first, second] = [openPage(), openPage()];
      first.press(); second.press();
      await first.answer(OK());
      await second.answer(OK("file-1", true));
      for (const page of [first, second]) { page.change({ latestFile: making() }); page.change({ latestFile: file() }); }
      assert.deepEqual([first.state(), second.state(), first.given.length + second.given.length], ["started", "started", 1]);
    }],
    ["another tab made a newer file meanwhile: this one does not wait for ever", async () => {
      const page = openPage({ latestFile: file({ jobId: "file-0" }) });
      page.press();
      await page.answer(OK());
      page.change({ latestFile: file({ jobId: "file-0" }) });
      assert.equal(page.state(), "making", "the old one is no news");
      storage = new Storage();
      page.change({ latestFile: making({ jobId: "file-9" }) });
      assert.deepEqual([page.state(), page.given], ["changed_elsewhere", []]);
    }],
    ["the net drops between press and answer: said, and the next press gives one file", async () => {
      const page = openPage();
      page.press();
      await page.answer(NO("offline"));
      assert.deepEqual([page.state(), page.told()], ["failed", 0]);
      page.press();
      assert.equal(page.state(), "making", "the old answer is gone");
      await page.answer(OK("file-1", true));
      page.change({ latestFile: file() });
      assert.deepEqual([page.state(), page.given.length, page.exports()], ["started", 1, 2]);
    }],
    ["without the net a press asks nobody", () => {
      const page = openPage({ offline: true });
      page.press();
      assert.deepEqual([page.exports(), page.state()], [0, "ready"]);
    }],
    ["the browser keeps nothing: one press is one file all the same", async () => {
      storage = new Proxy(new Storage(), { get: () => () => { throw new Error("denied"); } });
      const page = openPage();
      page.press();
      await page.answer(OK());
      page.change({ latestFile: file() });
      page.change({ latestFile: file() });
      assert.deepEqual([page.state(), page.given.length], ["started", 1]);
    }],
    ["taken off and put on again by React: nothing is lost, nothing comes twice", async () => {
      const page = openPage();
      page.mountAgain();
      page.press();
      page.mountAgain();
      await page.answer(OK());
      page.mountAgain();
      assert.equal(page.waitsForPictures(), true);
      page.change({ latestFile: file() });
      page.mountAgain();
      assert.deepEqual([page.state(), page.given.length], ["started", 1]);
    }],
    ["exportNow breaks: a state, not silence", async () => {
      const page = openPage({ exportNow: async () => { throw new Error("no"); } });
      page.press();
      await settle();
      assert.equal(page.state(), "failed");
      page.change({ exportNow: () => { throw new Error("no, at once"); } });
      page.press();
      await settle();
      assert.equal(page.state(), "failed");
    }],

    // ── Pictures first ─────────────────────────────────────────────────────
    ["changed pictures go in first, then the file, without another press", async () => {
      const waits = CLIP_SAMPLES.pictureWaits().session;
      const page = openPage({ windows: waits.windows, changes: 1 });
      assert.equal(page.state(), "ready");
      page.press();
      assert.deepEqual([page.state(), page.marks], ["pictures", [true]], "remembered: then make the file");
      page.change({ puttingPicturesIn: true });
      assert.equal(page.state(), "pictures");
      page.change({ puttingPicturesIn: false, windows: sampleSession().windows });
      assert.equal(page.state(), "making");
      await page.answer(OK());
      assert.deepEqual(page.marks, [true, false]);
      page.change({ latestFile: file() });
      assert.deepEqual([page.state(), page.given.length, page.exports()], ["started", 1, 1]);
    }],
    ["without changed pictures nothing is remembered for them", async () => {
      const page = openPage();
      page.press();
      await page.answer(OK());
      assert.deepEqual(page.marks, []);
    }],
    ["reload while the pictures are put in: the file comes without a press", async () => {
      const page = openPage({ puttingPicturesIn: true, thenMakeFile: true });
      assert.equal(page.state(), "pictures");
      page.press();
      assert.equal(page.exports(), 0, "there is nothing to press");
      page.change({ puttingPicturesIn: false });
      page.recover();
      assert.equal(page.state(), "making");
      await page.answer(OK());
      page.change({ latestFile: file() });
      assert.deepEqual([page.given.length, page.exports()], [1, 1]);
      page.close();
      assert.equal(page.waitsForPictures(), false);
    }],
    ["the net drops while the pictures go in: 'then make the file' stays for when they are found again", async () => {
      const page = openPage({ windows: CLIP_SAMPLES.pictureWaits().session.windows });
      page.press();
      await page.answer(NO("offline"));
      assert.deepEqual([page.state(), page.marks], ["failed", [true]]);
      const other = openPage({ windows: CLIP_SAMPLES.pictureWaits().session.windows });
      other.press();
      await other.answer(NO("pictures_failed"));
      assert.deepEqual([other.state(), other.marks], ["failed", [true, false]]);
    }],

    // ── Refusals ───────────────────────────────────────────────────────────
    ["every refusal has its state, and a press starts again", async () => {
      const said = "ไม่พบวิดีโอต้นฉบับ";
      for (const [refusal, state, message] of [
        [NO("too_many_jobs", said), "too_many", null],
        [NO("stale_revision", said), "changed_elsewhere", null],
        [NO("forbidden", said), "refused", said],
        [NO("forbidden"), "failed", null],
        [NO("failed", said), "refused", said],
        [NO("failed"), "failed", null],
        [NO("offline", said), "failed", null],
        [NO("pictures_failed"), "failed", null],
        [NO("pictures_failed", said), "refused", said],
        // The person changed something meanwhile: the pictures are in, and nothing went wrong.
        [NO("pictures_stopped"), "ready", "เปลี่ยนภาพให้แล้ว คลิปถูกแก้ระหว่างรอ กดดาวน์โหลดอีกครั้ง"],
      ] as const) {
        const page = openPage();
        page.press();
        await page.answer(refusal);
        const now = page.now();
        assert.deepEqual([now.state, now.message, now.handedOver], [state, message, false], JSON.stringify(refusal));
        assert.deepEqual([page.told(), askedFiles(ACCOUNT)], [0, []]);
        page.press();
        assert.deepEqual([page.state(), page.now().message, page.exports()], ["making", null, 2]);
      }
    }],
    ["an empty row: which one, and gone when it was changed", async () => {
      const { session } = CLIP_SAMPLES.emptyRow();
      const rows = session.rows.map((row) => row.index === 3 ? { ...row, captionIndexes: [41, 42] } : row);
      const page = openPage({ rows, changes: 1 });
      page.press();
      await page.answer(NO("empty_row", null, 42));
      assert.deepEqual([page.state(), page.now().rowIndex], ["empty_row", 3]);
      page.change({ changes: 2 });
      assert.deepEqual([page.state(), page.now().rowIndex], ["ready", null]);
      page.press();
      await page.answer(NO("empty_row", null, 999));
      assert.equal(page.now().rowIndex, 3, "a card that belongs to no row: the first row without words");
    }],
    ["the job itself failed", async () => {
      const long = CLIP_SAMPLES.notInPlan().session.latestFile!;
      for (const [failure, state, message] of [
        [broken(), "failed", null],
        [broken({ errorCode: "render_failed", message: "เรนเดอร์ไม่สำเร็จ" }), "failed", null],
        [broken({ errorCode: "duration_exceeded", message: long.message }), "not_in_plan", long.message],
        [file({ videoUrl: null }), "failed", null],
      ] as const) {
        storage = new Storage();
        const page = openPage();
        page.press();
        await page.answer(OK());
        page.change({ latestFile: making() });
        page.change({ latestFile: failure });
        assert.deepEqual([page.state(), page.now().message, page.given], [state, message, []]);
        page.change({ latestFile: { ...failure } });
        page.change({ changes: 1 });
        assert.equal(page.state(), "ready", "something was changed: a new press may go well");
      }
    }],
    ["it failed although something was changed meanwhile: that is said", async () => {
      const page = openPage();
      page.press();
      await page.answer(OK());
      page.change({ latestFile: making(), changes: 4 });
      page.change({ latestFile: broken() });
      assert.equal(page.state(), "failed");
    }],
    ["a failure nobody asked for here is no news", () => {
      assert.equal(openPage({ latestFile: broken() }).state(), "ready");
      assert.equal(openPage({ latestFile: making() }).state(), "ready", "nor is a file that another device waits for");
    }],

    // ── Only the file is left; nothing is left ─────────────────────────────
    ["only the file is left: that file, without asking the server", () => {
      const page = openPage({ status: "file_only", rows: [], latestFile: file() });
      assert.equal(page.state(), "ready");
      page.press();
      page.press();
      assert.deepEqual([page.state(), page.given.length, page.exports()], ["started", 1, 0]);
      const none = openPage({ status: "file_only", latestFile: null });
      none.press();
      assert.deepEqual([none.state(), none.given], ["none", []]);
    }],
    ["loading, gone, not found, not loaded: nothing to press", () => {
      for (const status of ["loading", "gone", "not_found", "load_failed"] as const) {
        const page = openPage({ status, latestFile: file() });
        page.press();
        const now = page.now();
        assert.deepEqual([now.state, now.again, now.share, now.schedulePost, page.exports()], ["none", null, null, null, 0], status);
      }
    }],
    ["the page is read again after the pictures went in: a press does not get lost", async () => {
      const page = openPage();
      page.press();
      page.change({ status: "loading" });
      assert.equal(page.state(), "making");
      await page.answer(OK());
      page.change({ status: "ready", latestFile: file() });
      assert.equal(page.state(), "started");
    }],

    // ── After it was handed over ───────────────────────────────────────────
    ["again, and the file for TikTok's own sounds: each is given and counted", async () => {
      const page = openPage({ latestFile: file({ tiktokSoundVideoUrl: "/renders/one-tt.mp4" }) }, { surface: "finished_mobile" });
      assert.deepEqual([page.now().again, page.now().tiktokSound], [null, null]);
      page.press();
      await page.answer(OK("file-1", true));
      page.now().again!();
      page.now().tiktokSound!();
      assert.deepEqual(page.given, [
        "/renders/one.mp4 as การ์ตูน Doodle.mp4", "/renders/one.mp4 as การ์ตูน Doodle.mp4", "/renders/one-tt.mp4 as การ์ตูน Doodle-forTikTokSound.mp4",
      ]);
      assert.deepEqual(page.counted.map(({ surface, kind }) => [surface, kind]), [["finished_mobile", "clip"], ["finished_mobile", "clip"], ["finished_mobile", "tiktok_sound"]]);
      assert.equal(page.exports(), 1);
      const plain = openPage({ latestFile: file() });
      plain.press();
      await plain.answer(OK("file-1", true));
      assert.equal(plain.now().tiktokSound, null, "a job without that file has no such link");
    }],
    ["schedule: the caption copied, the clip on the way, never the first-clip event", async () => {
      const page = openPage({ latestFile: file(), tailHoldMs: 300 });
      assert.equal(page.now().schedulePost, null);
      page.press();
      await page.answer(OK("file-1", true));
      page.now().schedulePost!();
      const session = sampleSession();
      assert.ok(page.copied[0].startsWith(session.headline.headline), page.copied[0]);
      assert.ok(page.copied[0].includes(session.rows[1].text), "the words of the clip");
      const url = new URL(page.opened[0]);
      assert.equal(url.pathname, "/studio/video-handoff");
      assert.deepEqual(["videoUrl", "title", "durationSec"].map((key) => url.searchParams.get(key)),
        ["https://studio.heroaiengine.com/renders/one.mp4", session.name, "19"]);
      assert.deepEqual(page.said, ["ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"]);
      assert.equal(page.counted.length, 1, "a post that is scheduled is not a download");
      const foreign = openPage({ latestFile: file({ videoUrl: "blob:x" }) });
      foreign.press();
      await foreign.answer(OK("file-1", true));
      foreign.now().schedulePost!();
      assert.deepEqual(foreign.said, ["คัดลอกแคปชันพร้อมแฮชแท็กแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์"]);
    }],

    // ── Share ──────────────────────────────────────────────────────────────
    ["share: loaded only after the hand-over, there only when it can be shared, counted when it was", async () => {
      const page = openPage({ latestFile: file() }, { surface: "finished_mobile", canShare: "yes" });
      await settle();
      assert.deepEqual([page.loads, page.now().share], [[], null], "nothing is loaded before the download was handed over");
      page.press();
      await page.answer(OK("file-1", true));
      await settle();
      assert.deepEqual(page.loads, ["/renders/one.mp4"]);
      page.shareEnds("closed");
      const { share } = page.now();
      share!(); share!();
      await settle();
      assert.deepEqual([page.shared.length, page.counted.length], [1, 1], "closed without choosing: not counted, still there");
      page.shareEnds("done");
      page.now().share!();
      await settle();
      assert.deepEqual(page.counted[1], { surface: "finished_mobile", kind: "share", videoId: "video-1", jobId: "file-1" });
      page.shareEnds("broken");
      page.now().share!();
      await settle();
      assert.equal(page.now().share, null, "a button that does nothing is taken away");
      assert.equal(page.loads.length, 1);
    }],
    ["share: not on a computer, not in a browser that cannot, not when the file does not load", async () => {
      for (const [surface, canShare, loads] of [["finished_desktop", "yes", 0], ["edit_desktop", "yes", 0], ["edit_mobile", "no", 0], ["edit_mobile", "does not load", 1]] as const) {
        storage = new Storage();
        const page = openPage({ latestFile: file() }, { surface, canShare });
        page.press();
        await page.answer(OK("file-1", true));
        await settle();
        assert.deepEqual([page.state(), page.now().share, page.loads.length], ["started", null, loads], `${surface}, ${canShare}`);
      }
    }],
    ["share: a file that came too late is not the file of the next download", async () => {
      const page = openPage({ latestFile: file() }, { surface: "edit_mobile", canShare: "yes" });
      page.press();
      await page.answer(OK("file-1", true));
      page.change({ changes: 1 });
      assert.equal(page.now().share, null);
      page.press();
      await page.answer(OK("file-2"));
      page.change({ latestFile: file({ jobId: "file-2", videoUrl: "/renders/two.mp4" }) });
      await settle();
      page.now().share!();
      assert.deepEqual(page.shared, ["/renders/two.mp4"]);
    }],
    ["the browser's side of share", async () => {
      const clip = new File(["12345"], "คลิป.mp4", { type: "video/mp4" });
      const nobody = {} as Navigator;
      const images = { canShare: () => false, share: async () => {} } as unknown as Navigator;
      const asked: string[] = [];
      const phone = { canShare: ({ files }: ShareData) => { asked.push(files![0].type); return true; }, share: async () => {} } as unknown as Navigator;
      assert.deepEqual([nobody, images, phone].map((one) => browserCanShare(one)), [false, false, true]);
      assert.deepEqual(asked, ["video/mp4"]);
      assert.equal(browserCanShare({ canShare: () => { throw new Error("no"); }, share: async () => {} } as unknown as Navigator), false);

      const answers = (response: () => Response | Promise<Response>) => (async () => response()) as typeof fetch;
      const load = (fetcher: typeof fetch, who = phone) => fetchForSharing("/renders/one.mp4", "คลิป.mp4", new AbortController().signal, fetcher, who);
      const loaded = await load(answers(() => new Response("12345", { headers: { "Content-Type": "application/octet-stream" } })));
      assert.deepEqual([loaded?.name, loaded?.type, loaded?.size], ["คลิป.mp4", "video/mp4", 5]);
      assert.equal(await load(answers(() => new Response("gone", { status: 404 }))), null);
      assert.equal(await load(answers(() => new Response(""))), null, "an empty file");
      assert.equal(await load(answers(() => new Response("<html>", { headers: { "Content-Type": "text/html" } }))), null, "a page instead of a clip");
      assert.equal(await load(answers(() => { throw new TypeError("net"); })), null);
      assert.equal(await load(answers(() => new Response("12345")), images), null, "this very file cannot be shared");

      const ending = (error?: Error) => shareFile(clip, { share: async () => { if (error) throw error; } } as unknown as Navigator);
      assert.equal(await ending(), "done");
      assert.equal(await ending(new DOMException("closed", "AbortError")), "closed");
      assert.equal(await ending(new DOMException("no", "NotAllowedError")), "broken");
      assert.equal(await shareFile(clip, nobody), "broken");
    }],

    // ── The words ──────────────────────────────────────────────────────────
    ["every state: its button and its words, exactly", () => {
      const html = (one: ClipFile, over: Partial<ClipFileStatusProps> = {}) => renderToStaticMarkup(createElement(ClipFileStatus, {
        file: one, surface: "finished_desktop", keepUntil: "2099-12-26T05:00:00.000Z", offline: false, onFixRow: () => {}, ...over,
      }));
      /** What is seen, piece by piece. What is read out by itself stands apart from it. */
      const TOLD = /<p class="sr-only" role="status">([^<]*)<\/p>/;
      const words = (one: ClipFile, over: Partial<ClipFileStatusProps> = {}) =>
        html(one, over).replace(TOLD, "").replace(/<svg[\s\S]*?<\/svg>/g, "").replaceAll("\u00a0", " ").split(/<[^>]+>/).map((piece) => piece.trim()).filter(Boolean).join(" ");
      const of = (name: ClipSampleName, over: Partial<ClipFileStatusProps> = {}) => words(CLIP_SAMPLES[name]().file, over);
      const EDIT = { surface: "edit_desktop" } as const;
      const FAILED = "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ คลิปยังอยู่ครบ";
      const plan = CLIP_SAMPLES.notInPlan().file.message;
      assert.ok(plan, "the server's own sentence");
      for (const [said, expected] of [
        [of("ready"), "ดาวน์โหลดคลิป เก็บไว้ให้ถึง 26 ธ.ค. โหลดเก็บไว้ในเครื่องได้เลย"],
        [of("ready", { keepUntil: null }), "ดาวน์โหลดคลิป"],
        [of("picturesFirst"), "กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที เปิดหน้านี้ค้างไว้"],
        [of("makingFile"), "กำลังเตรียมไฟล์ 40% ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก"],
        [of("makingFileNoNumber"), "กำลังเตรียมไฟล์ ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก"],
        [of("changedElsewhere"), "คลิปนี้ถูกแก้จากที่อื่น โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง ดาวน์โหลดคลิป"],
        [of("emptyRow"), "มีประโยคที่ยังว่างอยู่ ใส่ข้อความก่อนดาวน์โหลด แก้คลิป"],
        [of("threeAtOnce"), "ทำพร้อมกันได้ 3 งาน รอให้เสร็จสักงานก่อน ดาวน์โหลดคลิป"],
        [of("notInPlan"), `${plan} ดูแพ็กเกจ`],
        [words(sampleFile("not_in_plan")), `${FAILED} ดูแพ็กเกจ`],
        [of("refused"), "ไม่พบวิดีโอต้นฉบับ ลองอีกครั้ง"],
        [words(sampleFile("refused")), `${FAILED} ลองอีกครั้ง`],
        [of("loading"), ""],
        // The heading of the finished-clip page says the first words of these two.
        [of("failed"), "คลิปยังอยู่ครบ ลองอีกครั้ง"],
        [of("started"), "เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด ทำคลิปถัดไป ดาวน์โหลดอีกครั้ง ตั้งเวลาโพสต์"],
        [of("startedWithAllLinks", { surface: "finished_mobile" }), "อยู่ในแอปไฟล์ โฟลเดอร์ดาวน์โหลด ทำคลิปถัดไป ดาวน์โหลดอีกครั้ง แชร์หรือเก็บลงรูปภาพ ตั้งเวลาโพสต์ ไฟล์สำหรับใส่เสียงใน TikTok"],
        // The finished-clip page puts its "แก้คลิป" beside the first of them, whatever else is there.
        [of("started", { beside: "แก้คลิป" }), "เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด ทำคลิปถัดไป ดาวน์โหลดอีกครั้ง แก้คลิป ตั้งเวลาโพสต์"],
        [of("started", { beside: "แก้คลิป", offline: true }), "เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด รอเน็ตกลับมา แก้คลิป"],
        // The edit page has no such heading. A clip that can be downloaded has its button only, as in the design.
        [of("failed", EDIT), `${FAILED} ลองอีกครั้ง`],
        [of("started", EDIT), "เริ่มดาวน์โหลดแล้ว เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด ดาวน์โหลดอีกครั้ง ตั้งเวลาโพสต์ ทำคลิปถัดไป"],
        [of("started", { surface: "edit_mobile" }), "เริ่มดาวน์โหลดแล้ว อยู่ในแอปไฟล์ โฟลเดอร์ดาวน์โหลด ดาวน์โหลดอีกครั้ง ตั้งเวลาโพสต์ ทำคลิปถัดไป"],
        [of("makingFile", EDIT), "ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก กำลังเตรียมไฟล์ 40%"],
        [of("ready", EDIT), "ดาวน์โหลดคลิป"],
        [of("changedAfterFile", EDIT), "ดาวน์โหลดคลิป"],
      ]) assert.equal(said, expected);

      // Read out once: the first words too, and no number that would be read again and again.
      const told = (name: ClipSampleName) => TOLD.exec(html(CLIP_SAMPLES[name]().file))![1];
      assert.equal(told("started"), "เริ่มดาวน์โหลดแล้ว เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด");
      assert.equal(told("failed"), FAILED);
      assert.equal(told("makingFile"), "กำลังเตรียมไฟล์ ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก");
      assert.equal(told("ready"), "");

      // Without the net: quiet, whatever it would have asked for. Only a row can still be mended.
      for (const surface of ["finished_desktop", "edit_mobile"] as const) {
        for (const name of ["ready", "started", "failed", "changedElsewhere", "threeAtOnce", "notInPlan", "refused", "emptyRow"] as const) {
          const seen = html(CLIP_SAMPLES[name]().file, { offline: true, surface });
          if (name === "emptyRow") { assert.match(seen, /แก้คลิป/); continue; }
          assert.match(seen, /<button[^>]*class="pk-go"[^>]*aria-disabled="true"[^>]*>[\s\S]*รอเน็ตกลับมา/, name);
          assert.equal(pressMain, null, `${name}: a quiet button does nothing`);
          assert.ok(!/ดาวน์โหลดคลิป|>ลองอีกครั้ง(?!นะ)|ทำคลิปถัดไป|ดาวน์โหลดอีกครั้ง|ตั้งเวลาโพสต์/.test(seen), name);
        }
      }
      assert.equal(of("ready", { offline: true }), "รอเน็ตกลับมา เก็บไว้ให้ถึง 26 ธ.ค. โหลดเก็บไว้ในเครื่องได้เลย", "only the button changes");
      assert.match(of("startedWithAllLinks", { offline: true, surface: "edit_mobile" }), /แชร์หรือเก็บลงรูปภาพ/, "the file for it is here already");

      // Every main button does what it says.
      const pressed: string[] = [];
      const press = (name: ClipSampleName) => {
        const { file: one } = CLIP_SAMPLES[name]();
        html({ ...one, press: () => { pressed.push(name); } }, { onFixRow: (row) => { pressed.push(`row ${row}`); } });
        pressMain!();
      };
      for (const name of ["ready", "failed", "changedElsewhere", "emptyRow", "threeAtOnce", "refused", "started", "notInPlan"] as const) press(name);
      assert.deepEqual(pressed, ["ready", "failed", "changedElsewhere", "row 3", "threeAtOnce", "refused"]);
      assert.deepEqual(went, ["/dashboard", "/pricing"]);
      for (const name of ["picturesFirst", "makingFile", "loading"] as const) {
        for (const over of [{}, EDIT]) assert.ok(!/<button|<a /.test(html(CLIP_SAMPLES[name]().file, over)), `${name}: nothing to press`);
      }

      // The bar has a number only when the job said one.
      assert.match(html(CLIP_SAMPLES.makingFile().file), /role="progressbar"[^>]*aria-valuenow="40"/);
      assert.ok(!/progressbar|cf-line|%/.test(html(CLIP_SAMPLES.makingFileNoNumber().file)));
      assert.ok(!/ในเครื่องแล้ว/.test(Object.values(CLIP_SAMPLES).map((make) => html(make().file)).join("")), "never that the file is in the device");
    }],
  ];

  let failed = 0;
  for (const [name, run] of checks) {
    storage = new Storage();
    try {
      await run();
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL  ${name}\n${error instanceof Error ? error.stack : String(error)}\n`);
    }
  }
  console.log(`\n${failed ? "FAILED" : "PASS"}: ${checks.length - failed} of ${checks.length}`);
  if (failed) process.exit(1);
}

void main().catch((error) => { console.error(error); process.exit(1); });
