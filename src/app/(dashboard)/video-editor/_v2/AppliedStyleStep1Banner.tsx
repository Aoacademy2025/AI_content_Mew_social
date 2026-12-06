"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Layers, Loader2, Palette, Sparkles, Upload, Wand2 } from "lucide-react";
import type { V2Project } from "./useV2Project";
import { color, font, radius } from "./tokens";

export function AppliedStyleStep1Banner({
  p,
  onOpenStyleDrawer,
}: {
  p: V2Project;
  onOpenStyleDrawer?: () => void;
}) {
  const snapshot = p.appliedStyleSnapshot;
  const slug = p.appliedStyleSlug;
  const [topicInput, setTopicInput] = useState("");
  const [adapting, setAdapting] = useState(false);
  const [togglingColors, setTogglingColors] = useState(false);

  if (!snapshot || !slug) return null;

  const isClipStyle = snapshot.recipe.kind === "clip_style";
  const isRealPerson =
    snapshot.recipe.kind === "clip_style" && snapshot.recipe.presentationMode === "real_person";
  const useBrandColorsOverride = Boolean(snapshot.useBrandColorsOverride);

  async function handleToggleBrandColors(nextValue: boolean) {
    if (!p.projectId || !slug || togglingColors) return;
    setTogglingColors(true);
    try {
      await p.flushPendingProjectDraft();
      const res = await fetch("/api/style-community/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          projectId: p.projectId,
          useBrandColorsOverride: nextValue,
          replaceScriptWithStarter: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || "สลับชุดสีแบรนด์ไม่สำเร็จ");
        return;
      }
      await p.reloadProjectFromServer();
      toast.success(
        nextValue
          ? "สลับใช้สีแบรนด์ของคุณแล้ว (คงโครงสไตล์และซับเดิม)"
          : "ใช้ชุดสีต้นฉบับตามสไตล์แล้ว",
      );
    } catch {
      toast.error("สลับสีสไตล์ไม่สำเร็จ");
    } finally {
      setTogglingColors(false);
    }
  }

  async function handleAdaptTopic(e: React.FormEvent) {
    e.preventDefault();
    const topic = topicInput.trim();
    if (!topic) {
      toast.error("พิมพ์หัวข้อที่อยากให้ AI เขียนก่อน (1 บรรทัด)");
      return;
    }
    if (!slug || adapting) return;

    setAdapting(true);
    try {
      const res = await fetch("/api/style-community/adapt-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, topic }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === "KEY_REQUIRED") {
        toast.error("กรุณาตั้งค่า Gemini API Key ในหน้า Settings ก่อนใช้ AI ปรับบท");
        return;
      }
      if (res.status === 429 && data?.code === "QUOTA_AI_TEXT") {
        toast.error(data?.message || "ใช้งาน AI เขียนบทครบโควต้าชั่วคราวแล้ว ลองใหม่อีกครั้งภายหลัง");
        return;
      }
      if (!res.ok || typeof data?.script !== "string") {
        toast.error(data?.error || data?.message || "AI เขียนบทไม่สำเร็จ ลองใหม่อีกครั้ง");
        return;
      }

      p.setMode("script");
      p.setScript(data.script);
      if (typeof data.headline === "string" && data.headline.trim() && p.headlineHook?.enabled) {
        p.setHeadlineHook({
          ...p.headlineHook,
          headline: data.headline.trim(),
        });
      }
      setTopicInput("");
      toast.success("เขียนสคริปต์ใหม่ตามโครงสร้างสไตล์นี้ให้แล้ว — แก้ไขข้อความต่อได้ทันที");
    } catch {
      toast.error("เชื่อมต่อระบบ AI เขียนบทไม่สำเร็จ");
    } finally {
      setAdapting(false);
    }
  }

  return (
    <section
      aria-label="สไตล์ตัดต่อที่เลือกไว้"
      data-testid="applied-style-step1-banner"
      className="flex flex-col gap-3 rounded-[13px] border p-3.5"
      style={{
        background: "linear-gradient(145deg, rgba(139,92,246,.12), rgba(139,92,246,.04))",
        borderColor: color.selectedBorder,
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#8B5CF6]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#DDD6FE]">
            <Layers className="h-3 w-3" />
            ใช้สไตล์จากคลัง: {slug}
          </span>
          <span style={{ fontSize: 10.5, color: color.textFaint }}>
            v{snapshot.version} · {snapshot.accessTier}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isClipStyle ? (
            <label
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px]"
              style={{
                background: "rgba(255,255,255,.04)",
                borderColor: color.cardBorder,
                color: color.textSecondary,
              }}
            >
              <input
                type="checkbox"
                checked={useBrandColorsOverride}
                disabled={togglingColors}
                onChange={(e) => void handleToggleBrandColors(e.target.checked)}
                className="accent-[#8B5CF6]"
              />
              <Palette className="h-3 w-3 text-[#C4B5FD]" />
              <span>{togglingColors ? "กำลังสลับสี..." : "ใช้สีแบรนด์ของฉัน"}</span>
            </label>
          ) : null}

          <Link
            href={`/styles/${encodeURIComponent(slug)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[11px] font-medium hover:underline"
            style={{ color: color.primary300 }}
          >
            ดูโครงสไตล์
          </Link>

          {onOpenStyleDrawer ? (
            <button
              type="button"
              onClick={onOpenStyleDrawer}
              className="rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-white/10"
              style={{
                borderColor: color.selectedBorder,
                color: color.text,
                fontFamily: font.body,
              }}
            >
              เปลี่ยนสไตล์
            </button>
          ) : null}
        </div>
      </div>

      {isRealPerson || p.mode === "upload" ? (
        <div
          className="flex items-start gap-2 rounded-lg border px-3 py-2 text-xs"
          style={{
            background: "rgba(0,0,0,.22)",
            borderColor: color.cardBorder,
            color: color.textSecondary,
          }}
        >
          <Upload className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
          <span>
            สไตล์นี้ใช้คลิปพูดหน้ากล้องของคุณ 1–5 ช่วง ระบบล็อกจังหวะ Cutaway, Punch-in Zoom และซับไตเติลตามสไตล์ไว้ครบแล้ว — อัปโหลดคลิปของคุณด้านล่างได้เลย
          </span>
        </div>
      ) : (
        <form onSubmit={handleAdaptTopic} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Wand2
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
              style={{ color: color.primary300 }}
            />
            <input
              type="text"
              value={topicInput}
              onChange={(e) => setTopicInput(e.target.value)}
              placeholder="1-Line AI Topic Swap: พิมพ์หัวข้อของคุณ 1 บรรทัด เช่น 3 ข้อผิดพลาดยิงแอดแล้วขาดทุน..."
              className="h-9 w-full rounded-[9px] border pl-8 pr-3 text-xs outline-none focus:border-[#8B5CF6]"
              style={{
                background: "rgba(0,0,0,.28)",
                borderColor: color.cardBorder,
                color: color.text,
                fontFamily: font.body,
              }}
            />
          </div>
          <button
            type="submit"
            disabled={adapting}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-[9px] bg-[#8B5CF6] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#7C3AED] disabled:opacity-60"
            style={{ fontFamily: font.heading }}
          >
            {adapting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                กำลังเขียนบท...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                ให้ AI เขียนบทตามสไตล์นี้
              </>
            )}
          </button>
        </form>
      )}
    </section>
  );
}
