"use client";

/** One template in the new look: the sample, what it costs, and what is in the box. */
import { SignInButton } from "@clerk/nextjs";
import { LibraryStage } from "../style-community/library-stage";
import { PaperTabs } from "../style-community/paper-tabs";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { collectionLabel, priceLabel } from "@/components/templates/TemplateGallery";
import { useUnlock } from "@/components/templates/use-unlock";
import type { TemplateOffer } from "@/lib/ai-template-contract";
import { TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import type { PublicTemplate } from "@/lib/ai-templates.server";
import { trackEvent } from "@/lib/client-telemetry";
import { CREDIT_PACKS } from "@/lib/credit-packs";
import { fileSize, previewOf } from "./items";
import type { Counted } from "./look";
import { GoLink, GuideLink, LessonButton, Page, Steps } from "./parts";
import { Print } from "./print";

type Props = { item: PublicTemplate; offer: TemplateOffer | null };

/** Every state and every refusal of the old page, in the same order. */
function Unlock({ item, offer }: Props) {
  const { price } = item;
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const { path, pending, result, error, balance, click, confirm } = useUnlock({ item, offer, onSettled: () => setOpener(null) });
  const box = useRef<HTMLDivElement>(null);
  // The button that asked is gone: go on at the one that took its place, which says what happened (`aria-describedby`).
  useEffect(() => {
    if (result || error) box.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
  }, [result, error]);

  const left = <p>ใช้ได้ {balance} เครดิต หลังปลดล็อกเหลือ {balance - price} เครดิต</p>;
  let inside;
  if (!offer) inside = (
    <SignInButton mode="modal" forceRedirectUrl={path} signUpForceRedirectUrl={path}>
      <GoButton icon="plus" onClick={() => click("signin")}>{price ? "เข้าสู่ระบบเพื่อปลดล็อก" : "เข้าสู่ระบบเพื่อรับฟรี"}</GoButton>
    </SignInButton>
  );
  else if (offer.owned || result?.ok) inside = (
    <>
      <p id="tp-told"><b>คุณมีเทมเพลตนี้แล้ว</b>{result?.ok && result.balanceAfter != null && ` คงเหลือ ${result.balanceAfter} เครดิต`}</p>
      <GoLink href="/my-templates" hard icon="down" aria-describedby="tp-told">ไปโหลดไฟล์</GoLink>
    </>
  );
  else if (error) inside = (
    <>
      <p id="tp-told"><b>{error.replace("My Templates", "เทมเพลตของฉัน")}</b></p>
      <GoLink href={path} hard icon="again" aria-describedby="tp-told">โหลดข้อมูลใหม่</GoLink>
      <a className="pk-lk" href="/my-templates">เทมเพลตของฉัน</a>
    </>
  );
  else if (price && !offer.creditsLive) inside = <p><b>ปิดรับการปลดล็อกด้วยเครดิตชั่วคราว</b> กรุณากลับมาใหม่ภายหลัง</p>;
  else if (balance < price) inside = (
    <>
      <p id="tp-told">ใช้ได้ {balance} เครดิต <b>ขาดอีก {price - balance} เครดิต</b></p>
      <GoLink href={`/settings?tab=billing&returnTo=${encodeURIComponent(path)}#credits`} hard icon="plus" aria-describedby="tp-told" onClick={() => click("topup")}>เติมเครดิต</GoLink>
      <p>แพ็กเริ่มต้น {CREDIT_PACKS.starter.baht} บาท ได้ {CREDIT_PACKS.starter.credits} เครดิต กลับมาแล้วต้องยืนยันอีกครั้ง ระบบไม่หักเครดิตเอง</p>
    </>
  );
  else inside = (
    <>
      {left}
      <GoButton icon="ok" onClick={(event) => { click("open"); setOpener(event.currentTarget); }}>{price ? "ปลดล็อกด้วยเครดิต" : "รับฟรี"}</GoButton>
      {opener && (
        // While the answer is on its way the question stays, as on the old page.
        <Sheet title={price ? "ปลดล็อก" : "รับฟรี"} opener={opener} holds={pending} onClose={() => { if (!pending) setOpener(null); }}>
          <p><b>{item.title}</b> รุ่น {item.version}</p>
          <p>ปลดล็อกครั้งเดียว {priceLabel(price)} ใช้ซ้ำได้ตลอด</p>
          {left}
          <GoButton icon="ok" className="tp-yes" aria-disabled={pending || undefined} aria-busy={pending} onClick={() => void confirm()}>
            {pending ? "กำลังตรวจสอบ" : price ? `ยืนยันใช้ ${priceLabel(price)}` : "ยืนยันรับฟรี"}
          </GoButton>
          <div><button type="button" className="pk-lk" data-first aria-disabled={pending || undefined} onClick={() => { if (!pending) setOpener(null); }}>ยกเลิก</button></div>
        </Sheet>
      )}
    </>
  );
  return <div ref={box} className="tp-buy">{inside}</div>;
}

export default function DetailPage({ item, offer, countedRef }: Props & { countedRef: Counted }) {
  const topicMode = item.launchNumber === 2 || item.launchNumber === 7;
  const signedIn = offer !== null;
  // One detail view per page load, with the same fields as the old page.
  useEffect(() => {
    if (countedRef.current) return;
    countedRef.current = true;
    trackEvent(TEMPLATE_FUNNEL_EVENTS.detailView, { properties: { slug: item.slug, price: item.price, signedIn } });
  }, [item.slug, item.price, signedIn, countedRef]);

  const facts = [
    ["ในไฟล์ ZIP", `รุ่น ${item.version} ขนาด ${fileSize(item.zipBytes)} มีโปรเจกต์ เอฟเฟกต์ ไฟล์คำสั่งสำหรับ AI สื่อตัวอย่าง และคู่มือภาษาไทย`],
    ["เครื่องที่ใช้ได้", "Mac และ Windows ผ่านแอป Claude Desktop (แท็บ Code) หรือ Codex Desktop"],
    ["เครื่องมือ", item.tools],
    ["สิ่งที่ต้องเตรียม", item.requirements],
    ["ค่าใช้จ่ายอื่น", item.externalCosts],
  ];

  return (
    <Page name="detail">
      <div className="lib-mast tp-mast">
        <span className="pk-tt red sm" aria-hidden="true"><Lettering rows={["เทมเพลต"]} /></span>
        <PaperTabs here="templates" />
      </div>
      <div className="tp-one">
        <div className="tp-sample">
          <Link className="tp-word tp-back" href="/templates"><KitIcon name="back" /><span>เทมเพลตทั้งหมด</span></Link>
          <LibraryStage><Print src={previewOf(item.slug, item.versionId)} title={item.title} /></LibraryStage>
        </div>
        <div className="tp-offer">
          <h1>{item.title}</h1>
          <p className="tp-label">{collectionLabel(item)}</p>
          <p className="tp-desc">{item.description}</p>
          <p className="tp-price"><span className="pk-tt red sm" aria-hidden="true"><Lettering rows={[item.price ? item.price.toLocaleString("th-TH") : "ฟรี"]} /></span><span className="sr-only">{priceLabel(item.price)}</span><b>{item.price ? "เครดิต ครั้งเดียว" : "ไม่หักเครดิต"}</b></p>
          <Unlock item={item} offer={offer} />
          <p className="tp-terms">
            {item.price === 0
              ? "ใช้ได้ทุกแพ็กเกจรวม FREE ใช้ซ้ำ ดาวน์โหลดและรับรุ่นใหม่ของชุดนี้ฟรีแม้หมดสมาชิก"
              : "ใช้ได้ทุกแพ็กเกจรวม FREE จ่ายด้วยเครดิตรายเดือน เครดิตโปรโมชัน หรือเครดิตที่เติมเองตามยอดที่ยังใช้ได้ ใช้ซ้ำ ดาวน์โหลดและรับรุ่นใหม่ของชุดนี้ฟรีแม้หมดสมาชิก ค่าปลดล็อกไม่รวมการสร้างสื่อ และไม่เพิ่มสิทธิ์ PRO หรือ MCP"}
          </p>
        </div>
        <section className="tp-facts" aria-labelledby="tp-facts-h">
          <h2 id="tp-facts-h">ในชุดนี้</h2>
          <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </section>
      </div>
      <section className="tp-start">
        <div>
          <h2>เริ่มตัดต่อบนเครื่องของคุณ</h2>
          <Steps />
        </div>
        <div className="tp-notes">
          <p>ไม่ต้องเขียนโค้ดเอง ครั้งแรกสั่งให้ AI ช่วยเช็กและติดตั้ง Node.js, Chrome และ FFmpeg ให้ได้เลย ใช้บัญชี AI ของคุณ อาจมีค่าบริการตามแพ็กเกจของผู้ให้บริการ</p>
          <p>ใช้สื่อของคุณได้โดยไม่ต้องเชื่อม HERO MCP ได้คลิป MP4 แนวตั้ง 1080 × 1920 ในเครื่อง ไม่มีลายน้ำ HERO และไม่เสียนาทีของ HERO</p>
          {topicMode && <p>ถ้าเริ่มจากหัวข้อ ให้ยืนยันบทและอนุญาตส่งบทผ่าน HERO MCP ก่อน ต้องมีสิทธิ์แยกต่างหาก ตรวจนาทีที่เหลือ เครดิตสูงสุด และค่าบริการอื่นก่อนยืนยันสร้างคลิปตั้งต้นทุกครั้ง</p>}
          <p>ทำคลิปสร้างรายได้หรือรับงานลูกค้าได้ ห้ามแจกหรือขายต่อไฟล์ต้นฉบับของ HERO และเคารพสัญญาอนุญาตของส่วนประกอบแต่ละรายการ</p>
          <div className="tp-words">
            <LessonButton>ดูคลิปสอนใช้ 3 นาที</LessonButton>
            <GuideLink>คู่มือวิธีใช้ทีละขั้น</GuideLink>
            <Link className="pk-lk" href="/docs/minutes-credits">เครดิตและสิทธิ์ใช้งาน</Link>
          </div>
        </div>
      </section>
    </Page>
  );
}
