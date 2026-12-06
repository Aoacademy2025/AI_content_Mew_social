"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bookmark, Layers, Loader2, MessageSquarePlus, Search, Sparkles, Wand2, X } from "lucide-react";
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
  MODE_TAB_OPTIONS,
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

type ModeTabValue = "all_new" | "clip_style" | "motion_insert";

export function StyleCommunityHubClient({
  initialItems,
  initialRequests = [],
  viewer,
  initialFilters,
}: {
  initialItems: PublicStyleCommunitySummary[];
  initialRequests?: PublicStyleRequestSummary[];
  viewer: PublicStyleCommunityViewerInfo;
  initialFilters?: {
    modeTab?: ModeTabValue;
    presentationMode?: StylePresentationMode | null;
    technique?: StyleTechniqueTag | null;
    category?: StyleContentCategory | null;
    accessTier?: StyleAccessTier | null;
    search?: string;
  };
}) {
  const router = useRouter();
  const [modeTab, setModeTab] = useState<ModeTabValue>(initialFilters?.modeTab ?? "all_new");
  const [presentationMode, setPresentationMode] = useState<StylePresentationMode | "all">(
    initialFilters?.presentationMode ?? "all",
  );
  const [technique, setTechnique] = useState<StyleTechniqueTag | "all">(
    initialFilters?.technique ?? "all",
  );
  const [category, setCategory] = useState<StyleContentCategory | "all">(
    initialFilters?.category ?? "all",
  );
  const [accessTier, setAccessTier] = useState<StyleAccessTier | "all">(
    initialFilters?.accessTier ?? "all",
  );
  const [searchQuery, setSearchQuery] = useState(initialFilters?.search ?? "");
  const [selectedMotionTheme, setSelectedMotionTheme] = useState<MotionThemeId | null>(null);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [bookmarkedSlugs, setBookmarkedSlugs] = useState<string[]>(() =>
    initialItems.filter((item) => item.bookmarked).map((item) => item.slug),
  );
  const bookmarkedSet = useMemo(() => new Set(bookmarkedSlugs), [bookmarkedSlugs]);

  const [matchInput, setMatchInput] = useState("");
  const [matching, setMatching] = useState(false);
  const [matchResults, setMatchResults] = useState<StyleMatchCandidate[] | null>(null);
  const [proUpgradeSuggestion, setProUpgradeSuggestion] = useState<StyleMatchCandidate | null>(null);

  const [applyingSlug, setApplyingSlug] = useState<string | null>(null);
  const [lockedItem, setLockedItem] = useState<PublicStyleCommunitySummary | null>(null);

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

  const itemBySlug = useMemo(
    () => new Map(initialItems.map((item) => [item.slug, item])),
    [initialItems],
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return initialItems
      .filter((item) => {
        if (modeTab === "clip_style" && item.kind !== "clip_style") return false;
        if (modeTab === "motion_insert" && item.kind !== "motion_insert") return false;
        if (bookmarkedOnly && !bookmarkedSet.has(item.slug)) return false;
        if (accessTier !== "all" && item.accessTier !== accessTier) return false;
        if (
          presentationMode !== "all"
          && presentationMode !== "any"
          && item.presentationMode !== "any"
          && item.presentationMode !== presentationMode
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
  }, [accessTier, bookmarkedOnly, bookmarkedSet, category, initialItems, modeTab, presentationMode, searchQuery, selectedMotionTheme, technique]);

  const activeFilterCount =
    (presentationMode !== "all" ? 1 : 0)
    + (technique !== "all" ? 1 : 0)
    + (category !== "all" ? 1 : 0)
    + (accessTier !== "all" ? 1 : 0)
    + (selectedMotionTheme ? 1 : 0)
    + (bookmarkedOnly ? 1 : 0)
    + (searchQuery.trim() ? 1 : 0);

  function resetAllFilters() {
    setModeTab("all_new");
    setPresentationMode("all");
    setTechnique("all");
    setCategory("all");
    setAccessTier("all");
    setSelectedMotionTheme(null);
    setBookmarkedOnly(false);
    setSearchQuery("");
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
    setMatching(true);
    try {
      const res = await fetch("/api/style-community/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          preferredPresentationMode:
            presentationMode !== "all" ? presentationMode : undefined,
          preferredKind: modeTab === "all_new" ? undefined : modeTab,
          limit: 4,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error || "จับคู่สไตล์ไม่สำเร็จ");
        return;
      }
      setMatchResults(Array.isArray(data.matches) ? data.matches : []);
      setProUpgradeSuggestion(data.proUpgradeSuggestion ?? null);
    } catch {
      toast.error("เชื่อมต่อระบบจับคู่สไตล์ไม่สำเร็จ");
    } finally {
      setMatching(false);
    }
  }

  async function handleQuickApply(item: PublicStyleCommunitySummary) {
    if (!viewer.authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent(`/styles/${item.slug}?autoApply=1`)}`);
      return;
    }
    if (item.access && !item.access.canApply) {
      setLockedItem(item);
      return;
    }
    setApplyingSlug(item.slug);
    try {
      const res = await fetch("/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: item.slug }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 && data?.loginUrl) {
        router.push(data.loginUrl);
        return;
      }
      if (res.status === 403) {
        setLockedItem(item);
        return;
      }
      if (!res.ok || !data?.redirectUrl) {
        toast.error(data?.message || "ไม่สามารถเปิดสไตล์ใน Video Editor ได้");
        return;
      }
      toast.success(`เตรียม "${item.thaiTitle}" พร้อมใช้งานแล้ว`);
      router.push(data.redirectUrl);
    } catch {
      toast.error("เกิดข้อผิดพลาดระหว่างเปิดสไตล์");
    } finally {
      setApplyingSlug(null);
    }
  }

  const clipCount = useMemo(
    () => initialItems.filter((item) => item.kind === "clip_style").length,
    [initialItems],
  );
  const insertCount = useMemo(
    () => initialItems.filter((item) => item.kind === "motion_insert").length,
    [initialItems],
  );

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* Compact Editorial Hero */}
      <section className="flex flex-col gap-4 border-b pb-5 lg:flex-row lg:items-end lg:justify-between" style={{ borderColor: "var(--ui-divider)" }}>
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#8B5CF6]/35 bg-[#8B5CF6]/10 px-3 py-1 text-[11px] font-semibold text-[#C4B5FD]">
            <Layers className="h-3.5 w-3.5" />
            Showcase · {initialItems.length} สไตล์คัดสรร ({clipCount} ทั้งคลิป · {insertCount} โมชัน & อินเสิร์ต)
          </div>
          <h1
            className="text-2xl font-bold tracking-tight sm:text-3xl"
            style={{
              fontFamily: "var(--font-kanit), Kanit, sans-serif",
              color: "var(--ui-text-primary)",
            }}
          >
            คลังสไตล์ตัดต่อ
          </h1>
          <p
            className="max-w-2xl text-sm leading-relaxed"
            style={{ color: "var(--ui-text-secondary)" }}
          >
            เลือกดูตัวอย่างคลิปจริง กดผ่าโครงจังหวะตัดต่อ และนำไปสร้างคลิปหรือสลับหัวข้อด้วย AI ได้ใน 1 คลิก
          </p>
        </div>

        {/* Search Input */}
        <div className="relative w-full lg:w-80">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
            style={{ color: "var(--ui-text-muted)" }}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ค้นหาสไตล์ เช่น ข่าว, ประวัติศาสตร์, stat card..."
            className="h-10 w-full rounded-xl border pl-9 pr-3 text-sm outline-none transition-colors focus:border-[#8B5CF6]"
            style={{
              background: "var(--ui-input-bg)",
              borderColor: "var(--ui-card-border)",
              color: "var(--ui-text-primary)",
            }}
          />
        </div>
      </section>

      {/* Inline Smart Style Matcher */}
      <section
        className="rounded-2xl border p-4"
        style={{
          background: "var(--ui-card-bg)",
          borderColor: "var(--ui-card-border)",
        }}
      >
        <form onSubmit={handleSmartMatch} className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6]/15 text-[#C4B5FD]">
              <Wand2 className="h-4 w-4" />
            </span>
            <input
              type="text"
              value={matchInput}
              onChange={(e) => setMatchInput(e.target.value)}
              placeholder="วางหัวข้อหรือสคริปต์ 1–5 บรรทัด ให้ระบบแนะนำสไตล์ที่เข้ามือ..."
              className="h-10 w-full rounded-xl border px-3.5 text-sm outline-none transition-colors focus:border-[#8B5CF6]"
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
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-60"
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
              <p className="text-xs font-semibold text-[#C4B5FD]">
                ผลแนะนำที่เข้ากับสคริปต์/หัวข้อของคุณ ({matchResults.length} อันดับแรก)
              </p>
              {proUpgradeSuggestion ? (
                <button
                  type="button"
                  onClick={() => {
                    const matched = itemBySlug.get(proUpgradeSuggestion.slug);
                    if (matched) setLockedItem(matched);
                  }}
                  className="text-xs text-[#C4B5FD] hover:underline"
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

      {/* Mode Tabs + Facet Filters */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="ประเภทสไตล์"
            className="inline-flex flex-wrap gap-1.5 rounded-xl border p-1"
            style={{
              background: "var(--ui-card-bg)",
              borderColor: "var(--ui-card-border)",
            }}
          >
            {MODE_TAB_OPTIONS.map((tab) => {
              const active = modeTab === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setModeTab(tab.value)}
                  className={cn(
                    "rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors sm:text-sm",
                    active
                      ? "bg-[#8B5CF6] text-white"
                      : "hover:bg-white/5",
                  )}
                  style={!active ? { color: "var(--ui-text-secondary)" } : undefined}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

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
                      ? "border-[#8B5CF6] bg-[#8B5CF6]/15 text-[#DDD6FE]"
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
                setBookmarkedOnly((v) => !v);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors",
                bookmarkedOnly
                  ? "border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#DDD6FE]"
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
              style={{
                borderColor: "var(--ui-card-border)",
                color: "#C4B5FD",
              }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              ขอสไตล์ / โหวต
            </a>
          </div>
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

          {activeFilterCount > 0 ? (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium text-[#C4B5FD] hover:bg-white/5"
              style={{ borderColor: "var(--ui-card-border)" }}
            >
              <X className="h-3 w-3" />
              ล้างตัวกรอง ({activeFilterCount})
            </button>
          ) : null}

          <span className="ml-auto text-xs" style={{ color: "var(--ui-text-muted)" }}>
            แสดง {filteredItems.length} รายการ
          </span>
        </div>
      </section>

      {/* Brand Studio Live Motion B-Roll Showcase */}
      {(modeTab === "all_new" || modeTab === "motion_insert") && !searchQuery.trim() && !bookmarkedOnly ? (
        <MotionThemesShowcaseStrip
          items={initialItems}
          selectedTheme={selectedMotionTheme}
          onSelectTheme={(themeId) => setSelectedMotionTheme(themeId)}
          onOpenAllMotions={() => {
            setSelectedMotionTheme(null);
            setModeTab("motion_insert");
          }}
        />
      ) : null}

      {/* Mobbin-style 9:16 Grid */}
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
            ลองล้างตัวกรองหรือพิมพ์คำค้นสั้นลงเพื่อดูสไตล์ทั้งหมดในคลัง
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="rounded-xl bg-[#8B5CF6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED]"
          >
            แสดงสไตล์ทั้งหมด
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filteredItems.map((item) => (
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
      )}

      <StyleRequestsBoard
        initialRequests={initialRequests}
        authenticated={viewer.authenticated}
      />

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
