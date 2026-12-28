import { UserRound, Video, Mic, Move } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, QuickGrid, FeatureCard } from "../_components/ui";

export const meta: DocMeta = {
  slug: "avatar",
  title: "เสียงพากย์ AI & พิธีกร AI (Avatar)",
  category: "สร้างวิดีโอ",
  order: 50,
  keywords: ["avatar", "heygen", "พิธีกร", "เสียงพากย์", "hero voice", "elevenlabs", "โคลนเสียง", "bookend", "full", "green screen"],
  summary: "เลือกเสียงพากย์ไทยธรรมชาติของระบบ โคลนเสียงตัวเอง และวิธีใส่พิธีกร AI แบบประหยัดโควตา",
};

export default function AvatarDoc() {
  return (
    <div className="space-y-5">
      <Section title="ระบบเสียงพากย์ไทย (พร้อมใช้ทันทีไม่ต้องใส่คีย์)" icon={<Mic className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>ในหน้าสร้างคลิป กดปุ่มเล่นข้างชื่อเสียงเพื่อฟังตัวอย่าง กด <strong>เปลี่ยนเสียง</strong> เพื่อเลือกเสียงอื่น แล้วตรวจคำอ่านก่อนสร้างคลิป ถ้าจะใส่พิธีกร AI ให้เปิด <a href="/video-editor" className="underline">ตัวตัดต่อแบบละเอียด</a> แล้วเลือกตัวเลือกพิธีกรที่บัญชีของคุณใช้ได้</p>
        <QuickGrid>
          <FeatureCard badge="ค่าเริ่มต้น · ฟรีในแพ็ก" title="เสียงพากย์ AI ของระบบ">
            มีให้เลือกหลายโทนทั้งผู้หญิงและผู้ชาย พูดภาษาไทยและคำทับศัพท์เป็นธรรมชาติ กดปุ่มฟังตัวอย่างเสียงก่อนเรนเดอร์ได้ทันทีโดยไม่ต้องผูกคีย์ใด ๆ
          </FeatureCard>
          <FeatureCard badge="ตัวเลือกเสริม" title="ElevenLabs (เสียงโคลนส่วนตัว)">
            สำหรับผู้ที่มีบัญชี ElevenLabs ของตัวเอง สามารถนำ API Key มาเชื่อมที่หน้า <a href="/settings?tab=api-keys" className="text-violet-300 underline">ตั้งค่าคีย์เชื่อมต่อ</a> เพื่อใช้เสียงโคลนเฉพาะตัวได้ (รองรับโมเดล v3/v4)
          </FeatureCard>
        </QuickGrid>
      </Section>

      <Section title="3 โหมดพิธีกร AI (Avatar)" icon={<UserRound className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>หากต้องการให้มีพิธีกรพูดหน้ากล้องในคลิป คุณเลือกช่วงที่พิธีกรปรากฏตัวได้ 3 รูปแบบ:</p>
        <Step num={1} title="Bookend — เปิดหัวคลิปอย่างเดียว (แนะนำ ประหยัดและน่าดู)">
          พิธีกรปรากฏเฉพาะช่วงเกริ่นนำต้นคลิป (เช่น 5 วินาทีแรกเพื่อสร้างความน่าเชื่อถือ) จากนั้นตัดเข้าภาพ B-roll เต็มจอตลอดเนื้อหา
        </Step>
        <Step num={2} title="Bookend-both — เปิดหัวและปิดท้ายคลิป">
          พิธีกรออกมาเปิดเรื่องตอนต้น และกลับออกมาสรุปชวนกดติดตาม (CTA) ตอนท้ายคลิป ส่วนตรงกลางเป็นภาพประกอบ B-roll
        </Step>
        <Step num={3} title="Full — พิธีกรพูดตลอดทั้งคลิป">
          เห็นพิธีกรพูดต่อเนื่องตั้งแต่ต้นจนจบ (คล้ายตั้งกล้องถ่ายเองทั้งคลิป แต่ใช้โควตาวินาทีของ HeyGen สูงที่สุด)
        </Step>
      </Section>

      <Section title="2 วิธีนำพิธีกรเข้าคลิป" icon={<Video className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Step num={1} title="สร้างอัตโนมัติผ่าน HeyGen (สำหรับผู้ที่เชื่อมคีย์ HeyGen)">
          ใส่ HeyGen API Key ที่หน้า <a href="/settings?tab=api-keys" className="text-violet-300 underline">ตั้งค่าคีย์เชื่อมต่อ</a> แล้วเลือกตัวละครหรือ Talking Photo ของคุณ ระบบจะส่งบทไปสร้างคลิปขยับปากตรงเสียงให้อัตโนมัติ (รองรับ HeyGen API v3)
        </Step>
        <Step num={2} title="อัปโหลดไฟล์วิดีโอพิธีกร / Green Screen เอง">
          มีไฟล์วิดีโอพิธีกรที่ถ่ายหรือเจนไว้แล้ว สามารถอัปโหลดเข้ามาตรง ๆ เลือกได้ทั้งแบบ <strong>ตัดฉากเขียวอัตโนมัติ (Green Screen)</strong> หรือ <strong>วิดีโอเต็มจอ</strong>
        </Step>
      </Section>

      <Callout kind="warn">
        <strong>ทิปประหยัดงบ HeyGen:</strong> HeyGen คิดเครดิตฝั่งเขาตามจำนวนวินาทีที่สร้าง แนะนำเลือกโหมด <strong>Bookend (เปิด 5 วิ)</strong> จะประหยัดกว่าแบบทั้งคลิปได้ถึง 80–90% และทำให้คลิปดูมีจังหวะตัดสลับไม่น่าเบื่อด้วยครับ
      </Callout>

      <Section title="จัดขนาดและตำแหน่งพิธีกรซ้ำได้ฟรี" icon={<Move className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          หลังสร้างคลิปพิธีกรเสร็จแล้ว คุณสามารถปรับขนาด ขยับตำแหน่งซ้าย-ขวา-บน-ล่าง หรือซ่อนเลเยอร์พิธีกรในบางช่วงแล้วส่งออกใหม่ได้เรื่อย ๆ
          โดย<strong>ไม่ต้องเสียโควตาสร้าง Avatar ใหม่</strong> เพราะระบบนำไฟล์พิธีกรเดิมมาจัดวางเลเยอร์ใหม่ให้ทันที
        </p>
      </Section>
    </div>
  );
}
