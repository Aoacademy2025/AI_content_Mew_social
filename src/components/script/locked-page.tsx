"use client";

/** What the script writer does, for a person whose plan does not have it yet: a sample to try and the way to the prices. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SAMPLE_HOOKS, useLockedPreview } from "@/app/(dashboard)/hero-script/_components/HeroScriptLockedPreview";
import { createFonts } from "@/components/create/create-font";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { anuphan } from "@/components/layout/poster/poster-font";
import { trackEvent } from "@/lib/client-telemetry";
import { cn } from "@/lib/utils";
import "./script.css";

const DOES = [
  "เขียนทั้งเรื่องให้จากหัวข้อเดียว พร้อมประโยคเปิดให้เลือก 5 แบบ",
  "ตั้งความยาว 30, 60 หรือ 90 วินาที ยาวไปก็กดย่อได้",
  "ส่งไปตัดต่อได้เลย แบ่งภาพตามบรรทัดให้แล้ว",
];

export default function LockedScriptPage({ entitlementSource, isTrial }: { entitlementSource: string; isTrial: boolean }) {
  const router = useRouter();
  const { sampleIndex, setSampleIndex, trackUpgrade, activeSample } = useLockedPreview(entitlementSource, "poster");
  const [minutes, seconds] = (activeSample.durationLabel.match(/\d+/g) ?? []).map(Number);
  return (
    <div className={cn("ve-no-padding pk hs", anuphan.variable, createFonts)}>
      <div className="hs-view">
        <div className="hs-page hs-shut">
          <div className="hs-offer">
            <h1 className="pk-tt red" aria-label="เขียนสคริปต์"><Lettering rows={["เขียนสคริปต์"]} /></h1>
            <h2>พิมพ์หัวข้อเดียว ได้สคริปต์ที่พร้อมพูดและพร้อมตัดต่อ</h2>
            <ul className="hs-does">{DOES.map((line) => <li key={line}><KitIcon name="ok" />{line}</li>)}</ul>
            <p className="hs-need">{isTrial ? "ช่วงทดลองยังไม่รวมหน้านี้ ใช้ได้เมื่อสมัครแผน PRO หรือ BUSINESS" : "ใช้ได้ในแผน PRO และ BUSINESS"}</p>
            <div className="hs-acts">
              <GoButton icon="play" onClick={() => { trackUpgrade(); router.push("/pricing?source=hero_script_preview"); }}>ดูแผนราคา</GoButton>
              <Link className="pk-lk" href="/docs/hero-script" onClick={() => trackEvent("hero_script_guide_docs_clicked", { properties: { surface: "preview" } })}>อ่านวิธีใช้</Link>
            </div>
          </div>
          <section className="hs-paper pk-pp" aria-label="ตัวอย่างสคริปต์">
            <p className="hs-note">ตัวอย่าง</p>
            <h2>ทำไมเงินเดือนขึ้นแต่เงินเก็บไม่เหลือ</h2>
            <p className="hs-note">พูดราว {minutes * 60 + seconds} วินาที ได้ {activeSample.sceneCount} ภาพ</p>
            <div className="hs-part">
              <h3>ประโยคเปิด</h3>
              <div className="hs-two" role="group" aria-label="ลองเปลี่ยนประโยคเปิด">
                {SAMPLE_HOOKS.map((sample, index) => (
                  <button key={sample.formula} type="button" aria-pressed={index === sampleIndex} onClick={() => setSampleIndex(index)}>{sample.formula}</button>
                ))}
              </div>
              <p className="hs-line" aria-live="polite">{activeSample.hook}</p>
            </div>
            <div className="hs-part">
              <h3>เนื้อเรื่อง</h3>
              <p className="hs-line">ทุกครั้งที่เงินเดือนขึ้น ค่าใช้จ่ายพื้นฐานเราจะขยับตามโดยไม่รู้ตัว</p>
              <p className="hs-line">วิธีแก้ง่ายที่สุดคือหักออม 15% ทันทีวันที่เงินออกก่อนเห็นยอด…</p>
            </div>
            <div className="hs-part">
              <h3>ปิดท้าย</h3>
              <p className="hs-line">คุณเคยเจอภาวะนี้ไหม? พิมพ์ “เคย” ไว้ใต้คลิป เดี๋ยวแจกสูตรแบ่ง 3 บัญชีให้</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
