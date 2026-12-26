import Link from "next/link";
import { Rocket, Download, Settings2, ArrowRight } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, DocScreenshot, QuickGrid, FeatureCard } from "../_components/ui";

export const meta: DocMeta = {
  slug: "getting-started",
  title: "สร้างคลิปแรก",
  category: "เริ่มต้น",
  order: 10,
  keywords: ["เริ่ม", "แนะนำ", "ภาพรวม", "มือใหม่", "getting started", "start", "overview", "คลิปแรก", "ดาวน์โหลด", "บทพูด", "คลิปของฉัน", "ปิดหน้า"],
  summary: "ทำคลิปจากบทพูด แล้วดาวน์โหลดเป็น MP4",
};

export default function GettingStartedDoc() {
  return (
    <div className="space-y-5 gd-first">
      <Section title="เริ่มใน 3 ขั้นตอน" icon={<Rocket className="h-4 w-4" />}>
        <ol className="gd-steps grid gap-3">
          <li><Step num={1} title="เลือกตัวอย่าง">ที่ชอบจากแถวบน</Step></li>
          <li><Step num={2} title="พิมพ์บทพูด">แล้วลองฟังเสียง</Step></li>
          <li><Step num={3} title="เช็กนาทีที่ใช้">แล้วกด <strong>สร้างคลิป</strong></Step></li>
        </ol>
        <Link
          href="/dashboard"
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          ไปสร้างคลิป <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
        <DocScreenshot
          src="/docs/screenshots/studio-create.webp"
          alt="ตัวอย่างหน้าสร้างคลิป"
          caption="ดูโควตานาทีข้างปุ่มสร้างคลิป ถ้าเลือกภาพ AI ให้ตรวจเครดิตที่แสดงด้วย"
        />
      </Section>

      <Section title="ใส่บทหรือใช้คลิปที่ถ่ายไว้" icon={<Settings2 className="h-4 w-4" />}>
        <QuickGrid>
          <FeatureCard title="เริ่มจากบทพูด">
            ลองพิมพ์ประโยคสั้น ๆ เช่น “อยากให้กาแฟหอมขึ้น ลองบดเมล็ดก่อนชง” ถ้ามีแค่หัวข้อ ลองกด <strong>ช่วยเขียนให้</strong> หากบัญชีของคุณใช้ได้
            กดเล่นเพื่อลองฟัง หรือกด <strong>เปลี่ยนเสียง</strong> เพื่อเลือกเสียงพากย์ใหม่
          </FeatureCard>
          <FeatureCard title="ถ่ายคลิปไว้แล้ว">
            กด <strong>มีคลิปอยู่แล้ว</strong> แล้วเลือกวิธีนำไฟล์เข้า ถ้าต้องการจัดหลายช็อตเอง ดู <Link className="underline" href="/docs/create-video">วิธีใช้ตัวตัดต่อแบบละเอียด</Link>
          </FeatureCard>
        </QuickGrid>
        <p>กดปุ่มเล่นข้างชื่อเสียงเพื่อฟังตัวอย่าง กด <strong>ปรับเพิ่ม</strong> เพื่อตั้งค่าคลิป ตรวจชื่อคน ตัวเลข และคำอ่านให้ถูกก่อนสร้าง</p>
        <Callout kind="info">
          ถ้ายังเห็นหน้าตาเดิม ให้เปิด <Link className="underline" href="/video-editor">Video Editor</Link> ใส่บท เลือกเสียงและภาพ แล้วกดเรนเดอร์ ตรวจซับก่อนกด <strong>ส่งออกวิดีโอ</strong>
        </Callout>
      </Section>

      <Section title="แก้ไขและดาวน์โหลด" icon={<Download className="h-4 w-4" />}>
        <p>เมื่อขึ้นหน้ากำลังทำคลิป คุณปิดหน้านั้นได้ กลับมาที่ <Link className="underline" href="/videos">คลิปของฉัน</Link> แล้วเลือกงานเดิม</p>
        <p>เมื่อคลิปพร้อม กด <strong>เปิดเสียง</strong> เพื่อตรวจคำพูด กด <strong>แก้คลิป</strong> หากต้องการปรับซับหรือภาพ เมื่อพอใจแล้วกด <strong>ดาวน์โหลดคลิป</strong> เพื่อรับไฟล์ MP4</p>
        <DocScreenshot
          src="/docs/screenshots/studio-finished.webp"
          alt="ตัวอย่างหน้าคลิปพร้อมแล้ว"
          caption="กดประโยคเพื่อฟังเฉพาะช่วง กดรูปดินสอเพื่อแก้ตรงจุด แล้วดาวน์โหลดก่อนวันที่แสดงใต้ปุ่ม"
        />
      </Section>
    </div>
  );
}
