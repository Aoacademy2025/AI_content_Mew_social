"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import type { AppliedCoupon } from "./use-pricing";

type Answer = { code: string; type: "GRANT" | "DISCOUNT"; percentOff: number | null; error?: string; message?: string };

async function ask(address: string, code: string): Promise<{ ok: boolean; data: Answer }> {
  const res = await fetch(address, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  return { ok: res.ok, data: await res.json() };
}

/** "มีโค้ด": the same two requests as `CouponBox`, on paper, with the answer where the code was typed. */
export function CodeForm({ onDiscount }: { onDiscount: (coupon: AppliedCoupon) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const id = useId();

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!code.trim()) { field.current?.focus(); return; }
    setBusy(true);
    setProblem("");
    try {
      const checked = await ask("/api/coupons/validate", code);
      if (!checked.ok) { setProblem(checked.data.error ?? "รหัสคูปองไม่ถูกต้อง"); return; }
      if (checked.data.type === "DISCOUNT") {
        onDiscount({ code: checked.data.code, percentOff: checked.data.percentOff });
        return;
      }
      // GRANT — the server decides activation, append, or promo-only atomically.
      const used = await ask("/api/coupons/redeem", code);
      if (!used.ok) { setProblem(used.data.error ?? "เกิดข้อผิดพลาด"); return; }
      setDone(used.data.message ?? "ใช้โค้ดแล้ว");
      setCode("");
      window.location.reload();
    } catch {
      setProblem("ตรวจโค้ดไม่ได้ตอนนี้ ลองอีกครั้งนะ");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return <button type="button" className="pk-lk" onClick={() => { setOpen(true); requestAnimationFrame(() => field.current?.focus()); }}>มีโค้ดส่วนลด</button>;
  }
  return (
    <form className="pr-code" onSubmit={send}>
      <label htmlFor={id}>โค้ดส่วนลด</label>
      <div>
        <input
          ref={field} id={id} value={code} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          aria-invalid={problem ? true : undefined} aria-describedby={`${id}-say`}
          onChange={(event) => { setCode(event.target.value.toUpperCase()); setProblem(""); }}
        />
        <button type="submit" className="pk-b2" aria-disabled={busy || undefined}>{busy ? "กำลังตรวจ" : "ใช้โค้ด"}</button>
      </div>
      <p id={`${id}-say`} role="alert">{problem}</p>
      <p role="status">{done}</p>
    </form>
  );
}
