"use client";

import Link from "next/link";
import { KitIcon, Lettering } from "@/components/create/kit";
import { Sitter } from "@/components/door/sitter";
import { useGuidePlace } from "./guide-place";
import { GuideSearch } from "./guide-search";

const SHORTCUTS = [
  { slug: "ai-templates", text: "ใหม่ · วิธีใช้งาน AI Templates สำหรับมือใหม่ (ชุดฟรี 0 เครดิต)" },
  { slug: "style-community", text: "คลังสไตล์พร้อมใช้ (/styles)" },
  { slug: "hero-script", text: "คิดสคริปต์ใน 1 คลิก" },
  { slug: "minutes-credits", text: "โควตานาที & เติมเครดิต" },
];

/** The first page of the guide: a poster with the search on it, and under it the contents of a book. */
export function GuideHome() {
  const { base, contents } = useGuidePlace();
  let number = 0;
  return (
    <main>
      <div className="gd-poster">
        <div className="gd-red" aria-hidden="true"><div className="dr-ground"><i /></div></div>
        <div className="gd-say">
          {/* The lettering is drawn letter by letter, three times over: the words themselves are given once */}
          <h1>
            <span className="sr-only">คู่มือใช้งาน Hero AI Creator Studio</span>
            <span className="pk-tt gd-title" aria-hidden="true"><Lettering rows={[{ text: "คู่มือใช้งาน" }, { text: "Hero AI Creator Studio", k: .47 }]} /></span>
          </h1>
          <p className="gd-lead">
            เปลี่ยนไอเดียเป็นคลิปสั้นแนวตั้ง 9:16 พร้อมลง TikTok / Reels / Shorts อัตโนมัติ —
            ไม่ต้องตัดต่อเอง ไม่ต้องตั้งค่าคีย์ให้ยุ่งยาก เริ่มต้นได้ทันทีใน 3 นาที
          </p>
          <GuideSearch />
        </div>
        <Sitter clip="ayutthaya" shrug={false} />
      </div>
      <div className="gd-start">
        <Link href={`${base}/getting-started`} className="gd-go"><span>มือใหม่เริ่มใน 3 นาที</span></Link>
        <ul>
          {SHORTCUTS.map((to) => <li key={to.slug}><Link className="pk-lk" href={`${base}/${to.slug}`}>{to.text}</Link></li>)}
        </ul>
      </div>
      <div className="gd-book">
        {contents.map((part) => (
          <section key={part.name}>
            <h2>{part.name}</h2>
            <ol>
              {part.items.map((chapter) => {
                number += 1;
                return (
                  <li key={chapter.slug}>
                    <Link href={`${base}/${chapter.slug}`}>
                      <i aria-hidden="true">{number}</i>
                      <b>{chapter.title}</b>
                      <span>{chapter.summary}</span>
                      <KitIcon name="back" className="gd-flip" />
                    </Link>
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
        <p className="gd-fresh">คู่มือฉบับอัปเดตล่าสุด · พร้อมภาพประกอบทุกขั้นตอน</p>
      </div>
    </main>
  );
}
