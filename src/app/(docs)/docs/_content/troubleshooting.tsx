import Link from "next/link";
import { LifeBuoy, CreditCard, Film, MessageCircle } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Callout, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "troubleshooting",
  title: "คำถามที่พบบ่อย & วิธีแก้ปัญหา (FAQ)",
  category: "แผน & การใช้งาน",
  order: 70,
  keywords: [
    "error", "ปัญหา", "แก้", "faq", "503", "b-roll", "key", "avatar fail",
    "troubleshoot", "promptpay", "เครดิตไม่เข้า", "แนวนอน", "กู้คืน", "ปิดแท็บ",
  ],
  summary: "รวมคำตอบเรื่องการเรนเดอร์เบื้องหลัง การอัปโหลดคลิป การสแกนจ่าย PromptPay/เครดิต และวิธีติดต่อทีมซัพพอร์ต",
};

export default function TroubleshootingDoc() {
  return (
    <div className="space-y-5">
      <Section title="คำถามเรื่องการสร้างวิดีโอ & การตัดต่อ" icon={<Film className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Callout kind="info">
          <strong>เผลอปิดแท็บหรือสลับแอปตอนกำลังเรนเดอร์ งานจะหายไหม?</strong><br />
          ไม่หายครับ! งานเรนเดอร์ทำงานบนเซิร์ฟเวอร์เบื้องหลัง เมื่อเปิดหน้า Dashboard หรือ Video Editor กลับมา ระบบจะดึงงานที่เสร็จแล้วขึ้นมาให้แต่งซับต่ออัตโนมัติ (รวมถึงคำที่แก้ค้างไว้ในหน้าแต่งซับก็ถูกเซฟอัตโนมัติเช่นกัน)
        </Callout>

        <Callout kind="tip">
          <strong>ถ่ายคลิปพูดเป็นแนวนอน (16:9) หรือถ่ายแยกหลายเทค อัปโหลดได้ไหม?</strong><br />
          อัปโหลดได้เลยครับ ในโหมด <em>ใช้คลิปพูดของตัวเอง</em> รองรับทั้งคลิปแนวตั้ง 9:16 และแนวนอน 16:9 พร้อมนำมาต่อเรียงกันได้สูงสุด 5 ช่วงในโปรเจกต์เดียว
        </Callout>

        <Callout kind="warn">
          <strong>ภาพประกอบ B-roll บางฉากยังไม่ตรงใจ ต้องเรนเดอร์ใหม่ทั้งคลิปไหม?</strong><br />
          ไม่ต้องครับ ในหน้าแต่งซับ (ขั้นที่ 03) คุณสามารถคลิกที่ฉากนั้นบนไทม์ไลน์แล้วกดค้นหาภาพสต็อกใหม่ สร้างภาพ AI เฉพาะฉาก หรืออัปโหลดรูปสินค้าของคุณทับฉากนั้นได้ทันทีโดยไม่เสียโควตานาทีซ้ำ
        </Callout>

        <Callout kind="warn">
          <strong>สร้างพิธีกร AI (HeyGen) ไม่สำเร็จ</strong><br />
          ตรวจสอบที่หน้า <Link href="/settings?tab=api-keys" className="underline text-amber-200">ตั้งค่า → คีย์เชื่อมต่อ</Link> ว่า HeyGen Key ยังมีโควตาวินาทีคงเหลือ และเลือกตัวละครที่ต้องการเรียบร้อยแล้ว (แนะนำใช้โหมด Bookend 5 วินาทีเพื่อประหยัดโควตา HeyGen)
        </Callout>
      </Section>

      <Section title="คำถามเรื่องแพ็กเกจ เครดิต & การชำระเงิน" icon={<CreditCard className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip>
            <strong>สแกนจ่าย PromptPay QR แล้ว เครดิตหรือแพ็กเกจเข้าตอนไหน?</strong> — ปกติระบบยืนยันยอดอัตโนมัติภายในไม่กี่วินาทีหลังสแกนสำเร็จ หากธนาคารส่งสัญญาณช้ากว่าปกติ กดปุ่ม <em>“ตรวจสอบอีกครั้ง”</em> บนหน้าตั้งค่าได้เลย
          </Tip>
          <Tip>
            <strong>เครดิตที่ซื้อเพิ่มมีวันหมดอายุไหม?</strong> — <strong>ไม่มีวันหมดอายุครับ</strong> เก็บสะสมไว้ใช้ข้ามเดือนได้ตลอด และระบบจะเลือกใช้เครดิตแถมรายเดือน/โปรโมชันก่อนเสมอ
          </Tip>
          <Tip>
            <strong>ทำไมเติมเครดิตบนแผน FREE แล้วยังกดสร้างรูป AI ไม่ได้?</strong> — เครดิตบนแผน FREE ใช้สำหรับเติมเวลาเรนเดอร์ส่วนเกินเท่านั้น ส่วนฟีเจอร์รูป AI, AutoMix, Hero Script และการลบลายน้ำเป็นสิทธิ์ของแพ็กเกจ <strong>PRO / BUSINESS</strong>
          </Tip>
          <Tip>
            <strong>เช็กใบเสร็จหรือรายการที่ยังชำระค้างอยู่ได้ที่ไหน?</strong> — เปิดหน้า <Link href="/settings?tab=billing" className="text-violet-300 underline">ตั้งค่าบัญชี → แพ็กเกจ & เครดิต</Link> เลื่อนลงไปที่หัวข้อ <em>ประวัติการชำระเงิน</em> สามารถกดชำระต่อหรือทิ้งรายการที่ไม่ได้ใช้แล้วได้เองทันที
          </Tip>
        </Tips>
      </Section>

      <Section title="ยังไม่หายสงสัย? ทักหาทีมงานได้โดยตรง" icon={<LifeBuoy className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          หากพบปัญหาการใช้งาน สามารถเปิดหน้า <Link href="/settings" className="text-violet-300 underline font-semibold">ตั้งค่าบัญชี</Link> แล้วกดปุ่ม{" "}
          <span className="inline-flex items-center gap-1 font-semibold text-violet-200"><MessageCircle className="h-3.5 w-3.5" /> ติดต่อทีมงาน</span>{" "}
          แนบภาพหน้าจออาการที่พบส่งเข้ามาได้เลย ทีมซัพพอร์ตพร้อมตรวจสอบและตอบกลับทางอีเมลภายใน 24 ชั่วโมงครับ
        </p>
      </Section>
    </div>
  );
}
