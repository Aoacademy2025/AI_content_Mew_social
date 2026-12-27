"use client";

/**
 * Render Receipt (D5) — mandatory pre-render summary dialog for Editor v2.
 * Sits between the render click and the actual submit: it discloses the estimated
 * minutes + AI credit spend (and any overflow) BEFORE the server's overflow auto-spend
 * (minute-credits.ts) runs. Numbers are estimates; the authoritative receipt is the
 * post-render fireCreditReceipt toast. Explicit narration regeneration also uses
 * this dialog with credits off; then it shows minutes, AI image/allowance and
 * provider costs without promising credit-funded minute overflow.
 *
 * Pure decision logic (which lines show + the interpolated values) lives in receipt.ts;
 * this component only wires live data (usage minutes, credit balance, selected model
 * price) into buildReceipt and renders the result.
 */

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { color, font } from "./tokens";
import { GlassPanel, BtnPrimary, BtnSecondary, GroupLabel } from "./ui";
import { buildReceipt } from "./receipt";
import { avatarSetupProblem } from "./create-job-body";
import { estimateScriptPacedDurationSec } from "./estimate";
import { PRESET_WEIGHTS, presetUsesAi } from "./mix-presets";
import { creditCostFor, HERO_AI_IMAGE_CREDITS } from "@/lib/credit-costs";
import { CREDITS_LIVE_CLIENT } from "../_hooks/useCreditsQuota";
import type { V2Project } from "./useV2Project";
import { fetchClientJson } from "@/lib/client-request-cache";
import { estimatedCutawayPieceCount } from "@/lib/cutaway-plan";
import { motionCopyIsCatalogSample } from "@/lib/motion-broll-catalog";

type CreditBalanceResponse = { total?: number; reserved?: number };
type VisualContextResponse = {
  reusableAiSceneIndices?: number[];
  preserveEstablishedAiDensity?: boolean;
};

export function RenderReceiptDialog({ p, open, submitting, onConfirm, onCancel, regeneration = false }: {
  p: V2Project;
  regeneration?: boolean;
  open: boolean;
  /** True while the confirmed submit is in flight — locks both buttons. */
  submitting: boolean;
  onConfirm: (confirmedMeteredMinutes: number) => void;
  onCancel: () => void;
}) {
  const [credits, setCredits] = useState<{ available: number; reserved: number } | null>(null);
  const [reusableAiSceneIndices, setReusableAiSceneIndices] = useState<number[]>([]);
  const [preserveEstablishedAiDensity, setPreserveEstablishedAiDensity] = useState(false);

  // Fresh credit balance each time the dialog opens (best-effort — same endpoint the
  // post-render receipt uses). null while loading → insufficient-credit warning stays
  // hidden until a real value lands (conservative: never warn on unknown).
  useEffect(() => {
    if (!open || !CREDITS_LIVE_CLIENT) return;
    let alive = true;
    setCredits(null);
    fetchClientJson<CreditBalanceResponse>("/api/credits/balance")
      .then((result) => {
        if (!alive) return;
        const b = result.ok ? result.data : null;
        setCredits(typeof b?.total === "number"
          ? {
              available: b.total,
              reserved: typeof b?.reserved === "number" ? b.reserved : 0,
            }
          : null);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [open]);

  // R7: the retained-AI-scene quote is an AI-image signal, so it reads the
  // admitted predicate (mirrors the server's `mayQuoteRetainedAiScenes`). An
  // unadmitted pin renders stock; quoting retained AI scenes here would
  // disclose work that cannot run.
  useEffect(() => {
    if (!open || !(p.brandVisualAllowed || p.hasAdmittedVisualPin) || !p.projectId || !p.brandContentPreflightId) {
      setReusableAiSceneIndices([]);
      setPreserveEstablishedAiDensity(false);
      return;
    }
    let alive = true;
    setReusableAiSceneIndices([]);
    setPreserveEstablishedAiDensity(false);
    fetchClientJson<VisualContextResponse>(
      `/api/editor-projects/${encodeURIComponent(p.projectId)}/visual-context?preflightId=${encodeURIComponent(p.brandContentPreflightId)}`,
    ).then((result) => {
      if (!alive || !result.ok) return;
      setReusableAiSceneIndices(Array.isArray(result.data?.reusableAiSceneIndices)
        ? result.data.reusableAiSceneIndices.filter((value) => Number.isSafeInteger(value) && value >= 0)
        : []);
      setPreserveEstablishedAiDensity(result.data?.preserveEstablishedAiDensity === true);
    }).catch(() => {});
    return () => { alive = false; };
  }, [open, p.brandVisualAllowed, p.hasAdmittedVisualPin, p.projectId, p.brandContentPreflightId]);

  // Esc = กลับไปแก้ไข (blocked while submitting so we can't dismiss mid-submit).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !submitting) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting, onCancel]);

  const hasStoryDirector = Array.isArray(p.storyBgVideos) && p.storyBgVideos.length > 0;
  const isStoryRealMoments = p.mode === "script" && hasStoryDirector && p.storyVoiceMode === "real-moments";
  const storyPlannedSec = useMemo(
    () =>
      isStoryRealMoments
        ? Math.max(
            2,
            Math.round(
              (p.storyBgVideos as Array<{ end?: unknown }>).reduce(
                (mx, v) => Math.max(mx, Number(v?.end) || 0),
                0,
              ),
            ),
          )
        : 0,
    [isStoryRealMoments, p.storyBgVideos],
  );
  // Upload mode & Story Director Real-Moments mode know exact timeline duration up-front.
  const estSec = useMemo(
    () =>
      p.mode === "upload" && p.clipDurationSec > 0
        ? p.clipDurationSec
        : isStoryRealMoments
          ? storyPlannedSec
          : estimateScriptPacedDurationSec(p.mode === "upload" ? "" : p.script, { ttsSpeed: p.ttsSpeed }),
    [p.mode, p.script, p.clipDurationSec, p.ttsSpeed, isStoryRealMoments, storyPlannedSec],
  );
  const exactDuration = (p.mode === "upload" && p.clipDurationSec > 0) || isStoryRealMoments;
  const quotedTargetClipCount = exactDuration
    ? estimatedCutawayPieceCount(p.targetClipCount, estSec * 1_000)
    : p.targetClipCount;

  // AI usage: only "kie-image" and "automix" can spend AI image credits during render.
  // Motion B-Roll, Story Director (own footage), "none" (ใส่ B-roll เอง), and "stock" never spend AI images.
  const hasMotionTheme = Boolean(p.motionThemeId);
  const selectedAiSource = !hasMotionTheme && !hasStoryDirector && (p.brollSource === "kie-image" || (p.brollSource === "automix" && (p.isAdmin
    ? true
    : presetUsesAi(p.mixPreset))));
  const usesAi = selectedAiSource && !(exactDuration && quotedTargetClipCount === 0);

  const presetWeights = useMemo(() => {
    if (p.motionThemeId || hasStoryDirector || p.brollSource === "none") return { video: 0, photo: 0, ai: 0 };
    if (p.brollSource === "kie-image") return { video: 0, photo: 0, ai: 1 };
    if (p.brollSource === "automix") return p.isAdmin ? PRESET_WEIGHTS.recommended : PRESET_WEIGHTS[p.mixPreset];
    return { video: 1, photo: 0, ai: 0 };
  }, [p.isAdmin, p.brollSource, p.mixPreset, p.motionThemeId, hasStoryDirector]);

  // Per-image price — ONE price for every customer AI image. Hero AI Image mode and
  // AutoMix "ai" slots both generate on the Hero RunPod seam (fetch-stock), charged
  // from the same cost key the server reserves against, so the quote cannot drift.
  const perImageCredits = useMemo(() => {
    return HERO_AI_IMAGE_CREDITS;
  }, []);

  const model = useMemo(
    () => buildReceipt({
      estSec,
      remainingMinutes: p.usage?.minutes?.remaining ?? null,
      totalMinutes: p.usage?.minutes?.limit ?? null,
      usesAi,
      presetWeights,
      perImageCredits,
      creditBalance: credits?.available ?? null,
      reservedCredits: credits?.reserved ?? 0,
      minuteCreditRate: creditCostFor("minute"),
      hasAvatar: p.mode !== "upload" && p.useAvatar && !!p.avatarId,
      avatarEngine: p.avatarEngine || "avatar_iii",
      exactDuration,
      insufficientCreditBehavior: !hasMotionTheme && p.brollSource === "kie-image" ? "block" : "stock-fallback",
      targetClipCount: quotedTargetClipCount,
      starterImageAllowance: p.starterAiImageAllowance?.eligible ? {
        remaining: p.starterAiImageAllowance.remainingImages,
        limit: p.starterAiImageAllowance.limitImages,
      } : null,
      reusableAiSceneIndices,
      preserveEstablishedAiDensity,
      // Advisory only (#301) — an over-cap estimate warns here; the render still runs and
      // the exact post-TTS gate stays the authority.
      plan: p.plan,
    }),
    [estSec, p.usage, usesAi, presetWeights, perImageCredits, credits, p.mode, p.useAvatar, p.avatarId, p.avatarEngine, p.brollSource, hasMotionTheme, quotedTargetClipCount, p.starterAiImageAllowance, reusableAiSceneIndices, preserveEstablishedAiDensity, exactDuration, p.plan],
  );

  // Deficit disables the render CTA (Task 5 item B) — buildReceipt already computed
  // the exact "Hero credits ไม่พอ" line above; reuse that decision instead of
  // re-deriving a second insufficiency check that could drift from it.
  const disclosedLines = CREDITS_LIVE_CLIENT ? model.lines : model.lines.filter((line) =>
    ["minutes", "ai", "allowance-insufficient", "avatar", "avatar-cost", "duration-over-plan"].includes(line.key));
  const insufficientCredits = disclosedLines.some((l) => l.key === "insufficient" || l.key === "allowance-insufficient");

  if (!open) return null;
  const avatarProblem = avatarSetupProblem(p);
  const insertWindows = Object.entries(p.styleCommunityWindowOverrides ?? {})
    .filter(([, entry]) => motionCopyIsCatalogSample(entry.motionTemplate))
    .map(([index]) => Number(index) + 1);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: "rgba(6,6,12,.62)" }}
      onClick={() => { if (!submitting) onCancel(); }}
    >
      <GlassPanel
        className="flex max-h-full w-[440px] max-w-full flex-col overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="สรุปก่อนเรนเดอร์"
      >
        <div className="px-5 pb-1 pt-4"><GroupLabel>สรุปก่อนเรนเดอร์</GroupLabel></div>

        <div className="flex flex-col gap-2 px-5 pb-4 pt-2">
          {avatarProblem && (
            <p role="alert" className="text-sm" style={{ color: color.warning }}>{avatarProblem}</p>
          )}
          {insertWindows.length > 0 && (
            <p className="text-xs leading-relaxed" style={{ color: color.textSecondary }}>
              {p.motionThemeId ? "ใช้ธีมโมชันทั้งคลิป · " : ""}ใส่การ์ดช่วงที่ {insertWindows.slice(0, 3).join(", ")}
              {insertWindows.length > 3 ? ` และอีก ${insertWindows.length - 3} ช่วง` : ""} หากไม่มีคำพูดจะข้ามการ์ด
            </p>
          )}
          {regeneration && (
            <p className="text-xs leading-relaxed" style={{ color: color.textSecondary }}>
              การสร้างใหม่จะสร้างเสียงและวิดีโออีกชุด ใช้โควตาสร้างคลิปอีกครั้ง และอาจมีค่าบริการเสียง/อวตารจากผู้ให้บริการตามบัญชีและคีย์ที่เลือก
              ระบบยังระบุยอดค่าบริการภายนอกล่วงหน้าไม่ได้ โปรดตรวจอัตราในบัญชีผู้ให้บริการก่อนยืนยัน
            </p>
          )}
          {[
            ...disclosedLines.filter((l) => l.key === "credits" || l.key === "insufficient"),
            ...disclosedLines.filter((l) => l.key !== "credits" && l.key !== "insufficient"),
          ].map((l) => (
            <div
              key={l.key}
              className={`flex items-start gap-2 ${l.kind === "info" ? "" : "rounded-xl px-3 py-2.5"}`}
              role={l.kind === "warn" ? "alert" : l.kind === "success" ? "status" : undefined}
              style={{
                fontSize: l.kind === "info" ? 12.5 : 13,
                lineHeight: 1.6,
                fontFamily: font.body,
                fontWeight: l.kind === "info" ? 400 : 600,
                color: l.kind === "warn"
                  ? color.warning
                  : l.kind === "success"
                    ? color.success
                    : color.textSecondary,
                background: l.kind === "warn"
                  ? "rgba(251,191,36,.08)"
                  : l.kind === "success"
                    ? "rgba(52,211,153,.08)"
                    : undefined,
                border: l.kind === "warn"
                  ? "1px solid rgba(251,191,36,.20)"
                  : l.kind === "success"
                    ? "1px solid rgba(52,211,153,.20)"
                    : undefined,
              }}
            >
              {l.kind === "warn" && (
                <AlertTriangle size={14} strokeWidth={1.8} style={{ marginTop: 2, flex: "none" }} />
              )}
              {l.kind === "success" && (
                <CheckCircle2 size={14} strokeWidth={2} style={{ marginTop: 2, flex: "none" }} />
              )}
              <span>{l.text}</span>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 px-5 pb-5">
          <div className="flex gap-2">
            <BtnSecondary
              className="flex-1"
              onClick={onCancel}
              disabled={submitting}
              style={submitting ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
            >
              กลับไปแก้ไข
            </BtnSecondary>
            <BtnPrimary
              className="flex-1"
              onClick={() => onConfirm(model.estMinutes)}
              disabled={submitting || insufficientCredits || !!avatarProblem}
              title={avatarProblem ?? (insufficientCredits ? "เครดิตไม่พอ — เติมเครดิตก่อนเริ่มเรนเดอร์" : undefined)}
              style={submitting
                ? { opacity: 0.6, cursor: "wait" }
                : insufficientCredits || avatarProblem
                  ? { opacity: 0.5, cursor: "not-allowed" }
                  : undefined}
            >
              {submitting ? "กำลังส่งงาน…" : "เริ่มเรนเดอร์"}
            </BtnPrimary>
          </div>
          {insufficientCredits && (
            <a
              href="/pricing?from=editor"
              className="flex min-h-11 items-center justify-center rounded-lg text-center focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{
                fontSize: 12.5, fontWeight: 500, color: color.primary300,
                background: color.selectedBg, border: `1px solid ${color.selectedBorder}`,
                padding: "10px 16px",
              }}
            >
              {p.starterAiImageAllowance?.eligible ? "ดูแผนรายเดือน" : "เติมเครดิต"}
            </a>
          )}
        </div>
      </GlassPanel>
    </div>
  );
}
