import Link from "next/link";
import { Rocket, Sparkles, CheckCircle2, ArrowRight } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, DocScreenshot, QuickGrid, FeatureCard } from "../_components/ui";

export const meta: DocMeta = {
  slug: "getting-started",
  title: "เริ่มต้นใช้งานใน 3 นาที",
  category: "เริ่มต้น",
  order: 10,
  keywords: ["เริ่ม", "แนะนำ", "ภาพรวม", "มือใหม่", "getting started", "start", "overview", "คลิปแรก"],
  summary: "เข้าใจภาพรวมทั้งหมดของ HERO AI และวิธีทำคลิปสั้นชิ้นแรกให้เสร็จพร้อมโพสต์ใน 3 นาที โดยไม่ต้องใส่ API Key",
};

export default function GettingStartedDoc() {
  return (
    <div className="space-y-5">
      <Section title="HERO AI ช่วยคุณทำคลิปสั้นยังไง?" icon={<Rocket className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          <strong>Hero AI Creator Studio</strong> คือสตูดิโอสร้างคลิปสั้นแนวตั้ง <strong>9:16</strong> อัตโนมัติสำหรับ TikTok, Reels และ YouTube Shorts
          แค่มีไอเดียหรือสคริปต์ (หรือมีคลิปพูดหน้ากล้องที่ถ่ายไว้) ระบบจะจัดการพากย์เสียง คัดภาพประกอบ ใส่ซับไทยตรงคำพูด และวางพาดหัวไม่ทับใบหน้าให้ครบจบในที่เดียว
        </p>

        <QuickGrid>
          <FeatureCard badge="ไม่ต้องมีกล้อง" title="สายไม่เปิดหน้า (Faceless)">
            พิมพ์หัวข้อใน <strong>Hero Script</strong> → ส่งเข้า <strong>Video Editor</strong> → ระบบสร้างเสียงพากย์ + ภาพสต็อก/ภาพ AI/Motion + ซับไทยไวรัลให้ทันที
          </FeatureCard>
          <FeatureCard badge="มีฟุตเทจเอง" title="สายพูดหน้ากล้อง / Vlog">
            อัปโหลดคลิปพูดแนวตั้งหรือแนวนอน (ต่อกันได้ถึง 5 คลิป) หรือโยนฟุตเทจให้ <strong>AI Story Director</strong> คัดช็อตตามบีตและใส่ซับให้อัตโนมัติ
          </FeatureCard>
        </QuickGrid>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/video-editor-step1.webp"
        alt="หน้าจอ Video Editor ขั้นที่ 1 — เลือกโหมดสร้างคลิป เทมเพลตสไตล์ และสคริปต์"
        caption="เปิดหน้า Video Editor ปุ๊บ เลือกได้ทันทีว่าจะเริ่มจากพิมพ์สคริปต์ ใช้คลิปพูดของตัวเอง หรือโยนฟุตเทจให้ AI ตัด พร้อมเทมเพลตสำเร็จรูป"
        highlights={[
          "เลือกโหมดเริ่มต้น 3 รูปแบบ",
          "แตะเลือกเทมเพลตสไตล์วิดีโอใน 1 คลิก",
          "ระบบแบ่งท่อน HOOK · เนื้อหา · CTA ให้อัตโนมัติ",
        ]}
      />

      <Section title="ทำคลิปแรกให้เสร็จใน 3 ขั้นตอน" icon={<Sparkles className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Callout kind="info">
          <strong>สมัครปุ๊บเริ่มทำคลิปได้ทันที ไม่ต้องใส่ API Key</strong> — ระบบเตรียมเสียงพากย์ AI และคลังภาพ/วิดีโอประกอบ (B-roll) ไว้ให้พร้อมแล้ว และผู้ใช้ใหม่ยังมีสิทธิ์ทดลองฟีเจอร์ PRO ฟรี 7 วัน
        </Callout>

        <Step num={1} title="ใส่สคริปต์ หรืออัปโหลดคลิปพูด (ขั้นที่ 01)">
          เปิดหน้า <strong>สร้างวิดีโอ (Video Editor)</strong> เลือกการ์ดเทมเพลตสไตล์ที่ชอบ แล้วพิมพ์สคริปต์ (1 บรรทัด = 1 ช่วงภาพ)
          หรือถ้ายังคิดบทไม่ออก ให้ไปกดสร้างบทใน 1 คลิกที่เมนู <strong>Hero Script</strong> ก่อนแล้วกดส่งเข้าตัดต่อ
        </Step>

        <Step num={2} title="เลือกเสียง เพลง และภาพประกอบ แล้วกดเรนเดอร์ (ขั้นที่ 02)">
          เลือกเสียงพากย์ (กดฟังตัวอย่างได้), เพลงพื้นหลัง (ระบบเบาเสียงเพลงตอนพูดให้อัตโนมัติ) และรูปแบบภาพประกอบ (คลังสต็อกฟรี / Motion B-Roll / ภาพ AI)
          จากนั้นกด <strong>เรนเดอร์</strong> — ระหว่างรอสามารถปิดแท็บไปทำอย่างอื่นได้ ระบบทำงานต่อเบื้องหลังให้จนเสร็จ
        </Step>

        <Step num={3} title="ตรวจตัวอย่าง แต่งซับ & กดส่งออกวิดีโอ (ขั้นที่ 03)">
          เมื่อเรนเดอร์เสร็จจะเข้าสู่ <strong>สตูดิโอแต่งซับ</strong> ปรับคำผิด เปลี่ยนสไตล์ซับ/พาดหัว หรือสลับภาพบางฉากได้ฟรีโดยไม่เสียโควตาเพิ่ม
          พอใจแล้วกดปุ่ม <strong>ส่งออกวิดีโอ</strong> เพื่อรับไฟล์ MP4 คมชัดพร้อมโพสต์ทันที!
        </Step>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/subtitle-studio-timeline.webp"
        alt="สตูดิโอแต่งซับไทย พาดหัว และไทม์ไลน์ 5 แทร็กก่อนส่งออกวิดีโอ"
        caption="หลังเรนเดอร์เสร็จ คุณสามารถตรวจแก้คำผิด ปรับสไตล์ซับ เปิด/ปิดพาดหัว และเลื่อนดูไทม์ไลน์สดก่อนกดส่งออกไฟล์จริง"
        highlights={[
          "แก้คำพูดรายการ์ดได้ทันที",
          "สลับสไตล์ซับไวรัล & พาดหัวเปิดคลิป",
          "กดส่งออกวิดีโอเพื่อรับไฟล์ MP4 จริง",
        ]}
      />

      <div
        className="flex flex-col gap-3 rounded-2xl p-5 sm:flex-row sm:items-center sm:justify-between"
        style={{
          background: "hsl(262 83% 58% / 0.10)",
          border: "1px solid hsl(262 83% 58% / 0.28)",
        }}
      >
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>พร้อมลองสร้างคลิปแรกของคุณหรือยัง?</p>
            <p className="text-xs mt-0.5" style={{ color: "var(--ui-text-muted)" }}>
              เริ่มจากบทตัวอย่างใน Video Editor ได้เลยใช้เวลาไม่ถึง 3 นาที
            </p>
          </div>
        </div>
        <Link
          href="/video-editor"
          className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          เปิด Video Editor <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
