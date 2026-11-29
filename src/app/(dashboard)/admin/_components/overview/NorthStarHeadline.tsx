"use client";

import Link from "next/link";
import type { AdminTrends } from "@/lib/admin-trends.server";

const VIOLET = "#8B5CF6";
const VIOLET_LIGHT = "#B9A6FF";
const AMBER = "#F59E0B";
const EMERALD = "#34D399";
const cardStyle: React.CSSProperties = {
  background: "var(--ui-card-bg)",
  border: "1px solid var(--ui-card-border)",
};

const TITLE = "North Star · ลูกค้าจ่ายที่กลับมาสร้างงานจริง (MAPC)";
const FOOTNOTE = "นิยาม: ลูกค้าที่จ่ายเงินแล้วและยังมีสิทธิ์อยู่ + สร้างผลงานสำเร็จ (คลิป / สคริปต์ส่งตัดต่อ / ภาพ AI) อย่างน้อย 1 ชิ้นใน 30 วันล่าสุด · ไม่รวมบัญชีทีมงานและแอดมิน";

function deltaChip(delta: number | null): { text: string; color: string } {
  if (delta === null) return { text: "— ยังไม่มีข้อมูลเทียบ 30 วันก่อน", color: "var(--ui-text-muted)" };
  if (delta === 0) return { text: "คงที่ เทียบ 30 วันก่อน", color: "var(--ui-text-secondary)" };
  const arrow = delta < 0 ? "▼" : "▲";
  const signed = delta < 0 ? `−${Math.abs(delta)}` : `+${delta}`;
  return {
    text: `${arrow} ${signed} คน เทียบ 30 วันก่อน`,
    color: delta > 0 ? EMERALD : AMBER,
  };
}

export function NorthStarHeadline({ northStar }: { northStar: AdminTrends["northStar"] }) {
  if (!northStar) {
    return (
      <div className="rounded-xl p-5" style={cardStyle}>
        <p className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: VIOLET_LIGHT }}>{TITLE}</p>
        <p className="mt-2 text-lg" style={{ color: "var(--ui-text-muted)" }}>ยังไม่มีข้อมูลลูกค้าที่เข้าเกณฑ์</p>
        <p className="mt-2 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{FOOTNOTE}</p>
      </div>
    );
  }

  const {
    activeCreators,
    activePayingCustomers,
    activeRecurringPayers,
    dormantPayers: rawDormant,
    source,
    deltaActiveCreatorsVs30d,
  } = northStar;
  const rate = activePayingCustomers > 0 ? Math.round((100 * activeCreators) / activePayingCustomers) : null;
  const dormant = rawDormant ?? Math.max(0, activePayingCustomers - activeCreators);
  const delta = deltaChip(deltaActiveCreatorsVs30d);

  return (
    <div
      className="rounded-xl p-5 sm:p-6"
      style={{
        background: "linear-gradient(115deg, rgba(139,92,246,0.12), rgba(139,92,246,0.02) 65%)",
        border: "1px solid rgba(139,92,246,0.35)",
      }}
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: VIOLET_LIGHT }}>
              {TITLE}
            </p>
            <span
              className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
              style={{
                background: "rgba(139,92,246,0.18)",
                color: VIOLET_LIGHT,
              }}
            >
              {source === "live" ? "คำนวณสด" : `Snapshot ${northStar.snapshotDate}`}
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span
              className="text-5xl font-bold tabular-nums"
              style={{ color: "var(--ui-text-primary)", fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
            >
              {activeCreators}
            </span>
            <span className="text-sm" style={{ color: "var(--ui-text-secondary)" }}>
              จาก <strong style={{ color: "var(--ui-text-primary)" }}>{activePayingCustomers}</strong> คนที่จ่ายอยู่
              {" · "}
              <strong style={{ color: rate !== null && rate >= 70 ? EMERALD : VIOLET_LIGHT }}>
                อัตรากลับมาสร้าง {rate === null ? "—" : `${rate}%`}
              </strong>
            </span>
            <span className="text-xs font-semibold" style={{ color: delta.color }}>
              {delta.text}
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" style={{ color: "var(--ui-text-secondary)" }}>
            {typeof activeRecurringPayers === "number" && (
              <span>
                ต่ออายุอัตโนมัติ <strong style={{ color: "var(--ui-text-primary)" }}>{activeRecurringPayers}</strong> คน
                {" · "}จ่ายล่วงหน้ารายเทอม <strong style={{ color: "var(--ui-text-primary)" }}>{Math.max(0, activePayingCustomers - activeRecurringPayers)}</strong> คน
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {dormant > 0 ? (
            <Link
              href="/admin/users"
              className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition hover:brightness-110"
              style={{
                background: "rgba(245,158,11,0.14)",
                border: "1px solid rgba(245,158,11,0.4)",
                color: "#FCD34D",
              }}
            >
              <span>ลูกค้าจ่ายแต่เงียบ {dormant} คน · ไปดึงกลับ →</span>
            </Link>
          ) : (
            <span
              className="inline-flex items-center rounded-lg px-3 py-2 text-xs font-semibold"
              style={{
                background: "rgba(52,211,153,0.12)",
                border: "1px solid rgba(52,211,153,0.3)",
                color: EMERALD,
              }}
            >
              ลูกค้าจ่ายกลับมาใช้งานครบทุกคน ✓
            </span>
          )}
          <Link
            href="/admin/revenue"
            className="inline-flex items-center rounded-lg px-3.5 py-2 text-xs font-semibold transition hover:brightness-110"
            style={{
              background: VIOLET,
              color: "#fff",
            }}
          >
            ดูรายได้ &amp; กำไร →
          </Link>
        </div>
      </div>

      <p className="mt-3 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{FOOTNOTE}</p>
    </div>
  );
}
