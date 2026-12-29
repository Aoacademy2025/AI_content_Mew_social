"use client";

import { useRef, useState } from "react";
import { TeIcon, type TeIconName } from "./icons";
import type { PanelRailProps, TimelineTab } from "./types";
import "./frame.css";

const TABS: readonly { id: TimelineTab; label: string; icon: TeIconName }[] = [
  { id: "style", label: "สไตล์", icon: "pal" },
  { id: "picture", label: "ภาพ", icon: "clips" },
  { id: "subtitle", label: "ซับ", icon: "sub" },
  { id: "headline", label: "พาดหัว", icon: "head" },
  { id: "logo", label: "โลโก้", icon: "logo" },
  { id: "music", label: "เพลง", icon: "music" },
];

export function PanelRail({ model, layout, children }: PanelRailProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const dragRef = useRef<{ startX: number; startW: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const panelSize = layout.sizes.panel;
  const currentPx = panelSize.px ?? panelSize.min;
  const activeTab = TABS.find((t) => t.id === model.panel.tab) ?? TABS[0];

  const moveTab = (nextIndex: number) => {
    const wrapped = (nextIndex + TABS.length) % TABS.length;
    model.panel.open(TABS[wrapped].id);
    tabRefs.current[wrapped]?.focus({ preventScroll: true });
  };

  return (
    <div ref={wrapRef} className="te-rail-wrap">
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="ปรับความกว้างแผงเครื่องมือ"
        aria-valuemin={panelSize.min}
        aria-valuemax={panelSize.max}
        aria-valuenow={currentPx}
        data-dragging={dragging ? "true" : undefined}
        className="te-sep te-sep-v te-sep-panel"
        onDoubleClick={() => panelSize.set(null)}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          const startW = wrapRef.current?.offsetWidth ?? panelSize.min;
          dragRef.current = { startX: event.clientX, startW };
          setDragging(true);
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) return;
          panelSize.set(drag.startW + (drag.startX - event.clientX));
        }}
        onPointerUp={() => { dragRef.current = null; setDragging(false); }}
        onPointerCancel={() => { dragRef.current = null; setDragging(false); }}
        onLostPointerCapture={() => { dragRef.current = null; setDragging(false); }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 48 : 16;
          const now = wrapRef.current?.offsetWidth ?? panelSize.min;
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            panelSize.set(now + step);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            panelSize.set(now - step);
          } else if (event.key === "Home") {
            event.preventDefault();
            panelSize.set(panelSize.min);
          } else if (event.key === "End") {
            event.preventDefault();
            panelSize.set(panelSize.max);
          } else if (event.key === "0" || event.key === "Backspace") {
            event.preventDefault();
            panelSize.set(null);
          }
        }}
      />

      <div
        className="te-rail"
        role="tablist"
        aria-orientation="vertical"
        aria-label="เครื่องมือปรับแต่ง"
      >
        {TABS.map((tab, index) => {
          const selected = model.panel.tab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(node) => { tabRefs.current[index] = node; }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className="te-rail-tab"
              data-te-tab={tab.id}
              onClick={() => model.panel.open(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveTab(index + 1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  moveTab(index - 1);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  moveTab(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  moveTab(TABS.length - 1);
                }
              }}
            >
              <TeIcon name={tab.icon} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="te-pn" role="tabpanel" aria-label={activeTab.label} data-te-tab-panel={activeTab.id}>
        {children}
      </div>
    </div>
  );
}
