"use client";

/**
 * `/pricing` in the new look: three seats on one floor, and popcorn you can count. The design is `pricing.html` of the
 * approved set 1b. What it knows and does is `usePricing`, shared with the old look.
 */
import { Fragment, useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import {
  Guest, Hall, Kernel, PlanSeat, Popcorn, Rays, SaveTicket, Star, partOf, seatsOf, starParts,
} from "@/components/cinema/cinema";
import { PopcornRain } from "@/components/cinema/rain";
import { SKIN } from "@/components/cinema/people";
import { createFonts } from "@/components/create/create-font";
import { GoButton, Lettering } from "@/components/create/kit";
import { anuphan } from "@/components/layout/poster/poster-font";
import { trackEvent } from "@/lib/client-telemetry";
import { CREDIT_PACK_LIST } from "@/lib/credit-packs";
import { GRANT_BANNER_LINK, grantBannerCopy } from "@/lib/grant-expiry-reminders";
import type { PaidTier } from "@/lib/pricing-period-method";
import { cn } from "@/lib/utils";
import { CodeForm } from "./code-form";
import { PayDialog, trialWords, waysToPay } from "./pay-dialog";
import { isPayable, seatAction, type PlanAction, type PlanKey } from "./plan-action";
import { baht, CONFIG_KEY, fit, planAmount, planDetails, planRows } from "./plan-facts";
import type { Pricing } from "./use-pricing";
import "./prices.css";

const BILLING = "/settings?tab=billing";
const CREATE = "/dashboard";
const vars = (values: Record<string, string | number>) => values as CSSProperties;

function Title({ text, letters = 99, className }: { text: string; letters?: number; className?: string }) {
  return <span className={cn("pk-tt", className)} style={vars({ "--fit": fit(text, letters) })}><Lettering rows={[text]} /></span>;
}
/** Lettering is a picture to readers: the words stand beside it. */
const Said = ({ children }: { children: ReactNode }) => <span className="pr-said">{children}</span>;

// ── The head ───────────────────────────────────────────────────────────────

const FOUNDING = "ราคาผู้ก่อตั้ง";

function FoundingHead({ founding }: { founding: Pricing["founding"] }) {
  const head = useRef<HTMLElement>(null);
  const seats = seatsOf(founding);
  return (
    <header ref={head} className="pr-head cn-sunny">
      <Rays />
      <div className="pr-floor">
        <div className="pr-hall">
          <Hall
            seats={seats}
            scene={() => {
              const node = head.current;
              const star = node?.querySelector(".pr-star");
              if (!node || !star) return null;
              const phone = window.innerWidth <= 760;
              const short = phone && window.innerHeight <= 740;
              const find = (selector: string) => [...node.querySelectorAll(selector)];
              return {
                hall: phone
                  ? short
                    ? { rows: [27, 26, 24, 23], w: 390, top: 26, curve: 8, turn: 4, seed: 7 }
                    : { rows: [17, 16, 17, 16, 17], w: 390, top: 34, curve: 12, turn: 5, tall: 126, seed: 7 }
                  : { rows: [24, 22, 20, 18, 16], w: 800, top: 44, curve: 26, turn: 7, side: 20, seed: 7 },
                behind: [...find(".pr-off, .cn-left"), ...starParts(star), ...(phone && !short ? [partOf(star, .8, 0, .4, .8)] : [])],
                over: find(".pr-cut, .pr-mark .ly.b .rw"),
                floor: node.querySelector(".pr-floor"),
                star: { element: star, at: [.55, .94] },
              };
            }}
          />
        </div>
        <div className="pr-cut" />
      </div>
      <h1 className="pr-mark pk-tt" aria-label={FOUNDING}><Lettering rows={[FOUNDING]} /></h1>
      <p className="pr-off"><span>รายปีลด</span> <Said>{founding.percentOff}%</Said><Title text={`${founding.percentOff}%`} className="red" /></p>
      <p className="cn-left">เหลือ {founding.remaining} จาก {founding.total} ที่นั่ง</p>
      <Star className="pr-star" />
    </header>
  );
}

/** Without the campaign there is no trace of it: red paper and popcorn. */
function PlainHead() {
  return (
    <header className="pr-head pr-red">
      <div className="pr-ground" aria-hidden="true"><i /></div>
      <h1 className="pr-mark pk-tt" aria-label="เดือนนี้จะทำกี่คลิปดี"><Lettering rows={["เดือนนี้", { text: "จะทำกี่คลิปดี", k: 1.24 }]} /></h1>
      <div className="pr-rain"><PopcornRain /></div>
      <div className="pr-floor"><div className="pr-cut" /></div>
    </header>
  );
}

// ── What this visit is about ───────────────────────────────────────────────

/** "Your coupon plan ends soon": the words, link and events of `GrantExpiryBanner`, which is drawn for a dark page. */
function GrantNote({ grant }: { grant: NonNullable<Pricing["expiringGrant"]> }) {
  const { plan, daysLeft, expiresAt } = grant;
  useEffect(() => {
    const key = `hero-grant-banner-viewed:pricing:${expiresAt}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      // Storage denied: counted once per visit to the page.
    }
    trackEvent("grant_expiry_banner_viewed", { properties: { surface: "pricing", plan, daysLeft } });
  }, [plan, daysLeft, expiresAt]);
  return (
    <div className="pr-note pk-pp" data-testid="grant-expiry-banner-pricing">
      <p>{grantBannerCopy(plan, daysLeft).replace(" — ", " ")}</p>
      <Link
        className="pk-b2"
        href={`${GRANT_BANNER_LINK}#plan-${plan.toLowerCase()}`}
        onClick={() => trackEvent("grant_expiry_banner_clicked", { properties: { surface: "pricing", plan, daysLeft } })}
      >
        ต่อสิทธิ์ต่อเนื่อง
      </Link>
    </div>
  );
}

function Notes({ pricing, paying }: { pricing: Pricing; paying: boolean }) {
  const {
    paymentResult, cancelBanner, annualFallback, expiringGrant, unknown, askAgain, problem, busy, once,
    monthlyPriceOf, handleCancelBannerCheckout, handleMonthlyFallbackCheckout, planConfig,
  } = pricing;
  const nameOf = (plan: PaidTier) => planConfig[CONFIG_KEY[plan]].name;
  const plan = cancelBanner?.plan ?? annualFallback?.plan;
  const promptpay = (text: string, period: "monthly" | "annual") => plan && (
    <button type="button" className="pk-b2" aria-disabled={busy || undefined} onClick={() => { if (!busy) once(() => handleCancelBannerCheckout(plan, period)); }}>{text}</button>
  );
  const byMonth = annualFallback && (
    <button
      type="button" className="pk-b2" data-testid="cancel-return-monthly-fallback" aria-disabled={busy || undefined}
      onClick={() => { if (!busy) once(() => handleMonthlyFallbackCheckout(annualFallback.plan, annualFallback.monthlyFallbackMethod)); }}
    >
      เริ่มรายเดือน {baht(monthlyPriceOf(annualFallback.plan))}
    </button>
  );
  return (
    <div className="pr-notes">
      {paymentResult === "success" && <div className="pr-note pk-pp" role="status"><p><b>จ่ายเงินสำเร็จ</b> เปลี่ยนแผนให้เรียบร้อยแล้ว</p></div>}
      {paymentResult === "cancelled" && (
        <div className="pr-note pk-pp" data-testid="cancel-note">
          {cancelBanner ? (
            <p>
              <b>บัตรใช้ไม่ได้? จ่ายด้วย PromptPay แทนได้</b>{" "}
              {cancelBanner.period === "monthly"
                ? `สแกนจ่าย ${baht(monthlyPriceOf(cancelBanner.plan))} ใช้ ${nameOf(cancelBanner.plan)} ได้ 30 วัน ไม่ต้องใช้บัตร`
                : `สแกนจ่ายครั้งเดียว ใช้ ${nameOf(cancelBanner.plan)} ได้ 1 ปี ไม่ต้องใช้บัตร`}
            </p>
          ) : (
            <p>
              <b>ยังไม่ได้จ่ายเงิน</b> กลับมาเลือกแผนได้ทุกเมื่อ
              {annualFallback && (annualFallback.offerAnnualPromptpay ? " จ่ายด้วย PromptPay หรือเริ่มแบบรายเดือนก็ได้" : " เริ่มแบบรายเดือนก็ได้")}
            </p>
          )}
          <span>
            {cancelBanner ? promptpay("จ่ายด้วย PromptPay", cancelBanner.period) : annualFallback?.offerAnnualPromptpay && promptpay("PromptPay รายปี", "annual")}
            {(!cancelBanner || cancelBanner.period === "annual") && byMonth}
          </span>
        </div>
      )}
      {paymentResult !== "cancelled" && paymentResult !== "success" && annualFallback?.reason === "checkout_recovery" && (
        <div className="pr-note pk-pp" data-testid="checkout-recovery-fallback-banner">
          <p><b>เลือกวิธีจ่ายที่สะดวกสำหรับ {nameOf(annualFallback.plan)}</b> PromptPay รายปีไม่ต้องใช้บัตร หรือเริ่มแบบรายเดือนก่อนก็ได้</p>
          <span>{promptpay("PromptPay รายปี", "annual")}{byMonth}</span>
        </div>
      )}
      {expiringGrant && expiringGrant.daysLeft > 0 && <GrantNote grant={expiringGrant} />}
      {unknown && (
        <div className="pr-note pk-pp" role="alert">
          <p><b>ดูแผนของคุณไม่ได้ตอนนี้</b> ลองอีกครั้งก่อนเลือกแผน</p>
          <button type="button" className="pk-b2" onClick={askAgain}>ลองอีกครั้ง</button>
        </div>
      )}
      {/* The payment window says its own problems. */}
      {!paying && <p className="pr-say" role="alert">{problem}</p>}
      {!paying && <p className="pr-say" role="status">{busy ? "กำลังเปิดหน้าจ่ายเงิน" : ""}</p>}
    </div>
  );
}

// ── By the month or by the year ────────────────────────────────────────────

function Account({ pricing }: { pricing: Pricing }) {
  const { me, currentPlan, onTrial, daysLeft, planConfig } = pricing;
  if (!me || !currentPlan) return null;
  const [used, limit, unit] = me.minuteQuota
    ? [me.minutesUsed ?? 0, me.minutesLimit ?? 0, "นาที"]
    : [me.usageCount ?? 0, me.usageLimit ?? 0, "คลิป"];
  const meter = limit > 0 ? used >= limit ? `ใช้ครบ ${limit} ${unit}แล้ว` : `ใช้ไป ${used} จาก ${limit} ${unit}` : "";
  if (onTrial) return <p className="pr-me pr-trial"><b>ทดลอง {planConfig.pro.name} เหลือ {daysLeft} วัน</b> {meter}</p>;
  if (currentPlan === "FREE") {
    return me.trialStartedAt
      ? <p className="pr-me"><b>ทดลองครบ 7 วันแล้ว</b> <span>ยังทำคลิปฟรีต่อได้</span> {meter}</p>
      : <p className="pr-me"><b>แผน {planConfig.free.name}</b> {meter}</p>;
  }
  return (
    <p className="pr-me">
      <b>แผน {planConfig[CONFIG_KEY[currentPlan]].name}</b> {meter} <Link className="pk-lk" href={BILLING}>จัดการแผนและเครดิต</Link>
    </p>
  );
}

function Pick({ pricing, campaign }: { pricing: Pricing; campaign: boolean }) {
  const { period, setPeriod, founding, appliedCoupon, setAppliedCoupon, monthlyPromptpayShown } = pricing;
  const trial = trialWords(pricing, period === "annual" || monthlyPromptpayShown ? ["promptpay", "card"] : ["card"]);
  return (
    <div className="pr-pick">
      <Account pricing={pricing} />
      <fieldset className="pr-tog">
        <legend className="pr-said">จ่ายแบบไหน</legend>
        <label><input type="radio" name="pr-period" value="monthly" checked={period === "monthly"} onChange={() => setPeriod("monthly")} />รายเดือน</label>
        <label>
          <input type="radio" name="pr-period" value="annual" checked={period === "annual"} onChange={() => setPeriod("annual")} />รายปี
          {campaign && <span className="pr-tag pr-sun">ลด {founding.percentOff}% สำหรับ {founding.total} คนแรก</span>}
        </label>
      </fieldset>
      {appliedCoupon ? (
        <p className="pr-more">
          <b>ใช้โค้ด {appliedCoupon.code}{appliedCoupon.percentOff !== null && ` ลด ${appliedCoupon.percentOff}%`} แล้ว</b>{" "}
          <button type="button" className="pk-lk" onClick={() => setAppliedCoupon(null)}>เอาออก</button>
        </p>
      ) : trial.length > 0
        ? <p className="pr-more pr-keep">{trial.map((part) => <Fragment key={part}><span>{part}</span>{" "}</Fragment>)}</p>
        : !campaign && <p className="pr-more"><b>จ่ายปีละครั้ง ได้ใช้ฟรี 2 เดือน</b></p>}
    </div>
  );
}

// ── Three seats on one floor ───────────────────────────────────────────────

const Tag = ({ children, dark }: { children: ReactNode; dark?: boolean }) => <span className={dark ? "pr-tag pr-dark" : "pr-tag"}>{children}</span>;

function FreeSeat({ pricing }: { pricing: Pricing }) {
  const { planConfig, me, currentPlan, onTrial, minuteQuotaEnabled, actionFor } = pricing;
  const { name } = planConfig.free;
  const action = actionFor("FREE");
  const month = planAmount("FREE", minuteQuotaEnabled);
  const trial = planAmount("FREE", minuteQuotaEnabled, true);
  const left = me?.minuteQuota ? (me.minutesLimit ?? trial.amount) - (me.minutesUsed ?? 0) : (me?.usageLimit ?? trial.amount) - (me?.usageCount ?? 0);
  return (
    <section className="pr-seat pr-free" id="plan-free" aria-label={name}>
      <PlanSeat plan="FREE" className="pr-fur" />
      <div className="pr-on">
        {(onTrial || currentPlan === "FREE") ? <Tag dark>แผนของคุณตอนนี้</Tag> : planConfig.free.badge && <Tag>{planConfig.free.badge}</Tag>}
        <h2 className="pr-name"><Said>{name}</Said><Title text={name} letters={4} className="red sm" /></h2>
        <p className="pr-price"><Said>฿0</Said><Title text="฿0" className="red" /></p>
        <p className="pr-terms">
          {onTrial ? <span>ทดลองใช้ฟรี <b>เหลือ {Math.max(0, left)} {trial.unit}</b></span>
            : currentPlan ? <span><b>{month.amount} {month.unit}</b> ใน 30 วัน</span>
              : <span>ทดลองใช้ฟรี <b>{trial.amount} {trial.unit}</b></span>}
        </p>
        {action === "start" ? <Link className="pk-b2 pr-go2" href="/register">ทดลองฟรี 7 วัน</Link>
          : action === "cancel" ? <Link className="pk-b2 pr-go2" href={BILLING}>เปลี่ยนเป็น {name}</Link>
            : action === "current" || onTrial ? <Link className="pk-b2 pr-go2" href={CREATE}>ทำคลิปต่อ</Link>
              : action === "included" && <p className="pr-still">รวมอยู่ในแผนของคุณ</p>}
      </div>
    </section>
  );
}

function PaidSeat({ plan, pricing, onChoose }: { plan: PaidTier; pricing: Pricing; onChoose: (plan: PaidTier, opener: HTMLElement) => void }) {
  const { planConfig, period, currentPlan, onTrial, me, minuteQuotaEnabled, appliedCoupon, displayFor, monthlyPriceOf } = pricing;
  const { name, badge } = planConfig[CONFIG_KEY[plan]];
  const pro = plan === "PRO";
  const year = period === "annual";
  const { final, pct, isFounding } = displayFor(plan);
  // By the month the seat says the list price, as today: a code is counted in the payment window.
  const price = baht(year ? Math.round(final / 12) : monthlyPriceOf(plan));
  const { amount, unit } = planAmount(plan, minuteQuotaEnabled);
  const own = currentPlan === plan && !onTrial;
  const ways = waysToPay(pricing, plan);
  const action = seatAction(ways.map((way) => way.action));
  const Button = pro ? GoButton : PlainButton;
  const tag = own
    ? <Tag dark>แผนของคุณตอนนี้{year && me?.billingPeriod === "monthly" && <><br />จ่ายเดือนละ {baht(monthlyPriceOf(plan))}</>}</Tag>
    : badge || pro ? <Tag>{badge || "แนะนำ"}</Tag> : null;
  const label = action === "founding" && own ? "เปลี่ยนเป็นรายปี" : action === "buy_renew" ? `ต่ออายุ ${name}` : `เลือก ${name}`;
  return (
    <section className={cn("pr-seat", pro ? "pr-pro" : "pr-biz")} id={`plan-${plan.toLowerCase()}`} aria-label={name}>
      <PlanSeat plan={plan} className="pr-fur" />
      <div className="pr-on">
        <div className="pr-top">
          <h2 className="pr-name"><Said>{name}</Said><Title text={name} letters={pro ? 7 : 9} className="sm" /></h2>
          {tag}
        </div>
        <p className="pr-price"><Said>{price}</Said><Title text={price} letters={4} /> <span>ต่อเดือน</span></p>
        <p className="pr-terms"><span>{year ? "จ่ายปีละครั้ง" : "จ่ายเดือนละครั้ง"}</span> <span><b>{amount} {unit}</b> ต่อเดือน</span></p>
        {year && (isFounding ? <SaveTicket percentOff={pct} className="pr-save" /> : appliedCoupon && pct > 0 && <span className="pr-save pr-tag pr-dark">ใช้โค้ดแล้ว ลด {pct}%</span>)}
        {action === "loading" || isPayable(action) ? (
          <Button
            className="pr-go"
            style={vars({ "--fit": fit(label, pro ? 15 : 22) })}
            disabled={action === "loading"}
            // Not "disabled": the focus comes back to it when the payment window is closed.
            aria-disabled={pricing.busy || undefined}
            aria-busy={(action === "loading" && !pricing.unknown) || undefined}
            aria-haspopup={pricing.guest ? undefined : "dialog"}
            aria-label={pricing.guest ? `เข้าสู่ระบบเพื่อเลือก ${name}` : undefined}
            onClick={(event) => { if (!pricing.busy) onChoose(plan, event.currentTarget); }}
          >
            {label}
          </Button>
        ) : action === "manage" ? <Link className="pk-b2 pr-go" href={BILLING}>จัดการแผน</Link>
          : <p className="pr-still pr-go">{STILL[action]}</p>}
      </div>
    </section>
  );
}
const STILL: Partial<Record<PlanAction, string>> = {
  current: "แผนปัจจุบัน",
  included: "รวมอยู่ในแผนของคุณ",
  wait: "เริ่มบัตรได้หลังแพ็กเกจเดิมสิ้นสุด เพื่อรักษาวันคงเหลือ",
  overlap: "PromptPay รายปีเริ่มได้หลังสมาชิกรายเดือนสิ้นสุด",
};
const PlainButton = ({ className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) => <button type="button" className={cn("pk-b2", className)} {...rest} />;

/** What you get: popcorn you can count, and the rest in short lines. */
function Gets({ plan, pricing }: { plan: PlanKey; pricing: Pricing }) {
  const { planConfig, minuteQuotaEnabled, currentPlan, onTrial } = pricing;
  const tier = planConfig[CONFIG_KEY[plan]];
  const trial = plan === "FREE" && (!currentPlan || onTrial);
  const { amount, unit } = planAmount(plan, minuteQuotaEnabled, trial);
  const more = planDetails(plan, tier);
  const key = <p className="pr-key"><Kernel /><span>ป๊อปคอร์น 1 เม็ด<br />คือคลิปยาว 1 นาที</span></p>;
  return (
    <section className={cn("pr-get", `pr-get-${CONFIG_KEY[plan]}`)} aria-label={`${tier.name} ได้อะไรบ้าง`}>
      {minuteQuotaEnabled && plan !== "BUSINESS" && key}
      <div className="pr-pop">
        <Popcorn minutes={amount} unit="calc(.76 * var(--s))" />
        <p>
          <b>{amount} {unit}</b>{" "}
          {plan === "FREE" && !trial ? "ใน 30 วัน"
            : unit === "คลิป" ? "สูงสุดใน 30 วัน"
              : <><span>ประมาณ {amount} คลิป</span> <span>คลิปละ 1 นาที</span></>}
        </p>
      </div>
      {tier.tagline && <p className="pr-for">{tier.tagline}</p>}
      <ul className="pr-list">
        {planRows(plan, { features: tier.features, minuteQuota: minuteQuotaEnabled, trial }).map(([count, what]) => <li key={count + what}><b>{count}</b> {what}</li>)}
      </ul>
      {more.length > 0 && (
        <details className="pr-all">
          <summary>ดูทั้งหมดที่ได้</summary>
          <ul>{more.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

// ── Below the seats ────────────────────────────────────────────────────────

function Credits({ pricing }: { pricing: Pricing }) {
  const { currentPlan, onTrial, planConfig } = pricing;
  return (
    <section className="pr-credits" aria-labelledby="pr-credits">
      <h2 id="pr-credits">เครดิตไม่พอ เติมได้</h2>
      <p>เครดิตที่ซื้อเพิ่มไม่มีวันหมดอายุ ใช้ทำภาพ AI (2 เครดิตต่อภาพ สำหรับ {planConfig.pro.name} และ {planConfig.business.name}) หรือเติมนาทีที่เกิน (2 เครดิตต่อนาที)</p>
      {currentPlan === "FREE" && !onTrial && (
        <p>ใช้แผน {planConfig.free.name} อยู่ใช่ไหม? {planConfig.pro.name} คุ้มกว่าซื้อเครดิตแยก และได้ 50 เครดิตทุกเดือน <a className="pk-lk" href="#plan-pro">ดู {planConfig.pro.name}</a></p>
      )}
      <ul className="pr-packs">
        {CREDIT_PACK_LIST.map((pack) => (
          <li key={pack.id}>
            <b>{pack.credits.toLocaleString("en-US")} เครดิต</b>
            <span>ภาพ AI {pack.aiImages.toLocaleString("en-US")} ภาพ{pack.bonusPct > 0 && ` แถม ${pack.bonusPct}%`}</span>
            <b>{baht(pack.baht)}</b>
            <Link className="pk-b2" href="/settings?tab=billing#credits" aria-label={`เติม ${pack.credits} เครดิต`}>เติม</Link>
          </li>
        ))}
      </ul>
      <p>เครดิตไม่เปิดความสามารถเพิ่ม ใช้อะไรได้บ้างขึ้นกับแผนของคุณ</p>
    </section>
  );
}

function Questions({ pricing, campaign }: { pricing: Pricing; campaign: boolean }) {
  const { founding, monthlyPromptpayShown, preserveTrialOnConvert, planConfig } = pricing;
  const questions: [string, string][] = [
    ["PromptPay ต่างจากบัตรอย่างไร", `PromptPay สแกนด้วยแอปธนาคาร จ่ายครั้งเดียว${monthlyPromptpayShown ? " เลือกได้ทั้ง 30 วันและ 1 ปี" : " ใช้ได้ 1 ปี"} ไม่ตัดเงินอัตโนมัติ ใกล้ครบแล้วค่อยต่อเอง ส่วนบัตรต่อให้อัตโนมัติ และยกเลิกเองได้ทุกเมื่อ`],
    ...(campaign ? [["ราคาผู้ก่อตั้งคิดเงินอย่างไร", `เลือกรายปีในช่วง ${founding.total} ที่นั่งแรก ระบบลดให้ ${founding.percentOff}% จากราคารายปีปกติทันที ไม่ต้องกรอกโค้ด จ่ายด้วย PromptPay หรือบัตรก็ได้`] as [string, string]] : []),
    ...(preserveTrialOnConvert ? [["สมัครตอนยังทดลองอยู่ วันที่เหลือหายไหม", "ไม่หาย ระบบเก็บวันทดลองที่เหลือไว้ให้ครบ แล้วเริ่มนับรอบของแผนใหม่ต่อจากนั้น ยกเว้นจ่ายด้วยบัตรตอนเหลือไม่ถึง 2 วัน รอบใหม่จะเริ่มทันที"] as [string, string]] : []),
    ["เครดิตที่ได้ทุกเดือนต่างจากเครดิตที่ซื้อเพิ่มอย่างไร", `${planConfig.pro.name} ได้ 50 เครดิต และ ${planConfig.business.name} ได้ 150 เครดิตทุกเดือน เริ่มนับใหม่ทุกรอบ ส่วนเครดิตที่ซื้อเพิ่มไม่มีวันหมดอายุ ระบบใช้เครดิตที่ได้ฟรีก่อนเสมอ`],
    ["ยกเลิกหรือเปลี่ยนแผนเองได้ไหม", "ได้ทุกเมื่อ ที่หน้าโปรไฟล์และการตั้งค่า ในส่วนแผนและการจ่ายเงิน หลังยกเลิกยังใช้ต่อได้จนครบรอบที่จ่ายไว้"],
    ["จ่ายแล้วใช้ได้เมื่อไร มีใบเสร็จไหม", "จ่ายสำเร็จแล้ว ระบบเปลี่ยนแผนและเติมเครดิตให้ภายในไม่กี่วินาที ใบเสร็จดาวน์โหลดได้ในหน้าการตั้งค่า ส่วนแผนและการจ่ายเงิน"],
  ];
  return (
    <section className="pr-ask" aria-labelledby="pr-ask">
      <h2 id="pr-ask">ก่อนสมัคร</h2>
      {questions.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}
    </section>
  );
}

// ── The page ───────────────────────────────────────────────────────────────

export default function PricingPage({ pricing }: { pricing: Pricing }) {
  const { founding, foundingMember, appliedCoupon, setAppliedCoupon, me, userChecked, currentPlan, forgetProblem, handleUpgrade, stopPaying } = pricing;
  const [chosen, setChosen] = useState<{ plan: PaidTier; opener: HTMLElement } | null>(null);
  // A code takes the place of the founding price, so nothing yellow stays (as today). A member has a seat already and
  // gets no second one: where the founding price holds for a member, the seat of that plan says so.
  const campaign = founding.active && founding.remaining > 0 && !foundingMember && !appliedCoupon;

  // The page arrives after the address was read, so it goes to the plan of the address itself.
  useEffect(() => {
    if (/^#plan-(free|pro|business)$/.test(window.location.hash)) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, []);

  const choose = (plan: PaidTier, opener: HTMLElement) => {
    forgetProblem();
    // Nobody is signed in: the account comes first.
    if (userChecked && !currentPlan) void handleUpgrade(plan);
    else setChosen({ plan, opener });
  };
  return (
    <div className={cn("ve-no-padding pk pr", createFonts, anuphan.variable, !campaign && "pr-out", me && "pr-noted")}>
      <div className="pr-view">
        {campaign ? <FoundingHead founding={founding} /> : <PlainHead />}
        {!pricing.guest && <Notes pricing={pricing} paying={chosen !== null} />}
        <Pick pricing={pricing} campaign={campaign} />
        <div className="pr-plans">
          <PaidSeat plan="PRO" pricing={pricing} onChoose={choose} />
          <Gets plan="PRO" pricing={pricing} />
          <PaidSeat plan="BUSINESS" pricing={pricing} onChoose={choose} />
          <Gets plan="BUSINESS" pricing={pricing} />
          <FreeSeat pricing={pricing} />
          <Gets plan="FREE" pricing={pricing} />
        </div>
        <div className="pr-foot">
          <div className="pr-way">
            <Guest who={{ hair: "tails", arms: "phone", cloth: "#00d5c8", skin: SKIN[1] }} />
            <p><b>PromptPay</b> จ่ายครั้งเดียว ไม่ตัดอัตโนมัติ</p>
          </div>
          <div className="pr-way">
            <Guest who={{ hair: "gran", hairColour: "#ffffff", arms: "card", cloth: "#ffffff", pattern: "stripes", patternColour: "#ff3d1f", skin: SKIN[0] }} />
            <p><b>บัตร</b> ต่ออัตโนมัติ ยกเลิกได้ทุกเมื่อ</p>
          </div>
        </div>
        <div className="pr-rest">
          {!pricing.guest && !appliedCoupon && <CodeForm onDiscount={(coupon) => { setAppliedCoupon(coupon); document.querySelector(".pr-pick")?.scrollIntoView({ block: "center" }); }} />}
          {!pricing.guest && process.env.NEXT_PUBLIC_CREDITS_LIVE === "1" && <Credits pricing={pricing} />}
          <Questions pricing={pricing} campaign={campaign} />
        </div>
      </div>
      {chosen && <PayDialog pricing={pricing} plan={chosen.plan} opener={chosen.opener} onClose={() => { stopPaying(); forgetProblem(); setChosen(null); }} />}
    </div>
  );
}
