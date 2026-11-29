"use client";

import Link from "next/link";
import type { AdminTrends } from "@/lib/admin-trends.server";

interface HealthPillsProps {
  openTickets: number;
  diskUsedPercent: number | null;
  queue: AdminTrends["queue"];
  secondary: AdminTrends["secondary"];
  days: 14 | 30;
  pexelsUsedPct?: number | null;
}

function pillTone(warn: boolean, danger = false): React.CSSProperties {
  if (danger) {
    return {
      background: "rgba(239,68,68,0.12)",
      border: "1px solid rgba(239,68,68,0.4)",
      color: "#FCA5A5",
    };
  }
  if (warn) {
    return {
      background: "rgba(245,158,11,0.12)",
      border: "1px solid rgba(245,158,11,0.38)",
      color: "#FCD34D",
    };
  }
  return {
    background: "var(--ui-card-bg)",
    border: "1px solid var(--ui-card-border)",
    color: "var(--ui-text-secondary)",
  };
}

export function HealthPills({
  openTickets,
  diskUsedPercent,
  queue,
  secondary,
  days,
  pexelsUsedPct,
}: HealthPillsProps) {
  const queued = queue.renderQueued + queue.videoJobsQueued;
  const diskLabel = diskUsedPercent === null ? "—" : Math.round(diskUsedPercent);
  const errorTooltip = `นับจาก notification ERROR_SYSTEM (รวมซ้ำทุก 5 นาทีต่อ route) และ frontend_error ${secondary.frontendErrors}`;

  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <Link
        href="/admin/support"
        className="rounded-full px-3 py-1 transition hover:brightness-110"
        style={pillTone(openTickets > 0, openTickets >= 5)}
      >
        Ticket ค้าง {openTickets}
      </Link>
      <Link
        href="/admin/storage"
        className="rounded-full px-3 py-1 transition hover:brightness-110"
        style={pillTone((diskUsedPercent ?? 0) >= 75, (diskUsedPercent ?? 0) >= 88)}
      >
        ดิสก์ {diskLabel}%
      </Link>
      <Link
        href="/admin/insights"
        className="rounded-full px-3 py-1 transition hover:brightness-110"
        style={pillTone(queued >= 5, queued >= 15)}
      >
        คิวเรนเดอร์ {queued}
      </Link>
      {typeof pexelsUsedPct === "number" && (
        <Link
          href="/admin/insights#ops-drawer"
          className="rounded-full px-3 py-1 transition hover:brightness-110"
          style={pillTone(pexelsUsedPct >= 75, pexelsUsedPct >= 95)}
        >
          โควตา Pexels เดือนนี้ {Math.round(pexelsUsedPct)}%
        </Link>
      )}
      <Link
        href="/admin/insights"
        className="rounded-full px-3 py-1 transition hover:brightness-110"
        style={pillTone(secondary.serverErrorNotifications > 0, secondary.serverErrorNotifications >= 10)}
        title={errorTooltip}
      >
        แจ้งเตือน error ระบบ {secondary.serverErrorNotifications} ({days} วัน) · เว็บ {secondary.frontendErrors}
      </Link>
    </div>
  );
}
