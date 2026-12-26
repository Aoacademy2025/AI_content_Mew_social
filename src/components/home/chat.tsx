"use client";

/** 3: the chat smiles and the clip comes out. */
import { FACE, HANDS } from "./drawings";
import type { HomeData } from "./home-words";
import { Clip, GoLink, Inline, PaperLink, Title } from "./parts";

const GUIDE = "/docs/mcp-agent";

export function Chat({ proof }: { proof: HomeData["proof"]["byChat"] }) {
  const count = proof.count.toLocaleString("en-US");
  return (
    <section id="chat" className="hm-ss hm-s3">
      <span id="connect" />
      <div className="hm-bg" /><div className="hm-ground"><i /></div>
      <div className="hm-bx">
        <Title className="hm-h" text="สั่งจากแชท AI ก็ได้" rows={["สั่งจากแชท AI", { text: "ก็ได้", k: 1.3 }]} />
        <p className="hm-now">ใช้กับ Claude ได้แล้ว <span className="hm-in-w">ส่วน ChatGPT กำลังทดสอบ</span></p>
        <GoLink href={GUIDE} icon="plug">ดูวิธีเชื่อม</GoLink>
        <PaperLink className="hm-m-only" href={GUIDE} icon="plug">ดูวิธีเชื่อม</PaperLink>
        <div className="hm-bubw">
          {/* eslint-disable-next-line @next/next/no-img-element -- a drawing */}
          <img className="hm-bub" src="/home/art/bubble.svg" alt="" loading="lazy" />
          <Inline className="hm-bub" box="-40 -10 830 600" svg={FACE} />
          <div className="hm-out">
            <figure className="hm-clip"><Clip src="/home/clips/rainy-chat.mp4" poster="/home/art/rest-chat.webp" from={3} loop={false} label="คลิปที่ได้จากแชท ผู้หญิงยิ้มกับโทรศัพท์" /></figure>
            <Inline className="hm-lip" box="0 0 236 420" svg={HANDS} />
          </div>
        </div>
        <p className="hm-you">ทำคลิปเรื่องคืนดี <span className="hm-in-w">จากสคริปต์นี้ให้หน่อย</span></p>
        <div className="hm-num">
          <p>ลูกค้าสั่งทำคลิปผ่านแชทสำเร็จแล้ว</p>
          <Title as="b" text={count} rows={[count]} /><span className="hm-un"> คลิป</span>
          <small>{proof.period}</small>
        </div>
      </div>
    </section>
  );
}
