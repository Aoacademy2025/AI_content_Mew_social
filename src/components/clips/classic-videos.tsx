"use client";

import { useState, useEffect, useCallback, useId, useRef } from "react";
import {
  Loader2, Play, XCircle, Trash2, Download, Share2,
  Plus, Filter, ArrowUpDown, HardDrive, Cpu, Film,
  RefreshCw, Clock, FolderOpen, Pencil, TextCursorInput, Check, X,
} from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { clipHref } from "@/components/clip/clip-href";
import { resumeVideoHref } from "@/components/making/editor-href";
import { markProjectOpened } from "@/lib/opened-clips";
import { useClipEnded } from "@/lib/use-active-clips";
import { useStudioLook } from "@/lib/use-studio-look";
import { useVideoPlaybackTelemetry } from "@/lib/use-video-playback-telemetry";
import {
  filterProjectMenuItems,
  projectStatusLabel,
  type ProjectMenuItem,
} from "@/app/(dashboard)/video-editor/_v2/project-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { resolveVideoDisplayName, resolveVideoDownloadFilename } from "@/lib/video-export-name";
import { trackClipDownload } from "@/lib/clip-download-telemetry";
import {
  buildHeroSocialHandoffUrl,
  buildSocialPostCaptionPack,
  HERO_AI_SOCIAL_SCHEDULER_URL,
} from "@/lib/social-post-handoff";
import {
  DEFAULT_EDITOR_PROJECT_TITLE,
  MAX_EDITOR_PROJECT_TITLE_LENGTH,
  validateEditorProjectRename,
} from "@/lib/editor-project-title";

interface VideoItem {
  id: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  avatarModel: string;
  voiceModel: string;
  sceneCount: number;
  videoUrl: string | null;
  previewVideoUrl?: string | null;
  previewFallbackVideoUrl?: string | null;
  previewStatus?: "ready" | "queued" | "unavailable";
  avatarVideoUrl: string | null;
  audioUrl: string | null;
  script: string | null;
  thumbnail: string | null;
  createdAt: string;
  expiresAt: string | null;
  content?: { headline: string | null } | null;
  project?: { id: string; title: string } | null;
}

type NavigatorConnection = {
  saveData?: boolean;
  effectiveType?: string;
};

/** `waiting`: finished clips that were not exported yet. In the new look only. */
type StatusFilter = "all" | "waiting" | "ready" | "rendering" | "failed" | "drafts";

const STATUS_FILTER_LABEL: Record<StatusFilter, string> = {
  all: "ทั้งหมด",
  waiting: "ยังไม่ได้ส่งออก",
  ready: "เสร็จแล้ว",
  rendering: "กำลังเรนเดอร์",
  failed: "ล้มเหลว",
  drafts: "ฉบับร่าง",
};

/** More clips than this that wait for their export: the last place becomes the way to all of them. */
const MOST_WAITING_SHOWN = 5;

/** What the buttons of a project call it. */
const projectNoun = (status: string | undefined) => status === "post" ? "คลิป" : "ฉบับร่าง";

function matchesStatusFilter(video: VideoItem, filter: StatusFilter): boolean {
  if (filter === "all") return true;
  if (filter === "ready") return video.status === "COMPLETED";
  if (filter === "rendering") return video.status === "PROCESSING" || video.status === "PENDING";
  if (filter === "drafts" || filter === "waiting") return false;
  return video.status === "FAILED";
}

// Violet single-accent house tokens (from video-editor/_v2/tokens.ts)
const VIOLET = "#8B5CF6";
const VIOLET_LIGHT = "#B9A6FF";
const VIOLET_TILE_BG = "rgba(139,92,246,.10)";
const VIOLET_TILE_BORDER = "hsl(258 90% 66% / .45)";

// Semantic status hues (tokens.ts): success / info / danger / warning
const STATUS_SUCCESS = "#34D399";
const STATUS_INFO = "#38BDF8";
const STATUS_DANGER = "#F87171";
const STATUS_WARNING = "#FBBF24";

// .ve-card / .ve-rise now live in globals.css (Editor v2 house utilities).

function connectionPrefersFallbackPreview() {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    connection?: NavigatorConnection;
    mozConnection?: NavigatorConnection;
    webkitConnection?: NavigatorConnection;
  };
  const connection = nav.connection ?? nav.mozConnection ?? nav.webkitConnection;
  if (!connection) return false;
  if (connection.saveData) return true;
  return connection.effectiveType === "slow-2g" || connection.effectiveType === "2g";
}

function chooseGalleryPreviewUrl(video: VideoItem) {
  if (connectionPrefersFallbackPreview() && video.previewFallbackVideoUrl) {
    return video.previewFallbackVideoUrl;
  }
  return video.previewVideoUrl || video.previewFallbackVideoUrl || video.videoUrl || video.avatarVideoUrl;
}

export default function VideosGalleryPage() {
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [projects, setProjects] = useState<ProjectMenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewVideoId, setPreviewVideoId] = useState<string | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteProjectId, setDeleteProjectId] = useState<string | null>(null);
  const [sortLatest, setSortLatest] = useState(true);
  const newLook = useStudioLook() === "poster";
  const [chosenFilter, setStatusFilter] = useState<StatusFilter>("all");
  const statusFilter = chosenFilter === "waiting" && !newLook ? "all" : chosenFilter;
  const [renameSavingIds, setRenameSavingIds] = useState<Set<string>>(() => new Set());

  const closePreview = useCallback(() => {
    setPreviewUrl(null);
    setPreviewVideoId(null);
  }, []);

  useVideoPlaybackTelemetry(previewVideoRef, {
    enabled: Boolean(previewUrl),
    page: "gallery",
    videoUrl: previewUrl,
    videoId: previewVideoId,
    sourceKind: "gallery_modal",
  });

  const fetchVideos = useCallback(() => {
    setLoading(true);
    fetch("/api/videos")
      .then(r => r.json())
      .then(d => setVideos(Array.isArray(d) ? d : []))
      .finally(() => setLoading(false));
  }, []);

  const fetchProjects = useCallback(() => {
    setProjectsLoading(true);
    fetch("/api/editor-projects", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(d => setProjects(Array.isArray(d?.projects) ? d.projects : []))
      .finally(() => setProjectsLoading(false));
  }, []);

  useEffect(() => { fetchVideos(); fetchProjects(); }, [fetchVideos, fetchProjects]);
  // A clip that gets ready while this page is open takes its place in the list. What is shown stays until the answer is there.
  useClipEnded(useCallback(() => {
    fetch("/api/editor-projects", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (Array.isArray(d?.projects)) setProjects(d.projects); })
      .catch(() => {});
  }, []));
  useEffect(() => {
    if (!videos.some(video => video.previewStatus === "queued")) return;
    const timer = window.setTimeout(fetchVideos, 12_000);
    return () => window.clearTimeout(timer);
  }, [fetchVideos, videos]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") closePreview();
      if (e.key === " " && previewUrl) {
        const v = previewVideoRef.current;
        if (!v) return;
        e.preventDefault();
        if (v.paused || v.ended) void v.play();
        else v.pause();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [closePreview, previewUrl]);

  async function handleDelete(id: string) {
    try {
      const res = await fetch(`/api/videos/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setVideos(p => p.filter(v => v.id !== id));
      toast.success("Video deleted");
    } catch { toast.error("Failed to delete"); }
    finally { setDeleteId(null); }
  }

  async function handleDeleteProject(id: string) {
    const noun = projectNoun(projects.find(project => project.id === id)?.status);
    try {
      const res = await fetch(`/api/editor-projects/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setProjects(p => p.filter(project => project.id !== id));
      toast.success(`ลบ${noun}แล้ว`);
    } catch { toast.error(`ลบ${noun}ไม่สำเร็จ`); }
    finally { setDeleteProjectId(null); }
  }

  const updateGalleryProjectTitle = useCallback((projectId: string, title: string) => {
    setProjects(current => current.map(project => (
      project.id === projectId ? { ...project, title } : project
    )));
    setVideos(current => current.map(video => (
      video.project?.id === projectId
        ? { ...video, project: { ...video.project, title } }
        : video
    )));
  }, []);

  async function handleRenameProject(projectId: string, requestedTitle: string): Promise<string> {
    const validation = validateEditorProjectRename(requestedTitle);
    if (!validation.ok) throw new Error(validation.message);
    const { title } = validation;
    const previousTitle = projects.find(project => project.id === projectId)?.title
      ?? videos.find(video => video.project?.id === projectId)?.project?.title
      ?? DEFAULT_EDITOR_PROJECT_TITLE;

    setRenameSavingIds(current => {
      const next = new Set(current);
      next.add(projectId);
      return next;
    });
    updateGalleryProjectTitle(projectId, title);
    try {
      const response = await fetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error("เปลี่ยนชื่อไม่สำเร็จ กรุณาลองใหม่");
      const persisted = validateEditorProjectRename(payload?.project?.title);
      if (!persisted.ok) throw new Error("ระบบตอบกลับชื่อโปรเจกต์ไม่ถูกต้อง กรุณาลองใหม่");
      updateGalleryProjectTitle(projectId, persisted.title);
      toast.success("เปลี่ยนชื่อโปรเจกต์แล้ว");
      return persisted.title;
    } catch (error) {
      updateGalleryProjectTitle(projectId, previousTitle);
      const message = error instanceof Error ? error.message : "เปลี่ยนชื่อไม่สำเร็จ กรุณาลองใหม่";
      toast.error(message);
      throw error;
    } finally {
      setRenameSavingIds(current => {
        const next = new Set(current);
        next.delete(projectId);
        return next;
      });
    }
  }

  const sorted = videos
    .filter(video => matchesStatusFilter(video, statusFilter))
    .sort((a, b) =>
      sortLatest
        ? new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        : new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  const draftProjects = filterProjectMenuItems(projects, "draft");
  const showingDrafts = statusFilter === "drafts";
  // Without these a finished clip could only be found in the project list of the editor.
  const waitingProjects = newLook ? projects.filter(project => project.status === "post") : [];
  const waitingShown = waitingProjects.length > MOST_WAITING_SHOWN ? waitingProjects.slice(0, MOST_WAITING_SHOWN - 1) : waitingProjects;
  const projectCard = (project: ProjectMenuItem) => (
    <ProjectCard
      key={project.id}
      project={project}
      newLook={newLook}
      deleteConfirm={deleteProjectId === project.id}
      onDelete={() => setDeleteProjectId(project.id)}
      onDeleteConfirm={() => handleDeleteProject(project.id)}
      onDeleteCancel={() => setDeleteProjectId(null)}
      renameSaving={renameSavingIds.has(project.id)}
      onRename={title => handleRenameProject(project.id, title)}
    />
  );

  const totalSize = videos.length * 47;

  function daysLeft(expiresAt: string | null): number | null {
    if (!expiresAt) return null;
    const diff = new Date(expiresAt).getTime() - Date.now();
    return Math.ceil(diff / (1000 * 60 * 60 * 24)); // negative = already expired
  }

  const btnStyle: React.CSSProperties = {
    background: "var(--ui-card-bg)",
    border: "1px solid var(--ui-card-border)",
  };

  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="relative z-10 mx-auto max-w-7xl px-4 md:px-6 pt-4 md:pt-6 pb-12">
        <div className="space-y-6">

          {/* ── Page header ── */}
          <div className="ve-rise flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: VIOLET_LIGHT }}>
                Gallery · Recent Renders
              </p>
              <h1 className="text-3xl md:text-4xl font-bold tracking-tight"
                style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}>
                Recent{" "}
                <span style={{
                  backgroundImage: "linear-gradient(135deg,#B9A6FF,#8B66F8)",
                  WebkitBackgroundClip: "text",
                  backgroundClip: "text",
                  color: "transparent",
                }}>Generations</span>
              </h1>
              <p className="mt-2 text-sm" style={{ color: "var(--ui-text-secondary)" }}>Manage and download your AI-crafted cinematic shorts.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { fetchVideos(); fetchProjects(); }}
                disabled={loading || projectsLoading}
                className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs transition-colors"
                style={{ ...btnStyle, color: "var(--ui-text-muted)", minHeight: 44 }}
              >
                <RefreshCw className={cn("h-3.5 w-3.5", (loading || projectsLoading) && "animate-spin")} />
              </button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm transition-colors"
                    style={{
                      ...btnStyle,
                      color: statusFilter !== "all" ? VIOLET_LIGHT : "var(--ui-text-muted)",
                      borderColor: statusFilter !== "all" ? VIOLET_TILE_BORDER : undefined,
                      minHeight: 44,
                    }}
                  >
                    <Filter className="h-3.5 w-3.5" />
                    {statusFilter === "all" ? "Filter" : `Filter · ${STATUS_FILTER_LABEL[statusFilter]}`}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  style={{ background: "var(--ui-card-bg)", border: "1px solid var(--ui-card-border)" }}
                >
                  {(Object.keys(STATUS_FILTER_LABEL) as StatusFilter[]).filter(key => key !== "waiting" || newLook).map(key => (
                    <DropdownMenuItem
                      key={key}
                      onClick={() => setStatusFilter(key)}
                      style={{ color: statusFilter === key ? VIOLET_LIGHT : "var(--ui-text-primary)" }}
                    >
                      {STATUS_FILTER_LABEL[key]}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <button
                onClick={() => setSortLatest(p => !p)}
                className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm transition-colors"
                style={{ ...btnStyle, color: VIOLET_LIGHT, minHeight: 44 }}
              >
                <ArrowUpDown className="h-3.5 w-3.5" />
                {sortLatest ? "Latest" : "Oldest"}
              </button>
            </div>
          </div>

          {/* ── Expiry notice ── */}
          <div className="ve-rise" style={{ animationDelay: "40ms" }}>
            <div style={{ background: "rgba(251,191,36,.08)", border: "1px solid rgba(251,191,36,.30)" }} className="flex items-center gap-2.5 rounded-xl px-4 py-3 w-full">
              <Clock className="h-4 w-4 shrink-0" style={{ color: STATUS_WARNING }} />
              <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                วิดีโอในแกลเลอรีจะหมดอายุอัตโนมัติตามแพ็กเกจ <span className="font-semibold" style={{ color: "var(--ui-text-primary)" }}>Free 3 วัน · Pro 7 วัน · Business 14 วัน</span> — ดาวน์โหลดไว้ก่อนหมดอายุ
              </p>
            </div>
          </div>

          {/* ── Finished, not exported yet (new look) ── */}
          {statusFilter === "all" && waitingShown.length > 0 && (
            <section className="ve-rise" style={{ animationDelay: "60ms" }} aria-labelledby="waiting-clips">
              <h2 id="waiting-clips" className="text-lg font-bold" style={{ color: "var(--ui-text-primary)" }}>ยังไม่ได้ส่งออก</h2>
              <p className="mb-3 text-sm" style={{ color: "var(--ui-text-secondary)" }}>คลิปที่ทำเสร็จแล้ว กดเพื่อเปิดดู แต่งต่อ หรือส่งออก</p>
              <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {waitingShown.map(projectCard)}
                {waitingShown.length < waitingProjects.length && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter("waiting")}
                    className="flex aspect-3/4 items-center justify-center rounded-2xl px-3 text-sm font-semibold transition-all hover:border-violet-500/40 hover:bg-violet-500/5"
                    style={{ border: "2px dashed var(--ui-card-border)", color: "var(--ui-text-primary)" }}
                  >
                    ดูทั้งหมด ({waitingProjects.length})
                  </button>
                )}
              </div>
            </section>
          )}
          {statusFilter === "all" && waitingShown.length > 0 && !loading && (
            <h2 className="ve-rise text-lg font-bold" style={{ color: "var(--ui-text-primary)" }}>วิดีโอที่ส่งออก</h2>
          )}

          {/* ── Grid ── */}
          {statusFilter === "waiting" ? (
            projectsLoading ? null : waitingProjects.length === 0 ? (
              <div className="ve-rise flex flex-col items-center justify-center gap-2 rounded-2xl py-16 text-center"
                style={{ border: "1px dashed var(--ui-card-border)" }}>
                <FolderOpen className="h-6 w-6" style={{ color: "var(--ui-text-muted)" }} />
                <p className="text-sm" style={{ color: "var(--ui-text-muted)" }}>ไม่มีคลิปที่รอส่งออก</p>
              </div>
            ) : (
              <div className="ve-rise grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" style={{ animationDelay: "80ms" }}>
                {waitingProjects.map(projectCard)}
              </div>
            )
          ) : showingDrafts ? (
            projectsLoading ? null : draftProjects.length === 0 ? (
              <div className="ve-rise flex flex-col items-center justify-center gap-2 rounded-2xl py-16 text-center"
                style={{ border: "1px dashed var(--ui-card-border)" }}>
                <FolderOpen className="h-6 w-6" style={{ color: "var(--ui-text-muted)" }} />
                <p className="text-sm" style={{ color: "var(--ui-text-muted)" }}>ยังไม่มีฉบับร่าง</p>
                <Link href="/video-editor?ui=v2" className="mt-1 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-all hover:brightness-110"
                  style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}>
                  เริ่มโปรเจกต์ใหม่
                </Link>
              </div>
            ) : (
              <div className="ve-rise grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" style={{ animationDelay: "80ms" }}>
                {draftProjects.map(projectCard)}
                <Link href="/video-editor?ui=v2">
                  <div
                    className="group flex aspect-3/4 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl transition-all hover:border-violet-500/40 hover:bg-violet-500/5"
                    style={{ border: "2px dashed var(--ui-card-border)" }}
                  >
                    <div
                      className="flex h-10 w-10 items-center justify-center rounded-full transition-all group-hover:scale-110"
                      style={{ background: "var(--ui-btn-bg)", border: "1px solid var(--ui-btn-border)" }}
                    >
                      <Plus className="h-5 w-5 transition-colors group-hover:text-violet-400" style={{ color: "var(--ui-text-muted)" }} />
                    </div>
                    <span className="text-sm transition-colors group-hover:text-violet-400" style={{ color: "var(--ui-text-muted)" }}>New Project</span>
                  </div>
                </Link>
              </div>
            )
          ) : loading || (newLook && projectsLoading) ? null : sorted.length === 0 && videos.length > 0 ? (
            <div className="ve-rise flex flex-col items-center justify-center gap-2 rounded-2xl py-16 text-center"
              style={{ border: "1px dashed var(--ui-card-border)" }}>
              <Filter className="h-6 w-6" style={{ color: "var(--ui-text-muted)" }} />
              <p className="text-sm" style={{ color: "var(--ui-text-muted)" }}>ไม่มีวิดีโอในสถานะนี้</p>
            </div>
          ) : (
            <div className="ve-rise grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" style={{ animationDelay: "80ms" }}>
              {sorted.map(video => (
                <VideoCard
                  key={video.id}
                  video={video}
                  newLook={newLook}
                  daysLeft={daysLeft(video.expiresAt)}
                  onPreview={() => {
                    // Prefer the sharp optimized gallery preview; fall back to 540p only on data-saver/2G.
                    const url = chooseGalleryPreviewUrl(video);
                    if (url) {
                      setPreviewVideoId(video.id);
                      setPreviewUrl(url);
                    }
                  }}
                  onDelete={() => setDeleteId(video.id)}
                  deleteConfirm={deleteId === video.id}
                  onDeleteConfirm={() => handleDelete(video.id)}
                  onDeleteCancel={() => setDeleteId(null)}
                  renameSaving={video.project ? renameSavingIds.has(video.project.id) : false}
                  onRename={video.project
                    ? title => handleRenameProject(video.project!.id, title)
                    : undefined}
                />
              ))}

              {/* New Video card */}
              <Link href="/video-creator">
                <div
                  className="group flex aspect-3/4 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl transition-all hover:border-violet-500/40 hover:bg-violet-500/5"
                  style={{ border: "2px dashed var(--ui-card-border)" }}
                >
                  <div
                    className="flex h-10 w-10 items-center justify-center rounded-full transition-all group-hover:scale-110"
                    style={{ background: "var(--ui-btn-bg)", border: "1px solid var(--ui-btn-border)" }}
                  >
                    <Plus className="h-5 w-5 transition-colors group-hover:text-violet-400" style={{ color: "var(--ui-text-muted)" }} />
                  </div>
                  <span className="text-sm transition-colors group-hover:text-violet-400" style={{ color: "var(--ui-text-muted)" }}>New Video</span>
                </div>
              </Link>
            </div>
          )}

          {/* ── Bottom stats ── */}
          <div className="ve-rise grid gap-4 sm:grid-cols-3" style={{ animationDelay: "120ms" }}>
            {[
              { icon: Cpu,       label: "GPU CREDITS",       value: videos.length * 4,             suffix: `/ ${videos.length * 4 + 5000}` },
              { icon: HardDrive, label: "STORAGE USED",      value: (totalSize / 1024).toFixed(1), suffix: "GB" },
              { icon: Film,      label: "TOTAL GENERATIONS", value: videos.length,                 suffix: "" },
            ].map(({ icon: Icon, label, value, suffix }) => (
              <div key={label} className="ve-card flex items-center gap-4 rounded-xl p-5">
                <div
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
                  style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}` }}
                >
                  <Icon className="h-5 w-5" style={{ color: VIOLET }} strokeWidth={2.1} />
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: "var(--ui-text-muted)" }}>{label}</p>
                  <p className="text-2xl font-bold leading-none" style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}>
                    {typeof value === "number" ? value.toLocaleString() : value}
                    {suffix && <span className="ml-1 text-sm font-normal" style={{ color: "var(--ui-text-muted)" }}>{suffix}</span>}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── Preview modal ── */}
        {previewUrl && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center backdrop-blur-sm"
            style={{ background: "var(--ui-overlay-bg)" }}
            onClick={closePreview}
          >
            <div
              className="relative overflow-hidden rounded-2xl shadow-2xl"
              // Width derives from the 9:16 box but is capped to the viewport so a phone never gets a
              // 427px-wide modal on a 390px screen (#328/#329); dvh keeps it above the iOS toolbar.
              style={{ width: "min(100vw, calc(90dvh * 9 / 16))", maxHeight: "90dvh", aspectRatio: "9/16" }}
              onClick={e => e.stopPropagation()}
            >
              <video
                ref={previewVideoRef}
                src={previewUrl}
                controls
                autoPlay
                playsInline
                className="absolute inset-0 h-full w-full object-contain bg-black"
              />
              <button
                onClick={closePreview}
                aria-label="ปิด"
                className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-white text-sm"
                style={{ background: "rgba(0,0,0,0.7)", border: "1px solid rgba(255,255,255,0.15)" }}
              >
                ✕
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Project Card ── */
function ProjectCard({
  project, newLook, onDelete, deleteConfirm, onDeleteConfirm, onDeleteCancel, onRename, renameSaving,
}: {
  project: ProjectMenuItem;
  newLook: boolean;
  onDelete: () => void;
  deleteConfirm: boolean;
  onDeleteConfirm: () => void;
  onDeleteCancel: () => void;
  onRename: (title: string) => Promise<string>;
  renameSaving: boolean;
}) {
  const updatedAt = project.lastOpenedAt || project.updatedAt || project.createdAt;
  // In the new look a finished clip has its own page.
  const editHref = newLook && project.status === "post" ? clipHref(project.id) : `/video-editor?ui=v2&projectId=${encodeURIComponent(project.id)}`;
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const noun = projectNoun(project.status);
  // The menu of the new look stops telling that this clip is finished.
  const seen = () => { if (project.status === "post") markProjectOpened(project.id); };
  const open = () => { seen(); router.push(editHref); };
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => { if (!renaming) open(); }}
      onKeyDown={e => { if (!renaming && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); open(); } }}
      className="group relative aspect-3/4 cursor-pointer overflow-hidden rounded-2xl transition-all hover:scale-[1.02] hover:shadow-xl"
      style={{ background: "var(--ui-card-bg-2)", border: "1px solid var(--ui-card-border)" }}
    >
      <div className="absolute inset-0 p-4">
        <div className="flex h-full flex-col">
          <div
            className={cn("flex h-11 w-11 items-center justify-center rounded-xl", project.status === "post" && "shrink-0")}
            style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}` }}
          >
            <FolderOpen className="h-5 w-5" style={{ color: VIOLET }} strokeWidth={2.1} />
          </div>
          <div className="mt-4">
            <span
              className="rounded-md px-2 py-0.5 text-[10px] font-bold"
              style={{ background: "rgba(139,92,246,.14)", color: VIOLET_LIGHT, border: `1px solid ${VIOLET_TILE_BORDER}` }}
            >
              {projectStatusLabel(project.status)}
            </span>
          </div>
          {/* The name of a finished clip stands above the buttons for touch. */}
          <div className={cn("mt-auto", project.status === "post" && "pb-10 md:pb-0")}>
            <p className={cn("text-base font-semibold leading-snug", project.status === "post" ? "line-clamp-2 md:line-clamp-3" : "line-clamp-3")} style={{ color: "var(--ui-text-primary)" }}>
              {project.title || "New Project"}
            </p>
            <p className="mt-2 flex items-center gap-1 text-[10px]" style={{ color: "var(--ui-text-muted)" }}>
              <Clock className="h-2.5 w-2.5" />
              {updatedAt ? new Date(updatedAt).toLocaleDateString("th-TH", { month: "short", day: "numeric" }) : "ยังไม่เคยเปิด"}
            </p>
          </div>
        </div>
      </div>

      {renaming && (
        <div className="absolute inset-2 z-30 flex items-end" onClick={e => e.stopPropagation()}>
          <InlineProjectRename
            title={project.title || DEFAULT_EDITOR_PROJECT_TITLE}
            saving={renameSaving}
            onSave={onRename}
            onCancel={() => setRenaming(false)}
          />
        </div>
      )}

      {/* Desktop: hover overlay (pointer devices only). Touch devices get the always-visible action row below. */}
      <div className={cn("absolute inset-0 hidden items-center justify-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 md:flex", renaming && "pointer-events-none")}
        style={{ background: "rgba(0,0,0,0.54)" }}
        onClick={e => { e.stopPropagation(); if (project.status === "post" && e.target === e.currentTarget) open(); }}>
        <Link href={editHref} onClick={seen}
          className="flex h-10 w-10 items-center justify-center rounded-full text-white transition-all hover:scale-110"
          style={{ background: "rgba(139,92,246,.35)", border: `1px solid ${VIOLET_TILE_BORDER}` }}
          title={`เปิด${noun}`}>
          <Pencil className="h-4 w-4" />
        </Link>
        <button
          type="button"
          onClick={() => setRenaming(true)}
          disabled={renameSaving}
          aria-label="เปลี่ยนชื่อโปรเจกต์"
          className="flex h-10 w-10 items-center justify-center rounded-full text-white transition-all hover:scale-110 disabled:cursor-wait disabled:opacity-50"
          style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.25)" }}
          title="เปลี่ยนชื่อโปรเจกต์"
        >
          <TextCursorInput className="h-4 w-4" />
        </button>
        {deleteConfirm ? (
          <div className="flex items-center gap-1.5 rounded-xl px-3 py-1.5"
            style={{ background: "rgba(0,0,0,0.8)", border: `1px solid ${STATUS_DANGER}66` }}>
            <span className="text-xs" style={{ color: STATUS_DANGER }}>Delete?</span>
            <button onClick={onDeleteConfirm} className="text-xs transition-colors" style={{ color: STATUS_DANGER }}>Yes</button>
            <button onClick={onDeleteCancel} className="text-xs text-white/50 transition-colors hover:text-white/80">No</button>
          </div>
        ) : (
          <button onClick={onDelete}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white/70 transition-all hover:scale-110 hover:text-red-400"
            style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.25)" }}
            title={`ลบ${noun}`}>
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Touch: always-visible action row (tap on the card itself opens the draft). */}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1 px-2 pb-2 md:hidden"
        onClick={e => e.stopPropagation()}
        style={renaming ? { pointerEvents: "none", opacity: 0 } : undefined}>
        {deleteConfirm ? (
          <div className="flex items-center gap-2 rounded-xl px-3 py-2"
            style={{ background: "rgba(0,0,0,0.85)", border: `1px solid ${STATUS_DANGER}66` }}>
            <span className="text-xs" style={{ color: STATUS_DANGER }}>ลบ{noun}?</span>
            <button onClick={onDeleteConfirm} className="min-h-11 px-2 text-xs font-semibold" style={{ color: STATUS_DANGER }}>ลบ</button>
            <button onClick={onDeleteCancel} className="min-h-11 px-2 text-xs text-white/60">ยกเลิก</button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setRenaming(true)}
              disabled={renameSaving}
              aria-label="เปลี่ยนชื่อโปรเจกต์"
              className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 disabled:cursor-wait disabled:opacity-50"
              style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.2)" }}
            >
              <TextCursorInput className="h-4 w-4" />
            </button>
            <button onClick={onDelete} aria-label={`ลบ${noun}`}
              className="flex h-11 w-11 items-center justify-center rounded-full text-white/80"
              style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.2)" }}>
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ── Video Card ── */
function VideoCard({
  video, newLook, daysLeft, onPreview, onDelete, deleteConfirm, onDeleteConfirm, onDeleteCancel,
  onRename, renameSaving,
}: {
  video: VideoItem;
  newLook: boolean;
  daysLeft: number | null;
  onPreview: () => void;
  onDelete: () => void;
  deleteConfirm: boolean;
  onDeleteConfirm: () => void;
  onDeleteCancel: () => void;
  onRename?: (title: string) => Promise<string>;
  renameSaving: boolean;
}) {
  const isReady = video.status === "COMPLETED";
  const isRendering = video.status === "PROCESSING" || video.status === "PENDING";
  const isFailed = video.status === "FAILED";
  const nameInput = {
    projectTitle: video.project?.title,
    headline: video.content?.headline,
    script: video.script,
  };
  const title = resolveVideoDisplayName(nameInput);
  const downloadFilename = resolveVideoDownloadFilename(nameInput);
  const previewSrc = video.previewVideoUrl || video.previewFallbackVideoUrl || video.videoUrl || video.avatarVideoUrl;
  const downloadSrc = video.videoUrl || video.avatarVideoUrl;
  const posterHue = posterHueFor(video.id);
  // A thumbnail file can be swept off disk while the record survives — fall back to the
  // gradient placeholder on load error instead of showing a broken-image icon.
  const [thumbFailed, setThumbFailed] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const showThumb = !!video.thumbnail && !thumbFailed;

  const canPreview = isReady && !!previewSrc;
  const resumeHref = resumeVideoHref(video.id, video.project?.id);
  const router = useRouter();
  // In the new look a press on a finished clip with a project opens the clip's page, with or without its file.
  const clipPage = newLook && isReady && video.project ? clipHref(video.project.id) : null;
  const press = clipPage ? () => router.push(clipPage) : canPreview ? onPreview : null;
  return (
    <div
      role={press ? "button" : undefined}
      tabIndex={press ? 0 : undefined}
      onClick={press && !renaming ? press : undefined}
      onKeyDown={press && !renaming ? (e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(); } }) : undefined}
      className="group relative aspect-3/4 cursor-pointer overflow-hidden rounded-2xl transition-all hover:scale-[1.02] hover:shadow-xl"
      style={{ background: "var(--ui-card-bg-2)", border: "1px solid var(--ui-card-border)" }}
    >
      {/* Thumbnail / background */}
      {showThumb ? (
        <img
          src={video.thumbnail!}
          alt={title}
          loading="lazy"
          decoding="async"
          onError={() => setThumbFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : previewSrc ? (
        // Thumbnail stopgap: no generated thumbnail yet, so paint the video's first
        // frame as a poster. muted + no autoplay + preload=metadata → browser decodes
        // just enough to draw frame 1 without actually playing (avoids N videos
        // playing at once across the grid).
        <video
          src={`${previewSrc}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          aria-hidden="true"
          tabIndex={-1}
          className="absolute inset-0 h-full w-full object-cover pointer-events-none"
          style={{ background: `hsl(${posterHue} 40% 10%)` }}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3"
          style={{ background: "var(--ui-card-bg-2)" }}>
          {isRendering && (
            <>
              <div className="relative flex h-14 w-14 items-center justify-center">
                <div className="absolute inset-0 rounded-full" style={{ border: `2px solid ${STATUS_INFO}33` }} />
                <div className="absolute inset-0 animate-spin rounded-full border-2 border-transparent" style={{ borderTopColor: STATUS_INFO }} />
                <div className="flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ background: "var(--ui-spinner-bg)" }}>
                  <div className="h-3 w-3 rounded-sm" style={{ background: `${STATUS_INFO}99` }} />
                </div>
              </div>
              <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: `${STATUS_INFO}b3` }}>Rendering</p>
            </>
          )}
          {isFailed && <XCircle className="h-8 w-8" style={{ color: `${STATUS_DANGER}80` }} />}
        </div>
      )}

      {/* Gradient overlay (bottom) — only on media cards */}
      {(showThumb || previewSrc) && (
        <div className="absolute inset-0 bg-linear-to-t from-black/80 via-black/10 to-transparent" />
      )}

      {/* Status badge */}
      <div className="absolute top-2.5 right-2.5">
        {isReady && (
          <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
            style={{ background: "rgba(52,211,153,.16)", color: STATUS_SUCCESS, border: `1px solid ${STATUS_SUCCESS}66` }}>
            Ready
          </span>
        )}
        {isRendering && (
          <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
            style={{ background: "rgba(56,189,248,.12)", color: STATUS_INFO, border: `1px solid ${STATUS_INFO}40` }}>
            Rendering
          </span>
        )}
        {isFailed && (
          <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
            style={{ background: "rgba(248,113,113,.10)", color: STATUS_DANGER, border: `1px solid ${STATUS_DANGER}40` }}>
            Failed
          </span>
        )}
      </div>

      {/* Title (bottom) — always white because it's over gradient/video */}
      <div className="absolute bottom-0 inset-x-0 p-3">
        <p className="text-sm font-semibold text-white line-clamp-2 leading-snug">{title}</p>
        <div className="flex items-center justify-between mt-0.5">
          <p className="text-[10px] text-white/50">
            {new Date(video.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
          </p>
          {daysLeft !== null && (
            <p className={`text-[10px] font-semibold flex items-center gap-0.5 ${daysLeft <= 0 ? "text-red-400" : daysLeft <= 3 ? "text-orange-400" : "text-white/40"}`}>
              <Clock className="h-2.5 w-2.5" />
              {daysLeft <= 0 ? "หมดอายุแล้ว" : daysLeft === 1 ? "หมดวันนี้" : `${daysLeft}ว`}
            </p>
          )}
        </div>
      </div>

      {renaming && onRename && video.project && (
        <div className="absolute inset-2 z-30 flex items-end" onClick={e => e.stopPropagation()}>
          <InlineProjectRename
            title={video.project.title || DEFAULT_EDITOR_PROJECT_TITLE}
            saving={renameSaving}
            onSave={onRename}
            onCancel={() => setRenaming(false)}
          />
        </div>
      )}

      {/* Desktop hover actions (pointer devices only). On touch the centred overlay caught the first tap and
          fired the Download anchor (#328) — phones get the bottom action row instead. */}
      <div className={cn("absolute inset-0 hidden items-center justify-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity md:flex", renaming && "pointer-events-none")}
        style={{ background: "rgba(0,0,0,0.5)" }} onClick={e => { e.stopPropagation(); if (clipPage && e.target === e.currentTarget) router.push(clipPage); }}>
        {isReady && previewSrc && (
          <>
            <button onClick={onPreview}
              className="flex h-10 w-10 items-center justify-center rounded-full text-white transition-all hover:scale-110"
              style={{ background: "rgba(139,92,246,.35)", border: `1px solid ${VIOLET_TILE_BORDER}` }}>
              <Play className="h-4 w-4 fill-white ml-0.5" />
            </button>
            {downloadSrc && (
              <a href={downloadSrc} download={downloadFilename} rel="noreferrer"
                onClick={e => { e.stopPropagation(); trackClipDownload({ surface: "gallery_desktop", kind: "clip", videoId: video.id }); }}
                className="flex h-10 w-10 items-center justify-center rounded-full text-white transition-all hover:scale-110"
                style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.25)" }}>
                <Download className="h-4 w-4" />
              </a>
            )}
            <button
              type="button"
              aria-label="ตั้งเวลาโพสต์ลงโซเชียล"
              title="ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ (Hero AI)"
              onClick={(e) => {
                e.stopPropagation();
                const handoffInput = {
                  videoUrl: downloadSrc,
                  title: video.project?.title || title,
                  headline: video.content?.headline,
                  script: video.script,
                };
                const pack = buildSocialPostCaptionPack(handoffInput);
                const handoffUrl = buildHeroSocialHandoffUrl(handoffInput);
                void navigator.clipboard?.writeText(pack.captionText).catch(() => {});
                toast.success(
                  handoffUrl !== HERO_AI_SOCIAL_SCHEDULER_URL
                    ? "ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"
                    : "คัดลอกแคปชันแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์ Hero AI",
                );
                window.open(handoffUrl, "_blank", "noopener,noreferrer");
              }}
              className="flex h-10 w-10 items-center justify-center rounded-full text-white transition-all hover:scale-110"
              style={{ background: "rgba(139,92,246,.35)", border: `1px solid ${VIOLET_TILE_BORDER}` }}
            >
              <Share2 className="h-4 w-4" />
            </button>
          </>
        )}
        {isRendering && (
          <Link href={resumeHref}
            className="flex items-center gap-1 rounded-full px-3 h-10 text-xs font-semibold text-white transition-all hover:scale-105"
            style={{ background: "rgba(251,191,36,.25)", border: `1px solid ${STATUS_WARNING}8c` }}
            title="เปิดในเอดิเตอร์เพื่อทำต่อ (เช่น Burn ซับ)">
            <RefreshCw className="h-3.5 w-3.5" /> ทำต่อ
          </Link>
        )}
        {onRename && (
          <button
            type="button"
            onClick={() => setRenaming(true)}
            disabled={renameSaving}
            aria-label="เปลี่ยนชื่อโปรเจกต์"
            className="flex h-10 w-10 items-center justify-center rounded-full text-white/80 transition-all hover:scale-110 disabled:cursor-wait disabled:opacity-50"
            style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.25)" }}
            title="เปลี่ยนชื่อโปรเจกต์"
          >
            <TextCursorInput className="h-4 w-4" />
          </button>
        )}
        {deleteConfirm ? (
          <div className="flex items-center gap-1.5 rounded-xl px-3 py-1.5"
            style={{ background: "rgba(0,0,0,0.8)", border: `1px solid ${STATUS_DANGER}66` }}>
            <span className="text-xs" style={{ color: STATUS_DANGER }}>Delete?</span>
            <button onClick={onDeleteConfirm} className="text-xs transition-colors" style={{ color: STATUS_DANGER }}>Yes</button>
            <button onClick={onDeleteCancel} className="text-xs text-white/50 hover:text-white/80 transition-colors">No</button>
          </div>
        ) : (
          <button onClick={onDelete}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white/70 transition-all hover:scale-110 hover:text-red-400"
            style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.25)" }}>
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Touch: always-visible action row. Tap on the card = preview; download/delete are explicit. */}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-end gap-1 px-2 pb-2 md:hidden"
        onClick={e => e.stopPropagation()}
        style={renaming ? { pointerEvents: "none", opacity: 0 } : undefined}>
        {isRendering && (
          <Link href={resumeHref}
            className="flex min-h-11 items-center gap-1 rounded-full px-3 text-xs font-semibold text-white"
            style={{ background: "rgba(251,191,36,.35)", border: `1px solid ${STATUS_WARNING}8c` }}>
            <RefreshCw className="h-3.5 w-3.5" /> ทำต่อ
          </Link>
        )}
        {isReady && downloadSrc && (
          <a href={downloadSrc} download={downloadFilename} aria-label="ดาวน์โหลด"
            onClick={() => trackClipDownload({ surface: "gallery_mobile", kind: "clip", videoId: video.id })}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white"
            style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.2)" }}>
            <Download className="h-4 w-4" />
          </a>
        )}
        {isReady && (
          <button
            type="button"
            aria-label="ตั้งเวลาโพสต์ลงโซเชียล"
            onClick={() => {
              const handoffInput = {
                videoUrl: downloadSrc,
                title: video.project?.title || title,
                headline: video.content?.headline,
                script: video.script,
              };
              const pack = buildSocialPostCaptionPack(handoffInput);
              const handoffUrl = buildHeroSocialHandoffUrl(handoffInput);
              void navigator.clipboard?.writeText(pack.captionText).catch(() => {});
              toast.success(
                handoffUrl !== HERO_AI_SOCIAL_SCHEDULER_URL
                  ? "ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"
                  : "คัดลอกแคปชันแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์ Hero AI",
              );
              window.open(handoffUrl, "_blank", "noopener,noreferrer");
            }}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white"
            style={{ background: "rgba(139,92,246,.45)", border: `1px solid ${VIOLET_TILE_BORDER}` }}
          >
            <Share2 className="h-4 w-4" />
          </button>
        )}
        {onRename && !deleteConfirm && (
          <button
            type="button"
            onClick={() => setRenaming(true)}
            disabled={renameSaving}
            aria-label="เปลี่ยนชื่อโปรเจกต์"
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 disabled:cursor-wait disabled:opacity-50"
            style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.2)" }}
          >
            <TextCursorInput className="h-4 w-4" />
          </button>
        )}
        {deleteConfirm ? (
          <div className="flex items-center gap-2 rounded-xl px-3 py-2"
            style={{ background: "rgba(0,0,0,0.85)", border: `1px solid ${STATUS_DANGER}66` }}>
            <span className="text-xs" style={{ color: STATUS_DANGER }}>ลบคลิป?</span>
            <button onClick={onDeleteConfirm} className="min-h-11 px-2 text-xs font-semibold" style={{ color: STATUS_DANGER }}>ลบ</button>
            <button onClick={onDeleteCancel} className="min-h-11 px-2 text-xs text-white/60">ยกเลิก</button>
          </div>
        ) : (
          <button onClick={onDelete} aria-label="ลบคลิป"
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/80"
            style={{ background: "rgba(0,0,0,0.55)", border: "1px solid rgba(255,255,255,0.2)" }}>
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function InlineProjectRename({
  title,
  saving,
  onSave,
  onCancel,
}: {
  title: string;
  saving: boolean;
  onSave: (title: string) => Promise<string>;
  onCancel: () => void;
}) {
  const [draftTitle, setDraftTitle] = useState(title);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  function validate() {
    const result = validateEditorProjectRename(draftTitle);
    setError(result.ok ? null : result.message);
    return result;
  }

  async function submitRename(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const result = validate();
    if (!result.ok || saving) return;
    try {
      await onSave(result.title);
      onCancel();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "เปลี่ยนชื่อไม่สำเร็จ กรุณาลองใหม่");
    }
  }

  function handleRenameKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    if (event.key === "Escape" && !saving) {
      event.preventDefault();
      onCancel();
    }
  }

  return (
    <form
      onSubmit={submitRename}
      className="w-full rounded-xl p-3 shadow-xl"
      style={{ background: "var(--ui-card-bg)", border: `1px solid ${VIOLET_TILE_BORDER}` }}
    >
      <label className="block text-[10px] font-semibold" style={{ color: VIOLET_LIGHT }}>
        ชื่อโปรเจกต์
        <input
          autoFocus
          aria-label="ชื่อโปรเจกต์"
          aria-describedby={error ? errorId : undefined}
          value={draftTitle}
          maxLength={MAX_EDITOR_PROJECT_TITLE_LENGTH}
          disabled={saving}
          onChange={event => { setDraftTitle(event.target.value); if (error) setError(null); }}
          onBlur={validate}
          onKeyDown={handleRenameKeyDown}
          className="mt-1.5 min-h-11 w-full rounded-lg px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-wait disabled:opacity-70"
          style={{
            background: "var(--ui-input-bg)",
            border: `1px solid ${error ? STATUS_DANGER : "var(--ui-card-border)"}`,
            color: "var(--ui-text-primary)",
          }}
        />
      </label>
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-[10px] leading-snug" style={{ color: STATUS_DANGER }}>
          {error}
        </p>
      )}
      <div className="mt-2 flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          aria-label="ยกเลิกเปลี่ยนชื่อ"
          className="flex h-11 w-11 items-center justify-center rounded-lg transition-colors disabled:cursor-wait disabled:opacity-50"
          style={{ color: "var(--ui-text-muted)", border: "1px solid var(--ui-card-border)" }}
        >
          <X className="h-4 w-4" />
        </button>
        <button
          type="submit"
          disabled={saving}
          aria-label={saving ? "กำลังบันทึกชื่อโปรเจกต์" : "บันทึกชื่อโปรเจกต์"}
          className="flex h-11 min-w-11 items-center justify-center rounded-lg px-3 text-white transition-transform hover:scale-[1.03] disabled:cursor-wait disabled:opacity-70"
          style={{ background: VIOLET }}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        </button>
      </div>
    </form>
  );
}

function posterHueFor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) % 360;
  return 170 + (hash % 90);
}
