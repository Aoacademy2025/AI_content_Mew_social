"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { OfferStrip } from "@/components/clip/offer-strip";
import { GrantStrip } from "@/components/create/grant-strip";
import { allowanceText } from "@/components/layout/poster/poster-account";
import { fetchMe } from "@/lib/use-me";
import { TeIcon } from "./icons";
import { press, type ExportBoxProps, type TimelineExportState } from "./types";
import { useModalDialog } from "./use-modal-dialog";
import "./frame.css";
import "./export.css";

function Free() {
  const [left, setLeft] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    void fetchMe().then((me) => { if (here && me?.minuteQuota) setLeft(allowanceText(me)); }).catch(() => {});
    return () => { here = false; };
  }, []);
  return (
    <div className="te-file-row te-file-free">
      {left && <>
        <svg className="te-ic" viewBox="0 0 24 24" aria-hidden="true">
          <path className="te-ic-plate" fillRule="evenodd" d="M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18m0 3a6 6 0 1 0 0 12 6 6 0 1 0 0-12" />
          <path fillRule="evenodd" d="M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18m0 3a6 6 0 1 0 0 12 6 6 0 1 0 0-12M11 7h2.5v4.5l3 2-1.5 2L11 13z" />
        </svg>
        {left}
      </>}
      <span>ส่งออกซ้ำฟรี</span>
    </div>
  );
}

function Ready({ model, state }: Pick<ExportBoxProps, "model"> & { state: Extract<TimelineExportState, { step: "ready" }> }) {
  const { links, say, exporting: { expiringGrant } } = model;
  return (
    <>
      <button type="button" className="te-file-main" onClick={state.again}>
        <span>ดาวน์โหลดอีกครั้ง<TeIcon name="down" /></span>
      </button>
      {state.tiktokSound && <button type="button" className="te-file-row" onClick={state.tiktokSound}>
        <TeIcon name="music" />ไฟล์สำหรับใส่เสียงใน TikTok
      </button>}
      {state.changeOrder && <button type="button" className="te-file-row" onClick={state.changeOrder}>
        <TeIcon name="pen" />เปลี่ยนตัวเลือกส่งออก
      </button>}
      {state.schedulePost && <button type="button" className="te-file-row" onClick={state.schedulePost}>
        <TeIcon name="bell" />ตั้งเวลาโพสต์
      </button>}
      <button type="button" className="te-file-row" onClick={() => links.go("/videos")}><TeIcon name="clips" />ดูในคลิปของฉัน</button>
      <button type="button" className="te-file-row" aria-disabled={!state.followUp.available || undefined} onClick={() => press(state.followUp, say)}>
        <TeIcon name="chevRight" />ทำตอนต่อไป
      </button>
      <button type="button" className="te-file-row" aria-disabled={!links.newProject.available || undefined} onClick={() => press(links.newProject, say)}>
        <TeIcon name="plus" />ทำคลิปใหม่
      </button>
      {expiringGrant && <GrantStrip grant={expiringGrant} />}
    </>
  );
}

function Order({ model, phone }: ExportBoxProps) {
  const { exporting: { hasMusic, withoutMusicToo: extra, state, start, close }, say } = model;
  const busy = state.step === "making" || state.step === "pictures";
  const retry = state.step === "failed" || state.step === "pictures-later";
  if (state.step === "empty-caption") return (
    <>
      <p className="te-file-note" role="alert">มีซับที่ยังว่างอยู่</p>
      <button type="button" className="te-file-main" onClick={() => {
        model.select({ row: "captions", id: state.cardId });
        close();
      }}><span>แก้ซับ<TeIcon name="pen" /></span></button>
    </>
  );

  return (
    <>
      <div className="te-file-row">
        <TeIcon name="ok" />{hasMusic ? "ไฟล์ปกติ มีเพลง" : "ไฟล์ปกติ ไม่มีเพลง"}
        {!phone && <span className="te-file-repeat">ส่งออกซ้ำฟรี</span>}
      </div>
      {hasMusic && extra && (
        <button type="button" className="te-file-row" role="switch" aria-checked={extra.on}
          aria-disabled={busy || !extra.available || undefined}
          onClick={() => {
            if (!busy) {
              if (extra.available) extra.set(!extra.on);
              else say(extra.reason);
            }
          }}>
          <TeIcon name="music" />คลิปแถมไม่มีเพลง สำหรับ TikTok
          <span className="te-file-switch" aria-hidden="true">{extra.on ? "เปิด" : "ปิด"}</span>
        </button>
      )}
      {phone && <Free />}
      {state.step === "ask" && state.note && <p role="status" className="te-file-note">{state.note}</p>}
      {state.step === "pictures" && <p role="status" className="te-file-note">กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที</p>}
      {retry && <p className="te-file-note" role="alert">{state.words}</p>}
      {state.step === "failed" && state.plans && <button type="button" className="te-file-row" onClick={() => model.links.go("/pricing")}>
        <TeIcon name="star" />ดูแพ็กเกจ
      </button>}
      {state.step === "failed" && state.signIn && <Link className="te-file-row" href="/login">เข้าสู่ระบบ</Link>}
      <button type="button" className="te-file-main" aria-disabled={!start.available || undefined}
        onClick={() => press(start, say)}>
        <span aria-live="polite">
          {state.step === "pictures" ? "กำลังใส่ภาพ…"
            : state.step === "making" ? state.percent === null ? "กำลังส่งออก…" : `กำลังส่งออก ${state.percent}%`
              : retry ? "ลองอีกครั้ง" : "เริ่มส่งออก"}
          {!busy && <TeIcon name="down" />}
        </span>
      </button>
    </>
  );
}

export function ExportBox({ model, phone }: ExportBoxProps) {
  const { isOpen, close, state, handedOver } = model.exporting;
  const dialogRef = useRef<HTMLDivElement>(null);
  const title = useId();
  const visible = isOpen && !model.conflict && !model.question;
  const ready = state.step === "ready";
  useModalDialog({
    open: visible, dialogRef, onEscape: close,
    fallbackFocus: () => document.querySelector<HTMLElement>(".te-ph-go, .te-go"),
  });
  // Both the order button and the offer's own dismiss button can disappear while focused.
  useEffect(() => {
    const box = dialogRef.current;
    if (!visible || !box) return;
    const focus = new MutationObserver(() => {
      if (box.isConnected && !box.closest("[hidden]") && document.activeElement === document.body) {
        box.querySelector<HTMLElement>(".te-file-main")?.focus();
      }
    });
    focus.observe(box, { childList: true, subtree: true });
    return () => focus.disconnect();
  }, [visible]);
  // Keep the same offer mounted across closing and reopening. Count it only when it can actually be seen.
  const [offered, setOffered] = useState(false);
  if (visible && ready && handedOver && !offered) setOffered(true);
  if (!visible && !offered) return null;
  return (
    <div className={phone ? "te-file-sheet" : "te-file-wrap"} hidden={!visible}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="te-file" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} data-export={state.step}>
        <div className="te-file-heading">
          <h2 id={title} aria-live="polite">{!ready ? "ไฟล์ที่จะได้" : handedOver ? "เริ่มดาวน์โหลดแล้ว" : "ไฟล์พร้อมแล้ว"}</h2>
          <button type="button" className="te-ib" aria-label="ปิด" onClick={close}><TeIcon name="x" /></button>
        </div>
        {ready ? <Ready model={model} state={state} /> : <Order model={model} phone={phone} />}
        {offered && <div hidden={!ready}><OfferStrip page="edit" /></div>}
      </div>
    </div>
  );
}
