"use client";

import { useLayoutEffect, useRef } from "react";
import type { CreateReceipt } from "@/lib/create-page";
import "./credit-question.css";
import { GoButton, Lettering } from "./kit";

const number = (value: number) => value.toLocaleString("en-US");

/** The one question before a clip spends credits. Without enough of them it offers what does work. */
export function CreditQuestion({ count, balance, onAgree, onStock, onPlans, onBack }: {
  count: CreateReceipt;
  /** Credits that can be used now. */
  balance: number;
  onAgree: () => void;
  onStock: () => void;
  onPlans: () => void;
  /** Also on Esc. */
  onBack: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Closed while it is still on the page: only then the focus goes back to where it was.
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const { estCredits, estimatedAiImages, overflowMinutes, overflowCredits, totalEstimatedCredits: total } = count.receipt;
  const enough = total <= balance;
  // Stock pictures help only when the pictures are what is too much.
  const stockHelps = estCredits > 0 && overflowCredits <= balance;
  const title = enough ? `คลิปนี้ใช้ ${number(total)} เครดิต` : stockHelps ? "เครดิตไม่พอสำหรับภาพ AI" : "เครดิตไม่พอ";

  return (
    <dialog ref={dialog} className="cr-ask" aria-labelledby="credit-question" onCancel={(event) => { event.preventDefault(); onBack(); }}>
      <div className="cr-ask-paper pk-pp">
        <h2 className="pk-tt red sm" id="credit-question" aria-label={title}><Lettering rows={[title]} /></h2>
        {enough ? (
          <ul>
            {estCredits > 0 && <li>ภาพ AI ประมาณ {estimatedAiImages} ภาพ ใช้ {number(estCredits)} เครดิต</li>}
            {overflowCredits > 0 && <li>นาทีเกินแพ็กเกจ {overflowMinutes} นาที ใช้ {number(overflowCredits)} เครดิต</li>}
            <li>ทำเสร็จแล้วจะเหลือ {number(balance - total)} เครดิต</li>
          </ul>
        ) : (
          <ul><li>ต้องใช้ {number(total)} เหลือ {number(balance)}</li></ul>
        )}
        <div className="cr-ask-row">
          {enough
            ? <GoButton onClick={onAgree}>สร้างเลย</GoButton>
            : stockHelps
              ? <GoButton onClick={onStock}>ใช้ภาพสต็อกแทน</GoButton>
              : <GoButton icon="plus" onClick={onPlans}>ดูแพ็กเกจ</GoButton>}
          {enough && estCredits > 0 && overflowCredits === 0 && (
            <button type="button" className="pk-lk" onClick={onStock}>ใช้ภาพสต็อกแทน ไม่ใช้เครดิต</button>
          )}
          {!enough && stockHelps
            ? <button type="button" className="pk-lk" onClick={onPlans}>ดูแพ็กเกจ</button>
            : <button type="button" className="pk-lk" onClick={onBack}>กลับไปแก้</button>}
        </div>
      </div>
    </dialog>
  );
}
