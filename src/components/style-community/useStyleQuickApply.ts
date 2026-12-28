"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getTelemetrySessionId } from "@/lib/client-telemetry";
import type {
  PublicStyleCommunitySummary,
  PublicStyleCommunityViewerInfo,
} from "@/lib/style-community-contract";

export function useStyleQuickApply(viewer: PublicStyleCommunityViewerInfo, create = false) {
  const router = useRouter();
  const [applyingSlug, setApplyingSlug] = useState<string | null>(null);
  const [lockedItem, setLockedItem] = useState<PublicStyleCommunitySummary | null>(null);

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
        body: JSON.stringify({
          slug: item.slug, telemetrySession: getTelemetrySessionId(),
          ...(create && item.kind === "clip_style" ? { target: "create" } : {}),
        }),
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

  return { applyingSlug, lockedItem, setLockedItem, handleQuickApply };
}
