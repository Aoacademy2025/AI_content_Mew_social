"use client";

/** The edit page of one clip, with its session, its steps back, its file and its parts. */
import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import type { ClipSession } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { useClipSession } from "@/app/(dashboard)/video-editor/_v2/use-clip-session";
import { useMedia } from "@/components/create/use-calm";
import { clipRows } from "@/lib/clip-rows";
import { agentRows, AiChanges, AiTag } from "./ai-changes";
import { ClipFileStatus } from "./clip-file-status";
import { startMsOf } from "./clip-href";
import { ClipName } from "./clip-name";
import { ClipPlayer } from "./clip-player";
import type { EditPageProps } from "./clip-props";
import { EditPage } from "./edit-page";
import { OfferStrip } from "./offer-strip";
import { PicturePicker } from "./picture-picker";
import { TimingStrip } from "./timing-strip";
import { headlineTool } from "./tools/headline-tool";
import { logoTool } from "./tools/logo-tool";
import { musicTool } from "./tools/music-tool";
import { subtitleTool } from "./tools/subtitle-tool";
import { useClipFile } from "./use-clip-file";
import { useClipHistory } from "./use-clip-history";
import { useGivePictures } from "./use-row-picture";

export const PARTS: EditPageProps["parts"] = {
  Player: ClipPlayer, Name: ClipName, FileStatus: ClipFileStatus, OfferStrip, PicturePicker,
  subtitle: subtitleTool, headline: headlineTool, logo: logoTool, music: musicTool,
  TimingStrip, AiChanges, AiTag, agentRows,
};

/** Mounted once per project: the gate keys it. */
export function EditClip({ projectId }: { projectId: string }) {
  const clip = useClipSession({ projectId, forClip: true, savePictures: true });
  const { windows, captions, durationMs, presenterSpans, wordLook } = clip;
  const rows = useMemo(() => clipRows({ windows, captions, durationMs, presenterSpans, wordLook }), [windows, captions, durationMs, presenterSpans, wordLook]);
  const session: ClipSession = { ...clip, rows };
  const history = useClipHistory(session);
  const surface = useMedia("(max-width: 760px)") ? "edit_mobile" : "edit_desktop";
  const file = useClipFile({ session, surface });
  const { accountId, baseJobId, setAiPictureLeft } = clip;
  useGivePictures({ accountId, projectId, baseJobId, windows, setPicture: history.edits.setPicture, setAiPictureLeft });
  const startMs = startMsOf(useSearchParams().get("t"));
  const wentBack = () => { history.startAgain(); session.reload(); };
  return (
    <EditPage session={session} history={history} file={file} surface={surface} startMs={startMs} parts={PARTS} onWentBack={wentBack} />
  );
}
