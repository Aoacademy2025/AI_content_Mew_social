"use client";

/** The clips made with HERO AI: which one is on, and its style put to use. Both looks draw from it. */
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PublicStyleCommunitySummary, PublicStyleCommunityViewerInfo } from "@/lib/style-community-contract";
import { galleryFor } from "@/lib/style-showcase";
import { useStyleQuickApply } from "./useStyleQuickApply";

export function useStyleShowcase(
  items: PublicStyleCommunitySummary[],
  viewer: PublicStyleCommunityViewerInfo,
  initialId?: string,
  create = false,
) {
  const entries = galleryFor(items);
  const [selected, setSelected] = useState(initialId);
  const index = Math.max(
    0,
    entries.findIndex((e) => e.example.id === selected),
  );
  const apply = useStyleQuickApply(viewer, create);
  const stage = useRef<HTMLDivElement>(null);

  function choose(next: number) {
    const id = entries[(next + entries.length) % entries.length].example.id;
    // Keep play inside the user's click so mobile browsers allow sound.
    flushSync(() => setSelected(id));
    void stage.current
      ?.querySelector("video")
      ?.play()
      .catch(() => {
        // Native controls remain available when autoplay is blocked.
      });
    window.history.replaceState(null, "", `/styles/showcase?example=${id}`);
    stage.current?.scrollIntoView({ block: "start" });
  }

  return { entries, index, stage, choose, ...apply };
}
