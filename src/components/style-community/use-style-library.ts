"use client";

/** What the library of styles does: filters, search, saved styles, the AI's choice. Both looks draw from it. */
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { MotionThemeId } from "@/lib/motion-broll-catalog";
import type {
  PublicStyleCommunitySummary,
  PublicStyleCommunityViewerInfo,
  StyleAccessTier,
  StyleContentCategory,
  StylePresentationMode,
  StyleTechniqueTag,
} from "@/lib/style-community-contract";
import type { StyleMatchCandidate } from "@/lib/style-community-matcher";
import type { StudioLook } from "@/lib/studio-look";
import { examplesFor, galleryFor, matchesCollection } from "@/lib/style-showcase";
import { useLookTurn } from "./look-turn";
import { itemMatchesMotionTheme } from "./motion-theme-paint";
import {
  discoverySections,
  matchesLibraryTab,
  startingPoint,
  type LibraryTab,
  type startingLabels,
} from "./style-discovery";
import { useStyleQuickApply } from "./useStyleQuickApply";

export type StyleLibraryFilters = {
  modeTab?: LibraryTab;
  presentationMode?: StylePresentationMode | null;
  technique?: StyleTechniqueTag | null;
  category?: StyleContentCategory | null;
  accessTier?: StyleAccessTier | null;
  search?: string;
};

export function useStyleLibrary({
  initialItems,
  popularSlugs,
  viewer,
  initialFilters,
  look = "classic",
}: {
  initialItems: PublicStyleCommunitySummary[];
  popularSlugs: string[];
  viewer: PublicStyleCommunityViewerInfo;
  initialFilters?: StyleLibraryFilters;
  look?: StudioLook;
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

  const { applyingSlug, lockedItem, setLockedItem, handleQuickApply } = useStyleQuickApply(viewer, look === "poster");
  const [facets, setFacets] = useState<Record<string, string>>({});
  const gallery = galleryFor(initialItems);

  const turn = useLookTurn(look, viewer.authenticated);
  // Mark style-drop announcements as read once a signed-in creator lands on /styles
  useEffect(() => {
    if (!viewer.authenticated || !turn) return;
    fetch("/api/updates", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "styles" }),
    })
      .then((res) => {
        if (res.ok) window.dispatchEvent(new Event("product-updates-read"));
      })
      .catch(() => {});
  }, [turn, viewer.authenticated]);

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

  function typeSearch(text: string) {
    if (!searchQuery.trim() && text.trim()) {
      switchTab("all_new");
      setBeforeSearch(modeTab);
    } else if (!text.trim() && beforeSearch) {
      switchTab(beforeSearch);
    }
    setSearchQuery(text);
  }

  function toggleSavedOnly() {
    if (!viewer.authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent("/styles")}`);
      return;
    }
    if (!bookmarkedOnly) switchTab("all_new");
    setBookmarkedOnly((v) => !v);
  }

  function toggleThemes() {
    setThemesOpen(!themesOpen);
    setSelectedMotionTheme(null);
  }

  function showAllMotions() {
    resetAllFilters();
    setThemesOpen(false);
  }

  function closeMatchResults() {
    setMatchResults(null);
    setProUpgradeSuggestion(null);
  }

  /** The PRO style the AI found to fit better: opens what a locked style shows. */
  function openProSuggestion() {
    const matched = proUpgradeSuggestion && itemBySlug.get(proUpgradeSuggestion.slug);
    if (matched) setLockedItem(matched);
  }

  function showFreeOnly() {
    setAccessTier("FREE");
    setLockedItem(null);
  }

  /** Motion themes belong to the tab of motion scenes, not to a search. */
  const themesOffered = modeTab === "motion_insert" && !searchQuery.trim() && !bookmarkedOnly;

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

  return {
    modeTab,
    presentationMode,
    setPresentationMode,
    technique,
    setTechnique,
    category,
    setCategory,
    accessTier,
    setAccessTier,
    searchQuery,
    typeSearch,
    selectedMotionTheme,
    setSelectedMotionTheme,
    bookmarkedOnly,
    toggleSavedOnly,
    bookmarkedSlugs,
    bookmarkedSet,
    start,
    setStart,
    facets,
    setFacets,
    filtersOpen,
    setFiltersOpen,
    matchOpen,
    setMatchOpen,
    themesOpen,
    themesOffered,
    toggleThemes,
    showAllMotions,
    matchInput,
    setMatchInput,
    matching,
    matchResults,
    closeMatchResults,
    proUpgradeSuggestion,
    openProSuggestion,
    applyingSlug,
    lockedItem,
    setLockedItem,
    handleQuickApply,
    gallery,
    itemBySlug,
    filteredItems,
    activeFilterCount,
    resetAllFilters,
    switchTab,
    handleToggleBookmark,
    handleSmartMatch,
    showFreeOnly,
    sections,
  };
}
