"use client";

/** แพ็กและนาที: what the plan is, what is left of it, and everything about paying for it. */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { KitIcon } from "@/components/create/kit";
import { fetchClientJson } from "@/lib/client-request-cache";
import { returnWorkspaceLabel } from "@/lib/credit-packs";
import { cancellationDateLabel, hasScheduledCancellation } from "@/lib/subscription-cancellation";
import { useCancelSubscription } from "./cancel-subscription-link";
import { usePaymentHistory, type MeUserShape, type PaymentPopupState } from "./classic-settings";
import { useCoupon } from "./coupon-box";
import { CREDITS_LIVE } from "./credits-live";
import { useBillingPortal } from "./manage-subscription-button";
import { useReactivate } from "./reactivate-banner";
import { AskOnce, Line, MainButton, NotRead, Slip, Waiting } from "./se-parts";
import { allowance, filmStrip, firstLines, historyLine, planOf, thaiDay, trialUntil, type UsageAnswer } from "./settings-facts";
import { useSwitchToAnnual } from "./switch-to-annual-button";

interface Wallet { total: number; live: boolean; postTrialFree?: boolean }

/** The two numbers the old page showed on top, asked for again when the person comes back to the window. */
function useWhatIsLeft() {
  const [usage, setUsage] = useState<UsageAnswer | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const ask = <T,>(url: string) => fetchClientJson<T>(url, { cache: "no-store" }).then((answer) => (answer.ok ? answer.data : null)).catch(() => null);
    const [nextUsage, nextWallet] = await Promise.all([ask<UsageAnswer>("/api/videos/usage"), ask<Wallet>("/api/credits/balance")]);
    if (nextUsage) setUsage(nextUsage);
    if (nextWallet) setWallet(nextWallet);
    setFailed(!nextUsage);
  }, []);
  useEffect(() => {
    const seen = () => { if (document.visibilityState === "visible") void load(); };
    void load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", seen);
    return () => {
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [load]);
  return { usage, wallet, failed: failed && !usage, load };
}

export interface PaymentResult {
  state: PaymentPopupState;
  /** Without the number of the session nothing can be asked again. */
  canAsk: boolean;
  onAsk: () => void;
  onClose: () => void;
  onSupport: () => void;
}

const RESULT: Record<PaymentPopupState, { title: string; says: [string, string] }> = {
  confirming: { title: "กำลังยืนยันการชำระเงิน", says: ["ระบบกำลังตรวจสอบธุรกรรมกับ Stripe", "ยังไม่เปิดสิทธิ์จนกว่าจะยืนยันสำเร็จ"] },
  confirmed: { title: "ชำระเงินสำเร็จ!", says: ["ระบบยืนยันธุรกรรมและอัปเดตแพ็กเกจเรียบร้อยแล้ว", "Hero Script และรูป AI พร้อมใช้งานทันที"] },
  delayed: { title: "การยืนยันใช้เวลานานกว่าปกติ", says: ["ยังไม่มีการยืนยันสิทธิ์จากระบบ จึงยังไม่แสดงว่าชำระสำเร็จ", "ลองตรวจสอบอีกครั้ง หรือแจ้ง Support หากเกิน 5 นาที"] },
  failed: { title: "ยังไม่สามารถยืนยันการชำระเงิน", says: ["ธุรกรรมนี้ยังไม่ได้เปิดสิทธิ์แพ็กเกจ", "ตรวจสอบประวัติการชำระเงิน หรือลองใหม่เมื่อพร้อม"] },
  cancelled: { title: "ยกเลิกการชำระเงิน", says: ["ระบบยังไม่ได้ยืนยันธุรกรรมนี้", "ตรวจสอบประวัติการชำระเงิน หรือลองใหม่เมื่อพร้อม"] },
};

function PaymentSlip({ result, returnTo }: { result: PaymentResult; returnTo: string | null }) {
  const { state, canAsk, onAsk, onClose, onSupport } = result;
  const { title, says } = RESULT[state];
  return (
    <>
      <p className="sr-only" role="status">{`${title} ${says[0]}`}</p>
      <Slip
        title={title}
        waiting={state === "confirming"}
        actions={state !== "confirming" && (
          <>
            {state === "confirmed" && (
              <MainButton icon="pen" onClick={() => { onClose(); window.location.href = returnTo ?? "/hero-script"; }}>
                {returnTo ? returnWorkspaceLabel(returnTo) : "เริ่มเขียนสคริปต์"}
              </MainButton>
            )}
            {state === "delayed" && canAsk && <MainButton icon="again" onClick={onAsk}>ตรวจสอบอีกครั้ง</MainButton>}
            {state === "delayed" && <button type="button" className="pk-b2" onClick={() => { onClose(); onSupport(); }}>ติดต่อ Support</button>}
            <button type="button" className="pk-lk" onClick={onClose}>ปิด</button>
          </>
        )}
      >
        <p>{says[0]}</p>
        <p>{says[1]}</p>
      </Slip>
    </>
  );
}

function Film({ left, limit }: { left: number; limit: number }) {
  const { frames, full } = filmStrip({ left, limit });
  return <span className="se-film" aria-hidden="true">{Array.from({ length: frames }, (_, index) => <i key={index} className={index < full ? "on" : undefined} />)}</span>;
}

/** The end of the plan that was asked for, with the way back; else the ways to change how it is paid. */
function Renewal({ me }: { me: MeUserShape }) {
  const keep = useReactivate(() => stop.setState((state) => (state ? { ...state, cancelAtPeriodEnd: false, cancelAt: null } : state)));
  const stop = useCancelSubscription((state) => keep.setState(state));
  const portal = useBillingPortal();
  const annual = useSwitchToAnnual();
  const { setState: setKept } = keep;
  const { setState: setStopped } = stop;
  // The account of the page is read again after a payment.
  useEffect(() => {
    setKept(me);
    setStopped(me);
  }, [me, setKept, setStopped]);

  return (
    <>
      {hasScheduledCancellation(keep.state) && (
        <Line
          className="se-ending" title={`แพ็ก ${keep.plan} จะยกเลิกวันที่ ${cancellationDateLabel(keep.state)}`}
          action={<button type="button" className="pk-b2" disabled={keep.loading} onClick={keep.reactivate}>{keep.loading ? "กำลังทำ" : `ใช้ ${keep.plan} ต่อ`}</button>}
        >
          ใช้งานได้ถึงวันนั้น กดปุ่มนี้เพื่อใช้ต่อแบบต่ออัตโนมัติ
        </Line>
      )}
      {annual.eligible && (
        <Line title="จ่ายเป็นรายปี" action={<button type="button" className="pk-b2" disabled={annual.loading} onClick={annual.switchToAnnual}>{annual.loading ? "กำลังเปิดหน้าชำระเงิน" : "เปลี่ยนเป็นรายปี"}</button>}>
          จ่ายถูกลงต่อเดือน
        </Line>
      )}
      {me.hasStripeSubscription && (
        <Line title="การสมัครและบัตร" action={<button type="button" className="pk-b2" disabled={portal.loading} onClick={portal.openPortal}>{portal.loading ? "กำลังเปิด" : "จัดการการสมัคร / วิธีชำระเงิน"}</button>}>
          เปลี่ยนบัตรหรือจัดการการสมัครที่หน้า Stripe
        </Line>
      )}
      {stop.state?.hasStripeSubscription && !hasScheduledCancellation(stop.state) && (
        <Line title="การต่ออายุ" action={(
          <AskOnce
            label="ยกเลิกการต่ออายุอัตโนมัติ" question="ยกเลิกการต่ออายุ? ใช้งานได้ถึงวันสิ้นรอบที่จ่ายไว้แล้ว" yes="ยืนยันยกเลิก" no="ไม่ยกเลิก"
            asking={stop.confirming} onAsk={stop.setConfirming} busy={stop.loading} onYes={stop.cancel}
          />
        )}>
          ต่ออายุเองทุกรอบจนกว่าจะยกเลิก
        </Line>
      )}
    </>
  );
}

function Coupon() {
  const { code, setCode, loading, redeem } = useCoupon();
  return (
    <form className="se-line" onSubmit={(event) => { event.preventDefault(); void redeem(); }}>
      <div className="se-line-say"><b><label htmlFor="se-coupon">รหัสคูปอง</label></b><span>กรอกที่นี่เพื่อรับสิทธิ์ตามเงื่อนไขของคูปอง</span></div>
      <div className="se-line-do se-coupon">
        <input id="se-coupon" className="se-in" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} />
        <button type="submit" className="pk-b2" disabled={loading || !code.trim()}>{loading ? "กำลังตรวจ" : "ใช้คูปอง"}</button>
      </div>
    </form>
  );
}

function History({ history }: { history: ReturnType<typeof usePaymentHistory> }) {
  const { payments, loading, failed, actionLoading, loadPayments, resumePayment, cancelPayment } = history;
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const lines = payments.map(historyLine);
  const shown = firstLines(lines, all);
  return (
    <section className="se-part" aria-labelledby="se-history">
      <h3 id="se-history">ประวัติการชำระเงิน</h3>
      {loading && !payments.length ? <Waiting>กำลังหยิบรายการมาให้</Waiting>
        : failed && !payments.length ? <NotRead what="ยังอ่านประวัติการชำระเงินไม่ได้" onAgain={loadPayments} />
          : !payments.length ? <p className="se-quiet">ยังไม่มีประวัติการชำระเงิน</p>
            : (
              <ul className="se-history">
                {shown.map((line) => (
                  <li key={line.id} data-pending={line.pending || undefined}>
                    <span className="se-what"><b>{line.title}</b>{line.detail && <span>{line.detail}</span>}</span>
                    <span className="se-day">{line.day}</span>
                    <span className="se-status">{line.status}</span>
                    <b className="se-sum">{line.amount}</b>
                    {line.pending && (
                      <div className="se-pending">
                        {asking !== line.id && <button type="button" className="pk-b2" disabled={actionLoading === line.id} onClick={() => resumePayment(line.id)}>ชำระต่อ</button>}
                        <AskOnce
                          label="ทิ้งรายการนี้" name={`${line.title} ${line.day}`} question={`ทิ้งรายการชำระเงิน ${line.amount} ที่ค้างอยู่? ไม่กระทบการต่ออายุแพ็ก`} yes="ทิ้งรายการนี้" no="เก็บไว้"
                          asking={asking === line.id} onAsk={(on) => setAsking(on ? line.id : null)} busy={actionLoading === line.id} disabled={actionLoading === line.id}
                          onYes={() => void cancelPayment(line.id).then(() => setAsking(null))}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
      {lines.length > shown.length && <button type="button" className="pk-lk" onClick={() => setAll(true)}>ดูอีก {lines.length - shown.length} รายการ</button>}
    </section>
  );
}

export default function BillingSection({ me, result, returnTo, onCredits }: {
  me: MeUserShape;
  result: PaymentResult | null;
  returnTo: string | null;
  onCredits: () => void;
}) {
  const router = useRouter();
  const { usage, wallet, failed, load } = useWhatIsLeft();
  const history = usePaymentHistory();
  const { loadPayments } = history;
  const plan = planOf(me);
  const trial = plan !== "FREE" ? trialUntil(me) : null;
  const trialOver = plan === "FREE" && wallet?.postTrialFree === true;
  const left = usage && allowance(usage);
  const confirmed = result?.state === "confirmed";
  // What was paid for is there now: the numbers and the list are read again.
  useEffect(() => {
    if (!confirmed) return;
    void load();
    loadPayments();
  }, [confirmed, load, loadPayments]);

  const plans = () => router.push(plan === "FREE" ? "/pricing?source=settings_billing" : "/pricing");
  const mustChoose = plan === "FREE" || trial !== null;

  return (
    <>
      {result && <PaymentSlip result={result} returnTo={returnTo} />}
      <div className="se-plan">
        <div>
          <span className="se-tag">แผนของคุณตอนนี้</span>
          <p className="se-big">{trial ? "ทดลองใช้ PRO" : plan === "FREE" ? "ฟรี" : plan}</p>
          <p className="se-under">
            {trial ? `ใช้ได้ถึงวันที่ ${thaiDay(trial)}`
              : trialOver ? "ช่วงทดลองจบแล้ว จะใช้รูป AI และผู้ช่วยเขียนสคริปต์ต่อ เลือกแพ็กเกจก่อน"
                : plan === "BUSINESS" ? "คุณใช้งานแพ็กเกจสูงสุดอยู่แล้ว"
                  : plan === "PRO" ? "อยากได้นาทีมากกว่านี้ ดูแพ็กเกจ BUSINESS"
                    : "แพ็กเกจเปิดให้ใช้รูป AI ผู้ช่วยเขียนสคริปต์ และเอาลายน้ำออก"}
          </p>
          <div className="se-acts">
            {mustChoose
              ? <MainButton icon="clips" quiet={result !== null && result.state !== "failed" && result.state !== "cancelled"} onClick={plans}>ดูแพ็กเกจ</MainButton>
              : <button type="button" className="pk-b2" onClick={plans}>{plan === "BUSINESS" ? "ดูรายละเอียดแพ็กเกจ" : "ดูแพ็กเกจ"}</button>}
          </div>
        </div>
        <div className="se-left" data-state={left?.state}>
          {failed ? <NotRead what="ยังอ่านจำนวนนาทีไม่ได้" onAgain={() => void load()} />
            : !left || !usage ? <Waiting>กำลังนับนาทีที่เหลือ</Waiting>
              : (
                <>
                  <p className="se-big">{left.state === "empty" ? `${left.unit}ของรอบนี้หมดแล้ว` : `เหลือ ${left.left.toLocaleString("en-US")} ${left.unit}`}</p>
                  <Film left={left.left} limit={left.limit} />
                  <p className="se-under">
                    จาก {left.limit.toLocaleString("en-US")} {left.unit} เริ่มนับใหม่วันที่ {thaiDay(usage.resetAt)}
                    {left.state === "empty" && left.unit === "นาที" && CREDITS_LIVE && " ระหว่างนี้ใช้เครดิตทำคลิปต่อได้"}
                  </p>
                </>
              )}
        </div>
      </div>
      <div className="se-lines">
        {CREDITS_LIVE && wallet?.live && (
          <Line title={`เครดิต ${wallet.total.toLocaleString("en-US")}`} action={<button type="button" className="pk-b2" onClick={onCredits}>เติมเครดิต</button>}>
            ใช้เมื่อนาทีของรอบหมด{plan !== "FREE" && " หรือใช้สร้างรูป AI"}
          </Line>
        )}
        <Renewal me={me} />
        <Coupon />
      </div>
      <History history={history} />
      <p className="se-trust"><KitIcon name="ok" />การชำระเงินทุกครั้งเข้ารหัสและประมวลผลอย่างปลอดภัยผ่าน Stripe</p>
    </>
  );
}
