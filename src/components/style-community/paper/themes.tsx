"use client";

/** The six motion themes, painted live as in a clip. A theme narrows the wall to its own scenes. */
import { useState } from "react";
import { MOTION_THEME_DISPLAY_ORDER, MOTION_THEME_META } from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import type { MotionThemeId } from "@/lib/motion-broll-catalog";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { itemMatchesMotionTheme, useMotionThemePaint } from "../motion-theme-paint";

function Theme({ id, count, chosen, onChoose }: { id: MotionThemeId; count: number; chosen: boolean; onChoose: () => void }) {
  const [near, setNear] = useState(false);
  const { cardRef, canvasRef } = useMotionThemePaint(id, near);
  const meta = MOTION_THEME_META[id];
  return (
    <button
      ref={cardRef}
      type="button"
      className="st-theme"
      aria-pressed={chosen}
      onClick={onChoose}
      onPointerEnter={() => setNear(true)}
      onPointerLeave={() => setNear(false)}
    >
      <canvas ref={canvasRef} width={252} height={336} aria-hidden="true" />
      <b>{meta.shortLabel}</b>
      <span>{meta.tagline}</span>
      <span className="st-soft">{meta.bestFor}{count > 0 ? ` · ${count} แบบ` : ""}</span>
    </button>
  );
}

export function Themes({ items, chosen, onChoose, onAll }: {
  items: PublicStyleCommunitySummary[];
  chosen: MotionThemeId | null;
  onChoose: (theme: MotionThemeId | null) => void;
  onAll: () => void;
}) {
  return (
    <section id="st-themes" className="st-themes" aria-label="ธีมของฉากโมชัน">
      <p className="st-soft">ธีมเดียวกับในหน้าแบรนด์ ไม่เสียเครดิตรูป</p>
      <div className="st-theme-row">
        {MOTION_THEME_DISPLAY_ORDER.map((id) => (
          <Theme
            key={id}
            id={id}
            count={items.filter((item) => itemMatchesMotionTheme(item, id)).length}
            chosen={chosen === id}
            onChoose={() => onChoose(chosen === id ? null : id)}
          />
        ))}
      </div>
      <div className="st-line">
        {chosen && <button type="button" className="pk-lk" onClick={() => onChoose(null)}>แสดงทุกธีม</button>}
        <button type="button" className="pk-lk" onClick={onAll}>ดูโมชันทั้งหมด</button>
      </div>
    </section>
  );
}
