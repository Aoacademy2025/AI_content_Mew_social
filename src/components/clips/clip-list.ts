/**
 * "คลิปของฉัน" as a list: what the server knows about videos, projects and jobs goes in, one card per clip comes out.
 * Pure: no page, no network, no clock of its own.
 */
import { parseCreateTile, type CreateTile } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import { clipEditHref, clipHref } from "@/components/clip/clip-href";
import { clipDay } from "@/components/clip/clip-props";
import { editorHref } from "@/components/making/editor-href";
import { madeFromScript } from "@/components/making/retry-clip";
import type { ActiveClip, ActiveClips } from "@/lib/active-clips";
import { createHeadline } from "@/lib/create-page";
import { DEFAULT_EDITOR_PROJECT_TITLE } from "@/lib/editor-project-title";
import { resolveVideoDisplayName, resolveVideoDownloadFilename } from "@/lib/video-export-name";

/** What the page needs of `GET /api/videos`. */
export type ListedVideo = {
  id: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  videoUrl: string | null;
  previewVideoUrl?: string | null;
  previewFallbackVideoUrl?: string | null;
  previewStatus?: "ready" | "queued" | "unavailable";
  avatarVideoUrl: string | null;
  script: string | null;
  thumbnail: string | null;
  createdAt: string;
  expiresAt: string | null;
  content?: { headline: string | null } | null;
  project?: { id: string; title: string } | null;
};

/** What the page needs of `GET /api/editor-projects`. */
export type ListedProject = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  activeJobId?: string | null;
  draft?: Record<string, unknown> | null;
};

export type ClipKind = "done" | "making" | "failed" | "draft";

export type ClipCard = {
  key: string;
  kind: ClipKind;
  name: string;
  /** The title of its project, as it is kept. */
  title: string | null;
  /** What the list is sorted by. */
  at: string;
  /** Without an address the clip has no page of its own: it is played here. */
  href: string | null;
  editHref: string | null;
  projectId: string | null;
  videoId: string | null;
  jobId: string | null;
  /** The file, when there is one to take. */
  file: string | null;
  /** What is shown in the frame. */
  thumbnail: string | null;
  clip: string | null;
  /** The same in fewer bytes, for a slow line. */
  smallClip: string | null;
  keepUntil: string | null;
  /** The clip is finished, its picture and its last day are known to this job only. */
  lookAtJob: string | null;
  /** A file of it is being made. */
  filing: boolean;
  tile: CreateTile | null;
  /** The first words of a draft. */
  words: string;
  script: string | null;
  headline: string | null;
};

export const KIND_LABEL: Record<ClipKind, string> = {
  done: "เสร็จแล้ว",
  making: "กำลังทำ",
  failed: "ทำไม่สำเร็จ",
  draft: "ฉบับร่าง",
};
export const KINDS = Object.keys(KIND_LABEL) as ClipKind[];

const NAMELESS = "คลิปไม่มีชื่อ";
const scriptOf = (draft: ListedProject["draft"]) => typeof draft?.script === "string" ? draft.script : "";

function projectName(title: string, script: string): string {
  const own = title.trim();
  if (own && own !== DEFAULT_EDITOR_PROJECT_TITLE) return own;
  return createHeadline(script) || NAMELESS;
}

function videoName(video: ListedVideo): string {
  const name = resolveVideoDisplayName({ projectTitle: video.project?.title, headline: video.content?.headline, script: video.script });
  return name === "Untitled" ? NAMELESS : name;
}

/** The name of the file, as it has always been called. */
export const fileName = (card: ClipCard) => resolveVideoDownloadFilename({ projectTitle: card.title, headline: card.headline, script: card.script });

const BLANK: Omit<ClipCard, "key" | "kind" | "name" | "at"> = {
  title: null, href: null, editHref: null, projectId: null, videoId: null, jobId: null, file: null, thumbnail: null, clip: null,
  smallClip: null, keepUntil: null, lookAtJob: null, filing: false, tile: null, words: "", script: null, headline: null,
};

function videoCard(video: ListedVideo): ClipCard {
  const projectId = video.project?.id ?? null;
  const own = {
    ...BLANK, key: `v-${video.id}`, name: videoName(video), title: video.project?.title ?? null, at: video.createdAt, projectId, videoId: video.id,
    script: video.script, headline: video.content?.headline ?? null, thumbnail: video.thumbnail,
  };
  if (video.status === "FAILED") return { ...own, kind: "failed" };
  if (video.status !== "COMPLETED") return { ...own, kind: "making", href: `/video-editor?resume=${encodeURIComponent(video.id)}` };
  return {
    ...own,
    kind: "done",
    href: projectId ? clipHref(projectId) : null,
    editHref: projectId ? clipEditHref(projectId) : null,
    file: video.videoUrl,
    clip: video.previewVideoUrl || video.previewFallbackVideoUrl || video.videoUrl || video.avatarVideoUrl,
    smallClip: video.previewFallbackVideoUrl ?? null,
    keepUntil: video.expiresAt,
  };
}

function jobCard(kind: "making" | "failed", clip: ActiveClip, project: ListedProject | undefined): ClipCard {
  const script = scriptOf(project?.draft);
  return {
    ...BLANK, key: `j-${clip.jobId}`, kind, name: projectName(project?.title ?? clip.title, script), title: project?.title ?? clip.title, at: clip.at,
    href: `/making/${encodeURIComponent(clip.jobId)}`, projectId: clip.projectId, jobId: clip.jobId,
    tile: parseCreateTile(project?.draft?.createTile) ?? null,
  };
}

/** A draft that Create made goes back there, with everything that was chosen. Any other one opens in the editor. */
function draftHref(project: ListedProject): string {
  const draft = project.draft ?? null;
  return parseCreateTile(draft?.createTile) && madeFromScript(draft)
    ? `/dashboard?from=${encodeURIComponent(project.id)}`
    : editorHref(project.id);
}

function projectCard(project: ListedProject, listedVideo: boolean): ClipCard | null {
  const script = scriptOf(project.draft);
  const own = {
    ...BLANK, key: `p-${project.id}`, name: projectName(project.title, script), title: project.title, projectId: project.id,
    tile: parseCreateTile(project.draft?.createTile) ?? null, words: script.trim().slice(0, 200), script: script || null,
  };
  if (project.status === "draft") return { ...own, kind: "draft", at: project.updatedAt, href: draftHref(project) };
  if (project.status === "rendering") {
    const jobId = project.activeJobId ?? null;
    return { ...own, kind: "making", at: project.createdAt, jobId, href: jobId ? `/making/${encodeURIComponent(jobId)}` : editorHref(project.id) };
  }
  const filing = project.status === "exporting";
  // The file that is there stays to be taken while a new one is made.
  if (project.status !== "post" && !(filing && !listedVideo)) return null;
  return {
    ...own, kind: "done", at: project.createdAt, href: clipHref(project.id), editHref: clipEditHref(project.id),
    lookAtJob: filing ? null : project.activeJobId ?? null, filing,
  };
}

/** Every clip once, the newest first. */
export function clipCards(videos: readonly ListedVideo[], projects: readonly ListedProject[], active: Pick<ActiveClips, "making" | "failed">): ClipCard[] {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const finished = new Set(videos.flatMap((video) => video.status === "COMPLETED" && video.project ? [video.project.id] : []));
  const told = new Set<string>();
  const cards: ClipCard[] = [];
  for (const kind of ["making", "failed"] as const) {
    for (const clip of active[kind]) {
      const project = clip.projectId ? byId.get(clip.projectId) : undefined;
      // Tried again since, and finished: it did not fail any more.
      if (kind === "failed" && project && !["draft", "rendering"].includes(project.status)) continue;
      if (clip.projectId) {
        if (told.has(clip.projectId)) continue;
        told.add(clip.projectId);
      }
      cards.push(jobCard(kind, clip, project));
    }
  }
  for (const project of projects) {
    if (told.has(project.id)) continue;
    const card = projectCard(project, finished.has(project.id));
    if (card) cards.push(card);
  }
  for (const video of videos) {
    // Its project says the same, with a page of its own.
    if (video.status !== "COMPLETED" && video.project && (told.has(video.project.id) || byId.get(video.project.id)?.status === "rendering")) continue;
    cards.push(videoCard(video));
  }
  return cards.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export type ClipFilter = "all" | ClipKind;

export function shownCards(cards: readonly ClipCard[], filter: ClipFilter, search: string, oldestFirst = false): ClipCard[] {
  const words = search.trim().toLocaleLowerCase("th");
  const shown = cards.filter((card) => (filter === "all" || card.kind === filter)
    && (!words || card.name.toLocaleLowerCase("th").includes(words)));
  return oldestFirst ? shown.reverse() : shown;
}

// ── The last day ───────────────────────────────────────────────────────────

const bangkokDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" });
const DAY_MS = 86_400_000;
const dayNumber = (at: number) => Date.parse(`${bangkokDay.format(new Date(at))}T00:00:00Z`) / DAY_MS;

export type LastDay = { text: string; tag: string | null; when: "today" | "tomorrow" | null };

/** The words about the day the server gave. Null: it gave none. */
export function lastDay(keepUntil: string | null, now: number): LastDay | null {
  const at = keepUntil ? Date.parse(keepUntil) : NaN;
  if (!keepUntil || Number.isNaN(at)) return null;
  const days = dayNumber(at) - dayNumber(now);
  if (at <= now) return { text: "หมดเวลาเก็บแล้ว", tag: null, when: null };
  if (days === 0) return { text: "เก็บถึงวันนี้", tag: "วันนี้จะถูกลบ", when: "today" };
  if (days === 1) return { text: "เก็บถึงพรุ่งนี้", tag: "พรุ่งนี้จะถูกลบ", when: "tomorrow" };
  return { text: `เก็บถึง ${clipDay(keepUntil)}`, tag: null, when: null };
}

/** The clip with a file that goes first, today or tomorrow, and how many more go by then. */
export function goingSoon(cards: readonly ClipCard[], now: number): { card: ClipCard; when: "today" | "tomorrow"; more: number } | null {
  const soon = cards
    .filter((card) => card.kind === "done" && card.file)
    .flatMap((card) => {
      const when = lastDay(card.keepUntil, now)?.when;
      return when ? [{ card, when }] : [];
    })
    .sort((a, b) => Date.parse(a.card.keepUntil!) - Date.parse(b.card.keepUntil!));
  return soon.length ? { ...soon[0], more: soon.length - 1 } : null;
}

/** "0:06" */
export function clipLength(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const whole = Math.max(1, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
