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
  summary: "ตั้งชื่อช่อง โลโก้ สี เสียงพากย์และสำนวนของแบรนด์ แล้วเลือกใช้กับสคริปต์หรือคลิปถัดไป",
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
        src="/docs/screenshots/studio-brand.webp"
        alt="หน้าแบรนด์ของฉัน มีช่องชื่อแบรนด์ โลโก้ สี และตัวอย่างแนวตั้ง"
        caption="ดูตัวอย่างระหว่างเลือกสีและโลโก้ แล้วกดบันทึกเมื่อได้แบบที่ต้องการ"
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
        <Step num={1} title="ตั้งชื่อแบรนด์">
          เปิด <Link href="/brands" className="underline">แบรนด์ของฉัน</Link> แล้วกด <strong>เริ่มแบรนด์</strong> ถ้าทำหลายช่องและแพ็กเกจรองรับ ให้เลือก <strong>เพิ่มแบรนด์</strong>
        </Step>
        <Step num={2} title="ดูตัวอย่างสีและโลโก้">
          เปิดส่วนชื่อ โลโก้ และสี ใส่โลโก้แล้วลองเปลี่ยนตำแหน่ง ดูตัวอย่างว่าบังข้อความหรือไม่ จากนั้นตั้งภาพ เสียง ซับ และสำนวนบทพูด
        </Step>
        <Step num={3} title="บันทึกแบรนด์">
          กด <strong>บันทึก</strong> เพื่อเก็บไว้ใช้ภายหลัง ถ้าเห็นปุ่ม <strong>บันทึกแล้วสร้างคลิป</strong> ให้กดเพื่อเริ่มทำคลิปต่อได้ทันที หน้าตาเดิมใช้คำว่า <strong>เผยแพร่</strong>
        </Step>

        <Tips>
          <Tip>ก่อนออกจากหน้า ตรวจว่าขึ้น <strong>บันทึกแล้ว</strong> งานที่บันทึกเป็นร่างในเครื่องอาจไม่ตามไปเมื่อเปลี่ยนอุปกรณ์</Tip>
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
              ตั้งชื่อและเลือกสีที่ใช้ประจำ แล้วดูตัวอย่างคลิปของช่อง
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
