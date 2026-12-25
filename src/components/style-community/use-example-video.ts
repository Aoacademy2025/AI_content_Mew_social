"use client";

/** A HERO example that plays: counted once, when it really plays. Both looks draw from it. */
import { useRef, useState } from "react";
import { trackEvent } from "@/lib/client-telemetry";

export function useExampleVideo(slug: string, example: string | undefined, surface: "detail" | "showcase") {
  const counted = useRef(false);
  const [failed, setFailed] = useState(false);
  return {
    failed,
    retry: () => setFailed(false),
    videoEvents: {
      onPlaying: () => {
        if (counted.current) return;
        counted.current = true;
        trackEvent("style_preview_played", {
          properties: { slug, example: example ?? "original", surface },
        });
      },
      onError: () => setFailed(true),
    },
  };
}
