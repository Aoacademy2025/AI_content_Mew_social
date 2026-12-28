"use client";

/**
 * The public page of the campaign "ราคาผู้ก่อตั้ง" (`campaign.html` of the approved set 1b). It knows nothing but its
 * props: with seats left it sells the price for a year, without them it says so and leads to the free trial.
 */
import { Fragment, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { FullHall, Guest, Hall, Kernel, PlanSeat, Popcorn, Rays, SaveTicket, Star, partOf, seatsOf, starParts } from "@/components/cinema/cinema";
import { InkAccent, PrintRim } from "@/components/cinema/ink-accent";
import { GoLink } from "@/components/cinema/go-link";
import { SKIN } from "@/components/cinema/people";
import { createFonts } from "@/components/create/create-font";
import { Lettering } from "@/components/create/kit";
import { anuphan } from "@/components/layout/poster/poster-font";
import "@/components/layout/poster/poster.css";
import type { TierData } from "@/lib/plan-config";
import { computeDisplayPrice } from "@/lib/pricing-display";
import type { PaidTier } from "@/lib/pricing-period-method";
import { cn } from "@/lib/utils";
import { baht, CONFIG_KEY, fit, planAmount } from "./plan-facts";
import "./founding.css";

export type FoundingPageProps = {
  /** `foundingStatus()`. No seats at all (`total` 0) = there is no campaign. */
  founding: { active: boolean; remaining: number; total: number; percentOff: number };
  plans: Record<"pro" | "business", Pick<TierData, "name" | "badge" | "price">>;
  minuteQuota: boolean;
};

const vars = (values: Record<string, string | number>) => values as CSSProperties;
const RED = "#ff3d1f";
const COAL = "#2b2927";
const Said = ({ children }: { children: ReactNode }) => <span className="cn-said">{children}</span>;
const Title = ({ text, letters = 99, className }: { text: string; letters?: number; className?: string }) =>
  <span className={cn("pk-tt flat", className)} style={vars({ "--fit": fit(text, letters) })}><Lettering rows={[text]} /></span>;
/** Words that stay together when the line breaks. */
const Parts = ({ of }: { of: string[] }) => <>{of.map((part, index) => <Fragment key={index}>{index > 0 && " "}<span>{part}</span></Fragment>)}</>;

// ── The poster: one picture fills the screen ───────────────────────────────

/** `[x, y, size, turn]` from the middle of a wide screen, and `[x, y]` on a phone. */
const FLYING: [number, number, number, number, [number, number]?][] = [
  [-644, 296, 62, 20, [-178, 104]], [-664, 186, 40, 80, [160, 132]],
];

function Poster({ founding, open, pro }: { pro: FoundingPageProps["plans"]["pro"]; founding: FoundingPageProps["founding"]; open: boolean }) {
  const poster = useRef<HTMLElement>(null);
  const { total, remaining, percentOff } = founding;
  const full = !open && total > 0;
  const monthly = Math.round(computeDisplayPrice({ monthlyPrice: pro.price, period: "annual", coupon: null, founding }).final / 12);
  const rows = open
    ? [{ text: "ราคา", k: 1.22 }, { text: "ผู้ก่อตั้ง", k: 1.12 }]
    : full ? [{ text: `ครบ ${total} ที่แล้ว` }, { text: "ขอบคุณทุกคน", k: .9 }] : [{ text: "ราคาผู้ก่อตั้ง" }, { text: "ปิดรับแล้ว", k: .9 }];
  const find = (selector: string) => [...(poster.current?.querySelectorAll(selector) ?? [])];
  return (
    <section ref={poster} className={cn("cn-poster cn-sunny", open ? "cn-open" : full ? "cn-full" : "cn-none")}>
      <Rays />
      <header className="cn-head">
        {/* eslint-disable-next-line @next/next/no-img-element -- a small svg, as in the frame of the app */}
        <Link href="/" className="cn-logo"><img src="/brand/logo-row.svg" alt="HERO AI Creator Studio" width={261} height={24} /></Link>
        <Link href="/login" className="cn-in">เข้าสู่ระบบ</Link>
      </header>
      {open && <p className="cn-what">ทำคลิปสั้นพร้อมเสียงไทยและซับ</p>}
      <h1 className="cn-mark pk-tt" aria-label={open ? "ราคาผู้ก่อตั้ง" : rows.map(({ text }) => text).join(" ")}>
        {open ? rows.map(({ text, k }) => <span key={text} className="rw" style={vars({ "--k": k ?? 1 })}>{text}</span>) : <Lettering rows={rows} />}
      </h1>
      {open
        ? <p className="cn-off"><span>รายปีลด</span> <Said>{percentOff}%</Said><Title text={`${percentOff}%`} className="red" /> <span className="cn-first">สำหรับ {total} คนแรก</span></p>
        : <p className="cn-off">{full ? "ราคาผู้ก่อตั้งเต็มแล้ว" : "ตอนนี้ไม่มีราคาผู้ก่อตั้ง"} ยังทดลองใช้ฟรีได้</p>}
      {open && <>
        <p className="cn-average">{pro.name} เฉลี่ย <b>{baht(monthly)} ต่อเดือน</b> เมื่อจ่ายรายปี</p>
        {["boat", "girl"].map((clip) => (
          <div key={clip} className="cn-photo" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- small, pre-sized local clip posters */}
            <img src={`/home/first/${clip}.webp`} alt="" width={180} height={320} />
            <PrintRim />
          </div>
        ))}
      </>}
      <div className="cn-act">
        {open ? <GoLink href="/pricing">จองที่นั่งของคุณ</GoLink> : <GoLink href="/register">ทดลองใช้ฟรี 7 วัน</GoLink>}
        {open && <p className="cn-left">เหลือ {remaining} จาก {total} ที่นั่ง</p>}
      </div>
      {open && (
        <div className="cn-fly" aria-hidden="true">
          {FLYING.map(([x, y, w, r, phone]) => (
            <i key={x} data-wide={phone ? undefined : ""} style={vars({ "--x": x, "--y": y, "--w": w, "--r": `${r}deg`, "--mx": phone?.[0] ?? 0, "--my": phone?.[1] ?? 0 })}><Kernel /></i>
          ))}
        </div>
      )}
      <div className="cn-room">
        {open && (
          <Hall
            seats={seatsOf(founding)}
            scene={() => {
              const star = poster.current?.querySelector(".cn-boy");
              if (!star) return null;
              const phone = window.innerWidth <= 760;
              const short = phone && window.innerHeight <= 740;
              return {
                hall: phone
                  ? { rows: [14, 13, 14, 13, 14, 13], w: 437, top: 40, curve: 26, turn: 7, tall: short ? 200 : 250, seed: 5 }
                  : { rows: [26, 23, 20, 17, 14], w: 1440, top: 90, curve: 104, turn: 12, tall: 400, grow: 3, seed: 5 },
                behind: [...find(".cn-act .cn-go, .cn-left, .cn-off, .cn-average, .cn-photo"), ...starParts(star), ...(phone ? [partOf(star, .52, .04, .7, .76)] : [])],
                over: find(".cn-mark > .rw, .cn-mark .ly.b .rw, .cn-fly i"),
                floor: poster.current,
                star: { element: star, at: [.55, .94] },
              };
            }}
          />
        )}
        {full && (
          <FullHall
            seats={{ total, taken: total }}
            room={() => {
              const paper = poster.current?.getBoundingClientRect();
              const button = poster.current?.querySelector(".cn-act .cn-go")?.getBoundingClientRect();
              const hall = poster.current?.querySelector(".cn-room")?.getBoundingClientRect();
              if (!paper || !button || !hall) return null;
              const phone = window.innerWidth <= 760;
              return {
                width: hall.width, height: paper.height - 3 - (button.bottom - paper.top + (phone ? 20 : 22)),
                slope: phone ? 0 : 1.5, zig: phone ? .2 : 0, curve: phone ? 8 : 64, turn: phone ? 3 : 5, calm: 3, seed: 5,
              };
            }}
          />
        )}
      </div>
      {!full && <div className="cn-boy" aria-hidden="true"><Star />{open && <InkAccent kind="pop" />}</div>}
    </section>
  );
}

// ── What you get: red paper and three real clips ───────────────────────────

/** Plays only while it can be seen, and never for a person who asked for less motion. */
function Clip({ name }: { name: string }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = video.current;
    if (!node || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void node.play().catch(() => {});
      else node.pause();
    }, { threshold: .25 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="cn-clip">
      <video ref={video} muted loop playsInline preload="none" poster={`/create/${name}/small.jpg`} src={`/create/${name}/small.mp4`} width={360} height={640} aria-hidden="true" tabIndex={-1} />
    </div>
  );
}

const PEEK = "-46 -106 92 108";
function Gets({ pro, minuteQuota }: { pro: string; minuteQuota: boolean }) {
  const { amount, unit } = planAmount("PRO", minuteQuota);
  return (
    <section className="cn-gets">
      <div className="cn-dots" aria-hidden="true"><i /></div>
      <h2 className="pk-tt" aria-label="นั่งแล้วได้อะไร"><Lettering rows={["นั่งแล้ว", { text: "ได้อะไร", k: 1.14 }]} /></h2>
      <Guest className="cn-watch" who={{ hair: "long", arms: "popcorn", cloth: "#ffffff", pattern: "stripes", patternColour: RED, skin: SKIN[1] }} />
      <article>
        <div className="cn-frame">
          <Guest className="cn-peek" box={PEEK} who={{ hair: "bun", arms: "both", cloth: "#ffffff", pattern: "collar", skin: SKIN[1] }} />
          <Clip name="unboxing" />
          <p className="cn-script pk-pp"><b>สคริปต์</b>ของมาส่งแล้ว<br />มาแกะดูกัน</p>
        </div>
        <div className="cn-words">
          <h3><Parts of={["สคริปต์เดียว", "ได้คลิปพร้อมลง"]} /></h3>
          <p><Parts of={["มีเสียงไทย", "ภาพประกอบ", "และซับในคลิปเดียว"]} /></p>
        </div>
      </article>
      <article>
        <div className="cn-frame">
          <Clip name="first-100k" />
          <div className="cn-pops"><Popcorn minutes={amount} /></div>
        </div>
        <div className="cn-words">
          <h3><Parts of={[`${amount} ${unit}`, "ใน 30 วัน"]} /></h3>
          {minuteQuota
            ? <p><Parts of={[`แผน ${pro} ทำได้`, `ราว ${amount} คลิป`, "คลิปละ 1 นาที"]} /></p>
            : <p><Parts of={["สูงสุดของ", `แผน ${pro}`]} /></p>}
        </div>
      </article>
      <article>
        <div className="cn-frame">
          <Guest className="cn-peek" box={PEEK} who={{ hair: "cap", cap: "#fff8ee", arms: "left", cloth: COAL, pattern: "stripes", patternColour: "#fff8ee", skin: SKIN[2] }} />
          <Clip name="rainy-chat" />
          <p className="cn-say pk-pp">ทำคลิปเรื่องนี้<br />ให้หน่อย</p>
        </div>
        <div className="cn-words">
          <h3><Parts of={["สั่งทำคลิป", "ในแชท AI"]} /></h3>
          <p><Parts of={["พิมพ์บอก", "เหมือนคุยกับเพื่อน", "แล้วรอรับคลิป"]} /></p>
        </div>
      </article>
    </section>
  );
}

// ── Two seats, two prices ──────────────────────────────────────────────────

function Seat({ plan, open, ...props }: FoundingPageProps & { plan: PaidTier; open: boolean }) {
  const { name, badge, price } = props.plans[plan === "PRO" ? "pro" : "business"];
  const pro = plan === "PRO";
  // The price of one month only. The sum for a year is said in the payment window of /pricing, before anybody pays.
  const { final, pct } = computeDisplayPrice({ monthlyPrice: price, period: "annual", coupon: null, founding: open ? props.founding : null });
  const month = baht(Math.round(final / 12));
  const href = `/pricing#plan-${CONFIG_KEY[plan]}`;
  const label = `${open ? "จองที่นั่ง" : "ดูแผน"} ${name}`;
  const { amount, unit } = planAmount(plan, props.minuteQuota);
  return (
    <>
      <article className={cn("cn-seat", pro ? "cn-pro" : "cn-biz")}>
        <PlanSeat plan={plan} className="cn-fur" />
        <div className="cn-on">
          <div className="cn-top">
            <h3><Said>{name}</Said><Title text={name} letters={pro ? 7 : 9} className="sm" /></h3>
            {(badge || pro) && <span className="cn-tag">{badge || "แนะนำ"}</span>}
          </div>
          <p className="cn-price"><Said>{month}</Said><Title text={month} letters={4} /> <span>ต่อเดือน</span></p>
          <p className="cn-once">จ่ายปีละครั้ง</p>
          {open && <SaveTicket percentOff={pct} className="cn-half" />}
          {pro
            ? <GoLink className="cn-buy" href={href} style={vars({ "--fit": fit(label, 17) })}>{label}</GoLink>
            : <Link className="pk-b2 cn-buy" href={href}>{label}</Link>}
        </div>
      </article>
      <p className={cn("cn-min", pro ? "cn-min-pro" : "cn-min-biz")}><b>{amount} {unit}</b> ใน 30 วัน</p>
    </>
  );
}

function Seats({ open, ...props }: FoundingPageProps & { open: boolean }) {
  const { percentOff, total } = props.founding;
  const [first, second] = open ? ["เลือก", "ที่นั่ง"] : ["ราคา", "ปกติ"];
  return (
    <section className="cn-two">
      <div className="cn-side">
        <h2 className="pk-tt red" aria-label={first + second}><Lettering rows={[first, { text: second, k: 1.2 }]} /></h2>
        <p><Parts of={open ? [`ราคารายปี ลด ${percentOff}%`, `สำหรับ ${total} คนแรก`] : ["จ่ายปีละครั้ง", "ได้ใช้ฟรี 2 เดือน"]} /></p>
        <Link className="pk-lk" href="/pricing">ดูว่าแต่ละแผนได้อะไรบ้าง</Link>
      </div>
      <Seat {...props} plan="PRO" open={open} />
      <Seat {...props} plan="BUSINESS" open={open} />
    </section>
  );
}

// ── Four people ask ────────────────────────────────────────────────────────

function Asked({ founding, plans, open }: FoundingPageProps & { open: boolean }) {
  const { percentOff, total } = founding;
  const month = baht(Math.round(computeDisplayPrice({ monthlyPrice: plans.pro.price, period: "annual", coupon: null, founding: null }).final / 12));
  const pay: [string, string[]] = ["จ่ายอย่างไร", ["PromptPay จ่ายครั้งเดียว", "หรือบัตรที่ต่ออัตโนมัติ"]];
  const trial: [string, string[]] = ["อยากลองก่อน", ["ได้เลย ใช้ฟรี 7 วัน", "ไม่ต้องใช้บัตร"]];
  const questions: [string, string[]][] = open
    ? [[`ลด ${percentOff}% ของอะไร`, [`ราคารายปีของ ${plans.pro.name}`, `หรือ ${plans.business.name}`]], ["หมดเมื่อไร", [`เมื่อครบ ${total} ที่นั่ง`, "ไม่มีกำหนดวัน"]], pay, trial]
    : [[total > 0 ? "เต็มแล้ว สมัครได้ไหม" : "ยังสมัครได้ไหม", ["ได้ ราคาปกติเริ่มที่", `${month} ต่อเดือน เมื่อจ่ายรายปี`]], ["จ่ายรายปีได้อะไร", ["จ่ายปีละครั้ง", "ได้ใช้ฟรี 2 เดือน"]], pay, trial];
  const people = [
    { hair: "tails", arms: "right", cloth: "#00d5c8" },
    { hair: "tuft", arms: "popcorn", cloth: "#ffffff", pattern: "stripes", patternColour: RED, skin: SKIN[2], mouth: "smile" },
    { hair: "gran", hairColour: "#ffffff", arms: "phone", cloth: COAL, skin: SKIN[0] },
    { hair: "veil", hairColour: "#ffffff", arms: "both", cloth: RED, skin: SKIN[1] },
  ] as const;
  return (
    <section className="cn-ask cn-sunny">
      <Rays />
      <h2 className="pk-tt" aria-label="ถามมา ตอบเลย"><Lettering rows={["ถามมา ตอบเลย"]} /></h2>
      <div className="cn-four">
        {questions.map(([question, answer], index) => (
          <article key={question}>
            <div className="cn-bubble pk-pp"><h3>{question}</h3><p><Parts of={answer} /></p></div>
            <Guest who={people[index]} />
          </article>
        ))}
      </div>
    </section>
  );
}

/** On a phone, a bar at the foot of the screen while no main button is in sight. */
function Follow({ founding, open }: { founding: FoundingPageProps["founding"]; open: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = bar.current;
    const page = node?.parentElement;
    if (!node || !page) return;
    const seen = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting) seen.add(target);
        else seen.delete(target);
      }
      const up = seen.size === 0 && window.scrollY > 200;
      node.toggleAttribute("data-up", up);
      node.inert = !up;
    }, { threshold: .2 });
    page.querySelectorAll(".cn-act .cn-go, .cn-pro .cn-go").forEach((button) => observer.observe(button));
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={bar} className="cn-follow" inert>
      <p>{open ? <><b>รายปีลด {founding.percentOff}%</b> เหลือ {founding.remaining} ที่นั่ง</> : <><b>ทดลองใช้ฟรี</b> 7 วัน ไม่ต้องใช้บัตร</>}</p>
      <GoLink href={open ? "/pricing" : "/register"}>{open ? "จองที่นั่ง" : "เริ่มเลย"}</GoLink>
    </div>
  );
}

export function FoundingPage(props: FoundingPageProps) {
  const { founding, plans, minuteQuota } = props;
  const open = founding.active && founding.remaining > 0;
  return (
    <div className={cn("pk cn-page", !open && !founding.total && "cn-plain", createFonts, anuphan.variable)}>
      <main>
        <Poster founding={founding} open={open} pro={plans.pro} />
        <Gets pro={plans.pro.name} minuteQuota={minuteQuota} />
        <Seats {...props} open={open} />
        <Asked {...props} open={open} />
      </main>
      <footer className="cn-end">
        <span>HERO AI Creator Studio</span>
        <Link className="pk-lk" href="/pricing">ดูแพ็กเกจทั้งหมด</Link>
        <Link className="pk-lk" href="/">หน้าแรก</Link>
      </footer>
      <Follow founding={founding} open={open} />
    </div>
  );
}
