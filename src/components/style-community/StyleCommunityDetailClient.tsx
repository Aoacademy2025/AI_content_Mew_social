"use client";

import { examplesFor } from "@/lib/style-showcase";
import { getTelemetrySessionId } from "@/lib/client-telemetry";
import { ExampleVideo } from "./StyleShowcase";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Clock,
  Copy,
  Layers,
  Loader2,
  Lock,
  Sparkles,
  Users,
  Wand2,
} from "lucide-react";
import type {
  PublicStyleCommunityDetail,
  PublicStyleCommunitySummary,
  PublicStyleCommunityViewerInfo,
} from "@/lib/style-community-contract";
import {
  accessTierBadgeLabel,
  CATEGORY_LABELS,
  kindLabel,
  PRESENTATION_MODE_LABELS,
  resourceBadgeLabel,
  SUBKIND_LABELS,
  TECHNIQUE_LABELS,
} from "@/components/style-community/style-community-labels";
import { StyleCommunityCard } from "@/components/style-community/StyleCommunityCard";
import { StyleLockedPreviewModal } from "@/components/style-community/StyleLockedPreviewModal";
import { cn } from "@/lib/utils";

type ExistingProjectChoice = {
  id: string;
  title: string;
  status: string;
};

export function StyleCommunityDetailClient({
  item,
  constituents,
  viewer,
  autoApply = false,
  initialExample,
}: {
  item: PublicStyleCommunityDetail;
  constituents: PublicStyleCommunitySummary[];
  viewer: PublicStyleCommunityViewerInfo;
  autoApply?: boolean;
  initialExample?: string;
}) {
  const router = useRouter();
  const examples = examplesFor(item.slug, item.version);
  const [selected, setSelected] = useState(initialExample);
  const example = examples.find((e) => e.id === selected);
  const [useBrandColorsOverride, setUseBrandColorsOverride] = useState(false);
  const canApply = Boolean(item.access?.canApply);
  const isClipStyle = item.kind === "clip_style";
  const applyOnLogin = autoApply && viewer.authenticated && canApply && isClipStyle;
  const [applying, setApplying] = useState(applyOnLogin);
  const [lockedOpen, setLockedOpen] = useState(autoApply && viewer.authenticated && !canApply);
  const [bookmarked, setBookmarked] = useState(Boolean(item.bookmarked));
  const [bookmarkBusy, setBookmarkBusy] = useState(false);

  const [existingProjects, setExistingProjects] = useState<ExistingProjectChoice[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(viewer.authenticated && !isClipStyle && canApply);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [targetWindowIndex, setTargetWindowIndex] = useState<number>(0);

  const autoAppliedRef = useRef(false);

  const isMotionBrollInsert =
    item.recipe.kind === "motion_insert" && item.recipe.insertKind === "motion_broll";

  type ApplyOptions = { projectId?: string | null; windowIndex?: number };
  const submitApply = useCallback(
    async (opts?: ApplyOptions) => {
      try {
        const res = await fetch("/api/style-community/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug: item.slug,
            telemetrySession: getTelemetrySessionId(),
            projectId: opts?.projectId ?? null,
            ...(opts?.projectId && isMotionBrollInsert ? { targetWindowIndex: opts.windowIndex ?? 0 } : {}),
            ...(isClipStyle ? { useBrandColorsOverride } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401 && data?.loginUrl) {
          router.push(data.loginUrl);
          return;
        }
        if (res.status === 403) {
          setLockedOpen(true);
          return;
        }
        if (!res.ok || !data?.redirectUrl) {
          toast.error(data?.message || "ไม่สามารถนำสไตล์ไปใช้งานได้");
          return;
        }
        toast.success(`กำลังเปิด "${item.thaiTitle}" ใน Video Editor`);
        router.push(data.redirectUrl);
      } catch {
        toast.error("เชื่อมต่อระบบไม่สำเร็จ กรุณาลองใหม่");
      } finally {
        setApplying(false);
      }
    },
    [
      isClipStyle,
      isMotionBrollInsert,
      item.slug,
      item.thaiTitle,
      router,
      useBrandColorsOverride,
      setLockedOpen,
      setApplying,
    ],
  );

  function executeApply(opts?: ApplyOptions) {
    if (!viewer.authenticated || !canApply || applying) return;
    setApplying(true);
    return submitApply(opts);
  }

  // Login lands on a fresh detail page. Do not submit twice in Strict Mode.
  useEffect(() => {
    if (!applyOnLogin || autoAppliedRef.current) return;
    autoAppliedRef.current = true;
    void submitApply();
  }, [applyOnLogin, submitApply]);

  // Load recent non-archived projects when viewing an insert while signed in.
  useEffect(() => {
    if (!viewer.authenticated || isClipStyle || !canApply) return;
    let cancelled = false;
    fetch("/api/editor-projects", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.projects) ? data.projects : [];
        const usable = list
          .filter(
            (proj: { id?: unknown; status?: unknown }) =>
              typeof proj.id === "string" && proj.status !== "archived",
          )
          .slice(0, 8)
          .map((proj: { id: string; title?: string; status?: string }) => ({
            id: proj.id,
            title: proj.title || "New Project",
            status: proj.status || "draft",
          }));
        setExistingProjects(usable);
        if (usable[0]?.id) setSelectedProjectId(usable[0].id);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setProjectsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canApply, isClipStyle, viewer.authenticated]);

  const palette = item.recipe.kind === "clip_style" ? item.recipe.palette : [];

  const handleToggleBookmark = async () => {
    if (!viewer.authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent(`/styles/${item.slug}`)}`);
      return;
    }
    if (bookmarkBusy) return;
    setBookmarkBusy(true);
    try {
      const res = await fetch("/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: item.slug, bookmarked: !bookmarked }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || "ไม่สามารถบันทึกสไตล์ได้");
        return;
      }
      const nextState = Boolean(data.bookmarked);
      setBookmarked(nextState);
      toast.success(nextState ? "บันทึกลงสไตล์ที่เซฟไว้แล้ว" : "นำออกจากสไตล์ที่เซฟไว้แล้ว");
    } catch {
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setBookmarkBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1320px] space-y-8 px-4 py-6 sm:px-6 lg:px-8">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/styles"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#C4B5FD] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          กลับไปคลังสไตล์ตัดต่อ
        </Link>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={bookmarkBusy}
            onClick={() => void handleToggleBookmark()}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors",
              bookmarked ? "border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#DDD6FE]" : "hover:bg-white/5",
            )}
            style={
              !bookmarked
                ? { borderColor: "var(--ui-card-border)", color: "var(--ui-text-secondary)" }
                : undefined
            }
          >
            <Bookmark className={cn("h-3.5 w-3.5", bookmarked && "fill-current")} />
            {bookmarked ? "เซฟไว้แล้ว" : "บันทึกสไตล์นี้"}
          </button>
          <span className="text-xs" style={{ color: "var(--ui-text-muted)" }}>
            {item.batchTitle} · เวอร์ชัน {item.version}
          </span>
        </div>
      </div>

      {/* Main 2-column showcase + anatomy */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[360px_1fr]">
        {/* Left Sticky 9:16 Video Showcase */}
        <aside className="lg:sticky lg:top-20 lg:self-start">
          <div
            className="overflow-hidden rounded-3xl border p-3"
            style={{
              background: "var(--ui-card-bg)",
              borderColor: "var(--ui-card-border)",
            }}
          >
            <div className="relative mx-auto aspect-[9/16] w-full max-w-[min(100%,36dvh)] overflow-hidden rounded-2xl bg-black">
              {example || item.previewVideoUrl ? (
                <ExampleVideo
                  key={example?.id ?? item.slug}
                  example={example}
                  slug={item.slug}
                  surface="detail"
                  original={
                    item.previewVideoUrl
                      ? { video: item.previewVideoUrl, poster: item.previewPosterUrl }
                      : undefined
                  }
                />
              ) : item.previewPosterUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={item.previewPosterUrl}
                  alt={item.thaiTitle}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-[#141420] p-6 text-center text-sm text-white/70">
                  {item.thaiTitle}
                </div>
              )}
              <span
                className={cn(
                  "pointer-events-none absolute left-3 top-3 rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-wide",
                  item.accessTier === "PRO" ? "bg-[#8B5CF6] text-white" : "bg-emerald-500 text-slate-950",
                )}
              >
                {accessTierBadgeLabel(item.accessTier)}
              </span>
            </div>

            {examples.length > 0 && (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap gap-2" role="group" aria-label="เลือกตัวอย่างของสไตล์นี้">
                  {[{ id: "", title: "ต้นฉบับ" }, ...examples].map((clip) => (
                    <button
                      key={clip.id}
                      type="button"
                      aria-pressed={(example?.id ?? "") === clip.id}
                      className="min-h-10 rounded-xl border border-[var(--ui-card-border)] px-3 text-sm hover:border-violet-400 aria-pressed:border-violet-500 aria-pressed:bg-violet-500/15"
                      onClick={() => setSelected(clip.id)}
                    >
                      {clip.title}
                    </button>
                  ))}
                </div>
                {example && (
                  <p className="text-sm text-[var(--ui-text-secondary)]">เสียง Gemini · {example.note}</p>
                )}
                <Link
                  href={example ? `/styles/showcase?example=${example.id}` : "/styles/showcase"}
                  className="inline-block text-sm text-violet-800 [.dark_&]:text-violet-300 hover:underline"
                >
                  ดูผลงานอื่นจาก HERO AI →
                </Link>
              </div>
            )}

            {/* Metadata chips below video */}
            <div className="mt-3 space-y-2.5 px-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className="rounded-lg border px-2.5 py-1 font-medium"
                  style={{
                    background: "var(--ui-btn-bg)",
                    borderColor: "var(--ui-btn-border)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  {resourceBadgeLabel(item.resourceBadge)}
                </span>
                {item.usageCount > 0 ? (
                  <span
                    className="inline-flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: "var(--ui-text-secondary)" }}
                  >
                    <Users className="h-3.5 w-3.5 text-[#C4B5FD]" />
                    ถูกนำไปสร้างแล้ว {item.usageCount.toLocaleString()} คลิป
                  </span>
                ) : null}
              </div>

              {palette.length > 0 ? (
                <div
                  className="flex items-center justify-between gap-2 border-t pt-2.5"
                  style={{ borderColor: "var(--ui-divider)" }}
                >
                  <span className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                    จานสีสไตล์ต้นฉบับ
                  </span>
                  <div className="flex items-center gap-1.5">
                    {palette.map((hex) => (
                      <span
                        key={hex}
                        title={hex}
                        className="h-5 w-5 rounded-full border border-white/20"
                        style={{ background: hex }}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </aside>

        {/* Right Detail Column */}
        <div className="space-y-6">
          {/* Title & Tags */}
          <header className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-md bg-[#8B5CF6]/15 px-2.5 py-1 font-semibold text-[#C4B5FD]">
                {kindLabel(item.kind)} · {SUBKIND_LABELS[item.subKind]}
              </span>
              <span
                className="rounded-md border px-2.5 py-1"
                style={{
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                {PRESENTATION_MODE_LABELS[item.presentationMode]}
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1"
                style={{
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-secondary)",
                }}
              >
                <Clock className="h-3 w-3" />
                {item.fitTags.recommendedDurationSec[0]}–{item.fitTags.recommendedDurationSec[1]} วิ
              </span>
            </div>

            <h1
              className="text-2xl font-bold tracking-tight sm:text-3xl"
              style={{
                fontFamily: "var(--font-kanit), Kanit, sans-serif",
                color: "var(--ui-text-primary)",
              }}
            >
              {item.thaiTitle}
            </h1>
            <p className="text-sm leading-relaxed sm:text-base" style={{ color: "var(--ui-text-secondary)" }}>
              {item.tagline}
            </p>

            <div className="flex flex-wrap gap-1.5 pt-1">
              {item.techniques.map((tech) => (
                <span
                  key={tech}
                  className="rounded-full border px-2.5 py-0.5 text-[11px]"
                  style={{
                    background: "var(--ui-btn-bg)",
                    borderColor: "var(--ui-btn-border)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  {TECHNIQUE_LABELS[tech]}
                </span>
              ))}
              {item.contentCategories.map((cat) => (
                <span
                  key={cat}
                  className="rounded-full border px-2.5 py-0.5 text-[11px]"
                  style={{
                    borderColor: "var(--ui-card-border)",
                    color: "var(--ui-text-muted)",
                  }}
                >
                  #{CATEGORY_LABELS[cat]}
                </span>
              ))}
            </div>
          </header>

          {/* Primary Apply Action Card */}
          <section
            className="space-y-4 rounded-2xl border p-5"
            style={{
              background: "var(--ui-card-bg)",
              borderColor: "var(--ui-card-border)",
            }}
          >
            {!viewer.authenticated ? (
              <div className="space-y-3">
                <p className="text-sm font-medium" style={{ color: "var(--ui-text-primary)" }}>
                  พร้อมลองสไตล์นี้ในโปรเจกต์ของคุณ?
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link
                    href={`/login?redirect_url=${encodeURIComponent(`/styles/${item.slug}?autoApply=1`)}`}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED]"
                  >
                    <Sparkles className="h-4 w-4" />
                    เข้าสู่ระบบเพื่อใช้สไตล์นี้
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                  <Link
                    href={`/register?redirect_url=${encodeURIComponent(`/styles/${item.slug}?autoApply=1`)}`}
                    className="inline-flex h-11 items-center justify-center rounded-xl border px-4 text-sm font-medium transition-colors hover:bg-white/5"
                    style={{
                      borderColor: "var(--ui-btn-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  >
                    สมัครทดลองใช้ฟรี
                  </Link>
                </div>
              </div>
            ) : !canApply ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#C4B5FD]">
                  <Lock className="h-4 w-4" />
                  สไตล์นี้สำหรับสมาชิก PRO และ Business
                </div>
                <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  ดูตัวอย่างและโครงจังหวะตัดต่อได้ครบทุกจุด เมื่อพร้อมใช้งานในโปรเจกต์จริง อัปเกรดเพื่อปลดล็อกทั้งคลังทันที
                </p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => setLockedOpen(true)}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED]"
                  >
                    <Lock className="h-4 w-4" />
                    ปลดล็อกสไตล์ PRO นี้
                  </button>
                  <Link
                    href="/styles?accessTier=FREE"
                    className="inline-flex h-11 items-center justify-center rounded-xl border px-4 text-sm font-medium transition-colors hover:bg-white/5"
                    style={{
                      borderColor: "var(--ui-btn-border)",
                      color: "var(--ui-text-secondary)",
                    }}
                  >
                    ดูสไตล์ FREE ทั้งหมด
                  </Link>
                </div>
              </div>
            ) : isClipStyle ? (
              <div className="space-y-3">
                <label className="flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    type="checkbox"
                    checked={useBrandColorsOverride}
                    onChange={(e) => setUseBrandColorsOverride(e.target.checked)}
                    className="mt-0.5 accent-[#8B5CF6]"
                  />
                  <span>
                    <span className="font-medium" style={{ color: "var(--ui-text-primary)" }}>
                      ใช้สีแบรนด์ของฉันแทนสีต้นฉบับ
                    </span>
                    <span className="block text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                      เริ่มด้วยชุดสีของเทมเพลต คุณเปลี่ยนสีใน Video Editor ได้ภายหลัง
                    </span>
                  </span>
                </label>

                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void executeApply()}
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-60 sm:w-auto"
                >
                  {applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  ใช้สไตล์นี้สร้างคลิปใหม่
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={applying}
                    onClick={() => void executeApply()}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-60"
                  >
                    {applying ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    เริ่มโปรเจกต์ใหม่ด้วยอินเสิร์ตนี้
                  </button>
                </div>

                {projectsLoading || existingProjects.length > 0 ? (
                  <div className="space-y-2.5 border-t pt-3.5" style={{ borderColor: "var(--ui-divider)" }}>
                    <p className="text-xs font-semibold" style={{ color: "var(--ui-text-primary)" }}>
                      หรือนำไปใส่โปรเจกต์ที่ทำค้างไว้ (ไม่เขียนทับสคริปต์เดิม)
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={selectedProjectId}
                        onChange={(e) => setSelectedProjectId(e.target.value)}
                        className="h-9 min-w-[200px] flex-1 rounded-xl border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                        style={{
                          background: "var(--ui-input-bg)",
                          borderColor: "var(--ui-card-border)",
                          color: "var(--ui-text-primary)",
                        }}
                      >
                        {existingProjects.map((proj) => (
                          <option key={proj.id} value={proj.id}>
                            {proj.title} ({proj.status})
                          </option>
                        ))}
                      </select>

                      {isMotionBrollInsert ? (
                        <select
                          aria-label="เลือกช่วง B-roll"
                          value={targetWindowIndex}
                          onChange={(e) => setTargetWindowIndex(Number(e.target.value))}
                          className="h-9 rounded-xl border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                          style={{
                            background: "var(--ui-input-bg)",
                            borderColor: "var(--ui-card-border)",
                            color: "var(--ui-text-primary)",
                          }}
                        >
                          {Array.from({ length: 8 }, (_, idx) => (
                            <option key={idx} value={idx}>
                              B-roll ช่วงที่ {idx + 1}
                            </option>
                          ))}
                        </select>
                      ) : null}

                      <button
                        type="button"
                        disabled={applying || !selectedProjectId}
                        onClick={() =>
                          void executeApply({
                            projectId: selectedProjectId,
                            windowIndex: targetWindowIndex,
                          })
                        }
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#8B5CF6]/50 bg-[#8B5CF6]/15 px-3.5 text-xs font-semibold text-[#DDD6FE] transition-colors hover:bg-[#8B5CF6]/25 disabled:opacity-50"
                      >
                        นำไปใส่โปรเจกต์นี้
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>

          {/* Style Anatomy Breakdown */}
          {item.anatomy.length > 0 ? (
            <section
              className="space-y-4 rounded-2xl border p-5"
              style={{
                background: "var(--ui-card-bg)",
                borderColor: "var(--ui-card-border)",
              }}
            >
              <div className="flex items-center gap-2">
                <Layers className="h-4 w-4 text-[#C4B5FD]" />
                <h2
                  className="text-base font-semibold"
                  style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
                >
                  ผ่าโครงจังหวะตัดต่อ (Style Anatomy)
                </h2>
              </div>

              <div className="space-y-3">
                {item.anatomy.map((beat, index) => {
                  const sec = Math.max(0, Math.round(beat.atSec));
                  const timeLabel = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
                  return (
                    <div
                      key={`${beat.atSec}-${beat.label}-${index}`}
                      className="flex flex-col gap-1.5 rounded-xl border p-3.5 sm:flex-row sm:items-start sm:gap-4"
                      style={{
                        background: "var(--ui-card-bg-2)",
                        borderColor: "var(--ui-card-border)",
                      }}
                    >
                      <span className="inline-flex shrink-0 items-center rounded-md bg-[#8B5CF6]/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#C4B5FD]">
                        {timeLabel}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold">{beat.label}</p>
                          {beat.linkedInsertSlug ? (
                            <Link
                              href={`/styles/${encodeURIComponent(beat.linkedInsertSlug)}`}
                              className="text-[11px] font-medium text-[#C4B5FD] hover:underline"
                            >
                              หยิบอินเสิร์ตชิ้นนี้ →
                            </Link>
                          ) : null}
                        </div>
                        <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                          {beat.whyItWorks}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* StarterScriptBlueprint Preview */}
          {item.starterScriptBlueprint ? (
            <section
              className="space-y-3.5 rounded-2xl border p-5"
              style={{
                background: "var(--ui-card-bg)",
                borderColor: "var(--ui-card-border)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-[#C4B5FD]" />
                  <h2
                    className="text-base font-semibold"
                    style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
                  >
                    โครงบทต้นแบบ (Starter Script Blueprint)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(item.starterScriptBlueprint?.sampleScript ?? "")
                      .then(() => toast.success("คัดลอกโครงบทตัวอย่างแล้ว"))
                      .catch(() => {});
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium hover:bg-white/5"
                  style={{
                    borderColor: "var(--ui-btn-border)",
                    color: "var(--ui-text-secondary)",
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  คัดลอกโครงบท
                </button>
              </div>

              <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                บทนี้เป็นตัวอย่างจังหวะการเล่า เปลี่ยนชื่อ ข้อมูล และตัวเลขให้ตรงเรื่องของคุณก่อนใช้
              </p>
              <p className="text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                <span className="font-semibold text-[#C4B5FD]">
                  โครงจังหวะบท ({item.starterScriptBlueprint.sampleTopic}):
                </span>{" "}
                {item.starterScriptBlueprint.structureGuide}
              </p>

              {item.starterScriptBlueprint.cueNotes.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {item.starterScriptBlueprint.cueNotes.map((note) => (
                    <span
                      key={note}
                      className="rounded-md border px-2 py-0.5 text-[11px]"
                      style={{
                        background: "var(--ui-btn-bg)",
                        borderColor: "var(--ui-btn-border)",
                        color: "var(--ui-text-secondary)",
                      }}
                    >
                      {note}
                    </span>
                  ))}
                </div>
              ) : null}

              <pre
                className="whitespace-pre-wrap rounded-xl border p-3.5 text-xs leading-loose"
                style={{
                  background: "var(--ui-card-bg-2)",
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-primary)",
                  fontFamily: "var(--font-thai-body), 'Bai Jamjuree', sans-serif",
                }}
              >
                {item.starterScriptBlueprint.sampleScript}
              </pre>
              <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                เมื่อกด “ใช้สไตล์นี้” เข้า Video Editor สามารถพิมพ์หัวข้อของคุณเพียง 1 บรรทัด เพื่อให้ AI
                เขียนสคริปต์ใหม่ตามโครงนี้ได้ทันที
              </p>
            </section>
          ) : null}
        </div>
      </div>

      {/* Constituents section: grab standalone Motion & Insert pieces */}
      {constituents.length > 0 ? (
        <section className="space-y-4 border-t pt-6" style={{ borderColor: "var(--ui-divider)" }}>
          <div className="space-y-1">
            <h2
              className="text-lg font-semibold"
              style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
            >
              แยกหยิบเฉพาะส่วน (โมชัน & อินเสิร์ตในสไตล์นี้)
            </h2>
            <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
              ชอบแค่จังหวะกราฟิกหรือการ์ดอินเสิร์ตบางชิ้น? เลือกหยิบเฉพาะส่วนไปใส่ในโปรเจกต์ของคุณได้เลย
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {constituents.map((constituent) => (
              <StyleCommunityCard key={constituent.slug} item={constituent} />
            ))}
          </div>
        </section>
      ) : null}

      <StyleLockedPreviewModal item={item} open={lockedOpen} onClose={() => setLockedOpen(false)} />
    </div>
  );
}
