"use client";

import { useEffect, useRef, useState } from "react";
import { parseCreateTile } from "@/app/(dashboard)/video-editor/_v2/create-job-body";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { createHeadline, type CreateExampleTile } from "@/lib/create-page";
import { isCatalogTile } from "@/lib/create-catalog";
import { hasPresenter, madeFromScript } from "./retry-clip";

/** What the page tells about the clip itself, from its project. */
export type WaitClip = {
  /** The example it was made like; null = made in the editor, or like the own last clip. */
  tile: CreateExampleTile | null;
  /** Its first words. */
  name: string;
  presenter: boolean;
  /** Create can show its script again. */
  inCreate: boolean;
  /** The clip this project makes now. */
  activeJobId: string | null;
};

const NAMELESS = "คลิปของคุณ";
const UNKNOWN: WaitClip = { tile: null, name: NAMELESS, presenter: false, inCreate: false, activeJobId: null };

function readClip(project: { draft?: Record<string, unknown> | null; activeJobId?: string | null }): WaitClip {
  const draft = project.draft ?? {};
  const tile = parseCreateTile(draft.createTile);
  return {
    tile: tile && tile !== "last" && !isCatalogTile(tile) ? tile : null,
    name: (typeof draft.script === "string" && createHeadline(draft.script)) || NAMELESS,
    presenter: hasPresenter(draft),
    inCreate: Boolean(tile) && madeFromScript(draft),
    activeJobId: project.activeJobId ?? null,
  };
}

/** Asked once. Without an answer it is asked again with the next answer about the clip: `answers` counts those. */
export function useWaitClip(projectId: string | null | undefined, answers: number): WaitClip | null {
  const [clip, setClip] = useState<WaitClip | null>(null);
  const asking = useRef(false);
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!projectId || clip || asking.current) return;
    asking.current = true;
    void (async () => {
      let read: WaitClip | null = null;
      try {
        const response = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(projectId)}`, { cache: "no-store" });
        if (response.ok) read = readClip((await response.json()).project ?? {});
        else if (response.status === 404) read = UNKNOWN;
      } catch {
        // The next answer about the clip brings the next try.
      }
      asking.current = false;
      if (alive.current && read) setClip(read);
    })();
  }, [projectId, answers, clip]);
  // A job without a project: there is nothing to ask.
  return projectId === null ? UNKNOWN : clip;
}
