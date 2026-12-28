"use client";

/** The board of wished-for styles: vote for one, or send your own. */
import Link from "next/link";
import { KitIcon } from "@/components/create/kit";
import type { PublicStyleRequestSummary, StyleCommunityKind } from "@/lib/style-community-contract";
import { useStyleRequests } from "../use-style-requests";
import { detailHref } from "./parts";
import { WISH_KINDS } from "./words";

const STATUS: Partial<Record<PublicStyleRequestSummary["status"], string>> = {
  in_progress: "ทีมกำลังทำ",
  published: "เปิดให้ใช้แล้ว",
};

export function Wishes({ requests: initial, authenticated }: { authenticated: boolean; requests: PublicStyleRequestSummary[] }) {
  const board = useStyleRequests(initial, authenticated);
  const { requests, formOpen, votingId, submitting } = board;
  return (
    <section id="style-requests" className="st-wishes" aria-labelledby="st-wishes-title">
      <div className="st-sec-head">
        <h2 id="st-wishes-title">อยากได้สไตล์แบบไหน</h2>
        <button type="button" className="pk-b2" aria-expanded={formOpen} aria-controls="st-wish-form" onClick={board.toggleForm}>
          <KitIcon name={formOpen ? "x" : "plus"} />{formOpen ? "ปิดฟอร์มขอสไตล์" : "ขอสไตล์ใหม่"}
        </button>
      </div>
      <p className="st-soft">สไตล์ที่คนโหวตเยอะ ทีมงานหยิบมาทำก่อน คนที่โหวตได้รับแจ้งเมื่อพร้อมใช้</p>
      <form id="st-wish-form" className="st-wish-form" hidden={!formOpen} onSubmit={board.handleSubmit}>
        <label>
          <span>ชื่อหรือแนวสไตล์ที่อยากได้</span>
          <input className="st-in" type="text" maxLength={120} aria-required="true" placeholder="เช่น สารคดี 3 มิติ เล่าเรื่องแบบมืดขรึม"
            value={board.title} onChange={(event) => board.setTitle(event.target.value)} />
        </label>
        <label>
          <span>ชนิด</span>
          <select className="st-in" value={board.desiredKind} onChange={(event) => board.setDesiredKind(event.target.value as StyleCommunityKind)}>
            {Object.entries(WISH_KINDS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </label>
        <label>
          <span>อยากให้ภาพเป็นแบบไหน</span>
          <textarea className="st-in" rows={3} maxLength={600} placeholder="เช่น ซับเด้งสีทอง เปลี่ยนภาพทุก 2.5 วินาที มีกราฟแท่งเปรียบเทียบ"
            value={board.description} onChange={(event) => board.setDescription(event.target.value)} />
        </label>
        <label>
          <span>ลิงก์คลิปตัวอย่าง (ถ้ามี)</span>
          <input className="st-in" type="url" placeholder="https://..." aria-describedby="st-wish-link"
            value={board.referenceUrl} onChange={(event) => board.setReferenceUrl(event.target.value)} />
          <small id="st-wish-link">เห็นเฉพาะทีมงาน ไม่แสดงให้คนอื่นเห็น</small>
        </label>
        <button type="submit" className="pk-b2" disabled={submitting}>{submitting ? "กำลังส่ง" : "ส่งคำขอ"}</button>
      </form>
      {requests.length === 0 ? <p>ยังไม่มีใครขอสไตล์ คุณขอเป็นคนแรกได้เลย</p> : (
        <ul className="st-wish-list">
          {requests.map((wish) => {
            const closed = wish.status === "published" || wish.status === "declined";
            return (
              <li key={wish.id}>
                <button
                  type="button"
                  className="st-vote"
                  aria-pressed={wish.votedByMe}
                  aria-label={`โหวตให้ ${wish.title} ตอนนี้ ${wish.voteCount} โหวต`}
                  disabled={closed || votingId === wish.id}
                  onClick={() => void board.handleVote(wish)}
                >
                  <KitIcon name={wish.votedByMe ? "ok" : "up"} />{wish.voteCount}
                </button>
                <div>
                  <h3>{wish.title}</h3>
                  {wish.description && <p>{wish.description}</p>}
                  <p className="st-soft">{STATUS[wish.status] ?? "รอโหวต"} · {WISH_KINDS[wish.desiredKind]} · เสนอโดย {wish.authorDisplayName}</p>
                  {wish.fulfilledStyle && (
                    <Link className="pk-lk" href={detailHref(wish.fulfilledStyle)}>
                      เปิดสไตล์ {wish.fulfilledStyle.thaiTitle}{wish.fulfilledStyle.accessTier === "PRO" ? " (Pro)" : ""}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
