"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { KitIcon } from "@/components/create/kit";
import { noteTarget, timeAgo, type BellPanelProps } from "../notification-bell";

/** The notes under the bell, as a slip of paper. */
export function BellPanel({ notifications, unread, loading, onOpen, onMarkAllRead, onClearAll, onDismiss, onClose }: BellPanelProps) {
  const box = useRef<HTMLElement>(null);
  // The press that opened it came from the bell; the keyboard goes on inside, and Esc goes back to the bell.
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  /** The button that was pressed is about to go away: keep the keyboard in the panel. */
  const stay = (act: () => void) => { box.current?.focus({ preventScroll: true }); act(); };
  return (
    <section
      ref={box}
      tabIndex={-1}
      className="pk-notes"
      aria-label="การแจ้งเตือน"
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
    >
      <header>
        <b>การแจ้งเตือน</b>
        {unread > 0 && <span className="pk-tag">ใหม่ {unread}</span>}
        <button type="button" className="pk-notes-x" onClick={onClose} aria-label="ปิดการแจ้งเตือน"><KitIcon name="x" /></button>
      </header>
      {notifications.length === 0 ? (
        <p className="pk-notes-none" role="status">{loading ? "กำลังโหลด..." : "ไม่มีการแจ้งเตือน"}</p>
      ) : (
        <>
          <ul>
            {notifications.map((n) => {
              const words = (
                <>
                  <b>{n.title}</b>
                  <span className={cn(n.type === "ERROR_SYSTEM" && "raw")}>{n.body}</span>
                  <small>{timeAgo(n.createdAt)}</small>
                </>
              );
              return (
                <li key={n.id} data-new={n.read ? undefined : ""}>
                  {/* A note that was read and leads nowhere has nothing left to press. */}
                  {noteTarget(n) || !n.read
                    ? <button type="button" className="pk-note" onClick={() => onOpen(n)}>{words}</button>
                    : <div className="pk-note">{words}</div>}
                  <button type="button" className="pk-notes-x" onClick={() => stay(() => onDismiss(n.id))} aria-label={`ลบการแจ้งเตือน ${n.title}`}>
                    <KitIcon name="x" />
                  </button>
                </li>
              );
            })}
          </ul>
          <footer>
            {unread > 0 && <button type="button" className="pk-lk" onClick={() => stay(onMarkAllRead)}>อ่านทั้งหมด</button>}
            <button type="button" className="pk-lk" onClick={() => stay(onClearAll)}>ลบทั้งหมด</button>
          </footer>
        </>
      )}
    </section>
  );
}
