"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowRight, BookOpen, Check, Copy, Terminal, X } from "lucide-react";
import { trackEvent } from "@/lib/client-telemetry";
import { MCP_CREATOR_PROMPT_TEMPLATES } from "@/lib/mcp/creator-prompt-pack";
import {
  MCP_COWORK_CLICKED_EVENT,
  MCP_COWORK_DISMISSED_EVENT,
  MCP_COWORK_DISMISS_DAYS,
  MCP_COWORK_DISMISS_STORAGE_KEY,
  MCP_COWORK_DISMISS_TTL_MS,
  MCP_COWORK_DOCS_HREF,
  MCP_COWORK_SETTINGS_HREF,
  MCP_COWORK_VIEWED_EVENT,
  MCP_COWORK_VIEWED_SESSION_KEY,
  isMcpCoworkDismissed,
  parseMcpCoworkDismissedAt,
  readMcpCoworkDismissedAt,
  shouldShowMcpCoworkCard,
  writeMcpCoworkDismissedAt,
  type McpCoworkClickTarget,
  type McpCoworkVisibilityInput,
} from "@/lib/mcp-cowork-nudge";

export {
  MCP_COWORK_CLICKED_EVENT,
  MCP_COWORK_DISMISSED_EVENT,
  MCP_COWORK_DISMISS_DAYS,
  MCP_COWORK_DISMISS_STORAGE_KEY,
  MCP_COWORK_DISMISS_TTL_MS,
  MCP_COWORK_DOCS_HREF,
  MCP_COWORK_SETTINGS_HREF,
  MCP_COWORK_VIEWED_EVENT,
  isMcpCoworkDismissed,
  parseMcpCoworkDismissedAt,
  readMcpCoworkDismissedAt,
  shouldShowMcpCoworkCard,
  writeMcpCoworkDismissedAt,
  type McpCoworkClickTarget,
  type McpCoworkVisibilityInput,
};

// Editor v2 Violet single-accent house tokens (matches dashboard/page.tsx & return-loop-card.tsx)
const VIOLET = "#8B5CF6";
const VIOLET_LIGHT = "#B9A6FF";
const VIOLET_GRADIENT = "linear-gradient(180deg,#8B66F8,#6C4CF4)";
const VIOLET_TILE_BG = "rgba(139,92,246,.10)";
const VIOLET_TILE_BORDER = "hsl(258 90% 66% / .45)";

function safeSessionStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    const s = window.sessionStorage;
    return s && typeof s.getItem === "function" ? s : null;
  } catch {
    return null;
  }
}

export interface McpCoworkCardProps {
  plan?: "FREE" | "PRO" | "BUSINESS" | null;
  isPaidEquivalent: boolean;
  activeMcpTokensCount: number | null | undefined;
  hasActiveMcpToken?: boolean | null;
  isAdmin?: boolean;
  onFirstClipPath?: boolean;
}

export function McpCoworkCard({
  plan,
  isPaidEquivalent,
  activeMcpTokensCount,
  hasActiveMcpToken,
  isAdmin = false,
  onFirstClipPath = false,
}: McpCoworkCardProps) {
  // undefined until mounted so SSR/client hydration never mismatches on localStorage.
  const [dismissedAtMs, setDismissedAtMs] = useState<number | null | undefined>(undefined);
  const [copiedStarter, setCopiedStarter] = useState(false);
  const trackedViewRef = useRef(false);

  useEffect(() => {
    setDismissedAtMs(readMcpCoworkDismissedAt());
  }, []);

  const visible =
    dismissedAtMs !== undefined
    && shouldShowMcpCoworkCard({
      isPaidEquivalent,
      plan,
      activeMcpTokensCount,
      hasActiveMcpToken,
      isAdmin,
      onFirstClipPath,
      dismissedAtMs,
    });

  const effectivePlanLabel = plan === "BUSINESS" ? "BUSINESS" : "PRO";
  const starterPrompt = MCP_CREATOR_PROMPT_TEMPLATES[0];

  useEffect(() => {
    if (!visible || trackedViewRef.current) return;
    trackedViewRef.current = true;
    const storage = safeSessionStorage();
    try {
      if (storage?.getItem(MCP_COWORK_VIEWED_SESSION_KEY)) return;
      storage?.setItem(MCP_COWORK_VIEWED_SESSION_KEY, "1");
    } catch {
      // Private mode — still emit once per mount.
    }
    trackEvent(MCP_COWORK_VIEWED_EVENT, {
      properties: {
        plan: effectivePlanLabel,
        activeMcpTokensCount: activeMcpTokensCount ?? 0,
      },
    });
  }, [visible, effectivePlanLabel, activeMcpTokensCount]);

  if (!visible) return null;

  function handleCtaClick(target: McpCoworkClickTarget, href?: string) {
    trackEvent(MCP_COWORK_CLICKED_EVENT, {
      properties: {
        target,
        href: href ?? null,
        plan: effectivePlanLabel,
      },
    });
  }

  function handleDismiss() {
    const stamped = writeMcpCoworkDismissedAt();
    setDismissedAtMs(stamped);
    trackEvent(MCP_COWORK_DISMISSED_EVENT, {
      properties: {
        plan: effectivePlanLabel,
        snoozeDays: MCP_COWORK_DISMISS_DAYS,
      },
    });
  }

  async function handleCopyStarterPrompt() {
    if (!starterPrompt) return;
    try {
      await navigator.clipboard.writeText(starterPrompt.prompt);
      setCopiedStarter(true);
      toast.success("คัดลอกคำสั่งตัวอย่างแล้ว — เชื่อมต่อ MCP เสร็จแล้ววางในแชทได้เลย");
      handleCtaClick("copy_starter_prompt");
    } catch {
      toast.error("คัดลอกไม่สำเร็จ — เปิดหน้าตั้งค่า MCP เพื่อคัดลอกคำสั่งได้ทันที");
    }
  }

  return (
    <section
      data-testid="mcp-cowork-card"
      className="ve-rise ve-card relative mb-6 overflow-hidden rounded-2xl"
      style={{ animationDelay: "115ms" }}
      aria-labelledby="mcp-cowork-heading"
    >
      <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-8">
        <div className="min-w-0">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-semibold uppercase tracking-[0.14em]">
              <span className="inline-flex items-center gap-1.5" style={{ color: VIOLET_LIGHT }}>
                <span
                  className="inline-flex h-5 w-5 items-center justify-center rounded-md"
                  style={{ background: VIOLET_TILE_BG, border: `1px solid ${VIOLET_TILE_BORDER}` }}
                >
                  <Terminal className="h-3 w-3" style={{ color: VIOLET }} strokeWidth={2.25} aria-hidden="true" />
                </span>
                สิทธิ์สมาชิก {effectivePlanLabel}
              </span>
              <span aria-hidden="true" style={{ color: "var(--ui-divider)" }}>•</span>
              <span className="normal-case tracking-normal" style={{ color: "var(--ui-text-muted)" }}>
                ต่อ AI Agent ฟรีในแพ็กเกจ
              </span>
            </div>

            <button
              type="button"
              onClick={handleDismiss}
              aria-label={`ซ่อนคำแนะนำเชื่อมต่อ MCP ${MCP_COWORK_DISMISS_DAYS} วัน`}
              title={`ซ่อนไว้ ${MCP_COWORK_DISMISS_DAYS} วัน`}
              className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400 lg:hidden"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <span>ไว้ทีหลัง</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <h2
            id="mcp-cowork-heading"
            className="text-[19px] font-semibold leading-snug tracking-tight sm:text-[21px]"
            style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif", color: "var(--ui-text-primary)" }}
          >
            ให้ Claude หรือ Codex ช่วยทำคลิปแทนคุณได้ทันที
          </h2>

          <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
            สั่งสร้างคลิป แก้ B-roll และส่งออกผ่าน{" "}
            <strong className="font-semibold" style={{ color: "var(--ui-text-primary)" }}>
              Claude / Codex (MCP)
            </strong>{" "}
            ได้ในแชทเดียว — ตั้งค่าเพียง 2 นาที
          </p>

          {starterPrompt && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyStarterPrompt}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-semibold transition-colors hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
                style={{
                  background: VIOLET_TILE_BG,
                  border: `1px solid ${VIOLET_TILE_BORDER}`,
                  color: VIOLET_LIGHT,
                }}
              >
                {copiedStarter ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                {copiedStarter ? "คัดลอกคำสั่งตัวอย่างแล้ว" : "คัดลอกคำสั่งเริ่มคลิปแรก (1 คลิก)"}
              </button>
              <span className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                เชื่อมต่อเสร็จ วางคำสั่งนี้ในแชทเพื่อเริ่มคลิปแรกได้เลย
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center lg:min-w-[225px] lg:flex-col lg:items-stretch">
          <div className="hidden justify-end lg:flex">
            <button
              type="button"
              onClick={handleDismiss}
              aria-label={`ซ่อนคำแนะนำเชื่อมต่อ MCP ${MCP_COWORK_DISMISS_DAYS} วัน`}
              title={`ซ่อนไว้ ${MCP_COWORK_DISMISS_DAYS} วัน`}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
              style={{ color: "var(--ui-text-muted)" }}
            >
              <span>ไว้ทีหลัง</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <Link
            href={MCP_COWORK_SETTINGS_HREF}
            prefetch
            onClick={() => handleCtaClick("settings_mcp", MCP_COWORK_SETTINGS_HREF)}
            data-testid="mcp-cowork-primary-cta"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 py-3 text-[13px] font-bold text-white transition-[filter,transform] duration-150 hover:brightness-110 active:translate-y-px focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ background: VIOLET_GRADIENT }}
          >
            ไปหน้าสร้างรหัสเชื่อมต่อ MCP
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>

          <Link
            href={MCP_COWORK_DOCS_HREF}
            prefetch
            onClick={() => handleCtaClick("docs_guide", MCP_COWORK_DOCS_HREF)}
            data-testid="mcp-cowork-secondary-cta"
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-4 py-2 text-[12px] font-semibold transition-colors hover:bg-violet-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400"
            style={{ color: VIOLET_LIGHT, borderColor: "rgba(139,92,246,.30)" }}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ดูคู่มือเชื่อมต่อทีละขั้น
          </Link>
        </div>
      </div>
    </section>
  );
}
