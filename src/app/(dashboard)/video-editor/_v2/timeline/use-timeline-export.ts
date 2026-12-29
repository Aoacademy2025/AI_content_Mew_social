"use client";

/**
 * Making the file, as far as the page needs it to be whole: the press, its answer, and the job of the file. What the
 * export box says and does beyond that (task 7: the file goes to the browser by itself, a page opened again, the offer
 * for a first clip) is not here yet. What it gives stays the same thing while nothing of it changes, as the model does.
 */
import { useCallback, useInsertionEffect, useMemo, useRef, useState } from "react";
import type { ClipExportResult } from "../clip-session-types";
import { CAN } from "./timeline-commands";
import { PICTURES_LATER, type TimelineExport, type TimelineExportInput, type TimelineExportState, type TimelineNotice, type UseTimelineExport } from "./types";

function download(url: string, name: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
}

const FAILED = "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ";
const CHANGED: TimelineExportState = { step: "ask", note: "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย" };
type Refused = Extract<ClipExportResult, { ok: false }>;

function refusedState({ code, message, captionIndex }: Refused, { model, session }: TimelineExportInput): TimelineExportState {
  switch (code) {
    case "pictures_later": return { step: "pictures-later", words: PICTURES_LATER };
    case "empty_row": {
      const { cards } = model.rows.captions;
      const card = cards[captionIndex ?? -1] ?? cards.find(({ empty }) => empty);
      return card ? { step: "empty-caption", cardId: card.id } : { step: "ask", note: null };
    }
    case "stale_revision": return { step: "ask", note: "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง" };
    case "pictures_stopped": return CHANGED;
    default: return { step: "failed", words: message ?? (session.offline ? "ไม่มีเน็ต ลองอีกครั้งเมื่อเน็ตกลับมา" : FAILED), plans: code === "forbidden" };
  }
}

export const useTimelineExport: UseTimelineExport = (input) => {
  const { session, model, withoutMusicToo } = input;
  const now = useRef(input);
  useInsertionEffect(() => { now.current = input; });
  const [isOpen, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  /** `changes`: what the person had changed by then. After another change it says nothing of the clip any more. */
  const [answer, setAnswer] = useState<{ given: { jobId: string } | TimelineExportState; changes: number } | null>(null);
  // Also another way from picture to picture, and a picture the clip has not taken yet.
  const waits = (session.editor?.pendingBrollEditCount ?? 0) > 0 || session.windows.some(({ edit }) => edit);
  const { latestFile, puttingPicturesIn, changes: changesNow, name, expiringGrant } = session;
  // A refusal is over when nothing waits any more, whichever way that came about, any other when something was changed.
  // It does not come back when that is undone. That something was changed stays true.
  if (answer && "step" in answer.given && answer.given !== CHANGED
    && (answer.given.step === "pictures-later" ? !waits : answer.changes !== changesNow)) setAnswer(null);

  const state = useMemo((): TimelineExportState => {
    if (puttingPicturesIn) return { step: "pictures" };
    if (asking) return waits ? { step: "pictures" } : { step: "making", percent: null };
    if (!answer) return { step: "ask", note: null };
    const { given, changes } = answer;
    if ("step" in given) return given;
    if (latestFile?.jobId !== given.jobId || latestFile.state === "making") {
      return { step: "making", percent: latestFile?.jobId === given.jobId ? latestFile.percent : null };
    }
    if (latestFile.state === "failed" || !latestFile.videoUrl) {
      return { step: "failed", words: latestFile.message ?? FAILED, plans: latestFile.errorCode === "duration_exceeded" };
    }
    if (changes !== changesNow) return CHANGED;
    const { videoUrl } = latestFile;
    return {
      step: "ready", again: () => download(videoUrl, `${name || "clip"}.mp4`), tiktokSound: null, schedulePost: null,
      followUp: { available: false, reason: "ยังทำตอนต่อไปจากหน้านี้ไม่ได้", run: () => {} }, keptUntil: latestFile.expiresAt,
    };
  }, [answer, asking, changesNow, latestFile, name, puttingPicturesIn, waits]);
  const isMaking = state.step === "making" || state.step === "pictures";

  const open = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const start = useCallback(async () => {
    if (isMaking) return;
    const { session } = now.current;
    setOpen(true);
    setAnswer(null);
    setAsking(true);
    const { changes } = session;
    const result = await session.exportNow({ picturesConfirmed: true })
      .catch((): ClipExportResult => ({ ok: false, code: "failed", message: null }));
    setAsking(false);
    const given = result.ok ? { jobId: result.jobId } : refusedState(result, now.current);
    if ("step" in given && given.step === "empty-caption") now.current.model.select({ row: "captions", id: given.cardId });
    setAnswer({ given, changes });
  }, [isMaking]);

  const { isOn } = model.music;
  return useMemo(() => ({
    isOpen, open, close, state, hasMusic: isOn, withoutMusicToo,
    start: { ...(isMaking ? { available: false, reason: "กำลังทำไฟล์อยู่" } : CAN), run: () => { void start(); } },
    handedOver: false, expiringGrant,
  }), [close, expiringGrant, isMaking, isOn, isOpen, open, start, state, withoutMusicToo]);
};

const OVER_IT = ["save-failed", "offline"];
/** The strip for pictures that cannot go in now: while the box is closed on that state. */
export function withPicturesLater(notices: TimelineNotice[], { isOpen, state, open, start }: TimelineExport, closed: (() => void) | null): TimelineNotice[] {
  if (isOpen || state.step !== "pictures-later" || !closed) return notices;
  const later: TimelineNotice = {
    id: "pictures-later", tone: "trouble", words: state.words, dismiss: closed,
    buttons: [{ name: "ลองอีกครั้ง", ...CAN, run: () => { open(); start.run(); } }],
  };
  const place = notices.findLastIndex(({ id }) => OVER_IT.includes(id)) + 1;
  return [...notices.slice(0, place), later, ...notices.slice(place)];
}
