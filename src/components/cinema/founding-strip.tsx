"use client";

/**
 * The founding price inside the product: a small strip, or a thin bar. Give it what `foundingStatus()` says; without
 * the campaign, or with no seat left, it is not there. Who sees it and what closing it means is for the page that uses it.
 */
import { useId } from "react";
import Link from "next/link";
import "@/components/create/kit.css";
import { KitIcon, Lettering } from "@/components/create/kit";
import { Guest, Star } from "./cinema";

const TITLE = "ราคาผู้ก่อตั้ง";

export function FoundingStrip({ kind = "strip", founding, href = "/pricing", onClose }: {
  kind?: "strip" | "bar";
  founding: { active: boolean; remaining: number; total: number; percentOff: number };
  href?: string;
  onClose: () => void;
}) {
  const titleId = useId();
  if (!founding.active || founding.remaining <= 0) return null;
  const bar = kind === "bar";
  return (
    <div className="cn-offer">
      <aside className="cn-strip pk-pp" data-kind={kind} aria-labelledby={titleId}>
        <span className="cn-strip-boy">
          {bar
            ? <Guest who={{ hair: "tuft", arms: "both", cloth: "#ffffff", pattern: "stripes" }} box="-44 -96 88 101" />
            : <Star room="strip" />}
        </span>
        {!bar && <h2 id={titleId} className="cn-strip-name pk-tt" aria-label={TITLE}><Lettering rows={[TITLE]} /></h2>}
        <p>
          <b id={bar ? titleId : undefined}>{bar && `${TITLE} `}รายปีลด {founding.percentOff}%</b>
          <span>เหลือ {founding.remaining} จาก {founding.total} ที่นั่ง</span>
        </p>
        <Link className={bar ? "pk-lk" : "pk-b2"} href={href}>ดูราคา</Link>
        <button type="button" className="cn-strip-x" aria-label="ปิดข้อเสนอนี้" onClick={onClose}><KitIcon name="x" /></button>
      </aside>
    </div>
  );
}
