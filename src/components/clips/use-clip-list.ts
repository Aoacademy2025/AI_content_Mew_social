"use client";

/** What "คลิปของฉัน" asks the server and what it changes there. The requests are those of the page before it. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { retryClip } from "@/components/making/retry-clip";
import { editorHref } from "@/components/making/editor-href";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import type { CreatePageData } from "@/lib/create-page";
import { validateEditorProjectRename } from "@/lib/editor-project-title";
import { clipStarted, useActiveClips, useClipEnded } from "@/lib/use-active-clips";
import { clipCards, type ClipCard, type ListedProject, type ListedVideo } from "./clip-list";

/** The small copy of a new clip is made within a minute or so. */
const LOOK_AGAIN_MS = 12_000;
/** A person who comes back to the tab sees the list of now, but not one question for each look. */
const STALE_AFTER_MS = 20_000;

async function read<T>(path: string): Promise<T | null> {
  try {
    const response = await authenticatedFetch(path, { cache: "no-store" });
    return response.ok ? await response.json() as T : null;
  } catch {
    return null;
  }
}
const readVideos = async () => {
  const answer = await read<unknown>("/api/videos");
  return Array.isArray(answer) ? answer as ListedVideo[] : null;
};
const readProjects = async () => {
  const answer = await read<{ projects?: unknown }>("/api/editor-projects");
  return Array.isArray(answer?.projects) ? answer.projects as ListedProject[] : null;
};

/** The way on after "ลองอีกครั้ง". Null: the clip is being made, the person stays here. */
export type RetryWay = string | null;

export function useClipList() {
  const [videos, setVideos] = useState<ListedVideo[] | null>(null);
  const [projects, setProjects] = useState<ListedProject[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [trialOver, setTrialOver] = useState(false);
  const active = useActiveClips();
  /** The list of jobs still names a failed clip for a while after it was deleted here. */
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  const askedAt = useRef(0);
  /** An answer that was asked for before something was changed here says what is no longer true. */
  const turn = useRef(0);

  const refresh = useCallback(async (which: { videos?: boolean; projects?: boolean }) => {
    const mine = turn.current;
    const [nextVideos, nextProjects] = await Promise.all([
      which.videos ? readVideos() : null,
      which.projects ? readProjects() : null,
    ]);
    if (mine !== turn.current) return false;
    // What is shown stays until there is an answer.
    if (nextVideos) setVideos(nextVideos);
    if (nextProjects) setProjects(nextProjects);
    return Boolean((!which.videos || nextVideos) && (!which.projects || nextProjects));
  }, []);

  const load = useCallback(async () => {
    setFailed(false);
    askedAt.current = Date.now();
    if (!await refresh({ videos: true, projects: true })) setFailed(true);
  }, [refresh]);

  useEffect(() => {
    void load();
    // Create knows whether the trial is over. Without an answer the page says nothing about it.
    void read<CreatePageData>("/api/create-page").then((page) => setTrialOver(page?.state === "ended"));
  }, [load]);

  useClipEnded(useCallback(() => { void refresh({ projects: true }); }, [refresh]));

  const loaded = videos !== null && projects !== null;
  useEffect(() => {
    if (!loaded) return;
    const back = () => {
      if (document.visibilityState !== "visible" || Date.now() - askedAt.current < STALE_AFTER_MS) return;
      askedAt.current = Date.now();
      void refresh({ videos: true, projects: true });
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [loaded, refresh]);

  useEffect(() => {
    if (!videos?.some((video) => video.previewStatus === "queued")) return;
    const timer = window.setTimeout(() => {
      // Also after no answer: a new list starts the next wait.
      void refresh({ videos: true }).then((answered) => { if (!answered) setVideos((list) => list && [...list]); });
    }, LOOK_AGAIN_MS);
    return () => window.clearTimeout(timer);
  }, [videos, refresh]);

  const cards = useMemo(() => {
    if (!loaded) return null;
    const failedClips = active.failed.filter((clip) => !clip.projectId || !deleted.has(clip.projectId));
    return clipCards(videos, projects, { making: active.making, failed: failedClips });
  }, [loaded, videos, projects, active, deleted]);

  const nameProject = useCallback((projectId: string, title: string) => {
    turn.current += 1;
    setProjects((list) => list && list.map((project) => project.id === projectId ? { ...project, title } : project));
    setVideos((list) => list && list.map((video) => video.project?.id === projectId ? { ...video, project: { ...video.project, title } } : video));
  }, []);

  /** Null: it was changed. Else what is wrong with the name; the page keeps the field open for that. */
  const rename = useCallback(async (card: ClipCard, wanted: string): Promise<string | null> => {
    const { projectId } = card;
    const name = validateEditorProjectRename(wanted);
    if (!projectId || !name.ok) return name.ok ? null : name.message;
    const before = card.title ?? "";
    if (name.title === before) return null;
    nameProject(projectId, name.title);
    try {
      const response = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: name.title }),
      });
      const answer = await response.json().catch(() => null) as { project?: { title?: unknown } } | null;
      const kept = validateEditorProjectRename(answer?.project?.title);
      if (!response.ok || !kept.ok) throw new Error("not renamed");
      nameProject(projectId, kept.title);
      toast.success("เปลี่ยนชื่อแล้ว");
    } catch {
      nameProject(projectId, before);
      toast.error("เปลี่ยนชื่อไม่สำเร็จ ลองใหม่อีกครั้ง");
    }
    return null;
  }, [nameProject]);

  /** A clip with a file is deleted as that file, everything else as its project. */
  const remove = useCallback(async (card: ClipCard): Promise<boolean> => {
    const path = card.videoId ? `/api/videos/${encodeURIComponent(card.videoId)}` : `/api/editor-projects/${encodeURIComponent(card.projectId ?? "")}`;
    try {
      const response = await authenticatedFetch(path, { method: "DELETE" });
      if (!response.ok) throw new Error("not deleted");
      return true;
    } catch {
      toast.error("ลบไม่สำเร็จ ลองใหม่อีกครั้ง");
      return false;
    }
  }, []);
  /** Apart from `remove`: the print falls off the line first. */
  const forget = useCallback((card: ClipCard) => {
    turn.current += 1;
    if (card.videoId) setVideos((list) => list && list.filter((video) => video.id !== card.videoId));
    else {
      const { projectId } = card;
      if (projectId) setDeleted((all) => new Set(all).add(projectId));
      setProjects((list) => list && list.filter((project) => project.id !== projectId));
    }
  }, []);

  const again = useCallback(async (card: ClipCard): Promise<RetryWay> => {
    const { jobId, projectId } = card;
    // Its waiting page says why it failed and asks what has to be asked.
    const itsPage = jobId ? `/making/${encodeURIComponent(jobId)}` : editorHref(projectId);
    if (!jobId || !projectId) return itsPage;
    const job = await read<{ createdAt?: string }>(`/api/videos/jobs/${encodeURIComponent(jobId)}`);
    if (!job?.createdAt) return itsPage;
    const result = await retryClip({ jobId, createdAt: job.createdAt, projectId, agreedCredits: 0 });
    if (result.kind === "editor") return editorHref(projectId);
    if (result.kind !== "started") return itsPage;
    clipStarted();
    void refresh({ projects: true });
    return null;
  }, [refresh]);

  return { cards, failed: failed && !loaded, trialOver, load, rename, remove, forget, again };
}
