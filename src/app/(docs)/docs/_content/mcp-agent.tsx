import Link from "next/link";
import { Terminal, Bot, Sparkles, ArrowRight } from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, DocScreenshot, QuickGrid, FeatureCard, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "mcp-agent",
  title: "สั่ง AI Agent ทำคลิปแทนคุณ (MCP)",
  category: "สั่งงานอัตโนมัติ",
  order: 55,
  keywords: [
    "mcp", "ai agent", "claude", "cursor", "claude code", "codex", "openclaw",
    "อัตโนมัติ", "token", "connector", "สั่งทำคลิป",
  ],
  summary: "เชื่อม Claude, Cursor หรือ AI Agent ตัวโปรดเข้ากับ HERO AI ใน 1 นาที เพื่อสั่งคิดบท สร้างคลิป ตรวจภาพ และส่งออกผ่านแชทได้รวดเดียว",
};

export default function McpAgentDoc() {
  return (
    <div className="space-y-5">
      <Section title="ต่อ AI Agent (MCP) แล้วทำอะไรได้บ้าง?" icon={<Bot className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <p>
          สำหรับสมาชิกแพ็กเกจ <strong>PRO / BUSINESS</strong> คุณสามารถเชื่อม AI ตัวโปรดของคุณ (เช่น <strong>Claude Desktop / Web, Claude Code, Cursor, Codex, OpenClaw</strong>)
          เข้ากับสตูดิโอ HERO AI ผ่านมาตรฐาน <strong>MCP (Model Context Protocol)</strong> เพื่อให้ AI สั่งสร้างและตัดต่อคลิปแทนคุณผ่านการพิมพ์คุยในแชทได้เลย!
        </p>

        <QuickGrid>
          <FeatureCard badge="ครบวงจรในแชทเดียว" title="สั่งคิดบท → สร้างคลิปทันที">
            พิมพ์บอกหัวข้อให้ AI คิดสคริปต์ เลือกชุดสไตล์ (เช่น ข่าวด่วน, รีวิวสินค้า, สารคดี AI) แล้วสั่งเรนเดอร์เบื้องหลังได้ทันทีโดยไม่ต้องสลับหน้าเว็บมากดยืนยันซ้ำ
          </FeatureCard>
          <FeatureCard badge="ตรวจและแก้ก่อนส่งออก" title="ขอดูเฟรมตัวอย่าง & แก้ฟรีไม่เสียโควตา">
            สั่งให้ AI ดึงภาพพรีวิวแต่ละฉากมาตรวจ แก้ข้อความซับ เปลี่ยนพาดหัว เปลี่ยนเพลง หรืออัปโหลดรูป/วิดีโอของคุณเข้าไปแทนบางฉาก แล้วค่อยสั่งส่งออกไฟล์ MP4 จริง
          </FeatureCard>
        </QuickGrid>
      </Section>

      <DocScreenshot
        src="/docs/screenshots/studio-connect.webp"
        alt="หน้าเชื่อม AI แสดงขั้นตอนเชื่อมบัญชี Claude พร้อมปุ่มคัดลอกลิงก์"
        caption="เลือกแท็บของแอปที่ใช้งาน แล้วทำตามขั้นตอนที่แสดงในแท็บนั้น"
      />

      <Section title="วิธีเชื่อมต่อที่ง่ายที่สุด (เลือกตามแอปที่คุณใช้)" icon={<Terminal className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Step num={1} title="วิธีที่ 1: ใช้ Claude (Desktop / Web) — เชื่อมผ่าน Login ไม่ต้องสร้าง Token">
          เปิด <Link href="/mcp" className="underline">เชื่อม AI</Link> เลือก Claude แล้วกด <strong>คัดลอกลิงก์</strong> จากนั้นเปิดหน้า{" "}
          <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener noreferrer" className="text-violet-300 underline font-semibold">Connectors ของ Claude</a>{" "}
          กด <strong>+ Add</strong> เลือก <strong>Add custom connector</strong> แล้ววางลิงก์{" "}
          <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-violet-200">https://<wbr />studio.<wbr />heroaiengine.com<wbr />/api/mcp</code>{" "}
          กด <strong>Continue</strong> แล้วกด <strong>Add</strong> จากนั้นล็อกอินด้วยบัญชี HERO AI ของคุณ
        </Step>

        <Step num={2} title="วิธีที่ 2: ใช้ Claude Code / Cursor / Codex / Agent อื่น — ใช้ Token 1 คลิก">
          ในหน้า <Link className="underline" href="/mcp">เชื่อม AI</Link> เลือก <strong>สายเทคนิค</strong> ถ้าใช้หน้าตาเดิม ไปที่ <Link className="underline" href="/settings?tab=mcp">ตั้งค่า → ต่อ AI Agent</Link>
          กด <strong>สร้างโทเค็น</strong> แล้วทำตามคำแนะนำของโปรแกรมที่ใช้ เก็บรหัสไว้ในที่ปลอดภัย เพราะหน้าจอจะแสดงรหัสเพียงครั้งเดียว
        </Step>

        <Step num={3} title="ลองสั่งงานจากแชท">
          เมื่อต่อสำเร็จ ลองพิมพ์ <em>“ช่วยร่างบทคลิป 30 วินาทีเรื่องกาแฟ แล้วบอกค่าใช้จ่ายก่อนเริ่มสร้าง”</em> ตรวจจำนวนนาทีและเครดิตก่อนยืนยันงาน
        </Step>

        <Callout kind="warn">
          <strong>เก็บโทเค็นเป็นความลับ</strong> ห้ามโพสต์ลงแชทหรือแนบไปกับภาพหน้าจอ หากเลิกใช้เครื่องนั้น ให้กด <strong>ยกเลิก</strong> ข้างชื่อโทเค็น หรือ <strong>เพิกถอน</strong> ในหน้าตาเดิม
        </Callout>
      </Section>

      <Section title="เคล็ดลับการสั่ง AI Agent ให้ได้คลิปตรงใจ" icon={<Sparkles className="h-4 w-4 text-violet-300" strokeWidth={2.25} />}>
        <Tips>
          <Tip>หากตั้งค่า <strong>Brand Kit</strong> ประจำช่องไว้แล้ว บอกชื่อแบรนด์ให้ AI ทราบได้เลย ระบบจะดึงสี โลโก้ เสียง และสไตล์ซับของแบรนด์มาใช้ให้อัตโนมัติ</Tip>
          <Tip>สั่งให้ AI ค้นหาสไตล์จาก <strong>คลังสไตล์ตัดต่อ</strong> (<code className="rounded bg-white/10 px-1 py-0.5 text-xs text-violet-200">search_styles</code> / <code className="rounded bg-white/10 px-1 py-0.5 text-xs text-violet-200">get_style_detail</code>) แล้วผูก <code className="rounded bg-white/10 px-1 py-0.5 text-xs text-violet-200">styleSlug</code> หรือ <code className="rounded bg-white/10 px-1 py-0.5 text-xs text-violet-200">insertSlug</code> ตอนสร้างคลิปได้เลย จะได้จังหวะตัดต่อ พาดหัว ซับ และฉาก Motion B-Roll เหมือนหน้าเว็บทุกประการ (<Link href="/docs/style-community" className="text-violet-300 underline font-semibold">อ่านวิธีใช้คลังสไตล์</Link>)</Tip>
          <Tip>เลือกผสมแหล่งภาพได้อย่างประหยัด: ใช้ฉาก <strong>Motion B-Roll / ภาพสต็อก (0 เครดิตเพิ่ม)</strong>, ให้ <strong>Hero AI Image</strong> เจนภาพประกอบ หรืออัปโหลดภาพและวิดีโอของคุณเองมาแทรกเป็น B-Roll รายฉากก็ได้</Tip>
          <Tip>เปิด <Link className="underline" href="/videos">คลิปของฉัน</Link> เพื่อดูงานที่สร้างผ่านแชท เมื่อพร้อมแล้วเลือกแก้คลิปหรือดาวน์โหลด</Tip>
        </Tips>
      </Section>

      <div className="flex justify-end">
        <Link
          href="/mcp"
          className="inline-flex min-h-10 items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold text-white transition hover:brightness-110"
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)" }}
        >
          ไปที่หน้าต่อ AI Agent (MCP) <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </div>
  );
}
