"use client";

/** 7: the script becomes a paper plane, and the clips fly behind it. Then the foot of the page. */
import Link from "next/link";
import type { CSSProperties } from "react";
import { TRY, type HomeData } from "./home-words";
import { Clip, GoLink, Title } from "./parts";

const TERMS_URL = "https://app.heroaiengine.com/terms";
const KITES = [
  { src: "/home/clips/rainy-chat.mp4", poster: "/home/art/rest-chat.webp", from: 3, loop: false },
  { src: "/home/clips/chaophraya.mp4" },
  { src: "/home/clips/first-100k.mp4" },
];

export function LastCall({ proof }: { proof: HomeData["proof"]["made"] }) {
  return (
    <section id="start" className="hm-ss hm-s7">
      <div className="hm-bg" /><div className="hm-ground"><i /></div>
      <div className="hm-bx">
        <Title
          text="คลิปถัดไปของคุณ เริ่มจากสคริปต์เดียว" rows={["คลิปถัดไปของคุณ", "เริ่มจากสคริปต์เดียว"]}
          phone={["คลิปถัดไปของคุณ", { text: "เริ่มจาก", k: 1.12 }, { text: "สคริปต์เดียว", k: 1.4 }]}
        />
        <div className="hm-plane">
          {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
          <img src="/home/art/plane.webp" alt="คนสามคนนั่งบนเครื่องบินกระดาษที่พับจากสคริปต์" loading="lazy" />
          {KITES.map((kite, i) => <figure key={kite.src} className={`hm-clip hm-kite hm-k${i + 1}`} style={{ "--n": i } as CSSProperties}><Clip {...kite} /></figure>)}
        </div>
        <GoLink href="/register">{TRY}</GoLink>
        <p className="hm-nb">ไม่ต้องใช้บัตร</p>
        <p className="hm-tot">ลูกค้าทำคลิปสำเร็จแล้ว {proof.count.toLocaleString("en-US")} คลิป <small>{proof.period}</small></p>
      </div>
    </section>
  );
}

export function Foot({ templates }: { templates: boolean }) {
  return (
    <footer className="hm-foot">
      <div>
        <a href={TERMS_URL}>ข้อกำหนดการใช้บริการ</a>
        <a href="https://affiliate.heroaiengine.com/affiliate-program">ร่วมแนะนำ รับค่าตอบแทน 25% ทุกเดือน</a>
        <Link href="/docs/mcp-agent" prefetch={false}>วิธีเชื่อม AI</Link>
        {templates && <Link href="/styles" prefetch={false}>คลังสไตล์</Link>}
        {templates && <Link href="/templates" prefetch={false}>เทมเพลต</Link>}
        <Link href="/login" prefetch={false}>เข้าสู่ระบบ</Link>
        <span>© 2026 HERO AI Creator Studio</span>
      </div>
    </footer>
  );
}
