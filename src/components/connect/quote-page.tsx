"use client";

/** The price of an order from a chat, in the new look: `/mcp/confirm/<quote>`. What it says and sends is what the old page says and sends. */
import { useEffect, useRef, type ReactNode } from "react";
import { createFonts } from "@/components/create/create-font";
import { GoButton, Lettering } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import type { PrepareVideoJobInput } from "@/lib/mcp/create-video-input";
import type { VideoQuoteView } from "@/lib/mcp/video-quote";
import type { QuoteExecution } from "@/lib/mcp/video-quote.server";
import { cn } from "@/lib/utils";
import { ConnectIcon } from "./bits";
import { thaiMoment } from "./panes";
import { useQuoteDecision } from "./quote-decision";
import "./connect.css";

const PICTURES: Record<VideoQuoteView["source"], string> = {
  stock: "ภาพจากคลัง",
  "hero-ai-image": "ภาพ AI ของ HERO",
  automix: "ภาพจากคลังผสมภาพ AI",
  external: "ภาพและคลิปที่คุณนำมาเอง",
};
const TITLES: Partial<Record<VideoQuoteView["status"], string>> = { rejected: "ไม่ทำคลิปนี้แล้ว", expired: "ใบราคาหมดอายุ", consumed: "เริ่มทำคลิปแล้ว" };
const VOICES: Record<string, string> = { gemini: "Gemini", elevenlabs: "ElevenLabs" };
const HOSTS: Record<string, string> = { full: "อยู่ทั้งคลิป", bookend: "อยู่ช่วงเปิด", "bookend-both": "อยู่ช่วงเปิดและช่วงปิด" };

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
}

export default function QuotePage({ quote: initial, input, execution }: { quote: VideoQuoteView; input: PrepareVideoJobInput; execution: QuoteExecution }) {
  const { quote, busy, error, actionable, decide } = useQuoteDecision(initial);
  const wide = useMedia("(min-width: 1001px)");
  const head = useRef<HTMLHeadingElement>(null);
  const total = quote.totalHeroCreditCeiling;
  const title = TITLES[quote.status] ?? "ดูราคาก่อนทำ";
  const job = execution.jobInput;

  // The two answers are gone: the title with the news takes the focus.
  const could = useRef(actionable);
  useEffect(() => {
    if (could.current && !actionable) head.current?.focus();
    could.current = actionable;
  }, [actionable]);

  const start = busy ? "กำลังส่งคำตอบ"
    : quote.status === "approved" ? "เริ่มทำคลิปเลย"
    : total === 0 ? "เริ่มทำ ใช้ 0 เครดิต"
    : `เริ่มทำ ไม่เกิน ${total} เครดิต`;
  const editor = quote.editorUrl;
  const answers = (
    <div className="cx-answers">
      {error && <p className="cx-no" role="alert"><ConnectIcon name="warn" /><span>{error}</span></p>}
      {actionable && (
        <>
          <GoButton className="cx-main" disabled={busy} onClick={() => void decide("approve", true)}>{start}</GoButton>
          <button type="button" className="pk-b2" disabled={busy} onClick={() => void decide("reject")}>ไม่ทำคลิปนี้</button>
        </>
      )}
      {quote.status === "consumed" && (
        <>
          {editor && <GoButton className="cx-main" role="link" onClick={() => window.location.assign(editor)}>เปิดคลิปนี้<ConnectIcon name="next" /></GoButton>}
          <a className="pk-b2" href="/videos">ไปหน้าคลิปของฉัน</a>
        </>
      )}
      {(quote.status === "expired" || quote.status === "rejected") && <a className="pk-b2" href="/videos">ไปหน้าคลิปของฉัน</a>}
    </div>
  );

  return (
    <div className={cn("ve-no-padding pk cx cx-quote", anuphan.variable, createFonts)} data-s={quote.status}>
      <div className="cx-view">
        <div className="cx-sheets">
          <header>
            <h1 className="pk-tt red" aria-label={title} ref={head} tabIndex={-1}><Lettering rows={[title]} /></h1>
            <p className="cx-work">
              <b>{input.title || "คลิปของคุณ"}</b>{" "}
              <span className="cx-ph">{quote.exactDuration ? "ยาว" : "ยาวประมาณ"} {Math.ceil(quote.durationSeconds)} วินาที</span>{" "}
              <span className="cx-ph">{PICTURES[quote.source]}</span>
            </p>
          </header>

          <section className="cx-price pk-pp" aria-labelledby="cx-total">
            <h2 id="cx-total"><span>{quote.incremental ? "จ่ายเพิ่มไม่เกิน" : "รวมไม่เกิน"}</span> <b>{total} เครดิต</b></h2>
            <dl>
              <Row label={<>ภาพ AI สูงสุด {quote.imageCountCeiling} ภาพ{!quote.trialImageAllowance && <> <span className="cx-ph">ภาพละ {quote.pricing.perImageCredits} เครดิต</span></>}</>}>{quote.imageCreditCeiling} เครดิต</Row>
              {quote.trialImageAllowance && <Row label="ภาพ AI ใช้สิทธิ์ลองฟรี">เหลือ {quote.trialImageAllowance.remaining} จาก {quote.trialImageAllowance.limit} ภาพ</Row>}
              <Row label="นาทีในแผนของคุณ">{quote.includedRenderMinutes} นาที</Row>
              <Row label={<>นาทีเกินแผน {quote.renderMinutesCeiling - quote.includedRenderMinutes} นาที <span className="cx-ph">นาทีละ {quote.pricing.minuteCreditRate} เครดิต</span></>}>{quote.renderCreditCeiling} เครดิต</Row>
            </dl>
            {quote.projectedRemainingCredits < 0 && <p className="cx-short"><ConnectIcon name="warn" /><span><b>เครดิตยังไม่พอ ขาด {-quote.projectedRemainingCredits} เครดิต</b> เติมเครดิตหรือลดงานก่อนเริ่ม</span></p>}
            {wide && answers}
          </section>

          <section className="cx-about">
            <p role="status" className="cx-news">
              {quote.status === "draft" && <><b>รอคำตอบจากคุณ</b> กดเริ่มทำแล้ว HERO ทำคลิปให้ทันที ไม่ต้องกลับไปพิมพ์ในแชทซ้ำ</>}
              {quote.status === "approved" && <><b>ยืนยันวงเงินแล้ว</b> กดเริ่มทำคลิปที่นี่ หรือกลับไปบอก AI ของคุณในแชทให้เริ่มก็ได้</>}
              {quote.status === "consumed" && <><b>HERO กำลังทำคลิปให้คุณ</b> ไม่ต้องกดซ้ำ ดูความคืบหน้าได้ในเว็บ หรือกลับไปถามในแชท</>}
              {quote.status === "rejected" && <><b>คุณเลือกไม่ทำคลิปนี้</b> ถ้าอยากทำต่อ ให้ AI ของคุณขอใบราคาใหม่</>}
              {quote.status === "expired" && <><b>ใบราคานี้ใช้ไม่ได้แล้ว</b> ถ้าอยากทำต่อ ให้ AI ของคุณขอใบราคาใหม่</>}
            </p>
            {quote.status !== "consumed" && <p>{quote.status === "expired" ? "ใบราคานี้หมดอายุเมื่อ" : "ใช้ใบราคานี้ได้ถึง"} {thaiMoment(quote.expiresAt)} (เวลาไทย)</p>}
            {quote.incremental && <p>นี่คือส่วนที่เพิ่มจากงานที่บันทึกไว้ เสียงและภาพที่เสร็จแล้วไม่ทำซ้ำ รวมทั้งงานไม่เกิน {quote.cumulativeHeroCreditCeiling} เครดิต</p>}
            <p>ตอนคิดราคามีเครดิตพร้อมใช้ {quote.availableCredits} กันไว้ให้งานอื่น {quote.reservedCredits} ถ้าใช้เต็มวงเงินจะเหลือ {Math.max(0, quote.projectedRemainingCredits)} เครดิต</p>
            {quote.source === "automix" && <p>ผสมภาพจากคลังกับภาพ AI ในวงเงินนี้ ไม่เพิ่มภาพ AI ที่เสียเครดิตเอง</p>}
            {quote.externalCharges.map((line) => <p key={line}>{line}</p>)}

            {input.script && <details><summary>อ่านสคริปต์<ConnectIcon name="chev" /></summary><p className="cx-script">{input.script}</p></details>}
            <details>
              <summary>เสียง พิธีกร และเพลง<ConnectIcon name="chev" /></summary>
              <dl>
                {execution.presenterImportId && <Row label="คลิปพิธีกร">ใช้คลิปที่คุณนำเข้าสำเร็จแล้ว</Row>}
                <Row label="เสียง">{execution.presenterImportId ? "จากคลิปพิธีกร" : [
                  VOICES[String(job.voiceProvider)] ?? String(job.voiceProvider),
                  job.elevenlabsModel && String(job.elevenlabsModel),
                  String(job.voiceProvider === "elevenlabs" ? job.voiceId || "ยังไม่ได้เลือกเสียง" : job.geminiVoiceName),
                ].filter(Boolean).join(" ")}</Row>
                <Row label="พิธีกร AI">{job.avatarId ? `${String(job.avatarId)} ${HOSTS[String(job.avatarMode)] ?? String(job.avatarMode)}` : "ไม่ใช้"}</Row>
                <Row label="เพลง">{String(execution.musicTitle || job.bgmFile || "ไม่ใช้")}</Row>
                <Row label="ทำเสร็จแล้ว">{execution.exportMode === "hold" ? "พักตัวอย่างไว้ให้ตรวจและแก้ก่อน" : "ทำไฟล์คลิปให้เลย"}</Row>
              </dl>
            </details>
          </section>
        </div>
      </div>
      {!wide && <div className="cx-bar">{answers}</div>}
    </div>
  );
}
