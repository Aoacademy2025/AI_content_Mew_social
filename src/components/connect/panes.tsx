"use client";

/** What the paper sheet of the page says, one pane for each state. `main` is the main button, where a wide screen has it. */
import { useRef, type ReactNode, type RefObject } from "react";
import { clipHref } from "@/components/clip/clip-href";
import type { McpConnection } from "@/lib/mcp/connection";
import { MCP_ENDPOINT_URL } from "@/lib/mcp/creator-prompt-pack";
import { cn } from "@/lib/utils";
import { ConnectIcon, CopyButton, Phrases } from "./bits";
import { ORDERS, orderText } from "./chat-scene";

export function thaiMoment(iso: string): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" });
  const time = date.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" });
  return `${day} เวลา ${time} น.`;
}
export function thaiDay(iso: string): string {
  return new Date(iso).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Bangkok" });
}

/** The link is shown in parts, so that a phone breaks it at its slashes. A copy by hand has no space in it. */
function LinkText({ at }: { at: RefObject<HTMLElement | null> }) {
  const [host, rest] = [MCP_ENDPOINT_URL.slice(0, "https://studio.".length), MCP_ENDPOINT_URL.slice("https://studio.".length)];
  const slash = rest.indexOf("/");
  return (
    <code ref={at} translate="no">
      <span className="cx-ph">{host}</span><wbr /><span className="cx-ph">{rest.slice(0, slash)}</span><wbr /><span className="cx-ph">{rest.slice(slash)}</span>
    </code>
  );
}

function FirstTime() {
  return <p className="cx-web"><b><Phrases text="ครั้งแรกเชื่อมในเว็บ Claude| หรือบนคอม" /></b> <Phrases text="แล้วค่อยสั่งจากแอปมือถือได้เลย" /></p>;
}

export function ClaudePane({ step, copied, refused, link, main, notes, onCopied, onRefused, onHelp }: {
  /** 1: the link is copied, or had to be copied by hand twice; the main button opens Claude. */
  step: 0 | 1;
  copied: boolean;
  /** Why the browser did not copy, and what to do. */
  refused: string | null;
  link: RefObject<HTMLElement | null>;
  main: ReactNode;
  notes: ReactNode;
  onCopied: () => void;
  onRefused: () => void;
  onHelp: () => void;
}) {
  return (
    <div className="cx-pan" data-p="claude">
      {notes}
      <FirstTime />
      <ol className="cx-st">
        <li>
          <span className={cn("cx-bd", !copied && "cx-now")}>{copied ? <ConnectIcon name="ok" /> : "1"}</span>
          <div>
            <b>คัดลอกลิงก์นี้</b>
            <div className="cx-url">
              <LinkText at={link} />
              {step === 1 && <CopyButton text={MCP_ENDPOINT_URL} what="ลิงก์" from={() => link.current} did={copied} onCopied={onCopied} onRefused={onRefused} />}
            </div>
            {refused && <p className="cx-no" role="alert"><ConnectIcon name="warn" /><span><b>เบราว์เซอร์ไม่ให้คัดลอกเอง</b> {refused}</span></p>}
            {step === 0 && main}
          </div>
        </li>
        <li>
          <span className={cn("cx-bd", copied && "cx-now")}>2</span>
          <div>
            <b><Phrases text="เปิดหน้า Connectors| ของ Claude" /></b>
            <p><span className="cx-ph">แล้วกด <mark>+ Add</mark></span> <span className="cx-ph">เลือก <mark>Add custom connector</mark></span></p>
            {step === 1 && main}
          </div>
        </li>
        <li><span className="cx-bd">3</span><b className="cx-one"><span className="cx-ph">วางลิงก์ กด <mark>Continue</mark></span> <span className="cx-ph">แล้วกด <mark>Add</mark></span></b></li>
        <li>
          <span className="cx-bd">4</span>
          <div className="cx-one"><b><Phrases text="ล็อกอินด้วยบัญชี HERO ของคุณ" /></b><p><Phrases text="เสร็จแล้ว| พิมพ์สั่งคลิปแรกใน Claude ได้เลย" /></p></div>
        </li>
      </ol>
      <div className="cx-act"><div className="cx-links"><button type="button" className="pk-lk" onClick={onHelp}>เชื่อมไม่ติด ดูทางแก้</button></div></div>
    </div>
  );
}

export function TestPane({ name, main }: { name: string; main: ReactNode }) {
  return (
    <div className="cx-pan" data-p="test">
      <div className="cx-half">
        <p className="cx-big cx-ph">{name} กำลังทดสอบอยู่</p>
        <p className="cx-say"><Phrases text="เรากำลังลองให้แน่ใจก่อนว่า| สั่งแล้วได้คลิปจริงทุกครั้ง| จึงยังไม่มีขั้นตอน|ให้ทำตามตรงนี้" /></p>
        <p className="cx-say"><b className="cx-ph">ตอนนี้ใช้ Claude ไปก่อนได้เลย</b></p>
      </div>
      <div className="cx-act">{main}</div>
    </div>
  );
}

export function ConnectedPane({ lastClip, main, notes, onAgain, onDisconnect }: {
  lastClip: McpConnection["lastClip"];
  main: ReactNode;
  notes: ReactNode;
  onAgain: () => void;
  onDisconnect: (opener: HTMLElement) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  return (
    <div className="cx-pan" data-p="connected">
      {notes}
      <p className="cx-big">คัดลอกไปวางใน Claude ได้เลย</p>
      <ul className="cx-ords" ref={list}>
        {ORDERS.map((order, index) => (
          <li key={order}>
            <span><Phrases text={order} /></span>
            <CopyButton text={orderText(order)} what={orderText(order)} from={() => list.current?.children[index]?.firstElementChild} />
          </li>
        ))}
      </ul>
      {lastClip && (
        <div className="cx-foot">
          <a className="cx-last" href={clipHref(lastClip.projectId)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {lastClip.picture && <img src={lastClip.picture} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />}
            <span><b>คลิปล่าสุดที่สั่งในแชท</b><small>{lastClip.title} <span className="cx-ph">{thaiMoment(lastClip.madeAt)}</span></small></span>
          </a>
        </div>
      )}
      <div className="cx-act">
        {main}
        <div className="cx-links">
          <button type="button" className="pk-lk" onClick={onAgain}>ดูวิธีเชื่อมอีกครั้ง</button>
          <button type="button" className="pk-lk" onClick={(event) => onDisconnect(event.currentTarget)}>ยกเลิกการเชื่อม</button>
        </div>
      </div>
    </div>
  );
}

export function FreePane({ reason, main }: { reason: string; main: ReactNode }) {
  return (
    <div className="cx-pan" data-p="free">
      <p className="cx-big"><Phrases text="สั่งผ่านแชทใช้ได้|ในแผน Pro และ Business" /></p>
      <p className="cx-say"><Phrases text={reason} /> <span className="cx-later"><Phrases text="เลือกแผนก่อน| แล้วกลับมาเชื่อมที่หน้านี้" /></span></p>
      <p className="cx-say cx-fr4"><b>เลือกแผนแล้ว เชื่อมต่อแค่ 4 ขั้น</b></p>
      <ol className="cx-mini">
        {["คัดลอก|ลิงก์", "เพิ่มใน| Claude", "วางลิงก์", "ล็อกอิน| HERO"].map((words, index) => (
          <li key={words}><span className="cx-bd">{index + 1}</span><span><Phrases text={words} /></span></li>
        ))}
      </ol>
      <div className="cx-act">{main}</div>
    </div>
  );
}

export function ErrorPane({ link, main, onCopied }: { link: RefObject<HTMLElement | null>; main: ReactNode; onCopied: () => void }) {
  return (
    <div className="cx-pan" data-p="error">
      <FirstTime />
      <ol className="cx-why">
        <li>
          <span className="cx-bd cx-now">1</span>
          <div className="cx-st">
            <b>ลิงก์ไม่ครบ</b>
            <p><Phrases text="ลบอันเดิมใน Claude ก่อน| แล้วเพิ่มใหม่ด้วยลิงก์นี้ทั้งบรรทัด" /></p>
            <div className="cx-url"><LinkText at={link} /><CopyButton text={MCP_ENDPOINT_URL} what="ลิงก์" from={() => link.current} onCopied={onCopied} /></div>
          </div>
        </li>
        <li>
          <span className="cx-bd">2</span>
          <div className="cx-st"><b>ล็อกอินคนละบัญชี</b><p><Phrases text="ตอนล็อกอิน ให้ใช้บัญชี HERO| เดียวกับที่เปิดหน้านี้อยู่" /></p></div>
        </li>
        <li>
          <span className="cx-bd">3</span>
          <div className="cx-st"><b>Claude แบบฟรีมีที่ให้อันเดียว</b><p><Phrases text="ถ้าเคยเพิ่ม connector อื่นไว้| ต้องลบอันนั้นก่อน| แล้วค่อยเพิ่ม HERO" /></p></div>
        </li>
      </ol>
      <p className="cx-again"><Phrases text="เชื่อมไว้นานแล้ว| แต่ Claude ไม่เห็นความสามารถใหม่| ให้ลบ HERO ใน Claude| แล้วเพิ่มใหม่อีกครั้ง" /></p>
      <div className="cx-act">{main}</div>
    </div>
  );
}
