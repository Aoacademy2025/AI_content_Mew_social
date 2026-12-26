"use client";

/** "เทมเพลตของฉัน" in the new look: what the person has, each with its file. */
import { useState, type CSSProperties } from "react";
import { LibraryStage } from "../style-community/library-stage";
import Link from "next/link";
import { priceLabel } from "@/components/templates/TemplateGallery";
import { KitIcon } from "@/components/create/kit";
import { PaperTabs } from "@/components/style-community/paper-tabs";
import { fileSize, previewOf, releasesOf, type MineItems } from "./items";
import { BoxArt, GoLink, GuideLink, LessonButton, Page, Steps, Title } from "./parts";
import { Print } from "./print";

const date = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const HEAD = ["เทมเพลตของฉัน"];
type Release = MineItems[number]["template"]["versions"][number];

const fileOf = (slug: string, release: Release) =>
  `/api/templates/${encodeURIComponent(slug)}/download?versionId=${encodeURIComponent(release.id)}`;

function Owned({ item, place }: { item: MineItems[number]; place: number }) {
  const { template: { slug, title, category }, versionId, price, createdAt } = item;
  const { current, others } = releasesOf(item);
  const box = <div className="tp-cover tp-inbox"><BoxArt /></div>;
  const which = (release: Release) => release.id === versionId ? " · รุ่นที่ปลดล็อก" : "";
  const main = current && { href: fileOf(slug, current), "aria-label": `ดาวน์โหลด ZIP ${title} รุ่น ${current.version}` };
  const sample = current
        ? <Print src={previewOf(slug, current.id)} title={title} place={place} instead={box} />
        : <div className="tp-print" data-print="failed">{box}</div>;
  return (
    <article className={place === 0 ? "tp-own tp-feature" : "tp-own"}>
      {place === 0 ? <LibraryStage>{sample}</LibraryStage> : sample}
      <div className="tp-own-words">
        <h2>{title}</h2>
        <p className="tp-label">{category}</p>
        <p>ได้มาเมื่อ <time dateTime={createdAt.toISOString()}>{date.format(createdAt)}</time> · <span className="tp-nb">{price === 0 ? "รับฟรี" : `ใช้ ${priceLabel(price)}`}</span></p>
        {current && (
          <>
            <p><b>รุ่น {current.version}</b> รุ่นปัจจุบัน{which(current)} · <span className="tp-nb">{fileSize(current.zipBytes)}</span></p>
            {current.releaseNotes && <p className="tp-news">{current.releaseNotes}</p>}
            {place === 0
              ? <GoLink {...main!} hard icon="down">ดาวน์โหลด</GoLink>
              : <a {...main!} className="pk-b2"><KitIcon name="down" />ดาวน์โหลด</a>}
          </>
        )}
        {!current && !others.length && <p><b>ยังไม่มีรุ่นที่พร้อมให้ดาวน์โหลด</b> คุณยังมีสิทธิ์ในเทมเพลตนี้ กลับมาดูอีกครั้งภายหลัง</p>}
        {others.length > 0 && (
          <ul className="tp-olds" aria-label={`รุ่นอื่นของ ${title}`}>
            {others.map((release) => (
              <li key={release.id}>
                <a className="pk-lk" href={fileOf(slug, release)} aria-label={`ดาวน์โหลด ZIP ${title} รุ่น ${release.version}`}>โหลดรุ่น {release.version}</a>
                <span>{fileSize(release.zipBytes)}{which(release)}</span>
                {release.releaseNotes && <p className="tp-news">{release.releaseNotes}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

export default function MinePage({ items }: { items: MineItems }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const categories = [...new Set(items.map((item) => item.template.category))];
  const visible = items.filter(({ template }) => (!category || template.category === category) &&
    template.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Page name="mine">
      <div className="tp-page">
        <div className="lib-mast"><Title rows={HEAD} /><PaperTabs here="my-templates" /></div>
        <section className="tp-wall tp-owned" aria-label="เทมเพลตที่มีแล้ว" style={{ "--rows": 1 + Math.ceil((visible.length - 1) / 3), "--rows-sm": 1 + Math.ceil((visible.length - 1) / 2) } as CSSProperties}>
          <div className="tp-library-tools">
          <p className="tp-say"><b>โหลดซ้ำได้เสมอ</b>รับรุ่นใหม่ฟรี แม้เปลี่ยนแพ็กเกจหรือหมดสมาชิก</p>
          <div className="tp-words">
            <LessonButton startAt={78}>ดูคลิปสอนใช้ 3 นาที</LessonButton>
            <GuideLink>วิธีใช้ไฟล์ ZIP</GuideLink>
            {items.length > 0 && <Link className="tp-word" href="/templates"><KitIcon name="clips" /><span>ดูเทมเพลตอื่น</span></Link>}
          </div>
          {items.length > 0 && (
                <div className="tp-tools">
                  <div className="tp-fil" role="group" aria-label="หมวดเทมเพลต">
                    {["", ...categories].map((name) => <button type="button" key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>{name || "ทั้งหมด"}</button>)}
                  </div>
                  <label className="tp-find"><KitIcon name="search" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นหาเทมเพลต" aria-label="ค้นหาเทมเพลต" /></label>
                </div>
          )}
          </div>
          {items.length ? (
                visible.length > 0
                  ? <div className="tp-owns">
                      {visible.map((item, index) => <Owned key={item.template.slug} item={item} place={index} />)}
                    </div>
                  : <p role="status">ไม่พบเทมเพลต <button type="button" className="pk-lk" onClick={() => { setQuery(""); setCategory(""); }}>ล้างตัวกรอง</button></p>
              )
            : (
              <div className="tp-none">
                <BoxArt />
                <div>
                  <h2>ยังไม่มีเทมเพลต</h2>
                  <p>รับชุดฟรีหรือปลดล็อกสักชุด แล้วไฟล์จะมาอยู่ที่นี่</p>
                  <GoLink href="/templates?free=1" icon="back">ดูชุดฟรี</GoLink>
                </div>
              </div>
            )}
        </section>
      </div>
      {items.length > 0 && (
        <section className="tp-start">
          <div>
            <h2>โหลดเสร็จแล้ว ทำต่อ 3 ขั้น</h2>
            <Steps />
          </div>
          <Terms />
        </section>
      )}
      {!items.length && <section className="tp-start plain"><Terms /></section>}
    </Page>
  );
}

function Terms() {
  return (
    <div className="tp-notes">
      <p>ใช้คลิปสร้างรายได้และรับงานลูกค้าได้ ห้ามแจกหรือขายต่อไฟล์ต้นฉบับของ HERO โปรดตรวจเงื่อนไขของส่วนประกอบแต่ละรายการใน ZIP</p>
      <p>ดาวน์โหลดไม่สำเร็จ ลองอีกครั้งได้โดยไม่เสียเครดิตเพิ่ม หรือ</p>
      <a className="pk-lk" href="https://support.mewsocial.com" target="_blank" rel="noopener noreferrer">แจ้งปัญหาพร้อมชื่อเทมเพลตและรุ่น</a>
    </div>
  );
}

export function MineDenied() {
  return (
    <Page name="denied">
      <div className="tp-page">
        <div className="tp-tabs"><PaperTabs here="my-templates" /></div>
        <section className="tp-side"><Title rows={HEAD} /></section>
        <section className="tp-wall">
          <div className="tp-none">
            <BoxArt />
            <div role="alert"><h2>บัญชีนี้เปิดเทมเพลตของฉันไม่ได้</h2></div>
          </div>
        </section>
      </div>
    </Page>
  );
}
