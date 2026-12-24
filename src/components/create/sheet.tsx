"use client";

/** A sheet of paper over the page: what the four sheets of Create share. */
import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { Lettering } from "./kit";
import "./sheets.css";
import { stopSound } from "./sound";

const STOPS = "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled)";

/** The focus goes round inside: a modal dialog alone lets Tab leave for the browser's own bar. */
function keepInside(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== "Tab") return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>(STOPS)]
    // Of a group of radios only the chosen one is a stop.
    .filter((stop) => !(stop instanceof HTMLInputElement && stop.type === "radio" && !stop.checked));
  const at = stops.indexOf(document.activeElement as HTMLElement);
  const round = event.shiftKey ? at <= 0 : at === -1 || at === stops.length - 1;
  if (!round) return;
  event.preventDefault();
  stops[event.shiftKey ? stops.length - 1 : 0]?.focus();
}

export function Sheet({ title, opener, holds, onClose, children }: {
  title: string;
  /** Where the focus goes back to. */
  opener: HTMLElement | null;
  /** An answer is on its way: a tap beside the sheet does not close it. */
  holds?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedBeside = useRef(false);
  useLayoutEffect(() => {
    const node = dialog.current;
    node?.showModal();
    node?.querySelector<HTMLElement>("[data-first]")?.focus();
    return () => {
      node?.close();
      stopSound();
      opener?.focus({ preventScroll: true });
    };
  }, [opener]);

  return (
    <dialog
      ref={dialog}
      className="cr-sh"
      aria-label={title}
      onKeyDown={keepInside}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      // A second Esc closes a dialog whatever `onCancel` says.
      onClose={() => { if (!dialog.current?.open) onClose(); }}
      onPointerDown={(event) => { pressedBeside.current = event.target === event.currentTarget; }}
      onClick={(event) => { if (!holds && pressedBeside.current && event.target === event.currentTarget) onClose(); }}
    >
      <div className="cr-sh-paper pk-pp">
        <div className="cr-sh-head">
          <h2 className="pk-tt red sm" aria-label={title}><Lettering rows={[title]} /></h2>
          <button type="button" className="pk-lk cr-sh-close" onClick={onClose}>ปิด</button>
        </div>
        <div className="cr-sh-body">{children}</div>
      </div>
    </dialog>
  );
}
