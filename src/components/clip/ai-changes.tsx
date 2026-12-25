"use client";

/** What an AI agent changed in the clip: the strip over the rows, the tag on a row, and the way back. */
import { useLayoutEffect, useRef, useState } from "react";
import type { DiscardPendingEditAnswer, DiscardPendingEditRequest } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import "../create/credit-question.css";
import { GoButton } from "../create/kit";
import type { AgentRowsFn, AiChangesProps } from "./clip-props";
import "./timing.css";

export const agentRows: AgentRowsFn = (changes, rows) => new Set(!changes ? [] : rows
  .filter((row) => (row.windowIndex !== null && changes.windows.includes(row.windowIndex))
    || changes.text.some((span) => span.startMs < row.endMs && row.startMs < span.endMs))
  .map((row) => row.index));

export function AiTag() {
  return <b className="ai-tag">AI แก้</b>;
}

/** Why the clip did not go back. */
type Refusal = "elsewhere" | "making" | "failed";
const SENTENCES: Record<Refusal, { bold?: string; rest: string }> = {
  elsewhere: { bold: "คลิปนี้ถูกแก้จากที่อื่น", rest: "โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง" },
  making: { rest: "รอให้เสร็จสักงานก่อน" },
  failed: { rest: "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง" },
};

function Question({ onAgree, onBack }: { onAgree: () => void; onBack: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Closed while it is still on the page: only then the focus goes back to where it was.
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog ref={dialog} className="cr-ask ai-ask" aria-labelledby="ai-ask-words" onCancel={(event) => { event.preventDefault(); onBack(); }}>
      <div className="cr-ask-paper pk-pp">
        <h2 id="ai-ask-words">ซับ ภาพ พาดหัว และเพลงที่ AI แก้จะกลับเป็นแบบก่อนหน้า ซับกับภาพที่คุณแก้เองในคลิปนี้ก็จะหายด้วย</h2>
        <div className="cr-ask-row">
          <GoButton onClick={onAgree}>กลับไปแบบเดิม</GoButton>
          <button type="button" className="pk-lk" onClick={onBack}>ไม่กลับ</button>
        </div>
      </div>
    </dialog>
  );
}

export function AiChanges({ projectId, draftRevision, rowCount, onWentBack, onChangedElsewhere }: AiChangesProps) {
  const [asking, setAsking] = useState(false);
  /** The draft the way back was sent with. Cleared when it was not done. */
  const [sent, setSent] = useState<number | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const waiting = sent === draftRevision;

  const goBack = async () => {
    setAsking(false);
    setRefusal(null);
    setSent(draftRevision);
    let error: string | undefined;
    try {
      const answer = await fetch(`/api/editor-projects/${encodeURIComponent(projectId)}/pending-edit`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: draftRevision } satisfies DiscardPendingEditRequest),
      });
      if (answer.ok) return onWentBack();
      const body = await answer.json() as DiscardPendingEditAnswer;
      error = "error" in body ? body.error : undefined;
    } catch {
      // No answer, or one that cannot be read.
    }
    setSent(null);
    if (error !== "stale_revision") return setRefusal(error === "render_in_flight" ? "making" : "failed");
    setRefusal("elsewhere");
    onChangedElsewhere();
  };

  const said = refusal && SENTENCES[refusal];
  return (
    <section className="ai" aria-label="AI แก้คลิปนี้ไว้">
      <p><b>AI แก้คลิปนี้ไว้{rowCount > 0 && ` ${rowCount} ประโยค`}</b></p>
      <button type="button" className="pk-lk ai-back" aria-disabled={waiting || undefined} onClick={() => { if (!waiting) setAsking(true); }}>
        กลับไปก่อน AI แก้
      </button>
      {/* There before it has something to say, or a screen reader does not notice the words. */}
      <p className="ai-said" role="status">{said && <>{said.bold && <b>{said.bold}</b>} {said.rest}</>}</p>
      {asking && <Question onAgree={() => void goBack()} onBack={() => setAsking(false)} />}
    </section>
  );
}
