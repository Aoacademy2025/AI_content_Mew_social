"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Archive,
  CheckCircle2,
  ExternalLink,
  Flame,
  Layers,
  Loader2,
  Megaphone,
  Plus,
  Save,
  Sparkles,
  ThumbsUp,
} from "lucide-react";
import type {
  AdminStyleBatchSummary,
  AdminStyleCommunityItemRow,
  AdminStyleRequestSummary,
  StyleAccessTier,
  StyleCommunityStatus,
  StyleRequestStatus,
} from "@/lib/style-community-contract";
import { cn } from "@/lib/utils";

type OverviewData = {
  stats: {
    totalItems: number;
    publishedCount: number;
    draftCount: number;
    archivedCount: number;
    freePublishedCount: number;
    proPublishedCount: number;
    freeRatioPct: number;
    draftBatchCount: number;
    pendingRequestCount: number;
  };
  batches: AdminStyleBatchSummary[];
  items: AdminStyleCommunityItemRow[];
  requests: AdminStyleRequestSummary[];
};

type AdminTabKey = "drafts" | "requests" | "catalog";

export default function AdminStylesPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AdminTabKey>("drafts");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);

  const [newBatchSlug, setNewBatchSlug] = useState("");
  const [newBatchTitle, setNewBatchTitle] = useState("");
  const [newBatchTagline, setNewBatchTagline] = useState("");
  const [creatingBatch, setCreatingBatch] = useState(false);

  const [requestEdits, setRequestEdits] = useState<
    Record<string, { status: StyleRequestStatus; fulfilledItemId: string }>
  >({});

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/styles", { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || body?.error || "โหลดข้อมูลไม่สำเร็จ");
      const overview = body as OverviewData;
      setData(overview);
      const nextReqEdits: Record<string, { status: StyleRequestStatus; fulfilledItemId: string }> = {};
      for (const r of overview.requests) {
        nextReqEdits[r.id] = {
          status: r.status,
          fulfilledItemId: r.fulfilledItemId ?? "",
        };
      }
      setRequestEdits(nextReqEdits);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "โหลดข้อมูลคลังสไตล์ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleCreateBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!newBatchSlug.trim() || !newBatchTitle.trim()) {
      toast.error("ระบุรหัส batchSlug และชื่อชุดสไตล์");
      return;
    }
    setCreatingBatch(true);
    try {
      const res = await fetch("/api/admin/styles/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: newBatchSlug.trim(),
          title: newBatchTitle.trim(),
          tagline: newBatchTagline.trim() || null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message || "สร้าง Style Batch ไม่สำเร็จ");
        return;
      }
      setNewBatchSlug("");
      setNewBatchTitle("");
      setNewBatchTagline("");
      toast.success("บันทึก Style Batch (draft) แล้ว");
      await loadOverview();
    } catch {
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setCreatingBatch(false);
    }
  }

  async function handlePublishBatch(batchId: string) {
    setSavingId(batchId);
    try {
      const res = await fetch("/api/admin/styles/batches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "publish",
          batchId,
          announceToMembers: true,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message || "เผยแพร่ Style Batch ไม่สำเร็จ");
        return;
      }
      toast.success(
        `เผยแพร่ ${body.totalItemsInBatch ?? 0} สไตล์แล้ว` +
          (body.announced ? ` และแจ้งเตือนสมาชิก ${body.notifiedUsersCount ?? 0} คนแล้ว` : ""),
      );
      await loadOverview();
    } catch {
      toast.error("เกิดข้อผิดพลาดระหว่างเผยแพร่ชุดสไตล์");
    } finally {
      setSavingId(null);
    }
  }

  async function handlePatchItem(
    itemId: string,
    patch: Partial<{
      accessTier: StyleAccessTier;
      status: StyleCommunityStatus;
      featured: boolean;
      sortOrder: number;
      batchId: string | null;
    }>,
  ) {
    setSavingId(itemId);
    try {
      const res = await fetch(`/api/admin/styles/items/${encodeURIComponent(itemId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message || "อัปเดตสไตล์ไม่สำเร็จ");
        return;
      }
      toast.success("บันทึกสไตล์แล้ว");
      await loadOverview();
    } catch {
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setSavingId(null);
    }
  }

  async function handleModerateRequest(requestId: string) {
    const draftEdit = requestEdits[requestId];
    if (!draftEdit) return;
    setSavingId(requestId);
    try {
      const res = await fetch(`/api/admin/styles/requests/${encodeURIComponent(requestId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: draftEdit.status,
          fulfilledItemId: draftEdit.fulfilledItemId || null,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body?.message || "อัปเดตคำขอไม่สำเร็จ");
        return;
      }
      toast.success(
        body.notifiedVoterCount > 0
          ? `อัปเดตคำขอและแจ้งเตือนผู้โหวต ${body.notifiedVoterCount} คนแล้ว`
          : "บันทึกคำขอสไตล์แล้ว",
      );
      await loadOverview();
    } catch {
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setSavingId(null);
    }
  }

  const draftItems = useMemo(
    () => (data?.items ?? []).filter((item) => item.status === "draft"),
    [data],
  );
  const publishedItems = useMemo(
    () => (data?.items ?? []).filter((item) => item.status === "published"),
    [data],
  );
  const filteredCatalogItems = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      if (!q) return true;
      return (
        item.slug.toLowerCase().includes(q)
        || item.thaiTitle.toLowerCase().includes(q)
        || item.tagline.toLowerCase().includes(q)
      );
    });
  }, [catalogSearch, data]);

  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="relative z-10 mx-auto max-w-7xl space-y-6 px-4 pb-14 pt-4 md:px-6 md:pt-6">
        {/* Header + Metrics (Operations only, zero money metrics) */}
        <header className="flex flex-col gap-4 border-b pb-5 lg:flex-row lg:items-end lg:justify-between" style={{ borderColor: "var(--ui-divider)" }}>
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#8B5CF6]/35 bg-[#8B5CF6]/10 px-3 py-1 text-xs font-semibold text-[#C4B5FD]">
              <Layers className="h-3.5 w-3.5" />
              จัดการคลังสไตล์ตัดต่อ · Batch Review & Moderation
            </div>
            <h1
              className="text-2xl font-bold"
              style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}
            >
              คลังสไตล์ตัดต่อ (Admin)
            </h1>
            <p className="text-xs sm:text-sm" style={{ color: "var(--ui-text-secondary)" }}>
              ตรวจ Style Draft จากทีมและตัวแทน @aoacademy.co กดเผยแพร่เป็นชุดพร้อมแจ้งเตือนสมาชิก และปิดงานคำขอสไตล์จากผู้โหวต
            </p>
          </div>

          <Link
            href="/styles"
            className="inline-flex h-9 items-center gap-1.5 self-start rounded-xl border px-3.5 text-xs font-semibold text-[#C4B5FD] hover:bg-white/5"
            style={{ borderColor: "var(--ui-card-border)" }}
          >
            ดูหน้าสาธารณะ (/styles)
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </header>

        {loading && !data ? (
          <div className="flex items-center justify-center py-20 text-sm" style={{ color: "var(--ui-text-muted)" }}>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            กำลังโหลดข้อมูลคลังสไตล์...
          </div>
        ) : data ? (
          <>
            {/* Status Cards */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {[
                { label: "เผยแพร่แล้ว", value: data.stats.publishedCount },
                { label: "Style Drafts", value: data.stats.draftCount },
                { label: "สัดส่วน FREE (เป้า 20-25%)", value: `${data.stats.freeRatioPct}% (${data.stats.freePublishedCount})` },
                { label: "ชุดรออนุมัติ", value: data.stats.draftBatchCount },
                { label: "คำขอรอดำเนินการ", value: data.stats.pendingRequestCount },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border p-3.5"
                  style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
                >
                  <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{stat.label}</p>
                  <p className="mt-1 text-lg font-bold" style={{ color: "var(--ui-text-primary)" }}>
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            {/* Section Tabs */}
            <div
              className="inline-flex flex-wrap gap-1.5 rounded-xl border p-1"
              style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
            >
              {(
                [
                  { id: "drafts", label: `ชุดอัปเดต & Drafts (${data.stats.draftCount})` },
                  { id: "requests", label: `คำขอสไตล์ & โหวต (${data.requests.length})` },
                  { id: "catalog", label: `แค็ตตาล็อกทั้งหมด (${data.stats.totalItems})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors",
                    tab === t.id ? "bg-[#8B5CF6] text-white" : "hover:bg-white/5",
                  )}
                  style={tab !== t.id ? { color: "var(--ui-text-secondary)" } : undefined}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === "drafts" ? (
              <div className="space-y-6">
                {/* Create StyleBatch */}
                <form
                  onSubmit={handleCreateBatch}
                  className="grid grid-cols-1 gap-3 rounded-2xl border p-4 sm:grid-cols-4 sm:items-end"
                  style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
                >
                  <div>
                    <label className="mb-1 block text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                      รหัส Batch (slug)
                    </label>
                    <input
                      type="text"
                      value={newBatchSlug}
                      onChange={(e) => setNewBatchSlug(e.target.value)}
                      placeholder="batch-2026-12-w2"
                      className="h-9 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                      style={{
                        background: "var(--ui-input-bg)",
                        borderColor: "var(--ui-card-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                      ชื่อ Style Batch
                    </label>
                    <input
                      type="text"
                      value={newBatchTitle}
                      onChange={(e) => setNewBatchTitle(e.target.value)}
                      placeholder="ชุดสารคดี 3D ประวัติศาสตร์"
                      className="h-9 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                      style={{
                        background: "var(--ui-input-bg)",
                        borderColor: "var(--ui-card-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                      คำโปรยประกาศอัปเดต
                    </label>
                    <input
                      type="text"
                      value={newBatchTagline}
                      onChange={(e) => setNewBatchTagline(e.target.value)}
                      placeholder="เน้นเล่าเรื่องพร้อมกราฟิก 3D"
                      className="h-9 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                      style={{
                        background: "var(--ui-input-bg)",
                        borderColor: "var(--ui-card-border)",
                        color: "var(--ui-text-primary)",
                      }}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={creatingBatch}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    สร้างชุด Draft
                  </button>
                </form>

                {/* Batches List + 1-Click Publish */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {data.batches.map((batch) => (
                    <div
                      key={batch.id}
                      className="flex flex-col justify-between gap-3 rounded-2xl border p-4"
                      style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-mono text-[#C4B5FD]">{batch.slug}</span>
                          <span
                            className={cn(
                              "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                              batch.status === "published"
                                ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                                : "border-amber-400/35 bg-amber-500/15 text-amber-200",
                            )}
                          >
                            {batch.status === "published" ? "เผยแพร่แล้ว" : "Draft"}
                          </span>
                        </div>
                        <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>
                          {batch.title}
                        </p>
                        {batch.tagline ? (
                          <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                            {batch.tagline}
                          </p>
                        ) : null}
                        <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                          ทั้งหมด {batch.itemCount} รายการ · Draft {batch.draftItemCount} · Published {batch.publishedItemCount}
                          {batch.announcedAt ? " · แจ้งเตือนสมาชิกแล้ว" : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={savingId === batch.id || batch.itemCount === 0 || (batch.status === "published" && batch.draftItemCount === 0 && Boolean(batch.announcedAt))}
                          onClick={() => void handlePublishBatch(batch.id)}
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-3.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-45"
                        >
                          {savingId === batch.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Megaphone className="h-3.5 w-3.5" />
                          )}
                          {batch.announcedAt && batch.draftItemCount === 0
                            ? "เผยแพร่และประกาศแล้ว"
                            : "เผยแพร่ทั้งชุด + แจ้งเตือนสมาชิก"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Draft Items Review */}
                <div className="space-y-3">
                  <h2 className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>
                    รายการ Style Drafts ที่รอตรวจ ({draftItems.length})
                  </h2>
                  {draftItems.length === 0 ? (
                    <div
                      className="rounded-xl border border-dashed py-10 text-center text-xs"
                      style={{ borderColor: "var(--ui-card-border)", color: "var(--ui-text-muted)" }}
                    >
                      ยังไม่มี Style Draft ค้างตรวจในตอนนี้ — ตัวแทน @aoacademy.co สามารถส่ง draft ใหม่ผ่าน MCP `upsert_style_draft` ได้ทันที
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {draftItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row"
                          style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
                        >
                          <div className="aspect-[9/16] w-28 shrink-0 overflow-hidden rounded-xl bg-black/60">
                            {item.previewVideoUrl ? (
                              <video
                                src={item.previewVideoUrl}
                                poster={item.previewPosterUrl ?? undefined}
                                muted
                                loop
                                controls
                                playsInline
                                className="h-full w-full object-cover"
                              />
                            ) : item.previewPosterUrl ? (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img src={item.previewPosterUrl} alt={item.thaiTitle} className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full items-center justify-center p-2 text-center text-[10px] text-white/60">
                                ยังไม่มีคลิปตัวอย่าง
                              </div>
                            )}
                          </div>

                          <div className="min-w-0 flex-1 space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>
                                  {item.thaiTitle}
                                </p>
                                <p className="text-[11px] font-mono text-[#C4B5FD]">
                                  {item.slug} · {item.kind}
                                </p>
                              </div>
                              <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold">
                                {item.accessTier}
                              </span>
                            </div>

                            <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                              {item.tagline}
                            </p>

                            {item.teamAuthoringMeta?.internalRefUrl || item.teamAuthoringMeta?.internalRefNotes ? (
                              <div className="space-y-1 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-[11px] text-amber-100">
                                {item.teamAuthoringMeta.internalRefUrl ? (
                                  <a
                                    href={item.teamAuthoringMeta.internalRefUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-semibold underline"
                                  >
                                    เปิดลิงก์ Reference ภายในทีม
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                ) : null}
                                {item.teamAuthoringMeta.internalRefNotes ? (
                                  <p className="opacity-90">{item.teamAuthoringMeta.internalRefNotes}</p>
                                ) : null}
                              </div>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                disabled={savingId === item.id || item.hasExternalProviderCost}
                                onClick={() =>
                                  void handlePatchItem(item.id, {
                                    accessTier: item.accessTier === "FREE" ? "PRO" : "FREE",
                                  })
                                }
                                className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold hover:bg-white/5 disabled:opacity-45"
                                style={{ borderColor: "var(--ui-card-border)" }}
                              >
                                สลับเป็น {item.accessTier === "FREE" ? "PRO" : "FREE"}
                              </button>

                              <button
                                type="button"
                                disabled={savingId === item.id}
                                onClick={() =>
                                  void handlePatchItem(item.id, { featured: !item.featured })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold hover:bg-white/5"
                                style={{ borderColor: "var(--ui-card-border)" }}
                              >
                                <Flame className={cn("h-3 w-3", item.featured && "text-amber-300")} />
                                {item.featured ? "แนะนำอยู่" : "ปักแนะนำ"}
                              </button>

                              <button
                                type="button"
                                disabled={savingId === item.id}
                                onClick={() => void handlePatchItem(item.id, { status: "published" })}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#8B5CF6] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#7C3AED]"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                เผยแพร่รายการนี้
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {tab === "requests" ? (
              <div className="space-y-3">
                {data.requests.length === 0 ? (
                  <div
                    className="rounded-xl border border-dashed py-12 text-center text-xs"
                    style={{ borderColor: "var(--ui-card-border)", color: "var(--ui-text-muted)" }}
                  >
                    ยังไม่มีคำขอสไตล์จากสมาชิก
                  </div>
                ) : (
                  data.requests.map((reqItem) => {
                    const editState = requestEdits[reqItem.id] ?? {
                      status: reqItem.status,
                      fulfilledItemId: reqItem.fulfilledItemId ?? "",
                    };
                    return (
                      <div
                        key={reqItem.id}
                        className="flex flex-col gap-4 rounded-2xl border p-4 lg:flex-row lg:items-center lg:justify-between"
                        style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 rounded-md bg-[#8B5CF6]/20 px-2 py-0.5 font-bold text-[#DDD6FE]">
                              <ThumbsUp className="h-3 w-3" />
                              {reqItem.voteCount} โหวต
                            </span>
                            <span style={{ color: "var(--ui-text-muted)" }}>
                              {reqItem.desiredKind} · {reqItem.authorName || reqItem.authorEmail || "สมาชิก"}
                            </span>
                            {reqItem.votersNotifiedAt ? (
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                                <Sparkles className="h-3 w-3" />
                                แจ้งเตือนผู้โหวตแล้ว
                              </span>
                            ) : null}
                          </div>

                          <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>
                            {reqItem.title}
                          </p>
                          {reqItem.description ? (
                            <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                              {reqItem.description}
                            </p>
                          ) : null}
                          {reqItem.referenceUrl ? (
                            <a
                              href={reqItem.referenceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-amber-300 hover:underline"
                            >
                              ลิงก์ตัวอย่างที่ผู้ใช้แนบ (admin only)
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={editState.status}
                            onChange={(e) =>
                              setRequestEdits((prev) => ({
                                ...prev,
                                [reqItem.id]: {
                                  ...editState,
                                  status: e.target.value as StyleRequestStatus,
                                },
                              }))
                            }
                            className="h-9 rounded-lg border px-2.5 text-xs outline-none focus:border-[#8B5CF6]"
                            style={{
                              background: "var(--ui-input-bg)",
                              borderColor: "var(--ui-card-border)",
                              color: "var(--ui-text-primary)",
                            }}
                          >
                            <option value="pending">รอพิจารณา (pending)</option>
                            <option value="in_progress">ทีมกำลังทำ (in_progress)</option>
                            <option value="published">สร้างแล้ว + แจ้งเตือนผู้โหวต (published)</option>
                            <option value="declined">ปฏิเสธ (declined)</option>
                          </select>

                          <select
                            value={editState.fulfilledItemId}
                            onChange={(e) =>
                              setRequestEdits((prev) => ({
                                ...prev,
                                [reqItem.id]: {
                                  ...editState,
                                  fulfilledItemId: e.target.value,
                                },
                              }))
                            }
                            className="h-9 max-w-[240px] rounded-lg border px-2.5 text-xs outline-none focus:border-[#8B5CF6]"
                            style={{
                              background: "var(--ui-input-bg)",
                              borderColor: "var(--ui-card-border)",
                              color: "var(--ui-text-primary)",
                            }}
                          >
                            <option value="">-- ผูกสไตล์ที่เผยแพร่แล้ว --</option>
                            {publishedItems.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.thaiTitle} ({p.accessTier})
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            disabled={savingId === reqItem.id}
                            onClick={() => void handleModerateRequest(reqItem.id)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-3.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
                          >
                            {savingId === reqItem.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Save className="h-3.5 w-3.5" />
                            )}
                            บันทึกคำขอ
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : null}

            {tab === "catalog" ? (
              <div className="space-y-4">
                <input
                  type="search"
                  value={catalogSearch}
                  onChange={(e) => setCatalogSearch(e.target.value)}
                  placeholder="ค้นหาสไตล์ตาม slug หรือชื่อไทย..."
                  className="h-9 w-full max-w-sm rounded-xl border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                  style={{
                    background: "var(--ui-input-bg)",
                    borderColor: "var(--ui-card-border)",
                    color: "var(--ui-text-primary)",
                  }}
                />

                <div className="space-y-2.5">
                  {filteredCatalogItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                      style={{ background: "var(--ui-card-bg)", borderColor: "var(--ui-card-border)" }}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>
                            {item.thaiTitle}
                          </span>
                          <span className="text-[11px] font-mono text-[#C4B5FD]">{item.slug}</span>
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
                            {item.status}
                          </span>
                        </div>
                        <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                          นำไปใช้ {item.usageCount} คลิป · บันทึก {item.bookmarkCount} ครั้ง · ลำดับ {item.sortOrder} · {item.batchTitle || "ไม่มี batch"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={savingId === item.id || item.hasExternalProviderCost}
                          onClick={() =>
                            void handlePatchItem(item.id, {
                              accessTier: item.accessTier === "FREE" ? "PRO" : "FREE",
                            })
                          }
                          className={cn(
                            "rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:opacity-45",
                            item.accessTier === "FREE"
                              ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                              : "border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#DDD6FE]",
                          )}
                        >
                          {item.accessTier}
                        </button>

                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() =>
                            void handlePatchItem(item.id, { featured: !item.featured })
                          }
                          className="rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-white/5"
                          style={{ borderColor: "var(--ui-card-border)" }}
                        >
                          {item.featured ? "แนะนำ ★" : "ทั่วไป"}
                        </button>

                        <button
                          type="button"
                          disabled={savingId === item.id}
                          onClick={() =>
                            void handlePatchItem(item.id, {
                              status: item.status === "archived" ? "published" : "archived",
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold hover:bg-white/5"
                          style={{ borderColor: "var(--ui-card-border)" }}
                        >
                          <Archive className="h-3 w-3" />
                          {item.status === "archived" ? "นำกลับมาใช้" : "เก็บถาวร"}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
