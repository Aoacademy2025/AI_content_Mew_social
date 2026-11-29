"use client";

import Link from "next/link";
import type { AdminTrends } from "@/lib/admin-trends.server";

interface ActionTriageInboxProps {
  triage?: AdminTrends["triage"];
  diskUsedPercent: number | null;
}

type ActionItem = {
  id: string;
  tone: "danger" | "warning" | "info";
  title: string;
  detail: string;
  cta: string;
  href: string;
};

const TONE_STYLES: Record<ActionItem["tone"], { bg: string; border: string; badgeBg: string; badgeText: string }> = {
  danger: {
    bg: "rgba(239,68,68,0.08)",
    border: "1px solid rgba(239,68,68,0.35)",
    badgeBg: "rgba(239,68,68,0.18)",
    badgeText: "#FCA5A5",
  },
  warning: {
    bg: "rgba(245,158,11,0.08)",
    border: "1px solid rgba(245,158,11,0.35)",
    badgeBg: "rgba(245,158,11,0.18)",
    badgeText: "#FCD34D",
  },
  info: {
    bg: "rgba(139,92,246,0.08)",
    border: "1px solid rgba(139,92,246,0.32)",
    badgeBg: "rgba(139,92,246,0.18)",
    badgeText: "#DDD6FE",
  },
};

export function ActionTriageInbox({ triage, diskUsedPercent }: ActionTriageInboxProps) {
  if (!triage) return null;

  const items: ActionItem[] = [];

  if (triage.pastDueUsers > 0) {
    items.push({
      id: "past-due",
      tone: "danger",
      title: `บัตรตัดเงินไม่ผ่าน ${triage.pastDueUsers} บัญชี`,
      detail: "ลูกค้าผูกบัตรไว้แล้วแต่เรียกเก็บไม่สำเร็จ เสี่ยงหลุดถาวรหากไม่อัปเดตวิธีชำระเงิน",
      cta: "ดูรายการกู้บิล →",
      href: "/admin/revenue#recovery",
    });
  }

  if (triage.openTickets > 0) {
    items.push({
      id: "tickets",
      tone: triage.openPaidTickets > 0 ? "danger" : "warning",
      title: `Ticket รอตอบ ${triage.openTickets} ใบ${triage.openPaidTickets > 0 ? ` (ลูกค้าจ่าย ${triage.openPaidTickets} ใบ)` : ""}`,
      detail: triage.openPaidTickets > 0
        ? "มีเคสของลูกค้าที่จ่ายเงินจริงกำลังรอคำตอบ ควรจัดคิวดูแลก่อน"
        : "มีคำถามหรือแจ้งปัญหาจากผู้ใช้ที่ยังเปิดค้างอยู่",
      cta: "เปิดหน้าช่วยเหลือ →",
      href: "/admin/support",
    });
  }

  if (triage.dormantPayers > 0) {
    items.push({
      id: "dormant",
      tone: "warning",
      title: `ลูกค้าจ่ายที่เงียบ ${triage.dormantPayers} คน`,
      detail: "ยังไม่ได้สร้างผลงานสำเร็จใน 30 วันล่าสุด เสี่ยงยกเลิกรอบบิลถัดไป",
      cta: "ดูรายชื่อลูกค้า →",
      href: "/admin/users",
    });
  }

  if (triage.staleProcessingJobs > 0) {
    items.push({
      id: "stale-jobs",
      tone: "warning",
      title: `งานค้างเกิน 20 นาที ${triage.staleProcessingJobs} งาน`,
      detail: "ตรวจสอบว่ามีไฟล์ผลลัพธ์เสร็จแล้วรอซ่อมสถานะ หรือติดคอขวดฝั่ง worker",
      cta: "ตรวจและซ่อมสถานะ →",
      href: "/admin/insights#reliability",
    });
  }

  if (diskUsedPercent !== null && diskUsedPercent >= 80) {
    items.push({
      id: "disk",
      tone: diskUsedPercent >= 90 ? "danger" : "warning",
      title: `พื้นที่ดิสก์ใช้ไป ${Math.round(diskUsedPercent)}%`,
      detail: "ควรตรวจสอบไฟล์เรนเดอร์เก่าหรือสต็อกชั่วคราวก่อนกระทบงานเรนเดอร์ใหม่",
      cta: "จัดการพื้นที่ดิสก์ →",
      href: "/admin/storage",
    });
  }

  if (triage.pexelsUsedPct !== null && triage.pexelsUsedPct >= 75) {
    items.push({
      id: "pexels",
      tone: triage.pexelsUsedPct >= 95 ? "danger" : "warning",
      title: `โควตา Pexels เดือนนี้ใช้ไป ${Math.round(triage.pexelsUsedPct)}%`,
      detail: "คีย์ส่วนกลางใกล้เต็มเพดานรายเดือน หากเต็มจะสลับไปใช้ Pixabay และภาพ AI แทน",
      cta: "ดูโควตาระบบ →",
      href: "/admin/insights#ops-drawer",
    });
  }

  if (triage.committedTrialingUsers > 0) {
    items.push({
      id: "committed-trial",
      tone: "info",
      title: `ผูกบัตรรอตัดเงินรอบแรก ${triage.committedTrialingUsers} คน`,
      detail: "ผู้ใช้ช่วงทดลองที่ใส่บัตรแล้ว ระบบจะเรียกเก็บอัตโนมัติเมื่อครบวันทดลอง",
      cta: "ดูไปป์ไลน์รายได้ →",
      href: "/admin/revenue#recovery",
    });
  }

  if (items.length === 0) {
    return (
      <div
        className="flex items-center justify-between rounded-lg px-4 py-3 text-xs"
        style={{
          background: "rgba(52,211,153,0.08)",
          border: "1px solid rgba(52,211,153,0.28)",
          color: "#6EE7B7",
        }}
      >
        <span className="font-semibold">✓ เช้านี้ไม่มีรายการด่วนค้าง — บิลปกติ ไม่มี Ticket ค้าง และไม่มีงานเรนเดอร์ค้าง</span>
      </div>
    );
  }

  return (
    <section aria-label="รายการที่ต้องจัดการวันนี้" className="space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--ui-text-secondary)" }}>
          ต้องจัดการวันนี้ ({items.length})
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const style = TONE_STYLES[item.tone];
          const badgeLabel = item.tone === "danger" ? "ด่วน" : item.tone === "warning" ? "ควรดู" : "ติดตาม";
          return (
            <Link
              key={item.id}
              href={item.href}
              className="group flex flex-col justify-between rounded-lg p-3.5 transition hover:brightness-110"
              style={{ background: style.bg, border: style.border }}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="rounded px-2 py-0.5 text-[10px] font-semibold"
                    style={{ background: style.badgeBg, color: style.badgeText }}
                  >
                    {badgeLabel}
                  </span>
                  <span className="text-[11px] font-semibold" style={{ color: style.badgeText }}>
                    {item.cta}
                  </span>
                </div>
                <p className="mt-2 text-sm font-semibold" style={{ color: "var(--ui-text-primary)" }}>
                  {item.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
                  {item.detail}
                </p>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
