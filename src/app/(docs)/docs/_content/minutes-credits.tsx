// อ้างอิงค่าจริงอัตโนมัติจาก src/lib/credit-packs.ts และ src/lib/credit-costs.ts เพื่อไม่ให้ตัวเลขคู่มือคลาดเคลื่อนจากระบบ
import { templateStoreEnabled } from "@/lib/ai-template-contract";
import Link from "next/link";
import { Clock, Coins, Wallet, QrCode, ArrowRight } from "lucide-react";
import type { DocMeta } from "./types";
import { CREDIT_PACK_LIST } from "@/lib/credit-packs";
import { CREDIT_COST, MONTHLY_GRANT } from "@/lib/credit-costs";
import { Section, Callout, DocScreenshot, QuickGrid, FeatureCard, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "minutes-credits",
  title: "แพ็กเกจ โควตานาที & การเติมเครดิต",
  category: "แผน & การใช้งาน",
  order: 60,
  keywords: [
    "นาที", "เครดิต", "credit", "minute", "plan", "แผน", "pro", "business", "free",
    "pricing", "โควตา", "overflow", "promptpay", "พร้อมเพย์", "เติมเครดิต", "รูป ai", ...(templateStoreEnabled ? ["AI Templates", "ZIP", "เทมเพลต"] : []),
  ],
  summary: "เข้าใจความต่างระหว่างโควตานาทีกับ Hero Credits, อัตราการใช้เครดิตสร้างรูป AI และวิธีสแกนเติมเครดิตผ่าน PromptPay QR / บัตร",
};

export default function MinutesCreditsDoc() {
  return (
    <div className="space-y-5">
      <Section title="เข้าใจง่ายใน 30 วินาที: «โควตานาที» ต่างจาก «เครดิต» ยังไง?" icon={<Clock className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <QuickGrid>
          <FeatureCard badge="รีเซ็ตทุก 30 วัน" title="1. โควตานาทีเรนเดอร์">
            คือเวลาสำหรับประมวลผลวิดีโอในแต่ละเดือน (นับขั้นต่ำ 1 นาที/คลิป และปัดตามความยาวจริง):
            <ul className="mt-1.5 space-y-1">
              <li>• <strong>FREE:</strong> 5 นาที (~5 คลิป) ต่อ 30 วัน</li>
              <li>• <strong>PRO:</strong> 80 นาที (~80 คลิป) ต่อ 30 วัน</li>
              <li>• <strong>BUSINESS:</strong> 150 นาที (~150 คลิป) ต่อ 30 วัน</li>
            </ul>
          </FeatureCard>

          <FeatureCard badge={templateStoreEnabled ? "เทมเพลต รูป AI และนาทีส่วนเกิน" : "รูป AI และนาทีส่วนเกิน"} title="2. Hero Credits (กระเป๋าเครดิต)">
            {templateStoreEnabled && "ใช้ปลดล็อก AI Templates ได้ทุกแผน และ"}ใช้ตามสิทธิ์ของบัญชี เช่น <strong>วาดภาพประกอบ AI</strong> หรือ <strong>เรนเดอร์เกินโควตานาที</strong>:
            <ul className="mt-1.5 space-y-1">
              <li>• <strong>FREE:</strong> แถม {MONTHLY_GRANT.FREE} เครดิต/เดือน</li>
              <li>• <strong>PRO:</strong> แถมฟรี <strong>{MONTHLY_GRANT.PRO} เครดิต/เดือน</strong></li>
              <li>• <strong>BUSINESS:</strong> แถมฟรี <strong>{MONTHLY_GRANT.BUSINESS} เครดิต/เดือน</strong></li>
            </ul>
          </FeatureCard>
        </QuickGrid>

        <Callout kind="info">
          <strong>สิทธิ์ทดลอง PRO ฟรี 7 วัน:</strong> บัญชีใหม่ที่อยู่ในช่วงทดลองฟรีจะได้ลองฟีเจอร์ PRO และสิทธิ์ทดลองวาดรูป AI ฟรีสูงสุด 8 รูป (เครดิตแถมรายเดือน {MONTHLY_GRANT.PRO}–{MONTHLY_GRANT.BUSINESS} เครดิตจะเริ่มแจกเมื่อสมัครแพ็กเกจชำระเงินจริง)
        </Callout>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/settings-credits-hub.webp"
        alt="หน้าตั้งค่าบัญชี & กระเป๋า Hero Credits — สแกนจ่าย PromptPay QR หรือบัตรเครดิต"
        caption="โฉมใหม่หน้า ตั้งค่าบัญชี & เครดิต: แสดงยอดเครดิตแยก 3 กระเป๋าชัดเจน แปลงเป็นจำนวนรูป AI/คลิปที่ทำได้ พร้อมปุ่มสแกนจ่าย PromptPay QR เข้าทันที"
        highlights={[
          "แยกยอด โควต้าแถม · โปรโมชัน · เครดิตที่ซื้อสะสม (ไม่หมดอายุ)",
          "เลือกสแกน PromptPay QR หรือตัดบัตรเครดิต/เดบิตได้ทันที",
          "ประวัติใบเสร็จแสดงจำนวนเครดิตที่ได้รับจริงทุกรายการ",
        ]}
      />

      <Section title="เครดิตถูกใช้กับงานไหนบ้าง? (อัตราชัดเจน)" icon={<Wallet className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <ul className="space-y-2">
          <li>
            <strong>วาดภาพประกอบ Hero AI Image / AutoMix (สำหรับ PRO & BUSINESS)</strong> — อัตรา{" "}
            <strong>{CREDIT_COST["image-open-custom-1k"]} เครดิต / 1 รูป</strong> (เฉลี่ยคลิปสั้น 1 คลิปที่มีภาพ AI 5–8 ฉาก จะใช้ประมาณ 10–16 เครดิต ส่วนการใช้คลังสต็อกและ Motion B-Roll ฟรี 0 เครดิต!)
          </li>
          <li>
            <strong>AI Story Director วิเคราะห์ฟุตเทจ (สำหรับ PRO & BUSINESS)</strong> — โหมดมาตรฐาน Flash{" "}
            <strong>{CREDIT_COST["story-director-flash"]} เครดิต/รอบ</strong> · โหมดละเอียดสูง Neon{" "}
            <strong>{CREDIT_COST["story-director-neon"]} เครดิต/รอบ</strong>
          </li>
          <li>
            <strong>นาทีเรนเดอร์ส่วนเกิน (Overflow Minutes)</strong> — เมื่อใช้นาทีรายเดือนครบแล้ว ระบบจะหักเครดิตเฉพาะส่วนที่เกินให้อัตโนมัติในอัตรา{" "}
            <strong>{CREDIT_COST.minute} เครดิต / 1 นาที</strong>
          </li>
        </ul>

        <Tips>
          <Tip><strong>ลำดับการหักเครดิตที่คุ้มที่สุดให้ผู้ใช้:</strong> ระบบจะเลือกหักเครดิต<em>แถมรายเดือน</em>และ<em>โปรโมชันที่ใกล้หมดอายุ</em>ก่อนเสมอ และเก็บ<strong>เครดิตที่คุณซื้อเองไว้ใช้เป็นลำดับสุดท้าย</strong></Tip>
          <Tip><strong>คืนเครดิตอัตโนมัติ 100%:</strong> หากการสร้างภาพหรือเรนเดอร์เกิดขัดข้องจากระบบ เครดิตที่กันไว้จะถูกคืนกลับเข้ากระเป๋าเดิมให้อัตโนมัติทุกครั้ง</Tip>
        </Tips>
      </Section>

      {templateStoreEnabled && <Section title="AI Templates · ปลดล็อก ZIP ครั้งเดียว" icon={<Wallet className="h-4 w-4" />}>
        <p>ทุกคนดูคลิปตัวอย่างใน <Link className="underline" href="/templates">AI Templates</Link> ได้โดยไม่ต้องเข้าสู่ระบบ
          เมื่อต้องการดาวน์โหลด ให้เข้าสู่ระบบด้วยบัญชี HERO ทุกแผนรวม FREE ใช้เครดิตที่ยังใช้ได้จากยอดรายเดือน โปรโมชัน และยอดที่เติมเอง</p>
        <p>ราคาเปิดตัวต่อชุด Free 0 · Basic 20 · Premium 30 · Signature 50 · Masterpiece 100 เครดิต
          ตรวจราคาปัจจุบัน รุ่น และยอดก่อนและหลังที่หน้ารายละเอียด แล้วกดยืนยัน หากยอดไม่พอ ให้เติมเครดิตและกลับมายืนยันอีกครั้ง
          การเติมเงิน เปิดหน้า หรือรีเฟรชไม่ทำให้เสียเครดิตค่าปลดล็อก</p>
        <p>เปิด <Link className="underline" href="/my-templates">My Templates</Link> เพื่อดาวน์โหลดรุ่นเดิมหรือรับอัปเดตชุดเดิมฟรี
          ใช้ซ้ำได้ตลอดแม้หมดสมาชิกหรือปิดขาย หากรุ่นใดมีปัญหา ทีมอาจระงับไฟล์นั้นชั่วคราวโดยยังเก็บสิทธิ์ไว้
          หากดาวน์โหลดสะดุด ให้ลองใหม่ฟรี หรือแจ้งทีมผ่านลิงก์ใน My Templates พร้อมชื่อชุดและรุ่น</p>
        <p>แตก ZIP แล้วทำตาม README ภาษาไทยบน macOS หรือ Windows เตรียม Node.js, Chrome และ FFmpeg พร้อม ffprobe
          เปิดโฟลเดอร์ด้วย Claude Code หรือ Codex ใช้บัญชีของคุณและคำสั่งตัวอย่างในคู่มือ ผู้ให้บริการ AI อาจคิดค่าบริการแยก
          ใช้สื่อของคุณเองได้โดยไม่ต้องเชื่อม HERO MCP เรนเดอร์ MP4 แนวตั้ง 1080 × 1920 ในเครื่องโดยไม่มีลายน้ำ HERO และไม่ใช้โควตานาทีบนเว็บ</p>
        <p>เฉพาะชุด 02 และ 07 มีทางเลือกเริ่มจากหัวข้อเพื่อสร้างคลิปฐานผ่าน HERO MCP
          ต้องมีสิทธิ์อยู่แล้วและอนุญาตส่งบทก่อน ตรวจนาที เครดิตสูงสุด และค่าใช้จ่ายภายนอกก่อนยืนยันสร้างแต่ละครั้ง
          ไม่มีการคิดค่าสร้างสื่อตอนปลดล็อก ZIP</p>
        <p>ทำคลิปสร้างรายได้และรับงานลูกค้าได้ ห้ามแจกหรือขายต่อไฟล์ต้นฉบับของ HERO
          โปรดทำตามสัญญาอนุญาตของส่วนประกอบแต่ละรายการ</p>
      </Section>}

      <Section title="แพ็กเติมเครดิต (จ่ายรายครั้ง ไม่ผูกตัดอัตโนมัติ · ไม่หมดอายุ)" icon={<Coins className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>เมื่อเครดิตรายเดือนหมดกลางเดือน คุณสามารถสแกน <strong>PromptPay QR</strong> หรือชำระด้วยบัตรเพื่อเติมเครดิตสะสมเพิ่มได้ทันที โดยเครดิตที่ซื้อจะ<strong>ไม่มีวันหมดอายุ</strong>:</p>

        <div className="grid gap-3 sm:grid-cols-3 pt-1">
          {CREDIT_PACK_LIST.map((pack) => (
            <div
              key={pack.id}
              className="rounded-xl p-4 space-y-1.5"
              style={
                pack.highlight
                  ? {
                      background: "hsl(262 83% 58% / 0.14)",
                      border: "1.5px solid hsl(262 83% 62% / 0.50)",
                    }
                  : {
                      background: "var(--ui-card-bg-2)",
                      border: "1px solid var(--ui-divider)",
                    }
              }
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold text-white">{pack.label}</span>
                {pack.badgeLabel && (
                  <span className="rounded-full bg-violet-500/25 px-2 py-0.5 text-[10px] font-bold text-violet-200">
                    โบนัส {pack.badgeLabel}
                  </span>
                )}
              </div>
              <p className="text-xl font-extrabold text-white">฿{pack.baht.toLocaleString()}</p>
              <p className="text-xs font-semibold text-violet-200">
                ได้ {pack.credits.toLocaleString()} เครดิต ({pack.bahtPerCreditLabel}/cr)
              </p>
              <p className="text-[11.5px]" style={{ color: "var(--ui-text-muted)" }}>
                เมื่อมีสิทธิ์สร้างรูป AI ได้ {pack.aiImages.toLocaleString()} รูป (~{pack.estimatedClipsLabel})
              </p>
            </div>
          ))}
        </div>

        <Callout kind="warn">
          <strong>บัญชี FREE</strong> ใช้เครดิต{templateStoreEnabled && "ปลดล็อก ZIP ใน AI Templates และ"}เติมนาทีเรนเดอร์ส่วนเกินบนเว็บได้
          การเติมเครดิต{templateStoreEnabled && "หรือปลดล็อก ZIP"} ไม่เพิ่มสิทธิ์ PRO, HERO MCP, รูป AI, AutoMix, Avatar, Hero Script หรือเสียงพรีเมียม
          คลิปที่เรนเดอร์บนเว็บด้วยแผน FREE ยังคงมีลายน้ำและยาวได้ไม่เกิน 2 นาที
        </Callout>
      </Section>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl p-5"
        style={{ background: "hsl(262 83% 58% / 0.10)", border: "1px solid hsl(262 83% 58% / 0.28)" }}>
        <div className="flex items-center gap-2.5">
          <QrCode className="h-5 w-5 text-violet-300 shrink-0" />
          <div>
            <p className="text-sm font-bold" style={{ color: "var(--ui-text-primary)" }}>เช็กยอดคงเหลือ เติมเครดิตด่วน หรือดูใบเสร็จย้อนหลัง</p>
            <p className="text-xs" style={{ color: "var(--ui-text-muted)" }}>เปิดหน้าตั้งค่า → แพ็กเกจ & เครดิต เพื่อสแกน PromptPay QR ได้ทันที</p>
          </div>
        </div>
        <Link
          href="/settings?tab=billing#credits"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          ไปที่กระเป๋าเครดิต <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
