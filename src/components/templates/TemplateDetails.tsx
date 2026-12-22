"use client";

import Link from "next/link";
import { SignInButton } from "@clerk/nextjs";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { trackEvent } from "@/lib/client-telemetry";
import { TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import { CREDIT_PACKS } from "@/lib/credit-packs";
import type { TemplateConfirmation, TemplateOffer, TemplateUnlockResponse } from "@/lib/ai-template-contract";
import type { PublicTemplate } from "@/lib/ai-templates.server";
import { collectionLabel, priceLabel, TemplatePreview } from "./TemplateGallery";
import { AiTemplatesHowtoModalButton } from "./AiTemplatesHowtoPlayer";

type Props = { item: PublicTemplate; offer: TemplateOffer | null };
const action = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-2 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 focus-visible:outline-offset-4";
const refreshMessage = "ยังยืนยันผลไม่ได้ ตรวจสิทธิ์ใน My Templates หรือโหลดหน้านี้ใหม่ก่อนลองอีกครั้ง";

function Unlock({ item, offer }: Props) {
  const { slug, versionId, price } = item;
  const path = "/templates/" + slug;
  const dialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TemplateUnlockResponse>();
  const [error, setError] = useState("");
  const balance = result?.ok === false && result.error === "insufficient" ? result.balance : offer?.balance ?? 0;
  const click = (step: "signin" | "open" | "topup") =>
    trackEvent(TEMPLATE_FUNNEL_EVENTS.unlockClick, { step, properties: { slug, price } });

  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      const confirmation: TemplateConfirmation = { versionId, expectedPrice: price };
      const response = await fetch("/api/templates/" + slug + "/unlock", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmation), redirect: "error", signal: AbortSignal.timeout(30000),
      });
      const data: TemplateUnlockResponse = await response.json();
      if (response.ok && data.ok) setResult(data);
      else if (!data.ok && data.error === "insufficient") setResult(data);
      else if (response.status === 401 || response.status === 403) setError("กรุณาเข้าสู่ระบบอีกครั้งด้วยบัญชีที่ใช้งานได้");
      else if (response.status === 409) setError("ราคาหรือรุ่นเปลี่ยนแล้ว กรุณาตรวจรายละเอียดใหม่");
      else if (response.status === 404) setError("เทมเพลตนี้ปิดรับการปลดล็อกแล้ว");
      else setError(refreshMessage);
    } catch {
      setError(refreshMessage);
    } finally {
      dialog.current?.close();
      inFlight.current = false;
      setPending(false);
    }
  }

  if (!offer) return (
    <SignInButton mode="modal" forceRedirectUrl={path} signUpForceRedirectUrl={path}>
      <button className={action} onClick={() => click("signin")}>{price ? "เข้าสู่ระบบเพื่อปลดล็อก" : "เข้าสู่ระบบเพื่อรับฟรี"}</button>
    </SignInButton>
  );
  if (offer.owned || result?.ok) return (
    <div className="space-y-3">
      <p role="status">คุณมีเทมเพลตนี้แล้ว{result?.ok && result.balanceAfter != null && " · คงเหลือ " + result.balanceAfter + " เครดิต"}</p>
      <a href="/my-templates" className={action}>ดาวน์โหลดใน My Templates <ArrowRight aria-hidden className="size-4" /></a>
    </div>
  );
  if (error) return (
    <div role="alert">
      <p>{error}</p>
      <a className="mr-4 inline-block py-3 underline" href={path}>โหลดข้อมูลใหม่</a>
      <a className="inline-block py-3 underline" href="/my-templates">My Templates</a>
    </div>
  );
  if (price && !offer.creditsLive) return <p>ปิดรับการปลดล็อกด้วยเครดิตชั่วคราว กรุณากลับมาใหม่ภายหลัง</p>;
  if (balance < price) return (
    <div className="space-y-3">
      <p role="status">ใช้ได้ {balance} เครดิต · <strong>ขาดอีก {price - balance} เครดิต</strong></p>
      <a className={action} onClick={() => click("topup")} href={"/settings?tab=billing&returnTo=" + encodeURIComponent(path) + "#credits"}>เติมเครดิต</a>
      <p className="text-sm">แพ็กเริ่มต้น {CREDIT_PACKS.starter.baht} บาท ได้ {CREDIT_PACKS.starter.credits} เครดิต กลับมาแล้วต้องยืนยันอีกครั้ง ระบบไม่หักเครดิตอัตโนมัติ</p>
    </div>
  );
  const summary = <p>ใช้ได้ {balance} เครดิต · หลังปลดล็อกเหลือ {balance - price} เครดิต</p>;
  return (
    <>
      {summary}
      <button className={action + " mt-3"} onClick={() => { click("open"); dialog.current?.showModal(); }}>
        {price ? "ปลดล็อกด้วยเครดิต" : "รับฟรี"}
      </button>
      <dialog ref={dialog} aria-labelledby="purchase-title" aria-describedby="purchase-info"
        onCancel={e => { if (pending) e.preventDefault(); }}
        className="fixed m-auto w-[min(26rem,90vw)] rounded-2xl border border-border bg-card p-5 text-foreground backdrop:bg-zinc-950/65">
        <h2 id="purchase-title" className="mb-3 text-xl font-semibold">{item.title} · รุ่น {item.version}</h2>
        <div id="purchase-info" className="space-y-2">
          <p>ปลดล็อกครั้งเดียว {priceLabel(price)} ใช้ซ้ำได้ตลอด</p>
          {summary}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button className="min-h-12 rounded-xl px-4 hover:bg-muted" disabled={pending}
            onClick={() => dialog.current?.close()}>ยกเลิก</button>
          <button className={action} disabled={pending} onClick={confirm}>
            {pending ? "กำลังตรวจสอบ…" : price ? "ยืนยันใช้ " + priceLabel(price) : "ยืนยันรับฟรี"}
          </button>
        </div>
      </dialog>
    </>
  );
}

export function TemplateDetails({ item, offer }: Props) {
  const topicMode = item.launchNumber === 2 || item.launchNumber === 7;
  // HERO-206 funnel: one detail view per page load.
  const signedIn = offer !== null;
  useEffect(() => {
    trackEvent(TEMPLATE_FUNNEL_EVENTS.detailView, { properties: { slug: item.slug, price: item.price, signedIn } });
  }, [item.slug, item.price, signedIn]);
  return (
    <div className="mx-auto max-w-5xl px-3 pb-10 pt-3 text-foreground [overflow-wrap:anywhere] sm:px-6 sm:pt-6">
      <Link className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline" href="/templates">
        <ArrowLeft className="size-4" aria-hidden /> AI Templates
      </Link>
      <div className="grid gap-6 md:grid-cols-[minmax(14rem,35%)_1fr] md:gap-10">
        <div className="mx-auto w-full max-w-[26vh] md:max-w-none">
          <TemplatePreview item={item} />
        </div>
        <div className="min-w-0 space-y-5 leading-7">
          <header>
            <p className="text-sm font-semibold text-foreground/75">{collectionLabel(item)} · {priceLabel(item.price)}</p>
            <h1 className="mb-3 mt-2 text-3xl font-bold leading-tight sm:text-4xl">{item.title}</h1>
            <p className="whitespace-pre-line">{item.description}</p>
          </header>
          <section className="rounded-2xl border border-primary/30 bg-card/80 p-4 sm:p-5">
            <h2 className="text-xl font-bold sm:text-2xl">{priceLabel(item.price)} · ปลดล็อกครั้งเดียว</h2>
            <p className="mb-3 mt-1.5 text-sm leading-6 text-foreground/80">
              {item.price === 0
                ? "ชุดนี้รับฟรี 0 เครดิต ไม่หักเครดิต ลองใช้งานได้ทันทีทุกแพ็กเกจรวม FREE ใช้ซ้ำ ดาวน์โหลดและอัปเดตชุดเดิมฟรีแม้หมดสมาชิก"
                : "ทุกแพ็กเกจรวม FREE ใช้เครดิตรายเดือน เครดิตโปรโมชัน และเครดิตที่เติมเองได้ตามยอดที่ยังใช้ได้ ใช้ซ้ำ ดาวน์โหลดและอัปเดตชุดเดิมฟรีแม้หมดสมาชิก ค่าปลดล็อกไม่รวมการสร้างสื่อและไม่เพิ่มสิทธิ์ PRO หรือ MCP"}
            </p>
            <Unlock item={item} offer={offer} />
          </section>
          <dl className="space-y-3 border-y border-border py-4 text-sm leading-6">
            {[
              ["ไฟล์ ZIP", "รุ่น " + item.version + " · " + item.zipBytes.toLocaleString("th-TH") + " ไบต์ · โปรเจกต์ เอฟเฟกต์ ไฟล์คำสั่ง Skill สำหรับ AI สื่อตัวอย่าง และคู่มือภาษาไทย"],
              ["ระบบที่ทดสอบ", "macOS และ Windows · Claude Desktop (แท็บ Code) และ Codex Desktop App"],
              ["เครื่องมือ", item.tools],
              ["ไฟล์ที่ต้องเตรียม", item.requirements],
              ["ค่าใช้จ่ายเพิ่มเติม", item.externalCosts],
            ].map(([label, value]) => (
              <div key={label} className="grid gap-x-4 sm:grid-cols-[8rem_1fr]">
                <dt className="font-semibold">{label}</dt>
                <dd className="whitespace-pre-line">{value}</dd>
              </div>
            ))}
          </dl>
          <section className="space-y-2 text-sm leading-6">
            <h2 className="text-lg font-semibold">เริ่มตัดต่อบนเครื่องของคุณ</h2>
            <p>แตกไฟล์ ZIP แล้วเปิดโฟลเดอร์ด้วยแอป Claude Desktop (แท็บ Code) หรือ Codex Desktop App ใช้บัญชีของคุณและพิมพ์สั่งเป็นภาษาไทยได้เลย ไม่ต้องเขียนโค้ดเอง (ครั้งแรกแค่สั่งให้ AI ช่วยเช็กและติดตั้ง Node.js, Chrome และ FFmpeg ให้ได้เลย ไม่ต้องตั้งค่าเอง) อาจมีค่าบริการตามแพ็กเกจของผู้ให้บริการ AI</p>
            <p>ใช้สื่อของคุณได้โดยไม่ต้องเชื่อมระบบเสริม HERO MCP ส่งออก MP4 แนวตั้ง 1080 × 1920 ในเครื่องโดยไม่มีลายน้ำ HERO ไม่เสียนาทีเรนเดอร์บนเว็บ</p>
            {topicMode && <p>ถ้าเริ่มจากหัวข้อ ให้ยืนยันบทและอนุญาตส่งบทผ่านระบบเชื่อมต่อ HERO MCP ก่อน ต้องมีสิทธิ์แยกต่างหาก ตรวจโควตานาที เครดิตสูงสุด และค่าบริการอื่นก่อนยืนยันสร้างคลิปตั้งต้นแต่ละครั้ง</p>}
            <p>ทำคลิปสร้างรายได้หรือรับงานลูกค้าได้ ห้ามแจกหรือขายต่อไฟล์ต้นฉบับของ HERO โปรดเคารพสัญญาอนุญาตของส่วนประกอบแต่ละรายการ</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2">
              <AiTemplatesHowtoModalButton label="ดูคลิปสอนวิธีใช้ 3 นาที" />
              <Link href="/docs/ai-templates" className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">อ่านคู่มือวิธีใช้ AI Templates ทีละขั้น</Link>
              <Link href="/docs/minutes-credits" className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">อ่านคู่มือเครดิตและสิทธิ์ใช้งาน</Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
