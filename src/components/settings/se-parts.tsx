"use client";

/** Small parts that the sections of the new settings page share. */
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { GoButton, KitIcon, type KitIconName } from "@/components/create/kit";

/** One thing a person can see or do here: the bold first words, what they mean, and the button beside them. */
export function Line({ title, children, action, className }: { title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={className ? `se-line ${className}` : "se-line"}>
      <div className="se-line-say"><b>{title}</b>{children && <span>{children}</span>}</div>
      {action && <div className="se-line-do">{action}</div>}
    </div>
  );
}

/** The main button of a section. While something above it is more important it is drawn like every other button. */
export function MainButton({ quiet, icon, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { quiet?: boolean; icon: KitIconName; children: ReactNode }) {
  if (!quiet) return <GoButton icon={icon} className={className} {...rest}>{children}</GoButton>;
  return <button type="button" className={className ? `pk-b2 ${className}` : "pk-b2"} {...rest}>{children}<KitIcon name={icon} /></button>;
}

/** A dangerous action asks once, in place. The focus goes to the harmless answer, and back to the button when nothing was done. */
export function AskOnce({ label, question, yes, no, asking, onAsk, busy, onYes, disabled, name }: {
  label: string;
  /** What happens, in full. */
  question: string;
  yes: string;
  no: string;
  asking: boolean;
  onAsk: (asking: boolean) => void;
  busy: boolean;
  onYes: () => void;
  disabled?: boolean;
  /** What the button is about, for readers who hear it without the line it stands in. */
  name?: string;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const harmless = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) harmless.current?.focus();
    else if (asked.current) opener.current?.focus();
    asked.current = asking;
  }, [asking]);
  if (!asking) {
    return <button ref={opener} type="button" className="pk-lk" disabled={disabled} aria-label={name ? `${label} ${name}` : undefined} onClick={() => onAsk(true)}>{label}</button>;
  }
  return (
    <div className="se-ask" role="group" aria-label={question} onKeyDown={(event) => { if (event.key === "Escape" && !busy) onAsk(false); }}>
      <p>{question}</p>
      <div>
        <button type="button" className="pk-b2 se-yes" disabled={busy} onClick={onYes}>{busy ? "กำลังทำ" : yes}</button>
        <button ref={harmless} type="button" className="pk-b2" disabled={busy} onClick={() => onAsk(false)}>{no}</button>
      </div>
    </div>
  );
}

/** Something could not be read. It says what, and can be tried again. */
export function NotRead({ what, onAgain }: { what: string; onAgain: () => void }) {
  return (
    <div className="se-notread" role="alert">
      <p><b>{what}</b>ลองใหม่อีกครั้ง ถ้ายังไม่ได้ ติดต่อทีมงานได้ที่ท้ายหน้านี้</p>
      <button type="button" className="pk-b2" onClick={onAgain}><KitIcon name="again" />ลองใหม่</button>
    </div>
  );
}

export function Waiting({ children }: { children: ReactNode }) {
  return <p className="se-waiting" role="status">{children}</p>;
}

/** What became of a payment: a slip of white paper on top of the section. */
export function Slip({ title, children, actions, waiting }: { title: string; children: ReactNode; actions?: ReactNode; waiting?: boolean }) {
  return (
    <section className="se-slip pk-pp" aria-label={title} aria-busy={waiting || undefined}>
      <h3>{title}</h3>
      {children}
      {waiting && <span className="se-running" aria-hidden="true" />}
      {actions && <div className="se-acts">{actions}</div>}
    </section>
  );
}
