"use client";

/** Under the first screen: orders and what comes out of them, what else can be ordered, and what it costs. */
import { useRef, type ReactNode } from "react";
import { Lettering } from "@/components/create/kit";
import { trackEvent } from "@/lib/client-telemetry";
import { MCP_CREATOR_PROMPT_TEMPLATES } from "@/lib/mcp/creator-prompt-pack";
import { PROOF_NUMBERS } from "@/lib/proof-numbers";
import { cn } from "@/lib/utils";
import { Balloon, ConnectIcon, CopyButton, LoopVideo, Phrases, type Tail } from "./bits";
import { ORDERS, orderText } from "./chat-scene";

function Clip({ name, play, caption, large, className }: { name: string; play: boolean; caption: string; large?: boolean; className?: string }) {
  return (
    <div className={cn("cx-clip", className)} aria-hidden="true">
      <LoopVideo name={name} play={play} />
      <p className={cn("cx-cap", large && "cx-xl")}>{caption}</p>
    </div>
  );
}

function Pair({ className, tag, order, tail, phone, children }: { className: string; tag: string; order: string; tail: Tail; phone: Tail; children: ReactNode }) {
  const words = useRef<HTMLParagraphElement>(null);
  return (
    <div className={`cx-pair ${className}`}>
      {children}
      <Balloon tail={tail} phone={phone}>
        <span className="cx-nt cx-k">{tag}</span>
        <p ref={words}><Phrases text={order} /></p>
        <CopyButton text={orderText(order)} what={orderText(order)} from={() => words.current} />
      </Balloon>
    </div>
  );
}

const CAN_ORDER = [
  "ทำคลิปจากสคริปต์ มีเสียงพากย์ ภาพที่เปลี่ยนตามเรื่อง ซับไทย และพิธีกร AI ถ้าต้องการ",
  "เลือกสไตล์สำเร็จรูป เช่น ข่าวด่วน รีวิวสินค้า จัดอันดับ การเงิน เรื่องหลอน",
  "แก้ซับ เพลง พาดหัว และภาพก่อนทำไฟล์จริง ไม่เสียนาทีเพิ่ม ใช้ได้ในแผน Pro และ Business",
  "ดูภาพตัวอย่างก่อน และใช้คลิปหรือรูปของคุณเอง ใช้ได้ในแผน Pro และ Business",
];

function Recipe({ recipe, allowed }: { recipe: (typeof MCP_CREATOR_PROMPT_TEMPLATES)[number]; allowed: boolean }) {
  const words = useRef<HTMLParagraphElement>(null);
  // The name of the style in English says nothing to the reader.
  const title = recipe.title.replace(/\s*\([^)]*\)$/, "");
  return (
    <li>
      <details>
        <summary><span><b>{title}</b>{recipe.subtitle}</span><ConnectIcon name="chev" /></summary>
        <p ref={words}>{recipe.prompt}</p>
      </details>
      <CopyButton
        text={recipe.prompt}
        what={`คำสั่ง ${title}`}
        from={() => words.current}
        onCopied={() => trackEvent("mcp_prompt_pack_copied", { properties: { promptId: recipe.id, templateId: recipe.templateId, category: recipe.category, allowed } })}
      />
    </li>
  );
}

export function OrdersSection({ play, allowed, keysNote }: { play: boolean; allowed: boolean; keysNote: string | null }) {
  return (
    <section className="cx-ord" aria-labelledby="cx-orders">
      <div className="cx-wrap">
        <h2 id="cx-orders" className="pk-tt red" aria-label="สั่งแบบนี้ ได้แบบนี้"><Lettering rows={["สั่งแบบนี้", { text: "ได้แบบนี้", k: 1.12 }]} /></h2>
        <Pair className="cx-pa" tag="มีสคริปต์แล้ว" order={ORDERS[0]} tail={["l", .74, 30, 12]} phone={["l", .86, 20, 12]}>
          <Clip name="smile" play={play} caption="แค่ยอมรับฟังสิบนาที" />
        </Pair>
        <Pair className="cx-pb" tag="อยากแก้คลิปเดิม" order={ORDERS[1]} tail={["t", .6, 34, 10]} phone={["t", .6, 34, 10]}>
          <Clip className="cx-c0" name="box" play={play} caption="แกะกล่องของดี" />
          <Clip className="cx-c1" name="box" play={play} caption="แกะกล่องของดี" large />
        </Pair>
        <Pair className="cx-pc" tag="มีแค่หัวข้อ" order={ORDERS[2]} tail={["b", .5, 34, 10]} phone={["b", .2, 34, -16]}>
          <Clip name="jar" play={play} caption="เงินเดือนน้อยก็ปั้นพอร์ตแสนแรก" />
        </Pair>
        <span className="cx-nt cx-k cx-sample">คลิปตัวอย่าง</span>
      </div>
      <div className="cx-more">
        <div>
          <h3>สั่งอะไรได้อีก</h3>
          <ul>{CAN_ORDER.map((line) => <li key={line}>{line}</li>)}</ul>
          {keysNote && <p>{keysNote}</p>}
        </div>
        <div>
          <h3>คำสั่งสำเร็จรูป</h3>
          <ul className="cx-recipes">{MCP_CREATOR_PROMPT_TEMPLATES.map((recipe) => <Recipe key={recipe.id} recipe={recipe} allowed={allowed} />)}</ul>
        </div>
      </div>
    </section>
  );
}

const thaiDate = (day: string, year: boolean) => new Date(`${day}T12:00:00+07:00`)
  .toLocaleDateString("th-TH", { day: "numeric", month: "short", ...(year && { year: "numeric" }), timeZone: "Asia/Bangkok" });

export function ProofSection({ play, connected, onTop }: { play: boolean; connected: boolean; onTop: () => void }) {
  const { count, from, to } = PROOF_NUMBERS.clipsByChat;
  const clips = `${count.toLocaleString("en-US")} คลิป`;
  return (
    <section className="cx-ctl" aria-labelledby="cx-control">
      <div className="cx-ground"><i /></div>
      <div className="cx-wrap">
        <h2 id="cx-control" className="pk-tt" aria-label="AI ทำแทน แต่คุณคุมทุกบาท"><Lettering rows={["AI ทำแทน", { text: "แต่คุณคุมทุกบาท", k: 1.06 }]} /></h2>
        <div className="cx-facts pk-pp">
          <ul>
            <li><b>ใช้นาทีเท่ากับทำบนเว็บ</b>สั่งในแชท ไม่คิดแพงกว่ากดเอง</li>
            <li><b>ขอดูราคาก่อนทำได้ทุกคลิป</b>พิมพ์บอก AI ว่าขอดูก่อนว่าจะใช้กี่นาที</li>
            <li><b>ถอดออกเมื่อไหร่ก็ได้</b>ลบ HERO ออกจาก Claude ได้เอง คลิปยังอยู่ครบ</li>
          </ul>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="cx-nap" src="/connect/plug-nap.svg" alt="" loading="lazy" />
        </div>
        <div className="cx-prf">
          <span className="cx-nt cx-ex">คลิปตัวอย่าง</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className="cx-clip cx-c1"><img src="/connect/river.webp" alt="" loading="lazy" /></div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className="cx-clip cx-c3"><img src="/connect/temple.webp" alt="" loading="lazy" /></div>
          <div className="cx-clip cx-c2"><LoopVideo name="desk" play={play} /></div>
          <p className="cx-l1"><span className="cx-nt">ลูกค้าสั่งทำคลิปผ่านแชทสำเร็จแล้ว</span></p>
          <p className="cx-big1 pk-tt"><span className="cx-sr">{clips}</span><Lettering rows={[clips]} /></p>
          <p className="cx-l2"><span className="cx-nt">{thaiDate(from, from.slice(0, 4) !== to.slice(0, 4))} ถึง {thaiDate(to, true)}</span></p>
        </div>
        <button type="button" className="pk-b2" onClick={onTop}><ConnectIcon name="plug" />{connected ? "กลับขึ้นไปดูคำสั่ง" : "กลับไปเชื่อม Claude"}</button>
      </div>
    </section>
  );
}
