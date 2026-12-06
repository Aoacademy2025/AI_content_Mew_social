"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowRight,
  CheckCircle2,
  ChevronUp,
  Clock,
  Loader2,
  Plus,
  Sparkles,
} from "lucide-react";
import type {
  PublicStyleRequestSummary,
  StyleCommunityKind,
} from "@/lib/style-community-contract";
import { kindLabel } from "@/components/style-community/style-community-labels";
import { cn } from "@/lib/utils";

function requestStatusLabel(status: PublicStyleRequestSummary["status"]) {
  switch (status) {
    case "in_progress":
      return {
        label: "ทีมกำลังทำ",
        cls: "border-[#8B5CF6]/40 bg-[#8B5CF6]/15 text-[#DDD6FE]",
      };
    case "published":
      return {
        label: "เปิดให้ใช้แล้ว",
        cls: "border-emerald-400/35 bg-emerald-500/15 text-emerald-300",
      };
    default:
      return {
        label: "รอโหวต",
        cls: "border-white/15 bg-white/5 text-white/75",
      };
  }
}

export function StyleRequestsBoard({
  initialRequests,
  authenticated,
}: {
  initialRequests: PublicStyleRequestSummary[];
  authenticated: boolean;
}) {
  const router = useRouter();
  const [requests, setRequests] = useState<PublicStyleRequestSummary[]>(initialRequests);
  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [votingId, setVotingId] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [desiredKind, setDesiredKind] = useState<StyleCommunityKind>("clip_style");
  const [description, setDescription] = useState("");
  const [referenceUrl, setReferenceUrl] = useState("");

  async function handleVote(reqItem: PublicStyleRequestSummary) {
    if (!authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent("/styles#style-requests")}`);
      return;
    }
    if (reqItem.status === "published" || reqItem.status === "declined" || votingId) return;

    setVotingId(reqItem.id);
    try {
      const res = await fetch(`/api/style-community/requests/${encodeURIComponent(reqItem.id)}/vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voted: !reqItem.votedByMe }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        router.push(`/login?redirect_url=${encodeURIComponent("/styles#style-requests")}`);
        return;
      }
      if (!res.ok) {
        toast.error(data?.message || "โหวตไม่สำเร็จ");
        return;
      }
      setRequests((prev) =>
        prev.map((entry) =>
          entry.id === reqItem.id
            ? { ...entry, votedByMe: Boolean(data.voted), voteCount: Number(data.voteCount ?? entry.voteCount) }
            : entry,
        ),
      );
    } catch {
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setVotingId(null);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent("/styles#style-requests")}`);
      return;
    }
    if (title.trim().length < 3) {
      toast.error("กรุณาตั้งชื่อสไตล์อย่างน้อย 3 ตัวอักษร");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/style-community/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          desiredKind,
          description: description.trim() || null,
          referenceUrl: referenceUrl.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        router.push(`/login?redirect_url=${encodeURIComponent("/styles#style-requests")}`);
        return;
      }
      if (!res.ok || !data?.request) {
        toast.error(data?.message || "ส่งคำขอสไตล์ไม่สำเร็จ");
        return;
      }

      setRequests((prev) => [data.request as PublicStyleRequestSummary, ...prev]);
      setTitle("");
      setDescription("");
      setReferenceUrl("");
      setFormOpen(false);
      toast.success("ส่งคำขอสไตล์แล้ว! เมื่อทีมสร้างเสร็จระบบจะแจ้งเตือนให้ทราบทันที");
    } catch {
      toast.error("เกิดข้อผิดพลาดระหว่างส่งคำขอ");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      id="style-requests"
      className="space-y-4 rounded-2xl border p-5"
      style={{
        background: "var(--ui-card-bg)",
        borderColor: "var(--ui-card-border)",
      }}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            className="text-lg font-bold"
            style={{
              fontFamily: "var(--font-kanit), Kanit, sans-serif",
              color: "var(--ui-text-primary)",
            }}
          >
            อยากได้สไตล์ตัดต่อแบบไหน? เสนอ & โหวตได้ที่นี่
          </h2>
          <p className="text-xs" style={{ color: "var(--ui-text-secondary)" }}>
            สไตล์ที่มียอดโหวตสูงจะถูกทีม HERO คัดมาแกะสูตรให้ — และผู้โหวตทุกคนจะได้รับแจ้งเตือนทันทีเมื่อพร้อมใช้
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (!authenticated) {
              router.push(`/login?redirect_url=${encodeURIComponent("/styles#style-requests")}`);
              return;
            }
            setFormOpen((v) => !v);
          }}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#7C3AED]"
        >
          <Plus className="h-3.5 w-3.5" />
          {formOpen ? "ปิดฟอร์มขอสไตล์" : "ขอสไตล์ใหม่"}
        </button>
      </div>

      {formOpen ? (
        <form
          onSubmit={handleSubmit}
          className="space-y-3 rounded-xl border p-4"
          style={{
            background: "var(--ui-input-bg)",
            borderColor: "var(--ui-card-border)",
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>
                ชื่อหรือแนวสไตล์ที่อยากได้ *
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
                placeholder="เช่น สไตล์สารคดี AI 3 มิติเล่าเรื่องแบบมืดขรึม"
                className="h-9 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                style={{
                  background: "var(--ui-card-bg)",
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-primary)",
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>
                ประเภท
              </label>
              <select
                value={desiredKind}
                onChange={(e) => setDesiredKind(e.target.value as StyleCommunityKind)}
                className="h-9 w-full rounded-lg border px-2.5 text-xs outline-none focus:border-[#8B5CF6]"
                style={{
                  background: "var(--ui-card-bg)",
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-primary)",
                }}
              >
                <option value="clip_style">สไตล์ทั้งคลิป (Clip Style)</option>
                <option value="motion_insert">โมชัน & อินเสิร์ตแยกชิ้น</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>
                รายละเอียด / จังหวะภาพที่อยากให้มี
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={600}
                placeholder="เช่น อยากได้ซับเด้งสีทอง ตัดฉากทุก 2.5 วิ มีอินเสิร์ตกราฟแท่งเปรียบเทียบ"
                className="w-full rounded-lg border px-3 py-2 text-xs outline-none focus:border-[#8B5CF6]"
                style={{
                  background: "var(--ui-card-bg)",
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-primary)",
                }}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>
                ลิงก์คลิปตัวอย่างอ้างอิง (ถ้ามี — ส่งให้ทีมเห็นเท่านั้น)
              </label>
              <input
                type="url"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                placeholder="https://..."
                className="h-9 w-full rounded-lg border px-3 text-xs outline-none focus:border-[#8B5CF6]"
                style={{
                  background: "var(--ui-card-bg)",
                  borderColor: "var(--ui-card-border)",
                  color: "var(--ui-text-primary)",
                }}
              />
              <p className="mt-1 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                ลิงก์นี้ถูกเก็บเป็นความลับให้ทีม HERO ดูเท่านั้น จะไม่แสดงบนหน้าสาธารณะ
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              ส่งคำขอเข้ากระดานโหวต
            </button>
          </div>
        </form>
      ) : null}

      {requests.length === 0 ? (
        <div
          className="rounded-xl border border-dashed py-8 text-center text-xs"
          style={{ borderColor: "var(--ui-card-border)", color: "var(--ui-text-muted)" }}
        >
          ยังไม่มีคำขอสไตล์ — เป็นคนแรกที่เสนอสไตล์ใหม่ให้ทีมได้เลย!
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {requests.map((reqItem) => {
            const statusMeta = requestStatusLabel(reqItem.status);
            const isClosed = reqItem.status === "published" || reqItem.status === "declined";
            return (
              <div
                key={reqItem.id}
                className="flex items-start gap-3 rounded-xl border p-3.5"
                style={{
                  background: "var(--ui-input-bg)",
                  borderColor: "var(--ui-card-border)",
                }}
              >
                <button
                  type="button"
                  disabled={isClosed || votingId === reqItem.id}
                  onClick={() => void handleVote(reqItem)}
                  className={cn(
                    "flex w-12 shrink-0 flex-col items-center justify-center rounded-xl border py-1.5 text-xs font-bold transition-colors",
                    reqItem.votedByMe
                      ? "border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#DDD6FE]"
                      : "hover:bg-white/5",
                    isClosed && "cursor-default opacity-75",
                  )}
                  style={!reqItem.votedByMe ? { borderColor: "var(--ui-card-border)", color: "var(--ui-text-secondary)" } : undefined}
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>{reqItem.voteCount}</span>
                </button>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cn("rounded-md border px-2 py-0.5 text-[10px] font-semibold", statusMeta.cls)}>
                      {statusMeta.label}
                    </span>
                    <span className="text-[10px]" style={{ color: "var(--ui-text-muted)" }}>
                      {kindLabel(reqItem.desiredKind)} · เสนอโดย {reqItem.authorDisplayName}
                    </span>
                  </div>

                  <p className="text-sm font-semibold leading-snug" style={{ color: "var(--ui-text-primary)" }}>
                    {reqItem.title}
                  </p>

                  {reqItem.description ? (
                    <p className="line-clamp-2 text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                      {reqItem.description}
                    </p>
                  ) : null}

                  {reqItem.fulfilledStyle ? (
                    <Link
                      href={`/styles/${encodeURIComponent(reqItem.fulfilledStyle.slug)}`}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-300 hover:underline"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      สร้างแล้ว: {reqItem.fulfilledStyle.thaiTitle} ({reqItem.fulfilledStyle.accessTier})
                      <ArrowRight className="h-3 w-3" />
                    </Link>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                      <Clock className="h-3 w-3" />
                      กดโหวตเพื่อดันคิวนี้ให้ทีมแกะสไตล์ก่อน
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
