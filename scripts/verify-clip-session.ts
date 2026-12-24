/**
 * What the editor asks the server for, and what it posts, when a finished clip is opened, edited and exported.
 *
 * The real `EditorV2Shell` runs in a real browser. Only the clock, the random ids and the server are ours, so every
 * run gives the same requests at the same moment, and the recording holds them as they are: method, address, body,
 * order, and the time since the page opened. Between them stand the props the Shell hands to the page of the finished
 * clip, whenever one of them changes. Not recorded: what `<video>` and `<img>` load by themselves.
 *
 * A page that is given the id of its clip must do what the editor does with the id in its address. That is not
 * recorded but compared, one with the other.
 *
 *   npx tsx scripts/verify-clip-session.ts            compare with scripts/fixtures/clip-session-traffic.json
 *   npx tsx scripts/verify-clip-session.ts --record   write that file again (only when the traffic is meant to change)
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { build, type Plugin } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer";

type Json = Record<string, unknown>;
type Card = { text: string; startMs: number; endMs: number };
type Job = Json & { id: string; status: string; output?: Json | null };
type Project = Json & {
  id: string; status: string; draft: Json; draftRevision: number; activeJobId: string | null; activeExportJobId: string | null;
  /** The draft of the edit as it is stored; `revision` counts on when it is gone. */
  pendingEdit: { baseJobId: string; draft: Json } | null; revision: number;
};
/** What the pretend server starts with. */
type Seed = {
  projects: Record<string, Project>;
  jobs: Record<string, Job>;
  /** The export comes back failed. */
  failExports?: boolean;
  /** Saves of the subtitles fail for as long as this stands. */
  failSaves?: boolean;
  /** The project this browser remembers. */
  lastOpened?: string;
};
type Entry = { step: string } | { at: number; props: Json }
  | { at: number; method: string; path: string; body?: unknown; cache?: string; keepalive?: true };

/** The parts of the page this script works with. */
type ClipPage = {
  /** The latest result of `usePostPhaseEditor` on screen. */
  editor: {
    captions: Card[];
    exp: { phase: string };
    handleCaptionsChange(next: Card[], commit: boolean): void;
    set(key: string, value: unknown): void;
    setHeadlineHook(patch: Json): void;
    setBackgroundMusic(patch: Json): void;
    setWindowEdit(index: number, edit: Json): void;
    applyWindowEdits(): Promise<unknown>;
    exportVideo(): Promise<void>;
  } | null;
  /** Called with the props of every render of the page of the finished clip. */
  hand(props: Json): void;
  fingerprint(operation: string, body: Json): Promise<string>;
  traffic: Entry[];
  problems: string[];
  /** The server's side, for what happens on another device. */
  server: Seed;
  advance(ms: number): Promise<void>;
};
declare global { interface Window { __clip: ClipPage } }

const ROOT = process.cwd();
const V2 = join(ROOT, "src/app/(dashboard)/video-editor/_v2");
const FIXTURE = join(ROOT, "scripts/fixtures/clip-session-traffic.json");
const RECORD = process.argv.includes("--record");

// ── The clips ────────────────────────────────────────────────────────────────────────────────────────────────────

const CARDS: Card[] = [
  { text: "กาแฟดริปแก้วนี้ขมไปไหม", startMs: 0, endMs: 2_400 },
  { text: "ลองพักน้ำเดือดสามสิบวินาที", startMs: 2_400, endMs: 5_200 },
  { text: "แล้วค่อยเทช้าๆ", startMs: 5_200, endMs: 8_000 },
];
const SCRIPT = CARDS.map((card) => card.text).join("\n");
const LOOK = {
  preset: "stroke", effect: "pop", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 80, textColor: "#FFFFFF",
  accentColor: "#FFE500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82, highlightKeywords: false, statCards: false,
};
const AVAILABLE = { status: "available", expiresAt: "2027-01-20T00:00:00.000Z" };

function preview(more: Json = {}): Json {
  return {
    captions: CARDS, voiceUrl: "/renders/voice.mp3", audioDurationMs: 8_000, fullText: CARDS.map((card) => card.text).join(" "),
    config: {
      bgmFile: "/music/calm.mp3", bgmVolume: 0.12,
      bgVideos: [{ start: 0, end: 4, src: "/renders/one.mp4", keyword: "coffee" }, { start: 4, end: 8, src: "/renders/two.mp4", keyword: "kettle" }],
    },
    ...more,
  };
}

function previewJob(id: string, more: Json = {}): Job {
  return {
    id, projectId: "clip", contentPreflightId: null, type: "create", status: "done", currentStep: null, progress: 100, queuePosition: null,
    errorMessage: null, errorCode: null, errorProvider: null, idempotencyKey: `made-${id}`, idempotencyFingerprint: `print-${id}`,
    mediaState: AVAILABLE, output: { version: 2, videoUrl: `/renders/${id}.mp4`, preview: preview(more) },
  };
}

function project(draft: Json = {}, more: Json = {}): Project {
  return {
    id: "clip", title: "กาแฟดริป", status: "post", draftRevision: 4, activeJobId: "preview-1", activeExportJobId: null, latestVideoId: null,
    pendingEdit: null, revision: 3, previewMediaState: AVAILABLE, updatedAt: "2026-12-20T00:00:00.000Z",
    draft: { projectTitle: "กาแฟดริป", mode: "script", script: SCRIPT, ...draft }, ...more,
  };
}

const LOGO = { enabled: true, assetId: "logo-1", position: "top-right", sizePct: 18, opacity: 0.9 };
const AGENT_DRAFT = {
  baseJobId: "preview-1",
  draft: {
    captions: CARDS.map((card, index) => (index === 0 ? { ...card, text: "กาแฟดริปแก้วนี้ขมเพราะอะไร" } : card)), originalCaptions: CARDS,
    cardLen: "sentence", subtitleConfig: { ...LOOK, accentColor: "#22D3EE" }, captionOverrides: {}, tailHoldMs: 500,
    headlineHook: { enabled: true, headline: "ขมเพราะน้ำร้อนไป", subheadline: "", preset: "impact", durationMs: 3_000 },
  },
};

function exportedJob(): Job {
  const captions = CARDS.map((card, index) => (index === 2 ? { ...card, text: "แล้วค่อยเทช้าๆ เป็นวง" } : card));
  return {
    ...previewJob("export-0"), type: "export",
    output: {
      version: 2, videoUrl: "/renders/export-0.mp4", videoId: "video-0", sourceJobId: "preview-1",
      editSnapshot: {
        version: 1, captions, originalCaptions: CARDS, subtitleConfig: LOOK, cardLen: "sentence", captionOverrides: {}, tailHoldMs: 0,
        videoUrl: "/renders/preview-1.mp4", preview: preview({ captions }),
      },
    },
  };
}

// ── What a person does ───────────────────────────────────────────────────────────────────────────────────────────

/** Changes the words of one card, as the caption list does it. */
const say = (index: number, text: string) => (page: Page) => page.evaluate((at, words) => {
  const editor = window.__clip.editor!;
  editor.handleCaptionsChange(editor.captions.map((card, card_) => (card_ === at ? { ...card, text: words } : card)), true);
}, index, text);
const act = (run: () => void | Promise<unknown>) => async (page: Page) => {
  await page.evaluate(`void (${run.toString()})()`);
};
const exportVideo = act(() => window.__clip.editor!.exportVideo());
const press = (text: string) => async (page: Page) => {
  const found = await page.evaluate((label) => {
    const button = Array.from(document.querySelectorAll("button")).find((item) => item.textContent?.trim() === label);
    button?.click();
    return Boolean(button);
  }, text);
  assert.ok(found, `there is no button "${text}" on the page`);
};

type Scenario = {
  name: string;
  seed: Seed;
  /** Default: the editor, with the id of the clip in the address. */
  address?: string;
  phone?: boolean;
  /** What happens, and how long the page is left alone afterwards. The first one is the page that opens. */
  steps: Array<[name: string, wait: number, run?: (page: Page) => Promise<unknown>]>;
};

const SCENARIOS: Scenario[] = [
  {
    name: "plain clip",
    seed: { projects: { clip: project({ logoOverlay: LOGO }) }, jobs: { "preview-1": previewJob("preview-1") } },
    steps: [
      ["open", 4_000],
      ["change a word", 3_000, say(1, "พักน้ำเดือดสามสิบวินาทีก่อน")],
      ["change the look", 3_000, act(() => window.__clip.editor!.set("fontSize", 96))],
      ["change the headline", 3_000, act(() => window.__clip.editor!.setHeadlineHook({ enabled: true, headline: "กาแฟไม่ขมอีกแล้ว" }))],
      ["change the music", 3_000, act(() => window.__clip.editor!.setBackgroundMusic({ track: "/music/bright.mp3", volume: 0.3 }))],
      ["change a picture", 1_000, act(() => window.__clip.editor!.setWindowEdit(1, { src: "/renders/new.mp4", kind: "stock", keyword: "pour over" }))],
      ["put the picture in", 9_000, act(() => window.__clip.editor!.applyWindowEdits())],
      ["change a word and export at once", 20_000, async (page) => { await say(2, "แล้วเทช้าๆ")(page); await exportVideo(page); }],
      ["open the editor again", 3_000, press("แก้ซับต่อ")],
      ["change a word again", 3_000, say(0, "กาแฟดริปแก้วนี้ขมไหม")],
      ["export again", 20_000, exportVideo],
    ],
  },
  {
    // An agent has edited it since the export, so the editor reads the newest draft before it opens.
    name: "exported clip",
    seed: {
      projects: {
        clip: project({}, { status: "exported", activeExportJobId: "export-0", latestVideoId: "video-0", pendingEdit: AGENT_DRAFT }),
      },
      jobs: { "preview-1": previewJob("preview-1"), "export-0": exportedJob() },
    },
    steps: [
      ["open", 4_000],
      ["open the editor", 3_000, press("แก้ซับต่อ")],
      ["change a word", 3_000, say(1, "พักน้ำสามสิบวินาที")],
      ["export", 20_000, exportVideo],
    ],
  },
  {
    name: "clip with an agent's draft",
    seed: { projects: { clip: project({}, { pendingEdit: AGENT_DRAFT }) }, jobs: { "preview-1": previewJob("preview-1") } },
    steps: [
      ["open", 4_000],
      ["change a word", 3_000, say(1, "พักน้ำเดือดก่อนครึ่งนาที")],
      ["the agent changes it too, then export", 6_000, async (page) => {
        await page.evaluate(() => { window.__clip.server.projects.clip!.revision += 1; });
        await exportVideo(page);
      }],
      ["export the newer one", 20_000, exportVideo],
    ],
  },
  {
    name: "own upload",
    seed: {
      projects: { clip: project({ mode: "upload", script: "", clipUrl: "/renders/upload.mp4", clipDurationSec: 8 }) },
      jobs: { "preview-1": previewJob("preview-1", { voiceUrl: "", cutawayPersonRanges: [{ start: 0, end: 2 }] }) },
    },
    steps: [
      ["open", 4_000],
      ["change a word", 3_000, say(0, "แก้วนี้ขมไปไหม")],
      ["export", 20_000, exportVideo],
    ],
  },
  {
    name: "presenter",
    seed: {
      projects: {
        clip: project({ useAvatar: true, avatarId: "avatar-1", avatarEngine: "avatar_iii", avatarMode: "bookend", avatarIntroSecs: 3, avatarTailSecs: 0 }),
      },
      jobs: {
        "preview-1": previewJob("preview-1", {
          avatarModel: "avatar-1", avatarEngine: "avatar_iii", avatarMode: "bookend", avatarIntroSecs: 3, avatarTailSecs: 0,
          avatarVideoUrl: "/renders/avatar.mp4", compositeBaseUrl: "/renders/base.mp4",
        }),
      },
    },
    steps: [
      ["open", 4_000],
      ["change a word", 3_000, say(2, "แล้วค่อยๆ เท")],
      ["export", 20_000, exportVideo],
    ],
  },
  {
    name: "phone, and an export that fails",
    phone: true,
    seed: { projects: { clip: project() }, jobs: { "preview-1": previewJob("preview-1") }, failExports: true },
    steps: [
      ["open", 4_000],
      ["change a word", 3_000, say(1, "พักน้ำไว้ก่อน")],
      ["export", 20_000, exportVideo],
    ],
  },
  {
    name: "preview that is exported by itself",
    seed: {
      projects: { clip: project({ autoExportAfterPreview: true }, { status: "rendering" }) },
      jobs: { "preview-1": { ...previewJob("preview-1"), status: "processing", progress: 40 } },
    },
    steps: [
      ["open while it renders", 4_000],
      ["the render ends", 26_000, (page) => page.evaluate(() => {
        Object.assign(window.__clip.server.jobs["preview-1"]!, { status: "done", progress: 100 });
        window.__clip.server.projects.clip!.status = "post";
      })],
    ],
  },
  {
    name: "a save that fails",
    seed: { projects: { clip: project() }, jobs: { "preview-1": previewJob("preview-1") }, failSaves: true },
    steps: [
      ["open", 4_000],
      ["change a word", 1_500, say(1, "พักน้ำสักครู่")],
      ["the server is back, try again", 4_000, async (page) => {
        await page.evaluate(() => { window.__clip.server.failSaves = false; });
        await press("ลองใหม่")(page);
      }],
    ],
  },
];

/** The clip a page is given or finds in its address, the one this browser had open before, and what then stands on the
 *  page. */
const NOT_THERE = "gone | ไม่พบโปรเจกต์นี้ กรุณาตรวจสอบลิงก์หรือลองใหม่";
const GIVEN = [
  { id: "clip", lastOpened: "other", sees: "clip | กาแฟดริป | ready" },
  { id: "gone", lastOpened: "other", sees: NOT_THERE },
  { id: "gone", lastOpened: "gone", sees: NOT_THERE },
];
const oneClipPage = (address: string, lastOpened: string): Scenario => ({
  name: address, address,
  seed: {
    projects: { clip: project(), other: project({}, { id: "other", title: "ชาไทย" }) }, jobs: { "preview-1": previewJob("preview-1") },
    lastOpened,
  },
  steps: [["open", 4_000]],
});

// ── The page: our clock, our ids, our server ─────────────────────────────────────────────────────────────────────

/** Runs in the page before any script of it. */
function pretend(seed: Seed, firstStep: string) {
  const START = Date.parse("2026-12-24T03:00:00.000Z");
  /** Every answer takes this long, so what the page does meanwhile is in the recording too. */
  const ANSWER_MS = 40;
  let now = START;
  /** Goes up with everything that may lead to more work. */
  let stir = 0;
  /** Work of the browser itself that our clock cannot see. */
  let busy = 0;

  let timers: Array<{ id: number; at: number; run: () => void; every: number }> = [];
  let ids = 0;
  const arm = (run: unknown, ms: unknown, args: unknown[], every: boolean) => {
    stir += 1;
    const wait = Math.max(0, Number(ms) || 0);
    const id = ++ids;
    timers.push({ id, at: now + wait, run: () => { if (typeof run === "function") run(...args); }, every: every ? Math.max(1, wait) : 0 });
    return id;
  };
  const drop = (id: unknown) => { timers = timers.filter((timer) => timer.id !== id); };
  const put = (target: object, name: string, value: unknown) => Object.defineProperty(target, name, { value, configurable: true, writable: true });
  put(window, "setTimeout", (run: unknown, ms?: unknown, ...args: unknown[]) => arm(run, ms, args, false));
  put(window, "setInterval", (run: unknown, ms?: unknown, ...args: unknown[]) => arm(run, ms, args, true));
  put(window, "requestAnimationFrame", (run: (at: number) => void) => arm(() => run(now - START), 16, [], false));
  put(window, "clearTimeout", drop);
  put(window, "clearInterval", drop);
  put(window, "cancelAnimationFrame", drop);
  const RealDate = Date;
  put(window, "Date", class extends RealDate {
    constructor(...args: [] | [number | string]) { if (args.length === 0) super(now); else super(...(args as [number])); }
    static now() { return now; }
  });
  put(performance, "now", () => now - START);
  let random = 0;
  put(Math, "random", () => { random = (random * 1_103_515_245 + 12_345) % 2_147_483_648; return random / 2_147_483_648; });
  let made = 0;
  put(crypto, "randomUUID", () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`);
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  put(crypto.subtle, "digest", (...args: Parameters<SubtleCrypto["digest"]>) => {
    stir += 1; busy += 1;
    return digest(...args).finally(() => { stir += 1; busy -= 1; });
  });
  // React works through message channels. Ours, for waiting, does not count.
  const post = MessagePort.prototype.postMessage as (this: MessagePort, message: unknown) => void;
  put(MessagePort.prototype, "postMessage", function (this: MessagePort, message: unknown) { stir += 1; post.call(this, message); });
  const own = new MessageChannel();
  const turns: Array<() => void> = [];
  own.port1.onmessage = () => turns.shift()?.();
  const turn = () => new Promise<void>((done) => { turns.push(done); post.call(own.port2, 0); });
  const settle = async () => {
    for (let quiet = 0; quiet < 4;) {
      const before = stir;
      await turn();
      quiet = stir === before && busy === 0 ? quiet + 1 : 0;
    }
  };

  const copy = <T,>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);
  const server = copy(seed);
  const handed: Json = {};
  const clip: ClipPage = {
    editor: null, fingerprint: () => Promise.reject(new Error("the bundle did not start")),
    traffic: [{ step: firstStep }], problems: [], server,
    hand(props) {
      const changed: Json = {};
      for (const name of new Set([...Object.keys(handed), ...Object.keys(props)])) {
        const value = props[name];
        // Plain values as they are, the rest by what they are.
        const shown = typeof value === "function" ? "(function)"
          : value === undefined ? "(undefined)"
            : value !== null && typeof value === "object" ? `(${Array.isArray(value) ? "list" : Object.keys(value).sort().join(" ")})`
              : value;
        if (handed[name] !== shown) changed[name] = handed[name] = shown;
      }
      if (Object.keys(changed).length > 0) clip.traffic.push({ at: now - START, props: changed });
    },
    async advance(ms) {
      await settle();
      const until = now + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at || a.id - b.id)[0];
        if (!next) break;
        now = Math.max(now, next.at);
        if (next.every) next.at = now + next.every; else drop(next.id);
        next.run();
        await settle();
      }
      now = until;
    },
  };
  window.__clip = clip;
  window.addEventListener("error", (event) => clip.problems.push(`error: ${event.message}`));
  window.addEventListener("unhandledrejection", (event) => clip.problems.push(`unhandled: ${String(event.reason)}`));

  if (seed.lastOpened) localStorage.setItem("editor-v2-project-id", seed.lastOpened);

  // The server: as much of each route as the editor can tell from outside.
  let exports = 0;
  let renders = 1;
  /** The project as the page may see it: a draft that belongs to another render is not shown. */
  const shown = ({ revision, pendingEdit, ...open }: Project) => ({
    ...open, pendingEdit: pendingEdit?.baseJobId === open.activeJobId ? { revision, ...pendingEdit } : null,
  });
  const answer = async (method: string, path: string, body: Json): Promise<[status: number, body: unknown]> => {
    const [, projectId, part] = /^\/api\/editor-projects\/([^/?]+)(\/subtitle-draft)?$/.exec(path) ?? [];
    if (projectId) {
      const open = server.projects[projectId];
      if (!open) return [404, { error: "not_found" }];
      if (part && method === "PUT") {
        if (server.failSaves) return [500, { error: "unknown" }];
        if (body.baseJobId !== open.activeJobId) return [409, { error: "base_changed" }];
        const live = open.pendingEdit?.baseJobId === open.activeJobId ? open.pendingEdit : null;
        if (open.pendingEdit && !live && !open.pendingEdit.draft.webOnly) return [409, { error: "draft_elsewhere" }];
        if (live && body.expectedRevision !== open.revision) return [409, { error: "stale_revision" }];
        const { captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs } = body;
        const source = server.jobs[String(body.baseJobId)]!.output as { preview: Json };
        open.pendingEdit = {
          baseJobId: String(body.baseJobId),
          draft: {
            ...(live?.draft ?? { webOnly: true, originalCaptions: source.preview.captions }),
            captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs,
          },
        };
        open.revision += 1;
        return [200, { ok: true, revision: open.revision, webOnly: open.pendingEdit.draft.webOnly === true }];
      }
      if (method === "GET") return [200, { project: shown(open) }];
      if (method === "PATCH") {
        if (body.draft) Object.assign(open, { draft: body.draft, draftRevision: body.draftRevision });
        // As on the server: the answer to a save does not speak of the draft of the edit.
        return [200, { project: { ...shown(open), pendingEdit: undefined } }];
      }
    }
    if (path === "/api/videos/jobs" && method === "POST") {
      const source = server.jobs[String(body.sourceJobId)];
      const open = source && server.projects[String(source.projectId)];
      if (!open) return [404, { error: "not_found" }];
      const known = body.expectedPendingRevision;
      // Not even an export that knows of no draft may go around the one that is stored.
      if (known === undefined ? open.pendingEdit?.baseJobId === source.id && body.mode === "export" : known !== open.revision) {
        return [409, { error: "stale_revision" }];
      }
      const operation = body.mode === "export" ? "export" : "broll-rerender";
      const id = operation === "export" ? `export-${++exports}` : `preview-${++renders}`;
      const job: Job = {
        ...source, id, status: "queued", progress: 0, queuePosition: 1, output: null, mediaState: undefined, polls: 0, asked: body,
        type: operation === "export" ? "export" : "create",
        idempotencyKey: body.idempotencyKey, idempotencyFingerprint: await clip.fingerprint(operation, body),
      };
      server.jobs[id] = job;
      if (operation === "export") Object.assign(open, { status: "exporting", activeExportJobId: id });
      return [201, {
        jobId: id, idempotencyKey: job.idempotencyKey, idempotencyFingerprint: job.idempotencyFingerprint, projectId: open.id, type: job.type,
      }];
    }
    const [, jobId] = /^\/api\/videos\/jobs\/([^/?]+)$/.exec(path) ?? [];
    if (jobId && method === "GET") {
      const job = server.jobs[jobId];
      if (!job) return [404, { error: "not_found" }];
      const asked = job.asked as Json | undefined;
      // Waits, works, is done: one step further with every question.
      if (asked && ["queued", "processing"].includes(job.status)) {
        job.polls = Number(job.polls) + 1;
        const open = server.projects[String(job.projectId)]!;
        const source = server.jobs[String(asked.sourceJobId)]!;
        const output = source.output as { videoUrl: string; preview: Json & { config: { bgVideos: Json[] } } };
        if (job.polls === 2) Object.assign(job, { status: "processing", progress: 50, queuePosition: null });
        if (Number(job.polls) > 2 && asked.mode === "export") {
          const snapshot = { ...(asked.editorSnapshot as Json), videoUrl: output.videoUrl, preview: { ...output.preview, captions: (asked.editorSnapshot as Json).captions } };
          if (server.failExports) {
            Object.assign(job, { status: "failed", errorMessage: "เบิร์นซับไม่สำเร็จ", failedExportRecovery: { sourceJobId: source.id, editSnapshot: snapshot } });
            open.status = "post";
          } else {
            Object.assign(job, {
              status: "done", progress: 100, mediaState: source.mediaState,
              output: { version: 2, videoUrl: `/renders/${job.id}.mp4`, videoId: `video-${job.id}`, sourceJobId: source.id, editSnapshot: snapshot },
            });
            // The draft it exported is gone from now on.
            Object.assign(open, { status: "exported", latestVideoId: `video-${job.id}`, pendingEdit: null, revision: open.revision + 1 });
          }
        } else if (Number(job.polls) > 2) {
          const bgVideos = output.preview.config.bgVideos.map((item, index) => {
            const edit = (asked.windowEdits as Json[]).find((change) => change.index === index);
            return edit?.src ? { ...item, src: edit.src } : item;
          });
          Object.assign(job, {
            status: "done", progress: 100, mediaState: source.mediaState,
            output: { version: 2, videoUrl: `/renders/${job.id}.mp4`, preview: { ...output.preview, config: { ...output.preview.config, bgVideos } } },
          });
          open.activeJobId = job.id;
          if (open.pendingEdit) { open.pendingEdit.baseJobId = job.id; open.revision += 1; }
        }
      }
      return [200, { ...job, asked: undefined, polls: undefined }];
    }
    const plain: Record<string, unknown> = {
      "/api/user/me": { id: "account-1", plan: "PRO", effectivePlan: "PRO", role: "USER", brandLibraryAllowed: true, canUseLogoOverlay: true },
      "/api/user/video-settings": { ttsProvider: "gemini", geminiVoiceName: "Kore" },
      "/api/user/brand-assets": { assets: [], defaultLogo: null },
      "/api/user/editor-style-presets": { presets: [] },
      "/api/user/brand-assets/logo-1": {
        asset: { id: "logo-1", displayName: "logo", mimeType: "image/webp", sizeBytes: 2_048, width: 400, height: 200, imageUrl: "/renders/logo.webp" },
      },
      "/api/videos/usage": { plan: "PRO", clipsUsed: 3, clipsLimit: 100 },
      "/api/credits/balance": { granted: 0, promotional: 0, purchased: 0, total: 0, reserved: 0, live: false },
      "/api/music": { tracks: [], userTracks: [] },
      "/api/thai-loanwords": { words: [], compounds: [], denylist: [] },
      "/api/notifications": [],
      "/api/heygen/avatar-info": { name: "Mina", previewImageUrl: "/renders/mina.png" },
      "/api/telemetry": { ok: true },
    };
    const known = path.split("?")[0]!;
    if (known in plain) return [200, plain[known]];
    clip.problems.push(`the pretend server has no answer for ${method} ${path}`);
    return [500, { error: "unknown" }];
  };
  // Telemetry falls back to fetch, where its body can be read.
  put(navigator, "sendBeacon", () => false);
  put(window, "fetch", async (input: unknown, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = String(input);
    const body = typeof init.body === "string" ? JSON.parse(init.body) as Json : undefined;
    if (init.body && !body) clip.problems.push(`${method} ${path} has a body that is not text`);
    clip.traffic.push({
      at: now - START, method, path, ...(body ? { body: copy(body) } : {}),
      ...(init.cache ? { cache: init.cache } : {}), ...(init.keepalive ? { keepalive: true as const } : {}),
    });
    // The editor draws the wave of the voice from its file. There is no file.
    if (path.startsWith("/renders/")) throw new TypeError("Failed to fetch");
    const [status, reply] = copy(await answer(method, path, body ?? {}));
    await new Promise<void>((done, fail) => {
      const stop = () => fail(new DOMException("The page gave this request up", "AbortError"));
      if (init.signal?.aborted) return stop();
      init.signal?.addEventListener("abort", stop);
      arm(done, ANSWER_MS, [], false);
    });
    const response = {
      ok: status < 300, status, headers: new Headers({ "Content-Type": "application/json" }),
      json: async () => copy(reply), text: async () => JSON.stringify(reply), clone: () => response,
    };
    return response;
  });
}

// ── The bundle ───────────────────────────────────────────────────────────────────────────────────────────────────

const ENTRY = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { EditorV2Shell } from ${JSON.stringify(join(V2, "EditorV2Shell.tsx"))};
  import { useClipSession } from ${JSON.stringify(join(V2, "use-clip-session.ts"))};
  import { fingerprintVideoJobRequest } from ${JSON.stringify(join(ROOT, "src/lib/video-job-idempotency.ts"))};
  window.__clip.fingerprint = fingerprintVideoJobRequest;
  // A page of one clip: given the id behind the "#", or left to find it as the editor does.
  function OneClip({ projectId }) {
    const { project } = useClipSession({ projectId });
    const state = project.recovery.status === "load-error" ? [project.recovery.message] : [project.projectTitle, project.projectInitialization];
    return <p>{[project.projectId, ...state].join(" | ")}</p>;
  }
  createRoot(document.getElementById("root")).render(
    location.pathname === "/clip" ? <OneClip projectId={location.hash.slice(1) || undefined} /> : <EditorV2Shell />,
  );
`;

/** The real modules, watched: what the Shell hands to the page of the finished clip, and the editor on it. */
const WATCHED: Record<string, string> = {
  PostPhase: "export function PostPhase(props) { window.__clip.hand(props); return <real.PostPhase {...props} />; }",
  PostPhaseMobile: "export function PostPhaseMobile(props) { window.__clip.hand(props); return <real.PostPhaseMobile {...props} />; }",
  usePostPhaseEditor: `export function usePostPhaseEditor(...args) {
    const editor = real.usePostPhaseEditor(...args);
    window.__clip.editor = editor;
    React.useEffect(() => () => { window.__clip.editor = null; }, []);
    return editor;
  }`,
};
const STUBS: Record<string, string> = {
  "@clerk/nextjs": "export const getToken = async () => null; export const useClerk = () => ({ signOut: async () => {} });",
  "next/navigation": "const router = { push() {}, replace() {}, refresh() {}, back() {} }; export const useRouter = () => router; export const usePathname = () => '/video-editor';",
  "next/font/google": "export const Kanit = () => ({ variable: 'kanit' }); export const Noto_Sans_Thai = () => ({ variable: 'noto' });",
  "next/link": "import React from 'react'; export default (props) => React.createElement('a', props, props.children);",
  "next/image": "import React from 'react'; export default (props) => React.createElement('img', { src: props.src, alt: props.alt });",
};
const plugin: Plugin = {
  name: "clip-session",
  setup(bundler) {
    bundler.onResolve({ filter: /^(@clerk\/nextjs|next\/(navigation|font\/google|link|image))$/ }, ({ path }) => ({ path, namespace: "stub" }));
    bundler.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: STUBS[path]!, loader: "js", resolveDir: ROOT }));
    bundler.onResolve({ filter: /^\.\/(PostPhase|PostPhaseMobile|usePostPhaseEditor)$/ }, ({ path }) => ({ path: path.slice(2), namespace: "watched" }));
    bundler.onLoad({ filter: /.*/, namespace: "watched" }, ({ path }) => {
      const file = JSON.stringify(join(V2, `${path}${path.startsWith("use") ? ".ts" : ".tsx"}`));
      return { contents: `import React from "react"; import * as real from ${file}; export * from ${file}; ${WATCHED[path]}`, loader: "jsx", resolveDir: ROOT };
    });
  },
};

async function bundle(): Promise<string> {
  const result = await build({
    stdin: { contents: ENTRY, loader: "tsx", resolveDir: ROOT, sourcefile: "clip-session-page.tsx" },
    bundle: true, write: false, platform: "browser", format: "iife", logLevel: "error",
    banner: { js: 'var process = { env: { NODE_ENV: "production", NEXT_PUBLIC_BROLL_WINDOW_EDIT: "1" } };' },
    define: { "process.env.NODE_ENV": '"production"' },
    alias: {
      react: join(ROOT, "node_modules/next/dist/compiled/react"),
      "react-dom": join(ROOT, "node_modules/next/dist/compiled/react-dom"),
    },
    plugins: [plugin],
  });
  return result.outputFiles[0]!.text;
}

// ── Playing a scenario ───────────────────────────────────────────────────────────────────────────────────────────

async function play(browser: Browser, origin: string, scenario: Scenario): Promise<{ traffic: Entry[]; screen: string }> {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  try {
    await page.setViewport(scenario.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    // The compiler of this script wraps functions in a helper the page does not have.
    await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
    await page.evaluateOnNewDocument(pretend, scenario.seed, scenario.steps[0]![0]);
    const errors: string[] = [];
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`${origin}${scenario.address ?? "/video-editor?projectId=clip"}`, { waitUntil: "domcontentloaded" });
    for (const [index, [name, wait, run]] of scenario.steps.entries()) {
      if (index > 0) await page.evaluate((step) => { window.__clip.traffic.push({ step }); }, name);
      try {
        await run?.(page);
        await page.evaluate((ms) => window.__clip.advance(ms), wait);
      } catch (error) {
        const text = await page.evaluate(() => document.body.innerText.slice(0, 600)).catch(() => "");
        throw new Error(`${scenario.name}, "${name}": ${String(error)}\non screen: ${text}`, { cause: error });
      }
    }
    const { traffic, problems, screen } = await page.evaluate(() => ({
      traffic: window.__clip.traffic, problems: window.__clip.problems, screen: document.body.innerText.trim(),
    }));
    assert.deepEqual([...problems, ...errors], [], `${scenario.name}: the page ran into problems`);
    return { traffic, screen };
  } finally {
    await context.close();
  }
}

/** One request on one line: a change of the traffic shows as the requests it changed. */
function write(recordings: Record<string, Entry[]>): string {
  const lines = Object.entries(recordings).map(([name, traffic]) => (
    `  ${JSON.stringify(name)}: [\n${traffic.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n")}\n  ]`
  ));
  return `{\n${lines.join(",\n")}\n}\n`;
}

function compare(name: string, now: Entry[], before: Entry[]) {
  const said = (entry: Entry | undefined) => (!entry ? "nothing" : "step" in entry ? `step "${entry.step}"`
    : `${entry.at} ms ${"props" in entry ? `other props (${Object.keys(entry.props).join(" ")})` : `${entry.method} ${entry.path}`}`);
  let step = "";
  for (let index = 0; index < Math.max(now.length, before.length); index += 1) {
    const [is, was] = [now[index], before[index]];
    if (is && "step" in is) step = is.step;
    assert.deepEqual(is, was, `${name}, "${step}", line ${index + 1}: recorded was ${said(was)}, now it is ${said(is)}`);
  }
}

async function checkGiven(browser: Browser, origin: string, { id, lastOpened, sees }: (typeof GIVEN)[number]) {
  const [address, given] = await Promise.all([
    play(browser, origin, oneClipPage(`/clip?projectId=${id}`, lastOpened)),
    play(browser, origin, oneClipPage(`/clip?projectId=other#${id}`, lastOpened)),
  ]);
  assert.equal(address.screen, sees, `"${id}" in the address`);
  assert.equal(given.screen, sees, `"${id}" given to the page`);
  compare(`"${id}" given to the page, against "${id}" in the address`, given.traffic, address.traffic);
  assert.deepEqual(given.traffic.filter((entry) => "path" in entry && /other|editor-projects($|\?)/.test(entry.path)), [], "never another clip");
}

async function main() {
  const script = await bundle();
  // Films never arrive and never fail, so no player says that the clip is gone.
  const server = createServer((request, response) => {
    if (request.url === "/bundle.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(script);
    } else if (!request.url?.startsWith("/renders/") && !request.url?.startsWith("/music/")) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end('<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script>');
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || (process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : await puppeteer.executablePath()),
    headless: true, args: ["--no-sandbox"],
  });
  let failed = 0;
  try {
    const [played, given] = await Promise.all([
      Promise.allSettled(SCENARIOS.map((scenario) => play(browser, origin, scenario))),
      Promise.allSettled(GIVEN.map((page) => checkGiven(browser, origin, page))),
    ]);
    const say = (error: unknown) => { failed += 1; console.error(`FAILED: ${error instanceof Error ? error.message : String(error)}`); };
    const recordings: Record<string, Entry[]> = {};
    const before = RECORD ? {} : JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, Entry[]>;
    if (!RECORD) assert.deepEqual(Object.keys(before), SCENARIOS.map(({ name }) => name), "the recording has these clips");
    played.forEach((result, index) => {
      const { name } = SCENARIOS[index]!;
      try {
        if (result.status === "rejected") throw result.reason;
        const { traffic } = result.value;
        recordings[name] = traffic;
        if (!RECORD) compare(name, traffic, before[name]!);
        console.log(`ok: ${name}, ${traffic.filter((entry) => "method" in entry).length} requests${RECORD ? "" : " as recorded"}`);
      } catch (error) {
        say(error);
      }
    });
    given.forEach((result, index) => {
      const { id, lastOpened } = GIVEN[index]!;
      if (result.status === "rejected") say(result.reason);
      else console.log(`ok: "${id}" given to a page is the same as "${id}" in the address, after "${lastOpened}" was open`);
    });
    if (RECORD && !failed) writeFileSync(FIXTURE, write(recordings));
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
  if (failed) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
