"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { useGuideKit } from "@/components/guide/guide-kit";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-400";

export function CopyPromptCard({ badge, title, prompt }: { badge: string; title: string; prompt: string }) {
  const [copied, setCopied] = useState(false);
  const kit = useGuideKit();
  if (kit) return <kit.CopyPromptCard badge={badge} title={title} prompt={prompt} />;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback: user can still click select-all text below
    }
  }

  return (
    <div
      className="rounded-xl p-4 space-y-2.5"
      style={{ background: "var(--ui-card-bg-2)", border: "1px solid var(--ui-divider)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-bold" style={{ color: "var(--ui-text-primary)" }}>{title}</p>
          <span
            className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-violet-700 [.dark_&]:text-violet-200"
            style={{
              background: "hsl(262 83% 58% / 0.14)",
              border: "1px solid hsl(262 83% 58% / 0.30)",
            }}
          >
            {badge}
          </span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`คัดลอกคำสั่ง ${title}`}
          className={`${focusRing} inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition hover:bg-violet-500/15 text-violet-700 [.dark_&]:text-violet-200`}
          style={{
            background: "hsl(262 83% 58% / 0.10)",
            border: "1px solid hsl(262 83% 58% / 0.28)",
          }}
        >
          {copied ? <Check aria-hidden className="h-3.5 w-3.5 shrink-0" /> : <Copy aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          {copied ? "คัดลอกแล้ว" : "คัดลอกคำสั่ง"}
        </button>
      </div>
      <p
        className="rounded-lg px-3.5 py-2.5 text-[12.5px] leading-relaxed select-all"
        style={{
          background: "var(--ui-input-bg)",
          border: "1px solid var(--ui-divider)",
          color: "var(--ui-text-primary)",
        }}
      >
        {prompt}
      </p>
    </div>
  );
}
