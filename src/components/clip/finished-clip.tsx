"use client";

/** The finished-clip page with its clip behind it: the session of the project, its rows, and the file a press gives. */
import { useMemo } from "react";
import type { ClipSession } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { useClipSession } from "@/app/(dashboard)/video-editor/_v2/use-clip-session";
import { clipRows } from "@/lib/clip-rows";
import { ClipFileStatus } from "./clip-file-status";
import type { GatedClipProps } from "./clip-gate";
import { ClipOpening, ClipPage, usePhone } from "./clip-page";
import { OfferStrip } from "./offer-strip";
import { useClipFile } from "./use-clip-file";

const PARTS = { FileStatus: ClipFileStatus, OfferStrip };

function OpenedClip({ projectId }: { projectId: string }) {
  const clip = useClipSession({ projectId, forClip: true, savePictures: true });
  const { windows, captions, durationMs, presenterSpans, wordLook } = clip;
  const rows = useMemo(
    () => clipRows({ windows, captions, durationMs, presenterSpans, wordLook }),
    [windows, captions, durationMs, presenterSpans, wordLook],
  );
  const session: ClipSession = { ...clip, rows };
  const surface = usePhone() ? "finished_mobile" : "finished_desktop";
  const file = useClipFile({ session, surface });
  return <ClipPage session={session} file={file} surface={surface} parts={PARTS} />;
}

/** The hooks begin when it is known that there is a clip: they read, write and speak of a clip that is finished. */
export function FinishedClip({ projectId, place, onAskAgain }: GatedClipProps) {
  return place === "clip" ? <OpenedClip projectId={projectId} /> : <ClipOpening status={place} onReload={onAskAgain} />;
}
