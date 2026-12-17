"use client";

import Link from "next/link";
import { useState } from "react";
import {
  FileArchive,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  Monitor,
  Globe,
  MessageSquareText,
  HelpCircle,
  Download,
  Layers,
  Copy,
  Check,
} from "lucide-react";
import type { DocMeta } from "./types";
import { Section, Step, Callout, QuickGrid, FeatureCard, Tips, Tip } from "../_components/ui";

export const meta: DocMeta = {
  slug: "ai-templates",
  title: "วิธีใช้งาน AI Templates (ฉบับมือใหม่)",
  category: "สร้างวิดีโอ",
  order: 29,
  keywords: [
    "ai templates",
    "templates",
    "เทมเพลต",
    "zip",
    "my templates",
    "claude",
    "claude desktop",
    "claude code",
    "codex",
    "เรนเดอร์ในเครื่อง",
    "ไม่เสียนาที",
    "ฟรี",
  ],
  summary:
    "คู่มือเริ่มต้นสำหรับมือใหม่: เข้าใจความต่างจากคลังสไตล์บนเว็บ โหลดชุดฟรี 0 เครดิต แตกไฟล์ ZIP แล้วเปิดสั่งตัดต่อเป็นภาษาไทยในแอป Claude หรือ Codex Desktop",
};

const COMPARE_ROWS = [
  {
    topic: "ทำงานที่ไหน",
    web: "ทำและเรนเดอร์บนเว็บ HERO AI Studio ทันที",
    tpl: "ดาวน์โหลดไฟล์ ZIP ไปให้ AI เรนเดอร์บนคอมพิวเตอร์ของคุณ",
  },
  {
    topic: "การใช้นาทีเรนเดอร์ HERO",
    web: "หักตามโควตานาทีของแพ็กเกจ (FREE / PRO / BUSINESS)",
    tpl: "ไม่เสียนาทีเรนเดอร์ HERO และไม่มีลายน้ำ HERO (ปลดล็อกครั้งเดียวใช้ซ้ำได้ตลอด)",
  },
  {
    topic: "แอปที่ต้องใช้",
    web: "แค่เบราว์เซอร์ (มือถือหรือคอมฯ ก็ได้)",
    tpl: "แอป Claude Desktop (แท็บ Code) หรือ Codex Desktop App บน Mac / Windows",
  },
  {
    topic: "เหมาะกับใคร",
    web: "อยากกดไม่กี่คลิกจบไว ไม่ต้องเตรียมแอปเพิ่ม",
    tpl: "อยากทำคลิปซ้ำได้ไม่อั้น ปรับแต่งละเอียดด้วย AI บนเครื่องเอง และใช้ไฟล์สื่อส่วนตัว",
  },
] as const;

const PROMPT_EXAMPLES = [
  {
    badge: "ขั้นแรก · ลองทำคลิปตัวอย่าง",
    title: "ทดสอบเรนเดอร์จากไฟล์ตัวอย่างใน ZIP",
    prompt: "ช่วยอ่าน README ในโฟลเดอร์นี้ แล้วลองเรนเดอร์คลิปตัวอย่างให้ดูหน่อย ถ้าเครื่องยังขาดเครื่องมืออะไรช่วยบอกทีละขั้น",
  },
  {
    badge: "ทำคลิปจริงของคุณ",
    title: "เปลี่ยนเป็นคลิปพูดของคุณเอง",
    prompt: "ใช้วิดีโอที่วางไว้ในโฟลเดอร์นี้ (ชื่อไฟล์ clip.mp4) แทนคลิปตัวอย่าง ทำตามเทมเพลตนี้และส่งออกเป็น MP4 แนวตั้ง 1080×1920 ให้หน่อย ถ้าต้องแปลงไฟล์หรือแยกเสียงช่วยจัดการให้เลย",
  },
  {
    badge: "ปรับแต่งเพิ่ม",
    title: "แก้ข้อความซับหรือสีเน้นคำ",
    prompt: "ช่วยแก้คำในซับวินาทีที่ 5 เป็นคำว่า \"ลดเวลาตัดต่อ 10 เท่า\" แล้วเรนเดอร์ใหม่อีกรอบ",
  },
] as const;

const TIERS = [
  {
    tier: "Free · 0 เครดิต",
    highlight: true,
    items: "01 พูดหน้ากล้อง ซับไทยเน้นคำ · 02 เล่าเรื่องด้วยภาพ เคลื่อนกล้องและเปลี่ยนฉาก",
  },
  {
    tier: "Basic · 20 เครดิต",
    highlight: false,
    items: "03 รีวิวสินค้า สลับภาพใช้จริงกับจุดขาย · 04 3 เคล็ดลับ การ์ดตัวเลขและแถบความคืบหน้า",
  },
  {
    tier: "Premium · 30 เครดิต",
    highlight: false,
    items: "05 ไฮไลต์พอดแคสต์ สลับมุมผู้พูดและคำคม · 06 ข่าวสั้น พาดหัวและกราฟข้อมูล",
  },
  {
    tier: "Signature · 50 เครดิต",
    highlight: false,
    items: "07 สารคดีลึกลับ ภาพหลักฐานและไทม์ไลน์ · 08 สอนใช้แอป ซูมหน้าจอและเน้นตำแหน่งคลิก",
  },
  {
    tier: "Masterpiece · 100 เครดิต",
    highlight: false,
    items: "09 โฆษณาสินค้าพรีเมียม จัดแสงและตัดตามจังหวะ · 10 อธิบายธุรกิจด้วยโมชันกราฟิกหลายฉาก",
  },
] as const;

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-400";
const linkClass = `rounded-sm font-semibold text-violet-700 [.dark_&]:text-violet-300 underline underline-offset-2 ${focusRing}`;

function CopyPromptCard({ badge, title, prompt }: { badge: string; title: string; prompt: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback: user can still click select-all text below
    }
  }

  return (
    <div
      className="rounded-xl p-4 space-y-2.5"
      style={{ background: "var(--ui-card-bg-2)", border: "1px solid var(--ui-divider)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-bold" style={{ color: "var(--ui-text-primary)" }}>{title}</p>
          <span
            className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-violet-700 [.dark_&]:text-violet-200"
            style={{
              background: "hsl(262 83% 58% / 0.14)",
              border: "1px solid hsl(262 83% 58% / 0.30)",
            }}
          >
            {badge}
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`คัดลอกคำสั่ง ${title}`}
          className={`${focusRing} inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition hover:bg-violet-500/15 text-violet-700 [.dark_&]:text-violet-200`}
          style={{
            background: "hsl(262 83% 58% / 0.10)",
            border: "1px solid hsl(262 83% 58% / 0.28)",
          }}
        >
          {copied ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" /> : <Copy aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          {copied ? "คัดลอกแล้ว" : "คัดลอกคำสั่ง"}
        </button>
      </div>
      <p
        className="rounded-lg px-3.5 py-2.5 text-[12.5px] leading-relaxed select-all"
        style={{
          background: "var(--ui-input-bg)",
          border: "1px solid var(--ui-divider)",
          color: "var(--ui-text-primary)",
        }}
      >
        {prompt}
      </p>
    </div>
  );
}

export default function AiTemplatesDoc() {
  return (
    <div className="space-y-5">
      <Section
        title="AI Templates คืออะไร? ต่างจาก «คลังสไตล์ตัดต่อ» ยังไง?"
        icon={<FileArchive className="h-4 w-4 text-violet-500 [.dark_&]:text-violet-300" strokeWidth={2.25} />}
      >
        <p>
          <strong>AI Templates (<Link href="/templates" className={linkClass}>/templates</Link>)</strong>{" "}
          คือชุดโปรเจกต์ตัดต่อสำเร็จรูปในรูปแบบไฟล์ <strong>ZIP</strong> (มีครบทั้งโค้ดเอฟเฟกต์, สื่อตัวอย่าง, ไฟล์คำสั่งตั้งค่า <em>Skill</em> ที่สอน AI ให้รู้จักสไตล์นี้ และคู่มือภาษาไทย)
          ที่ออกแบบมาให้คุณเปิดใช้งานผ่านแอป <strong>Claude Desktop (แท็บ Code)</strong> หรือ <strong>Codex Desktop App</strong> บนเครื่อง Mac หรือ Windows ของคุณเอง
        </p>

        <Callout kind="tip">
          <strong>จุดเด่นสำหรับมือใหม่:</strong> คุณไม่ต้องเขียนโค้ดเองและไม่ต้องเปิดหน้าจอดำ Terminal เองเลย — แค่แตกไฟล์ ZIP เลือกโฟลเดอร์ในแอป Claude หรือ Codex แล้วพิมพ์คุยเป็นภาษาไทยตามปกติ AI จะอ่านคู่มือในชุดและเรนเดอร์คลิปแนวตั้ง <strong>1080 × 1920</strong> ให้เสร็จบนเครื่องโดย <strong>ไม่เสียนาที HERO และไม่มีลายน้ำ</strong>
        </Callout>

        <QuickGrid>
          <FeatureCard badge="ตัดบนเว็บทันที" title="คลังสไตล์ตัดต่อ (/styles)">
            <span className="mb-1 inline-flex items-center gap-1.5 font-medium text-violet-600 [.dark_&]:text-violet-300">
              <Globe aria-hidden className="h-3.5 w-3.5 shrink-0" /> ทำงานบนเว็บเบราว์เซอร์ 100%
            </span>
            <p>
              เหมาะกับคนที่อยากเลือกสไตล์ วางสคริปต์ แล้วกดเรนเดอร์จบในหน้าเว็บ HERO AI Studio ทันทีโดยไม่ต้องเปิดแอปอื่น
            </p>
          </FeatureCard>
          <FeatureCard badge="โหลด ZIP · ไม่เสียนาที" title="AI Templates (/templates)">
            <span className="mb-1 inline-flex items-center gap-1.5 font-medium text-violet-600 [.dark_&]:text-violet-300">
              <Monitor aria-hidden className="h-3.5 w-3.5 shrink-0" /> ทำงานบนเครื่องผ่าน Claude / Codex
            </span>
            <p>
              ปลดล็อกครั้งเดียว (มีชุดฟรีให้ลอง 2 ชุด) โหลดไฟล์ไปรันซ้ำได้ตลอดชีพแม้หมดสมาชิก เหมาะกับการทำคลิปจำนวนมากด้วยสื่อของคุณเอง
            </p>
          </FeatureCard>
        </QuickGrid>

        <div className="overflow-x-auto rounded-xl" style={{ border: "1px solid var(--ui-divider)" }}>
          <table className="w-full min-w-[520px] border-collapse text-left text-[12.5px]">
            <thead>
              <tr style={{ background: "var(--ui-card-bg-2)", borderBottom: "1px solid var(--ui-divider)" }}>
                <th className="px-3.5 py-2.5 font-bold" style={{ color: "var(--ui-text-primary)" }}>หัวข้อ</th>
                <th className="px-3.5 py-2.5 font-bold" style={{ color: "var(--ui-text-primary)" }}>คลังสไตล์ตัดต่อ (/styles)</th>
                <th className="px-3.5 py-2.5 font-bold text-violet-600 [.dark_&]:text-violet-300">AI Templates (/templates)</th>
              </tr>
            </thead>
            <tbody>
              {COMPARE_ROWS.map((row, idx) => (
                <tr key={row.topic} style={idx < COMPARE_ROWS.length - 1 ? { borderBottom: "1px solid var(--ui-divider)" } : undefined}>
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-semibold" style={{ color: "var(--ui-text-primary)" }}>
                    {row.topic}
                  </td>
                  <td className="px-3.5 py-2.5" style={{ color: "var(--ui-text-muted)" }}>{row.web}</td>
                  <td className="px-3.5 py-2.5" style={{ color: "var(--ui-text-secondary)" }}>{row.tpl}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section
        title="เตรียมความพร้อมก่อนเริ่ม (ทำแค่ครั้งแรกครั้งเดียว)"
        icon={<CheckCircle2 className="h-4 w-4 text-violet-500 [.dark_&]:text-violet-300" strokeWidth={2.25} />}
      >
        <Tips>
          <Tip>
            <strong>บัญชี HERO AI Studio (แผนไหนก็ได้ รวม FREE):</strong> ใช้รับชุดฟรี 2 ชุดได้เลยทันที หรือใช้เครดิตรายเดือน/เครดิตเติมเองปลดล็อกชุดอื่นได้ทุกแผน
          </Tip>
          <Tip>
            <strong>แอป AI Desktop บนเครื่องของคุณ:</strong> ติดตั้งแอป <strong>Claude Desktop</strong> (เปิดใช้แท็บ <em>Code</em>) หรือ <strong>Codex Desktop App</strong> บน macOS หรือ Windows และล็อกอินด้วยบัญชี AI ของคุณเอง
          </Tip>
          <Tip>
            <strong>เครื่องมือเรนเดอร์พื้นฐานบนเครื่อง (Node.js, Google Chrome, FFmpeg):</strong>{" "}
            มือใหม่ไม่ต้องกังวลว่าจะติดตั้งไม่เป็น — เมื่อเปิดโฟลเดอร์เทมเพลตในแอป Claude หรือ Codex แล้ว แค่พิมพ์บอก AI ว่า{" "}
            <em>“ช่วยเช็กว่าเครื่องนี้มี Node.js, Chrome และ FFmpeg ครบหรือยัง ถ้ายังขาดช่วยติดตั้งให้หน่อย”</em> AI จะจัดการตรวจให้ทันที
          </Tip>
        </Tips>
      </Section>

      <Section
        title="วิธีใช้งานจริงใน 4 ขั้นตอน (เริ่มจากชุดฟรี 0 เครดิต)"
        icon={<Download className="h-4 w-4 text-violet-500 [.dark_&]:text-violet-300" strokeWidth={2.25} />}
      >
        <Step num={1} title="เลือกเทมเพลตแล้วกด «รับฟรี» (แนะนำชุด 01 หรือ 02)">
          เปิดหน้า <Link href="/templates?free=1" className={linkClass}>AI Templates</Link>{" "}
          สามารถติ๊กช่อง <strong>เฉพาะชุดฟรี</strong> เพื่อลองเล่นก่อนได้โดยไม่เสียเครดิต
          กดดูคลิปตัวอย่างให้ถูกใจ แล้วคลิกเข้าหน้ารายละเอียด กดปุ่ม <strong>รับฟรี</strong> → <strong>ยืนยันรับฟรี</strong>
        </Step>

        <Step num={2} title="ดาวน์โหลด ZIP จาก «My Templates» แล้วแตกไฟล์เป็นโฟลเดอร์">
          กดปุ่ม <strong>ดาวน์โหลดใน My Templates</strong> (หรือเข้าเมนู{" "}
          <Link href="/my-templates" className={linkClass}>My Templates</Link>{" "}
          ที่แถบด้านซ้าย) แล้วกดปุ่ม <strong>ดาวน์โหลด ZIP</strong>
          จากนั้นแตกไฟล์ ZIP ให้เป็นโฟลเดอร์ปกติก่อนใช้งาน (Mac ดับเบิลคลิกได้เลย · Windows คลิกขวาแล้วเลือก <em>Extract All</em>)
        </Step>

        <Step num={3} title="เปิดโฟลเดอร์ในแอป Claude หรือ Codex Desktop แล้วพิมพ์สั่งภาษาไทย">
          เปิดแอป <strong>Claude Desktop (แท็บ Code)</strong> หรือ <strong>Codex Desktop App</strong>{" "}
          แล้วกดเลือกโฟลเดอร์เทมเพลตที่เพิ่งแตกไฟล์ออกมา — ระบบจะมองเห็นไฟล์คำสั่งตั้งค่า (<em>Skill</em>) และไฟล์คู่มือภาษาไทย (
          <code className="rounded border border-violet-500/25 bg-violet-500/10 px-1.5 py-0.5 text-xs text-violet-700 [.dark_&]:text-violet-200">README.md</code>) ให้อัตโนมัติ
          จากนั้นคัดลอกคำสั่งตัวอย่างด้านล่างไปวางในแชทได้เลย (แนะนำให้ลองเรนเดอร์ไฟล์ตัวอย่างในชุดก่อน 1 รอบเพื่อให้มั่นใจว่าเครื่องพร้อม)
        </Step>

        <Callout kind="warn">
          <strong>ข้อควรระวังอันดับ 1 ของมือใหม่:</strong> ห้ามลากไฟล์ <code>.zip</code> เข้าไปวางในแท็บ Chat ปกติ — ให้แตกไฟล์เป็นโฟลเดอร์ก่อน แล้วกดเปิดโฟลเดอร์นั้นในแท็บ <strong>Code</strong> ของ Claude Desktop หรือใน Codex Desktop App เพื่อให้ AI อ่านไฟล์ Skill และเรนเดอร์บนเครื่องได้จริง
        </Callout>

        <Step num={4} title="ใส่คลิปจากมือถือของคุณเอง & รับไฟล์ MP4 1080×1920 พร้อมโพสต์">
          เมื่อรันตัวอย่างผ่านแล้ว ให้นำคลิปที่ถ่ายจากมือถือ (ไฟล์ <code>.mov</code> หรือ <code>.mp4</code> ที่มีเสียงพูดในตัวได้เลย) หรือรูปสินค้าของคุณมาวางในโฟลเดอร์
          แล้วสั่ง AI ให้ช่วยแยกเสียง แปลงไฟล์ และแทนที่ให้ตามสเปกเทมเพลตอัตโนมัติ — จะได้ไฟล์วิดีโอแนวตั้ง <strong>1080 × 1920</strong> คมชัด ไม่มีลายน้ำ HERO และไม่หักโควตานาทีบนเว็บ
        </Step>

        <Callout kind="info">
          <strong>ต้องเชื่อมระบบเสริม HERO MCP ไหม?</strong> ไม่จำเป็นเลยครับ หากคุณมีวิดีโอหรือภาพของคุณเองอยู่แล้วสามารถเรนเดอร์ในเครื่องได้ทันทีโดยไม่ต้องต่อ MCP
          (เฉพาะชุด 02 และ 07 ที่มีตัวเลือกเสริมให้ใช้ระบบเชื่อมต่อ HERO MCP สำหรับสร้างคลิปตั้งต้นจากหัวข้อ ซึ่งต้องมีสิทธิ์ MCP แยกต่างหาก)
        </Callout>
      </Section>

      <Section
        title="ตัวอย่างคำสั่งภาษาไทย (กดปุ่มคัดลอกไปวางใน Claude / Codex ได้เลย)"
        icon={<MessageSquareText className="h-4 w-4 text-violet-500 [.dark_&]:text-violet-300" strokeWidth={2.25} />}
      >
        <div className="space-y-3">
          {PROMPT_EXAMPLES.map((ex) => (
            <CopyPromptCard key={ex.title} badge={ex.badge} title={ex.title} prompt={ex.prompt} />
          ))}
        </div>
      </Section>

      <Section
        title="สรุปทั้ง 10 เทมเพลต & ระดับเครดิต (ปลดล็อกครั้งเดียว)"
        icon={<Layers className="h-4 w-4 text-violet-500 [.dark_&]:text-violet-300" strokeWidth={2.25} />}
      >
        <div className="space-y-2.5">
          {TIERS.map((t) => (
            <div
              key={t.tier}
              className="flex flex-col gap-1.5 rounded-xl px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              style={{
                background: t.highlight ? "hsl(262 83% 58% / 0.10)" : "var(--ui-card-bg-2)",
                border: t.highlight ? "1px solid hsl(262 83% 58% / 0.35)" : "1px solid var(--ui-divider)",
              }}
            >
              <span
                className={`shrink-0 text-[12.5px] font-bold ${t.highlight ? "text-violet-700 [.dark_&]:text-violet-200" : ""}`}
                style={t.highlight ? undefined : { color: "var(--ui-text-primary)" }}
              >
                {t.tier}
              </span>
              <span className="text-[12.5px]" style={{ color: "var(--ui-text-secondary)" }}>{t.items}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="คำถามที่พบบ่อย & สิทธิ์การใช้งาน"
        icon={<HelpCircle className="h-4 w-4 text-violet-500 [.dark_&]:text-violet-300" strokeWidth={2.25} />}
      >
        <Tips>
          <Tip>
            <strong>หมดสมาชิกแล้วยังโหลดซ้ำได้ไหม?</strong> ได้ครับ ชุดที่ปลดล็อกแล้วอยู่ใน <strong>My Templates</strong> ตลอดไป ดาวน์โหลดซ้ำและรับรุ่นอัปเดตของชุดเดิมได้ฟรีแม้เปลี่ยนแผนหรือหมดสมาชิก
          </Tip>
          <Tip>
            <strong>เอาคลิปที่เรนเดอร์ไปรับงานลูกค้าหรือทำช่องสร้างรายได้ได้ไหม?</strong> ได้เต็มที่ครับ สิ่งที่ห้ามคือการนำไฟล์ต้นฉบับใน ZIP ของ HERO ไปแจกต่อหรือขายต่อเท่านั้น
          </Tip>
          <Tip>
            <strong>มีค่าใช้จ่ายอะไรเพิ่มนอกจากเครดิตปลดล็อกไหม?</strong> การเรนเดอร์ในเครื่องด้วยสื่อของคุณไม่เสียนาที HERO แต่อาจมีค่าบริการใช้งาน AI ตามแพ็กเกจบัญชี Claude หรือ Codex ของคุณเอง (<Link href="/docs/minutes-credits" className={linkClass}>อ่านรายละเอียดเครดิตเพิ่มเติม</Link>)
          </Tip>
        </Tips>
      </Section>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link
          href="/styles"
          className={`${focusRing} inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition hover:bg-violet-500/10 sm:w-auto`}
          style={{ border: "1px solid var(--ui-divider)", color: "var(--ui-text-primary)" }}
        >
          อยากตัดบนเว็บทันที? ไปคลังสไตล์ตัดต่อ
        </Link>
        <Link
          href="/templates?free=1"
          className={`${focusRing} inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition hover:brightness-110 sm:w-auto`}
          style={{ background: "linear-gradient(180deg,#8B66F8,#6C4CF4)", color: "#ffffff" }}
        >
          <Sparkles aria-hidden className="h-3.5 w-3.5 shrink-0" /> ไปลอง AI Templates ฟรี 2 ชุด <ArrowRight aria-hidden className="h-3.5 w-3.5 shrink-0" />
        </Link>
      </div>
    </div>
  );
}
