"use client";

import Link from "next/link";
import { ArrowRight, Check, Gift, Loader2, Play, PlayCircle, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
 * HERO-208: Lazy-loaded 9:16 mini-preview for each free starter template on the
 * dashboard card. Paints the opening frame as a poster with zero autoplay, and
 * plays muted inline on click so customers see the output before claiming.
 */
function StarterMiniPreview({ item }: { item: Item }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  const [started, setStarted] = useState(false);
  const src = "/api/templates/" + item.slug + "/preview?versionId=" + encodeURIComponent(item.versionId);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) video.pause();
      else if (!video.hasAttribute("src")) video.src = src;
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [src]);

  return (
    <div className="relative aspect-[9/16] w-[76px] shrink-0 overflow-hidden rounded-lg bg-zinc-950 text-zinc-50 sm:w-[88px]">
      <video
        ref={ref}
        className="size-full object-cover"
        aria-label={"ตัวอย่าง " + item.title}
        controls={started}
        muted
        playsInline
        preload="metadata"
        onLoadedMetadata={e => {
          if (e.currentTarget.paused) e.currentTarget.currentTime = 0.1;
        }}
        onSeeked={e => {
          const video = e.currentTarget;
          if (video.poster || started) return;
          const frame = document.createElement("canvas");
          frame.width = 180;
          frame.height = 320;
          frame.getContext("2d")?.drawImage(video, 0, 0, frame.width, frame.height);
          video.poster = frame.toDataURL("image/jpeg");
        }}
        onError={() => setFailed(true)}
      />
      {failed ? (
        <button
          type="button"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-zinc-900/90 text-[10px]"
          onClick={() => { setFailed(false); setStarted(false); ref.current?.load(); }}
        >
          <RotateCcw aria-hidden className="size-3.5" /> โหลดใหม่
        </button>
      ) : !started && (
        <button
          type="button"
          className="absolute inset-0 grid place-content-center bg-black/20 transition hover:bg-black/35 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
          aria-label={"เล่นตัวอย่าง " + item.title}
          onClick={() => {
            const video = ref.current;
            if (!video) return;
            if (!video.hasAttribute("src")) video.src = src;
            if (video.currentTime) video.currentTime = 0;
            video.muted = true;
            video.play()
              .then(() => { setStarted(true); })
              .catch(error => { if (error.name !== "AbortError") setFailed(true); });
          }}
        >
          <Play aria-hidden className="size-8 rounded-full bg-zinc-950/75 fill-current p-2" />
        </button>
      )}
    </div>
  );
}

/**
 * HERO-206 / HERO-208: "รับฟรี 2 ชุด" — free AI Templates offered on the dashboard
 * to an account that has never unlocked one, with 9:16 mini-previews and an inline
 * 34s guide video modal. Claiming uses the same unlock endpoint and price
 * confirmation (0 credits) as the template page; nothing is charged.
 */
export function TemplateStarterCard() {
  const [items, setItems] = useState<Item[]>([]);
  const [hidden, setHidden] = useState(true);
  const [claim, setClaim] = useState<ClaimState | null>(null);
  const [claimedAny, setClaimedAny] = useState(false);
  const [guideVideoOpen, setGuideVideoOpen] = useState(false);
  const guideVideoRef = useRef<HTMLVideoElement>(null);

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

  useEffect(() => {
    if (!guideVideoOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGuideVideoOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    const video = guideVideoRef.current;
    if (video) {
      video.currentTime = 0;
      video.muted = false;
      void video.play().catch(() => {
        video.muted = true;
        void video.play().catch(() => {});
      });
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      video?.pause();
    };
  }, [guideVideoOpen]);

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

      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {items.map(item => {
          const state = claim?.slug === item.slug ? claim.phase : null;
          const busy = claim?.phase === "pending";
          return (
            <li key={item.slug} className="flex min-w-0 items-start gap-3 rounded-lg p-3"
              style={{ border: "1px solid var(--ui-card-border)" }}>
              <StarterMiniPreview item={item} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="min-w-0">
                  <span className="inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold"
                    style={{ background: "rgba(52,211,153,.14)", color: "#34D399" }}>
                    ฟรี · 0 เครดิต
                  </span>
                  <p className="mt-1 truncate text-[13px] font-semibold" style={{ color: "var(--ui-text-primary)" }}>{item.title}</p>
                  <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{item.category}</p>
                </div>
                {state === "done" ? (
                  <p role="status" className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: "#34D399" }}>
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden /> รับแล้ว ดาวน์โหลดได้ใน My Templates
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
                  <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                    <button type="button" disabled={busy} onClick={() => setClaim({ slug: item.slug, phase: "confirm" })}
                      className="inline-flex min-h-10 items-center rounded-lg px-3 text-[12px] font-semibold text-white disabled:opacity-60"
                      style={{ background: VIOLET_GRADIENT }}>
                      รับฟรี
                    </button>
                    <Link href={"/templates/" + item.slug} className="text-[12px] underline underline-offset-4"
                      style={{ color: "var(--ui-text-secondary)" }}>
                      ดูรายละเอียด
                    </Link>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <ol className="mt-4 grid gap-1 text-[12px] leading-5 sm:grid-cols-3" style={{ color: "var(--ui-text-secondary)" }}>
        <li><strong>1.</strong> กดรับฟรี แล้วดาวน์โหลด ZIP ใน My Templates</li>
        <li><strong>2.</strong> แตกไฟล์ แล้วเปิดโฟลเดอร์ใน Claude Desktop (แท็บ Code) หรือ Codex</li>
        <li><strong>3.</strong> พิมพ์สั่งเป็นภาษาไทย AI ตัดคลิปให้บนเครื่องคุณ</li>
      </ol>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {claimedAny && (
          <Link href="/my-templates" className="inline-flex min-h-10 items-center gap-1 text-[12px] font-semibold" style={{ color: VIOLET }}>
            ไปที่ My Templates <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        )}
        <button
          type="button"
          onClick={() => setGuideVideoOpen(true)}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold transition hover:opacity-90"
          style={{
            border: "1px solid hsl(258 90% 66% / .45)",
            background: "rgba(139,92,246,.10)",
            color: "var(--ui-text-primary)",
          }}
        >
          <PlayCircle className="h-4 w-4 shrink-0" style={{ color: VIOLET }} aria-hidden />
          ดูคลิปสรุปวิธีใช้ 34 วิ
        </button>
        <Link href="/templates" className="inline-flex min-h-10 items-center gap-1 text-[12px] underline underline-offset-4"
          style={{ color: "var(--ui-text-secondary)" }}>
          ดูทั้งหมด 10 ชุด
        </Link>
      </div>

      {guideVideoOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="คลิปสรุปวิธีใช้งาน AI Templates 34 วินาที"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setGuideVideoOpen(false)}
        >
          <div
            className="relative flex w-full max-w-[360px] flex-col gap-3 rounded-2xl border border-border bg-card p-3 text-foreground shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-1">
              <span className="text-sm font-semibold">AI Templates จบใน 3 ขั้น (34 วิ)</span>
              <button
                type="button"
                onClick={() => setGuideVideoOpen(false)}
                aria-label="ปิดหน้าต่างวิดีโอ"
                className="inline-flex size-9 items-center justify-center rounded-lg border border-border text-foreground/80 hover:bg-muted"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
            <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl bg-zinc-950">
              <video
                ref={guideVideoRef}
                src="/showcase/ai-templates-guide-9x16.mp4"
                poster="/showcase/ai-templates-guide-9x16.jpg"
                controls
                playsInline
                className="size-full object-cover"
              />
            </div>
            <div className="flex items-center justify-between gap-2 px-1 text-xs text-foreground/75">
              <span>คลิปนี้ทำจากชุด 04 Three Tips จริง</span>
              <Link
                href="/docs/ai-templates"
                onClick={() => setGuideVideoOpen(false)}
                className="font-semibold text-primary underline underline-offset-4"
              >
                อ่านคู่มือเต็ม
              </Link>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
