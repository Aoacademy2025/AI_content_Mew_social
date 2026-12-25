"use client";

/** "เทมเพลต" in the new look: the free ones large, then the wall of samples. */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import { PaperTabs } from "@/components/style-community/paper-tabs";
import { collectionLabel, priceLabel } from "@/components/templates/TemplateGallery";
import { playVideoAt } from "@/components/templates/AiTemplatesHowtoPlayer";
import { partitionGalleryTemplates, TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import type { PublicTemplate } from "@/lib/ai-templates.server";
import { trackEvent } from "@/lib/client-telemetry";
import { previewOf } from "./items";
import type { Counted } from "./look";
import { BoxArt, GoLink, GuideLink, Lesson, Page, Steps, Title } from "./parts";
import { Print } from "./print";

export default function ShopPage({ items, initialFree, countedRef }: { items: PublicTemplate[]; initialFree: boolean; countedRef: Counted }) {
  const [category, setCategory] = useState("");
  const [free, setFree] = useState(initialFree);
  const [said, setSaid] = useState("");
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
  const { visible, starterBand, gridItems, freeCount } = partitionGalleryTemplates(items, { category, freeOnly: free });
  const choose = (next: { category: string; free: boolean }) => {
    setCategory(next.category);
    setFree(next.free);
    setSaid(`${partitionGalleryTemplates(items, { category: next.category, freeOnly: next.free }).visible.length} ชุด`);
  };
  const watch = () => {
    teach.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    playVideoAt(lesson.current);
  };
  const filtered = category !== "" || free;

  return (
    <Page name="shop">
      <div className="tp-page">
        <div className="tp-tabs"><PaperTabs here="templates" /></div>
        <section className="tp-side">
          <Title rows={["เทมเพลต"]} />
          <p className="tp-say"><b>ตัดต่อบนเครื่องของคุณ</b>ชุดไฟล์สำหรับแอป Claude Desktop (แท็บ Code) หรือ Codex Desktop ปลดล็อกครั้งเดียว ใช้ซ้ำได้ตลอด ไม่เสียนาทีของ HERO</p>
          <div className="tp-words">
            <button type="button" className="tp-word" onClick={watch}><KitIcon name="play" /><span>ดูคลิปสอนใช้ 3 นาที</span></button>
            <GuideLink>คู่มือมือใหม่</GuideLink>
          </div>
          {items.length > 0 && (
            <div className="tp-fil" role="group" aria-label="เลือกดูเทมเพลต">
              {freeCount > 0 && <button type="button" aria-pressed={free} onClick={() => choose({ category, free: !free })}><span className="tp-tick">{free && <KitIcon name="ok" />}</span>เฉพาะชุดฟรี<i>{freeCount}</i></button>}
              <button type="button" aria-pressed={!category} onClick={() => choose({ category: "", free })}>ทุกหมวด<i>{items.length}</i></button>
              {categories.map((name) => (
                <button key={name} type="button" aria-pressed={category === name} onClick={() => choose({ category: name, free })}>{name}<i>{items.filter((item) => item.category === name).length}</i></button>
              ))}
            </div>
          )}
          <p className="sr-only" role="status">{said}</p>
        </section>

        <section className="tp-wall" aria-label="เทมเพลตทั้งหมด">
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
                <button type="button" className="pk-b2" onClick={() => choose({ category: "", free: false })}>ดูทั้งหมด</button>
              </div>
            </div>
          )}

          {starterBand.length > 0 && (
            <>
              <h2 className="tp-h">เริ่มฟรี {starterBand.length} ชุด <span>ไม่หักเครดิต ใช้ได้ทุกแพ็กเกจ</span></h2>
              <div className="tp-leads">
                {starterBand.map((item, index) => (
                  <article key={item.versionId} className="tp-lead">
                    <Print src={previewOf(item.slug, item.versionId)} title={item.title} tag="ฟรี" place={index} />
                    <div className="tp-lead-words">
                      <h3><Link href={`/templates/${item.slug}`}>{item.title}</Link></h3>
                      <p className="tp-label">{collectionLabel(item)}</p>
                      <p className="tp-about">{item.description}</p>
                    </div>
                    {index === 0
                      ? <GoLink href={`/templates/${item.slug}`} icon="back" aria-label={`รับฟรี ${item.title}`}>รับฟรี</GoLink>
                      : <Link className="pk-b2" href={`/templates/${item.slug}`} aria-label={`รับฟรี ${item.title}`}>รับฟรี</Link>}
                  </article>
                ))}
              </div>
            </>
          )}
          {gridItems.length > 0 && (
            <>
              <h2 className="tp-h">
                {filtered ? <>{category || "ชุดฟรี"} {gridItems.length} ชุด</> : <>ใช้เครดิต {gridItems.length} ชุด <span>ปลดล็อกครั้งเดียว ใช้ซ้ำได้ตลอด</span></>}
              </h2>
              <div className="tp-grid">
                {gridItems.map((item, index) => (
                  <article key={item.versionId} className="tp-item">
                    <Print src={previewOf(item.slug, item.versionId)} title={item.title} tag={priceLabel(item.price)} place={index} />
                    <h3><Link href={`/templates/${item.slug}`}>{item.title}</Link></h3>
                    <p className="tp-label">{collectionLabel(item)}</p>
                  </article>
                ))}
              </div>
            </>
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
          <p>โหลดไฟล์ ZIP ได้ที่ <Link href="/my-templates">เทมเพลตของฉัน</Link></p>
          <Steps />
        </div>
      </section>
    </Page>
  );
}
