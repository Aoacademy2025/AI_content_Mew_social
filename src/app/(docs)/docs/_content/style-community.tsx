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
  summary: "เลือกสไตล์คลิปเต็มใบหรือชิ้นส่วน Motion B-Roll 60fps พร้อมตัวอย่างจริง พิมพ์หัวข้อเดียวให้ AI แปลงบทเข้าจังหวะเดิมใน 1 คลิก",
};

export default function StyleCommunityDoc() {
  return (
    <div className="space-y-5">
      <Section title="คลังสไตล์ตัดต่อ (/styles) ช่วยประหยัดเวลาตัดต่อยังไง?" icon={<Layers className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          <strong>คลังสไตล์ตัดต่อ (<Link href="/styles" className="text-violet-300 underline font-semibold">/styles</Link>)</strong>{" "}
          รวบรวมสไตล์ตัดต่อระดับเรือธงที่คัดเกรดแล้ว <strong>37 สไตล์</strong> พร้อมวิดีโอตัวอย่างจริง หน้าปกตรงแนวคิด
          และป้ายบอกต้นทุนทรัพยากรชัดเจนตั้งแต่หน้าแรก (เช่น <em>ไม่เสียเครดิตเพิ่ม</em>, <em>ใช้เครดิตภาพ AI</em> หรือ <em>ใช้คลิปพูดตัวเอง</em>)
          รวมถึงชุดต้นแบบจริงจากทีม Hero AI และ @aoacademy.co ที่ใช้ผลิตคลิปลงช่องจริง:
        </p>

        <QuickGrid>
          <FeatureCard badge="ครบชุดใน 1 คลิก · 24 สไตล์" title="1. สไตล์ทั้งคลิป (Clip Style)">
            ได้ครบทั้งจังหวะสับภาพ พาดหัวเปิดคลิป ซับไทย เพลงประกอบ และฉากโมชัน ทั้งสายไม่เปิดหน้า (2D/3D, ข่าวไว, ป้ายยาสินค้า, ตำนานร้านดัง) และสายคนจริงพูดสลับ B-Roll
          </FeatureCard>
          <FeatureCard badge="แอนิเมชัน 60fps · 13 ชิ้นส่วน" title="2. โมชัน & อินเสิร์ตแยกชิ้น (Motion & Insert)">
            หยิบฉากกราฟิกเคลื่อนไหว <strong>6 ธีมหลัก</strong> (การ์ตูนเส้นวาด Doodle · กระดานขั้นตอน · ตัวเลขเด้ง · กระดาษตัดแปะ · แชตเด้ง · การ์ดกระจก Bento) หรือป้ายสถิติ/พาดหัว ไปแทรกเฉพาะท่อนสำคัญได้ทันทีโดยไม่เสียเครดิตภาพ
          </FeatureCard>
        </QuickGrid>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/style-community-hub.webp"
        alt="หน้าจอคลังสไตล์ตัดต่อ (/styles) — แถบพรีวิว Motion B-Roll สด 6 ธีม และการ์ดตัวอย่างสไตล์"
        caption="เลือกดูแถบพรีวิว Motion B-Roll สด 60fps ด้านบน หรือค้นหาและกรองสไตล์ที่เหมาะกับหัวข้อของคุณจากรายการ์ดพร้อมป้ายต้นทุนเครดิตที่ชัดเจน"
        highlights={[
          "พรีวิว Motion B-Roll สด 60fps ครบ 6 ธีม",
          "การ์ดตัวอย่างจริงพร้อมป้ายบอกเครดิตชัดเจน",
          "กรองตามโหมดพูด หรือให้ AI จับคู่สไตล์จากบท",
        ]}
      />

      <Section title="วิธีหยิบสไตล์ไปสร้างคลิปของคุณใน 3 ขั้นตอน" icon={<Wand2 className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Step num={1} title="เลือกสไตล์หรือให้ AI จับคู่ให้อัตโนมัติ">
          เข้าหน้า <Link href="/styles" className="text-violet-300 underline font-semibold">/styles</Link> แล้วกรองตามโหมดที่ต้องการ{" "}
          (<em>ไม่เปิดหน้า / คนจริง / พิธีกร AI</em>) หรือวางสคริปต์/หัวข้อลงในช่องค้นหาด้านบน เพื่อให้ระบบช่วยจับคู่สไตล์ที่เข้ากับจังหวะเรื่องมากที่สุด
        </Step>

        <Step num={2} title="กด «ผ่าโครง» แล้วแปลงบทตั้งต้นเป็นหัวข้อของคุณใน 1 บรรทัด">
          เมื่อกด <strong>ผ่าโครง</strong> ของสไตล์ที่ชอบ คุณจะเห็นจังหวะเปิด Hook · เนื้อหา · CTA พร้อมบทตั้งต้น{" "}
          ให้พิมพ์หัวข้อใหม่ของคุณลงในช่อง 1 บรรทัดแล้วกด <strong>แปลงบทด้วย AI</strong> เพื่อเขียนสคริปต์ใหม่ให้ลงจังหวะเวลาเดิมทันที
        </Step>

        <Step num={3} title="กด «ใช้สไตล์นี้» ส่งเข้า Video Editor">
          ระบบส่งสคริปต์และสูตรสไตล์เข้า <strong>Video Editor</strong> ให้ทันที พร้อมดึงเสียงพากย์และโลโก้จาก <strong>แบรนด์ของฉัน</strong> มาให้อัตโนมัติโดยไม่แก้ทับค่าแบรนด์เดิม
          คุณเลือกคงโทนสีต้นฉบับของสไตล์ หรือสลับมาใช้สีแบรนด์ตัวเองก็ได้ และยังอัปโหลดรูปหรือคลิปของคุณมาใส่แทนบางฉากในไทม์ไลน์ได้อิสระ
        </Step>

        <Callout kind="info">
          <strong>บัญชีทดลอง & แผน FREE:</strong> สามารถกดใช้งานทุกสไตล์ที่ไม่เสียค่าใช้จ่ายภายนอกได้ทันที ส่วนสไตล์ที่ใช้ภาพ AI หรือพิธีกร AI ก็ยังกดเปิดดูตัวอย่าง ผ่าโครง และดูบทตั้งต้นได้ครบทุกใบ
        </Callout>
      </Section>

      <Section title="เซฟสไตล์โปรด · ขอสไตล์ใหม่ & สั่งผ่าน AI Agent (MCP)" icon={<BookmarkCheck className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip><strong>เซฟเก็บไว้ใช้ซ้ำ:</strong> กดไอคอนบุ๊กมาร์กมุมขวาบนของการ์ด เพื่อรวมสไตล์ที่ใช้ประจำไว้ในแท็บ <strong>เซฟไว้</strong></Tip>
          <Tip><strong>ส่งเรฟขอสไตล์ใหม่ & โหวต:</strong> อยากได้สไตล์ตัดต่อแนวไหนเพิ่มเติม ส่งคำขอหรือกดโหวตได้ที่กระดาน <strong>ขอสไตล์ใหม่ &amp; โหวต</strong> ท้ายหน้า <Link href="/styles" className="text-violet-300 underline font-semibold">/styles</Link> เมื่อทีมทำเสร็จระบบจะแจ้งเตือนให้อัตโนมัติ</Tip>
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
