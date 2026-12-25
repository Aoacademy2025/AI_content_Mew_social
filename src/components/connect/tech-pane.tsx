"use client";

/** สายเทคนิค: a token for the programs that cannot sign in, and the words to paste in each. */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Sheet } from "@/components/create/sheet";
import { trackEvent } from "@/lib/client-telemetry";
import { MCP_TOKEN_PLACEHOLDER } from "@/lib/mcp/creator-prompt-pack";
import { ConnectIcon, CopyButton, Phrases, useSay } from "./bits";
import { CLIENTS, type ClientId } from "./connect-clients";
import { thaiDay } from "./panes";
import type { TokenRow, useMcpAccess } from "./use-mcp-access";

/** What `mcp_config_copied` has always called them. The others never had a name. */
const COUNTED: Partial<Record<ClientId, string>> = {
  "claude-code": "claude_code_cli",
  "claude-desktop-json": "claude_desktop_json",
  cursor: "cursor_json",
};
const FIRST: { id: ClientId; label: string }[] = [
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "cursor", label: "Cursor" },
];
const OTHERS = CLIENTS.filter((client) => client.needsToken && !FIRST.some((first) => first.id === client.id));

export function TechPane({ token, tokenText, name, error, main, onName, onCreate, onHide }: {
  /** Just made. It is shown this once; the page keeps it nowhere else. */
  token: string | null;
  tokenText: RefObject<HTMLElement | null>;
  name: string;
  error: string | null;
  main: ReactNode;
  onName: (name: string) => void;
  onCreate: () => void;
  onHide: () => void;
}) {
  const [tool, setTool] = useState<ClientId>("claude-code");
  const code = useRef<HTMLPreElement>(null);
  const client = CLIENTS.find((one) => one.id === tool)!;
  const text = client.code?.(token ?? MCP_TOKEN_PLACEHOLDER) ?? "";
  const other = OTHERS.some((one) => one.id === tool);
  return (
    <div className="cx-pan" data-p="tech">
      <ol className="cx-st">
        <li>
          <span className="cx-bd cx-now">1</span>
          <div>
            <b>สร้างโทเค็นของคุณ</b>
            {token ? (
              <>
                <p><Phrases text="เก็บไว้ในที่ปลอดภัย| โทเค็นนี้แสดงครั้งเดียว| ปิดแล้วดูอีกไม่ได้" /></p>
                <div className="cx-url cx-token">
                  <code ref={tokenText} translate="no">{token}</code>
                  <button type="button" className="cx-cp" onClick={onHide}><span><Phrases text="เสร็จแล้ว| ซ่อนโทเค็น" /></span></button>
                </div>
              </>
            ) : (
              <>
                <p><Phrases text="โทเค็นคือรหัสแทนการล็อกอิน| แสดงครั้งเดียว| ใช้ได้ 90 วัน| ยกเลิกได้ทุกเมื่อ" /></p>
                <label className="cx-name"><span>ตั้งชื่อไว้จำ ไม่ใส่ก็ได้</span>
                  <input type="text" value={name} placeholder="เช่น คอมที่บ้าน" autoComplete="off" onChange={(event) => onName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") onCreate(); }} />
                </label>
              </>
            )}
            {error && <p className="cx-no" role="alert"><ConnectIcon name="warn" /><span>{error}</span></p>}
            {main}
          </div>
        </li>
        <li>
          <span className="cx-bd">2</span>
          <div>
            <b>วางคำสั่งนี้ในเครื่องของคุณ</b>
            <div className="cx-tools" role="group" aria-label="เลือกโปรแกรม">
              {FIRST.map((one) => <button key={one.id} type="button" className="cx-tool" aria-pressed={tool === one.id} onClick={() => setTool(one.id)}>{one.label}</button>)}
              <select className="cx-tool" aria-label="โปรแกรมอื่น" data-on={other || undefined} value={other ? tool : ""} onChange={(event) => { if (event.target.value) setTool(event.target.value as ClientId); }}>
                <option value="" disabled hidden>อื่นๆ</option>
                {OTHERS.map((one) => <option key={one.id} value={one.id}>{one.label}</option>)}
              </select>
            </div>
            {client.steps.map((step) => <p key={step}>{(token ? step.replace(" (วาง token ของคุณแทน)", "") : step).replace("ด้านบน", "ด้านล่าง")}</p>)}
            <div className="cx-code">
              <pre ref={code} translate="no">{text.split(MCP_TOKEN_PLACEHOLDER).map((part, index) => <span key={index}>{index > 0 && <mark>{MCP_TOKEN_PLACEHOLDER}</mark>}{part}</span>)}</pre>
              <CopyButton
                key={tool}
                text={text}
                what={`คำสั่งของ ${client.label}`}
                from={() => code.current}
                onCopied={() => { const target = COUNTED[tool]; if (target) trackEvent("mcp_config_copied", { properties: { target } }); }}
              />
            </div>
            {/* Some of the steps say it themselves. */}
            {!token && !client.steps.some((step) => /token/i.test(step)) && <p><Phrases text={`เปลี่ยน ${MCP_TOKEN_PLACEHOLDER}| เป็นโทเค็นของคุณ`} /></p>}
          </div>
        </li>
      </ol>
      <div className="cx-act" />
    </div>
  );
}

export function LockedTechPane({ reason, main }: { reason: string; main: ReactNode }) {
  return (
    <div className="cx-pan" data-p="locked">
      <p className="cx-big"><Phrases text="โทเค็นใหม่สร้างได้|ในแผน Pro และ Business" /></p>
      <p className="cx-say"><Phrases text={reason} /></p>
      <div className="cx-act">{main}</div>
    </div>
  );
}

/** The tokens there are. An account that may not make new ones can still take back the old. */
export function TokenList({ access }: { access: ReturnType<typeof useMcpAccess> }) {
  const say = useSay();
  const head = useRef<HTMLHeadingElement>(null);
  const [asked, setAsked] = useState<{ row: TokenRow; opener: HTMLElement } | null>(null);
  const [error, setError] = useState("");
  const { tokens, loading, failed, revoking } = access;
  // Its row is gone, and the button with it: once the sheet is closed the title of the list takes the focus.
  const taken = useRef(false);
  useEffect(() => {
    if (asked || !taken.current) return;
    taken.current = false;
    head.current?.focus({ preventScroll: true });
  }, [asked]);
  const nameOf = (row: TokenRow) => row.name || "ไม่ได้ตั้งชื่อ";
  return (
    <section className="cx-tokens pk-pp" aria-labelledby="cx-tokens">
      <h2 id="cx-tokens" ref={head} tabIndex={-1}>โทเค็นที่มีอยู่</h2>
      {failed ? (
        <p>เปิดรายการโทเค็นไม่สำเร็จ <button type="button" className="pk-lk" onClick={access.load}>ลองอีกครั้ง</button></p>
      ) : tokens.length === 0 ? (
        <p>{loading ? "กำลังเปิดรายการ" : "ยังไม่มีโทเค็น"}</p>
      ) : (
        <ul>
          {tokens.map((row) => (
            <li key={row.id}>
              <p>
                <b>{nameOf(row)}</b>
                <span className="cx-ph">สร้าง {thaiDay(row.createdAt)}</span>{" "}
                <span className="cx-ph">{row.lastUsedAt ? `ใช้ล่าสุด ${thaiDay(row.lastUsedAt)}` : "ยังไม่เคยใช้"}</span>{" "}
                {row.expiresAt && <span className="cx-ph">หมดอายุ {thaiDay(row.expiresAt)}</span>}
              </p>
              <button type="button" className="pk-lk" onClick={(event) => { setError(""); setAsked({ row, opener: event.currentTarget }); }}>ยกเลิก<span className="cx-sr"> โทเค็น {nameOf(row)}</span></button>
            </li>
          ))}
        </ul>
      )}
      {asked && (
        <Sheet title="ยกเลิกโทเค็นนี้ไหม" opener={asked.opener} holds={revoking !== null} onClose={() => { if (revoking === null) setAsked(null); }}>
          <p>โปรแกรมที่ใช้ “{nameOf(asked.row)}” จะสั่งงานไม่ได้อีก คลิปที่ทำไว้ยังอยู่ครบ</p>
          {error && <p role="alert">{error}</p>}
          <button
            type="button"
            className="pk-b2"
            data-first
            disabled={revoking !== null}
            onClick={async () => {
              const result = await access.revoke(asked.row.id);
              if ("error" in result) return setError(result.error);
              taken.current = true;
              setAsked(null);
              say("ยกเลิกโทเค็นแล้ว", true);
            }}
          >
            {revoking !== null ? "กำลังยกเลิก" : "ยกเลิกโทเค็น"}
          </button>
        </Sheet>
      )}
    </section>
  );
}
