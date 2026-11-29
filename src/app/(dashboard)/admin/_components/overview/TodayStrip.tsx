"use client";

import type { TrendDay } from "@/lib/admin-trends.server";

const cardStyle: React.CSSProperties = {
  background: "var(--ui-card-bg)",
  border: "1px solid var(--ui-card-border)",
};

function avg7(priorDays: TrendDay[], pick: (d: TrendDay) => number): string {
  if (priorDays.length === 0) return "—";
  const sum = priorDays.reduce((acc, d) => acc + pick(d), 0);
  const avg = sum / priorDays.length;
  return avg >= 10 ? String(Math.round(avg)) : avg.toFixed(1);
}

export function TodayStrip({ series }: { series: TrendDay[] }) {
  const today = series[series.length - 1];
  if (!today) return null;

  // Up to 7 completed days immediately preceding today for baseline context.
  const prior7 = series.slice(Math.max(0, series.length - 8), series.length - 1);
  const committedToday = today.committedTrialsStarted ?? 0;
  const quotaToday = today.quotaHits ?? 0;

  const tiles = [
    {
      label: "สมัครวันนี้",
      value: today.signups,
      sub: `เฉลี่ย 7 วันก่อน ${avg7(prior7, (d) => d.signups)}/วัน`,
      accent: "var(--ui-text-primary)",
    },
    {
      label: "ส่งออกคลิปจบวันนี้",
      value: today.exportsDone,
      sub: `พรีวิวสำเร็จ ${today.rendersDone} · เฉลี่ยส่งออก ${avg7(prior7, (d) => d.exportsDone)}/วัน`,
      accent: "#B9A6FF",
    },
    {
      label: "บิลจ่ายสำเร็จวันนี้",
      value: today.paidPayments,
      sub: committedToday > 0
        ? `+ ผูกบัตรรอตัดใหม่ ${committedToday} คน`
        : `เฉลี่ย 7 วันก่อน ${avg7(prior7, (d) => d.paidPayments)} ครั้ง/วัน`,
      accent: today.paidPayments > 0 ? "#34D399" : "var(--ui-text-primary)",
    },
    {
      label: "ชนเพดานแผนวันนี้",
      value: quotaToday,
      sub: "สัญญาณคนใช้เต็มโควตาพร้อมอัปเกรด",
      accent: quotaToday > 0 ? "#FBBF24" : "var(--ui-text-primary)",
    },
    {
      label: "งานพังฝั่งเราวันนี้",
      value: today.failedSystem,
      sub: today.failedCustomer > 0
        ? `คีย์ลูกค้าผิด/เต็มอีก ${today.failedCustomer} งาน`
        : "ไม่นับคีย์ลูกค้าและงานยกเลิก",
      accent: today.failedSystem > 0 ? "#F87171" : "var(--ui-text-primary)",
    },
  ];

  return (
    <section aria-label="ตัวเลขวันนี้ตั้งแต่เที่ยงคืน" className="space-y-2.5">
      <p className="text-xs font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--ui-text-secondary)" }}>
        วันนี้ตั้งแต่ 00:00 น. (เวลาไทย)
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg p-3.5" style={cardStyle}>
            <p className="text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>
              {tile.label}
            </p>
            <p
              className="mt-1 text-2xl font-bold tabular-nums"
              style={{ color: tile.accent, fontFamily: "var(--font-kanit), Kanit, sans-serif" }}
            >
              {tile.value}
            </p>
            <p className="mt-1 text-[11px] leading-snug" style={{ color: "var(--ui-text-muted)" }}>
              {tile.sub}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
