import Link from "next/link";
import { Layers, Wand2, Sparkles, ArrowRight, BookmarkCheck } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, DocScreenshot, QuickGrid, FeatureCard, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "style-community",
  title: "คลังสไตล์ตัดต่อ & Motion B-Roll (/styles)",
  category: "สร้างวิดีโอ",
  order: 28,
  keywords: [
    "styles", "style community", "คลังสไตล์", "สไตล์ตัดต่อ", "เทมเพลต", "motion b-roll",
    "อินเสิร์ต", "เปลี่ยนหัวข้อ", "ผ่าโครง", "เซฟสไตล์", "ขอสไตล์ใหม่",
  ],
  summary: "เลือกสไตล์ทั้งคลิปหรือแทรก Motion B-Roll เฉพาะฉาก ดูตัวอย่าง ให้ AI ช่วยเลือก และบันทึกสไตล์ไว้ใช้ซ้ำ",
};

export default function StyleCommunityDoc() {
  return (
    <div className="space-y-5">
      <Section title="คลังสไตล์ตัดต่อ (/styles) ช่วยประหยัดเวลาตัดต่อยังไง?" icon={<Layers className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          <strong>คลังสไตล์ตัดต่อ (<Link href="/styles" className="text-violet-300 underline font-semibold">/styles</Link>)</strong>{" "}
          มีตัวอย่างให้ดูว่าแต่ละสไตล์ตัดภาพและวางซับอย่างไร เลือกใช้ทั้งคลิปหรือเพิ่มกราฟิกในบางฉากได้ตามงานที่ทำ
        </p>

        <QuickGrid>
          <FeatureCard badge="ใช้ทั้งคลิป" title="1. สไตล์ทั้งคลิป (Clip Style)">
            ได้ครบทั้งจังหวะสับภาพ พาดหัวเปิดคลิป ซับไทย เพลงประกอบ และฉากโมชัน ทั้งสายไม่เปิดหน้า (2D/3D, ข่าวไว, ป้ายยาสินค้า, ตำนานร้านดัง) และสายคนจริงพูดสลับ B-Roll
          </FeatureCard>
          <FeatureCard badge="ใช้เฉพาะฉาก" title="2. โมชัน & อินเสิร์ตแยกชิ้น (Motion & Insert)">
            หยิบฉากกราฟิกเคลื่อนไหว <strong>6 ธีมหลัก</strong> (การ์ตูนเส้นวาด Doodle · กระดานขั้นตอน · ตัวเลขเด้ง · กระดาษตัดแปะ · แชตเด้ง · การ์ดกระจก Bento) หรือป้ายสถิติ/พาดหัว ไปแทรกเฉพาะท่อนสำคัญได้ทันทีโดยไม่เสียเครดิตภาพ
          </FeatureCard>
        </QuickGrid>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/studio-styles.webp"
        alt="หน้าสไตล์ มีภาพตัวอย่าง ช่องค้นหา ตัวกรอง และปุ่มใช้สไตล์นี้"
        caption="กดการ์ดเพื่อดูตัวอย่าง อ่านเงื่อนไขสิทธิ์ก่อนเลือกสไตล์"
      />

      <Section title="วิธีหยิบสไตล์ไปสร้างคลิปของคุณใน 3 ขั้นตอน" icon={<Wand2 className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Step num={1} title="เลือกสไตล์ที่เหมาะกับเรื่อง">
          เปิด <Link href="/styles" className="underline">สไตล์</Link> กดหมวดที่ต้องการ พิมพ์คำค้น หรือเปิด <strong>ตัวกรอง</strong> ถ้ายังเลือกไม่ได้ ลองกด <strong>ให้ AI ช่วยเลือก</strong> เมื่อมีตัวเลือกนี้
        </Step>
        <Step num={2} title="ดูตัวอย่างก่อนใช้">
          เปิดรายละเอียดเพื่อดูจังหวะภาพ ซับ และตัวอย่างบท ในหน้าตาเดิมให้กด <strong>ผ่าโครง</strong> ถ้าชอบ ให้กดไอคอนบุ๊กมาร์กเพื่อเก็บไว้ใช้ซ้ำ
        </Step>
        <Step num={3} title="กด «ใช้สไตล์นี้»">
          เมื่อเลือกสไตล์ทั้งคลิป ระบบจะเปิดหน้าสร้างคลิปให้ใส่บทของคุณ ตรวจเสียงและยอดที่จะใช้ก่อนกด <strong>สร้างคลิป</strong> ถ้าเป็นชิ้นส่วนที่แทรกในงานเดิม หรือใช้หน้าตาเดิม ให้ทำต่อในตัวตัดต่อแบบละเอียด
        </Step>

        <Callout kind="info">
          ถ้าปุ่มขึ้นว่า <strong>ปลดล็อก Pro</strong> คุณยังดูตัวอย่างและโครงคลิปได้ หากต้องการใช้สไตล์นี้ต้องเลือกแพ็กเกจที่รองรับก่อน
        </Callout>
      </Section>

      <Section title="เซฟสไตล์โปรด · ขอสไตล์ใหม่ & สั่งผ่าน AI Agent (MCP)" icon={<BookmarkCheck className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip>ในหน้ารายละเอียด กด <strong>บันทึกสไตล์นี้ไว้</strong> ครั้งถัดไปเปิดตัวกรองแล้วกด <strong>ที่บันทึกไว้</strong> หรือ <strong>เซฟไว้</strong> ในหน้าตาเดิม</Tip>
          <Tip>ที่หน้า <Link href="/styles" className="underline">สไตล์</Link> กด <strong>ขอสไตล์และโหวต</strong> เพื่อโหวตให้ไอเดียที่ชอบ หรือกด <strong>ขอสไตล์ใหม่</strong> กรอกรายละเอียดแล้วกด <strong>ส่งคำขอ</strong></Tip>
          <Tip><strong>สั่งผ่าน AI Agent (MCP):</strong> สมาชิก PRO / BUSINESS สามารถบอก AI ในแชทให้ค้นหาสไตล์ (<code className="rounded bg-white/10 px-1 py-0.5 text-xs text-violet-200">search_styles</code>) และสั่งสร้างคลิปด้วย <code className="rounded bg-white/10 px-1 py-0.5 text-xs text-violet-200">styleSlug</code> หรือสลับใส่รูป B-Roll ของคุณเองได้เลย (<Link href="/docs/mcp-agent" className="text-violet-300 underline font-semibold">ดูวิธีต่อ MCP</Link>)</Tip>
        </Tips>
      </Section>

      <div className="flex justify-end">
        <Link
          href="/styles"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          <Sparkles className="h-3.5 w-3.5" /> ไปที่คลังสไตล์ตัดต่อ <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
