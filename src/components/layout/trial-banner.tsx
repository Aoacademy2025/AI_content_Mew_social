"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, ArrowRight } from "lucide-react";
import { fetchMe } from "@/lib/use-me";
import { PRICING_DEFAULT_RECURRING, trialPricingHref, trialState } from "./trial-state";

type Me = { plan: string; trialStartedAt: string | null; trialEndsAt: string | null; minuteQuota?: boolean };

export function TrialBanner() {
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    fetchMe().then(d => { if (d) setMe(d as unknown as Me); }).catch(() => {});
  }, []);

  if (!me) return null;

  const { daysLeft, ended } = trialState(me);
  const trialing = daysLeft > 0;
  if (!trialing && !ended) return null;

  const minuteNote = me.minuteQuota ? " · 15 นาที ใน 7 วัน" : "";
  const expiredText = PRICING_DEFAULT_RECURRING
    ? "สมัคร PRO เพื่อใช้ต่อไม่สะดุด"
    : "ทดลอง PRO หมดแล้ว — อัปเกรดรายปีรับราคาพิเศษ";
  const text = trialing ? `ทดลอง PRO เหลืออีก ${daysLeft} วัน${minuteNote}` : expiredText;
  const href = trialPricingHref(daysLeft, ended);

  return (
    <Link
      href={href}
      className="flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110"
      style={{ background: "linear-gradient(90deg,#8B66F8,#6C4CF4)" }}
    >
      <Sparkles className="h-4 w-4" strokeWidth={2.5} />
      <span>{text}</span>
      <span className="inline-flex items-center gap-1 underline underline-offset-2">
        {trialing ? "อัปเกรดเลย" : "ดูแพ็กเกจ"} <ArrowRight className="h-3.5 w-3.5" strokeWidth={2.5} />
      </span>
    </Link>
  );
}
