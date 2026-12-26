"use client";

/** "เทมเพลต" in the new look: the free ones large, then the wall of samples. */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import { LibraryStage } from "../style-community/library-stage";
import { GuestTabs } from "../style-community/guest-catalog";
import { PaperTabs } from "@/components/style-community/paper-tabs";
import { priceLabel } from "@/components/templates/TemplateGallery";
import { playVideoAt } from "@/components/templates/AiTemplatesHowtoPlayer";
import { partitionGalleryTemplates, TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import type { PublicTemplate } from "@/lib/ai-templates.server";
import { trackEvent } from "@/lib/client-telemetry";
import { previewOf } from "./items";
import type { Counted } from "./look";
import { BoxArt, GoLink, GuideLink, Lesson, Page, Steps, Title } from "./parts";
import { Print } from "./print";

export default function ShopPage({ items, initialFree, countedRef, guest = false }: { guest?: boolean; items: PublicTemplate[]; initialFree: boolean; countedRef: Counted }) {
  const [category, setCategory] = useState("");
  const [free, setFree] = useState(initialFree);
  const [query, setQuery] = useState("");
  const [paid, setPaid] = useState(false);
  const lesson = useRef<HTMLVideoElement>(null);
  const teach = useRef<HTMLElement>(null);
  const still = useMedia("(prefers-reduced-motion: reduce)");

  // One list view per page load, with the same fields as the old page.
  useEffect(() => {
    if (countedRef.current) return;
    countedRef.current = true;
    trackEvent(TEMPLATE_FUNNEL_EVENTS.listView, { properties: { count: items.length, freeFilter: initialFree } });
  }, [items.length, initialFree, countedRef]);

  const categories = [...new Set(items.map((item) => item.category))];
  const matches = items.filter((item) =>
    (!paid || item.price > 0) && [item.title, item.category, item.description].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const { visible, starterBand, gridItems, freeCount } = partitionGalleryTemplates(matches, { category, freeOnly: free });
  const [featured, ...others] = [...starterBand, ...gridItems];
  const watch = () => {
    teach.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    playVideoAt(lesson.current);
  };

  return (
    <Page name="shop">
      <div className="tp-page tp-wall">
        <div className="lib-mast">
          <Title rows={["เทมเพลต"]} />
          {guest ? <GuestTabs here="templates" /> : <PaperTabs here="templates" />}
        </div>
        {featured && (
          <section className={featured.price ? "tp-feature" : "tp-feature tp-lead"} key={featured.versionId}>
            <LibraryStage><Print src={previewOf(featured.slug, featured.versionId)} title={featured.title} /></LibraryStage>
            <div>
              <h3>{guest ? <Link className="inline-flex min-h-11 items-center underline" href={`/templates/${featured.slug}`}>{featured.title}</Link> : featured.title}</h3>
              <p>{priceLabel(featured.price)} · {featured.category}</p>
              {guest ? <GoLink href={`/login?redirect_url=${encodeURIComponent("/templates/" + featured.slug)}`} icon="back">เข้าสู่ระบบ</GoLink> : <GoLink href={`/templates/${featured.slug}`} icon="back">{featured.price ? "ดูเทมเพลต" : "รับฟรี"}</GoLink>}
            </div>
          </section>
        )}
        <section className="tp-side tp-catalog" aria-label="เทมเพลตทั้งหมด">
          <div className="tp-help">
            <p>ใช้กับ Claude Desktop (แท็บ Code) หรือ Codex Desktop</p>
            <details>
              <summary>วิธีใช้เทมเพลต</summary>
              <p>ปลดล็อกครั้งเดียว ใช้ซ้ำได้ตลอด ไม่เสียนาที HERO</p>
              <div className="tp-words">
                <button type="button" className="tp-word" onClick={watch}><KitIcon name="play" /><span>ดูคลิปสอนใช้ 3 นาที</span></button>
                <GuideLink>คู่มือมือใหม่</GuideLink>
              </div>
            </details>
          </div>
          {items.length > 0 && (
            <div className="tp-tools">
              <div className="tp-fil" role="group" aria-label="เลือกดูเทมเพลต">
                <button type="button" aria-pressed={free} onClick={() => { setFree(!free); setPaid(false); }}>เฉพาะชุดฟรี<i>{freeCount}</i></button>
                <button type="button" aria-pressed={!category && !paid} onClick={() => { setCategory(""); setPaid(false); }}>ทุกหมวด<i>{items.length}</i></button>
                {categories.map((name) => (
                  <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(name)}>{name}<i>{items.filter((item) => item.category === name).length}</i></button>
                ))}
              </div>
              <button type="button" className="tp-word" aria-pressed={paid} onClick={() => { setPaid(!paid); setFree(false); }}>
                {paid && <KitIcon name="ok" />}ใช้เครดิต
              </button>
              <label className="tp-find"><KitIcon name="search" /><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นหาเทมเพลต" aria-label="ค้นหาเทมเพลต" /></label>
            </div>
          )}
          <p className="sr-only" role="status">{visible.length} ชุด</p>
          {!items.length && (
            <div className="tp-none">
              <BoxArt />
              <div>
                <h2>ยังไม่มีชุดที่เปิดให้โหลด</h2>
                <p>ระหว่างนี้ตัดต่อบนเว็บได้เลย ไม่ต้องลงโปรแกรม</p>
                <GoLink href="/styles" icon="back">ไปดูสไตล์</GoLink>
              </div>
            </div>
          )}
          {!visible.length && items.length > 0 && (
            <div className="tp-none">
              <BoxArt />
              <div>
                <h2>ไม่มีชุดที่ตรงกับที่เลือก</h2>
                <button type="button" className="pk-b2" onClick={() => { setPaid(false); setFree(false); setCategory(""); setQuery(""); }}>ดูทั้งหมด</button>
              </div>
            </div>
          )}

          {others.length > 0 && (
              <div className="tp-grid">
                {others.map((item, index) => (
                  <article key={item.versionId} className={item.price ? "tp-item" : "tp-item tp-lead"}>
                    <Print src={previewOf(item.slug, item.versionId)} title={item.title} tag={priceLabel(item.price)} place={index} />
                    <h3><Link href={`/templates/${item.slug}`}>{item.title}</Link></h3>
                    <p className="tp-label">{item.category}</p>
                  </article>
                ))}
              </div>
          )}
          {items.length > 0 && <Link className="pk-lk tp-other" href="/styles">อยากตัดบนเว็บเลย ไปดูสไตล์</Link>}
        </section>
      </div>

      <section ref={teach} id="howto-walkthrough" className="tp-teach" aria-labelledby="tp-teach-h">
        <div>
          <h2 id="tp-teach-h">ไม่เคยใช้ ดูคลิปนี้ก่อน</h2>
          <p>หน้าจอจริงตั้งแต่รับชุดฟรี จนได้คลิปแนวตั้งพร้อมโพสต์</p>
          <Lesson video={lesson} />
        </div>
        <div>
          <h2>รับแล้วทำต่อ 3 ขั้น</h2>
          <p>{guest ? "เข้าสู่ระบบเพื่อรับชุดไฟล์ ZIP" : <>โหลดไฟล์ ZIP ได้ที่ <Link href="/my-templates">เทมเพลตของฉัน</Link></>}</p>
          <Steps />
        </div>
      </section>
    </Page>
  );
}
