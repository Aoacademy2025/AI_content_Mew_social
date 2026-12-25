"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef } from "react";
import type { AiPictureRight } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import "../create/credit-question.css";
import { GoButton, Lettering } from "../create/kit";
import "./picture-picker.css";

/** Why the server does not make one: too few credits, or the free pictures of a trial are used up (its own sentence). */
export type AiPictureStop = { kind: "credits"; need: number; balance: number } | { kind: "allowance"; words: string };

/** The server's sentence to a trial without pictures left (`src/lib/video-hero-image.server.ts`), before it is asked. */
export const ALLOWANCE_USED = "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อหรือเปลี่ยนไปใช้ Stock ฟรี";
const number = (value: number) => value.toLocaleString("en-US");

/** What is known before the server is asked. Null: nothing is in the way. */
function stopOf({ price, balance, allowanceLeft }: AiPictureRight): AiPictureStop | null {
  if (allowanceLeft !== null) return allowanceLeft > 0 ? null : { kind: "allowance", words: ALLOWANCE_USED };
  return balance !== null && balance < price ? { kind: "credits", need: price, balance } : null;
}

/** The question before every new AI picture. Nothing is asked of the server before "สร้างเลย". */
export function AiPictureQuestion({ right, stop: said, onAgree, onBack }: {
  right: AiPictureRight;
  /** What the server said after "สร้างเลย". */
  stop: AiPictureStop | null;
  onAgree: () => void;
  /** Also on Esc. */
  onBack: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  // Closed while it is still on the page: only then the focus goes back to where it was.
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  const { price, balance, allowanceLeft } = right;
  const stop = said ?? stopOf(right);
  const rows = stop?.kind === "credits" ? ["เครดิตไม่พอ"]
    : allowanceLeft !== null ? ["ใช้ภาพ AI 1 ภาพ", `จากที่เหลือ ${number(allowanceLeft)} ภาพ`]
    : [`สร้างภาพใหม่ใช้ ${number(price)} เครดิต`];

  return (
    <dialog ref={dialog} className="cr-ask pic-ask" aria-labelledby="ai-picture-question" onCancel={(event) => { event.preventDefault(); onBack(); }}>
      <div className="cr-ask-paper pk-pp">
        {stop?.kind === "allowance"
          ? <h2 className="pic-ask-used" id="ai-picture-question">{stop.words}</h2>
          : <h2 className="pk-tt red sm" id="ai-picture-question" aria-label={rows.join(" ")}><Lettering rows={rows} /></h2>}
        {stop?.kind === "credits" && <ul><li>ต้องใช้ {number(stop.need)} เหลือ {number(stop.balance)}</li></ul>}
        {!stop && allowanceLeft === null && balance !== null && <ul><li>ทำเสร็จแล้วจะเหลือ {number(balance - price)} เครดิต</li></ul>}
        <div className="cr-ask-row">
          {stop
            ? <GoButton icon="plus" onClick={() => router.push("/pricing")}>ดูแพ็กเกจ</GoButton>
            : <GoButton onClick={onAgree}>สร้างเลย</GoButton>}
          <button type="button" className="pk-lk" onClick={onBack}>{stop ? "กลับไปแก้" : "ไม่ใช้"}</button>
        </div>
      </div>
    </dialog>
  );
}
