"use client";

import { useEffect, useMemo, useState } from "react";
import type { StudioLook } from "@/lib/studio-look";
import { currentStudioLook } from "@/lib/use-studio-look";

export type UpdateCategory = "FEATURE" | "IMPROVEMENT" | "FIX" | "PATCH" | "KNOWN_ISSUE" | "IN_PROGRESS";

export type ProductUpdate = {
  id: string;
  version: string;
  title: string;
  summary: string;
  body: string | null;
  category: UpdateCategory;
  isPinned: boolean;
  targetPath: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  imageUrl: string | null;
  publishedAt: string;
  readAt: string | null;
  unread: boolean;
};

type UpdatesResponse = {
  currentVersion: string;
  unreadCount: number;
  total: number;
  updates: ProductUpdate[];
};

export function formatDate(value: string) {
  return new Date(value).toLocaleDateString("th-TH", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** The news of the product for both looks: asked for once, counted as read once they are shown. `onRead` comes after the server knows. */
export function useUpdates(look: StudioLook, onRead?: () => void) {
  const [data, setData] = useState<UpdatesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | UpdateCategory>("ALL");
  const [query, setQuery] = useState("");
  /** Asked for again after it did not work. */
  const [turn, setTurn] = useState(0);
  /** What the person had not seen before this visit. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    // The page HTML is the old look's: for a person on the new one it is there for a moment and must not ask.
    if (currentStudioLook() !== look) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    fetch("/api/updates", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "โหลดอัปเดตไม่ได้");
        return body as UpdatesResponse;
      })
      .then((body) => {
        if (cancelled) return;
        setData(body);
        if (body.unreadCount > 0) {
          setFresh(new Set(body.updates.filter((update) => update.unread).map((update) => update.id)));
          void fetch("/api/updates", { method: "PATCH", body: JSON.stringify({ all: true }) }).then(() => onRead?.()).catch(() => {});
          setData({
            ...body,
            unreadCount: 0,
            updates: body.updates.map((update) => ({ ...update, unread: false, readAt: update.readAt ?? new Date().toISOString() })),
          });
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one question per visit and per "try again"
  }, [turn]);

  const visibleUpdates = useMemo(() => {
    const updates = data?.updates ?? [];
    const q = query.trim().toLowerCase();
    return updates.filter((update) => {
      if (filter !== "ALL" && update.category !== filter) return false;
      if (!q) return true;
      return [update.version, update.title, update.summary, update.body ?? ""]
        .some((text) => text.toLowerCase().includes(q));
    });
  }, [data?.updates, filter, query]);

  return {
    data, loading, error, filter, setFilter, query, setQuery, fresh, visibleUpdates,
    latestUpdate: data?.updates?.[0] ?? null,
    again: () => setTurn((n) => n + 1),
  };
}
