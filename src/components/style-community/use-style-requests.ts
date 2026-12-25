"use client";

/** The board of wished-for styles: vote and send a wish. Both looks draw from it. */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { PublicStyleRequestSummary, StyleCommunityKind } from "@/lib/style-community-contract";

export function useStyleRequests(initialRequests: PublicStyleRequestSummary[], authenticated: boolean) {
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

  function toggleForm() {
    if (!authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent("/styles#style-requests")}`);
      return;
    }
    setFormOpen((v) => !v);
  }

  return {
    requests,
    formOpen,
    toggleForm,
    submitting,
    votingId,
    title,
    setTitle,
    desiredKind,
    setDesiredKind,
    description,
    setDescription,
    referenceUrl,
    setReferenceUrl,
    handleVote,
    handleSubmit,
  };
}
