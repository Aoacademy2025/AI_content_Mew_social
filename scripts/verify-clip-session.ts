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
 * The session of the clip pages (`forClip`) is not recorded either: `CLIP_PAGE` presses and types on it and says what
 * must come of it. Nothing is mounted again between the steps, except where a reload is the point.
 *
 *   npx tsx scripts/verify-clip-session.ts            compare with scripts/fixtures/clip-session-traffic.json
 *   npx tsx scripts/verify-clip-session.ts --record   write that file again (only when the traffic is meant to change)
 *   npx tsx scripts/verify-clip-session.ts --clip=…   only the clip pages with these words in their name
 *   npx tsx scripts/verify-clip-session.ts --plain    only what needs no browser
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { build, type Plugin } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer";
import { verifySubtitleSaveQueue } from "./verify-subtitle-save-queue";
import { editorClerkStub, editorFontsStub } from "./editor-browser-stubs";
import type { ClipExportResult, ClipSessionFromHook, WebDraftAdditions } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import {
  applyPicturesPatch, draftAdditions, mergePictures, picturesDiff, savedPictures, type DraftPictures,
} from "@/app/(dashboard)/video-editor/_v2/pending-edit-view";
import { hasUnsavedSubtitleChanges, readSubtitleDraft, rekeySubtitleDraft, writeSubtitleDraft } from "@/app/(dashboard)/video-editor/_v2/subtitle-draft-storage";
import { createSubtitleSaveQueue, subtitleSaveBody } from "@/app/(dashboard)/video-editor/_v2/subtitle-save-queue";
import { normalizeHeadlineHookDraft } from "@/lib/headline-hook";
import { DEFAULT_V2_SUB } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import type { WindowEdit } from "@/app/(dashboard)/video-editor/_v2/usePostPhaseEditor";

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
  /** A string: what the machine says about it. */
  failExports?: boolean | string;
  /** Saves of the subtitles fail for as long as this stands. "no net": they do not get there. "pictures": only those
   *  with pictures in them, as if the server broke on one. "answers": they arrive, but nobody hears of it.
   *  "off": saving is switched off. */
  failSaves?: boolean | "no net" | "pictures" | "answers" | "off";
  /** Saves of the project itself (`PATCH /api/editor-projects/:id`) fail while this stands. */
  failProjectSaves?: boolean;
  /** What the server says to a save with pictures in it, for as long as this stands. */
  refusesPictures?: { status: number; body: Json } | null;
  /** The files of these first pictures are gone. */
  filesGone?: string[];
  /** The project this browser remembers. */
  lastOpened?: string;
  /** What meets the next orders of a job, one after the other. "lost": it is done, but the answer never arrives.
   *  "no net": it does not even get there. Then the server answers by itself again. */
  meets?: Array<"lost" | "no net" | { status: number; body: Json }>;
  /** What becomes of a change of pictures. Default: it is made. */
  renders?: { status: "failed" | "canceled"; errorMessage: string | null };
  /** Jobs stay where they are for as long as this stands. */
  held?: boolean;
  /** Reading a job or a project fails for as long as this stands. */
  failReads?: boolean;
  /** So many readings of a project still succeed, and then no more. */
  projectReads?: number;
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
  /** The latest session of a clip page, and every status it had. */
  session: ClipSessionFromHook | null;
  statuses: string[];
  /** What the presses on "download" came to, in their order. Null while one is under way. */
  answers: Array<ClipExportResult | { threw: string } | null>;
  /** How often the run for recovered pictures was called. */
  ran: number;
  /** Toasts there were. */
  toasts(): string[];
  /** The server finishes a job by itself, without being asked about it. */
  finish(jobId: string): void;
  /** Keeps the server over a reload. */
  keep(): void;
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

// ── The session of a clip page ───────────────────────────────────────────────────────────────────────────────────

/** A clip page and a person on it. */
class Clip {
  /** How often the browser asked whether to leave: something is not saved. It is always left. */
  warned = 0;
  constructor(readonly page: Page) {
    page.on("dialog", (dialog) => { this.warned += 1; void dialog.accept(); });
  }
  wait(ms: number) { return this.page.evaluate((time) => window.__clip.advance(time), ms); }
  /** Runs in the page: reads or uses the session, or changes something on the server. */
  on<T>(run: (session: ClipSessionFromHook, server: Seed, given: never) => T | Promise<T>, given?: unknown): Promise<T> {
    return this.page.evaluate(`(${run.toString()})(window.__clip.session, window.__clip.server, ${JSON.stringify(given ?? null)})`) as Promise<T>;
  }
  words(index: number, text: string) {
    return this.on((session, _server, [at, words]: [number, string]) => session.setWords({
      captions: session.captions.map((card, place) => (place === at ? { ...card, text: words } : card)), overrides: session.overrides,
    }), [index, text]);
  }
  /** What `saveNow` says within this time. Null: nothing yet. */
  saveNow(ms: number) {
    return this.page.evaluate(async (time) => {
      let all: boolean | null = null;
      void window.__clip.session!.saveNow().then((saved) => { all = saved; });
      await window.__clip.advance(time);
      return all as boolean | null;
    }, ms);
  }
  /** Presses "download". What comes of it stands in `answers`. */
  press() {
    return this.page.evaluate(() => {
      const { answers, session } = window.__clip;
      const place = answers.push(null) - 1;
      session!.exportNow({ picturesConfirmed: true }).then(
        (answer) => { answers[place] = answer; }, (error: unknown) => { answers[place] = { threw: String(error) }; },
      );
    });
  }
  async answers() { return this.page.evaluate(() => window.__clip.answers); }
  /** The orders of jobs so far, as they were sent. */
  async orders(mode?: "export" | "broll-rerender"): Promise<Json[]> {
    const traffic = await this.page.evaluate(() => window.__clip.traffic);
    return traffic.flatMap((entry) => ("method" in entry && entry.method === "POST" && entry.path === "/api/videos/jobs" ? [entry.body as Json] : []))
      .filter((order) => !mode || order.mode === mode);
  }
  /** What was sent to be saved so far. */
  async saves(): Promise<Json[]> {
    const traffic = await this.page.evaluate(() => window.__clip.traffic);
    return traffic.flatMap((entry) => ("method" in entry && entry.path.endsWith("/subtitle-draft") ? [entry.body as Json] : []));
  }
  /** The pictures, the words and the tools as they stand on the page. */
  sees() {
    return this.on((s) => ({
      pictures: s.windows.map((w) => w.picture?.src.split("/").at(-1)), waits: s.windows.map((w) => w.edit !== null),
      words: s.captions.map((card) => card.text), headline: s.headline.enabled ? s.headline.headline : null,
      music: s.music.value.track, logo: s.logo?.assetId ?? null, save: s.save, offered: Boolean(s.restore),
    }));
  }
  /** The draft as the server has it. */
  stored() {
    return this.on((_s, server) => {
      const { pendingEdit, revision } = server.projects.clip!;
      if (!pendingEdit) return null;
      const draft = pendingEdit.draft as { captions: Card[]; windowEdits?: Json[] } & Json;
      return {
        revision, pictures: Object.fromEntries((draft.windowEdits ?? []).map(({ index, src }) => [index, String(src).split("/").at(-1)])),
        words: draft.captions.map((card) => card.text),
        headline: (draft.headlineHook as { headline?: string } | undefined)?.headline ?? null,
      };
    });
  }
  /** Something else writes the draft: an agent, or the same person on another device. */
  elsewhere(pendingEdit: Project["pendingEdit"]) {
    return this.on((_s, server, draft: never) => {
      Object.assign(server.projects.clip!, { pendingEdit: draft, revision: server.projects.clip!.revision + 1 });
    }, pendingEdit);
  }
  /** As if the page had closed one moment before this order of pictures went out. */
  unsend(jobId: string) {
    return this.on((_s, server, id: string) => {
      const key = "editor-v2-broll-apply:account-1:clip";
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), jobId: null, expectedPendingRevision: "unsent" }));
      delete server.jobs[id];
    }, jobId);
  }
  pick(index: number, name: string) {
    return this.on((s, _server, [at, src]: [number, string]) => s.setPicture(at, { kind: "stock", src, keyword: "pour over", clipDuration: 9 }), [index, `/api/stocks/${name}.mp4`]);
  }
  /** The words and pictures this browser keeps for itself. */
  kept() { return this.page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("editor-v2-subtitle-draft:"))); }
  remembered() { return this.page.evaluate(() => localStorage.getItem("editor-v2-job:clip")); }
  finish(jobId: string) { return this.page.evaluate((id) => window.__clip.finish(id), jobId); }
  async reload() {
    await this.page.evaluate(() => window.__clip.keep());
    await this.page.reload({ waitUntil: "domcontentloaded" });
  }
}

const TEXT = (order: Json | undefined) => (order!.editorSnapshot as { captions: Card[] }).captions.map((card) => card.text);
const HEADLINE = (order: Json | undefined) => (order!.subtitleOverlayConfig as { headlineHook?: { headline?: string } }).headlineHook?.headline;
const plainSeed = (more: Partial<Seed> = {}, draft: Json = {}): Seed => ({
  projects: { clip: project(draft) }, jobs: { "preview-1": previewJob("preview-1") }, ...more,
});
const exportedSeed = (more: Json = {}, seed: Partial<Seed> = {}): Seed => ({
  projects: { clip: project({}, { status: "exported", activeExportJobId: "export-0", latestVideoId: "video-0", ...more }) },
  jobs: { "preview-1": previewJob("preview-1"), "export-0": exportedJob() }, ...seed,
});
const [FIRST, SECOND, THIRD] = CARDS.map((card) => card.text) as [string, string, string];
const ok = (jobId: string, reused = false) => ({ ok: true, jobId, reused });
const refused = (code: string, message: string | null = null, more: Json = {}) => ({ ok: false, code, message, ...more });
const newPicture = (clip: Clip, src = "/renders/new.mp4") => clip.on((session, _server, given: string) => (
  session.setPicture(1, { kind: "stock", src: given, keyword: "pour over", clipDuration: 9 })), src);

/** The films under the addresses the server gives back in a draft. */
const FILMS = { bgmFile: "/music/calm.mp3", bgmVolume: 0.12, bgVideos: [
  { start: 0, end: 4, src: "/api/renders/one.mp4", keyword: "coffee" }, { start: 4, end: 8, src: "/api/renders/two.mp4", keyword: "kettle" },
] };
const savingSeed = (more: Partial<Seed> = {}, clip: Json = {}, draft: Json = {}): Seed => ({
  projects: { clip: project(draft, clip) }, jobs: { "preview-1": previewJob("preview-1", { config: FILMS }) }, ...more,
});
const storedPicture = (index: number, name: string, more: Json = {}): Json => (
  { index, src: `/api/stocks/${name}.mp4`, keyword: name, replacementKind: "stock", clipDuration: 9, ...more });
/** The person's own draft, as another device would have saved it. */
const ownDraft = (windowEdits: Json[], words: string[] = [], more: Json = {}): NonNullable<Project["pendingEdit"]> => ({
  baseJobId: "preview-1",
  draft: {
    webOnly: true, captions: CARDS.map((card, index) => ({ ...card, text: words[index] ?? card.text })), originalCaptions: CARDS,
    cardLen: "sentence", subtitleConfig: LOOK, captionOverrides: {}, tailHoldMs: 0, windowEdits, ...more,
  },
});
const agentDraft = (windowEdits: Json[], more: Json = {}): NonNullable<Project["pendingEdit"]> => ({
  ...AGENT_DRAFT, draft: {
    ...AGENT_DRAFT.draft, windowEdits,
    agentChanges: { windows: windowEdits.map(({ index }) => index), text: [{ startMs: 0, endMs: 2_400 }], other: ["headline", "look"] }, ...more,
  },
});
const AGENT_WORDS = "กาแฟดริปแก้วนี้ขมเพราะอะไร";
const SCENE = { templateId: "doodle.hook-character", props: { title: "พักน้ำ 30 วินาที" } };

/** Long enough for a job to be made and heard of. */
const MADE = 17_000;
// ── Without a browser: what a save carries, and what comes of two versions ────────────────────

const WORDS = { captions: [{ text: "one", startMs: 0, endMs: 4_000 }], overrides: {}, cfg: DEFAULT_V2_SUB, cardLen: "sentence" as const, tailHoldMs: 0 };
const pictures = (windows: Array<[number, WindowEdit]>, overlays: DraftPictures["overlays"] = null): DraftPictures => ({ windows: new Map(windows), overlays });
const NO_OVERLAYS = { headlineHook: null, logoOverlay: null, backgroundMusic: null };
const STOCK = (name: string): WindowEdit => ({ src: `/api/stocks/${name}.mp4`, keyword: name, clipDuration: 9, kind: "stock" });
const AGENT_HEADLINE = normalizeHeadlineHookDraft({ enabled: true, headline: "Agent headline", subheadline: "", preset: "impact" }, 8_000)!;
const MUSIC = (track: string) => ({ track, volume: 0.2, ducking: true });

/** A queue with its own clock and a server that answers with `reply`. */
type Reply = { status: number; body: Json } | "no net";
function queueWith(reply: (body: Json, turn: number) => Reply | Promise<Reply>) {
  let now = 0;
  let timers: Array<{ at: number; run: () => void }> = [];
  const sent: Array<{ at: number; body: Json; keepalive: boolean }> = [];
  const saves: Array<{ words: string; additions: unknown }> = [];
  let [status, isOff] = ["idle", false];
  const queue = createSubtitleSaveQueue({
    clock: {
      setTimeout: (run, ms) => { const timer = { at: now + ms, run }; timers.push(timer); return timer; },
      clearTimeout: (timer) => { timers = timers.filter((other) => other !== timer); },
    },
    transport: async (request, { keepalive }) => {
      const body = JSON.parse(subtitleSaveBody(request)) as Json;
      sent.push({ at: now, body, keepalive });
      const answer = await reply(body, sent.length);
      if (answer === "no net") throw new TypeError("Failed to fetch");
      return answer;
    },
    onStatus: (next, off) => { [status, isOff] = [next, off]; },
    onSaved: ({ state }, _saved, additions) => { saves.push({ words: state.captions[0]!.text, additions }); },
  });
  const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };
  return {
    queue, sent, saves, status: () => status, isOff: () => isOff,
    push(text: string, additions?: WebDraftAdditions) {
      queue.push({
        baseJobId: "job", expectedRevision: null, originalCaptions: [], state: { ...WORDS, captions: [{ ...WORDS.captions[0]!, text }] },
        ...(additions ? { additions: () => additions } : {}),
      });
    },
    async wait(ms: number) {
      const end = now + ms;
      await settle();
      for (;;) {
        const next = timers.filter(({ at }) => at <= end).sort((left, right) => left.at - right.at)[0];
        if (!next) break;
        now = next.at;
        timers = timers.filter((timer) => timer !== next);
        next.run();
        await settle();
      }
      now = end;
    },
  };
}
const yes = (revision: number) => ({ status: 200, body: { ok: true, revision, webOnly: true } });
const withPicture = (name: string): WebDraftAdditions => ({ windows: [{ index: 1, edit: { src: `/api/stocks/${name}.mp4`, replacementKind: "stock" } }] });
const said = (sent: Array<{ body: Json }>) => sent.map(({ body }) => [
  (body.captions as Array<{ text: string }>)[0]!.text, ...("windows" in body ? ["windows"] : []), ...("overlays" in body ? ["overlays"] : []),
].join(" + "));

const PLAIN: Array<{ name: string; run: () => void | Promise<void> }> = [
  { name: "the latest edit survives retries, late answers and page restores", run: verifySubtitleSaveQueue },
  {
    name: "a save without pictures is byte for byte what it always was, and says that its captions have no look",
    async run() {
      assert.equal(subtitleSaveBody({ baseJobId: "job", expectedRevision: 4, state: { ...WORDS, pictures: pictures([[1, STOCK("new")]]) } }), JSON.stringify({
        baseJobId: "job", expectedRevision: 4, captions: WORDS.captions, captionOverrides: {}, subtitleConfig: { ...WORDS.cfg, look: null }, cardLen: "sentence", tailHoldMs: 0,
      }));
    },
  },
  {
    name: "pictures switched off on the server: the words go once more without them, and it is not called saved",
    async run() {
      const q = queueWith((body, turn) => ("windows" in body ? { status: 503, body: { error: "disabled" } } : yes(turn)));
      q.push("typed", { ...withPicture("new"), overlays: { backgroundMusic: null } });
      await q.wait(1_000);
      assert.deepEqual(said(q.sent), ["typed + windows + overlays", "typed + overlays"], "at once, and the overlays with it");
      assert.deepEqual(q.saves.map(({ additions }) => additions), [{ overlays: { backgroundMusic: null } }], "it says what was saved");
      assert.equal(q.status(), "error", "the pictures are not saved");
      q.push("typed on", withPicture("new"));
      await q.wait(60_000);
      assert.deepEqual(said(q.sent).slice(2), ["typed on"], "and they are not offered again");
      assert.equal(q.status(), "error");
      assert.equal(q.isOff(), false, "words are still saved");
      q.push("no pictures any more", { windows: [] });
      await q.wait(1_000);
      assert.deepEqual([said(q.sent).at(-1), q.status()], ["no pictures any more", "saved"], "nothing is held back any more");
    },
  },
  {
    name: "all saving switched off",
    async run() {
      const q = queueWith(() => ({ status: 503, body: { error: "disabled" } }));
      q.push("typed", withPicture("new"));
      await q.wait(60_000);
      assert.deepEqual([said(q.sent), q.status(), q.isOff()], [["typed + windows", "typed"], "idle", true]);
    },
  },
  {
    name: "one picture is refused: the words are saved, the same pictures are not sent again, others are",
    async run() {
      const q = queueWith((body, turn) => (JSON.stringify(body).includes("bad") ? { status: 400, body: { error: "invalid_window_media" } } : yes(turn)));
      q.push("typed", withPicture("bad"));
      await q.wait(1_000);
      q.push("typed on", withPicture("bad"));
      await q.wait(1_000);
      assert.deepEqual([said(q.sent), q.status()], [["typed + windows", "typed", "typed on"], "error"]);
      q.push("typed on", withPicture("good"));
      await q.wait(1_000);
      assert.deepEqual([said(q.sent).slice(3), q.status()], [["typed on + windows"], "saved"]);
    },
  },
  {
    name: "a headline is refused: the pictures are saved all the same; a draft that is too large: the words alone",
    async run() {
      const q = queueWith((body, turn) => ("overlays" in body ? { status: 400, body: { error: "invalid_overlays" } } : yes(turn)));
      q.push("typed", { ...withPicture("new"), overlays: { headlineHook: null } });
      await q.wait(1_000);
      assert.deepEqual([said(q.sent), q.status()], [["typed + windows + overlays", "typed + windows"], "error"]);
      const large = queueWith((body, turn) => ("windows" in body || "overlays" in body ? { status: 413, body: { error: "draft_too_large" } } : yes(turn)));
      large.push("typed", { ...withPicture("new"), overlays: { headlineHook: null } });
      await large.wait(1_000);
      assert.deepEqual([said(large.sent), large.status()], [["typed + windows + overlays", "typed"], "error"]);
    },
  },
  {
    name: "the words are what is refused: it stops, and the pictures are not blamed for it",
    async run() {
      const q = queueWith((body, turn) => (JSON.stringify(body).includes("wrong") ? { status: 400, body: { error: "invalid_draft" } } : yes(turn)));
      q.push("wrong", withPicture("new"));
      await q.wait(60_000);
      assert.deepEqual([said(q.sent), q.status()], [["wrong + windows", "wrong"], "error"]);
      q.push("right", withPicture("new"));
      await q.wait(1_000);
      assert.deepEqual([said(q.sent).slice(2), q.status()], [["right + windows"], "saved"]);
    },
  },
  {
    name: "the server breaks on the pictures: the words are saved next, the pictures are tried again later",
    async run() {
      let broken = true;
      const q = queueWith((body, turn) => ("windows" in body && broken ? { status: 500, body: { error: "unknown" } } : yes(turn)));
      q.push("typed", withPicture("new"));
      await q.wait(4_500);
      assert.deepEqual([said(q.sent), q.saves.length, q.status()], [["typed + windows", "typed"], 1, "error"], "within five seconds");
      await q.wait(12_000);
      assert.deepEqual(said(q.sent).slice(2, 3), ["typed + windows"], "once more by itself");
      broken = false;
      await q.wait(60_000);
      assert.deepEqual([said(q.sent).at(-1), q.status()], ["typed + windows", "saved"]);
    },
  },
  {
    name: "the words alone are still on their way when the pictures may go again: the pictures follow, and it does not stay unsaved",
    async run() {
      let arrive = () => {};
      const slow = new Promise<void>((resolve) => { arrive = resolve; });
      const q = queueWith((_body, turn) => (turn === 1 ? { status: 500, body: { error: "unknown" } } : turn === 2 ? slow.then(() => yes(turn)) : yes(turn)));
      q.push("typed", withPicture("new"));
      await q.wait(40_000);
      assert.deepEqual(said(q.sent), ["typed + windows", "typed"], "one after the other");
      arrive();
      await q.wait(0);
      assert.deepEqual([said(q.sent).slice(2), q.status()], [["typed + windows"], "saved"]);
    },
  },
  {
    name: "no net is not the fault of a picture",
    async run() {
      let net = false;
      const q = queueWith((_body, turn) => (net ? yes(turn) : "no net"));
      q.push("typed", withPicture("new"));
      await q.wait(20_000);
      net = true;
      q.queue.wake();
      await q.wait(0);
      assert.deepEqual([said(q.sent).at(-1), q.status()], ["typed + windows", "saved"]);
    },
  },
  {
    name: "the page closes: pictures that do not fit into the last request leave the words in it",
    async run() {
      const q = queueWith((_body, turn) => yes(turn));
      q.push("typed", { windows: Array.from({ length: 900 }, (_, index) => ({ index, edit: { src: `/api/stocks/${"x".repeat(40)}${index}.mp4` } })) });
      q.queue.pageHide();
      assert.deepEqual([said(q.sent), q.sent[0]!.keepalive], [["typed"], true]);
      const small = queueWith((_body, turn) => yes(turn));
      small.push("typed", withPicture("new"));
      small.queue.pageHide();
      assert.deepEqual(said(small.sent), ["typed + windows"]);
    },
  },
  {
    name: "two versions of the pictures become one, and what is lost comes back",
    run() {
      const base = pictures([[1, STOCK("base")], [2, { fit: "contain" }]]);
      const mine = pictures([[1, { ...STOCK("mine"), label: "Mine" }], [2, { fit: "contain" }], [3, { ...STOCK("three"), label: "Three" }], [4, { transition: "dissolve" }]]);
      const theirs = pictures([[1, { ...STOCK("theirs"), enabled: false }], [4, { fit: "contain" }], [5, STOCK("five")]]);
      const { merged, lost } = mergePictures(base, mine, theirs);
      assert.deepEqual([...merged.windows].sort(([left], [right]) => left - right), [
        [1, { ...STOCK("theirs"), enabled: false }], [3, { ...STOCK("three"), label: "Three" }], [4, { transition: "dissolve", fit: "contain" }], [5, STOCK("five")],
      ], "what one of them changed is in it; what both changed is theirs; what they took away is gone");
      assert.deepEqual(lost, { windows: [[1, { picture: { ...STOCK("mine"), label: "Mine" } }]], overlays: {} });
      assert.deepEqual(applyPicturesPatch(merged, lost!).windows.get(1), { ...STOCK("mine"), label: "Mine", enabled: false }, "put back");
      assert.equal(mergePictures(base, base, theirs).lost, null);
      const arrived = mergePictures(base, mine, pictures([[1, STOCK("base")], [2, { fit: "contain" }], [6, STOCK("import")]]), { mineWins: true });
      assert.deepEqual([[...arrived.merged.windows.keys()].sort(), arrived.lost], [[1, 2, 3, 4, 6], null], "an import that arrives takes nothing away");
      assert.equal(arrived.merged.windows.get(1)!.label, "Mine");
      assert.deepEqual(mergePictures(base, pictures([[2, { fit: "contain" }]]), base).merged.windows.get(1), undefined, "what I took away stays away");
    },
  },
  {
    name: "times that do not follow one another any more are all theirs",
    run() {
      const spans = ({ windows }: DraftPictures) => [0, 1, 2].map((index) => [windows.get(index)?.startSec ?? index * 4, windows.get(index)?.endSec ?? index * 4 + 4] as const);
      const fits = (all: DraftPictures) => spans(all).every(([start, end], index, list) => end > start && (list[index + 1]?.[0] ?? end) === end);
      const mine = pictures([[1, { endSec: 5, transition: "dissolve" }], [2, { startSec: 5 }]]);
      const same = mergePictures(pictures([]), mine, pictures([[1, { endSec: 7 }], [2, { startSec: 7 }]]), { fits });
      const beside = mergePictures(pictures([]), mine, pictures([[0, { endSec: 6 }], [1, { startSec: 6 }]]), { fits });
      const free = mergePictures(pictures([]), mine, pictures([[0, { endSec: 3 }], [1, { startSec: 3 }]]), { fits });
      const lost = { windows: [[1, { endSec: { endSec: 5 } }], [2, { startSec: { startSec: 5 } }]], overlays: {} };
      assert.deepEqual([spans(same.merged), same.lost], [[[0, 4], [4, 7], [7, 12]], lost], "the same joint");
      assert.deepEqual([spans(beside.merged), beside.lost], [[[0, 6], [6, 8], [8, 12]], lost], "the one beside it, moved past mine");
      assert.deepEqual([spans(free.merged), free.lost], [[[0, 3], [3, 5], [5, 12]], null], "the one beside it, and there is room");
      assert.equal(beside.merged.windows.get(1)!.transition, "dissolve", "only the times");
    },
  },
  {
    name: "headline, logo and music of an agent's draft, and when that draft begins or ends",
    run() {
      const agent = { ...NO_OVERLAYS, headlineHook: AGENT_HEADLINE, backgroundMusic: MUSIC("agent.mp3") };
      const mine = { ...agent, backgroundMusic: MUSIC("mine.mp3") };
      const newer = { ...agent, headlineHook: { ...AGENT_HEADLINE, headline: "Newer" } };
      const { merged, lost } = mergePictures(pictures([], agent), pictures([], mine), pictures([], newer));
      assert.deepEqual([merged.overlays, lost], [{ ...newer, backgroundMusic: MUSIC("mine.mp3") }, null]);
      const both = mergePictures(pictures([], agent), pictures([], mine), pictures([], { ...agent, backgroundMusic: null }));
      assert.deepEqual([both.merged.overlays!.backgroundMusic, both.lost!.overlays], [null, { backgroundMusic: MUSIC("mine.mp3") }]);
      assert.deepEqual(mergePictures(pictures([]), pictures([]), pictures([], agent)).merged.overlays, agent, "it begins");
      assert.equal(mergePictures(pictures([], agent), pictures([], mine), pictures([])).merged.overlays, null, "it ends");
    },
  },
  {
    name: "what a save names of the pictures",
    run() {
      const there = pictures([[1, STOCK("there")], [2, STOCK("two")]]);
      const now = pictures([[2, STOCK("two")], [3, { src: "/api/stocks/first.mp4", stillImage: true, original: true, enabled: true, fit: "contain" }]]);
      const two = { src: "/api/stocks/two.mp4", keyword: "two", clipDuration: 9, replacementKind: "stock" };
      const first = { replacementKind: "original", enabled: true, fit: "contain" };
      assert.deepEqual(draftAdditions(there, now), { windows: [{ index: 1, edit: null }, { index: 2, edit: two }, { index: 3, edit: first }] }, "the whole own draft");
      assert.equal(draftAdditions(pictures([]), pictures([])), undefined, "nothing to say");
      const agent = { ...NO_OVERLAYS, headlineHook: AGENT_HEADLINE };
      assert.deepEqual(draftAdditions({ ...there, overlays: agent }, { ...now, overlays: { ...agent, headlineHook: null, backgroundMusic: MUSIC("mine.mp3") } }), {
        windows: [{ index: 1, edit: null }, { index: 3, edit: first }], overlays: { headlineHook: null, backgroundMusic: MUSIC("mine.mp3") },
      }, "of an agent's draft only what changed");
      assert.deepEqual(draftAdditions({ ...there, overlays: agent }, { ...there, overlays: agent }), { windows: [] });
    },
  },
  {
    name: "what is known to be on the server after a save, and what still counts as not saved",
    run() {
      const there = pictures([[1, STOCK("there")]]);
      const now = pictures([[2, STOCK("two")]]);
      const agent = { ...NO_OVERLAYS, headlineHook: AGENT_HEADLINE };
      const own = draftAdditions(there, now)!;
      assert.deepEqual(savedPictures(there, now, own, true), now);
      assert.deepEqual(savedPictures(there, now, undefined, true), there, "the pictures stayed behind: they are not on the server");
      const mine = { ...now, overlays: { ...agent, headlineHook: null } };
      assert.deepEqual(savedPictures({ ...there, overlays: agent }, mine, draftAdditions({ ...there, overlays: agent }, mine), false), mine);
      assert.deepEqual(savedPictures({ ...there, overlays: agent }, mine, { windows: own.windows }, false), { ...now, overlays: agent }, "the headline stayed behind");
      assert.equal(hasUnsavedSubtitleChanges({ ...WORDS, pictures: now }, { ...WORDS, pictures: there }), true);
      assert.equal(hasUnsavedSubtitleChanges({ ...WORDS, pictures: now }, { ...WORDS, pictures: now }), false);
      assert.equal(hasUnsavedSubtitleChanges({ ...WORDS, pictures: now }, WORDS), true, "nothing of them is on the server yet");
      assert.equal(hasUnsavedSubtitleChanges(WORDS, { ...WORDS, pictures: there }), false, "without the option nobody asks");
    },
  },
  {
    name: "the browser's copy holds the pictures, and never at the cost of the words",
    run() {
      const kept = new Map<string, string>();
      const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
      const scope = (jobId: string) => ({ accountId: "a", projectId: "p", jobId });
      const patch = picturesDiff(pictures([]), pictures([[1, STOCK("new")]]))!;
      const read = () => readSubtitleDraft(storage, scope("one"));
      assert.equal(writeSubtitleDraft(storage, scope("one"), { ...WORDS, unsavedPictures: patch, onlyPictures: true }, 5), true);
      assert.deepEqual([read()?.unsavedPictures, read()?.onlyPictures, read()?.captions], [patch, true, WORDS.captions]);
      assert.deepEqual(rekeySubtitleDraft(storage, { accountId: "a", projectId: "p" }, "one", "two")?.unsavedPictures, patch, "it moves with the clip");
      assert.deepEqual(readSubtitleDraft(storage, scope("two"))?.unsavedPictures, patch);
      const huge = picturesDiff(pictures([]), pictures(Array.from({ length: 1_400 }, (_, index): [number, WindowEdit] => [index, STOCK("x".repeat(100))])))!;
      assert.equal(writeSubtitleDraft(storage, scope("one"), { ...WORDS, unsavedPictures: huge }, 5), true);
      assert.deepEqual([read()?.unsavedPictures, read()?.captions], [undefined, WORDS.captions], "too much: the words alone");
      const [key, text] = [...kept].find(([name]) => name.endsWith("one"))!;
      const spoil = (more: Json) => kept.set(key, JSON.stringify({ ...JSON.parse(text) as Json, ...more }));
      for (const windows of [[[1, { picture: { src: 5 } }]], [[-1, {}]], [[1, { other: {} }]], "none"]) {
        spoil({ unsavedPictures: { windows, overlays: {} } });
        assert.deepEqual([read()?.unsavedPictures, read()?.captions], [undefined, WORDS.captions], "pictures nobody can read");
        spoil({ unsavedPictures: { windows, overlays: {} }, onlyPictures: true });
        assert.equal(read(), null, "and nothing else in it");
      }
      writeSubtitleDraft(storage, scope("one"), WORDS, 5);
      assert.equal(kept.get(key), JSON.stringify({ version: 1, jobId: "one", savedAt: 5, ...WORDS }), "words alone are kept as ever");
    },
  },
];

/** `savePictures`: only with it, or only without. Left out: the same has to happen both ways. */
type ClipPageCheck = { name: string; seed: Seed; run: (clip: Clip, savePictures: boolean) => Promise<void>; savePictures?: boolean };
const CLIP_PAGE: ClipPageCheck[] = [
  {
    name: "a plain clip opens, and nothing is exported by itself",
    seed: plainSeed({}, { autoExportAfterPreview: true, logoOverlay: LOGO }),
    async run(clip) {
      assert.deepEqual(await clip.on((s) => [s.status, s.name, s.baseJobId, s.captions, s.windows, s.durationMs, s.latestFile]), ["loading", "", null, [], [], 0, null]);
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => ({
        status: s.status, name: s.name, base: s.baseJobId, uploaded: s.uploaded, media: s.media?.status, words: s.captions.map((card) => card.text),
        windows: s.windows, ms: s.durationMs, file: s.latestFile, save: s.save, changes: s.changes, revision: s.draftRevision, film: s.player.previewVideoUrl,
        logo: s.logo?.assetId, headline: s.headline.enabled, music: s.music, rights: s.rights, putting: s.puttingPicturesIn, then: s.thenMakeFile,
        notes: [s.agentChanges, s.subtitleNote, s.restore, s.expiringGrant], tail: s.tailHoldMs, presenter: s.presenterSpans,
      })), {
        status: "ready", name: "กาแฟดริป", base: "preview-1", uploaded: false, media: "available", words: [FIRST, SECOND, THIRD],
        windows: [
          { index: 0, startMs: 0, endMs: 4_000, picture: { src: "/renders/one.mp4", still: false }, keyword: "coffee", enabled: true, edit: null, first: { state: "shown" } },
          { index: 1, startMs: 4_000, endMs: 8_000, picture: { src: "/renders/two.mp4", still: false }, keyword: "kettle", enabled: true, edit: null, first: { state: "shown" } },
        ],
        ms: 8_000, file: null, save: "saved", changes: 0, revision: null, film: "/renders/preview-1.mp4",
        logo: "logo-1", headline: true, music: { value: { track: "/music/calm.mp3", volume: 0.12, ducking: false }, changed: false, baseHasMusic: true },
        rights: { pictures: true, logo: true, ownFile: true, music: true, aiPicture: null }, putting: false, then: false,
        notes: [null, null, null, null], tail: 0, presenter: [],
      });
      assert.deepEqual(await clip.page.evaluate(() => window.__clip.statuses), ["loading", "ready"]);
      assert.deepEqual(await clip.orders(), []);
    },
  },
  {
    name: "an exported clip opens on its base job with the words that were exported",
    seed: exportedSeed(),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.captions[2]!.text, s.player.previewVideoUrl, s.save, s.media?.status]),
        ["ready", "preview-1", "แล้วค่อยเทช้าๆ เป็นวง", "/renders/preview-1.mp4", "saved", "available"]);
      assert.deepEqual(await clip.on((s) => s.latestFile), {
        jobId: "export-0", state: "ready", percent: null, videoId: "video-0", videoUrl: "/renders/export-0.mp4", tiktokSoundVideoUrl: null,
        errorCode: null, message: null, expiresAt: AVAILABLE.expiresAt,
      });
      assert.equal(await clip.remembered(), "preview-1");
      assert.deepEqual(await clip.page.evaluate(() => window.__clip.statuses), ["loading", "ready"]);
    },
  },
  {
    name: "an exported clip an agent has changed since opens with the agent's words",
    seed: exportedSeed({ pendingEdit: AGENT_DRAFT }),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.captions[0]!.text, s.captions[2]!.text, s.headline.headline, s.tailHoldMs, s.draftRevision, s.save]),
        ["ready", "กาแฟดริปแก้วนี้ขมเพราะอะไร", THIRD, "ขมเพราะน้ำร้อนไป", 500, 3, "saved"]);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      assert.equal((await clip.orders())[0]!.expectedPendingRevision, 3);
    },
  },
  {
    name: "export, change a word, export again",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.press();
      await clip.wait(1_000);
      // Accepted: the base stays, only the file is on its way.
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.latestFile?.jobId, s.latestFile?.state, s.latestFile?.percent]), ["ready", "preview-1", "export-1", "making", null]);
      assert.equal(await clip.remembered(), "preview-1");
      await clip.wait(6_000);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.state, s.latestFile?.percent]), ["making", 50]);
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.state, s.latestFile?.videoId, s.latestFile?.videoUrl, s.latestFile?.expiresAt]),
        ["ready", "video-export-1", "/renders/export-1.mp4", AVAILABLE.expiresAt]);
      await clip.words(1, "พักน้ำก่อน");
      assert.equal(await clip.on((s) => s.changes), 1);
      await clip.wait(3_000);
      assert.equal(await clip.on((s) => s.save), "saved");
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-2")]);
      const orders = await clip.orders();
      assert.deepEqual(orders.map((order) => [order.sourceJobId, order.reuseUnchanged, TEXT(order)[1]]), [["preview-1", true, SECOND], ["preview-1", true, "พักน้ำก่อน"]]);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.jobId, s.latestFile?.state, s.captions[1]!.text]), ["export-2", "ready", "พักน้ำก่อน"]);
      assert.equal(await clip.remembered(), "preview-1");
    },
  },
  {
    name: "a press while the file is made, with and without a change",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      // Twice at once: the second one waits and says the same.
      await clip.press();
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-1")]);
      assert.equal((await clip.orders()).length, 1);
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual((await clip.answers())[2], ok("export-1", true));
      await clip.words(0, "แก้วนี้ขมไหม");
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual((await clip.answers())[3], ok("export-2"));
      assert.equal(TEXT((await clip.orders()).at(-1))[0], "แก้วนี้ขมไหม");
      // A change between two quick presses is in the file too.
      await clip.press();
      await clip.words(0, "ขมไหม");
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual((await clip.answers()).at(-1), ok("export-3"));
      assert.equal(TEXT((await clip.orders()).at(-1))[0], "ขมไหม");
      assert.equal(await clip.on((s) => s.latestFile?.jobId), "export-3");
    },
  },
  {
    name: "export twice, where the first one failed",
    seed: plainSeed({ failExports: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำไว้ก่อน");
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.latestFile?.state, s.latestFile?.message, s.latestFile?.videoId, s.captions[1]!.text]),
        ["ready", "preview-1", "failed", "เบิร์นซับไม่สำเร็จ", null, "พักน้ำไว้ก่อน"]);
      await clip.on((_s, server) => { server.failExports = false; });
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-2")]);
      assert.equal(TEXT((await clip.orders()).at(-1))[1], "พักน้ำไว้ก่อน");
      assert.equal(await clip.on((s) => s.latestFile?.state), "ready");
    },
  },
  {
    name: "the own export ends just before the second press",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.finish("export-1");
      await clip.press();
      await clip.wait(2_000);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-1", true)]);
      // The draft it knew is gone with that file, so it went out once more without one.
      const orders = await clip.orders();
      assert.deepEqual(orders.map((order) => order.expectedPendingRevision), [4, 4, undefined]);
      assert.equal(new Set(orders.map((order) => order.idempotencyKey)).size, 3);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.jobId, s.captions[1]!.text]), ["export-1", "พักน้ำก่อน"]);
    },
  },
  {
    name: "the own export ends just before a word is changed and saved",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.finish("export-1");
      await clip.words(1, "พักน้ำสักครู่");
      await clip.press();
      await clip.wait(3_000);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-2")]);
      assert.equal(TEXT((await clip.orders()).at(-1))[1], "พักน้ำสักครู่");
      assert.equal(await clip.on((s) => s.save), "saved");
    },
  },
  {
    name: "an agent writes in between",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.press();
      await clip.wait(MADE);
      await clip.on((_s, server, draft: never) => { Object.assign(server.projects.clip!, { pendingEdit: draft, revision: server.projects.clip!.revision + 1 }); }, AGENT_DRAFT);
      await clip.press();
      await clip.wait(3_000);
      assert.deepEqual((await clip.answers())[1], refused("stale_revision"));
      // The newest is there already, so that it can be looked at and pressed again.
      assert.deepEqual(await clip.on((s) => [s.status, s.captions[0]!.text, s.headline.headline, s.latestFile?.jobId]), ["ready", "กาแฟดริปแก้วนี้ขมเพราะอะไร", "ขมเพราะน้ำร้อนไป", "export-1"]);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual((await clip.answers())[2], ok("export-2"));
      const last = (await clip.orders()).at(-1);
      assert.deepEqual([TEXT(last)[0], HEADLINE(last)], ["กาแฟดริปแก้วนี้ขมเพราะอะไร", "ขมเพราะน้ำร้อนไป"]);
    },
  },
  {
    name: "somebody else has put pictures in meanwhile",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.on((_s, server, draft: never) => {
        server.jobs["preview-7"] = JSON.parse(JSON.stringify({ ...server.jobs["preview-1"], id: "preview-7" }).replace("/renders/two.mp4", "/renders/seven.mp4"));
        Object.assign(server.projects.clip!, { activeJobId: "preview-7", pendingEdit: Object.assign({}, draft, { baseJobId: "preview-7" }), revision: 6 });
      }, AGENT_DRAFT);
      await clip.press();
      await clip.wait(4_000);
      assert.deepEqual(await clip.answers(), [refused("stale_revision")]);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.captions[0]!.text, s.windows[1]!.picture?.src]), ["ready", "preview-7", "กาแฟดริปแก้วนี้ขมเพราะอะไร", "/renders/seven.mp4"]);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual((await clip.answers())[1], ok("export-1"));
      assert.equal((await clip.orders()).at(-1)!.sourceJobId, "preview-7");
    },
  },
  {
    // The draft goes with the file. Known at once, so that the next order is right the first time.
    name: "after a file, and after one that was used again, the draft is read again",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      assert.equal(await clip.on((s) => s.draftRevision), 4);
      await clip.finish("export-1");
      await clip.wait(6_000);
      assert.equal(await clip.on((s) => s.draftRevision), null);
      await clip.on((s) => s.setHeadline({ enabled: true, headline: "พาดหัวใหม่" }));
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual((await clip.orders()).map((order) => order.expectedPendingRevision), [4, undefined]);
      await clip.words(1, "พักน้ำ");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      assert.equal(await clip.on((s) => typeof s.draftRevision), "number");
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-2"), ok("export-3"), ok("export-3", true)]);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.state, s.draftRevision]), ["making", null]);
    },
  },
  {
    // The words are the same as in the own file, so only the rest of the draft tells the two apart.
    name: "an agent changes only the headline while the own export ends",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.on((_s, server, headlineHook: never) => {
        const open = server.projects.clip!;
        Object.assign(open.pendingEdit!.draft, { webOnly: false, headlineHook });
        open.revision += 1;
      }, AGENT_DRAFT.draft.headlineHook);
      await clip.finish("export-1");
      await clip.press();
      await clip.wait(3_000);
      assert.deepEqual((await clip.answers())[1], refused("stale_revision"));
      assert.equal(await clip.on((s) => s.headline.headline), "ขมเพราะน้ำร้อนไป");
    },
  },
  {
    name: "an empty row, also with a picture that waits",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.words(1, "  ");
      await clip.press();
      await clip.wait(3_000);
      assert.deepEqual(await clip.answers(), [refused("empty_row", null, { captionIndex: 1 })]);
      assert.deepEqual(await clip.orders(), []);
      await clip.words(1, SECOND);
      await clip.press();
      await clip.wait(MADE);
      assert.equal((await clip.answers())[1]?.hasOwnProperty("jobId"), true);
    },
  },
  {
    name: "three at once, change the headline, press again",
    seed: plainSeed({ meets: [{ status: 429, body: { error: "too_many_jobs", message: "มีงานค้างอยู่หลายชิ้นแล้ว" } }] }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.on((s) => s.setHeadline({ enabled: true, headline: "พาดหัวเก่า" }));
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual(await clip.answers(), [refused("too_many_jobs", "มีงานค้างอยู่หลายชิ้นแล้ว")]);
      assert.deepEqual(await clip.on((s) => [s.status, s.latestFile]), ["ready", null]);
      await clip.on((s) => s.setHeadline({ headline: "พาดหัวใหม่" }));
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual((await clip.answers())[1], ok("export-1"));
      const orders = await clip.orders();
      assert.deepEqual(orders.map(HEADLINE), ["พาดหัวเก่า", "พาดหัวใหม่"]);
      assert.notEqual(orders[0]!.idempotencyKey, orders[1]!.idempotencyKey);
    },
  },
  {
    name: "an answer that got lost: the same press goes out as the same order",
    seed: plainSeed({ meets: ["no net", "lost"], held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual(await clip.answers(), [refused("offline"), refused("offline")]);
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual((await clip.answers())[2], ok("export-1", true));
      const orders = await clip.orders();
      assert.equal(new Set(orders.map((order) => JSON.stringify(order))).size, 1);
    },
  },
  {
    name: "an answer that got lost, and the file is ready before the next press",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.on((_s, server) => { server.meets = ["lost"]; });
      await clip.press();
      await clip.wait(1_000);
      await clip.finish("export-1");
      await clip.press();
      await clip.wait(2_000);
      assert.deepEqual(await clip.answers(), [refused("offline"), ok("export-1", true)]);
      assert.equal(await clip.on((s) => s.latestFile?.state), "ready");
    },
  },
  {
    name: "not allowed, and an answer nobody knows",
    seed: plainSeed({ meets: [
      { status: 403, body: { error: "forbidden", message: "แผนนี้ใช้โลโก้ไม่ได้" } }, { status: 500, body: { error: "internal_error" } },
      { status: 400, body: { error: "invalid_editor_snapshot" } },
    ] }),
    async run(clip) {
      await clip.wait(4_000);
      for (let time = 0; time < 4; time += 1) {
        await clip.press();
        await clip.wait(1_000);
      }
      // No English word of the server reaches the page.
      assert.deepEqual(await clip.answers(), [refused("forbidden", "แผนนี้ใช้โลโก้ไม่ได้"), refused("failed"), refused("failed"), ok("export-1")]);
    },
  },
  {
    name: "Thai words with a cause out of the machine behind them: no refusal and no failed file says them",
    seed: plainSeed({
      failExports: "เรนเดอร์วิดีโอไม่สำเร็จ (render_unknown): ffmpeg exited with code 1",
      renders: { status: "failed", errorMessage: "ใส่ภาพไม่สำเร็จ: Applied Scene Reroll no longer matches its generation job" },
      meets: [{ status: 500, body: { error: "internal_error", message: "ทำไม่สำเร็จ (P2002): Unique constraint failed" } }],
    }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.state, s.latestFile?.message]), ["failed", null]);
      await newPicture(clip);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.answers(), [refused("failed"), ok("export-1"), refused("pictures_failed")]);
    },
  },
  {
    name: "a file that was used again, change a word, press again",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.press();
      await clip.wait(MADE);
      // Back and forth: the words are saved again, the file is the one that was there.
      await clip.words(1, "พักน้ำ");
      await clip.wait(3_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual((await clip.answers())[1], ok("export-1", true));
      await clip.words(2, "เทช้าๆ");
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual((await clip.answers())[2], ok("export-2"));
      const orders = await clip.orders();
      // Each of them right the first time: the draft was read again after the one before.
      assert.equal(orders.length, 3);
      assert.deepEqual(TEXT(orders[2]).slice(1), ["พักน้ำก่อน", "เทช้าๆ"]);
    },
  },
  {
    name: "changed pictures go in first, then the file is made",
    seed: exportedSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      assert.deepEqual(await clip.on((s) => [s.windows[1]!.picture, s.windows[1]!.keyword, s.windows[1]!.first, s.changes]),
        [{ src: "/renders/new.mp4", still: false }, "pour over", { state: "there", picture: { src: "/renders/two.mp4", still: false } }, 1]);
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.puttingPicturesIn, s.thenMakeFile]), ["ready", true, true]);
      await clip.wait(MADE + 6_000);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      const orders = await clip.orders();
      assert.deepEqual(orders.map((order) => [order.mode, order.sourceJobId]), [["broll-rerender", "preview-1"], ["export", "preview-2"]]);
      assert.equal(TEXT(orders[1])[2], "แล้วค่อยเทช้าๆ เป็นวง");
      assert.deepEqual(await clip.on((s) => [s.baseJobId, s.puttingPicturesIn, s.thenMakeFile, s.windows[1]!.picture?.src, s.windows[1]!.edit, s.latestFile?.state]),
        ["preview-2", false, false, "/renders/new.mp4", null, "ready"]);
      assert.equal(await clip.remembered(), "preview-2");
      // The words of the last file are not lost when the page opens on the new base.
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.captions[2]!.text]), ["ready", "preview-2", "แล้วค่อยเทช้าๆ เป็นวง"]);
    },
  },
  {
    // Nothing else holds the words of the last file once there is a new base and no file of it.
    name: "the page is closed between the pictures and the file",
    seed: exportedSeed({}, { held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(1_000);
      await clip.finish("preview-2");
      await clip.reload();
      await clip.wait(MADE);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.captions[2]!.text, s.windows[1]!.picture?.src]), ["ready", "preview-2", "แล้วค่อยเทช้าๆ เป็นวง", "/renders/new.mp4"]);
      assert.deepEqual((await clip.orders("export")), []);
    },
  },
  {
    name: "the pictures cannot be put in, or are stopped",
    seed: plainSeed({ renders: { status: "failed", errorMessage: "ใส่ภาพไม่สำเร็จ ลองใหม่อีกครั้ง" } }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual(await clip.answers(), [refused("pictures_failed", "ใส่ภาพไม่สำเร็จ ลองใหม่อีกครั้ง")]);
      // The picture still waits: another press tries it again.
      assert.deepEqual(await clip.on((s) => [s.puttingPicturesIn, s.windows[1]!.picture?.src, s.baseJobId]), [false, "/renders/new.mp4", "preview-1"]);
      await clip.on((_s, server) => { server.renders = { status: "canceled", errorMessage: null }; });
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual((await clip.answers())[1], refused("pictures_stopped"));
      await clip.on((_s, server) => { server.renders = undefined; });
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual((await clip.answers())[2], ok("export-1"));
      assert.equal((await clip.orders("export")).length, 1);
    },
  },
  {
    name: "the pictures are refused, or there is no net",
    seed: plainSeed({ meets: [
      { status: 429, body: { error: "too_many_jobs", message: "มีงานค้างอยู่หลายชิ้นแล้ว" } }, { status: 403, body: { error: "forbidden" } }, "no net",
    ] }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(1_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.press();
      await clip.wait(1_000);
      assert.deepEqual(await clip.answers(), [refused("too_many_jobs", "มีงานค้างอยู่หลายชิ้นแล้ว"), refused("forbidden"), refused("offline")]);
      // Whether that one arrived is not known. It is asked again by itself, and until then it stands as under way.
      assert.equal(await clip.on((s) => s.puttingPicturesIn), true);
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.puttingPicturesIn, s.baseJobId]), [false, "preview-2"]);
      const orders = await clip.orders();
      assert.equal(orders[2]!.idempotencyKey, orders[3]!.idempotencyKey);
      assert.equal(orders.length, 4);
    },
  },
  {
    // The file takes the draft with it, so the new video starts without one.
    name: "the file before ends while the pictures go in",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(1_000);
      await clip.finish("export-1");
      await clip.wait(3_000);
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE + 6_000);
      assert.deepEqual(await clip.answers(), [ok("export-1"), ok("export-2")]);
      assert.deepEqual((await clip.orders()).map((order) => order.sourceJobId), ["preview-1", "preview-1", "preview-2"]);
      assert.equal(TEXT((await clip.orders()).at(-1))[1], "พักน้ำก่อน");
      assert.deepEqual(await clip.on((s) => [s.baseJobId, s.captions[1]!.text, s.save]), ["preview-2", "พักน้ำก่อน", "saved"]);
    },
  },
  {
    // The file takes the draft along, and no other file follows that could hold the words for the new video.
    name: "the file before ends while the pictures go in, and no other file is wanted",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await newPicture(clip);
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(1_000);
      await clip.finish("export-1");
      await clip.wait(3_000);
      await clip.on((s, server) => { s.setThenMakeFile(false); server.held = false; });
      await clip.wait(MADE + 6_000);
      assert.deepEqual(await clip.answers(), [ok("export-1"), refused("pictures_stopped")]);
      assert.equal((await clip.orders("export")).length, 1);
      for (const again of [false, true]) {
        if (again) { await clip.reload(); await clip.wait(4_000); }
        assert.deepEqual(await clip.on((s) => [s.baseJobId, s.captions[1]!.text, s.save, s.windows[1]!.picture?.src]), ["preview-2", "พักน้ำก่อน", "saved", "/renders/new.mp4"]);
      }
    },
  },
  {
    name: "the server is away for a while as the pictures go in",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(1_000);
      await clip.on((_s, server) => { server.failReads = true; });
      await clip.wait(9_000);
      // The job goes on, and so does the press.
      assert.deepEqual([await clip.answers(), await clip.on((s) => s.puttingPicturesIn)], [[null], true]);
      await clip.on((_s, server) => { server.failReads = false; });
      await clip.wait(MADE + 16_000);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      assert.equal((await clip.orders("broll-rerender")).length, 1);
    },
  },
  {
    // The answer to the save of the name speaks of the new video before the page has asked about its pictures.
    // Words that wait for those pictures must not be swept away by it.
    name: "the clip gets another name while the pictures go in",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(2_200);
      await clip.finish("preview-2");
      await clip.words(0, "ขมไหม");
      await clip.on((s) => s.setName("ชื่อใหม่"));
      await clip.wait(1_700);
      assert.deepEqual(await clip.on((s, server) => [s.name, server.projects.clip!.draft.projectTitle, s.puttingPicturesIn, s.captions[0]!.text]), ["ชื่อใหม่", "ชื่อใหม่", true, "ขมไหม"]);
      await clip.wait(6_000);
      // Nobody had set "then make the file", so nothing took it back either: the file has the words of now.
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      const last = (await clip.orders()).at(-1);
      assert.deepEqual([last!.sourceJobId, TEXT(last)[0]], ["preview-2", "ขมไหม"]);
      assert.deepEqual(await clip.on((s) => [s.baseJobId, s.windows[1]!.picture?.src, s.captions[0]!.text, s.save, s.restore]), ["preview-2", "/renders/new.mp4", "ขมไหม", "saved", null]);
    },
  },
  {
    name: "something is changed while the pictures go in",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(1_000);
      await clip.words(0, "ขมไหม");
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.thenMakeFile, s.puttingPicturesIn, s.save]), [false, true, "unsaved"]);
      await clip.wait(MADE);
      // The person is still at work: the pictures are in, the words are saved, no file is made.
      assert.deepEqual(await clip.answers(), [refused("pictures_stopped")]);
      assert.deepEqual(await clip.orders("export"), []);
      assert.deepEqual(await clip.on((s) => [s.baseJobId, s.captions[0]!.text, s.save, s.puttingPicturesIn]), ["preview-2", "ขมไหม", "saved", false]);
      await clip.press();
      await clip.wait(MADE);
      assert.deepEqual((await clip.answers())[1], ok("export-1"));
    },
  },
  ...[true, false].map((then) => ({
    name: `pictures found again after a reload, ${then ? "then make the file" : "and no file was asked for"}`,
    seed: plainSeed({ held: true }),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      if (then) await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(3_000);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.puttingPicturesIn, s.thenMakeFile, s.windows[1]!.picture?.src]), ["ready", true, then, "/renders/new.mp4"]);
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.baseJobId, s.puttingPicturesIn, s.thenMakeFile]), ["preview-2", false, false]);
      assert.equal(await clip.page.evaluate(() => window.__clip.ran), then ? 1 : 0);
      assert.equal(await clip.page.evaluate(() => localStorage.getItem("editor-v2-broll-apply:account-1:clip")), null);
    },
  })),
  {
    name: "pictures found again after a reload, but something was changed since",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(3_000);
      await clip.reload();
      await clip.wait(4_000);
      await clip.words(0, "ขมไหม");
      await clip.wait(100);
      assert.equal(await clip.on((s) => s.thenMakeFile), false);
      // Also for whoever opens the page after that.
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.puttingPicturesIn, s.thenMakeFile]), [true, false]);
      await clip.on((s) => s.restore!.restore());
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.baseJobId, s.captions[0]!.text, s.save]), ["preview-2", "ขมไหม", "saved"]);
      assert.equal(await clip.page.evaluate(() => window.__clip.ran), 0);
    },
  },
  {
    name: "the job of the pictures is gone, and a note in the browser that nobody can read",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(1_000);
      await clip.on((_s, server) => { delete server.jobs["preview-2"]; server.held = false; });
      await clip.wait(3_000);
      assert.deepEqual(await clip.answers(), [refused("pictures_failed")]);
      assert.deepEqual(await clip.on((s) => [s.puttingPicturesIn, s.windows[1]!.picture?.src]), [false, "/renders/new.mp4"]);
      await clip.page.evaluate(() => localStorage.setItem("editor-v2-broll-apply:account-1:clip", "{"));
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual((await clip.answers())[1], ok("export-1"));
      assert.equal(await clip.on((s) => s.baseJobId), "preview-3");
    },
  },
  {
    name: "pictures on their way for a video that is not the clip any more",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await newPicture(clip);
      await clip.press();
      await clip.wait(3_000);
      await clip.on((_s, server) => {
        server.jobs["preview-7"] = { ...server.jobs["preview-1"]!, id: "preview-7" };
        server.projects.clip!.activeJobId = "preview-7";
      });
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.puttingPicturesIn, s.windows[1]!.edit]), ["ready", "preview-7", false, null]);
      assert.equal(await clip.page.evaluate(() => localStorage.getItem("editor-v2-broll-apply:account-1:clip")), null);
    },
  },
  {
    name: "words, headline and music are chosen while the order is on its way",
    seed: plainSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.on((s) => { s.setHeadline({ enabled: true, headline: "พาดหัวเก่า" }); s.setMusic({ volume: 0.3 }); });
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(20);
      assert.equal((await clip.orders()).length, 1);
      assert.deepEqual(await clip.answers(), [null]);
      await clip.on((s) => { s.setHeadline({ headline: "พาดหัวใหม่" }); s.setMusic({ volume: 0.5 }); });
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(300);
      // The answer sweeps the browser's copy of what is in the file. The words typed since are not in it.
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      assert.equal(await clip.on((_s, server) => JSON.stringify(server.projects.clip!.pendingEdit).includes("พักน้ำก่อน")), false);
      assert.equal(await clip.page.evaluate(() => Object.values(localStorage).some((text) => String(text).includes("พักน้ำก่อน"))), true);
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s, server) => [
        s.headline.headline, s.music.value.volume, s.captions[1]!.text, s.save, (server.projects.clip!.pendingEdit!.draft.captions as Card[])[1]!.text,
        (server.projects.clip!.draft.headlineHook as { headline: string }).headline, (server.projects.clip!.draft.backgroundMusic as { volume: number }).volume,
      ]), ["พาดหัวใหม่", 0.5, "พักน้ำก่อน", "saved", "พักน้ำก่อน", "พาดหัวใหม่", 0.5]);
      await clip.press();
      await clip.wait(1_000);
      const last = (await clip.orders()).at(-1);
      assert.deepEqual([(await clip.answers())[1], HEADLINE(last), TEXT(last)[1], (last!.backgroundMusic as { volume?: number }).volume], [ok("export-2"), "พาดหัวใหม่", "พักน้ำก่อน", 0.5]);
    },
  },
  ...[null, "พาดหัวใหม่"].map((chosen) => ({
    // It stood in the draft only, and the draft goes with the export.
    name: `an agent's headline is exported${chosen ? ", and another one is chosen while the order is on its way" : ""}`,
    seed: { projects: { clip: project({}, { pendingEdit: AGENT_DRAFT }) }, jobs: { "preview-1": previewJob("preview-1") } },
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.press();
      await clip.wait(20);
      assert.deepEqual(await clip.answers(), [null]);
      if (chosen) await clip.on((s, _server, headline: string) => { s.setHeadline({ headline }); }, chosen);
      await clip.wait(MADE);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      assert.equal(HEADLINE((await clip.orders())[0]), "ขมเพราะน้ำร้อนไป");
      const now = chosen ?? "ขมเพราะน้ำร้อนไป";
      const seen = (s: ClipSessionFromHook, server: Seed) => [s.headline.headline, (server.projects.clip!.draft.headlineHook as { headline: string }).headline];
      assert.deepEqual(await clip.on(seen), [now, now]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on(seen), [now, now]);
    },
  })),
  {
    name: "the four tools, the pictures and the name",
    seed: plainSeed({}, { logoOverlay: LOGO }),
    async run(clip, savePictures) {
      await clip.wait(4_000);
      await clip.on((s) => { s.setName("  ชื่อใหม่ "); });
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.name, s.changes, s.save]), ["ชื่อใหม่", 0, "saving"]);
      await clip.wait(3_000);
      assert.equal(await clip.on((s) => s.save), "saved");
      await clip.on((s) => { s.setName("   "); s.setLook({ fontSize: 96, textColor: "#22D3EE" }); });
      // For whoever leaves the page now: without waiting for the pause after typing.
      assert.equal(await clip.saveNow(400), true);
      assert.deepEqual(await clip.on((s) => [s.save, s.changes, s.draftRevision]), ["saved", 1, 4]);
      await clip.on((s) => s.setMusic({ track: null }));
      await clip.on((s) => s.setLogo(null));
      await clip.on((s) => s.setPicture(0, { kind: "upload", src: "/renders/own.webp", clipDuration: 4, stillImage: true }));
      const landed = await clip.on((s) => s.moveJoint(0, 5_000));
      assert.equal(landed, 5_000);
      await clip.wait(3_000);
      assert.deepEqual(await clip.on((s) => [s.name, s.look.fontSize, s.madeLook.fontSize, s.music.value.track, s.music.changed, s.logo, s.windows.map((w) => [w.startMs, w.endMs, w.picture]), s.save]), [
        "ชื่อใหม่", 96, 80, null, true, null,
        [[0, 5_000, { src: "/renders/own.webp", still: true }], [5_000, 8_000, { src: "/renders/two.mp4", still: false }]],
        savePictures ? "saved" : "unsaved", // Without the option the pictures wait in this page only.
      ]);
      // Back to its own picture, the joint stays. And one whole change put back, as "undo" does it.
      await clip.on((s) => s.setPicture(0, { kind: "original" }));
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => s.windows.map((w) => [w.endMs, w.picture?.src, w.first])), [[5_000, "/renders/one.mp4", { state: "shown" }], [8_000, "/renders/two.mp4", { state: "shown" }]]);
      await clip.on((s) => s.setWindowEdits([{ index: 0, edit: null }, { index: 1, edit: { src: "/renders/x.mp4", kind: "stock" } }]));
      await clip.on((s) => s.setMusic(null));
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.windows[0]!.edit, s.windows[1]!.edit, s.music.changed]), [null, { src: "/renders/x.mp4", kind: "stock" }, false]);
      assert.equal(await clip.saveNow(2_000), savePictures);
      assert.equal((await clip.saves()).some((body) => "windows" in body || "overlays" in body), savePictures);
      // Nothing was changed: the lists stay the same ones while the film runs.
      assert.deepEqual(await clip.page.evaluate(async () => {
        const before = window.__clip.session!;
        before.player.setTimeMs(1_234);
        await window.__clip.advance(50);
        const now = window.__clip.session!;
        return [now.player.timeMs, now.windows === before.windows, now.captions === before.captions, now.shown === before.shown];
      }), [1_234, true, true, true]);
    },
  },
  {
    name: "an agent's pictures, and the agent takes them back",
    seed: plainSeed({ projects: { clip: project({}, { pendingEdit: {
      ...AGENT_DRAFT, draft: { ...AGENT_DRAFT.draft, windowEdits: [{ index: 1, src: "/api/stocks/agent.mp4", keyword: "drip", replacementKind: "stock", clipDuration: 9 }] },
    } }) } }),
    async run(clip, savePictures) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.windows.map((w) => w.picture?.src), s.save]), [["/renders/one.mp4", "/api/stocks/agent.mp4"], "saved"]);
      await clip.on((s) => s.setPicture(0, { kind: "stock", src: "/renders/new.mp4", keyword: "pour over", clipDuration: 9 }));
      await clip.on((s, server) => {
        Object.assign(server.projects.clip!, { pendingEdit: null, revision: 4 });
        s.reload();
      });
      await clip.wait(4_000);
      // The agent's words and picture are gone, the one chosen here is not.
      assert.deepEqual(await clip.on((s) => [s.captions[0]!.text, s.windows.map((w) => w.picture?.src), s.draftRevision]), [FIRST, ["/renders/new.mp4", "/renders/two.mp4"], savePictures ? 5 : null]);
    },
  },
  {
    name: "another tab leaves unsaved words before a picture save or its late answer",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      const key = "editor-v2-subtitle-draft:account-1:clip:preview-1";
      // A version-1 copy, as written by a page already open. No storage event has arrived yet.
      const leave = (text: string) => clip.on((s, _server, [place, value]: [string, string]) => {
        localStorage.setItem(place, JSON.stringify({
          version: 1, jobId: s.baseJobId, savedAt: Date.now(), cfg: s.look, cardLen: s.cardLen,
          captions: s.captions.with(0, { ...s.captions[0], text: value }), overrides: s.overrides, tailHoldMs: s.tailHoldMs,
        }));
      }, [key, text]);
      const read = () => clip.page.evaluate((place) => JSON.parse(localStorage.getItem(place) ?? "null")?.captions[0].text, key);
      await leave("ร่างแรก");
      await clip.pick(1, "new");
      await clip.wait(600);
      assert.equal(await read(), "ร่างแรก", "a picture cannot replace the words");
      await leave("ร่างถัดมา");
      await clip.wait(3_000);
      assert.equal(await read(), "ร่างถัดมา", "a late save cannot clear the replacement");
      await clip.reload();
      await clip.wait(4_000);
      assert.ok((await clip.sees()).offered);
      await leave("แก้ต่อ");
      await clip.on((s) => s.restore!.discard());
      await clip.wait(500);
      assert.equal(await read(), "แก้ต่อ", "discard only applies to the copy shown");
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.equal((await clip.stored())?.words[0], "แก้ต่อ");
      assert.deepEqual(await clip.kept(), []);
      await leave("แก้ต่อ");
      await clip.reload();
      await clip.wait(4_000);
      assert.equal((await clip.sees()).offered, false);
      assert.deepEqual(await clip.kept(), [], "a saved legacy copy is retired");
    },
  },
  {
    name: "a save that fails, then leave the page",
    seed: plainSeed({ failSaves: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำสักครู่");
      await clip.wait(3_000);
      assert.equal(await clip.on((s) => s.save), "unsaved");
      await clip.reload();
      await clip.wait(4_000);
      // The words are in this browser and are offered.
      assert.deepEqual(await clip.on((s) => [s.captions[1]!.text, s.restore?.title]), [SECOND, "พบการแก้ไขซับที่ยังไม่ได้ส่งออก"]);
      await clip.on((s, server) => { server.failSaves = false; s.restore!.restore(); });
      await clip.wait(3_000);
      assert.deepEqual(await clip.on((s) => [s.captions[1]!.text, s.restore, s.save]), ["พักน้ำสักครู่", null, "saved"]);
    },
  },
  {
    name: "a file made elsewhere is on its way when the page opens",
    seed: exportedSeed({ status: "exporting", activeExportJobId: "export-9" }, {
      jobs: {
        "preview-1": previewJob("preview-1"),
        "export-9": { ...previewJob("export-9"), type: "export", status: "processing", progress: 0, output: null, mediaState: undefined, polls: 0, asked: { mode: "export", sourceJobId: "preview-1", editorSnapshot: exportedJob().output!.editSnapshot } },
      },
    }),
    async run(clip) {
      await clip.wait(3_000);
      // Its words are what the clip is now, before and after it is ready.
      assert.deepEqual(await clip.on((s) => [s.status, s.captions[2]!.text, s.latestFile?.state, s.latestFile?.percent]), ["ready", "แล้วค่อยเทช้าๆ เป็นวง", "making", 50]);
      await clip.wait(MADE);
      assert.deepEqual(await clip.on((s) => [s.status, s.captions[2]!.text, s.latestFile?.state, s.latestFile?.jobId]), ["ready", "แล้วค่อยเทช้าๆ เป็นวง", "ready", "export-9"]);
      assert.deepEqual(await clip.page.evaluate(() => window.__clip.statuses), ["loading", "ready"]);
    },
  },
  {
    // The words stand in the last file only: the draft was cleared for it, and a new headline writes none.
    name: "words in the last file, a new headline, and the page is opened again while its file is made",
    seed: plainSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำสักครู่");
      await clip.press();
      await clip.wait(MADE);
      await clip.on((s, server) => {
        server.held = true;
        s.setHeadline({ enabled: true, headline: "พาดหัวใหม่" });
      });
      await clip.wait(1_000);
      await clip.press();
      await clip.wait(2_000);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.captions[1]!.text, s.headline.headline, s.latestFile?.state]), ["ready", "พักน้ำสักครู่", "พาดหัวใหม่", "making"]);
      await clip.press();
      await clip.wait(1_000);
      const orders = await clip.orders();
      assert.deepEqual([orders.length, TEXT(orders[0])[1], HEADLINE(orders[0])], [1, "พักน้ำสักครู่", "พาดหัวใหม่"]);
    },
  },
  {
    name: "a press at the moment a file made elsewhere ends",
    seed: exportedSeed({ status: "exporting", activeExportJobId: "export-9" }, {
      jobs: {
        "preview-1": previewJob("preview-1"),
        "export-9": { ...previewJob("export-9"), type: "export", status: "processing", progress: 0, output: null, mediaState: undefined, polls: 0, asked: { mode: "export", sourceJobId: "preview-1", editorSnapshot: exportedJob().output!.editSnapshot } },
      },
    }),
    async run(clip) {
      await clip.wait(3_000);
      for (let step = 0; step < 1_000 && await clip.on((s) => s.latestFile?.state) === "making"; step += 1) await clip.wait(20);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.state, s.captions[2]!.text]), ["ready", "แล้วค่อยเทช้าๆ เป็นวง"]);
      await clip.press();
      await clip.wait(2_000);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      assert.equal(TEXT((await clip.orders())[0])[2], "แล้วค่อยเทช้าๆ เป็นวง");
    },
  },
  ...[null, AGENT_DRAFT].map((pendingEdit) => ({
    // Whoever is typing keeps the words on screen. The newer version is offered when they are saved, not before.
    name: `an agent writes while somebody types, after the clip was read again ${pendingEdit ? "with" : "without"} a draft`,
    seed: plainSeed({ held: true, projects: { clip: project({}, { pendingEdit }) } }),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.on((s) => s.reload());
      await clip.wait(4_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.on((_s, server, draft: never) => {
        server.failSaves = true;
        Object.assign(server.projects.clip!, { pendingEdit: draft, revision: server.projects.clip!.revision + 1 });
      }, { ...AGENT_DRAFT, draft: { ...AGENT_DRAFT.draft, tailHoldMs: 900 } });
      await clip.words(1, "พักน้ำก่อน");
      await clip.finish("export-1");
      await clip.wait(6_000);
      assert.deepEqual(await clip.on((s) => [s.latestFile?.state, s.draftRevision, s.captions[1]!.text, s.save]), ["ready", 4, "พักน้ำก่อน", "unsaved"]);
    },
  })),
  {
    name: "a clip that is not there",
    seed: { projects: {}, jobs: {} },
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.name]), ["not_found", ""]);
      await clip.press();
      await clip.wait(100);
      assert.deepEqual(await clip.answers(), [refused("failed")]);
    },
  },
  {
    name: "the server does not answer, then it does",
    seed: exportedSeed({}, { failReads: true }),
    async run(clip) {
      await clip.wait(4_000);
      assert.equal(await clip.on((s) => s.status), "load_failed");
      await clip.on((s, server) => { server.failReads = false; s.reload(); });
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.captions[2]!.text]), ["ready", "แล้วค่อยเทช้าๆ เป็นวง"]);
      // Read again while it is open: the page stays, and what an agent did meanwhile is there.
      await clip.on((s, server, draft: never) => {
        Object.assign(server.projects.clip!, { pendingEdit: draft, revision: 9 });
        window.__clip.statuses = [];
        s.reload();
      }, AGENT_DRAFT);
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.captions[0]!.text, s.draftRevision]), ["กาแฟดริปแก้วนี้ขมเพราะอะไร", 9]);
      assert.deepEqual(await clip.page.evaluate(() => window.__clip.statuses.filter((status) => status !== "ready")), []);
    },
  },
  {
    name: "the clip is no longer kept, its last file is",
    seed: exportedSeed({}, { jobs: {
      "preview-1": { ...previewJob("preview-1"), mediaState: { status: "expired", expiredAt: "2026-12-22T00:00:00.000Z", canRerender: true } }, "export-0": exportedJob(),
    } }),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.baseJobId, s.media?.status, s.player.previewVideoUrl, s.player.previewConfig, s.captions, s.windows, s.latestFile?.videoId]),
        ["file_only", null, "expired", "/renders/export-0.mp4", null, [], [], "video-0"]);
      await clip.press();
      await clip.wait(100);
      assert.deepEqual(await clip.answers(), [refused("failed")]);
    },
  },
  {
    name: "nothing is left of the clip",
    seed: { projects: { clip: project() }, jobs: {} },
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.status, s.name, s.baseJobId, s.captions, s.latestFile]), ["gone", "กาแฟดริป", null, [], null]);
    },
  },
  // ── Pictures that are saved ──
  {
    name: "pictures and a joint are there when the page is opened again",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.on((s) => { s.moveJoint(0, 5_000); });
      await clip.wait(100);
      assert.equal(await clip.on((s) => s.save), "saving");
      await clip.wait(3_000);
      assert.deepEqual([(await clip.stored())!.pictures, await clip.on((s) => s.save), await clip.kept()], [{ 0: "undefined", 1: "new.mp4" }, "saved", []]);
      const shown = (s: ClipSessionFromHook) => [s.windows.map((w) => [w.endMs, w.picture?.src, w.keyword, w.edit, w.first]), s.save, s.restore, s.puttingPicturesIn];
      const before = await clip.on(shown);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await clip.on(shown), before);
      assert.equal(clip.warned, 0, "nothing is lost, so nobody is asked");
      // Nothing was changed, so nothing is sent: the one save is from before.
      assert.equal((await clip.saves()).length, 0);
      await clip.on((s) => s.setWindowEdits([{ index: 0, edit: null }, { index: 1, edit: null }]));
      await clip.wait(3_000);
      assert.deepEqual([(await clip.stored())!.pictures, await clip.on((s) => s.save)], [{}, "saved"]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual((await clip.sees()).pictures, ["one.mp4", "two.mp4"], "what was taken back stays away");
    },
  },
  {
    name: "two devices, and each changes something else",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.elsewhere(ownDraft([storedPicture(0, "theirs")], [undefined!, "พักน้ำก่อน"]));
      await clip.pick(1, "mine");
      await clip.wait(4_000);
      assert.deepEqual(await clip.sees(), {
        pictures: ["theirs.mp4", "mine.mp4"], waits: [true, true], words: [FIRST, "พักน้ำก่อน", THIRD], headline: FIRST,
        music: "/music/calm.mp3", logo: null, save: "saved", offered: false,
      });
      const { pictures, words } = (await clip.stored())!;
      assert.deepEqual([pictures, words], [{ 0: "theirs.mp4", 1: "mine.mp4" }, [FIRST, "พักน้ำก่อน", THIRD]]);
    },
  },
  ...["the same person on another device", "an agent"].map((who, place) => ({
    name: `the same picture is changed here and by ${who}`,
    savePictures: true,
    seed: savingSeed(),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.elsewhere(place === 0 ? ownDraft([storedPicture(1, "theirs")]) : agentDraft([storedPicture(1, "theirs")]));
      await clip.pick(1, "mine");
      await clip.wait(4_000);
      // The newer one stands, and the one chosen here is offered.
      const now = await clip.sees();
      assert.deepEqual([now.pictures, now.offered, now.save, (await clip.stored())!.pictures], [["one.mp4", "theirs.mp4"], true, "unsaved", { 1: "theirs.mp4" }]);
      // It holds a picture, so it does not speak of subtitles.
      assert.deepEqual(await clip.on((s) => [s.restore!.title, s.restore!.description, s.restore!.restoreLabel]), ["มีการแก้ที่ยังไม่ได้บันทึกค้างอยู่ในเครื่องนี้", "", "กู้คืนการแก้ไข"]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      const then = await clip.sees();
      assert.deepEqual([then.pictures, then.offered, then.save, (await clip.stored())!.pictures], [["one.mp4", "mine.mp4"], false, "saved", { 1: "mine.mp4" }]);
      assert.deepEqual(await clip.kept(), []);
    },
  })),
  {
    name: "words and a picture are changed here, and the same ones on another device",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.elsewhere(ownDraft([storedPicture(1, "theirs")], [undefined!, "ของอีกเครื่อง"]));
      await clip.pick(1, "mine");
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(4_000);
      const seen = async () => { const { pictures, words, offered, save } = await clip.sees(); return [pictures[1], words[1], offered, save, (await clip.stored())!.pictures, (await clip.stored())!.words[1]]; };
      assert.deepEqual(await seen(), ["theirs.mp4", "ของอีกเครื่อง", true, "unsaved", { 1: "theirs.mp4" }, "ของอีกเครื่อง"]);
      // It is there for whoever opens the page after that, too.
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual((await seen()).slice(0, 4), ["theirs.mp4", "ของอีกเครื่อง", true, "unsaved"]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.deepEqual(await seen(), ["mine.mp4", "พักน้ำก่อน", false, "saved", { 1: "mine.mp4" }, "พักน้ำก่อน"]);
    },
  },
  {
    name: "what another device took is offered and not wanted",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.elsewhere(ownDraft([storedPicture(1, "theirs")]));
      await clip.pick(1, "mine");
      await clip.wait(4_000);
      await clip.on((s) => s.restore!.discard());
      await clip.wait(3_000);
      const now = await clip.sees();
      assert.deepEqual([now.pictures, now.offered, now.save, (await clip.stored())!.pictures, await clip.kept()], [["one.mp4", "theirs.mp4"], false, "saved", { 1: "theirs.mp4" }, []]);
    },
  },
  {
    name: "no net: the pictures wait in the browser, also over a reload, and go out when it is back",
    savePictures: true,
    seed: savingSeed({ failSaves: "no net" }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).save, await clip.stored(), (await clip.kept()).length], ["unsaved", null, 1]);
      await clip.reload();
      assert.equal(clip.warned, 1, "it is not on the server");
      await clip.wait(4_000);
      const { pictures, words, offered } = await clip.sees();
      assert.deepEqual([pictures, words[1], offered], [["one.mp4", "two.mp4"], SECOND, true]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).words[1], (await clip.sees()).save], [["one.mp4", "new.mp4"], "พักน้ำก่อน", "unsaved"]);
      await clip.on((_s, server) => { server.failSaves = false; });
      await clip.wait(31_000);
      const stored = (await clip.stored())!;
      assert.deepEqual([stored.pictures, stored.words[1], (await clip.sees()).save, await clip.kept()], [{ 1: "new.mp4" }, "พักน้ำก่อน", "saved", []]);
    },
  },
  {
    name: "the answers get lost: the same picture is asked about, and it is no conflict",
    savePictures: true,
    seed: savingSeed({ failSaves: "answers" }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.wait(2_000);
      assert.equal((await clip.sees()).save, "unsaved", "nobody knows yet");
      await clip.on((_s, server) => { server.failSaves = false; });
      await clip.wait(6_000);
      const now = await clip.sees();
      assert.deepEqual([now.pictures, now.save, now.offered, (await clip.stored())!.revision], [["one.mp4", "new.mp4"], "saved", false, 4]);
    },
  },
  ...([
    ["pictures are switched off", { refusesPictures: { status: 503, body: { error: "disabled" } } }],
    ["a picture is refused", { refusesPictures: { status: 400, body: { error: "invalid_windows" } } }],
    ["the server breaks on a picture", { failSaves: "pictures" }],
  ] as Array<[string, Partial<Seed>]>).map(([what, seed]) => ({
    name: `${what}: the words are saved, the pictures wait in the browser and are not called saved`,
    savePictures: true,
    seed: savingSeed(seed),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(8_000);
      const seen = async () => { const { save, pictures } = await clip.sees(); return [(await clip.stored())!.words[1], (await clip.stored())!.pictures, save, pictures, (await clip.kept()).length]; };
      assert.deepEqual(await seen(), ["พักน้ำก่อน", {}, "unsaved", ["one.mp4", "new.mp4"], 1]);
      await clip.words(0, "ขมไหม");
      await clip.wait(8_000);
      assert.deepEqual([(await clip.stored())!.words[0], ...await seen()], ["ขมไหม", "พักน้ำก่อน", {}, "unsaved", ["one.mp4", "new.mp4"], 1]);
      await clip.reload();
      assert.equal(clip.warned, 1);
      await clip.on((_s, server) => { delete server.refusesPictures; server.failSaves = false; });
      await clip.wait(4_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).words[0], (await clip.sees()).offered], [["one.mp4", "two.mp4"], "ขมไหม", true]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.deepEqual(await seen(), ["พักน้ำก่อน", { 1: "new.mp4" }, "saved", ["one.mp4", "new.mp4"], 0]);
    },
  })),
  {
    name: "a picture is refused after another one was saved: that one stays, here and on the server",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(0, "first");
      await clip.wait(3_000);
      await clip.on((_s, server) => { server.refusesPictures = { status: 400, body: { error: "invalid_windows" } }; });
      await clip.pick(1, "new");
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(8_000);
      const seen = async () => [(await clip.sees()).pictures, (await clip.sees()).save, (await clip.stored())!.pictures, (await clip.stored())!.words[1]];
      assert.deepEqual(await seen(), [["first.mp4", "new.mp4"], "unsaved", { 0: "first.mp4" }, "พักน้ำก่อน"]);
      // Another choice is another question to the server.
      await clip.on((_s, server) => { delete server.refusesPictures; });
      await clip.pick(1, "other");
      await clip.wait(3_000);
      assert.deepEqual(await seen(), [["first.mp4", "other.mp4"], "saved", { 0: "first.mp4", 1: "other.mp4" }, "พักน้ำก่อน"]);
    },
  },
  {
    name: "a picture comes while others go in: not now, and it is there, saved and in the next file when it is given again",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      assert.equal(await clip.pick(1, "new"), true);
      await clip.wait(3_000);
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(3_000);
      assert.equal(await clip.pick(0, "late"), false);
      await clip.wait(3_000);
      const during = await clip.sees();
      assert.deepEqual([during.pictures, during.waits, (await clip.stored())!.pictures], [["one.mp4", "new.mp4"], [false, true], { 1: "new.mp4" }]);
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE + 6_000);
      assert.deepEqual([await clip.answers(), (await clip.sees()).pictures], [[ok("export-1")], ["one.mp4", "new.mp4"]], "the file is made without it");
      const before = await clip.on((s) => s.changes);
      assert.equal(await clip.pick(0, "late"), true);
      await clip.wait(3_000);
      const after = await clip.sees();
      assert.deepEqual([after.pictures, after.waits, after.save, (await clip.stored())!.pictures, await clip.on((s) => s.changes)],
        [["late.mp4", "new.mp4"], [true, false], "saved", { 0: "late.mp4" }, before + 1]);
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual([(await clip.answers())[1], (await clip.sees()).pictures, (await clip.sees()).waits], [ok("export-2"), ["late.mp4", "new.mp4"], [false, false]]);
      const [, last] = await clip.orders("broll-rerender");
      assert.deepEqual((last!.windowEdits as Json[]).map(({ index, src }) => [index, src]), [[0, "/api/stocks/late.mp4"]]);
    },
  },
  {
    name: "a picture comes after a reload while others go in: not now, and it is there and saved when it is given again",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(3_000);
      await clip.reload();
      assert.equal(await clip.pick(0, "late"), false, "it is being read");
      await clip.wait(4_000);
      assert.deepEqual([await clip.on((s) => [s.status, s.puttingPicturesIn]), await clip.pick(0, "late")], [["ready", true], false]);
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE);
      assert.equal(await clip.pick(0, "late"), true);
      await clip.wait(3_000);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.save, (await clip.stored())!.pictures], ["preview-2", ["late.mp4", "new.mp4"], "saved", { 0: "late.mp4" }]);
    },
  },
  {
    name: "a picture comes in the moment of a press: that file is made without it, and it counts as a change after it",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      const late = `s.setPicture(1, { kind: "stock", src: "/api/stocks/late.mp4", keyword: "pour over", clipDuration: 9 })`;
      const taken = await clip.page.evaluate(`(() => {
        const s = window.__clip.session;
        s.exportNow({ picturesConfirmed: true }).then((answer) => window.__clip.answers.push(answer));
        return ${late};
      })()`);
      assert.equal(taken, false);
      await clip.wait(MADE);
      assert.deepEqual([await clip.answers(), await clip.orders("broll-rerender"), (await clip.sees()).pictures], [[ok("export-1")], [], ["one.mp4", "two.mp4"]]);
      const before = await clip.on((s) => s.changes);
      assert.equal(await clip.pick(1, "late"), true);
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save, await clip.on((s) => s.changes)], [["one.mp4", "late.mp4"], "saved", before + 1]);
    },
  },
  {
    name: "two pictures come in the same moment: the second one is given again, and none is lost",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [0, 1].map((index) => s.setPicture(index, { kind: "stock", src: `/api/stocks/new-${index}.mp4`, keyword: "pour over", clipDuration: 9 }))), [true, false]);
      await clip.wait(100);
      assert.deepEqual([await clip.pick(1, "new-1"), await clip.pick(7, "nowhere")], [true, false], "there is no window 7");
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save, (await clip.stored())!.pictures], [["new-0.mp4", "new-1.mp4"], "saved", { 0: "new-0.mp4", 1: "new-1.mp4" }]);
    },
  },
  {
    // No picture can be changed meanwhile, everything else can.
    name: "words and a headline are changed while the pictures go in",
    savePictures: true,
    seed: savingSeed({ held: true }, { pendingEdit: agentDraft([storedPicture(0, "agent")]) }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.wait(3_000);
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(1_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.on((s) => s.setHeadline({ headline: "พาดหัวของฉัน" }));
      await clip.pick(0, "ignored");
      await clip.wait(3_000);
      const during = await clip.sees();
      assert.deepEqual([during.save, during.pictures, (await clip.stored())!.pictures, (await clip.stored())!.words[1], (await clip.kept()).length],
        ["unsaved", ["agent.mp4", "new.mp4"], { 0: "agent.mp4", 1: "new.mp4" }, SECOND, 1]);
      await clip.finish("preview-2");
      await clip.wait(6_000);
      assert.deepEqual(await clip.answers(), [refused("pictures_stopped")]);
      const seen = async () => { const { pictures, waits, words, headline, save, offered } = await clip.sees(); return [await clip.on((s) => s.baseJobId), pictures, waits, words[1], headline, save, offered]; };
      const all = ["preview-2", ["agent.mp4", "new.mp4"], [false, false], "พักน้ำก่อน", "พาดหัวของฉัน", "saved", false];
      assert.deepEqual(await seen(), all);
      const { pictures, words, headline } = (await clip.stored())!;
      assert.deepEqual([pictures, words[1], headline, await clip.kept()], [{}, "พักน้ำก่อน", "พาดหัวของฉัน", []]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual([clip.warned, ...await seen()], [0, ...all]);
    },
  },
  ...["", ", and the server takes no pictures to keep"].map((more) => ({
    name: `the page is closed while the pictures go in and words are changed${more}`,
    savePictures: true,
    seed: savingSeed({ held: true, ...(more ? { refusesPictures: { status: 503, body: { error: "disabled" } } } : {}) }),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.pick(1, "new");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(100);
      await clip.reload();
      assert.equal(clip.warned, 1);
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.waits, now.offered, now.save], ["preview-2", ["one.mp4", "new.mp4"], [false, false], true, "unsaved"]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      const then = await clip.sees();
      assert.deepEqual([then.pictures, then.waits, then.words[1], then.save, (await clip.stored())!.words[1]], [["one.mp4", "new.mp4"], [false, false], "พักน้ำก่อน", "saved", "พักน้ำก่อน"]);
    },
  })),
  {
    name: "the first picture comes back after another one went into the clip",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(0, "first");
      await clip.pick(1, "new");
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual([await clip.answers(), await clip.on((s) => [s.baseJobId, s.windows.map((w) => [w.picture?.src, w.edit, w.first]), s.save])], [[ok("export-1")], ["preview-2", [
        ["/api/stocks/first.mp4", null, { state: "there", picture: { src: "/api/renders/one.mp4", still: false } }],
        ["/api/stocks/new.mp4", null, { state: "there", picture: { src: "/api/renders/two.mp4", still: false } }],
      ], "saved"]]);
      await clip.on((s) => s.setPicture(1, { kind: "original" }));
      await clip.wait(3_000);
      assert.deepEqual([await clip.on((s) => [s.windows[1]!.picture?.src, s.windows[1]!.first.state, s.save]), (await clip.saves()).at(-1)!.windows],
        [["/api/renders/two.mp4", "shown", "saved"], [{ index: 1, edit: { replacementKind: "original" } }]]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual([(await clip.sees()).pictures, await clip.on((s) => s.windows[1]!.first.state), (await clip.sees()).save], [["first.mp4", "two.mp4"], "shown", "saved"]);
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual([(await clip.answers()).at(-1), (await clip.sees()).pictures, (await clip.sees()).waits], [ok("export-2"), ["first.mp4", "two.mp4"], [false, false]]);
    },
  },
  {
    name: "an agent writes after the pictures were sent and before the page is opened again",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.wait(3_000);
      await clip.press();
      await clip.wait(1_000);
      await clip.on((_s, server) => { server.jobs["preview-2"]!.status = "failed"; });
      await clip.reload();
      await clip.on((_s, server) => { server.held = false; });
      await clip.elsewhere(agentDraft([storedPicture(1, "agent")]));
      await clip.wait(MADE);
      const [seen, stored] = [await clip.sees(), (await clip.stored())!];
      assert.deepEqual([seen.pictures[1], stored.pictures], ["agent.mp4", { 1: "agent.mp4" }]);
    },
  },
  {
    name: "headline, logo and music over an agent's draft are the person's from then on",
    savePictures: true,
    seed: savingSeed({}, { pendingEdit: agentDraft([], { logoOverlay: LOGO, backgroundMusic: MUSIC("/music/agent.mp3") }) }),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => [s.headline.headline, s.logo?.assetId, s.music.value.track, s.agentChanges, s.save]),
        ["ขมเพราะน้ำร้อนไป", "logo-1", "/music/agent.mp3", { windows: [], text: [{ startMs: 0, endMs: 2_400 }], other: ["headline", "look"] }, "saved"]);
      await clip.on((s) => { s.setHeadline({ headline: "พาดหัวของฉัน" }); s.setLogo(null); s.setMusic({ track: "/music/mine.mp3" }); });
      await clip.wait(3_000);
      const seen = async () => { const { headline, logo, music, save } = await clip.sees(); return [headline, logo, music, save, await clip.on((s) => s.agentChanges?.other)]; };
      const mine = ["พาดหัวของฉัน", null, "/music/mine.mp3", "saved", ["look"]];
      assert.deepEqual(await seen(), mine);
      // Nothing of the agent's was sent as if it were the person's.
      assert.deepEqual((await clip.saves()).map(({ windows, overlays }) => [windows, Object.keys(overlays as Json).sort()]), [[[], ["backgroundMusic", "headlineHook", "logoOverlay"]]]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await seen(), mine);
      await clip.press();
      await clip.wait(MADE);
      const order = (await clip.orders("export"))[0]!;
      assert.deepEqual([HEADLINE(order), (order.backgroundMusic as Json).track, "logoOverlay" in (order.subtitleOverlayConfig as Json)], ["พาดหัวของฉัน", "/music/mine.mp3", false]);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      // The draft is gone with the file. What the person chose stays with the clip.
      await clip.reload();
      await clip.wait(4_000);
      const { headline, logo, music } = await clip.sees();
      assert.deepEqual([headline, logo, music], ["พาดหัวของฉัน", null, "/music/mine.mp3"]);
    },
  },
  ...[false, true].map((both) => ({
    name: `a headline is chosen here, then the page hears of an agent's draft ${both ? "with another one" : "that has the old one"}`,
    savePictures: true,
    seed: savingSeed(),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.on((s) => s.setHeadline({ enabled: true, headline: "พาดหัวของฉัน" }));
      await clip.wait(3_000);
      await clip.elsewhere(agentDraft([storedPicture(0, "agent")], both ? {} : { agentChanges: { windows: [0], text: [], other: [] } }));
      await clip.on((s) => s.reload());
      await clip.wait(6_000);
      const now = await clip.sees();
      // Nobody can tell which of the two is newer. So the agent's stands, and the person is asked.
      assert.deepEqual([now.headline, now.pictures, now.offered, now.save, (await clip.stored())!.headline], both
        ? ["ขมเพราะน้ำร้อนไป", ["agent.mp4", "two.mp4"], true, "unsaved", "ขมเพราะน้ำร้อนไป"]
        : ["พาดหัวของฉัน", ["agent.mp4", "two.mp4"], false, "saved", "พาดหัวของฉัน"]);
      if (!both) return;
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      const then = await clip.sees();
      assert.deepEqual([then.headline, then.words[0], then.save, (await clip.stored())!.headline], ["พาดหัวของฉัน", AGENT_WORDS, "saved", "พาดหัวของฉัน"]);
    },
  })),
  {
    name: "back to before the agent: nothing of the agent's is written again",
    savePictures: true,
    seed: savingSeed({}, { pendingEdit: agentDraft([storedPicture(1, "agent")], { backgroundMusic: MUSIC("/music/agent.mp3"), logoOverlay: LOGO }) }, { headlineHook: { enabled: true, headline: "ของเดิม", subheadline: "", preset: "impact" } }),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual((await clip.sees()).pictures, ["one.mp4", "agent.mp4"]);
      await clip.on((s, server) => {
        Object.assign(server.projects.clip!, { pendingEdit: null, revision: server.projects.clip!.revision + 1 });
        s.reload();
      });
      await clip.wait(4_000);
      const { pictures, words, headline, music, logo, save, offered } = await clip.sees();
      assert.deepEqual([pictures, words[0], headline, music, logo, save, offered], [["one.mp4", "two.mp4"], FIRST, "ของเดิม", "/music/calm.mp3", null, "saved", false]);
      assert.deepEqual([await clip.on((s) => [s.agentChanges, s.changes]), (await clip.saves()).length], [[null, 0], 0]);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      const [saved] = await clip.saves();
      assert.deepEqual([(await clip.saves()).length, saved!.windows, saved!.overlays, (await clip.stored())!.words[0]], [1, undefined, undefined, FIRST]);
    },
  },
  {
    name: "an agent's file is still on its way: words are saved, it arrives, and another picture can be chosen",
    savePictures: true,
    seed: savingSeed({}, { pendingEdit: agentDraft([], { windowMedia: [{ index: 1, status: "pending" }] }) }),
    async run(clip) {
      await clip.wait(3_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      assert.deepEqual([(await clip.stored())!.words[1], (await clip.sees()).save], ["พักน้ำก่อน", "saved"]);
      await clip.on((_s, server, edit: Json) => {
        Object.assign(server.projects.clip!.pendingEdit!.draft, { windowEdits: [edit], windowMedia: [{ index: 1, status: "ready" }] });
      }, { ...storedPicture(1, "import"), enabled: true });
      await clip.wait(6_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save], [["one.mp4", "import.mp4"], "saved"]);
      // The picture of the clip has to be named, or the agent's file would stay.
      await clip.on((s) => s.setPicture(1, { kind: "original" }));
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save, (await clip.saves()).at(-1)!.windows], [["one.mp4", "two.mp4"], "saved", [{ index: 1, edit: { enabled: true, replacementKind: "original" } }]]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual([(await clip.sees()).pictures, await clip.on((s) => s.windows[1]!.first.state)], [["one.mp4", "two.mp4"], "shown"]);
    },
  },
  {
    name: "another picture is chosen before an agent's file is there: what stands beside it stays, the file does not come",
    savePictures: true,
    seed: savingSeed({}, { pendingEdit: agentDraft([], { windowMedia: [{ index: 1, status: "pending", beside: { transition: "dissolve" } }], agentChanges: { windows: [1], text: [], other: [] } }) }),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => s.agentChanges?.windows), [1]);
      await clip.pick(1, "mine");
      await clip.wait(6_000);
      assert.deepEqual((await clip.saves()).map(({ windows }) => windows), [[{ index: 1, edit: { src: "/api/stocks/mine.mp4", keyword: "pour over", clipDuration: 9, replacementKind: "stock", transition: "dissolve" } }]]);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save, await clip.on((s) => s.agentChanges)], [["one.mp4", "mine.mp4"], "saved", null]);
    },
  },
  {
    name: "a change of pictures that was never sent is found again, and an agent has written since",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(3_000);
      await clip.unsend("preview-2");
      await clip.elsewhere(agentDraft([storedPicture(1, "agent")]));
      await clip.reload();
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE);
      const now = await clip.sees();
      // Nothing of the old change was written over the agent's, and nothing is made before the person has looked at it.
      assert.deepEqual([await clip.saves(), await clip.orders()], [[], []]);
      assert.deepEqual([now.pictures, now.waits, now.words[0], now.offered, now.save, await clip.on((s) => [s.puttingPicturesIn, s.thenMakeFile])],
        [["one.mp4", "agent.mp4"], [false, true], AGENT_WORDS, true, "unsaved", [false, false]]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save, (await clip.stored())!.pictures], [["one.mp4", "mine.mp4"], "saved", { 1: "mine.mp4" }]);
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual([await clip.answers(), (await clip.sees()).pictures, (await clip.sees()).waits], [[ok("export-1")], ["one.mp4", "mine.mp4"], [false, false]]);
    },
  },
  {
    name: "a change of pictures that was never sent is found again, and nobody has written since",
    savePictures: true,
    seed: savingSeed({
      held: true,
      jobs: {
        "preview-1": previewJob("preview-1", { config: FILMS }),
        "preview-5": previewJob("preview-5", { config: { ...FILMS, bgVideos: FILMS.bgVideos.map((item, index) => ({ ...item, src: `/api/stocks/new-${index}.mp4` })) } }),
      },
    }, { activeJobId: "preview-5" }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.on((s) => { s.setPicture(1, { kind: "original" }); });
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(3_000);
      await clip.unsend("preview-2");
      await clip.reload();
      await clip.on((_s, server) => { server.held = false; });
      await clip.wait(MADE);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.waits, now.save, now.offered, await clip.page.evaluate(() => window.__clip.ran)],
        ["preview-3", ["new-0.mp4", "two.mp4"], [false, false], "saved", false, 1], "it goes on by itself, and the file may follow");
    },
  },
  {
    name: "an agent writes when the pictures have just gone in",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.on((s) => s.setThenMakeFile(true));
      await clip.press();
      await clip.wait(3_000);
      await clip.finish("preview-2");
      await clip.elsewhere({ ...agentDraft([storedPicture(0, "agent")]), baseJobId: "preview-2" });
      await clip.wait(6_000);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.waits, now.words[0], now.headline, now.offered, now.save],
        ["preview-2", ["agent.mp4", "mine.mp4"], [true, false], AGENT_WORDS, "ขมเพราะน้ำร้อนไป", false, "saved"]);
      // The person has not seen that version: no file is made of it.
      assert.deepEqual([await clip.answers(), await clip.on((s) => s.thenMakeFile), (await clip.orders()).length], [[refused("stale_revision")], false, 1]);
      // The next word is saved on top of the agent's, and nothing of the agent's goes.
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      const { words, pictures, headline } = (await clip.stored())!;
      assert.deepEqual([words, pictures, headline, (await clip.sees()).save], [[AGENT_WORDS, "พักน้ำก่อน", THIRD], { 0: "agent.mp4" }, "ขมเพราะน้ำร้อนไป", "saved"]);
    },
  },
  {
    // The usual order: the pictures take minutes. The server then puts none in and says so.
    name: "an agent writes before the pictures are in",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.press();
      await clip.wait(3_000);
      await clip.elsewhere(agentDraft([storedPicture(1, "mine")]));
      await clip.finish("preview-2");
      await clip.wait(6_000);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.words[0], now.offered, now.save, await clip.answers(), await clip.orders("export")],
        ["preview-1", ["one.mp4", "mine.mp4"], AGENT_WORDS, false, "saved", [refused("stale_revision")], []], "changed elsewhere, and what it is now is on screen");
      await clip.on((_s, server) => { server.held = false; });
      await clip.press();
      await clip.wait(MADE + 6_000);
      const [order] = await clip.orders("export");
      assert.deepEqual([(await clip.answers())[1]?.ok, TEXT(order)[0], (await clip.sees()).pictures], [true, AGENT_WORDS, ["one.mp4", "mine.mp4"]], "the next press gives both");
    },
  },
  {
    name: "words are typed while the pictures go in, and then an agent writes: its words stay, the own ones are offered",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.press();
      await clip.wait(3_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(1_000);
      await clip.finish("preview-2");
      await clip.elsewhere({ ...agentDraft([storedPicture(0, "agent")]), baseJobId: "preview-2" });
      await clip.wait(8_000);
      const [now, { words, pictures, headline }] = [await clip.sees(), (await clip.stored())!];
      assert.deepEqual([now.words[0], now.pictures, now.headline, now.offered], [AGENT_WORDS, ["agent.mp4", "mine.mp4"], "ขมเพราะน้ำร้อนไป", true]);
      assert.deepEqual([words[0], pictures, headline], [AGENT_WORDS, { 0: "agent.mp4" }, "ขมเพราะน้ำร้อนไป"]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).words[1], (await clip.stored())!.words[1], (await clip.sees()).save], ["พักน้ำก่อน", "พักน้ำก่อน", "saved"]);
    },
  },
  ...([
    ["pictures are", { refusesPictures: { status: 503, body: { error: "disabled" } } }, "saved"],
    ["all saving is", { failSaves: "off" }, "unsaved"],
  ] as Array<[string, Partial<Seed>, string]>).map(([what, seed, words]) => ({
    name: `${what} switched off: "download" puts the pictures and the words into the file all the same`,
    savePictures: true,
    seed: savingSeed(seed),
    async run(clip: Clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).save, (await clip.kept()).length], [words, words === "saved" ? 0 : 1]);
      assert.equal(await clip.saveNow(3_000), words === "saved");
      await clip.pick(1, "mine");
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).save, (await clip.kept()).length, await clip.saveNow(3_000)], ["unsaved", 1, false]);
      await clip.press();
      await clip.wait(MADE + 6_000);
      assert.deepEqual(await clip.answers(), [ok("export-1")]);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.waits, now.words[1], (await clip.orders()).map(({ mode }) => mode)],
        ["preview-2", ["one.mp4", "mine.mp4"], [false, false], "พักน้ำก่อน", ["broll-rerender", "export"]], "they went in once");
      assert.equal(TEXT((await clip.orders("export"))[0])[1], "พักน้ำก่อน");
    },
  })),
  {
    name: "a newer draft cannot be read: the pictures stay as they are until it can",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.wait(3_000);
      await clip.elsewhere(ownDraft([storedPicture(0, "theirs"), storedPicture(1, "mine", { keyword: "pour over" })]));
      await clip.on((_s, server) => { server.failReads = true; });
      await clip.on((s) => { s.moveJoint(0, 5_000); });
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, await clip.on((s) => s.windows[0]!.endMs), (await clip.sees()).save], [["one.mp4", "mine.mp4"], 5_000, "unsaved"]);
      await clip.on((_s, server) => { server.failReads = false; });
      await clip.wait(20_000);
      const now = await clip.sees();
      assert.deepEqual([now.pictures, await clip.on((s) => s.windows[0]!.endMs), now.save, (await clip.stored())!.pictures], [["theirs.mp4", "mine.mp4"], 5_000, "saved", { 0: "theirs.mp4", 1: "mine.mp4" }]);
    },
  },
  {
    name: "the own file is ready after another picture was chosen: that one still waits, and is saved",
    savePictures: true,
    seed: savingSeed({ held: true }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.words(1, "พักน้ำก่อน");
      await clip.press();
      await clip.wait(3_000);
      await clip.pick(1, "later");
      await clip.wait(3_000);
      await clip.finish("export-1");
      await clip.wait(6_000);
      const [now, stored] = [await clip.sees(), (await clip.stored())!];
      assert.deepEqual([await clip.answers(), now.pictures, now.waits, now.save, now.offered, stored.pictures, stored.words[1]],
        [[ok("export-1")], ["one.mp4", "later.mp4"], [false, true], "saved", false, { 1: "later.mp4" }, "พักน้ำก่อน"]);
    },
  },
  {
    name: "the clip has another film by now: pictures the server never had are offered",
    savePictures: true,
    seed: savingSeed({ refusesPictures: { status: 400, body: { error: "invalid_windows" } } }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.wait(3_000);
      await clip.on((s, server) => {
        server.jobs["preview-7"] = { ...server.jobs["preview-1"]!, id: "preview-7" };
        Object.assign(server.projects.clip!, { activeJobId: "preview-7", pendingEdit: null });
        delete server.refusesPictures;
        s.reload();
      });
      await clip.wait(6_000);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.offered, now.save], ["preview-7", ["one.mp4", "two.mp4"], true, "unsaved"]);
      await clip.on((s) => s.restore!.restore());
      await clip.wait(3_000);
      assert.deepEqual([(await clip.sees()).pictures, (await clip.sees()).save, await clip.kept()], [["one.mp4", "mine.mp4"], "saved", []]);
    },
  },
  {
    name: "the clip has another film the moment after a picture was chosen: it is offered all the same",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.on((s, server) => {
        server.jobs["preview-7"] = { ...server.jobs["preview-1"]!, id: "preview-7" };
        Object.assign(server.projects.clip!, { activeJobId: "preview-7", pendingEdit: null });
        server.failSaves = "no net";
        s.setPicture(1, { kind: "stock", src: "/api/stocks/mine.mp4", keyword: "pour over", clipDuration: 9 });
        s.reload();
      });
      await clip.wait(6_000);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.offered, (await clip.kept()).map((key) => key.split(":").at(-1))],
        ["preview-7", ["one.mp4", "two.mp4"], true, ["preview-7"]]);
    },
  },
  {
    name: "the clip has another film, and what waits there cannot be read: nothing of the old film is taken for a change",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.pick(1, "mine");
      await clip.wait(3_000);
      const before = (await clip.saves()).length;
      await clip.on((s, server) => {
        server.jobs["preview-7"] = { ...server.jobs["preview-1"]!, id: "preview-7" };
        Object.assign(server.projects.clip!, { activeJobId: "preview-7", pendingEdit: null });
        server.projectReads = 1;
        s.reload();
      });
      await clip.wait(6_000);
      const now = await clip.sees();
      assert.deepEqual([await clip.on((s) => s.baseJobId), now.pictures, now.save === "unsaved", now.offered, (await clip.saves()).length], ["preview-7", ["one.mp4", "two.mp4"], false, false, before]);
      await clip.words(1, "พักน้ำก่อน");
      await clip.wait(3_000);
      assert.deepEqual((await clip.saves()).slice(before).filter((body) => "windows" in body), []);
    },
  },
  {
    name: "a step back takes away what was not there before",
    savePictures: true,
    seed: savingSeed(),
    async run(clip) {
      await clip.wait(4_000);
      const at = () => clip.on((s, server) => {
        const { subtitleConfig } = (server.projects.clip!.pendingEdit as unknown as { draft: { subtitleConfig: Json } }).draft;
        return [subtitleConfig.fontWeight, s.headline.subheadline, s.save].map((value) => value ?? null);
      });
      await clip.on((s) => { s.setLook({ fontWeight: 600 }); s.setHeadline({ enabled: true, headline: "พาดหัว", subheadline: "บรรทัดรอง" }); });
      await clip.wait(3_000);
      assert.deepEqual(await at(), [600, "บรรทัดรอง", "saved"]);
      await clip.on((s) => { s.setLook({ fontWeight: undefined }); s.setHeadline({ subheadline: undefined }); });
      await clip.wait(3_000);
      assert.deepEqual(await at(), [null, null, "saved"]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual([...await at(), (await clip.sees()).headline], [null, null, "saved", "พาดหัว"]);
    },
  },
  {
    name: "the first picture is a scene drawn by code: it comes back with its own words",
    savePictures: true,
    seed: savingSeed({
      jobs: {
        "preview-1": previewJob("preview-1", { config: { ...FILMS, bgVideos: [FILMS.bgVideos[0], { ...FILMS.bgVideos[1], src: `motion://${SCENE.templateId}`, motionTemplate: SCENE }] } }),
        "preview-5": previewJob("preview-5", { config: FILMS }),
      },
    }, { activeJobId: "preview-5" }),
    async run(clip) {
      await clip.wait(4_000);
      await clip.on((s) => { s.setPicture(1, { kind: "original" }); });
      await clip.wait(4_000);
      const now = () => clip.on((s) => [s.windows[1]!.edit?.src, s.windows[1]!.edit?.motionTemplate?.props?.title, s.windows[1]!.first.state, s.save]);
      assert.deepEqual([await now(), (await clip.saves()).map(({ windows }) => windows)],
        [[`motion://${SCENE.templateId}`, SCENE.props.title, "shown", "saved"], [[{ index: 1, edit: { replacementKind: "original" } }]]]);
      await clip.reload();
      await clip.wait(4_000);
      assert.deepEqual(await now(), [`motion://${SCENE.templateId}`, SCENE.props.title, "shown", "saved"]);
    },
  },
  {
    name: "a picture is shown as what its file is, and a scene drawn by code as the film has it",
    seed: savingSeed({ jobs: { "preview-1": previewJob("preview-1", { config: { ...FILMS, bgVideos: [
      { src: "/api/stocks/own.mp4", stillImage: true },
      { src: "/api/stocks/ai.mp4?v=2", provider: "runpod" },
      { src: "/api/stocks/photo.JPG?width=400" },
      { src: "https://photos.example.test/photo-1?file=a.mp4", provider: "unsplash" },
      { src: "https://films.example.test/film-1?poster=a.jpg", provider: "pexels" },
      { src: `motion://${SCENE.templateId}`, provider: "motion", motionTemplate: SCENE },
      { src: "motion://of-another-time", provider: "motion" },
    ].map((item, index) => ({ ...item, start: index < 6 ? index : 7, end: index < 5 ? index + 1 : index + 2 })) } }) } }),
    async run(clip) {
      await clip.wait(4_000);
      assert.deepEqual(await clip.on((s) => s.windows.map(({ picture }) => picture)), [
        { src: "/api/stocks/own.mp4", still: false },
        { src: "/api/stocks/ai.mp4?v=2", still: false },
        { src: "/api/stocks/photo.JPG?width=400", still: true },
        { src: "https://photos.example.test/photo-1?file=a.mp4", still: true },
        { src: "https://films.example.test/film-1?poster=a.jpg", still: false },
        { src: "/renders/preview-1.mp4", still: false, atSec: 6 },
        { src: "/renders/preview-1.mp4", still: false, atSec: 7.5 },
      ]);
      // A joint that moves does not move the film: the scene is still where it was.
      assert.equal(await clip.on((s) => s.moveJoint(4, 5_600)), 5_600);
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.windows[5]!.startMs, s.windows[5]!.picture?.atSec]), [5_600, 6]);
      // Another picture is chosen: the scene is the one to go back to.
      await clip.on((s) => { s.setPicture(5, { kind: "stock", src: "/api/stocks/new.mp4", keyword: "new", clipDuration: 9 }); });
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.windows[5]!.picture, s.windows[5]!.first]), [
        { src: "/api/stocks/new.mp4", still: false }, { state: "there", picture: { src: "/renders/preview-1.mp4", still: false, atSec: 6 } },
      ]);
    },
  },
  {
    name: "the first picture: there, gone, and not known",
    seed: savingSeed({
      filesGone: ["/api/renders/one.mp4"],
      jobs: {
        "preview-1": previewJob("preview-1", { config: FILMS }),
        "preview-5": previewJob("preview-5", { config: { ...FILMS, bgVideos: FILMS.bgVideos.map((item, index) => ({ ...item, src: `/api/stocks/new-${index}.mp4` })) } }),
      },
    }, { activeJobId: "preview-5" }),
    async run(clip) {
      await clip.wait(4_000);
      const first = (s: ClipSessionFromHook) => s.windows.map((w) => w.first);
      assert.deepEqual(await clip.on(first), [{ state: "gone" }, { state: "there", picture: { src: "/api/renders/two.mp4", still: false } }]);
      assert.equal(await clip.on((s) => s.setPicture(0, { kind: "original" })), true, "it is not worth giving again");
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.windows[0]!.picture?.src, s.windows[0]!.edit, s.changes]), ["/api/stocks/new-0.mp4", null, 0], "there is nothing to go back to");
      await clip.on((s) => { s.setPicture(1, { kind: "original" }); });
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.windows[1]!.picture?.src, s.windows[1]!.first, s.changes]), ["/api/renders/two.mp4", { state: "shown" }, 1]);
    },
  },
  {
    name: "the film does not load any more",
    seed: exportedSeed(),
    async run(clip) {
      await clip.wait(4_000);
      await clip.on((s) => s.player.onVideoError());
      await clip.wait(100);
      assert.deepEqual(await clip.on((s) => [s.status, s.player.previewVideoUrl]), ["file_only", "/renders/export-0.mp4"]);
    },
  },
];

type EditorTitleCheck = {
  name: string;
  seed: Seed;
  run: (page: Page) => Promise<void>;
};

const TITLE_INPUT = 'input[aria-label="ชื่อโปรเจกต์"]';
const advance = (page: Page, ms: number) => page.evaluate((time) => window.__clip.advance(time), ms);
const projectPatches = (page: Page) => page.evaluate(() => window.__clip.traffic.flatMap((entry) => (
  "method" in entry && entry.method === "PATCH" && entry.path === "/api/editor-projects/clip"
    ? [entry.body as Json]
    : []
)));
const subtitlePuts = (page: Page) => page.evaluate(() => window.__clip.traffic.flatMap((entry) => (
  "method" in entry && entry.method === "PUT" && entry.path === "/api/editor-projects/clip/subtitle-draft"
    ? [entry.body as Json]
    : []
)));
const topbarText = (page: Page) => page.$eval("[data-editor-topbar]", (node) => node.textContent ?? "");
const recoveryJournal = (page: Page) => page.evaluate(() => localStorage.getItem("editor-v2-recovery:clip"));
async function retryButtonBox(page: Page) {
  const box = await page.evaluate(() => {
    const btn = [...document.querySelectorAll<HTMLButtonElement>("[data-editor-topbar] button")]
      .find((item) => item.textContent?.trim() === "ลองใหม่");
    if (!btn) return null;
    const rect = btn.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
  });
  assert.ok(box && box.width > 0 && box.height > 0, 'visible "ลองใหม่" button in topbar');
  return box;
}
async function typeTitle(page: Page, text: string) {
  const input = await page.waitForSelector(TITLE_INPUT);
  assert.ok(input, "project title input exists");
  await input.click();
  assert.equal(
    await page.evaluate((sel) => document.activeElement === document.querySelector(sel), TITLE_INPUT),
    true,
    "cursor focuses project name",
  );
  await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).select());
  await page.keyboard.press("Backspace");
  if (text) await page.keyboard.type(text);
  assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), text);
  assert.equal(await page.evaluate((sel) => document.activeElement === document.querySelector(sel), TITLE_INPUT), true, "cursor stays in project name");
}
async function pressRetryFromTitle(page: Page, via: "mouse" | "touch" | "enter" | "space") {
  assert.equal(await page.evaluate((sel) => document.activeElement === document.querySelector(sel), TITLE_INPUT), true, "cursor starts in project name");
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll<HTMLButtonElement>("[data-editor-topbar] button")]
      .find((item) => item.textContent?.trim() === "ลองใหม่");
    const host = window as unknown as { __retryClickCount?: number; __retryBtn?: HTMLButtonElement | null };
    host.__retryClickCount = 0;
    host.__retryBtn = btn ?? null;
    btn?.addEventListener("click", () => { host.__retryClickCount = (host.__retryClickCount ?? 0) + 1; });
  });
  let stillMountedAfterDown = true;
  if (via === "mouse") {
    const { x, y } = await retryButtonBox(page);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await advance(page, 20);
    stillMountedAfterDown = await page.evaluate(() => {
      const host = window as unknown as { __retryBtn?: HTMLButtonElement | null };
      return Boolean(host.__retryBtn?.isConnected);
    });
    await page.mouse.up();
  } else if (via === "touch") {
    const { x, y } = await retryButtonBox(page);
    await page.touchscreen.touchStart(x, y);
    await advance(page, 20);
    stillMountedAfterDown = await page.evaluate(() => {
      const host = window as unknown as { __retryBtn?: HTMLButtonElement | null };
      return Boolean(host.__retryBtn?.isConnected);
    });
    await page.touchscreen.touchEnd();
  } else {
    await page.keyboard.press("Tab");
    await advance(page, 20);
    stillMountedAfterDown = await page.evaluate(() => {
      const host = window as unknown as { __retryBtn?: HTMLButtonElement | null };
      return Boolean(host.__retryBtn?.isConnected);
    });
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
    assert.equal(focused, "ลองใหม่", `Tab from project name reaches "ลองใหม่" (${via})`);
    await page.keyboard.press(via === "enter" ? "Enter" : "Space");
  }
  await advance(page, 20);
  const clicks = await page.evaluate(() => (window as unknown as { __retryClickCount?: number }).__retryClickCount ?? 0);
  return { stillMountedAfterDown, clicks };
}

const EDITOR_TITLE_CHECKS: EditorTitleCheck[] = [
  ...(["mouse", "touch", "enter", "space"] as const).map((via): EditorTitleCheck => ({
    name: `editor title retry (${via}): cursor in project name sends newest draft and ends saved`,
    seed: plainSeed({ failProjectSaves: true }),
    async run(page) {
      await advance(page, 4_000);
      await typeTitle(page, "กาแฟร้อน");
      await advance(page, 1_500);
      assert.equal((await projectPatches(page)).length, 1, "first autosave PATCH ran");
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/, "error status with retry button shown");

      await page.evaluate(() => { window.__clip.server.failProjectSaves = false; });
      const pressResult = await pressRetryFromTitle(page, via);
      assert.equal(pressResult.stillMountedAfterDown, true, `${via}: retry button stays mounted`);
      assert.equal(pressResult.clicks, 1, `${via}: click arrives on retry button`);
      await advance(page, 2_000);

      const patches = await projectPatches(page);
      assert.equal(patches.length, 2, `${via}: exactly one retry PATCH sent`);
      assert.equal(patches[1]?.title, "กาแฟร้อน", `${via}: PATCH title is newest typed name`);
      assert.equal((patches[1]?.draft as Json | undefined)?.projectTitle, "กาแฟร้อน", `${via}: PATCH draft carries newest typed name`);
      assert.match(await topbarText(page), /บันทึกแล้ว/, `${via}: status ends at saved`);
      assert.equal(await recoveryJournal(page), null, `${via}: recovery journal cleared once saved`);
    },
  })),
  ...(["mouse", "touch", "enter", "space"] as const).map((via): EditorTitleCheck => ({
    name: `editor title retry (${via}, trailing space): button keeps click, trims and saves once`,
    seed: plainSeed({ failProjectSaves: true }),
    async run(page) {
      await advance(page, 4_000);
      await typeTitle(page, "กาแฟร้อน ");
      await advance(page, 1_500);
      assert.equal((await projectPatches(page)).length, 1, "first autosave PATCH ran");
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/, "error status shown");

      await page.evaluate(() => { window.__clip.server.failProjectSaves = false; });
      const pressResult = await pressRetryFromTitle(page, via);
      assert.equal(pressResult.stillMountedAfterDown, true, `${via} (trailing space): retry button stays mounted`);
      assert.equal(pressResult.clicks, 1, `${via} (trailing space): click arrives on retry button`);
      await advance(page, 2_000);

      const patches = await projectPatches(page);
      assert.equal(patches.length, 2, `${via} (trailing space): exactly one retry PATCH sent`);
      assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), "กาแฟร้อน");
      assert.equal(patches[1]?.title, "กาแฟร้อน");
      assert.equal((patches[1]?.draft as Json | undefined)?.projectTitle, "กาแฟร้อน");
      assert.match(await topbarText(page), /บันทึกแล้ว/);
      assert.equal(await recoveryJournal(page), null);
    },
  })),
  {
    name: "editor title retry (mouse, empty): button keeps click, normalizes to New Project and saves once",
    seed: plainSeed({ failProjectSaves: true }),
    async run(page) {
      await advance(page, 4_000);
      await typeTitle(page, "");
      await advance(page, 1_500);
      assert.equal((await projectPatches(page)).length, 1, "first autosave PATCH ran");
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/, "error status shown");

      await page.evaluate(() => { window.__clip.server.failProjectSaves = false; });
      const pressResult = await pressRetryFromTitle(page, "mouse");
      assert.equal(pressResult.stillMountedAfterDown, true, "empty: retry button stays mounted");
      assert.equal(pressResult.clicks, 1, "empty: click arrives on retry button");
      await advance(page, 2_000);

      const patches = await projectPatches(page);
      assert.equal(patches.length, 2, "exactly one retry PATCH sent");
      assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), "New Project");
      assert.equal(patches[1]?.title, "New Project");
      assert.equal((patches[1]?.draft as Json | undefined)?.projectTitle, "New Project");
      assert.match(await topbarText(page), /บันทึกแล้ว/);
    },
  },
  {
    name: "editor title blur: leaving unchanged name makes no save or state change; empty and spaces normalize",
    seed: plainSeed(),
    async run(page) {
      await advance(page, 4_000);
      assert.match(await topbarText(page), /บันทึกอัตโนมัติ/);

      // Focus and blur without changing anything while idle
      await page.click(TITLE_INPUT);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await advance(page, 2_500);
      assert.equal((await projectPatches(page)).length, 0, "no PATCH when leaving unchanged title while idle");
      assert.match(await topbarText(page), /บันทึกอัตโนมัติ/, "status stays idle");
      assert.equal(await recoveryJournal(page), null, "no recovery journal written");

      // Save one real edit, then focus and blur without changing anything while saved
      await typeTitle(page, "ชาเขียว");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await advance(page, 2_000);
      assert.equal((await projectPatches(page)).length, 1);
      assert.match(await topbarText(page), /บันทึกแล้ว/);

      await page.click(TITLE_INPUT);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await advance(page, 2_500);
      assert.equal((await projectPatches(page)).length, 1, "no extra PATCH when leaving unchanged title while saved");
      assert.match(await topbarText(page), /บันทึกแล้ว/, "status stays saved");
      assert.equal(await recoveryJournal(page), null);

      // Empty (spaces only) becomes "New Project" on blur
      await typeTitle(page, "   ");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await advance(page, 2_000);
      assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), "New Project");
      assert.equal((await projectPatches(page)).at(-1)?.title, "New Project");
      assert.match(await topbarText(page), /บันทึกแล้ว/);

      // Outer spaces are trimmed on blur
      await typeTitle(page, "  ชาเย็น  ");
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await advance(page, 2_000);
      assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), "ชาเย็น");
      assert.equal((await projectPatches(page)).at(-1)?.title, "ชาเย็น");
      assert.match(await topbarText(page), /บันทึกแล้ว/);
    },
  },
  {
    name: "editor title retry: subtitle save beside project name retries cleanly when cursor is in project name",
    seed: plainSeed({ failSaves: true }),
    async run(page) {
      await advance(page, 4_000);
      await say(1, "พักน้ำสักครู่")(page);
      await advance(page, 1_500);
      assert.equal((await subtitlePuts(page)).length, 1, "subtitle save attempted and failed");
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/);

      await page.click(TITLE_INPUT);
      await page.evaluate(() => { window.__clip.server.failSaves = false; });
      const pressResult = await pressRetryFromTitle(page, "mouse");
      assert.equal(pressResult.clicks, 1, "subtitle-only retry click arrives");
      await advance(page, 2_500);

      assert.equal((await projectPatches(page)).length, 0, "no spurious project PATCH for unchanged title");
      assert.equal((await subtitlePuts(page)).length, 2, "subtitle save retried once");
      assert.match(await topbarText(page), /บันทึกแล้ว/, "topbar ends at saved instead of stuck saving");
    },
  },
  {
    name: "editor title retry: both project and subtitle saves failed with cursor in project name",
    seed: plainSeed({ failSaves: true, failProjectSaves: true }),
    async run(page) {
      await advance(page, 4_000);
      await say(1, "พักน้ำสักครู่")(page);
      await typeTitle(page, "กาแฟร้อน");
      await advance(page, 1_500);
      assert.equal((await projectPatches(page)).length, 1);
      assert.equal((await subtitlePuts(page)).length, 1);
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/);

      await page.evaluate(() => {
        window.__clip.server.failSaves = false;
        window.__clip.server.failProjectSaves = false;
      });
      const pressResult = await pressRetryFromTitle(page, "mouse");
      assert.equal(pressResult.clicks, 1, "combined retry click arrives");
      await advance(page, 2_500);

      const patches = await projectPatches(page);
      assert.equal(patches.length, 2, "project retried once");
      assert.equal(patches[1]?.title, "กาแฟร้อน");
      assert.equal((await subtitlePuts(page)).length, 2, "subtitles retried once");
      assert.match(await topbarText(page), /บันทึกแล้ว/);
    },
  },
  {
    name: "editor title retry (Tab away): leaving retry button without pressing still trims trailing space",
    seed: plainSeed({ failProjectSaves: true }),
    async run(page) {
      await advance(page, 4_000);
      await typeTitle(page, "กาแฟร้อน ");
      await advance(page, 1_500);
      assert.equal((await projectPatches(page)).length, 1);
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/);

      await page.evaluate(() => { window.__clip.server.failProjectSaves = false; });
      await page.keyboard.press("Tab");
      await advance(page, 20);
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ""), "ลองใหม่");
      // Shift+Tab back into the input must not trim while editing.
      await page.keyboard.down("Shift");
      await page.keyboard.press("Tab");
      await page.keyboard.up("Shift");
      await advance(page, 20);
      assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), "กาแฟร้อน ");
      assert.match(await topbarText(page), /ยังไม่ได้บันทึก.*ลองใหม่/);

      // Tab to retry button, then Tab past it without pressing: trims and saves once.
      await page.keyboard.press("Tab");
      await advance(page, 20);
      await page.keyboard.press("Tab");
      await advance(page, 2_000);

      const patches = await projectPatches(page);
      assert.equal(patches.length, 2, "trim on leaving retry button sends one PATCH");
      assert.equal(await page.$eval(TITLE_INPUT, (node) => (node as HTMLInputElement).value), "กาแฟร้อน");
      assert.equal(patches[1]?.title, "กาแฟร้อน");
      assert.match(await topbarText(page), /บันทึกแล้ว/);
    },
  },
];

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
  const kept = JSON.parse(sessionStorage.getItem("kept") ?? "null") as { server: Seed; exports: number; renders: number; made: number; now: number } | null;
  const server = kept?.server ?? copy(seed);
  if (kept) ({ made, now } = kept);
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
    session: null, statuses: [], answers: [], ran: 0, toasts: () => [],
    finish: (jobId) => finish(server.jobs[jobId]!),
    keep: () => sessionStorage.setItem("kept", JSON.stringify({ server, exports, renders, made, now })),
  };
  window.__clip = clip;
  window.addEventListener("error", (event) => clip.problems.push(`error: ${event.message}`));
  window.addEventListener("unhandledrejection", (event) => clip.problems.push(`unhandled: ${String(event.reason)}`));

  if (seed.lastOpened) localStorage.setItem("editor-v2-project-id", seed.lastOpened);

  // The server: as much of each route as the editor can tell from outside.
  let exports = kept?.exports ?? 0;
  let renders = kept?.renders ?? 1;
  /** The project as the page may see it: a draft that belongs to another render is not shown. */
  const shown = ({ revision, pendingEdit, ...open }: Project) => ({
    ...open, pendingEdit: pendingEdit?.baseJobId === open.activeJobId ? { revision, ...pendingEdit } : null,
  });
  /** The editor state the server stores with an order for a file: the page's words on the source's film. */
  const snapshotOf = (asked: Json) => {
    const { videoUrl, preview } = server.jobs[String(asked.sourceJobId)]!.output as { videoUrl: string; preview: Json };
    return { ...(asked.editorSnapshot as Json), videoUrl, preview: { ...preview, captions: (asked.editorSnapshot as Json).captions } };
  };
  const finish = (job: Job) => {
    const asked = job.asked as Json;
    const open = server.projects[String(job.projectId)]!;
    const source = server.jobs[String(asked.sourceJobId)]!;
    const output = source.output as { videoUrl: string; preview: Json & { config: { bgVideos: Json[] } } };
    if (asked.mode === "export") {
      const snapshot = snapshotOf(asked);
      if (server.failExports) {
        Object.assign(job, { status: "failed", errorMessage: typeof server.failExports === "string" ? server.failExports : "เบิร์นซับไม่สำเร็จ", failedExportRecovery: { sourceJobId: source.id, editSnapshot: snapshot } });
        open.status = "post";
        return;
      }
      Object.assign(job, {
        status: "done", progress: 100, mediaState: source.mediaState,
        output: { version: 2, videoUrl: `/renders/${job.id}.mp4`, videoId: `video-${job.id}`, sourceJobId: source.id, editSnapshot: snapshot },
      });
      Object.assign(open, { status: "exported", latestVideoId: `video-${job.id}` });
      // The draft it exported is gone from now on. One that was changed since is not that one.
      if (open.revision === job.atRevision) Object.assign(open, { pendingEdit: null, revision: open.revision + 1 });
      return;
    }
    if (server.renders) {
      Object.assign(job, server.renders);
      return;
    }
    const bgVideos = output.preview.config.bgVideos.map((item, index) => {
      const edit = (asked.windowEdits as Json[]).find((change) => change.index === index);
      const { index: _index, src, replacementKind: _kind, imageJobId: _made, enabled, ...beside } = edit ?? {};
      return { ...item, ...(src ? { src, keyword: undefined, stillImage: undefined } : {}), ...(enabled === undefined ? {} : { brollEnabled: enabled }), ...beside };
    });
    // The draft was changed under it: it would not fit the new film.
    if (open.pendingEdit && open.revision !== job.atRevision) {
      Object.assign(job, { status: "failed", errorCode: "stale_revision", errorMessage: "กรุณาโหลด Editor ใหม่ แล้วกด Apply อีกครั้ง" });
      return;
    }
    Object.assign(job, {
      status: "done", progress: 100, mediaState: source.mediaState,
      output: { version: 2, videoUrl: `/renders/${job.id}.mp4`, preview: { ...output.preview, config: { ...output.preview.config, bgVideos } } },
    });
    open.activeJobId = job.id;
    if (open.pendingEdit) {
      const { draft } = open.pendingEdit;
      // What was put in waits no longer.
      Object.assign(draft, withWindows(draft, (asked.windowEdits as Json[]).map(({ index }) => ({ index: Number(index), edit: null }))));
      open.pendingEdit.baseJobId = job.id;
      open.revision += 1;
    }
  };
  const firstWindows = () => (server.jobs["preview-1"]?.output as { preview: { config: { bgVideos: Json[] } } } | undefined)?.preview.config.bgVideos ?? [];
  /** The pictures of the first render. */
  const firstPictures = () => {
    return firstWindows().map(({ src, stillImage }, index) => (
      { index, src: server.filesGone?.includes(String(src)) ? null : String(src), stillImage: stillImage === true }));
  };
  /** The changes of pictures as the server gives them back. Windows that were not sent stay. */
  const withWindows = (draft: Json | undefined, sent: Array<{ index: number; edit: Json | null }>) => {
    const others = (list: unknown) => ((list ?? []) as Json[]).filter((item) => !sent.some(({ index }) => index === item.index));
    const [windowEdits, windowMedia] = [others(draft?.windowEdits), others(draft?.windowMedia)];
    for (const { index, edit } of sent) {
      if (!edit) continue;
      const { replacementKind: kind, ...fields } = edit;
      const isFirst = kind === "original";
      windowEdits.push({
        index, ...(isFirst || kind === "ai" ? { enabled: true } : {}), ...fields, ...(isFirst ? { src: firstPictures()[index]!.src, motionTemplate: firstWindows()[index]!.motionTemplate } : kind ? { replacementKind: kind } : {}),
      });
      windowMedia.push({ index, status: "ready", ...(isFirst ? { original: true } : {}) });
    }
    const inOrder = (left: Json, right: Json) => Number(left.index) - Number(right.index);
    return { windowEdits: windowEdits.sort(inOrder), windowMedia: windowMedia.sort(inOrder) };
  };
  const answer = async (method: string, path: string, body: Json): Promise<[status: number, body: unknown]> => {
    if (server.failReads && method === "GET" && /^\/api\/(editor-projects|videos\/jobs)\//.test(path)) return [500, { error: "unknown" }];
    const [, projectId, part] = /^\/api\/editor-projects\/([^/?]+)(\/subtitle-draft|\/pending-edit)?$/.exec(path) ?? [];
    if (projectId) {
      const open = server.projects[projectId];
      if (!open) return [404, { error: "not_found" }];
      if (method === "GET" && server.projectReads !== undefined && (server.projectReads -= 1) < 0) return [500, { error: "unknown" }];
      if (part === "/subtitle-draft" && method === "PUT") {
        const windows = body.windows as Array<{ index: number; edit: Json | null }> | undefined;
        const overlays = body.overlays as Json | undefined;
        if (server.failSaves === "no net") throw new TypeError("Failed to fetch");
        if (server.failSaves === "off") return [503, { error: "disabled" }];
        if (server.failSaves === true || (server.failSaves === "pictures" && windows?.length)) return [500, { error: "unknown" }];
        if (windows && server.refusesPictures) return [server.refusesPictures.status, server.refusesPictures.body];
        if (body.baseJobId !== open.activeJobId) return [409, { error: "base_changed" }];
        const live = open.pendingEdit?.baseJobId === open.activeJobId ? open.pendingEdit : null;
        if (open.pendingEdit && !live && !open.pendingEdit.draft.webOnly) return [409, { error: "draft_elsewhere" }];
        const { captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs } = body;
        const source = server.jobs[String(body.baseJobId)]!.output as { preview: Json };
        const draft: Json = {
          ...(live?.draft ?? { webOnly: true, originalCaptions: source.preview.captions }),
          captions, captionOverrides, subtitleConfig, cardLen, tailHoldMs, ...(windows ? withWindows(live?.draft, windows) : {}),
        };
        if (overlays && !draft.webOnly) {
          for (const [name, value] of Object.entries(overlays)) { if (value === null) delete draft[name]; else draft[name] = value; }
        }
        // What the person changed is not the agent's any more.
        const theirs = draft.agentChanges as { windows: number[]; text: unknown[]; other: string[] } | undefined;
        if (theirs) {
          const names: Record<string, string> = { headlineHook: "headline", backgroundMusic: "music" };
          draft.agentChanges = {
            ...theirs, windows: theirs.windows.filter((index) => !windows?.some((sent) => sent.index === index)),
            other: theirs.other.filter((name) => !Object.keys(overlays ?? {}).some((sent) => names[sent] === name)),
          };
        }
        const said = { webOnly: draft.webOnly === true, ...((windows || overlays) && theirs ? { agentChanges: draft.agentChanges } : {}) };
        // Sent once more word for word, as after an answer that got lost.
        const stored = (live?.draft.windowEdits as Json[] | undefined ?? []).every((edit) => windows?.some((sent) => sent.index === edit.index));
        const known = live !== null && body.expectedRevision === open.revision;
        const same = live !== null && JSON.stringify(live.draft) === JSON.stringify(draft);
        if (windows && same && (known || (draft.webOnly && stored))) return [200, { ok: true, revision: open.revision, ...said }];
        const making = Object.values(server.jobs).some((job) => (
          job.projectId === projectId && ["queued", "processing"].includes(job.status) && (job.asked as Json | undefined)?.mode === "broll-rerender"));
        if (making) return [409, { error: "render_in_flight" }];
        if (live && !known) return [409, { error: "stale_revision" }];
        open.pendingEdit = { baseJobId: String(body.baseJobId), draft };
        open.revision += 1;
        if (server.failSaves === "answers") throw new TypeError("Failed to fetch");
        return [200, { ok: true, revision: open.revision, ...said }];
      }
      if (part === "/pending-edit" && method === "GET") return [200, { revision: open.revision, firstPictures: firstPictures() }];
      if (method === "GET") return [200, { project: shown(open) }];
      if (method === "PATCH") {
        if (server.failProjectSaves) return [500, { error: "unknown" }];
        if (body.draft) Object.assign(open, { draft: body.draft, draftRevision: body.draftRevision });
        // As on the server: the answer to a save does not speak of the draft of the edit.
        return [200, { project: { ...shown(open), pendingEdit: undefined } }];
      }
    }
    if (path === "/api/videos/jobs" && method === "POST") {
      const source = server.jobs[String(body.sourceJobId)];
      const open = source && server.projects[String(source.projectId)];
      if (!open) return [404, { error: "not_found" }];
      const meets = server.meets?.shift();
      if (meets === "no net") throw new TypeError("Failed to fetch");
      if (typeof meets === "object") return [meets.status, meets.body];
      const known = body.expectedPendingRevision;
      // Not even an export that knows of no draft may go around the one that is stored.
      if (known === undefined ? open.pendingEdit?.baseJobId === source.id && body.mode === "export" : known !== open.revision) {
        return [409, { error: "stale_revision" }];
      }
      const operation = body.mode === "export" ? "export" : "broll-rerender";
      // Asked by a clip page: the same file is not made twice, and the draft it holds is gone then.
      const contents = (from: Json) => JSON.stringify({ ...from, idempotencyKey: undefined, expectedPendingRevision: undefined });
      const same = body.reuseUnchanged ? Object.values(server.jobs).reverse().find((job) => (
        job.asked && job.type === "export" && job.status !== "failed" && contents(job.asked as Json) === contents(body)
      )) : undefined;
      if (same) {
        if (open.pendingEdit) Object.assign(open, { pendingEdit: null, revision: open.revision + 1 });
        if (meets === "lost") throw new TypeError("Failed to fetch");
        return [200, {
          jobId: same.id, status: same.status, reused: true,
          idempotencyKey: body.idempotencyKey, idempotencyFingerprint: await clip.fingerprint(operation, body),
        }];
      }
      const id = operation === "export" ? `export-${++exports}` : `preview-${++renders}`;
      const job: Job = {
        ...source, id, status: "queued", progress: 0, queuePosition: 1, output: null, mediaState: undefined, polls: 0, asked: body,
        type: operation === "export" ? "export" : "create",
        idempotencyKey: body.idempotencyKey, idempotencyFingerprint: await clip.fingerprint(operation, body), atRevision: open.revision,
      };
      const answered = { idempotencyKey: job.idempotencyKey, idempotencyFingerprint: job.idempotencyFingerprint };
      // Such a file is kept under a key of the server.
      if (body.reuseUnchanged) Object.assign(job, { idempotencyKey: `server-${id}`, idempotencyFingerprint: `server-print-${id}` });
      server.jobs[id] = job;
      if (operation === "export") Object.assign(open, { status: "exporting", activeExportJobId: id });
      if (meets === "lost") throw new TypeError("Failed to fetch");
      return [201, { jobId: id, ...answered, projectId: open.id, type: job.type }];
    }
    const [, jobId, opening] = /^\/api\/videos\/jobs\/([^/?]+)(\?opening=1)?$/.exec(path) ?? [];
    if (jobId && method === "GET") {
      const job = server.jobs[jobId];
      if (!job) return [404, { error: "not_found" }];
      // Waits, works, is done: one step further with every question.
      if (job.asked && ["queued", "processing"].includes(job.status) && !server.held) {
        job.polls = Number(job.polls) + 1;
        if (job.polls === 2) Object.assign(job, { status: "processing", progress: 50, queuePosition: null });
        if (Number(job.polls) > 2) finish(job);
      }
      const asked = job.asked as Json | undefined;
      const runningExport = opening && asked?.mode === "export" && ["queued", "processing"].includes(job.status)
        ? { sourceJobId: asked.sourceJobId, editSnapshot: snapshotOf(asked) } : undefined;
      return [200, { ...job, asked: undefined, polls: undefined, atRevision: undefined, runningExport }];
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
  import { toast } from "sonner";
  import { fingerprintVideoJobRequest } from ${JSON.stringify(join(ROOT, "src/lib/video-job-idempotency.ts"))};
  window.__clip.fingerprint = fingerprintVideoJobRequest;
  // A page of one clip: given the id behind the "#", or left to find it as the editor does.
  function OneClip({ projectId }) {
    const { project } = useClipSession({ projectId });
    const state = project.recovery.status === "load-error" ? [project.recovery.message] : [project.projectTitle, project.projectInitialization];
    return <p>{[project.projectId, ...state].join(" | ")}</p>;
  }
  window.__clip.toasts = () => toast.getHistory().map((item) => String(item.title));
  const ran = () => { window.__clip.ran += 1; };
  function ClipPage({ projectId }) {
    const savePictures = location.search === "?save-pictures";
    const session = useClipSession({ projectId, forClip: true, ...(savePictures ? { savePictures } : {}) });
    window.__clip.session = session;
    const { statuses } = window.__clip;
    if (statuses.at(-1) !== session.status) statuses.push(session.status);
    const { afterPicturesAreIn } = session;
    React.useEffect(() => { afterPicturesAreIn(ran); return () => afterPicturesAreIn(null); }, [afterPicturesAreIn]);
    return <p>{session.status}</p>;
  }
  const given = location.hash.slice(1) || undefined;
  createRoot(document.getElementById("root")).render(
    location.pathname === "/clip" ? <OneClip projectId={given} />
      : location.pathname === "/clip-page" ? <React.StrictMode><ClipPage projectId={given} /></React.StrictMode> : <EditorV2Shell />,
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
  "@clerk/nextjs": editorClerkStub,
  "next/navigation": "const router = { push() {}, replace() {}, refresh() {}, back() {} }; export const useRouter = () => router; export const usePathname = () => '/video-editor';",
  "next/font/google": editorFontsStub,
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

async function bundle() {
  const result = await build({
    stdin: { contents: ENTRY, loader: "tsx", resolveDir: ROOT, sourcefile: "clip-session-page.tsx" },
    outfile: "bundle.js",
    bundle: true, write: false, platform: "browser", format: "iife", logLevel: "error",
    banner: { js: 'var process = { env: { NODE_ENV: "production", NEXT_PUBLIC_BROLL_WINDOW_EDIT: "1" } };' },
    define: { "process.env.NODE_ENV": '"production"' },
    alias: {
      react: join(ROOT, "node_modules/next/dist/compiled/react"),
      "react-dom": join(ROOT, "node_modules/next/dist/compiled/react-dom"),
    },
    plugins: [plugin],
  });
  return {
    script: result.outputFiles.find((file) => file.path.endsWith(".js"))!.text,
    styles: result.outputFiles.find((file) => file.path.endsWith(".css"))?.text ?? "",
  };
}

// ── Playing a scenario ───────────────────────────────────────────────────────────────────────────────────────────

/** So many pages are open at one time. All of them at once are too much for a slow machine: they do not even load. */
const PLACES = 24;
let placesTaken = 0;
const waitingForPlace: (() => void)[] = [];
async function inPlace<T>(work: () => Promise<T>): Promise<T> {
  if (placesTaken < PLACES) placesTaken += 1;
  else await new Promise<void>((free) => waitingForPlace.push(free));
  try {
    return await work();
  } finally {
    // The place goes on to the next one, or is free.
    const next = waitingForPlace.shift();
    if (next) next();
    else placesTaken -= 1;
  }
}

async function open(browser: Browser, address: string, seed: Seed, firstStep: string, phone = false) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  // The compiler of this script wraps functions in a helper the page does not have.
  await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn");
  await page.evaluateOnNewDocument(pretend, seed, firstStep);
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(address, { waitUntil: "domcontentloaded" });
  return { context, page, errors };
}

async function checkEditorTitle(browser: Browser, origin: string, { seed, run }: EditorTitleCheck) {
  const { context, page, errors } = await open(browser, `${origin}/video-editor?projectId=clip`, seed, "open");
  try {
    // This harness omits Tailwind CSS, so PostPhase's uncontained position:absolute clips otherwise cover the topbar.
    await page.addStyleTag({ content: "[data-editor-topbar] { position: relative; z-index: 9999; }" });
    await run(page);
    const { problems } = await page.evaluate(() => ({ problems: window.__clip.problems }));
    assert.deepEqual([...problems, ...errors], [], "the page ran into problems");
  } finally {
    await context.close();
  }
}

async function checkClipPage(browser: Browser, origin: string, { seed, run, savePictures }: ClipPageCheck) {
  const { context, page, errors } = await open(browser, `${origin}/clip-page${savePictures ? "?save-pictures" : ""}#clip`, seed, "open");
  try {
    await run(new Clip(page), savePictures === true);
    const { problems, toasts } = await page.evaluate(() => ({ problems: window.__clip.problems, toasts: window.__clip.toasts() }));
    assert.deepEqual([...problems, ...errors], [], "the page ran into problems");
    assert.deepEqual(toasts, [], "no toasts");
  } finally {
    await context.close();
  }
}

async function play(browser: Browser, origin: string, scenario: Scenario): Promise<{ traffic: Entry[]; screen: string }> {
  const { context, page, errors } = await open(
    browser, `${origin}${scenario.address ?? "/video-editor?projectId=clip"}`, scenario.seed, scenario.steps[0]![0], scenario.phone,
  );
  try {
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
    inPlace(() => play(browser, origin, oneClipPage(`/clip?projectId=${id}`, lastOpened))),
    inPlace(() => play(browser, origin, oneClipPage(`/clip?projectId=other#${id}`, lastOpened))),
  ]);
  assert.equal(address.screen, sees, `"${id}" in the address`);
  assert.equal(given.screen, sees, `"${id}" given to the page`);
  compare(`"${id}" given to the page, against "${id}" in the address`, given.traffic, address.traffic);
  assert.deepEqual(given.traffic.filter((entry) => "path" in entry && /other|editor-projects($|\?)/.test(entry.path)), [], "never another clip");
}

async function main() {
  let failed = 0;
  for (const { name, run } of process.argv.some((word) => word.startsWith("--clip=")) ? [] : PLAIN) {
    try {
      await run();
      console.log(`ok: ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAILED: ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failed || process.argv.includes("--plain")) {
    process.exitCode = failed ? 1 : 0;
    return;
  }
  const { script, styles } = await bundle();
  // Films never arrive and never fail, so no player says that the clip is gone.
  const server = createServer((request, response) => {
    if (request.url === "/bundle.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      response.end(script);
    } else if (request.url === "/bundle.css") {
      response.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
      response.end(styles);
    } else if (!request.url?.startsWith("/renders/") && !request.url?.startsWith("/music/")) {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>');
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || (process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : await puppeteer.executablePath()),
    headless: true, args: ["--no-sandbox"],
  });
  try {
    const only = process.argv.find((word) => word.startsWith("--clip="))?.slice(7);
    const clipPages = CLIP_PAGE.flatMap((check) => (check.savePictures === undefined ? [false, true] : [check.savePictures]).map((savePictures) => (
      { ...check, savePictures, name: `clip page${savePictures ? " that saves pictures" : ""}, ${check.name}` }
    ))).filter(({ name }) => !only || name.includes(only));
    const editorTitleChecks = EDITOR_TITLE_CHECKS.filter(({ name }) => !only || name.includes(only));
    const [played, given, pages, titleChecks] = await Promise.all([
      Promise.allSettled(only ? [] : SCENARIOS.map((scenario) => inPlace(() => play(browser, origin, scenario)))),
      Promise.allSettled(only ? [] : GIVEN.map((page) => checkGiven(browser, origin, page))),
      Promise.allSettled(clipPages.map((page) => inPlace(() => checkClipPage(browser, origin, page)))),
      Promise.allSettled(editorTitleChecks.map((check) => inPlace(() => checkEditorTitle(browser, origin, check)))),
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
    pages.forEach((result, index) => {
      const { name } = clipPages[index]!;
      if (result.status === "rejected") say(new Error(`${name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`));
      else console.log(`ok: ${name}`);
    });
    titleChecks.forEach((result, index) => {
      const { name } = editorTitleChecks[index]!;
      if (result.status === "rejected") say(new Error(`${name}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`));
      else console.log(`ok: ${name}`);
    });
    if (RECORD && !only && !failed) writeFileSync(FIXTURE, write(recordings));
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
