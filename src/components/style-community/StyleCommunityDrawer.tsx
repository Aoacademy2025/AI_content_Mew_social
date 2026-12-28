"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Layers, Loader2, Search, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type {
  PublicStyleCommunityDetail,
  PublicStyleCommunitySummary,
  StyleAccessTier,
} from "@/lib/style-community-contract";
import { MODE_TAB_OPTIONS } from "@/components/style-community/style-community-labels";
import { StyleCommunityCard } from "@/components/style-community/StyleCommunityCard";
import { StyleLockedPreviewModal } from "@/components/style-community/StyleLockedPreviewModal";
import { cn } from "@/lib/utils";

type DrawerModeTab = "all_new" | "clip_style" | "motion_insert";

export function StyleCommunityDrawer({
  open,
  onClose,
  initialModeTab = "all_new",
  windowSwapMode = false,
  targetWindowLabel,
  projectId,
  onBeforeProjectApply,
  onProjectApplied,
  onSelectMotionInsert,
}: {
  open: boolean;
  onClose: () => void;
  initialModeTab?: DrawerModeTab;
  windowSwapMode?: boolean;
  targetWindowLabel?: string;
  projectId?: string | null;
  onBeforeProjectApply?: () => Promise<boolean>;
  onProjectApplied?: () => Promise<boolean>;
  onSelectMotionInsert?: (detail: PublicStyleCommunityDetail) => void;
}) {
  const [items, setItems] = useState<PublicStyleCommunitySummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [modeTab, setModeTab] = useState<DrawerModeTab>(
    windowSwapMode ? "motion_insert" : initialModeTab,
  );
  const [accessTier, setAccessTier] = useState<StyleAccessTier | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [applyingSlug, setApplyingSlug] = useState<string | null>(null);
  const [lockedItem, setLockedItem] = useState<PublicStyleCommunitySummary | null>(null);

  useEffect(() => {
    if (!open) return;
    setModeTab(windowSwapMode ? "motion_insert" : initialModeTab);
  }, [initialModeTab, open, windowSwapMode]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    fetch("/api/style-community?modeTab=all_new", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        setItems(Array.isArray(data?.items) ? data.items : []);
      })
      .catch(() => {
        if (!cancelled) toast.error("โหลดคลังสไตล์ตัดต่อไม่สำเร็จ");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (windowSwapMode && item.subKind !== "motion_broll") return false;
      if (!windowSwapMode) {
        if (modeTab === "clip_style" && item.kind !== "clip_style") return false;
        if (modeTab === "motion_insert" && item.kind !== "motion_insert") return false;
      }
      if (accessTier !== "all" && item.accessTier !== accessTier) return false;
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
    });
  }, [accessTier, items, modeTab, searchQuery, windowSwapMode]);

  async function handleSelectCard(item: PublicStyleCommunitySummary) {
    if (item.access && !item.access.canApply) {
      setLockedItem(item);
      return;
    }

    setApplyingSlug(item.slug);
    try {
      if (windowSwapMode && onSelectMotionInsert) {
        const res = await fetch(
          `/api/style-community/items/${encodeURIComponent(item.slug)}`,
          { cache: "no-store" },
        );
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.item) {
          toast.error("โหลดข้อมูลฉากโมชันไม่สำเร็จ");
          return;
        }
        onSelectMotionInsert(data.item as PublicStyleCommunityDetail);
        onClose();
        return;
      }

      if (onBeforeProjectApply && !await onBeforeProjectApply()) {
        toast.error("ยังบันทึกการแก้ไขล่าสุดไม่ได้ กรุณาลองอีกครั้ง");
        return;
      }
      const res = await fetch("/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: item.slug,
          projectId: projectId ?? null,
          replaceScriptWithStarter: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 403) {
        setLockedItem(item);
        return;
      }
      if (!res.ok) {
        toast.error(data?.message || "ไม่สามารถนำสไตล์ไปใช้กับโปรเจกต์นี้ได้");
        return;
      }
      if (onProjectApplied && !await onProjectApplied()) {
        toast.error("บันทึกสไตล์แล้ว กรุณาเปิดโปรเจกต์อีกครั้งเพื่อดูผล");
        return;
      }
      toast.success(`นำสไตล์ "${item.thaiTitle}" มาใช้กับโปรเจกต์แล้ว`);
      onClose();
    } catch {
      toast.error("เชื่อมต่อคลังสไตล์ไม่สำเร็จ");
    } finally {
      setApplyingSlug(null);
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <DialogContent
          className="left-auto right-0 top-0 h-screen max-h-screen w-full max-w-2xl translate-x-0 translate-y-0 rounded-none border-l p-0 sm:rounded-none"
          style={{
            background: "var(--ui-card-bg)",
            borderColor: "var(--ui-card-border)",
            color: "var(--ui-text-primary)",
          }}
        >
          <div className="flex h-full flex-col overflow-hidden">
            <DialogHeader className="border-b px-5 py-4 pr-12" style={{ borderColor: "var(--ui-divider)" }}>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#C4B5FD]">
                <Layers className="h-3.5 w-3.5" />
                คลังสไตล์ตัดต่อ
              </div>
              <DialogTitle
                className="text-left text-lg"
                style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
              >
                {windowSwapMode
                  ? `เลือกฉาก Motion 60fps สำหรับช่วงที่ ${targetWindowLabel ?? ""}`
                  : "เลือกสไตล์ตัดต่อหรือโมชันอินเสิร์ตให้โปรเจกต์นี้"}
              </DialogTitle>
              <DialogDescription className="text-left text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                {windowSwapMode
                  ? "เปลี่ยนเฉพาะช่วง B-roll ที่เลือกโดยไม่กระทบสคริปต์และช่วงอื่นในไทม์ไลน์"
                  : "เปลี่ยนสไตล์โดยคงสคริปต์เดิมไว้ การ์ดโมชันจะลงเฉพาะช่วงแรก หากไม่มีคำพูดจะข้ามการ์ด"}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 border-b px-5 py-3" style={{ borderColor: "var(--ui-divider)" }}>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: "var(--ui-text-muted)" }}
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ค้นหาสไตล์..."
                    className="h-9 w-full rounded-xl border pl-8 pr-3 text-xs outline-none focus:border-[#8B5CF6]"
                    style={{
                      background: "var(--ui-input-bg)",
                      borderColor: "var(--ui-card-border)",
                      color: "var(--ui-text-primary)",
                    }}
                  />
                </div>
                {(["all", "FREE", "PRO"] as const).map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setAccessTier(tier)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors",
                      accessTier === tier
                        ? "border-[#8B5CF6] bg-[#8B5CF6]/15 text-[#DDD6FE]"
                        : "hover:bg-white/5",
                    )}
                    style={
                      accessTier !== tier
                        ? {
                            borderColor: "var(--ui-card-border)",
                            color: "var(--ui-text-secondary)",
                          }
                        : undefined
                    }
                  >
                    {tier === "all" ? "ทั้งหมด" : tier}
                  </button>
                ))}
              </div>

              {!windowSwapMode ? (
                <div className="flex flex-wrap gap-1.5">
                  {MODE_TAB_OPTIONS.map((tab) => (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => setModeTab(tab.value)}
                      className={cn(
                        "rounded-lg px-3 py-1 text-xs font-medium transition-colors",
                        modeTab === tab.value
                          ? "bg-[#8B5CF6] text-white"
                          : "hover:bg-white/5",
                      )}
                      style={modeTab !== tab.value ? { color: "var(--ui-text-secondary)" } : undefined}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                  <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" />
                  กำลังโหลดสไตล์คัดสรร...
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                  <Sparkles className="h-5 w-5 text-[#C4B5FD]" />
                  <p>ไม่พบสไตล์ที่ตรงกับคำค้นในหมวดนี้</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3">
                  {filteredItems.map((item) => (
                    <StyleCommunityCard
                      key={item.slug}
                      item={item}
                      compact
                      busy={applyingSlug === item.slug}
                      onQuickApply={(selected) => void handleSelectCard(selected)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <StyleLockedPreviewModal
        item={lockedItem}
        open={Boolean(lockedItem)}
        onClose={() => setLockedItem(null)}
        onFilterFreeOnly={() => {
          setAccessTier("FREE");
          setLockedItem(null);
        }}
      />
    </>
  );
}
