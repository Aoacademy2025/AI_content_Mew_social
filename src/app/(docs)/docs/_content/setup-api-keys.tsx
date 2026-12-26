import { KeyRound } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, ApiRow, Callout, KeyLink } from "../_components/ui";
import { SetupApiKeysGeminiNote } from "./setup-api-keys-gemini-note";

export const meta: DocMeta = {
  slug: "setup-api-keys",
  title: "เชื่อมต่อคีย์บริการเสริม (ไม่จำเป็นต้องใส่)",
  category: "แผน & การใช้งาน",
  order: 65,
  keywords: ["key", "api key", "pexels", "pixabay", "elevenlabs", "heygen", "gemini", "settings", "คีย์", "ตั้งค่า", "บริการเสริม"],
  summary: "สมัครแล้วทำคลิปได้ทันทีโดยไม่ต้องใส่คีย์ — บทนี้สำหรับผู้ที่อยากเชื่อมเสียงโคลน ElevenLabs หรือพิธีกร HeyGen เพิ่มเติม",
};

export default function SetupApiKeysDoc() {
  return (
    <div className="space-y-5">
      <Callout kind="info">
        <strong>ไม่ต้องใส่ API Key ก็เริ่มทำคลิปได้ครบทันที!</strong> — ระบบเตรียม AI คิดบท, เสียงพากย์ไทย, ระบบถอดซับตรงคำพูด และคลังวิดีโอ/ภาพประกอบสต็อกไว้ให้พร้อมใช้งานตั้งแต่สมัครเสร็จ
      </Callout>

      <Section
        title="บริการเสริมที่เชื่อมต่อเพิ่มได้ตามต้องการ"
        icon={<KeyRound className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}
      >
        <p>คีย์ด้านล่างเป็น<strong>ทางเลือกเสริมทั้งหมด</strong> ใส่เฉพาะเมื่อคุณมีบัญชีผู้ให้บริการเหล่านี้อยู่แล้วและต้องการนำมาเชื่อมต่อกับช่องของคุณ:</p>

        <ApiRow
          name="ElevenLabs (สำหรับใช้เสียงโคลนส่วนตัว)"
          desc="นำเสียงโคลนหรือเสียงพากย์จากบัญชี ElevenLabs ของคุณมาใช้ใน Video Editor — ไม่ใส่ก็ใช้เสียง AI ภาษาไทยของระบบได้ทันที"
          link="https://elevenlabs.io"
          linkLabel="เปิดเว็บ ElevenLabs"
        />
        <ApiRow
          name="HeyGen (สำหรับสร้างพิธีกร AI ขยับปาก)"
          desc="เชื่อมตัวละคร Avatar หรือ Talking Photo จากบัญชี HeyGen ของคุณ — ไม่ใส่ก็ได้คลิปเสียงพากย์ + ภาพ B-roll หรืออัปคลิปพูดเองได้ปกติ"
          link="https://app.heygen.com"
          linkLabel="เปิดเว็บ HeyGen"
        />
        <ApiRow
          name="Pexels / Pixabay ส่วนตัว (ไม่จำเป็น)"
          desc="ระบบมีคลังสต็อกกลางให้ใช้งานฟรีอยู่แล้ว — ใส่เฉพาะกรณีที่คุณต้องการแยกใช้โควตา API ส่วนตัวของตัวเอง"
          link="https://www.pexels.com/api/"
          linkLabel="หน้าขอคีย์ Pexels"
        />
      </Section>

      <Section title="วิธีบันทึกและทดสอบคีย์ใน 3 ขั้น">
        <Step num={1} title="เปิดหน้าตั้งค่าคีย์เชื่อมต่อ">
          <p><KeyLink /></p>
        </Step>
        <Step num={2} title="เลือกบริการแล้ววางคีย์">
          วางคีย์ลงในช่องของบริการที่สมัครไว้เท่านั้น ตรวจชื่อบริการให้ตรงก่อนบันทึก
        </Step>
        <Step num={3} title="บันทึกและทดสอบ">
          กด <strong>บันทึกและทดสอบ</strong> แล้วดูผลที่แสดงข้างบริการ ถ้ายังเห็นหน้าตาเดิม ให้กดทดสอบและบันทึกตามปุ่มที่แสดง
        </Step>
      </Section>

      <Callout kind="warn">
        <strong>ความปลอดภัยสำคัญที่สุด:</strong> ห้ามส่งรหัส API Key ของคุณลงในช่องแชทสาธารณะหรือตั๋วแจ้งปัญหา — ให้วางบันทึกเฉพาะในหน้าตั้งค่าของระบบเท่านั้น
      </Callout>

      <SetupApiKeysGeminiNote />
    </div>
  );
}
