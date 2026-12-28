"use client";

/** 5: the prices on a cinema screen. With a campaign it is the campaign's own yellow hall; without one, no word of it is left. */
import Link from "next/link";
import { useRef } from "react";
import { Hall, Rays, Star, seatsOf, starParts } from "@/components/cinema/cinema";
import type { HomeData, HomePrice } from "./home-words";
import { GoLink, PaperLink, Title, cx } from "./parts";
import { useWide } from "./use-home";

const WIDE = { rows: [27, 25, 23, 22, 20, 18], w: 1440, top: 60, curve: 80, turn: 9, seed: 7 };
const PHONE = { rows: [16, 15, 15, 14, 14, 13, 13], w: 390, top: 40, curve: 14, turn: 7, seed: 7 };

function Price({ price, className }: { price: HomePrice; className: string }) {
  return (
    <div className={cx("hm-pl", className, price.month.length > 4 && "hm-long")}>
      <h3 className="hm-pn">{price.name}</h3>
      <Title as="b" className="flat" text={price.month} rows={[price.month]} />
      {price.byMonth && <span className="hm-per"> ต่อเดือน <span className="hm-yr">จ่ายปีละครั้ง</span></span>}
      <p>{price.holds}{price.byMonth && <><i className="hm-sls"> / </i><span className="hm-in-w">รายเดือน {price.byMonth}</span></>}</p>
    </div>
  );
}

export function Prices({ prices, founding }: Pick<HomeData, "prices" | "founding">) {
  const section = useRef<HTMLElement>(null);
  const star = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const scene = () => {
    if (!section.current || !star.current) return null;
    const front = [...section.current.querySelectorAll<HTMLElement>(".hm-scrn, .pk-go, .pk-b2")].filter((element) => element.offsetWidth > 0);
    return { hall: wide ? WIDE : PHONE, behind: [...front, ...starParts(star.current)], floor: section.current, star: { element: star.current, at: [.55, .94] as [number, number] } };
  };
  return (
    <section ref={section} id="pricing" className={cx("hm-ss hm-s5", founding ? "cn-sunny" : "hm-plain")}>
      <div className="hm-bg" />
      {founding ? <><Rays /><div className="hm-hw"><div className="hm-hall"><Hall seats={seatsOf(founding)} scene={scene} shape={wide ? "wide" : "phone"} /></div></div></> : <div className="hm-ground"><i /></div>}
      <div className="hm-bx">
        {founding ? (
          <>
            <Title className="hm-mark flat" text="ราคาผู้ก่อตั้ง" rows={["ราคาผู้ก่อตั้ง"]} />
            <p className="hm-off"><span>รายปีลด</span> <Title as="b" className="flat red" text={`${founding.percentOff}%`} rows={[`${founding.percentOff}%`]} /></p>
            <Link href="/founding" className="cn-left">เหลือ {founding.remaining} จาก {founding.total} ที่นั่ง</Link>
          </>
        ) : <Title className="hm-mark" text="ราคา" rows={["ราคา"]} />}
        <div className="hm-scrn">
          <svg viewBox="0 0 1272 366" preserveAspectRatio="none" aria-hidden="true">
            <path d="M-12 22Q636 60 1258 6L1248 372Q636 338 -2 388Z" fill="#0b0b0b" />
            <path d="M4 8Q636 46 1268 -6L1258 356Q636 322 12 370Z" fill="#fff8ee" stroke="#0b0b0b" strokeWidth="7" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          <Price className="hm-free" price={prices.free} />
          <Price className="hm-pro" price={prices.pro} />
          <Price className="hm-biz" price={prices.business} />
        </div>
        <GoLink href="/pricing">ดูราคาทั้งหมด</GoLink>
        <PaperLink className="hm-m-only" href="/pricing">ดูราคาทั้งหมด</PaperLink>
        {founding && <div ref={star} className="hm-p-star" aria-hidden="true"><Star /></div>}
      </div>
    </section>
  );
}
