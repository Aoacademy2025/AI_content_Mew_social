import Link from "next/link";
import { Wand2, Layers, Upload, Lightbulb, ArrowRight, Share2 } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, DocScreenshot, QuickGrid, FeatureCard, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "create-video",
  title: "สร้างวิดีโอ & AI Story Director",
  category: "สร้างวิดีโอ",
  order: 30,
  keywords: [
    "video", "editor", "render", "เรนเดอร์เบื้องหลัง", "burn", "ส่งออก", "สคริปต์",
    "b-roll", "เสียง", "แต่งซับ", "อัปคลิป", "16:9", "แนวนอน", "story director", "โยนฟุตเทจ",
  ],
  summary: "เริ่มจากตัวอย่างในหน้าสร้างคลิป ติดตามงานจนพร้อมดาวน์โหลด หรือใช้ตัวตัดต่อแบบละเอียดสำหรับคลิปพูดและฟุตเทจหลายช็อต",
};

export default function CreateVideoDoc() {
  return (
    <div className="space-y-5">
      <Section title="สร้างคลิปจากตัวอย่าง" icon={<Wand2 className="h-4 w-4" />}>
        <p>ไปที่ <Link className="underline" href="/dashboard">สร้าง</Link> เลือกตัวอย่าง ใส่บทพูด แล้วดูยอดที่จะใช้ก่อนกด <strong>สร้างคลิป</strong> ถ้ายังไม่เคยทำ ลองทำตาม <Link className="underline" href="/docs/getting-started">คู่มือคลิปแรก</Link> ทีละขั้น</p>
        <DocScreenshot
          src="/docs/screenshots/studio-making.webp"
          alt="หน้ากำลังทำคลิป แสดงขั้นตอนที่ทำเสร็จแล้ว งานที่กำลังทำ และทางกลับไปคลิปของฉัน"
          caption="เมื่อเห็นหน้ารอนี้แล้ว ปิดแท็บได้ ระบบยังทำงานต่อ ถ้ากำลังอัปโหลดไฟล์จากเครื่อง ให้รอจนส่งไฟล์เสร็จก่อน"
        />
        <p>กลับมาที่ <Link className="underline" href="/videos">คลิปของฉัน</Link> เปิดงานเดิม กดดูตัวอย่างแล้วเลือก <strong>ดาวน์โหลดคลิป</strong> ถ้าอยากเปลี่ยนคำหรือภาพก่อน ให้เลือก <Link className="underline" href="/docs/subtitles">แก้คลิป</Link> แล้วดาวน์โหลดจากหน้าแก้ได้เลย</p>
      </Section>

      <Section title="ตัดต่อแบบละเอียดใน Video Editor" icon={<Upload className="h-4 w-4" />}>
        <p>
          ถ้าจะเลือกช็อตเอง ใช้ AI Story Director หรือยังเห็นหน้าตาเดิม ให้เปิด <Link className="underline" href="/video-editor">Video Editor</Link> แล้วเลือกวิธีเริ่มจาก 3 โหมดนี้
        </p>

        <QuickGrid>
          <FeatureCard badge="ยอดนิยม · ไม่ต้องถ่ายเอง" title="1. พิมพ์สคริปต์">
            วางบทพูด (1 บรรทัด = 1 ซีน) ระบบสร้างเสียงพากย์ไทย + คัดภาพ B-roll เปลี่ยนทุก 3–5 วินาที + ทำซับไทยตรงเสียงให้อัตโนมัติ
          </FeatureCard>
          <FeatureCard badge="รองรับทั้ง 9:16 & 16:9" title="2. ใช้คลิปพูดของตัวเอง">
            อัปโหลดคลิปพูดหน้ากล้องของคุณ (นำมาต่อเรียงกันได้สูงสุด <strong>5 คลิป</strong> รองรับทั้งแนวตั้งและแนวนอน 16:9) ระบบช่วย<strong>ตัดช่วงเงียบกระชับจังหวะ 1.1x</strong> ซูมสลับจังหวะ ถอดซับไทย และแทรกภาพ B-roll ทับช่วงสำคัญโดยเสียงพูดต่อเนื่องไม่สะดุด
          </FeatureCard>
        </QuickGrid>

        <FeatureCard badge="ใหม่! · AI กำกับภาพและจังหวะ" title="3. โยนฟุตเทจให้ AI ตัด (AI Story Director)">
          เหมาะสำหรับคลิป Vlog, รีวิวอีเวนต์ หรือภาพบรรยากาศหลายไฟล์ — โยนคลิปและรูปเข้าไปให้ <strong>AI Story Director</strong> (เลือกความละเอียดระดับ Flash หรือ Neon ได้)
          ช่วยดูภาพจริง คัดช็อตเด็ดให้ลงบีตเพลง ดึงเสียงบรรยากาศจริง และวางป้ายข้อความ/ซับไทยแบบ <strong>หลบใบหน้าอัตโนมัติ (Face-Safe)</strong> ไม่บังหน้าคนในคลิป!
        </FeatureCard>

        <Callout kind="tip">
          <strong>อยากได้สไตล์สำเร็จรูปทั้งจังหวะตัด พาดหัว ซับ และเพลง?</strong> แนะนำเริ่มจากหน้า{" "}
          <Link href="/styles" className="text-violet-300 underline font-semibold">คลังสไตล์ตัดต่อ (/styles)</Link>{" "}
          เลือกสไตล์ที่ชอบ กด <strong>ใช้สไตล์นี้</strong> แล้วตรวจบทและภาพในหน้าที่เปิดขึ้น (
          <Link href="/docs/style-community" className="text-violet-300 underline font-semibold">อ่านคู่มือคลังสไตล์</Link>)
        </Callout>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/video-editor-step1.webp"
        alt="หน้าจอ Video Editor — เลือก 3 โหมดสร้างคลิป เทมเพลตสไตล์ และการแบ่งเซ็กเมนต์"
        caption="แตะเลือกโหมดด้านบน เลือกเทมเพลตสไตล์วิดีโอ 1 คลิก และลากสลับลำดับท่อนสคริปต์ฝั่งขวาได้อิสระก่อนไปขั้นเลือกองค์ประกอบ"
        highlights={[
          "พิมพ์สคริปต์ · ใช้คลิปพูดตัวเอง · โยนฟุตเทจให้ AI ตัด",
          "เทมเพลตวิดีโอสำเร็จรูป 0 เครดิต (เช่น Paper Cutout, Social Chat, Apple Bento)",
          "นับจำนวนคำและประเมินความยาวคลิปให้แบบเรียลไทม์",
        ]}
      />

      <Section title="ทำไฟล์ MP4 ในตัวตัดต่อแบบละเอียด" icon={<Wand2 className="h-4 w-4" />}>
        <Step num={1} title="ขั้นที่ 01 — สคริปต์ หรือ ฟุตเทจ">
          เลือกโหมดด้านบน แตะเทมเพลตสไตล์วิดีโอที่ต้องการ (ระบบจะตั้งค่าซับ พาดหัว และเพลงที่เข้ากันให้อัตโนมัติ) แล้วตรวจสอบลำดับท่อนพูดฝั่งขวา
        </Step>
        <Step num={2} title="ขั้นที่ 02 — เลือกองค์ประกอบ & กดเรนเดอร์เบื้องหลัง">
          เลือก <strong>เสียงพากย์</strong> (ฟังเสียงตัวอย่างได้), <strong>แหล่งภาพ B-roll</strong> (คลังสต็อกฟรี / Motion B-Roll 60fps / ภาพ AI เฉพาะฉาก / เลือกใส่เอง), <strong>เพลงประกอบ</strong> และ <strong>พิธีกร AI</strong> (ถ้าต้องการ)
          จากนั้นกดปุ่มเรนเดอร์ — <strong>ปิดแท็บหรือสลับหน้าไปทำอย่างอื่นได้เลย</strong> ระบบประมวลผลเบื้องหลังจนเสร็จ
        </Step>
        <Step num={3} title="ขั้นที่ 03 — แต่งซับ สลับภาพ & กดส่งออกวิดีโอ">
          เมื่อเรนเดอร์เสร็จ คุณจะได้<strong>พรีวิวพร้อมแต่ง</strong> แก้คำผิดในซับ ปรับพาดหัว เปลี่ยนเพลง หรือกดเปลี่ยนภาพ B-roll เฉพาะฉากที่ยังไม่ถูกใจได้ทันที
          เมื่อเป๊ะแล้วกด <strong>ส่งออกวิดีโอ</strong> เพื่อเบิร์นทุกเลเยอร์ลงไฟล์ MP4 คมชัดและบันทึกลง Gallery!
        </Step>

        <Callout kind="info">
          <strong>เข้าใจความต่าง:</strong> <em>เรนเดอร์เบื้องหลัง</em> = สร้างเสียง + ภาพ + ซับออกมาเป็นโปรเจกต์แก้ไขได้ · <em>ส่งออกวิดีโอ</em> = รวมไฟล์ขั้นสุดท้ายเป็น MP4 พร้อมดาวน์โหลด (ไม่คิดโควตานาทีซ้ำตอนส่งออก!)
        </Callout>
      </Section>

      <Section title="ตัวเลือกภาพประกอบ B-roll ทั้ง 4 แบบ" icon={<Layers className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <ul className="space-y-2">
          <li><strong>คลังสต็อกอัตโนมัติ (ฟรี 0 เครดิต)</strong> — ระบบค้นหาวิดีโอและภาพจากคลังกลางให้เข้ากับประโยคพูดโดยไม่ต้องใส่คีย์ Pexels/Pixabay เอง</li>
          <li><strong>Motion B-Roll 60fps (ฟรี 0 เครดิต)</strong> — ฉากแอนิเมชันกราฟิกเคลื่อนไหว 6 ธีม คุมโทนสีตามแบรนด์อัตโนมัติ เหมาะกับคลิปสรุปความรู้/ข่าว/ตัวเลข</li>
          <li><strong>ภาพประกอบ Hero AI Image (2 เครดิต/รูป · แผน PRO/BUSINESS)</strong> — วาดภาพ AI ใหม่เฉพาะเนื้อหาแต่ละฉาก หรือใช้โหมด AutoMix ผสมสต็อกกับภาพ AI ให้คุ้มเครดิต</li>
          <li><strong>ใส่ B-roll เอง / ไม่ใช้ B-roll</strong> — เว้นช่องว่างไว้เลือกอัปโหลดรูป/คลิปสินค้าของคุณใส่เองทีละช่วงในหน้าไทม์ไลน์</li>
        </ul>
      </Section>

      <Section title="ส่งคลิปไปตั้งเวลาโพสต์โซเชียลใน 1 คลิก" icon={<Share2 className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          หลังส่งออกวิดีโอเสร็จ นอกจากกดดาวน์โหลด MP4 ลงเครื่องและกดคิดสคริปต์คลิปถัดไปได้ทันทีแล้ว
          คุณยังสามารถกดปุ่ม <strong>ส่งคลิปไปโพสต์ต่อ</strong> เพื่อส่งไฟล์วิดีโอพร้อมแคปชันและแฮชแท็กไปยังระบบจัดตารางโพสต์ของ Hero AI ได้ในคลิกเดียว
        </p>
      </Section>

      <Section title="เคล็ดลับประหยัดเวลาและโควตา" icon={<Lightbulb className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip>ตรวจแก้คำผิดของซับและตำแหน่งพาดหัวในขั้นที่ 03 ให้เรียบร้อยก่อนกดส่งออกวิดีโอ จะได้ไฟล์จริงที่สมบูรณ์ในรอบเดียว</Tip>
          <Tip>หากภาพ B-roll ฉากไหนไม่ตรงใจ ไม่ต้องเรนเดอร์ใหม่ทั้งคลิป — คลิกที่ฉากนั้นบนไทม์ไลน์แล้วกดค้นหาสต็อกใหม่หรืออัปโหลดภาพทับเฉพาะฉากได้เลย</Tip>
        </Tips>
      </Section>

      <div className="flex justify-end">
        <Link
          href="/video-editor"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          เปิดตัวตัดต่อแบบละเอียด <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
