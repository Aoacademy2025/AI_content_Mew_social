"use client";

import Link from "next/link";
import { ArrowRight, Check, Gift, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { trackEvent } from "@/lib/client-telemetry";
import {
  STARTER_CARD_DISMISS_KEY,
  TEMPLATE_FUNNEL_EVENTS,
  type TemplateStarterResponse,
} from "@/lib/ai-template-funnel";
import type { TemplateUnlockResponse } from "@/lib/ai-template-contract";

const VIOLET = "#8B5CF6";
const VIOLET_GRADIENT = "linear-gradient(180deg,#8B66F8,#6C4CF4)";

type Item = TemplateStarterResponse["items"][number];
type ClaimState = { slug: string; phase: "confirm" | "pending" | "done" | "error" };

function readDismissed(): boolean {
  try { return window.localStorage.getItem(STARTER_CARD_DISMISS_KEY) === "1"; } catch { return false; }
}

function cardEvent(status: "shown" | "claimed" | "dismissed", slug?: string) {
  trackEvent(TEMPLATE_FUNNEL_EVENTS.starterCard, { status, properties: slug ? { slug } : null });
}

/**
 * HERO-206: "รับฟรี 2 ชุด" — free AI Templates offered on the dashboard to an
 * account that has never unlocked one. Claiming uses the same unlock endpoint
 * and price confirmation (0 credits) as the template page; nothing is charged.
 */
export function TemplateStarterCard() {
  const [items, setItems] = useState<Item[]>([]);
  const [hidden, setHidden] = useState(true);
  const [claim, setClaim] = useState<ClaimState | null>(null);
  const [claimedAny, setClaimedAny] = useState(false);

  useEffect(() => {
    if (readDismissed()) return;
    let alive = true;
    fetch("/api/templates/starter", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then((data: TemplateStarterResponse | null) => {
        if (!alive || !data?.show || !data.items.length) return;
        setItems(data.items);
        setHidden(false);
        cardEvent("shown");
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (hidden) return null;

  function dismiss() {
    try { window.localStorage.setItem(STARTER_CARD_DISMISS_KEY, "1"); } catch {}
    cardEvent("dismissed");
    setHidden(true);
  }

  async function confirmClaim(item: Item) {
    setClaim({ slug: item.slug, phase: "pending" });
    trackEvent(TEMPLATE_FUNNEL_EVENTS.unlockClick, { step: "dashboard", properties: { slug: item.slug, price: 0 } });
    try {
      const response = await fetch("/api/templates/" + item.slug + "/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: item.versionId, expectedPrice: 0 }),
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      const data: TemplateUnlockResponse = await response.json();
      if (response.ok && data.ok) {
        setClaim({ slug: item.slug, phase: "done" });
        setClaimedAny(true);
        cardEvent("claimed", item.slug);
      } else {
        setClaim({ slug: item.slug, phase: "error" });
      }
    } catch {
      setClaim({ slug: item.slug, phase: "error" });
    }
  }

  return (
    <section
      aria-labelledby="template-starter-title"
      className="ve-card relative mb-4 rounded-xl p-4 md:p-5"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="ซ่อนการ์ดเทมเพลตฟรี"
        className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white/5"
        style={{ color: "var(--ui-text-muted)" }}
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
      <div className="flex items-start gap-3 pr-8">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px]"
          style={{ background: "rgba(139,92,246,.10)", border: "1px solid hsl(258 90% 66% / .45)" }}>
          <Gift className="h-[18px] w-[18px]" style={{ color: VIOLET }} aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 id="template-starter-title" className="text-[15px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>
            รับ AI Templates ฟรี {items.length} ชุด
          </h2>
          <p className="mt-0.5 text-[12px] leading-5" style={{ color: "var(--ui-text-muted)" }}>
            ชุดตัดต่อสำเร็จรูปสำหรับ Claude Desktop (แท็บ Code) หรือ Codex · ไม่หักเครดิต ใช้ได้ทุกแพ็กเกจ
          </p>
        </div>
      </div>

      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {items.map(item => {
          const state = claim?.slug === item.slug ? claim.phase : null;
          const busy = claim?.phase === "pending";
          return (
            <li key={item.slug} className="flex min-w-0 flex-col gap-2 rounded-lg p-3"
              style={{ border: "1px solid var(--ui-card-border)" }}>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>{item.title}</p>
                <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{item.category} · ฟรี</p>
              </div>
              {state === "done" ? (
                <p role="status" className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: "#34D399" }}>
                  <Check className="h-3.5 w-3.5" aria-hidden /> รับแล้ว ดาวน์โหลดได้ใน My Templates
                </p>
              ) : state === "error" ? (
                <p role="alert" className="text-[12px]" style={{ color: "#F87171" }}>
                  รับไม่สำเร็จ ลองอีกครั้งที่{" "}
                  <Link href={"/templates/" + item.slug} className="underline">หน้าเทมเพลต</Link>
                </p>
              ) : state === "confirm" || state === "pending" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => void confirmClaim(item)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold text-white disabled:opacity-60"
                    style={{ background: VIOLET_GRADIENT }}>
                    {state === "pending" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                    ยืนยันรับฟรี (0 เครดิต)
                  </button>
                  <button type="button" disabled={busy} onClick={() => setClaim(null)}
                    className="min-h-10 rounded-lg px-3 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>
                    ยกเลิก
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" disabled={busy} onClick={() => setClaim({ slug: item.slug, phase: "confirm" })}
                    className="inline-flex min-h-10 items-center rounded-lg px-3 text-[12px] font-semibold text-white disabled:opacity-60"
                    style={{ background: VIOLET_GRADIENT }}>
                    รับฟรี
                  </button>
                  <Link href={"/templates/" + item.slug} className="text-[12px] underline underline-offset-4"
                    style={{ color: "var(--ui-text-secondary)" }}>
                    ดูตัวอย่าง
                  </Link>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <ol className="mt-4 grid gap-1 text-[12px] leading-5 sm:grid-cols-3" style={{ color: "var(--ui-text-secondary)" }}>
        <li><strong>1.</strong> กดรับฟรี แล้วดาวน์โหลด ZIP ใน My Templates</li>
        <li><strong>2.</strong> แตกไฟล์ แล้วเปิดโฟลเดอร์ใน Claude Desktop (แท็บ Code) หรือ Codex</li>
        <li><strong>3.</strong> พิมพ์สั่งเป็นภาษาไทย AI ตัดคลิปให้บนเครื่องคุณ</li>
      </ol>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {claimedAny && (
          <Link href="/my-templates" className="inline-flex min-h-10 items-center gap-1 text-[12px] font-semibold" style={{ color: VIOLET }}>
            ไปที่ My Templates <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        )}
        <Link href="/docs/ai-templates" className="inline-flex min-h-10 items-center text-[12px] underline underline-offset-4"
          style={{ color: "var(--ui-text-secondary)" }}>
          ดูคลิปสรุปวิธีใช้ 34 วินาที
        </Link>
      </div>
    </section>
  );
}
