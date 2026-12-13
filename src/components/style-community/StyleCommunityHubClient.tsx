"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { collections, galleryFor, matchesCollection, examplesFor } from "@/lib/style-showcase";
import { useStyleQuickApply } from "./useStyleQuickApply";
import { ShowcaseStrip } from "./StyleShowcase";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Bookmark,
  Loader2,
  MessageSquarePlus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import {
  STYLE_ACCESS_TIERS,
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
  type PublicStyleCommunitySummary,
  type PublicStyleCommunityViewerInfo,
  type PublicStyleRequestSummary,
  type StyleAccessTier,
  type StyleContentCategory,
  type StylePresentationMode,
  type StyleTechniqueTag,
} from "@/lib/style-community-contract";
import type { StyleMatchCandidate } from "@/lib/style-community-matcher";
import {
  CATEGORY_LABELS,
  PRESENTATION_MODE_LABELS,
  TECHNIQUE_LABELS,
} from "@/components/style-community/style-community-labels";
import { StyleCommunityCard } from "@/components/style-community/StyleCommunityCard";
import { StyleLockedPreviewModal } from "@/components/style-community/StyleLockedPreviewModal";
import { StyleRequestsBoard } from "@/components/style-community/StyleRequestsBoard";
import {
  itemMatchesMotionTheme,
  MotionThemesShowcaseStrip,
} from "@/components/style-community/MotionThemesShowcaseStrip";
import type { MotionThemeId } from "@/lib/motion-broll-catalog";
import { cn } from "@/lib/utils";
import {
  discoverySections,
  libraryTabs,
  matchesLibraryTab,
  startingLabels,
  startingPoint,
  type LibraryTab,
} from "./style-discovery";

export function StyleCommunityHubClient({
  initialItems,
  initialRequests = [],
  popularSlugs = [],
  viewer,
  initialFilters,
}: {
  initialItems: PublicStyleCommunitySummary[];
  popularSlugs?: string[];
  initialRequests?: PublicStyleRequestSummary[];
  viewer: PublicStyleCommunityViewerInfo;
  initialFilters?: {
    modeTab?: LibraryTab;
    presentationMode?: StylePresentationMode | null;
    technique?: StyleTechniqueTag | null;
    category?: StyleContentCategory | null;
    accessTier?: StyleAccessTier | null;
    search?: string;
  };
}) {
  const router = useRouter();
  const [modeTab, setModeTab] = useState<LibraryTab>(initialFilters?.modeTab ?? "clip_style");
  const [presentationMode, setPresentationMode] = useState<StylePresentationMode | "all">(
    initialFilters?.presentationMode ?? "all",
  );
  const [technique, setTechnique] = useState<StyleTechniqueTag | "all">(initialFilters?.technique ?? "all");
  const [category, setCategory] = useState<StyleContentCategory | "all">(initialFilters?.category ?? "all");
  const [accessTier, setAccessTier] = useState<StyleAccessTier | "all">(initialFilters?.accessTier ?? "all");
  const [searchQuery, setSearchQuery] = useState(initialFilters?.search ?? "");
  const [beforeSearch, setBeforeSearch] = useState<LibraryTab | null>(null);
  const [selectedMotionTheme, setSelectedMotionTheme] = useState<MotionThemeId | null>(null);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [bookmarkedSlugs, setBookmarkedSlugs] = useState<string[]>(() =>
    initialItems.filter((item) => item.bookmarked).map((item) => item.slug),
  );
  const bookmarkedSet = useMemo(() => new Set(bookmarkedSlugs), [bookmarkedSlugs]);

  const [start, setStart] = useState<keyof typeof startingLabels | "all">("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [matchOpen, setMatchOpen] = useState(false);
  const [themesOpen, setThemesOpen] = useState(false);
  const [matchInput, setMatchInput] = useState("");
  const matchRequest = useRef<AbortController | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchResults, setMatchResults] = useState<StyleMatchCandidate[] | null>(null);
  const [proUpgradeSuggestion, setProUpgradeSuggestion] = useState<StyleMatchCandidate | null>(null);

  const { applyingSlug, lockedItem, setLockedItem, handleQuickApply } = useStyleQuickApply(viewer);
  const [facets, setFacets] = useState<Record<string, string>>({});
  const gallery = galleryFor(initialItems);

  // Mark style-drop announcements as read once a signed-in creator lands on /styles
  useEffect(() => {
    if (!viewer.authenticated) return;
    fetch("/api/updates", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "styles" }),
    })
      .then((res) => {
        if (res.ok) window.dispatchEvent(new Event("product-updates-read"));
      })
      .catch(() => {});
  }, [viewer.authenticated]);

  const itemBySlug = useMemo(() => new Map(initialItems.map((item) => [item.slug, item])), [initialItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return initialItems
      .filter((item) => {
        if (!matchesLibraryTab(item, modeTab)) return false;
        if (!Object.values(facets).every((name) => matchesCollection(item.slug, name))) return false;
        if (start !== "all" && startingPoint(item) !== start) return false;
        if (bookmarkedOnly && !bookmarkedSet.has(item.slug)) return false;
        if (accessTier !== "all" && item.accessTier !== accessTier) return false;
        if (
          presentationMode !== "all" &&
          presentationMode !== "any" &&
          item.presentationMode !== "any" &&
          item.presentationMode !== presentationMode
        ) {
          return false;
        }
        if (technique !== "all" && !item.techniques.includes(technique)) return false;
        if (category !== "all" && !item.contentCategories.includes(category)) return false;
        if (selectedMotionTheme && !itemMatchesMotionTheme(item, selectedMotionTheme)) return false;
        if (q) {
          const haystack = [
            item.slug,
            item.thaiTitle,
            item.tagline,
            ...item.fitTags.topics,
            ...item.fitTags.moods,
            ...examplesFor(item.slug, item.version).map((e) => e.title),
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (modeTab === "all_new" && a.featured !== b.featured) {
          return b.featured ? 1 : -1;
        }
        return a.sortOrder - b.sortOrder;
      });
  }, [
    accessTier,
    bookmarkedOnly,
    bookmarkedSet,
    category,
    facets,
    initialItems,
    modeTab,
    presentationMode,
    searchQuery,
    selectedMotionTheme,
    start,
    technique,
  ]);

  const activeFilterCount =
    Object.values(facets).filter(Boolean).length +
    (start !== "all" ? 1 : 0) +
    (presentationMode !== "all" ? 1 : 0) +
    (technique !== "all" ? 1 : 0) +
    (category !== "all" ? 1 : 0) +
    (accessTier !== "all" ? 1 : 0) +
    (selectedMotionTheme ? 1 : 0) +
    (bookmarkedOnly ? 1 : 0) +
    (searchQuery.trim() ? 1 : 0);

  function resetAllFilters() {
    setFacets({});
    setStart("all");
    setPresentationMode("all");
    setTechnique("all");
    setCategory("all");
    setAccessTier("all");
    setSelectedMotionTheme(null);
    setBookmarkedOnly(false);
    if (beforeSearch) switchTab(beforeSearch);
    setSearchQuery("");
  }

  function switchTab(tab: LibraryTab) {
    matchRequest.current?.abort();
    setMatching(false);
    setBeforeSearch(null);
    setModeTab(tab);
    setFacets({});
    setStart("all");
    setSelectedMotionTheme(null);
    setThemesOpen(false);
    setMatchResults(null);
    setProUpgradeSuggestion(null);
  }

  async function handleToggleBookmark(item: PublicStyleCommunitySummary) {
    if (!viewer.authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent("/styles")}`);
      return;
    }
    const nextState = !bookmarkedSet.has(item.slug);
    setBookmarkedSlugs((prev) =>
      nextState ? Array.from(new Set([...prev, item.slug])) : prev.filter((s) => s !== item.slug),
    );
    try {
      const res = await fetch("/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: item.slug, bookmarked: nextState }),
      });
      if (!res.ok) {
        setBookmarkedSlugs((prev) =>
          !nextState ? Array.from(new Set([...prev, item.slug])) : prev.filter((s) => s !== item.slug),
        );
        toast.error("บันทึกสไตล์ไม่สำเร็จ");
        return;
      }
      toast.success(nextState ? `บันทึก "${item.thaiTitle}" แล้ว` : "นำออกจากสไตล์ที่เซฟไว้แล้ว");
    } catch {
      setBookmarkedSlugs((prev) =>
        !nextState ? Array.from(new Set([...prev, item.slug])) : prev.filter((s) => s !== item.slug),
      );
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    }
  }

  async function handleSmartMatch(e: React.FormEvent) {
    e.preventDefault();
    const text = matchInput.trim();
    if (!text) {
      toast.error("วางหัวข้อหรือสคริปต์สั้น ๆ ก่อนกดจับคู่สไตล์");
      return;
    }
    const request = new AbortController();
    matchRequest.current = request;
    setMatching(true);
    try {
      const res = await fetch("/api/style-community/match", {
        signal: request.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          preferredPresentationMode: presentationMode !== "all" ? presentationMode : undefined,
          preferredKind:
            modeTab === "all_new" ? undefined : modeTab === "overlay" ? "motion_insert" : modeTab,
          technique:
            modeTab === "overlay"
              ? "insert_overlay"
              : modeTab === "motion_insert"
                ? "motion_broll"
                : undefined,
          limit: 4,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (request.signal.aborted) return;
      if (!res.ok) {
        toast.error(data?.error || "จับคู่สไตล์ไม่สำเร็จ");
        return;
      }
      setMatchResults(Array.isArray(data.matches) ? data.matches : []);
      setProUpgradeSuggestion(data.proUpgradeSuggestion ?? null);
    } catch {
      if (!request.signal.aborted) toast.error("เชื่อมต่อระบบจับคู่สไตล์ไม่สำเร็จ");
    } finally {
      if (matchRequest.current === request) setMatching(false);
    }
  }

  const sections =
    modeTab === "clip_style" && !activeFilterCount
      ? discoverySections(filteredItems, popularSlugs)
      : [
          {
            kind: "results",
            title: activeFilterCount
              ? "ผลลัพธ์"
              : {
                  clip_style: "เทมเพลตทั้งคลิป",
                  motion_insert: "ฉากโมชัน",
                  overlay: "พาดหัว ซับ และการ์ดสถิติ",
                  all_new: "เทมเพลตทั้งหมด",
                }[modeTab],
            items: filteredItems,
          },
        ];

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-4 px-4 py-4 sm:px-6 lg:space-y-5 lg:px-8 lg:py-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:flex sm:flex-wrap sm:justify-between">
        <h1
          className="text-xl font-bold tracking-tight sm:text-3xl"
          style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
        >
          คลังเทมเพลต
        </h1>
        {gallery.length > 0 && (
          <Link
            href="/styles/showcase"
            className="inline-flex min-h-10 items-center text-sm font-semibold max-sm:ml-auto text-violet-800 [.dark_&]:text-violet-300 hover:underline"
          >
            ดูผลงาน HERO ↗
          </Link>
        )}
        <label className="flex h-10 min-w-0 flex-1 basis-1/2 sm:flex-none sm:basis-auto items-center gap-2 rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-input-bg)] px-3 focus-within:border-violet-400 sm:order-none sm:ml-auto sm:w-64 lg:w-80">
          <Search className="size-4 shrink-0 text-[var(--ui-text-muted)]" />
          <input
            type="search"
            aria-label="ค้นหาเทมเพลต"
            placeholder="ค้นหาเทมเพลต"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none"
            value={searchQuery}
            onChange={(e) => {
              if (!searchQuery.trim() && e.target.value.trim()) {
                switchTab("all_new");
                setBeforeSearch(modeTab);
              } else if (!e.target.value.trim() && beforeSearch) {
                switchTab(beforeSearch);
              }
              setSearchQuery(e.target.value);
            }}
          />
        </label>
        <button
          type="button"
          aria-expanded={matchOpen}
          aria-controls="style-match"
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-violet-600 px-3 text-sm font-semibold text-[#fff] hover:bg-violet-500"
          onClick={() => setMatchOpen(!matchOpen)}
        >
          <Sparkles className="size-4" />
          ให้ AI ช่วยเลือก
        </button>
      </div>
      <section
        id="style-match"
        hidden={!matchOpen}
        className="rounded-2xl border p-4"
        style={{
          background: "var(--ui-card-bg)",
          borderColor: "var(--ui-card-border)",
        }}
      >
        <form onSubmit={handleSmartMatch} className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6]/15 text-violet-800 [.dark_&]:text-violet-300">
              <Wand2 className="h-4 w-4" />
            </span>
            <textarea
              aria-label="หัวข้อหรือสคริปต์"
              rows={2}
              maxLength={4000}
              value={matchInput}
              onChange={(e) => setMatchInput(e.target.value)}
              placeholder="วางหัวข้อหรือสคริปต์ 1–5 บรรทัด ให้ระบบแนะนำสไตล์ที่เข้ามือ..."
              className="min-h-16 w-full rounded-xl border py-2 px-3.5 text-sm outline-none transition-colors focus:border-[#8B5CF6]"
              style={{
                background: "var(--ui-input-bg)",
                borderColor: "var(--ui-card-border)",
                color: "var(--ui-text-primary)",
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={matching}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-[#fff] transition-colors hover:bg-[#7C3AED] disabled:opacity-60"
            >
              {matching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              จับคู่สไตล์แนะนำ
            </button>
            {matchResults ? (
              <button
                type="button"
                onClick={() => {
                  setMatchResults(null);
                  setProUpgradeSuggestion(null);
                }}
                aria-label="ปิดผลจับคู่สไตล์"
                className="flex h-10 w-10 items-center justify-center rounded-xl border transition-colors hover:bg-white/5"
                style={{ borderColor: "var(--ui-btn-border)", color: "var(--ui-text-secondary)" }}
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        </form>

        {matchResults ? (
          <div className="mt-4 space-y-3 border-t pt-4" style={{ borderColor: "var(--ui-divider)" }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-violet-800 [.dark_&]:text-violet-300">
                ผลแนะนำที่เข้ากับสคริปต์/หัวข้อของคุณ ({matchResults.length} อันดับแรก)
              </p>
              {proUpgradeSuggestion ? (
                <button
                  type="button"
                  onClick={() => {
                    const matched = itemBySlug.get(proUpgradeSuggestion.slug);
                    if (matched) setLockedItem(matched);
                  }}
                  className="text-xs text-violet-800 [.dark_&]:text-violet-300 hover:underline"
                >
                  มีสไตล์ PRO ที่ตรงกว่าด้วย: {proUpgradeSuggestion.thaiTitle} →
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
              {matchResults.map((candidate) => {
                const matchedItem = itemBySlug.get(candidate.slug);
                if (!matchedItem) return null;
                return (
                  <StyleCommunityCard
                    key={candidate.slug}
                    item={matchedItem}
                    compact
                    reasonBadges={candidate.reasonsThai}
                    bookmarked={bookmarkedSet.has(matchedItem.slug)}
                    onToggleBookmark={handleToggleBookmark}
                    busy={applyingSlug === candidate.slug}
                    onQuickApply={handleQuickApply}
                  />
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <section className="space-y-3" aria-label="เลือกเทมเพลต">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--ui-divider)]">
          <div
            role="group"
            aria-label="ประเภทเทมเพลต"
            className="flex flex-1 justify-between gap-1 sm:justify-start sm:gap-7"
          >
            {libraryTabs.map((tab) => (
              <button
                key={tab.value}
                type="button"
                aria-pressed={modeTab === tab.value}
                onClick={() => switchTab(tab.value)}
                className={cn(
                  "flex min-h-11 items-center gap-1 border-b-2 text-[13px] font-semibold sm:gap-2 sm:text-base",
                  modeTab === tab.value
                    ? "border-violet-400 text-violet-800 [.dark_&]:text-violet-300"
                    : "border-transparent text-[var(--ui-text-secondary)] hover:text-[var(--ui-text-primary)]",
                )}
              >
                {tab.label}
                <span className="hidden text-xs font-medium tabular-nums opacity-75 min-[360px]:inline">
                  {initialItems.filter((item) => matchesLibraryTab(item, tab.value)).length}
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="ตัวกรองเพิ่มเติม"
            aria-expanded={filtersOpen}
            aria-controls="style-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="inline-flex size-10 shrink-0 items-center justify-center gap-2 rounded-lg hover:bg-violet-400/10 aria-expanded:bg-violet-400/15 sm:w-auto sm:px-3"
          >
            <SlidersHorizontal className="size-4" />
            <span className="hidden text-sm sm:inline">ตัวกรอง</span>
          </button>
        </div>
        {modeTab === "clip_style" && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="flex flex-wrap items-center gap-1.5 sm:gap-2"
              role="group"
              aria-label="วิธีเริ่มสร้างคลิป"
            >
              {(["all", "script", "avatar", "upload"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={start === key}
                  className={cn(
                    "min-h-9 rounded-full border px-1 text-xs font-medium min-[360px]:px-2 min-[380px]:px-3 sm:text-sm",
                    start === key
                      ? "border-violet-400/70 bg-violet-500/15 text-violet-900 [.dark_&]:text-violet-200"
                      : "border-[var(--ui-card-border)] text-[var(--ui-text-secondary)] hover:border-violet-400",
                  )}
                  onClick={() => setStart(key)}
                >
                  {key === "all" ? "ทุกแบบ" : startingLabels[key]}
                </button>
              ))}
            </div>
            <div className="grid w-full grid-cols-2 gap-2 sm:w-auto">
              {Object.entries(collections).map(([label, options]) => (
                <select
                  key={label}
                  aria-label={label}
                  className="h-10 min-w-0 max-w-full rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-input-bg)] px-2 text-sm focus:border-violet-400"
                  value={facets[label] ?? ""}
                  onChange={(e) => setFacets({ ...facets, [label]: e.target.value })}
                >
                  <option value="">{label}</option>
                  {Object.keys(options)
                    .filter((name) => initialItems.some((i) => matchesCollection(i.slug, name)))
                    .map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                </select>
              ))}
            </div>
          </div>
        )}
        <div
          id="style-filters"
          hidden={!filtersOpen}
          className="space-y-3 rounded-xl border border-[var(--ui-card-border)] p-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            {(["all", ...STYLE_ACCESS_TIERS] as const).map((tier) => {
              const active = accessTier === tier;
              return (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setAccessTier(tier)}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                    active
                      ? "border-[#8B5CF6] bg-[#8B5CF6]/15 text-violet-900 [.dark_&]:text-violet-200"
                      : "hover:bg-white/5",
                  )}
                  style={
                    !active
                      ? {
                          borderColor: "var(--ui-card-border)",
                          color: "var(--ui-text-secondary)",
                        }
                      : undefined
                  }
                >
                  {tier === "all" ? "ทุกแพ็กเกจ" : tier}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                if (!viewer.authenticated) {
                  router.push(`/login?redirect_url=${encodeURIComponent("/styles")}`);
                  return;
                }
                if (!bookmarkedOnly) switchTab("all_new");
                setBookmarkedOnly((v) => !v);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                bookmarkedOnly
                  ? "border-[#8B5CF6] bg-[#8B5CF6]/20 text-violet-900 [.dark_&]:text-violet-200"
                  : "hover:bg-white/5",
              )}
              style={
                !bookmarkedOnly
                  ? {
                      borderColor: "var(--ui-card-border)",
                      color: "var(--ui-text-secondary)",
                    }
                  : undefined
              }
            >
              <Bookmark className={cn("h-3.5 w-3.5", bookmarkedOnly && "fill-current")} />
              สไตล์ที่เซฟไว้{bookmarkedSlugs.length > 0 ? ` (${bookmarkedSlugs.length})` : ""}
            </button>
            <a
              href="#style-requests"
              className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-white/5"
              style={{ borderColor: "var(--ui-card-border)" }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              ขอสไตล์ / โหวต
            </a>
          </div>

          {/* Multi-facet filter strips */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="รูปแบบคนนำเสนอ"
              value={presentationMode}
              onChange={(e) => setPresentationMode(e.target.value as StylePresentationMode | "all")}
              className="h-8 rounded-lg border px-2.5 text-xs outline-none focus:border-[#8B5CF6]"
              style={{
                background: "var(--ui-card-bg)",
                borderColor: "var(--ui-card-border)",
                color: "var(--ui-text-primary)",
              }}
            >
              <option value="all">โหมดนำเสนอ: ทั้งหมด</option>
              {STYLE_PRESENTATION_MODES.filter((m) => m !== "any").map((mode) => (
                <option key={mode} value={mode}>
                  {PRESENTATION_MODE_LABELS[mode]}
                </option>
              ))}
            </select>

            <select
              aria-label="เทคนิคภาพ"
              value={technique}
              onChange={(e) => setTechnique(e.target.value as StyleTechniqueTag | "all")}
              className="h-8 rounded-lg border px-2.5 text-xs outline-none focus:border-[#8B5CF6]"
              style={{
                background: "var(--ui-card-bg)",
                borderColor: "var(--ui-card-border)",
                color: "var(--ui-text-primary)",
              }}
            >
              <option value="all">เทคนิคภาพ: ทั้งหมด</option>
              {STYLE_TECHNIQUE_TAGS.map((tag) => (
                <option key={tag} value={tag}>
                  {TECHNIQUE_LABELS[tag]}
                </option>
              ))}
            </select>

            <select
              aria-label="หมวดคอนเทนต์"
              value={category}
              onChange={(e) => setCategory(e.target.value as StyleContentCategory | "all")}
              className="h-8 rounded-lg border px-2.5 text-xs outline-none focus:border-[#8B5CF6]"
              style={{
                background: "var(--ui-card-bg)",
                borderColor: "var(--ui-card-border)",
                color: "var(--ui-text-primary)",
              }}
            >
              <option value="all">หมวดคอนเทนต์: ทั้งหมด</option>
              {STYLE_CONTENT_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {activeFilterCount > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span role="status">
              {filteredItems.length} รายการ{bookmarkedOnly ? "ที่เซฟไว้" : ""}
            </span>
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1 py-1 text-violet-800 [.dark_&]:text-violet-300"
            >
              <X className="size-4" />
              ล้างตัวกรอง ({activeFilterCount})
            </button>
          </div>
        )}
      </section>

      {modeTab === "motion_insert" && !searchQuery.trim() && !bookmarkedOnly && (
        <div className="space-y-3">
          <button
            type="button"
            aria-expanded={themesOpen}
            className="inline-flex items-center gap-2 text-sm font-medium text-violet-800 [.dark_&]:text-violet-300"
            onClick={() => {
              setThemesOpen(!themesOpen);
              setSelectedMotionTheme(null);
            }}
          >
            <Wand2 className="size-4" />
            {themesOpen ? "ซ่อนธีม" : "ดูตัวอย่าง Motion B-Roll 6 ธีม"}
          </button>
          {themesOpen && (
            <MotionThemesShowcaseStrip
              items={initialItems.filter((item) => matchesLibraryTab(item, modeTab))}
              selectedTheme={selectedMotionTheme}
              onSelectTheme={setSelectedMotionTheme}
              onOpenAllMotions={() => {
                resetAllFilters();
                setThemesOpen(false);
              }}
            />
          )}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border py-16 text-center"
          style={{
            background: "var(--ui-card-bg)",
            borderColor: "var(--ui-card-border)",
          }}
        >
          <p className="text-sm font-semibold" style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}>
            ไม่พบสไตล์ที่ตรงกับตัวกรองที่เลือก
          </p>
          <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
            ลองล้างตัวกรองหรือพิมพ์คำค้นสั้นลงเพื่อดูเทมเพลตในหมวดนี้
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="rounded-xl bg-[#8B5CF6] px-4 py-2 text-xs font-semibold text-[#fff] hover:bg-[#7C3AED]"
          >
            ล้างตัวกรอง
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 min-[760px]:grid-cols-4 min-[760px]:gap-x-4">
          {sections.map(({ kind, title, items }) => {
            const curated = kind === "popular" || kind === "featured";
            const span = curated ? items.length : 4;
            return (
              <Fragment key={title}>
                {kind === "other" && gallery.length > 0 && <ShowcaseStrip entries={gallery} />}
                <section
                  aria-label={title}
                  className="grid content-start grid-cols-subgrid gap-y-3 min-[760px]:[grid-column:span_var(--columns)]"
                  style={{ "--columns": span } as React.CSSProperties}
                >
                  <h2 className="col-span-full flex flex-wrap items-baseline gap-x-3 text-lg font-semibold sm:text-xl">
                    {title}
                    {kind === "popular" && (
                      <span
                        className={
                          span < 4 ? "sr-only" : "text-xs font-normal text-[var(--ui-text-secondary)]"
                        }
                      >
                        เรียงตามจำนวนสมาชิกที่เลือกใช้
                      </span>
                    )}
                  </h2>
                  <div
                    className={cn(
                      "col-span-full grid grid-cols-2 gap-3 sm:gap-4",
                      curated || items.length === 4
                        ? "min-[760px]:grid-cols-subgrid"
                        : "sm:grid-cols-3 lg:grid-cols-4",
                    )}
                  >
                    {items.map((item) => (
                      <StyleCommunityCard
                        key={item.slug}
                        item={item}
                        bookmarked={bookmarkedSet.has(item.slug)}
                        onToggleBookmark={handleToggleBookmark}
                        busy={applyingSlug === item.slug}
                        onQuickApply={handleQuickApply}
                      />
                    ))}
                  </div>
                </section>
              </Fragment>
            );
          })}
        </div>
      )}

      <StyleRequestsBoard initialRequests={initialRequests} authenticated={viewer.authenticated} />

      <StyleLockedPreviewModal
        item={lockedItem}
        open={Boolean(lockedItem)}
        onClose={() => setLockedItem(null)}
        onFilterFreeOnly={() => {
          setAccessTier("FREE");
          setLockedItem(null);
        }}
      />
    </div>
  );
}
