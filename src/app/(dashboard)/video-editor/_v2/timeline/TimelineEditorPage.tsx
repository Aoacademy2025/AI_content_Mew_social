"use client";

/**
 * The new detailed editor for one clip. Shown by `EditorEntry` instead of the old shell, never beside it.
 *
 * It opens the session, says what is the matter when there is nothing to edit, and hands the clip to `TimelineEditor`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { GoButton } from "@/components/create/kit";
import { clipRows } from "@/lib/clip-rows";
import { useDynamicThaiLoanwords } from "@/lib/use-dynamic-thai-loanwords";
import type { ClipSession } from "../clip-session-types";
import { useClipSession } from "../use-clip-session";
import { ExportBox } from "./ExportBox";
import { CAN } from "./timeline-commands";
import { TimelineEditor, TimelineFrame } from "./TimelineEditor";
import { hasMusic, type TimelineEditorModel, type TimelineEditorPageProps, type TimelineParts } from "./types";
import { useTimelineEditor } from "./use-timeline-editor";
import { useTimelineExport, withPicturesLater } from "./use-timeline-export";

/** A place whose part is not there yet. */
const Empty = () => <div className="te-empty" />;

/** The one list of what the page is made of. A finished part is put in here, one line each. */
export const PARTS: TimelineParts = {
  TopBar: Empty,
  MoreMenu: Empty,
  Notices: Empty,
  CaptionList: Empty,
  ClipStage: Empty,
  MiddleBar: Empty,
  PanelRail: Empty,
  Timeline: Empty,
  panels: { style: Empty, picture: Empty, subtitle: Empty, headline: Empty, logo: Empty, music: Empty },
  ExportBox,
  PhoneEditor: Empty,
};

/** The frame in quiet blocks, in the places where the page will stand. */
function Opening() {
  return (
    <TimelineFrame state="loading">
      <div className="te-grid te-opening" aria-busy="true" data-wide>
        <p className="te-say" role="status">กำลังเปิดคลิป</p>
        <i className="te-top" /><i className="te-list" /><i className="te-clip" /><i className="te-side" /><i className="te-bar" /><i className="te-line" />
      </div>
    </TimelineFrame>
  );
}

function NoClip({ state, title, button, onPress }: { state: "load_failed" | "not_found"; title: string; button: string; onPress: () => void }) {
  return (
    <TimelineFrame state={state}>
      <main className="te-none" role={state === "load_failed" ? "alert" : undefined}>
        <h1>{title}</h1>
        <GoButton icon={state === "load_failed" ? "again" : "clips"} onClick={onPress}>{button}</GoButton>
      </main>
    </TimelineFrame>
  );
}

export function TimelineEditorPage({ projectId, onLeave }: TimelineEditorPageProps) {
  useDynamicThaiLoanwords();
  const router = useRouter();
  const opened = useClipSession({ projectId, forClip: true, savePictures: true, detailed: true });
  const { status, baseJobId, reload, project, editor } = opened;

  const go = useCallback((href: string) => router.push(href), [router]);
  const load = useCallback((href: string) => window.location.assign(href), []);
  const ways = useMemo(() => ({ onLeave, go, load }), [onLeave, go, load]);
  const { model: made, session: shown } = useTimelineEditor({ session: opened, ways });

  // Rows as the preview of the clip pages knows them. A film that does not load is tried once more: only then the clip is gone.
  const { windows, captions, durationMs, presenterSpans, wordLook, player } = shown;
  const rows = useMemo(() => clipRows({ windows, captions, durationMs, presenterSpans, wordLook }), [windows, captions, durationMs, presenterSpans, wordLook]);
  const triedAgain = useRef<string | null>(null);
  const onVideoError = () => {
    const { previewVideoUrl, videoRef } = player;
    if (triedAgain.current === previewVideoUrl) return player.onVideoError();
    triedAgain.current = previewVideoUrl;
    setTimeout(() => videoRef.current?.load(), 800);
  };
  const session: ClipSession = { ...shown, rows, player: { ...player, onVideoError } };

  const { dualTikTokExport, setDualTikTokExport } = editor;
  const music = hasMusic(shown.music);
  const withoutMusicToo = useMemo(
    () => (music ? { ...CAN, on: dualTikTokExport, set: setDualTikTokExport } : null), [music, dualTikTokExport, setDualTikTokExport],
  );
  const { name, headline: { headline }, tailHoldMs } = shown;
  const socialPost = useMemo(
    () => ({ title: name, script: captions.map(({ text }) => text).join("\n"), headline, durationSec: Math.round((durationMs + tailHoldMs) / 1_000) || undefined }),
    [name, captions, headline, durationMs, tailHoldMs],
  );
  const exporting = useTimelineExport({
    session, model: made, withoutMusicToo, socialPost,
    byItself: { wanted: project.autoExportAfterPreview, done: () => project.setAutoExportAfterPreview(false) },
  });
  // The strip for pictures that cannot go in now is closed for this answer, not for the next one.
  const isLater = exporting.state.step === "pictures-later";
  const [closed, setClosed] = useState(false);
  if (closed && !isLater) setClosed(false);
  // The same thing while nothing of it changes: the parts are drawn again only for a change, not for every moment of the film.
  const model = useMemo<TimelineEditorModel>(
    () => ({ ...made, notices: withPicturesLater(made.notices, exporting, closed ? null : () => setClosed(true)), exporting }), [made, exporting, closed],
  );

  // Only the last file is left, or nothing: the old shell has a screen for it. What was not saved yet gets a last chance.
  const saveNow = useRef(opened.saveNow);
  useEffect(() => { saveNow.current = opened.saveNow; });
  useEffect(() => {
    if (status !== "file_only" && status !== "gone") return;
    let here = true;
    const leave = () => { if (here) { here = false; onLeave({ why: status, jobId: baseJobId }); } };
    const late = setTimeout(leave, 4_000);
    void saveNow.current().then(leave, leave);
    return () => { here = false; clearTimeout(late); };
  }, [status, baseJobId, onLeave]);

  if (status === "load_failed") {
    return <NoClip state={status} title="โหลดคลิปไม่สำเร็จ" button="ลองอีกครั้ง" onPress={reload} />;
  }
  if (status === "not_found") {
    return <NoClip state={status} title="ไม่พบคลิปนี้" button="ดูคลิปของฉัน" onPress={() => router.push("/videos")} />;
  }
  if (status === "ready") return <TimelineEditor model={model} session={session} parts={PARTS} />;
  // Two versions of the project are asked about before the clip can be opened.
  return (
    <>
      <Opening />
      {model.conflict && <PARTS.Notices model={model} phone={false} />}
    </>
  );
}
