import Link from "next/link";
import { Palette, Sparkles, Layers, ArrowRight } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, DocScreenshot, QuickGrid, FeatureCard, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "brand-kit",
  title: "ตั้งค่าแบรนด์ & สไตล์ช่อง (Brand Kit)",
  category: "เขียนคอนเทนต์",
  order: 20,
  keywords: [
    "brand", "แบรนด์", "brand kit", "สไตล์", "style pack", "motion", "สีแบรนด์",
    "โลโก้", "logo", "script dna", "ตัวละคร", "โทนช่อง", "พรีวิวสด",
  ],
  summary: "ตั้งเอกลักษณ์ช่องครั้งเดียว — ชุดสไตล์วิดีโอ 16 แนว, Motion B-Roll 6 ธีม, โลโก้, โทนเสียง และสำนวนการเขียนที่ใช้ร่วมกันอัตโนมัติทุกหน้า",
};

export default function BrandKitDoc() {
  return (
    <div className="space-y-5">
      <Section title="ทำไมควรตั้งค่า Brand Kit ไว้?" icon={<Palette className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          เมนู <strong>แบรนด์ของฉัน (Brand Kit Studio)</strong> ช่วยให้คุณล็อกเอกลักษณ์ของช่องไว้ในโปรไฟล์เดียว
          เมื่อสร้างคลิปครั้งต่อไปทั้งใน <strong>Hero Script</strong>, <strong>Video Editor</strong> หรือสั่งผ่าน <strong>AI Agent (MCP)</strong>
          ระบบจะดึงสีแบรนด์ โลโก้ ฟอนต์ซับ เสียงพากย์ และโทนการเขียนไปใช้ให้อัตโนมัติ ไม่ต้องตั้งค่าซ้ำทุกคลิป!
        </p>

        <Callout kind="info">
          <strong>ไม่บังคับตั้งก่อนเริ่มทำคลิปแรก:</strong> มือใหม่สามารถข้ามไปเขียนสคริปต์หรือทำคลิปเลยก็ได้ แล้วค่อยกลับมาสร้าง Brand Kit เมื่ออยากคุมโทนช่องให้จำง่ายขึ้น
        </Callout>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/brand-kit-studio.webp"
        alt="หน้าจอ Brand Kit Studio — เลือกชุดสไตล์วิดีโอ 16 แนว พร้อมจอมือถือพรีวิวสดด้านขวา"
        caption="เลือกการ์ดสไตล์วิดีโอที่ตรงกับแนวช่อง ด้านขวาจะแสดงพรีวิวสด 9:16 พร้อมชุดสี เสียงพากย์ ฟอนต์ซับ และความพร้อมใช้งานทันที"
        highlights={[
          "4 หมวดตั้งค่าครบจบในที่เดียว (ภาพ · เสียง · ซับ · Script DNA)",
          "ชุดสไตล์วิดีโอสำเร็จรูป 16 แนว + Motion B-Roll 6 ธีม",
          "พรีวิวสด 9:16 เห็นผลลัพธ์ทันทีโดยไม่เสียเครดิต",
        ]}
      />

      <Section title="4 หมวดหลักใน Brand Kit Studio" icon={<Layers className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <QuickGrid>
          <FeatureCard badge="0 เครดิตก็มีให้เลือก" title="1. ภาพ & Motion">
            เลือกแนวภาพเริ่มต้นของช่องได้ 3 โหมด: <strong>Motion B-Roll 60fps</strong> (กราฟิกคุมสีแบรนด์ฟรี 0 เครดิต), <strong>สต็อก & AutoMix</strong> (คลังวิดีโอฟรีหรือผสมภาพ AI) หรือ <strong>ภาพ AI แบรนด์</strong> ทุกฉาก พร้อมการ์ดสไตล์วิดีโอ 16 แนว เช่น รีวิวปักตะกร้า, สารคดี AI & เทค, คดีดังดาร์ก, จัดอันดับไวรัล
          </FeatureCard>
          <FeatureCard badge="จำเสียงประจำช่อง" title="2. เสียง & เพลง">
            ล็อกเสียงพากย์ประจำช่อง ความเร็วการพูด และอารมณ์เพลงพื้นหลัง (สนุก, ซีเนมาติก, ลึกลับ, อบอุ่น) ให้เข้ากับคาแรกเตอร์ช่อง
          </FeatureCard>
          <FeatureCard badge="อัปโหลดโลโก้ได้" title="3. ซับ & พาดหัว + โลโก้">
            กำหนดฟอนต์ สีข้อความ สีเน้นคำสำคัญ รูปแบบพาดหัวเปิดคลิป (Headline Hook) และอัปโหลด<strong>โลโก้ช่อง (PNG พื้นใส)</strong> ให้วางมุมคลิปทุกชิ้นอัตโนมัติ
          </FeatureCard>
          <FeatureCard badge="ส่งต่อให้ Hero Script" title="4. Script DNA">
            ระบุนิชของช่อง กลุ่มคนดู โทนภาษา คำต้องห้าม และสไตล์ปุ่มปิดท้าย (CTA) เพื่อให้ AI เขียนสคริปต์ออกมาเป็นสำนวนเฉพาะของช่องคุณ
          </FeatureCard>
        </QuickGrid>
      </Section>

      <Section title="วิธีสร้างและเปิดใช้งานแบรนด์ใน 3 ขั้น" icon={<Sparkles className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Step num={1} title="ตั้งชื่อช่อง & เลือกชุดสไตล์ตั้งต้น">
          กดปุ่มสร้างโปรไฟล์แบรนด์ใหม่ ตั้งชื่อช่อง แล้วจิ้มเลือกการ์ดชุดสไตล์วิดีโอที่ใกล้เคียงแนวคอนเทนต์ของคุณที่สุด
        </Step>
        <Step num={2} title="ปรับสี โลโก้ เสียง และ Script DNA ตามชอบ">
          คลิกสลับดูบนจอมือถือพรีวิวด้านขวา หากมีโลโก้แบรนด์ให้อัปโหลดในหมวดซับ & พาดหัว แล้วตั้งเป็นโลโก้หลักได้ทันที
        </Step>
        <Step num={3} title="กดเผยแพร่ (Publish) เพื่อเริ่มใช้งานจริง">
          เมื่อกดบันทึกและเผยแพร่แล้ว โปรไฟล์นี้จะไปโผล่ในตัวเลือกของหน้า <strong>Hero Script</strong> และ <strong>Video Editor</strong> ทันที (แพ็กเกจ PRO สร้างได้หลายโปรไฟล์สำหรับคนที่ทำหลายช่อง)
        </Step>

        <Tips>
          <Tip>การแก้ไขร่างใน Brand Kit จะ<strong>ไม่ไปกระทบคลิปเก่า</strong>ที่เคยเรนเดอร์ไว้แล้ว จนกว่าคุณจะกดเผยแพร่เวอร์ชันใหม่</Tip>
          <Tip>แม้ตั้งค่าเริ่มต้นของแบรนด์ไว้แล้ว ตอนทำคลิปแต่ละชิ้นใน Video Editor คุณยังเปลี่ยนสไตล์หรือสลับโหมดภาพเฉพาะคลิปนั้นได้อิสระ</Tip>
        </Tips>
      </Section>

      <div
        className="flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between"
        style={{
          background: "hsl(262 83% 58% / 0.10)",
          border: "1px solid hsl(262 83% 58% / 0.28)",
        }}
      >
        <div>
          <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>สร้างเอกลักษณ์ช่องของคุณไว้ครั้งเดียว ใช้ซ้ำได้ทุกคลิป</p>
          <p className="mt-0.5 text-xs" style={{ color: "var(--ui-text-muted)" }}>ลองกดเลือกดูพรีวิวการ์ดสไตล์ทั้ง 16 แนวได้ฟรี</p>
        </div>
        <Link
          href="/brands"
          className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          เปิด Brand Kit Studio <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
