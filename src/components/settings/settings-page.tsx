"use client";

/** ตั้งค่า of the new look: the sections on the left, one of them open. The address means the same as on the old page. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { createFonts } from "@/components/create/create-font";
import { anuphan } from "@/components/layout/poster/poster-font";
import { SupportModal } from "@/components/ui/support-modal";
import { returnWorkspaceLabel } from "@/lib/credit-packs";
import { cn } from "@/lib/utils";
import BillingSection, { type PaymentResult } from "./billing-section";
import { useSettingsPage, type MeUserShape } from "./classic-settings";
import { CREDITS_LIVE } from "./credits-live";
import CreditsSection from "./credits-section";
import KeysSection from "./keys-section";
import ProfileSection from "./profile-section";
import { NotRead, Waiting } from "./se-parts";
import { planOf, settingsView, type SettingsView } from "./settings-facts";
import "./settings.css";

const NAMES: Record<SettingsView, string> = {
  billing: "แพ็กและนาที",
  credits: "เครดิต",
  profile: "โปรไฟล์",
  "api-keys": "คีย์เชื่อมต่อ",
  mcp: "เชื่อมกับ Claude",
};
const VIEWS = (Object.keys(NAMES) as SettingsView[]).filter((view) => view !== "credits" || CREDITS_LIVE);

/** The page of its own is one press away; here only what it is for. */
function Connect({ free }: { free: boolean }) {
  const router = useRouter();
  return (
    <div className="se-form">
      <p className="se-lead">สั่งทำคลิปจาก Claude, Codex หรือผู้ช่วย AI ตัวอื่นได้โดยไม่ต้องเปิดหน้านี้ วิธีเชื่อมและลิงก์ส่วนตัวของคุณอยู่ในหน้าเดียว</p>
      {free && <p className="se-note">ใช้ได้กับแพ็กเกจ PRO และ BUSINESS</p>}
      <div className="se-acts"><GoButton icon="clips" onClick={() => router.push("/mcp")}>ไปหน้าเชื่อมต่อ</GoButton></div>
    </div>
  );
}

export default function SettingsPage() {
  const page = useSettingsPage("poster");
  const { meUser: me, meFailed, loadMe, ready, tab, atCredits, selectTab, returnTo, paymentPopup } = page;
  const [support, setSupport] = useState(false);
  const view = settingsView(tab, atCredits, CREDITS_LIVE);
  const scroller = useRef<HTMLDivElement>(null);
  const here = useRef<HTMLButtonElement>(null);
  const helper = useRef<HTMLButtonElement>(null);

  // On a phone the names stand in one row that is wider than the screen.
  useEffect(() => {
    const row = here.current?.parentElement;
    if (ready && row && here.current) row.scrollLeft = here.current.offsetLeft - (row.clientWidth - here.current.offsetWidth) / 2;
  }, [ready, view]);

  const open = (next: SettingsView) => {
    if (next === "credits") selectTab("billing", true);
    else selectTab(next);
    scroller.current?.scrollTo({ top: 0 });
  };

  const result: PaymentResult | null = paymentPopup && {
    state: paymentPopup,
    canAsk: page.checkoutSessionId !== "",
    onAsk: page.retryPaymentConfirmation,
    onClose: page.closePaymentPopup,
    onSupport: () => setSupport(true),
  };

  /** These two need the account. A plan that is not known is never called free. */
  const withMe = (draw: (account: MeUserShape) => ReactNode) => {
    if (me) return draw(me);
    return meFailed ? <NotRead what="ยังอ่านข้อมูลบัญชีไม่ได้" onAgain={loadMe} /> : <Waiting>กำลังเปิดข้อมูลบัญชีของคุณ</Waiting>;
  };

  return (
    <div className={cn("ve-no-padding pk se", anuphan.variable, createFonts)}>
      <div className="se-view" ref={scroller}>
        <div className="se-page">
          <div className="se-side">
            <h1 className="pk-tt red sm" aria-label="ตั้งค่า"><Lettering rows={["ตั้งค่า"]} /></h1>
            <nav className="se-nav" aria-label="หัวข้อตั้งค่า">
              {VIEWS.map((name) => {
                const on = ready && name === view;
                return <button key={name} ref={on ? here : undefined} type="button" aria-current={on ? "page" : undefined} onClick={() => open(name)}>{NAMES[name]}</button>;
              })}
            </nav>
            {returnTo && <Link className="pk-lk se-return" href={returnTo}><KitIcon name="back" />{returnWorkspaceLabel(returnTo)}</Link>}
          </div>
          <div className="se-main">
            {ready && (
              <section key={view} aria-labelledby="se-title">
                <h2 id="se-title">{NAMES[view]}</h2>
                {view === "billing" && withMe((account) => <BillingSection me={account} result={result} returnTo={returnTo} onCredits={() => open("credits")} />)}
                {view === "credits" && <CreditsSection returnTo={returnTo} />}
                {view === "profile" && withMe((account) => <ProfileSection me={account} />)}
                {view === "api-keys" && <KeysSection />}
                {view === "mcp" && <Connect free={me !== null && planOf(me) === "FREE"} />}
              </section>
            )}
            <div className="se-help">
              <p><b>ติดปัญหาการชำระเงินหรือการใช้งาน?</b>ตอบกลับทางอีเมลภายใน 24 ชม.</p>
              <button ref={helper} type="button" className="pk-lk" onClick={() => setSupport(true)}>ติดต่อทีมงาน</button>
            </div>
          </div>
        </div>
      </div>
      {/* Outside the part that scrolls: that one would hold a window meant for the whole screen inside itself. */}
      <SupportModal open={support} onClose={() => { setSupport(false); helper.current?.focus(); }} />
    </div>
  );
}
