"use client";

/** เชื่อม AI in the new look: `/mcp`. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createFonts } from "@/components/create/create-font";
import { GoButton, Lettering } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { useClipsMayPlay, useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import { trackEvent } from "@/lib/client-telemetry";
import { MCP_ENDPOINT_URL } from "@/lib/mcp/creator-prompt-pack";
import { fetchMe, type MeData } from "@/lib/use-me";
import { cn } from "@/lib/utils";
import { OrdersSection, ProofSection } from "./below";
import { ConnectIcon, Phrases, SayContext, type ConnectIconName } from "./bits";
import { ChatScene } from "./chat-scene";
import { CLAUDE_CONNECTORS_URL } from "./connect-clients";
import { copyText, howToCopyByHand, selectText } from "./copy";
import { drawCord, type CordView } from "./cord";
import { ClaudePane, ConnectedPane, ErrorPane, FreePane, TestPane, thaiDay, thaiMoment } from "./panes";
import { LockedTechPane, TechPane, TokenList } from "./tech-pane";
import { useMcpAccess } from "./use-mcp-access";
import { useMcpConnection } from "./use-mcp-connection";
import "./connect.css";

type Tab = "claude" | "chatgpt" | "grok" | "tech";
type Rows = { rows: [string, string]; sub: string };

const TABS: { id: Tab; label: string; note?: string }[] = [
  { id: "claude", label: "Claude", note: "ใช้ได้แล้ว" },
  { id: "chatgpt", label: "ChatGPT", note: "กำลังทดสอบ" },
  { id: "grok", label: "Grok", note: "กำลังทดสอบ" },
  { id: "tech", label: "สายเทคนิค" },
];
const PROMISE = "เชื่อม HERO กับ AI ที่คุณใช้อยู่ครั้งเดียว แล้วพิมพ์สั่งได้ทุกวัน";
const HEADS: Record<"claude" | "any" | "connected" | "error", Rows> = {
  claude: { rows: ["สั่งทำคลิป", "ใน Claude ได้เลย"], sub: PROMISE },
  any: { rows: ["สั่งทำคลิป", "ในแชทได้เลย"], sub: PROMISE },
  connected: { rows: ["เชื่อมแล้ว", "สั่งได้เลย"], sub: "" },
  error: { rows: ["อีกนิดเดียว", "ก็เชื่อมได้แล้ว"], sub: "เชื่อมไม่สำเร็จ ส่วนใหญ่มาจาก 3 เรื่องนี้" },
};

const openOutside = (url: string) => window.open(url, "_blank", "noopener");

function Head({ head }: { head: Rows }) {
  return (
    <>
      <h1 className="pk-tt cx-ttl" aria-label={head.rows.join(" ")}><Lettering rows={[head.rows[0], { text: head.rows[1], k: 1.06 }]} /></h1>
      <p className="cx-sub">{head.sub.includes("|") ? <Phrases text={head.sub} /> : head.sub}</p>
    </>
  );
}

function Frame({ view, children, bar }: { view: string; children: ReactNode; bar?: ReactNode }) {
  return (
    <div className={cn("ve-no-padding pk cx", anuphan.variable, createFonts)} data-s={view}>
      {children}
      {bar}
    </div>
  );
}

export default function ConnectPage() {
  const [me, setMe] = useState<MeData | null | undefined>(undefined);
  const load = useCallback(() => {
    setMe(undefined);
    void fetchMe().then(setMe);
  }, []);
  useEffect(load, [load]);
  if (me) return <Page me={me} />;
  return <Waiting failed={me === null} onRetry={load} />;
}

/** The account has not answered yet, or did not. */
function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  return (
    <Frame view="wait">
      <div className="cx-view">
        <section className="cx-hero">
          <div className="cx-ground"><i /></div>
          <div className="cx-row1">
            <div className="cx-lft">
              <Head head={HEADS.any} />
              <div className="cx-sheet cx-main-sheet pk-pp" role={failed ? "alert" : "status"}>
                <div className="cx-pan">
                  <p className="cx-big">{failed ? "เปิดหน้านี้ไม่สำเร็จ" : "กำลังเปิดหน้าเชื่อม AI"}</p>
                  {failed && <p className="cx-say"><Phrases text="เช็กอินเทอร์เน็ตแล้วลองอีกครั้ง| การเชื่อมที่ทำไว้ยังอยู่ครบ" /></p>}
                  {failed && <div className="cx-act"><MainButton icon="again" label="ลองอีกครั้ง" onClick={onRetry} /></div>}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </Frame>
  );
}

function MainButton({ label, icon, link, onClick, disabled }: { label: string; icon: ConnectIconName; link?: boolean; onClick: () => void; disabled?: boolean }) {
  return <GoButton className="cx-main" role={link ? "link" : undefined} disabled={disabled} onClick={onClick}>{label}<ConnectIcon name={icon} /></GoButton>;
}

function Page({ me }: { me: MeData }) {
  const plan = me.effectivePlan ?? me.plan ?? "FREE";
  const paid = plan === "PRO" || plan === "BUSINESS";
  const access = useMcpAccess(paid);
  const { connection, settled } = useMcpConnection();
  const trial = access.starterTrial;
  const canOrder = paid || me.heroAiBeta === true || trial?.eligible === true;
  // A free account may have one clip to try: that is known when the tokens have answered.
  const unsure = !paid && me.heroAiBeta !== true && !trial;
  if (!settled || (unsure && access.loading)) return <Waiting failed={false} onRetry={access.load} />;
  if (unsure && access.failed) return <Waiting failed onRetry={access.load} />;
  return <Known me={me} paid={paid} canOrder={canOrder} access={access} connection={connection} />;
}

function whyLocked(me: MeData, usedTrialClip: boolean): string {
  const trialOver = Boolean(me.trialEndsAt && Date.parse(me.trialEndsAt) <= Date.now());
  if (usedTrialClip) return "คลิปทดลองฟรีในแชทใช้ไปแล้ว| ตอนนี้บัญชีอยู่ในแผน Free";
  if (trialOver) return "ช่วงทดลองใช้ของคุณจบแล้ว| ตอนนี้บัญชีอยู่ในแผน Free";
  return "ตอนนี้บัญชีอยู่ในแผน Free";
}

function Known({ me, paid, canOrder, access, connection }: {
  me: MeData;
  paid: boolean;
  canOrder: boolean;
  access: ReturnType<typeof useMcpAccess>;
  connection: ReturnType<typeof useMcpConnection>["connection"];
}) {
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const link = useRef<HTMLElement>(null);
  const tokenText = useRef<HTMLElement>(null);
  const plugIn = useRef(0);
  const wide = useMedia("(min-width: 1001px)");
  const moves = useClipsMayPlay();

  const [tab, setTab] = useState<Tab>("claude");
  /** The person asked for the steps, or for help with them. */
  const [asks, setAsks] = useState<"steps" | "help" | null>(null);
  const [copied, setCopied] = useState(false);
  const [refusals, setRefusals] = useState(0);
  const [held, setHeld] = useState(false);
  const [disconnect, setDisconnect] = useState<HTMLElement | null>(null);
  const [name, setName] = useState("");
  /** Shown this once and kept nowhere else: not in the address, not in the browser's memory, not in an event. */
  const [token, setToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const lastOrder = connection?.claudeLastOrderAt ?? null;
  const connected = canOrder && lastOrder !== null;
  const view: CordView = tab !== "claude" ? tab
    : !canOrder ? "free"
    : asks === "help" ? "error"
    : connected && asks !== "steps" ? "connected"
    : "claude";
  const step: 0 | 1 = copied || refusals > 1 ? 1 : 0;

  // ── What is said ──
  const [said, setSaid] = useState({ text: "", show: false });
  const sayTimer = useRef(0);
  const say = useCallback((text: string, show = false) => {
    window.clearTimeout(sayTimer.current);
    setSaid({ text: "", show: false });
    // The same words twice are news only after nothing was there.
    sayTimer.current = window.setTimeout(() => {
      setSaid({ text, show });
      if (show) sayTimer.current = window.setTimeout(() => setSaid((now) => ({ ...now, show: false })), 6_000);
    }, 30);
  }, []);
  useEffect(() => () => window.clearTimeout(sayTimer.current), []);
  const wasConnected = useRef(connected);
  useEffect(() => {
    if (connected && !wasConnected.current) say("เชื่อมกับ Claude แล้ว สั่งได้เลย", true);
    wasConnected.current = connected;
  }, [connected, say]);

  // ── The cord ──
  const draw = useCallback(() => { if (root.current) drawCord(root.current, view, plugIn.current); }, [view]);
  const onPlug = useCallback((inn: number) => { plugIn.current = inn; draw(); }, [draw]);
  useLayoutEffect(draw);
  useEffect(() => {
    if (!sheet.current) return;
    const observer = new ResizeObserver(draw);
    observer.observe(sheet.current);
    window.addEventListener("resize", draw);
    void document.fonts?.ready.then(draw);
    return () => { observer.disconnect(); window.removeEventListener("resize", draw); };
  }, [draw]);

  // ── Going about ──
  /** On a phone the steps of Claude stand under the chat; every other pane stands above it, right under the title. */
  const showSheet = useCallback((to: CordView) => {
    if (wide) return;
    const behavior = moves ? "smooth" : "auto";
    if (to === "claude") tabs.current?.scrollIntoView({ behavior, block: "start" });
    else scroller.current?.scrollTo({ top: 0, behavior });
  }, [wide, moves]);
  const lastView = useRef(view);
  useEffect(() => {
    if (lastView.current !== view) showSheet(view);
    lastView.current = view;
  }, [view, showSheet]);
  /** The button that was pressed is gone: the sheet with the new words takes the focus. */
  const go = (to: Tab, what: typeof asks = null) => {
    setTab(to);
    setAsks(what);
    requestAnimationFrame(() => sheet.current?.focus({ preventScroll: true }));
  };
  const onTabKey = (event: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const next = TABS[(TABS.findIndex((one) => one.id === tab) + by + TABS.length) % TABS.length];
    setTab(next.id);
    setAsks(null);
    root.current?.querySelector<HTMLElement>(`#cx-t-${next.id}`)?.focus();
  };

  // ── The link ──
  const keepFocus = useRef(false);
  const linkCopied = useCallback(() => {
    keepFocus.current = Boolean(document.activeElement?.closest(".cx-main"));
    setCopied(true);
    setRefusals(0);
    trackEvent("mcp_config_copied", { properties: { target: "endpoint" } });
    say("คัดลอกลิงก์แล้ว ต่อไปเปิด Claude แล้วกด Add");
  }, [say]);
  const linkRefused = () => {
    keepFocus.current = Boolean(document.activeElement?.closest(".cx-main"));
    setRefusals((n) => n + 1);
    selectText(link.current);
  };
  // The main button has moved to the second step: the focus goes with it.
  useLayoutEffect(() => {
    if (keepFocus.current) root.current?.querySelector<HTMLElement>(".cx-main")?.focus({ preventScroll: true });
    keepFocus.current = false;
  }, [step, copied]);
  // Copied by hand after the browser refused.
  useEffect(() => {
    if (!refusals) return;
    const onCopy = () => { if (window.getSelection()?.toString().replace(/\s/g, "").includes(MCP_ENDPOINT_URL)) linkCopied(); };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [refusals, linkCopied]);

  // ── The token ──
  async function createToken() {
    if (access.creating || token) return;
    setTokenError(null);
    const result = await access.create(name.trim());
    if ("error" in result) return setTokenError(result.error);
    setToken(result.token);
    setName("");
    say("สร้างโทเค็นแล้ว คัดลอกเก็บไว้ตอนนี้");
  }
  async function copyToken() {
    if (await copyText(token ?? "")) return say("คัดลอกโทเค็นแล้ว", true);
    selectText(tokenText.current);
    say(`เบราว์เซอร์ไม่ให้คัดลอกเอง ${howToCopyByHand("โทเค็น")}`, true);
  }

  // ── The one main button ──
  const pricing = { label: "ดูแผนและราคา", icon: "next" as const, link: true, onClick: () => window.location.assign("/pricing") };
  const action: Parameters<typeof MainButton>[0] =
    view === "claude" ? step === 0
      ? { label: "คัดลอกลิงก์", icon: "copy", onClick: async () => { if (await copyText(MCP_ENDPOINT_URL)) linkCopied(); else linkRefused(); showSheet("claude"); } }
      : { label: "เปิด Claude", icon: "next", link: true, onClick: () => openOutside(CLAUDE_CONNECTORS_URL) }
    : view === "connected" ? { label: "เปิด Claude", icon: "next", link: true, onClick: () => openOutside("https://claude.ai/new") }
    : view === "error" ? { label: "ลองอีกครั้ง", icon: "undo", onClick: () => go("claude", "steps") }
    : view === "free" || (view === "tech" && !canOrder) ? pricing
    : view === "tech" ? token
      ? { label: "คัดลอกโทเค็น", icon: "copy", onClick: copyToken }
      : { label: access.creating ? "กำลังสร้าง" : "สร้างโทเค็น", icon: "plus", disabled: access.creating, onClick: createToken }
    : { label: "ดูวิธีเชื่อม Claude", icon: "plug", onClick: () => go("claude", connected ? "steps" : null) };
  const button = <MainButton {...action} />;
  const main = wide ? <div className="cx-in">{button}</div> : null;

  // ── What has to be known before an order ──
  const trial = access.starterTrial;
  const missing = access.setupNote?.missing ?? [];
  const minutesGone = me.minuteQuota === true && paid && typeof me.minutesLimit === "number" && (me.minutesUsed ?? 0) >= me.minutesLimit;
  const notes = (
    <>
      {!paid && trial?.eligible && (
        <p className="cx-tell"><Phrases text={`บัญชี Free ลองสั่งได้ฟรี ${trial.remainingClips} คลิป| ยาวไม่เกิน ${Math.floor(trial.maxDurationSeconds / 60)} นาที| ใช้เสียง Gemini กับภาพจากคลัง`} /> <a className="pk-lk" href="/pricing">ดูแผนและราคา</a></p>
      )}
      {missing.length > 0 && (
        <p className="cx-tell"><Phrases text={`ก่อนสั่งคลิปแรก| ต้องใส่ ${missing.join(" และ ")}`} /> <a className="pk-lk" href="/settings?tab=api-keys">ไปใส่คีย์</a></p>
      )}
      {minutesGone && (
        <p className="cx-tell"><Phrases text={`นาทีในแผนใช้ครบแล้ว${me.usageResetAt ? `| ชุดใหม่มาวันที่ ${thaiDay(me.usageResetAt)}` : ""}`} /> <a className="pk-lk" href="/pricing">ดูแผนและราคา</a></p>
      )}
    </>
  );

  const byHand = refusals > 0 ? howToCopyByHand("ลิงก์") : null;
  const reason = whyLocked(me, Boolean(trial?.isStarterTrialPlan && trial.usedClips >= trial.limitClips));
  const head = view === "connected" && lastOrder ? { ...HEADS.connected, sub: `Claude สั่งงานล่าสุดเมื่อ| ${thaiMoment(lastOrder)}` }
    : view === "claude" || view === "free" ? HEADS.claude
    : view === "error" ? HEADS.error
    : HEADS.any;
  const who = view === "tech" ? "เครื่องของคุณ" : view === "chatgpt" ? "ChatGPT" : view === "grok" ? "Grok" : "Claude";
  const play = moves && !held;

  return (
    <SayContext.Provider value={say}>
      <div ref={root} className={cn("ve-no-padding pk cx", anuphan.variable, createFonts)} data-s={view}>
        <div className="cx-view" ref={scroller}>
          <section className="cx-hero">
            <div className="cx-ground"><i /></div>
            <div className="cx-row1">
              <div className="cx-lft">
                <Head head={head} />
                <div className="cx-tabs" role="tablist" aria-label="เลือก AI ที่คุณใช้" ref={tabs} onKeyDown={onTabKey}>
                  {TABS.map((one) => {
                    const note = one.id !== "claude" ? one.note : connected ? "เชื่อมแล้ว" : view === "error" ? "ยังไม่ติด" : one.note;
                    return (
                      <button key={one.id} type="button" className="cx-tab" role="tab" id={`cx-t-${one.id}`} aria-controls="cx-sheet" aria-selected={tab === one.id} tabIndex={tab === one.id ? 0 : -1} onClick={() => { setTab(one.id); setAsks(null); }}>
                        {one.id === "claude" && view !== "error" && <ConnectIcon name="ok" />}<span>{one.label}</span>{note && <small>{note}</small>}
                      </button>
                    );
                  })}
                </div>
                <div className="cx-sheet cx-main-sheet pk-pp" id="cx-sheet" role="tabpanel" aria-labelledby={`cx-t-${tab}`} tabIndex={-1} ref={sheet}>
                  <svg className="cx-cord" aria-hidden="true"><path stroke="#0b0b0b" /><path stroke="#FFC93C" /></svg>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <div className="cx-plug" aria-hidden="true"><div className="cx-eag"><img alt="" /><span className={cn("cx-nt cx-who", (view === "chatgpt" || view === "grok") && "cx-k")}>{who}</span></div></div>
                  {view === "claude" && <ClaudePane step={step} copied={copied} refused={copied ? null : byHand} link={link} main={main} notes={notes} onCopied={linkCopied} onRefused={linkRefused} onHelp={() => go("claude", "help")} />}
                  {view === "connected" && <ConnectedPane lastClip={connection?.lastClip ?? null} main={main} notes={notes} onAgain={() => go("claude", "steps")} onDisconnect={setDisconnect} />}
                  {view === "error" && <ErrorPane link={link} main={main} onCopied={linkCopied} />}
                  {view === "free" && <FreePane reason={reason} main={main} />}
                  {(view === "chatgpt" || view === "grok") && <TestPane name={who} main={main} />}
                  {view === "tech" && (canOrder
                    ? <TechPane token={token} tokenText={tokenText} name={name} error={tokenError} main={main} onName={setName} onCreate={() => void createToken()} onHide={() => { setToken(null); requestAnimationFrame(() => sheet.current?.focus({ preventScroll: true })); }} />
                    : <LockedTechPane reason={reason} main={main} />)}
                </div>
                {view === "tech" && <TokenList access={access} />}
              </div>
              <ChatScene view={view} runs={view === "claude" || view === "connected" || (view === "tech" && canOrder)} staysIn={view === "connected"} held={held} moves={moves} onHold={() => setHeld((now) => !now)} onPlug={onPlug} />
            </div>
          </section>
          <OrdersSection play={play} allowed={paid} keysNote={access.setupNote?.ok ? access.setupNote.text : null} />
          <ProofSection play={play} connected={connected} onTop={() => scroller.current?.scrollTo({ top: 0, behavior: moves ? "smooth" : "auto" })} />
        </div>
        {!wide && (
          <div className="cx-bar">
            {view === "claude" && (
              <p className="cx-nx">
                <span className={cn("cx-bd", !copied && "cx-now")}>{copied ? <ConnectIcon name="ok" /> : "1"}</span>
                <span>{copied ? "คัดลอกแล้ว ต่อไปกด + Add ใน Claude" : byHand ?? "จาก 4 ขั้น ต่อไปวางใน Claude"}</span>
              </p>
            )}
            {button}
          </div>
        )}
        <p className={cn("cx-live", said.show && "cx-show")} role="status">{said.text}</p>
        {disconnect && (
          <Sheet title="ยกเลิกการเชื่อม" opener={disconnect} onClose={() => setDisconnect(null)}>
            <p><Phrases text="การเชื่อมนี้เก็บอยู่ที่ Claude| จึงต้องลบที่นั่น| เปิดหน้า Connectors ของ Claude| เลือก HERO แล้วกดลบออก" /></p>
            <p><Phrases text="คลิปที่ทำไว้ยังอยู่ครบ| เชื่อมใหม่ได้ทุกเมื่อ" /></p>
            <a className="pk-b2" data-first href={CLAUDE_CONNECTORS_URL} target="_blank" rel="noopener noreferrer">เปิดหน้า Connectors</a>
          </Sheet>
        )}
      </div>
    </SayContext.Provider>
  );
}
