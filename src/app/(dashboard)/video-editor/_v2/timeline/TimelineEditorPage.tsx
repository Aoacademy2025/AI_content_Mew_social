"use client";

/**
 * The new detailed editor for one clip. Shown by `EditorEntry` instead of the old shell, never beside it.
 *
 * It opens the session, says what is the matter when there is nothing to edit, and hands the clip to `TimelineEditor`.
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { GoButton } from "@/components/create/kit";
import { useDynamicThaiLoanwords } from "@/lib/use-dynamic-thai-loanwords";
import { useClipSession } from "../use-clip-session";
import { TimelineFrame } from "./TimelineEditor";
import type { TimelineEditorPageProps, TimelineParts } from "./types";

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
  ExportBox: Empty,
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
  const session = useClipSession({ projectId, forClip: true, savePictures: true });
  const { status, baseJobId, reload } = session;

  // Only the last file is left, or nothing: the old shell has a screen for it.
  useEffect(() => {
    if (status === "file_only" || status === "gone") onLeave({ why: status, jobId: baseJobId });
  }, [status, baseJobId, onLeave]);

  if (status === "load_failed") {
    return <NoClip state={status} title="โหลดคลิปไม่สำเร็จ" button="ลองอีกครั้ง" onPress={reload} />;
  }
  if (status === "not_found") {
    return <NoClip state={status} title="ไม่พบคลิปนี้" button="ดูคลิปของฉัน" onPress={() => router.push("/videos")} />;
  }
  // A clip that is ready stands here until task 3 of the plan makes the model of it: `<TimelineEditor model session parts={PARTS} />`.
  return <Opening />;
}
