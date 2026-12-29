"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { startPlayback } from "@/lib/media-playback";
import { TeIcon } from "./icons";
import { press, type NoticesProps } from "./types";
import { useModalDialog } from "./use-modal-dialog";
import "./frame.css";

function formatConflictTime(iso: string | null): string {
  if (!iso) return "ไม่ทราบเวลา";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "ไม่ทราบเวลา";
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** Each notice owns its audio. A late answer cannot turn a paused or replaced notice back on. */
function NoticeAudio({ src, pauseClip }: { src: string; pauseClip: () => void }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const request = useRef<Promise<boolean> | null>(null);
  const [listening, setListening] = useState(false);

  useLayoutEffect(() => {
    const audio = audioRef.current;
    return () => {
      request.current = null;
      audio?.pause();
    };
  }, []);

  const stop = () => {
    request.current = null;
    setListening(false);
  };
  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (request.current) {
      stop();
      audio.pause();
      return;
    }
    pauseClip();
    const pending = startPlayback(audio);
    request.current = pending;
    const started = await pending;
    if (request.current !== pending) return;
    if (started) setListening(true);
    else stop();
  };

  return (
    <>
      <audio
        ref={audioRef}
        src={src}
        preload="none"
        onEnded={stop}
        onPause={(event) => { if (event.currentTarget.paused) stop(); }}
      />
      <button type="button" className="te-notice-btn" aria-pressed={listening} onClick={toggle}>
        <TeIcon name={listening ? "stop" : "play"} />
        <span>{listening ? "หยุดฟัง" : "ฟังเสียง"}</span>
      </button>
    </>
  );
}

export function Notices({ model, phone }: NoticesProps) {
  const firstNotice = model.notices[0] ?? null;
  const advice = !firstNotice ? model.transport.opening.advice : null;
  const stripRef = useRef<HTMLDivElement>(null);
  const [dismissedTurn, setDismissedTurn] = useState<number | null>(null);
  const questionRef = useRef<HTMLDivElement>(null);
  const conflictRef = useRef<HTMLDivElement>(null);
  const questionTitleId = useId();
  const conflictTitleId = useId();

  const shownSaid = model.said && dismissedTurn !== model.said.turn ? model.said : null;

  // Keep `--te-notice-h` on `.te-grid` accurate so the clip uses all free height below the strip.
  useLayoutEffect(() => {
    const strip = stripRef.current;
    const grid = strip?.parentElement;
    if (!strip || !grid || phone) return;
    const sync = () => grid.style.setProperty("--te-notice-h", `${strip.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(strip);
    return () => {
      ro.disconnect();
      grid.style.removeProperty("--te-notice-h");
    };
  }, [firstNotice?.id, advice?.words, phone]);

  // Auto-hide `model.said` after 4 seconds
  useEffect(() => {
    const turn = model.said?.turn;
    if (turn === undefined) return;
    const timer = window.setTimeout(() => setDismissedTurn(turn), 4_000);
    return () => window.clearTimeout(timer);
  }, [model.said]);

  // Trap focus inside conflict (no Escape) or question (Escape = no) and restore on close
  useModalDialog({
    open: Boolean(model.conflict),
    dialogRef: conflictRef,
  });

  useModalDialog({
    open: Boolean(model.question && !model.conflict),
    dialogRef: questionRef,
    onEscape: () => {
      if (model.question && !model.question.busy) model.question.no.run();
    },
  });

  return (
    <>
      {firstNotice ? (
        <div
          ref={stripRef}
          className="te-notice-strip"
          data-notice-id={firstNotice.id}
          data-tone={firstNotice.tone}
          data-phone={phone ? "true" : undefined}
          role={firstNotice.tone === "trouble" ? "alert" : "status"}
        >
          <p className="te-notice-words">{firstNotice.words}</p>
          <div className="te-notice-actions">
            {firstNotice.listen ? (
              <NoticeAudio key={firstNotice.id + ":" + firstNotice.listen} src={firstNotice.listen} pauseClip={model.transport.pause} />
            ) : null}
            {firstNotice.buttons.slice(0, 2).map((btn) => (
              <button
                key={btn.name}
                type="button"
                className="te-notice-btn"
                aria-disabled={!btn.available || undefined}
                onClick={() => press(btn, model.say)}
              >
                {btn.name}
              </button>
            ))}
            {firstNotice.dismiss ? (
              <button
                type="button"
                className="te-ib"
                aria-label="ปิดประกาศ"
                onClick={firstNotice.dismiss}
              >
                <TeIcon name="x" />
              </button>
            ) : null}
          </div>
        </div>
      ) : advice ? (
        <div
          ref={stripRef}
          className="te-notice-strip"
          data-notice-id="opening-advice"
          data-tone="news"
          data-phone={phone ? "true" : undefined}
          role="status"
        >
          <p className="te-notice-words">{advice.words}</p>
          <div className="te-notice-actions">
            <button type="button" className="te-notice-btn" onClick={advice.keep}>
              คงไว้
            </button>
            <button type="button" className="te-notice-btn" onClick={advice.fix}>
              แก้ช็อตแรก
            </button>
          </div>
        </div>
      ) : null}

      <div className="te-toast" role="status" aria-live="polite" hidden={!shownSaid}>
        {shownSaid?.words ?? ""}
      </div>

      {model.conflict ? (
        <div className="te-modal-wrap">
          <div
            ref={conflictRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={conflictTitleId}
            tabIndex={-1}
            className="te-modal"
            data-te-conflict=""
            data-phone={phone ? "true" : undefined}
          >
            <h2 id={conflictTitleId}>พบข้อมูลโปรเจกต์ 2 เวอร์ชัน</h2>
            <p className="te-modal-more">เลือกเวอร์ชันที่ต้องการใช้ต่อ</p>
            <div className="te-conflict-list">
              <div className="te-conflict-row">
                <b>ฉบับในเครื่อง · {model.conflict.mine.name}</b>
                <span>แก้ไขล่าสุด {formatConflictTime(model.conflict.mine.changedAt)}</span>
              </div>
              <div className="te-conflict-row">
                <b>ฉบับบนระบบ · {model.conflict.newest.name}</b>
                <span>แก้ไขล่าสุด {formatConflictTime(model.conflict.newest.changedAt)}</span>
              </div>
            </div>
            {model.conflict.error ? (
              <div className="te-conflict-err" role="alert">
                {model.conflict.error}
              </div>
            ) : null}
            <div className="te-modal-actions">
              {model.conflict.refresh ? (
                <button
                  type="button"
                  className="te-lk"
                  disabled={model.conflict.busy === "refresh"}
                  onClick={model.conflict.refresh}
                >
                  {model.conflict.busy === "refresh" ? "กำลังตรวจสอบ…" : "ตรวจสอบเวอร์ชันล่าสุดอีกครั้ง"}
                </button>
              ) : null}
              <button
                type="button"
                className="te-lk"
                disabled={model.conflict.busy !== null || model.conflict.refresh !== null}
                onClick={model.conflict.keepMine}
              >
                {model.conflict.busy === "mine" ? "กำลังใช้ฉบับในเครื่อง…" : "ใช้ฉบับในเครื่อง"}
              </button>
              <button
                type="button"
                className="te-bt"
                disabled={model.conflict.busy !== null || model.conflict.refresh !== null}
                onClick={model.conflict.takeNewest}
              >
                {model.conflict.busy === "newest" ? "กำลังใช้ฉบับบนระบบ…" : "ใช้ฉบับบนระบบ"}
              </button>
            </div>
          </div>
        </div>
      ) : model.question ? (
        <div
          className="te-modal-wrap"
          onClick={(event) => {
            if (event.target === event.currentTarget && !model.question?.busy) model.question?.no.run();
          }}
        >
          <div
            ref={questionRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={questionTitleId}
            tabIndex={-1}
            className="te-modal"
            data-te-question=""
            data-phone={phone ? "true" : undefined}
          >
            <h2 id={questionTitleId}>{model.question.words}</h2>
            {model.question.more ? <p className="te-modal-more">{model.question.more}</p> : null}
            <div className="te-modal-actions">
              <button
                type="button"
                className="te-lk"
                disabled={model.question.busy}
                onClick={model.question.no.run}
              >
                {model.question.no.name}
              </button>
              <button
                type="button"
                className="te-bt"
                disabled={model.question.busy}
                onClick={model.question.yes.run}
              >
                {model.question.yes.name}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
