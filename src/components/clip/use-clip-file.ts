"use client";

/**
 * One press gives the file: what a press on ดาวน์โหลดคลิป does on the finished-clip page and on the edit page. The
 * session saves, puts pictures in and asks for the file; this knows what was pressed, waits for the file and hands it
 * over once. A machine outside React, so it can be checked without a browser: `scripts/verify-clip-file.ts`.
 */
import { useAuth } from "@clerk/nextjs";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { ClipExportResult, ClipLatestFile, ClipSession } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { askedFiles, rememberAsked, rememberHanded } from "@/lib/asked-files";
import { trackClipDownload, type ClipDownload } from "@/lib/clip-download-telemetry";
import { buildHeroSocialHandoffUrl, buildSocialPostCaptionPack, HERO_AI_SOCIAL_SCHEDULER_URL } from "@/lib/social-post-handoff";
import { clipStarted } from "@/lib/use-active-clips";
import { resolveVideoDownloadFilename } from "@/lib/video-export-name";
import type { ClipFile, ClipFileState, ClipFileSurface, UseClipFile } from "./clip-props";
import { browserCanShare, fetchForSharing, shareFile } from "./share-clip";

type Input = Parameters<UseClipFile>[0] & {
  /** Clerk's id, under which the menu looks the files up. Undefined until Clerk has said it. */
  accountId: string | null | undefined;
};

/** What the machine does to the browser. */
export type ClipFileWorld = {
  download: (url: string, name: string) => void;
  count: (download: ClipDownload) => void;
  askedFiles: typeof askedFiles;
  rememberAsked: typeof rememberAsked;
  rememberHanded: typeof rememberHanded;
  /** The menu asks for the person's clips now. */
  clipStarted: () => void;
  canShare: () => boolean;
  fetchForSharing: (url: string, name: string, signal: AbortSignal) => Promise<File | null>;
  share: typeof shareFile;
  copy: (text: string) => void;
  say: (words: string) => void;
  openTab: (url: string) => void;
};

const REFUSED: Partial<Record<Extract<ClipExportResult, { ok: false }>["code"], ClipFileState>> = {
  empty_row: "empty_row",
  too_many_jobs: "too_many",
  stale_revision: "changed_elsewhere",
  offline: "failed",
  // The pictures are in. The file was not made, because the clip was changed while they went in.
  pictures_stopped: "ready",
};
const PICTURES_ARE_IN = "เปลี่ยนภาพให้แล้ว คลิปถูกแก้ระหว่างรอ กดดาวน์โหลดอีกครั้ง";
/** States without a button that asks for the file. */
const NOT_NOW: ClipFileState[] = ["none", "pictures", "making", "started"];

const isOpen = ({ status }: ClipSession) => status === "ready" || status === "file_only";
const isPhone = (surface: ClipFileSurface) => surface.endsWith("mobile");
const picturesWait = ({ windows }: ClipSession) => windows.some(({ edit }) => edit !== null);

function rowOfCard({ rows }: ClipSession, card: number | undefined): number {
  return (rows.find(({ captionIndexes }) => card !== undefined && captionIndexes.includes(card)) ?? rows.find(({ text }) => !text.trim()))?.index ?? 0;
}

export function createClipFileMachine(world: ClipFileWorld) {
  let current: Input | null = null;
  let here = true;
  let version = 0;
  const listeners = new Set<() => void>();

  /** Between a press and its answer. */
  let pressed = false;
  /** The job whose file is waited for. `changes`: what the person had changed when it was asked for. */
  let waiting: { jobId: string; before: string | null; changes: number; again: boolean } | null = null;
  /** Said until the next press or the next change. */
  let refusal: { state: ClipFileState; message: string | null; rowIndex: number | null; changes: number } | null = null;
  /** The file the browser was given last. */
  let given: { file: ClipLatestFile; changes: number } | null = null;
  /** What was last looked up among the files this browser asked for. */
  let looked = "";
  /** On its way for the share sheet, then there. */
  let toShare: { load: AbortController; file: File | null } | null = null;
  let sheetOpen = false;
  let listensTo: ClipSession["afterPicturesAreIn"] | null = null;

  function changed() {
    version += 1;
    listeners.forEach((listener) => listener());
  }

  function stateOf(session: ClipSession): ClipFileState {
    if (!pressed && !waiting && (!isOpen(session) || (session.status === "file_only" && !session.latestFile?.videoUrl))) return "none";
    if (session.puttingPicturesIn || (pressed && picturesWait(session))) return "pictures";
    if (pressed || waiting) return "making";
    if (refusal?.changes === session.changes) return refusal.state;
    return given?.changes === session.changes && !picturesWait(session) ? "started" : "ready";
  }

  // ── The file goes to the browser ─────────────────────────────────────────

  const scriptOf = ({ rows }: ClipSession) => rows.map(({ text }) => text).filter(Boolean).join("\n");
  const nameOf = (session: ClipSession) =>
    resolveVideoDownloadFilename({ projectTitle: session.name, headline: session.headline.headline, script: scriptOf(session) });

  function count(kind: ClipDownload["kind"], file: ClipLatestFile) {
    world.count({ surface: current!.surface, kind, videoId: file.videoId ?? undefined, jobId: file.jobId });
  }

  function give(kind: "clip" | "tiktok_sound", file: ClipLatestFile) {
    const url = kind === "clip" ? file.videoUrl : file.tiktokSoundVideoUrl;
    if (!url) return;
    const name = nameOf(current!.session);
    world.download(url, kind === "clip" ? name : name.replace(/\.mp4$/i, "-forTikTokSound.mp4"));
    count(kind, file);
  }

  /** `again`: it was pressed for although this browser had it before. Else it is given only if no other tab or visit did. */
  function handOver(file: ClipLatestFile, changes: number, again: boolean) {
    const { session, surface, accountId } = current!;
    given = { file, changes };
    const first = world.rememberHanded(accountId, { jobId: file.jobId, projectId: session.projectId });
    if (first || again) give("clip", file);
    dropShare();
    if (isPhone(surface) && stateOf(session) === "started" && world.canShare()) {
      const mine = toShare = { load: new AbortController(), file: null as File | null };
      void world.fetchForSharing(file.videoUrl!, nameOf(session), mine.load.signal).then((loaded) => {
        if (toShare !== mine || !loaded) return;
        mine.file = loaded;
        changed();
      });
    }
  }

  function dropShare() {
    toShare?.load.abort();
    toShare = null;
  }

  // ── A press ──────────────────────────────────────────────────────────────

  async function start() {
    if (pressed || waiting || !current) return;
    const { session } = current;
    const { changes } = session;
    refusal = null;
    if (session.status === "file_only") {
      if (session.latestFile?.videoUrl) handOver(session.latestFile, changes, true);
      return changed();
    }
    pressed = true;
    const pictures = picturesWait(session);
    if (pictures) session.setThenMakeFile(true);
    changed();

    let answer: ClipExportResult;
    try {
      answer = await session.exportNow({ picturesConfirmed: true });
    } catch {
      answer = { ok: false, code: "failed", message: null };
    }
    pressed = false;
    const now = current.session;
    // Without an answer the pictures may still go in: found again after a reload, they are followed by the file.
    if ((pictures || now.thenMakeFile) && (answer.ok || answer.code !== "offline")) now.setThenMakeFile(false);

    if (answer.ok) {
      const { jobId } = answer;
      const { accountId } = current;
      const again = world.askedFiles(accountId).some((file) => file.jobId === jobId && file.state === "handed");
      world.rememberAsked(accountId, { jobId, projectId: now.projectId });
      const { latestFile } = current.session;
      if (latestFile?.jobId !== jobId || latestFile.state !== "ready") world.clipStarted();
      waiting = { jobId, before: latestFile?.jobId ?? null, changes, again };
      look();
    } else {
      const state = REFUSED[answer.code] ?? (answer.message ? "refused" : "failed");
      refusal = {
        state,
        message: state === "refused" ? answer.message : state === "ready" ? PICTURES_ARE_IN : null,
        rowIndex: state === "empty_row" ? rowOfCard(now, answer.captionIndex) : null,
        changes: now.changes,
      };
    }
    changed();
  }

  function press() {
    if (current && !current.session.offline && !NOT_NOW.includes(stateOf(current.session))) void start();
  }

  // ── What the session tells ───────────────────────────────────────────────

  /** The file that is waited for: is it there, did it fail, was a newer one asked for somewhere else? */
  function look() {
    if (!here || !current || !isOpen(current.session)) return;
    const { session, accountId } = current;
    const { latestFile: latest, projectId } = session;
    if (!latest) return;

    if (waiting && latest.jobId !== waiting.jobId && latest.jobId !== waiting.before) {
      waiting = null;
      refusal = { state: "changed_elsewhere", message: null, rowIndex: null, changes: session.changes };
      changed();
    }
    // Asked for before a reload, on the other page, or in another tab.
    const seen = [accountId, latest.jobId, latest.state, latest.percent].join(" ");
    if (seen !== looked && !pressed) {
      looked = seen;
      if (!waiting && world.askedFiles(accountId).some((file) => file.jobId === latest.jobId && file.projectId === projectId && file.state === "asked")) {
        waiting = { jobId: latest.jobId, before: null, changes: session.changes, again: false };
        refusal = null;
        changed();
      }
    }
    if (waiting?.jobId !== latest.jobId || latest.state === "making") return;

    const { changes, again } = waiting;
    waiting = null;
    if (latest.state === "ready" && latest.videoUrl) {
      handOver(latest, changes, again);
    } else {
      const tooLong = latest.errorCode === "duration_exceeded";
      refusal = { state: tooLong ? "not_in_plan" : "failed", message: tooLong ? latest.message : null, rowIndex: null, changes: session.changes };
    }
    changed();
  }

  // ── The small links ──────────────────────────────────────────────────────

  function share() {
    const file = toShare?.file;
    if (!file || !given || sheetOpen) return;
    const shared = given.file;
    sheetOpen = true;
    void world.share(file).then((end) => {
      sheetOpen = false;
      if (end === "done") count("share", shared);
      if (end === "broken" && toShare?.file === file) dropShare();
      changed();
    });
  }

  /** As in the editor: the words are copied, and the clip goes along to the page where posts are planned. */
  function schedulePost() {
    const { session } = current!;
    const lastCardEndMs = session.captions.at(-1)?.endMs ?? 0;
    const clip = {
      videoUrl: given!.file.videoUrl,
      title: nameOf(session).replace(/\.mp4$/i, ""),
      script: scriptOf(session),
      headline: session.headline.headline,
      durationSec: Math.round(Math.max(lastCardEndMs ? lastCardEndMs + session.tailHoldMs : 0, session.durationMs) / 1_000) || undefined,
    };
    const url = buildHeroSocialHandoffUrl(clip);
    world.copy(buildSocialPostCaptionPack(clip).captionText);
    world.say(url !== HERO_AI_SOCIAL_SCHEDULER_URL
      ? "ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"
      : "คัดลอกแคปชันพร้อมแฮชแท็กแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์");
    world.openTab(url);
  }

  const again = () => give("clip", given!.file);
  const tiktokSound = () => give("tiktok_sound", given!.file);

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    version: () => version,
    /** The page is on screen. Gives what ends it: an answer that comes later is remembered, and no file is pushed on another page. */
    open() {
      here = true;
      return () => {
        here = false;
        dropShare();
        listensTo?.(null);
        listensTo = null;
      };
    },
    /** Every session the page has, in order. */
    follow(input: Input) {
      current = input;
      const { session } = input;
      if (!here) return;
      if (listensTo !== session.afterPicturesAreIn) {
        listensTo = session.afterPicturesAreIn;
        listensTo(() => void start());
      }
      look();
      if (toShare && stateOf(session) !== "started") dropShare();
    },
    /** What the page shows of this session. */
    now({ session, surface }: Pick<Input, "session" | "surface">): ClipFile {
      const state = stateOf(session);
      const started = state === "started";
      const said = refusal && state === refusal.state ? refusal : null;
      const { latestFile } = session;
      return {
        state,
        percent: state === "making" && waiting && latestFile?.jobId === waiting.jobId ? latestFile.percent || null : null,
        message: said?.message ?? null,
        rowIndex: said?.rowIndex ?? null,
        handedOver: given !== null,
        press,
        again: started ? again : null,
        share: started && isPhone(surface) && toShare?.file ? share : null,
        tiktokSound: started && given!.file.tiktokSoundVideoUrl ? tiktokSound : null,
        schedulePost: started ? schedulePost : null,
      };
    },
  };
}

const browser: ClipFileWorld = {
  download: (url, name) => {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
  },
  count: trackClipDownload,
  askedFiles,
  rememberAsked,
  rememberHanded,
  clipStarted,
  canShare: () => browserCanShare(),
  fetchForSharing: (url, name, signal) => fetchForSharing(url, name, signal),
  share: (file) => shareFile(file),
  copy: (text) => { void navigator.clipboard?.writeText(text).catch(() => {}); },
  say: (words) => { toast.success(words); },
  openTab: (url) => { window.open(url, "_blank", "noopener,noreferrer"); },
};

export const useClipFile: UseClipFile = ({ session, surface }) => {
  const { userId: accountId } = useAuth();
  const [machine] = useState(() => createClipFileMachine(browser));
  useSyncExternalStore(machine.subscribe, machine.version, machine.version);
  useLayoutEffect(() => machine.open(), [machine]);
  useLayoutEffect(() => machine.follow({ session, surface, accountId }));
  return machine.now({ session, surface });
};
