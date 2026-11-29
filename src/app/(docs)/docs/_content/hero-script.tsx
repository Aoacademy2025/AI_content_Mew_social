import Link from "next/link";
import { BadgeCheck, CircleHelp, Lightbulb, NotebookPen, Send, Sparkles } from "lucide-react";
import type { DocMeta } from "./types";
import { Callout, DocScreenshot, QuickGrid, FeatureCard, Section, Step, Tip, Tips } from "../_components/ui";

export const meta: DocMeta = {
  slug: "hero-script",
  title: "เขียนสคริปต์ไวรัลด้วย Hero Script",
  category: "เขียนคอนเทนต์",
  order: 25,
  keywords: [
    "hero script", "สคริปต์", "hook", "5 hook", "หัวข้อ", "ไอเดีย", "brand profile",
    "cta", "เขียนใหม่", "ส่งไปตัดต่อ", "1 คลิก", "subscription", "ชำระเงิน", "คูปอง",
  ],
  summary: "พิมพ์หัวข้อเดียว สร้างสคริปต์พร้อมแบ่งซีนใน 1 คลิก หรือเลือกเทียบ 5 Hook เปิดเรื่อง แล้วส่งเข้า Video Editor ได้ทันที",
};

export default function HeroScriptDoc() {
  return (
    <div className="space-y-5">
      <Section title="Hero Script โฉมใหม่ทำอะไรได้บ้าง?" icon={<NotebookPen className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          <strong>Hero Script</strong> คือห้องเขียนบทก่อนตัดต่อที่ออกแบบมาเพื่อคลิปสั้นภาษาไทยโดยเฉพาะ
          ช่วยเปลี่ยนหัวข้อสั้น ๆ ให้เป็นสคริปต์ที่มี <strong>ประโยคเปิดหยุดนิ้ว (Hook) · เนื้อหากระชับเป็นท่อน · ประโยคปิดท้ายชวนกดติดตาม/ซื้อของ (CTA)</strong>
          พร้อมคำนวณเวลาพูดและแบ่งซีนส่งต่อเข้า Video Editor ในคลิกเดียว
        </p>

        <QuickGrid>
          <FeatureCard badge="ไวที่สุด" title="สร้างสคริปต์เลย (1 คลิก)">
            พิมพ์หัวข้อแล้วกดปุ่มเดียว ระบบร่างทั้งบทพร้อมคำนวณจังหวะซีน และเตรียม <strong>5 Hook ทางเลือก</strong> ไว้ให้กดสลับเปรียบเทียบได้ทันทีหลังสร้างเสร็จ
          </FeatureCard>
          <FeatureCard badge="ไม่ต้องมีแบรนด์ก็เริ่มได้" title="โหมดทั่วไป + โทนสำเร็จรูป">
            ยังไม่ได้ตั้งค่าแบรนด์ก็เริ่มเขียนได้เลย แค่แตะโทนสำเร็จรูป เช่น <em>สอนทำ-กระชับ</em>, <em>เล่าเรื่อง-อินไซต์</em>, <em>รีวิว-ขายเนียน</em> หรือเลือก Brand Profile ของช่องคุณ
          </FeatureCard>
        </QuickGrid>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/hero-script-workspace.webp"
        alt="หน้าจอ Hero Script — สร้างสคริปต์ใน 1 คลิก หรือเลือก 5 Hook ก่อนเริ่ม"
        caption="หน้า Hero Script โฉมใหม่: เลือกความยาวคลิป (30 / 60 / 90 วิ) พิมพ์หัวข้อ หรือให้ AI ช่วยคิดไอเดีย แล้วกดสร้างสคริปต์ใน 1 คลิก"
        highlights={[
          "เลือกโทนสำเร็จรูปได้ทันทีแม้ยังไม่มีแบรนด์",
          "ปุ่ม «สร้างสคริปต์เลย (1 คลิก)» หรือ «เลือก 5 Hook ก่อน»",
          "คำนวณงบคำพูดและตัวอย่างการแบ่งซีนอัตโนมัติ",
        ]}
      />

      <Section title="วิธีสร้างสคริปต์ทีละขั้น" icon={<Sparkles className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Step num={1} title="เลือกสไตล์/แบรนด์ และความยาวคลิป (30 / 60 / 90 วินาที)">
          เลือกโปรไฟล์แบรนด์ของช่อง หรือใช้ <strong>โหมดทั่วไป</strong> แล้วแตะชิปโทนสำเร็จรูปที่ต้องการ
          สำหรับคลิปแรกแนะนำความยาว <strong>30 หรือ 60 วินาที</strong> เพื่อให้เนื้อหากระชับน่าติดตามที่สุด
        </Step>
        <Step num={2} title="ใส่หัวข้อคลิป (หรือกด «คิดไอเดียให้หน่อย»)">
          พิมพ์เรื่องที่อยากเล่า 1 ประเด็นชัดเจน หรือกดปุ่ม <strong>คิดไอเดียให้หน่อย</strong> เพื่อให้ AI เสนอหัวข้อที่น่าสนใจตามนิชของคุณ
        </Step>
        <Step num={3} title="กด «สร้างสคริปต์เลย (1 คลิก)» หรือ «เลือก 5 Hook ก่อน»">
          หากอยากได้บทเต็มเร็วที่สุด ให้กด <strong>สร้างสคริปต์เลย (1 คลิก)</strong> ระบบจะเขียนบทเต็มพร้อมแนบ 5 ประโยคเปิด (Hook) มาให้กดสลับด้านบนทันที
          หรือกด <strong>เลือก 5 Hook ก่อน</strong> หากต้องการคัดประโยคเปิดเรื่องที่ถูกใจที่สุดก่อนเขียนเนื้อหาเต็ม
        </Step>
        <Step num={4} title="ตรวจแก้สำนวน & สั่งเขียนใหม่เฉพาะท่อนได้">
          คลิกแก้คำพูดเองได้ทุกบรรทัด หรือกดสั่ง AI <strong>เขียนใหม่เฉพาะส่วน</strong> (เช่น แก้แค่ Hook หรือกระชับเนื้อหา) ระบบบันทึกร่างเข้า <strong>คลังสคริปต์</strong> ให้อัตโนมัติทุกครั้ง
        </Step>
        <Step num={5} title="กด «ส่งไปตัดต่อ» เข้าสู่ Video Editor">
          เมื่อขึ้นสถานะ <strong>บันทึกแล้ว</strong> กดปุ่ม <strong>ส่งไปตัดต่อ</strong> ระบบจะสร้างโปรเจกต์ใหม่พร้อมแบ่งท่อนซีนและดึงค่าแบรนด์/โลโก้เข้า Video Editor ให้ทันที
        </Step>
      </Section>

      <Section title="เทคนิคเขียนบทให้คนดูจนจบคลิป" icon={<Lightbulb className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip>1 คลิป = 1 คำตอบที่ชัดเจน เช่น <em>“3 จุดพลาดตอนยิงแอดที่ทำให้งบบาน”</em> จะดึงคนดูได้ดีกว่าหัวข้อกว้าง ๆ</Tip>
          <Tip>ลองสลับดูทั้ง 5 Hook ที่ระบบคิดให้ — ประโยคเปิดที่ตั้งคำถามหรือชี้จุดเจ็บของคนดูมักหยุดนิ้วได้ดีที่สุด</Tip>
          <Tip>ตรวจสอบตัวเลข ราคา และข้อเท็จจริงเฉพาะทางทุกครั้งก่อนนำไปสร้างคลิปเผยแพร่</Tip>
        </Tips>
      </Section>

      <Section title="สิทธิ์ใช้งานและการชำระเงิน" icon={<BadgeCheck className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          สมาชิกแพ็กเกจ <strong>PRO / BUSINESS</strong> (รวมถึงผู้ที่เปิดสิทธิ์ผ่านคูปองที่ยังไม่หมดอายุ) สามารถใช้งาน Hero Script ได้เต็มรูปแบบไม่จำกัดรอบการแก้ไข
          ส่วนบัญชีทดลองใช้งานหรือบัญชีฟรีมีโควตาทดลองสร้างสคริปต์เพื่อให้เห็นคุณภาพจริงก่อนตัดสินใจอัปเกรด
        </p>
        <Callout kind="warn">
          หากชำระเงินหรือกรอกคูปองสำเร็จแล้วแต่ยังเห็นหน้าจำกัดสิทธิ์ ให้รีเฟรชหน้าเว็บหนึ่งครั้ง
          ถ้ายังไม่เปิดสิทธิ์ภายใน 5 นาที สามารถกดปุ่มติดต่อทีมงานในหน้าตั้งค่าพร้อมแจ้งเวลาที่ทำรายการ (ไม่ต้องส่งเลขบัตรหรือข้อมูลลับ)
        </Callout>
      </Section>

      <Section title="เมื่อกดสร้างหรือส่งตัดต่อไม่ได้ ให้เช็กจุดนี้" icon={<CircleHelp className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip>ปุ่มสร้างสคริปต์ยังกดไม่ได้: ตรวจว่าพิมพ์หัวข้อแล้ว (อย่างน้อย 1 ประโยคสั้น ๆ)</Tip>
          <Tip>โควตาทดลองครบแล้ว: อัปเกรดเป็น PRO ที่หน้าแพ็กเกจเพื่อปลดล็อกการเขียนสคริปต์ต่อเนื่องพร้อมโควต้าเรนเดอร์ 80 นาที</Tip>
          <Tip>กดส่งไปตัดต่อไม่ได้: รอให้ป้ายสถานะมุมบนขึ้นคำว่า “บันทึกแล้ว” ก่อนกดส่งเข้า Video Editor</Tip>
        </Tips>
      </Section>

      <div className="flex flex-col gap-3 border-y py-5 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: "var(--ui-divider)" }}>
        <div>
          <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>พร้อมเริ่มเขียนสคริปต์คลิปถัดไปหรือยัง?</p>
          <p className="mt-1 text-xs" style={{ color: "var(--ui-text-muted)" }}>พิมพ์แค่หัวข้อเดียว แล้วปล่อยให้ AI จัดโครง Hook · เนื้อหา · CTA ให้ในคลิกเดียว</p>
        </div>
        <Link
          href="/hero-script"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-semibold text-violet-50 transition-colors hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
        >
          <Send className="h-4 w-4" /> ไปที่ Hero Script
        </Link>
      </div>
    </div>
  );
}
