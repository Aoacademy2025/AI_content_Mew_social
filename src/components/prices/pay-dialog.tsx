"use client";

/** After a plan is chosen: what it costs now, and by PromptPay or by card. The one place that says the sum for a year. */
import type { CSSProperties } from "react";
import { PayCard, PayPhone } from "@/components/cinema/cinema";
import { Sheet } from "@/components/create/sheet";
import { PRESERVE_TRIAL_CONVERT_LINE } from "@/lib/preserve-trial";
import type { PaidTier, PaymentMethod } from "@/lib/pricing-period-method";
import { isPayable, type PlanAction } from "./plan-action";
import { baht, CONFIG_KEY, fit } from "./plan-facts";
import { PRICING_DEFAULT_RECURRING, type Pricing } from "./use-pricing";

/** The ways to pay that this plan shows for the chosen period, the one that is chosen already first. */
export function waysToPay(pricing: Pricing, plan: PaidTier): { way: PaymentMethod; action: PlanAction }[] {
  const { period, monthlyPromptpayOffered, methodFor, actionFor } = pricing;
  const ways: PaymentMethod[] = period === "monthly"
    ? monthlyPromptpayOffered[plan] ? ["card", "promptpay"] : ["card"]
    : PRICING_DEFAULT_RECURRING ? ["card", "promptpay"] : ["promptpay", "card"];
  const first = methodFor(plan);
  return ways
    .sort((a, b) => Number(b === first) - Number(a === first))
    .map((way) => ({ way, action: actionFor(plan, way) }));
}

/** What becomes of the trial days that are left, true for these ways to pay. In the last two days a card cannot keep them. */
export function trialWords({ onTrial, preserveTrialOnConvert, keepsTrial }: Pricing, ways: PaymentMethod[]): string[] {
  if (!onTrial || !preserveTrialOnConvert) return [];
  if (ways.every(keepsTrial)) return PRESERVE_TRIAL_CONVERT_LINE.split(" — ");
  return [
    "ทดลองเหลือไม่ถึง 2 วัน",
    ...(ways.some(keepsTrial) ? ["จ่ายด้วย PromptPay วันที่เหลือไม่หาย"] : []),
    "จ่ายด้วยบัตรเริ่มรอบใหม่ทันที",
  ];
}

const WHY_NOT: Partial<Record<PlanAction, string>> = {
  overlap: "PromptPay รายปีเริ่มได้หลังสมาชิกรายเดือนสิ้นสุด",
  wait: "เริ่มบัตรได้หลังแพ็กเกจเดิมสิ้นสุด เพื่อรักษาวันคงเหลือ",
  manage: "เปลี่ยนได้ที่หน้าจัดการแผน",
  current: "แผนปัจจุบัน",
  included: "รวมอยู่ในแผนของคุณ",
};

/** What is paid now. It promises nothing about the price of a later year. */
function Sum({ pricing, plan }: { pricing: Pricing; plan: PaidTier }) {
  const { period, displayFor, appliedCoupon } = pricing;
  const { base, final: rounded, pct, isFounding } = displayFor(plan);
  // To the satang, as the payment page takes it.
  const final = pct > 0 ? Math.round(base * (100 - pct)) / 100 : rounded;
  const year = period === "annual";
  const each = year && <span>เดือนละ {baht(Math.round(final / 12))}</span>;
  if (appliedCoupon) {
    return (
      <>
        <p className="pr-sum"><b>{pct > 0 ? `จ่าย ${baht(final)} ครั้งนี้` : `ราคา ${baht(final)} ก่อนใช้โค้ด`}</b>{pct > 0 && each}</p>
        <p>ใช้โค้ด {appliedCoupon.code}{pct > 0 ? ` ลด ${pct}%` : " หน้าจ่ายเงินจะบอกยอดหลังหักโค้ด"}</p>
      </>
    );
  }
  return <p className="pr-sum"><b>จ่าย {baht(final)} {!year ? "ต่อเดือน" : isFounding ? "สำหรับ 1 ปี" : "ต่อปี"}</b>{each}</p>;
}

export function PayDialog({ pricing, plan, opener, onClose }: {
  pricing: Pricing;
  plan: PaidTier;
  opener: HTMLElement | null;
  onClose: () => void;
}) {
  const { planConfig, period, busy, problem, once, handleUpgrade, handleFoundingAnnual } = pricing;
  const year = period === "annual";
  const ways = waysToPay(pricing, plan);
  const converts = ways.some(({ action }) => action === "founding");
  const firstOpen = ways.findIndex(({ action }) => isPayable(action));
  const trial = trialWords(pricing, ways.filter(({ action }) => isPayable(action)).map(({ way }) => way));
  const title = `${planConfig[CONFIG_KEY[plan]].name} ${year ? "รายปี" : "รายเดือน"}`;
  return (
    <div className="pr-paying" style={{ "--fit": fit(title, 16) } as CSSProperties}>
      <Sheet title={title} opener={opener} holds={busy} onClose={onClose}>
        <div className="pr-pay" data-testid="pay-dialog">
          <Sum pricing={pricing} plan={plan} />
          {converts && <p>เปลี่ยนจากรายเดือนที่ใช้อยู่ หน้าถัดไปจะบอกยอดที่ต้องจ่ายจริงก่อนยืนยัน</p>}
          {trial.length > 0 && <p>{trial.join(" ")}</p>}
          <h3>เลือกวิธีชำระเงิน</h3>
          {ways.map(({ way, action }, index) => {
            const open = isPayable(action);
            return (
              <button
                key={way}
                type="button"
                className="pk-b2 pr-pay-way"
                data-way={way}
                data-first={index === firstOpen ? "" : undefined}
                disabled={!open}
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy) once(() => action === "founding" ? handleFoundingAnnual(plan) : handleUpgrade(plan, way));
                }}
              >
                {way === "promptpay" ? <PayPhone className="pr-pay-art" /> : <PayCard className="pr-pay-art" />}
                <span>
                  {way === "promptpay" ? "PromptPay" : "บัตร"}
                  {open
                    ? way === "promptpay"
                      ? <small><i>จ่ายครั้งเดียว</i> {!year && <><i>ใช้ได้ 30 วัน</i>{" "}</>}<i>ไม่ตัดอัตโนมัติ</i></small>
                      : <small><i>ต่ออัตโนมัติ</i> <i>ยกเลิกได้ทุกเมื่อ</i></small>
                    : <small>{WHY_NOT[action]}</small>}
                </span>
              </button>
            );
          })}
          {!year && ways.length === 1 && <p>จ่ายด้วย PromptPay ได้เมื่อเลือกรายปี</p>}
          <p role="alert">{problem}</p>
          <p role="status">{busy ? "กำลังเปิดหน้าจ่ายเงิน" : ""}</p>
        </div>
      </Sheet>
    </div>
  );
}
