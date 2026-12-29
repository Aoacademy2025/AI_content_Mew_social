"use client";

/**
 * "ปรับเพิ่ม" at the end of a tab: what is needed less often. Closed at first; open or closed is remembered for each tab
 * in this browser. What is inside is only there while it is open.
 *
 * A `PanelWish` that lives in here opens it: give `wanted` while the wish is there. The panel puts the focus into the
 * thing itself and calls `panel.done()`; it then stays open.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { KitIcon } from "@/components/create/kit";
import type { TimelineTab } from "./types";

const keyOf = (tab: TimelineTab) => `studio-editor-more-${tab}`;

function wasOpen(tab: TimelineTab): boolean {
  try { return localStorage.getItem(keyOf(tab)) === "1"; }
  catch { return false; }
}
function remember(tab: TimelineTab, open: boolean) {
  try {
    if (open) localStorage.setItem(keyOf(tab), "1");
    else localStorage.removeItem(keyOf(tab));
  } catch { /* It opens and closes without a memory too. */ }
}

export function MoreSettings({ tab, wanted = false, children }: { tab: TimelineTab; wanted?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(() => wasOpen(tab));
  const inside = useId();
  if (wanted && !open) setOpen(true);
  useEffect(() => { remember(tab, open); }, [tab, open]);
  return (
    <div className="te-more">
      <button type="button" className="te-more-by" aria-expanded={open} aria-controls={inside} onClick={() => setOpen(!open)}>
        ปรับเพิ่ม<KitIcon name="chev" />
      </button>
      <div id={inside} className="te-more-in" role="group" aria-label="ปรับเพิ่ม" hidden={!open}>{open && children}</div>
    </div>
  );
}
