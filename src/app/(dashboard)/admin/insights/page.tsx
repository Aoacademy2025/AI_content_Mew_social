"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Database,
  Gauge,
  HelpCircle,
  Layers,
  Loader2,
  Radio,
  Sparkles,
  TimerReset,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { INSIGHTS_RANGE_DAYS, insightsRangeHref, readInsightsRange } from "@/lib/insights-range";

type FunnelRow = { key: string; label: string; count: number; conversionPct: number; dropOffPct: number; previousCount: number };
type StepRow = { step: string; label: string; started: number; done: number; error: number; skipped: number; notFinished: number; p50Ms: number | null; p95Ms: number | null; successPct: number };
type ErrorRow = { count: number; label: string; stepLabel: string; lastSeen: string };
type NoiseRow = ErrorRow & { reason?: string };
type VitalRow = { metric: "LCP" | "INP" | "CLS" | string; p75: number | null; count: number };
type CountRow = { label: string; count: number };

type InsightSummary = {
  totals: {
    sessions: number; users: number; editorSessions: number; editorOpens: number; pipelineJobs: number;
    pipelineStarts: number; events: number; errors: number; byokErrorCount: number; quotaErrorCount: number; rawErrors: number;
    noiseEvents: number; frontendErrors: number; serverErrors: number; renderSuccessPct: number;
    videoCompletionPct: number; renderTaskSuccessPct: number; healthScore: number;
    funnelMode: "run" | "event" | "session" | "job"; funnelRuns: number;
    videoJobs: { total: number; settled: number; inFlight: number; completed: number; processing: number; failed: number; pending: number; canceled: number; outputReady: number; statusStuckWithOutput: number; processingWithoutOutput: number; completionPct: number; outputReadyPct: number };
  };
  funnel: FunnelRow[];
  steps: StepRow[];
  errors: ErrorRow[];
  byokErrors: ErrorRow[];
  noise: NoiseRow[];
  vitals: VitalRow[];
  vitalsMeasurementVersion: string;
  broll: {
    p95Ms: number | null; runs: number; requests: number; successPct: number;
    searchP95Ms: number | null; rankingP95Ms: number | null; downloadP95Ms: number | null; normalizeP95Ms: number | null;
    cacheHitPct: number; cacheHitCount: number; downloadedCount: number; downloadFailPct: number; downloadFailCount: number;
    servedClipAvg: number | null; searchQueriesAvg: number | null; selectedPexelsCount: number; selectedPixabayCount: number;
    normalizeRanCount: number; normalizeSkippedCount: number; normalizeFailedCount: number;
    profileFallbackUsedCount: number; forcedFallbackCount: number; noCandidateKeywords: number;
  };
  playback: {
    sessions: number; errors: number; firstFrameP50Ms: number | null; firstFrameP95Ms: number | null; canPlayP95Ms: number | null;
    firstFrames: number; waitingEvents: number; stalledEvents: number; bufferingSessionPct: number; pages: CountRow[]; routes: CountRow[];
  };
  staleProcessing: { total: number; completeCandidates: number; failCandidates: number; existingOutput: number; oldestAgeMinutes: number | null };
  telemetry: { truncated: boolean; readRows: number; cap: number };
  recommendations: string[];
};

type ActivationData = {
  signups: number; internalTeam: number; hasGeminiKey: number; hasStockKey: number;
  managed?: boolean;
  openedEditor: number; startedPipeline: number; completedFirstVideo: number; repeatCreators: number;
  windowSignups?: number;
  windowCompletedUsers: number; prevWindowCompletedUsers: number;
};

type RenderStats = {
  total: number; done: number; failed: number; running: number; queued: number; cancelled: number;
  web: number; mcp: number; successPct: number; p50Ms: number | null; p95Ms: number | null; burnTotal: number; burnDone: number;
};

type JobOutcomes = {
  total: number; done: number; failed: number; processing: number; waitingProvider?: number; queued: number; canceled: number;
  systemFailed: number; unclassifiedSystemFailed?: number; byokFailed: number; quotaFailed: number; noiseFailed: number;
  failedByStage: Array<{ stage: string; stageLabel: string; kind: "system" | "byok" | "quota" | "noise"; count: number; sample: string }>;
};

type CohortFunnelData = {
  windowDays: number;
  windowSignups: number;
  windowActivated: number;
  windowActivationPct: number;
  windowSteps: Array<{
    key: string;
    label: string;
    count: number;
    conversionPct: number;
    fromSignupPct: number;
    dropOffPct: number;
    actionHint: string;
  }>;
  ttfv: {
    window: { sampleSize: number; p50Minutes: number | null; p90Minutes: number | null; within24hPct: number | null };
    trailing30d: { sampleSize: number; p50Minutes: number | null; p90Minutes: number | null; within24hPct: number | null };
  };
  weeklyCohorts: Array<{
    key: string;
    label: string;
    signups: number;
    engaged: number;
    activated: number;
    activationPct: number;
    repeatCreators: number;
    converted: number;
    conversionPct: number;
  }>;
};

type FeatureMatrixData = {
  denominators: { activePayingUsers: number; activeFreeTrialUsers: number };
  rows: Array<{
    key: string;
    label: string;
    description: string;
    payingUsers: number;
    payingPct: number;
    freeTrialUsers: number;
    freeTrialPct: number;
    totalRuns: number;
    signal: string;
  }>;
  imageSurfaces: Array<{ surface: string; label: string; completedJobs: number; users: number }>;
  voiceMix: Array<{ model: string; label: string; count: number }>;
  customVoiceUsers: number;
};

type AiQualityData = {
  firstPassVisual: {
    exported: number;
    rejected: number;
    acceptancePct: number | null;
    byStylePack: Array<{ packId: string; exported: number; rejected: number; acceptancePct: number | null }>;
  };
  sceneRerolls: {
    created: number;
    applied: number;
    applyRatePct: number | null;
    distinctJobs: number;
  };
  renderToExport: {
    renderDone: number;
    burnDone: number;
    burnFailed: number;
    burnP50Ms: number | null;
    burnP95Ms: number | null;
    ratioPct: number | null;
  };
  aiJobsLatency: {
    image: {
      total: number; completed: number; failed: number; successPct: number | null;
      queueDelayP50Ms: number | null; queueDelayP95Ms: number | null;
      execP50Ms: number | null; execP95Ms: number | null;
    };
    voice: {
      total: number; completed: number; failed: number; successPct: number | null;
      queueDelayP50Ms: number | null; queueDelayP95Ms: number | null;
      execP50Ms: number | null; execP95Ms: number | null;
    };
  };
};

type ManagedStockData = {
  flagOn: boolean;
  searches: number;
  cacheHits: number;
  jobs: number;
  byProvider: Array<{ provider: string; queries: number; cacheHits: number }>;
  throttles: Array<{ provider: string; scope: string; count: number }>;
  throttleTotal: number;
  pexelsMonth: {
    periodKey: string | null; used: number; ceiling: number; usedPct: number;
    exhausted: boolean; resetAt: string | null;
  };
  pixabayMonth: { used: number };
};

type McpUsageData = {
  tokens: {
    active: number;
    customerActive: number;
    total: number;
    customerUsersEverUsed: number;
  };
  calls: {
    total: number;
    customerCalls: number;
    internalCalls: number;
    activeCustomerUsers: number;
    okCalls: number;
    notReadyPolls: number;
    realErrorCalls: number;
    deniedCalls: number;
    realSuccessPct: number | null;
  };
  quoteJobs: {
    total: number;
    done: number;
    failed: number;
    canceled: number;
    inFlight: number;
  };
  topTools: Array<{
    toolName: string;
    calls: number;
    customerCalls: number;
    realErrors: number;
    notReadyPolls: number;
    customerUsers: number;
  }>;
  topClients: Array<{
    family: string;
    calls: number;
    customerCalls: number;
  }>;
};

type InsightsResponse = {
  range: { days: number; since: string; until: string };
  cohortFunnel?: CohortFunnelData;
  featureMatrix?: FeatureMatrixData;
  aiQuality?: AiQualityData;
  activation?: ActivationData;
  renderStats?: RenderStats;
  jobOutcomes?: JobOutcomes;
  managedStock?: ManagedStockData;
  mcpUsage?: McpUsageData;
  current: InsightSummary;
  previous: InsightSummary;
};

type ReconcileApplyResponse = { error?: string; applied?: { completed?: number; failed?: number; skipped?: number } | null };

const metricHelp: Record<string, string> = {
  "Cohort Activation": "วัดเฉพาะผู้สมัครใหม่ในช่วงเวลาที่เลือก (ตัดบัญชีทีมงานและแอดมินออก) ว่าเดินทางไปถึงขั้นส่งออกคลิปแรกสำเร็จกี่เปอร์เซ็นต์",
  "TTFV": "Time-to-First-Export คือเวลาตั้งแต่วินาทีที่สมัครสมาชิกจนส่งออกวิดีโอแรกสำเร็จ ยิ่งสั้น โอกาสแปลงเป็นลูกค้าแผนปกติยิ่งสูง",
  "Feature Matrix": "เทียบสัดส่วนการใช้งานฟีเจอร์หลักระหว่างกลุ่มสมาชิกแผนชำระเงินที่ยังมีสิทธิ์ กับกลุ่มทดลอง/ฟรีที่เข้ามาใช้งานในช่วงนี้ เพื่อหาฟีเจอร์ที่ช่วยรักษาลูกค้า",
  "First-Pass Visual": "สัดส่วนคลิปที่ผู้ใช้ส่งออกทันทีโดยไม่ต้องกดโละภาพ B-roll ที่ AI เลือกให้ในรอบแรก แยกตาม Style Pack",
  "Health Score": "คะแนนสุขภาพระบบ 0–100 คิดจากข้อผิดพลาดของระบบเรา + เวลาเรนเดอร์ p95 (รวม RenderJob worker) + อัตราสร้างวิดีโอสำเร็จ + งานค้าง",
  "Error telemetry": "เหตุการณ์ error จาก telemetry ฝั่ง client+server (ตัด noise/คีย์ลูกค้า/quota ออกแล้ว) ส่วนจำนวนบั๊กที่เชื่อถือได้ฝั่งเซิร์ฟเวอร์ดูที่แผง VideoJob",
  "Job outcomes": "ผลลัพธ์จากตาราง VideoJob ฝั่งเซิร์ฟเวอร์ แยกบั๊กระบบออกจากคีย์ลูกค้า (BYOK) และการชนเพดานโควตาแผน",
  "Drop-off": "เปอร์เซ็นต์งานหรือผู้ใช้ที่หลุดก่อนถึงขั้นถัดไป",
  "Session funnel": "เส้นทางงานสร้างวิดีโอจาก VideoJob ฝั่งเซิร์ฟเวอร์ตามระดับความคืบหน้า ตัดบัญชีทีมงานออกแล้ว",
  "p50": "ค่ากลาง: ครึ่งหนึ่งของงานเร็วกว่าเวลานี้",
  "p95": "เคสช้าเกือบสุด: 95% ของงานเร็วกว่าเวลานี้ ใช้จับคอขวดและ Cold Start",
  "LCP": "เวลาที่เนื้อหาหลักขึ้นจอ (ควร ≤ 2.5 วินาที)",
  "INP": "ความหน่วงเมื่อคลิกหรือพิมพ์ (ควร ≤ 200 ms)",
  "CLS": "การขยับตัวของหน้าจอขณะโหลด (ควร ≤ 0.1)",
  "First frame": "เวลาตั้งแต่กดเล่นจนภาพเฟรมแรกของวิดีโอปรากฏ",
  "Buffering sessions": "สัดส่วนการเล่นวิดีโอที่เกิดอาการรอโหลดระหว่างดู",
  "Video completed": "เปอร์เซ็นต์งานสร้างวิดีโอที่ทำสำเร็จ นับจาก VideoJob (type=create): done หารด้วย งานที่จบแล้ว ในช่วงนี้ (done + failed + canceled) — งานที่ยังทำอยู่ไม่ถูกนับทั้งเศษและส่วน",
};

function InfoTip({ label }: { label: keyof typeof metricHelp | string }) {
  const text = metricHelp[label] ?? label;
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label={text}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition hover:bg-white/10 hover:text-[var(--ui-text-primary)] focus:outline-none focus:ring-2 focus:ring-violet-400/50"
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      <span className="pointer-events-none absolute left-1/2 top-6 z-30 hidden w-64 -translate-x-1/2 rounded-lg border border-[var(--ui-card-border)] bg-slate-950 px-3 py-2 text-left text-xs leading-relaxed text-slate-200 shadow-xl group-hover:block group-focus-within:block">
        {text}
      </span>
    </span>
  );
}

function formatNumber(value: number | null | undefined, digits = 0) {
  if (value == null || !Number.isFinite(value)) return "-";
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: digits }).format(value);
}

function pctOf(value: number, total: number) {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

function formatMs(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "-";
  if (value < 1000) return `${Math.round(value)} ms`;
  const sec = value / 1000;
  if (sec < 90) return `${sec.toFixed(sec < 10 ? 1 : 0)} วิ`;
  return `${Math.round(sec / 60)} นาที`;
}

function formatMinutes(minutes: number | null | undefined) {
  if (minutes == null || !Number.isFinite(minutes)) return "รอข้อมูล";
  if (minutes < 1) return `${Math.max(1, Math.round(minutes * 60))} วิ`;
  if (minutes < 60) return `${formatNumber(minutes, minutes < 10 ? 1 : 0)} นาที`;
  const hours = minutes / 60;
  if (hours < 48) return `${formatNumber(hours, 1)} ชม.`;
  return `${formatNumber(hours / 24, 1)} วัน`;
}

function statusTone(score: number) {
  if (score >= 80) return "text-emerald-300 bg-emerald-500/12 border-emerald-400/20";
  if (score >= 60) return "text-amber-300 bg-amber-500/12 border-amber-400/20";
  return "text-rose-300 bg-rose-500/12 border-rose-400/20";
}

function MetricTile({
  label,
  value,
  helper,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  helper: string;
  icon: React.ElementType;
  tone: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text-secondary)]">
            {label}
            {metricHelp[label] && <InfoTip label={label} />}
          </div>
          <div className="mt-2 text-3xl font-semibold tracking-normal text-[var(--ui-text-primary)]">{value}</div>
        </div>
        <div className={cn("flex h-10 w-10 items-center justify-center rounded-lg border", tone)}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-[var(--ui-text-muted)]">{helper}</p>
    </div>
  );
}

function VitalPill({ vital }: { vital: VitalRow }) {
  const metric = vital.metric.toUpperCase();
  const value = metric === "CLS" ? (vital.p75 == null ? "-" : Number(vital.p75).toFixed(3)) : formatMs(vital.p75);
  const good = metric === "LCP" ? (vital.p75 ?? Infinity) <= 2500 : metric === "INP" ? (vital.p75 ?? Infinity) <= 200 : metric === "CLS" ? (vital.p75 ?? Infinity) <= 0.1 : false;
  const label = vital.count === 0 ? "รอข้อมูล" : good ? "ดี" : "ต้องดู";
  return (
    <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ui-text-primary)]">
          {metric}
          <InfoTip label={metric} />
        </div>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", good ? "bg-emerald-500/12 text-emerald-300" : "bg-amber-500/12 text-amber-300")}>
          {label}
        </span>
      </div>
      <div className="mt-3 text-2xl font-semibold text-[var(--ui-text-primary)]">{value}</div>
      <div className="mt-1 flex items-center gap-1 text-xs text-[var(--ui-text-muted)]">p75 · {formatNumber(vital.count)} ครั้ง</div>
    </div>
  );
}

const THROTTLE_SCOPE_LABELS: Record<string, string> = {
  rate: "rate limit (ชม./นาที)",
  month: "โควตารายเดือน",
};

function ManagedStockPanel({ data }: { data: ManagedStockData }) {
  const { pexelsMonth } = data;
  const pctTone = pexelsMonth.exhausted
    ? "text-rose-300"
    : pexelsMonth.usedPct >= 75
      ? "text-amber-300"
      : "text-emerald-300";
  const resetLabel = pexelsMonth.resetAt
    ? new Date(pexelsMonth.resetAt).toLocaleDateString("th-TH", { day: "numeric", month: "short" })
    : "-";
  return (
    <Panel>
      <h3 className="flex items-center gap-2 text-lg font-semibold text-[var(--ui-text-primary)]">
        <Database className="h-5 w-5 text-violet-300" /> Managed Stock (คลังระบบ)
      </h3>
      <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
        คีย์ Pexels/Pixabay ของทีม — ใช้กับทุกบัญชีที่ไม่ได้ใส่ key ของตัวเอง
        {data.flagOn ? "" : " · MANAGED_STOCK ปิดอยู่"}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
          <div className="text-xs text-[var(--ui-text-muted)]">ค้นหาในช่วงนี้</div>
          <div className="mt-1 text-2xl font-semibold text-[var(--ui-text-primary)]">{formatNumber(data.searches)}</div>
          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">cache hit {formatNumber(data.cacheHits)} · {formatNumber(data.jobs)} งาน</div>
        </div>
        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
          <div className="text-xs text-[var(--ui-text-muted)]">Pexels เดือนนี้</div>
          <div className={cn("mt-1 text-2xl font-semibold", pctTone)}>{formatNumber(pexelsMonth.usedPct, 1)}%</div>
          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
            {formatNumber(pexelsMonth.used)}/{formatNumber(pexelsMonth.ceiling)} · รีเซ็ต {resetLabel}
          </div>
        </div>
      </div>
      <div className="mt-3 rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3 text-sm text-[var(--ui-text-secondary)]">
        {data.byProvider.length === 0
          ? "ยังไม่มีการค้นหาผ่านคีย์ระบบในช่วงนี้"
          : data.byProvider.map((row) => (
              <span key={row.provider} className="mr-3 inline-block">
                <span className="font-semibold text-violet-300">{row.provider}</span> {formatNumber(row.queries)} · cache {formatNumber(row.cacheHits)}
              </span>
            ))}
      </div>
      <div
        className={cn(
          "mt-2 rounded-lg border p-3 text-sm",
          data.throttleTotal > 0
            ? "border-rose-400/25 bg-rose-500/10 text-rose-200"
            : "border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] text-[var(--ui-text-secondary)]",
        )}
      >
        {data.throttleTotal === 0
          ? "Throttle: ไม่มี — โควตายังพอ"
          : (
              <>
                Throttle {formatNumber(data.throttleTotal)} ครั้ง —{" "}
                {data.throttles.map((row) => (
                  <span key={`${row.provider}:${row.scope}`} className="mr-2 inline-block">
                    {row.provider}/{THROTTLE_SCOPE_LABELS[row.scope] ?? row.scope} {formatNumber(row.count)}
                  </span>
                ))}
              </>
            )}
      </div>
      <div className="mt-2 text-[11px] text-[var(--ui-text-muted)]">
        Pixabay เดือนนี้ {formatNumber(data.pixabayMonth.used)} ครั้ง (ไม่มีเพดานรายเดือน) · ปรับเพดาน Pexels ที่ env MANAGED_STOCK_PEXELS_PER_MONTH
      </div>
    </Panel>
  );
}

/**
 * Sanitized MCP product & pipeline health (HERO-93, ADR 0062: zero money figures).
 * Separates transient `not_ready` poll traffic from actionable tool failures and
 * splits external customer usage from @aoacademy / ADMIN internal traffic.
 */
function McpUsagePanel({ data }: { data: McpUsageData }) {
  const { tokens, calls, quoteJobs, topTools, topClients } = data;
  const successTone =
    calls.realSuccessPct == null
      ? "text-slate-300"
      : calls.realSuccessPct >= 95
        ? "text-emerald-300"
        : calls.realSuccessPct >= 80
          ? "text-amber-300"
          : "text-rose-300";
  return (
    <Panel>
      <h3 className="flex items-center gap-2 text-lg font-semibold text-[var(--ui-text-primary)]">
        <Activity className="h-5 w-5 text-violet-300" /> MCP Usage &amp; Health
      </h3>
      <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
        การใช้งานผ่านไคลเอนต์ AI (ไม่รวมบัญชีทีมงาน/แอดมินในยอดลูกค้า) · แยก poll รอสถานะออกจาก error จริง
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
          <div className="text-xs text-[var(--ui-text-muted)]">การเรียก MCP ลูกค้า</div>
          <div className="mt-1 text-2xl font-semibold text-[var(--ui-text-primary)]">{formatNumber(calls.customerCalls)}</div>
          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
            รวม {formatNumber(calls.total)} · ทีมงาน {formatNumber(calls.internalCalls)} · ลูกค้า {formatNumber(calls.activeCustomerUsers)} คน
          </div>
        </div>
        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
          <div className="text-xs text-[var(--ui-text-muted)]">อัตราสำเร็จจริง (ตัด not_ready)</div>
          <div className={cn("mt-1 text-2xl font-semibold", successTone)}>
            {calls.realSuccessPct == null ? "รอข้อมูล" : `${formatNumber(calls.realSuccessPct, 1)}%`}
          </div>
          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
            ok {formatNumber(calls.okCalls)} · error จริง {formatNumber(calls.realErrorCalls)} · denied {formatNumber(calls.deniedCalls)}
          </div>
        </div>
        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
          <div className="text-xs text-[var(--ui-text-muted)]">โทเคน MCP ที่ใช้งานอยู่</div>
          <div className="mt-1 text-lg font-semibold text-[var(--ui-text-primary)]">
            {formatNumber(tokens.customerActive)}{" "}
            <span className="text-xs font-normal text-[var(--ui-text-muted)]">(รวม {formatNumber(tokens.active)}/{formatNumber(tokens.total)})</span>
          </div>
          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">ลูกค้าเคยใช้โทเคน {formatNumber(tokens.customerUsersEverUsed)} คน</div>
        </div>
        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
          <div className="text-xs text-[var(--ui-text-muted)]">งานวิดีโอ MCP ลูกค้า</div>
          <div className="mt-1 text-lg font-semibold text-[var(--ui-text-primary)]">
            {formatNumber(quoteJobs.done)}
            <span className="text-sm font-normal text-[var(--ui-text-muted)]">/{formatNumber(quoteJobs.total)}</span>
          </div>
          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
            กำลังทำ {formatNumber(quoteJobs.inFlight)} · พัง {formatNumber(quoteJobs.failed)} · ยกเลิก {formatNumber(quoteJobs.canceled)}
          </div>
        </div>
      </div>
      <div
        className={cn(
          "mt-3 rounded-lg border p-3 text-sm",
          calls.realErrorCalls > 0
            ? "border-amber-400/25 bg-amber-500/10 text-amber-200"
            : "border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] text-[var(--ui-text-secondary)]",
        )}
      >
        Poll รอสถานะ (<code className="text-xs">not_ready</code>): <span className="font-semibold">{formatNumber(calls.notReadyPolls)}</span> ครั้ง · Error จริง: <span className="font-semibold">{formatNumber(calls.realErrorCalls)}</span> ครั้ง
      </div>
      <div className="mt-2 rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3 text-sm text-[var(--ui-text-secondary)]">
        {topTools.length === 0
          ? "ยังไม่มีการเรียกใช้ MCP ในช่วงนี้"
          : topTools.map((row) => (
              <span key={row.toolName} className="mr-3 inline-block">
                <span className="font-semibold text-violet-300">{row.toolName}</span>{" "}
                {formatNumber(row.calls)} (ลูกค้า {formatNumber(row.customerCalls)} · {formatNumber(row.customerUsers)} คน
                {row.realErrors > 0 ? ` · err ${formatNumber(row.realErrors)}` : ""}
                {row.notReadyPolls > 0 ? ` · รอ ${formatNumber(row.notReadyPolls)}` : ""})
              </span>
            ))}
      </div>
      <div className="mt-2 text-[11px] text-[var(--ui-text-muted)]">
        ไคลเอนต์ยอดนิยม:{" "}
        {topClients.length === 0
          ? "ยังไม่มีข้อมูลในช่วงนี้"
          : topClients
              .map((client) => `${client.family} ${formatNumber(client.calls)} (ลูกค้า ${formatNumber(client.customerCalls)})`)
              .join(" · ")}
      </div>
    </Panel>
  );
}

function Panel({ children, className, id }: { children: React.ReactNode; className?: string; id?: string }) {
  return (
    <div id={id} className={cn("rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4 sm:p-5", className)}>
      {children}
    </div>
  );
}

export default function AdminInsightsPage() {
  return (
    <Suspense fallback={null}>
      <AdminInsightsContent />
    </Suspense>
  );
}

function AdminInsightsContent() {
  const searchParams = useSearchParams();
  const days = readInsightsRange(searchParams);
  const [data, setData] = useState<InsightsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [reconcileMessage, setReconcileMessage] = useState<string | null>(null);
  const [devOpen, setDevOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/admin/insights?days=${days}`, { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "โหลดข้อมูลไม่ได้");
        return body as InsightsResponse;
      })
      .then((body) => {
        if (!cancelled) setData(body);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days, refreshNonce]);

  const current = data?.current;
  const previous = data?.previous;
  const cohortFunnel = data?.cohortFunnel;
  const featureMatrix = data?.featureMatrix;
  const aiQuality = data?.aiQuality;
  const activation = data?.activation;
  const jobOutcomes = data?.jobOutcomes;
  const renderStats = data?.renderStats;

  const hasData = !!current && (
    current.totals.events > 0
    || current.totals.videoJobs.total > 0
    || (cohortFunnel?.windowSignups ?? 0) > 0
  );

  const worstJobDrop = useMemo(
    () => (current ? current.funnel.slice(1).sort((a, b) => b.dropOffPct - a.dropOffPct)[0] ?? null : null),
    [current],
  );

  const steepestCohortDrop = useMemo(() => {
    if (!cohortFunnel || cohortFunnel.windowSignups <= 0) return null;
    return cohortFunnel.windowSteps
      .slice(1, 5)
      .sort((a, b) => b.dropOffPct - a.dropOffPct)[0] ?? null;
  }, [cohortFunnel]);

  async function applyProcessingReconcile() {
    setReconcileBusy(true);
    setReconcileMessage(null);
    try {
      const res = await fetch("/api/admin/videos/reconcile-processing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun: false,
          staleAfterMinutes: 20,
          failAfterHours: 24,
          failMissingOutput: false,
          limit: 100,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as ReconcileApplyResponse;
      if (!res.ok) throw new Error(body.error ?? "reconcile ไม่สำเร็จ");
      setReconcileMessage(
        `แก้สถานะแล้ว ${formatNumber(body.applied?.completed ?? 0)} งาน · ข้าม ${formatNumber(body.applied?.skipped ?? 0)} งาน`,
      );
      setRefreshNonce((v) => v + 1);
    } catch (err) {
      setReconcileMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setReconcileBusy(false);
    }
  }

  const activeTtfv =
    cohortFunnel && cohortFunnel.ttfv.window.sampleSize > 0
      ? { ...cohortFunnel.ttfv.window, scopeLabel: `จากผู้สมัครใหม่ใน ${days === 1 ? "24 ชม." : `${days} วัน`} (${formatNumber(cohortFunnel.ttfv.window.sampleSize)} คน)` }
      : cohortFunnel
        ? { ...cohortFunnel.ttfv.trailing30d, scopeLabel: `ค่าอ้างอิง 30 วันล่าสุด (${formatNumber(cohortFunnel.ttfv.trailing30d.sampleSize)} คน)` }
        : null;

  return (
    <main
      className="min-h-screen px-4 py-5 text-[var(--ui-text-primary)] sm:px-6 lg:px-8"
      style={{ fontFamily: "'Kanit', 'Noto Sans Thai', sans-serif" }}
    >
      <div className="mx-auto max-w-7xl space-y-6">
        {/* ── Header + single global time control (ADR 0062: Product & Pipeline Health only) ── */}
        <header className="flex flex-col gap-4 border-b border-[var(--ui-card-border)] pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold"
                style={{
                  borderColor: "rgba(139, 92, 246, 0.35)",
                  background: "rgba(139, 92, 246, 0.12)",
                  color: "#C4B5FD",
                }}
              >
                <Activity className="h-3.5 w-3.5" /> Product Funnel &amp; AI Pipeline Health
              </span>
              <Link
                href="/admin"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--ui-card-border)] bg-[var(--ui-surface-bg)] px-3 py-1 text-xs text-[var(--ui-text-secondary)] transition hover:border-white/20 hover:text-[var(--ui-text-primary)]"
              >
                ดู North Star &amp; งานด่วนเช้านี้ <ArrowUpRight className="h-3 w-3" />
              </Link>
              <Link
                href="/admin/revenue"
                className="inline-flex items-center gap-1 rounded-full border border-[var(--ui-card-border)] bg-[var(--ui-surface-bg)] px-3 py-1 text-xs text-[var(--ui-text-secondary)] transition hover:border-white/20 hover:text-[var(--ui-text-primary)]"
              >
                ศูนย์บัญชาการการเงิน <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
            <h1 className="text-2xl font-semibold leading-[1.35] tracking-normal text-[var(--ui-text-primary)] sm:text-3xl">
              ตัวชี้วัดการใช้งานผลิตภัณฑ์และคุณภาพระบบ AI
            </h1>
            <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-[var(--ui-text-secondary)]">
              ตอบ 3 คำถามหลักของทีม Product &amp; Engineering: ผู้สมัครใหม่ติดขัดขั้นไหนก่อนส่งออกคลิปแรก · ฟีเจอร์ใดทำให้สมาชิกอยู่ต่อ · และคิวเรนเดอร์หรือ AI มีคอขวดตรงไหน
            </p>
          </div>
          <div className="inline-flex w-full rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-1 sm:w-auto">
            {INSIGHTS_RANGE_DAYS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() =>
                  window.history.pushState(null, "", insightsRangeHref(window.location.pathname, searchParams, option))
                }
                className={cn(
                  "flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition sm:flex-none",
                  days === option
                    ? "bg-white text-slate-950 shadow-sm"
                    : "text-[var(--ui-text-secondary)] hover:bg-white/10 hover:text-[var(--ui-text-primary)]",
                )}
              >
                {option === 1 ? "24 ชม." : `${option} วัน`}
              </button>
            ))}
          </div>
        </header>

        {loading && (
          <div className="flex h-72 items-center justify-center rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)]">
            <Loader2 className="h-6 w-6 animate-spin" style={{ color: "#8B5CF6" }} />
          </div>
        )}
        {!loading && error && (
          <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4 text-sm text-rose-200">{error}</div>
        )}

        {!loading && !error && current && (
          <>
            {!hasData && (
              <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-4 text-sm text-amber-100">
                ยังไม่มีกิจกรรมใหม่ในช่วงเวลานี้ — ลองสลับดูมุมมอง 7 วัน หรือ 30 วันด้านบนเพื่อเปรียบเทียบแนวโน้ม
              </div>
            )}

            {/* Safety cap honesty banner */}
            {(current.telemetry.truncated || previous?.telemetry.truncated) && (
              <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm leading-relaxed text-amber-100">
                ⚠️ ช่วงนี้มี telemetry มากเกินเพดานความปลอดภัย {formatNumber(current.telemetry.cap)} แถว (อ่านมา {formatNumber(current.telemetry.readRows)} แถว)
                — ตัวเลข &ldquo;ทั้งหมดในช่วงนี้&rdquo; (sessions / users / events) ยังนับจากทั้งช่วงจริง แต่แผงที่คิดจากรายแถวเป็นตัวอย่างล่าสุดของช่วงนี้
              </div>
            )}

            {/* ── ZONE 1: Cohort Activation & Time-to-First-Export (TTFV) ─────────── */}
            {cohortFunnel && (
              <section id="funnel" className="space-y-4">
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--ui-text-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        Cohort Activation ({days === 1 ? "24 ชม." : `${days} วัน`})
                        <InfoTip label="Cohort Activation" />
                      </span>
                      <Users className="h-4 w-4 text-violet-300" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-[var(--ui-text-primary)]">
                        {cohortFunnel.windowSignups > 0 ? `${cohortFunnel.windowActivationPct}%` : "0 คน"}
                      </span>
                      <span className="text-sm text-[var(--ui-text-secondary)]">
                        ({formatNumber(cohortFunnel.windowActivated)}/{formatNumber(cohortFunnel.windowSignups)} คนได้คลิปส่งออกแรก)
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-[var(--ui-text-muted)]">
                      {steepestCohortDrop
                        ? `จุดหลุดหลัก: ${steepestCohortDrop.label} (หลุด ${steepestCohortDrop.dropOffPct}%)`
                        : "รอผู้สมัครใหม่สะสมในช่วงเวลานี้"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--ui-text-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        Time-to-First-Export (TTFV)
                        <InfoTip label="TTFV" />
                      </span>
                      <Clock className="h-4 w-4 text-emerald-300" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-[var(--ui-text-primary)]">
                        {formatMinutes(activeTtfv?.p50Minutes)}
                      </span>
                      <span className="text-xs text-[var(--ui-text-secondary)]">
                        p50 · ช้าสุด p90 {formatMinutes(activeTtfv?.p90Minutes)}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-[var(--ui-text-muted)]">
                      {activeTtfv?.within24hPct != null
                        ? `${activeTtfv.within24hPct}% ได้คลิปแรกภายใน 24 ชม. · ${activeTtfv.scopeLabel}`
                        : "ยังไม่มีผู้สมัครใหม่ที่ส่งออกคลิปสำเร็จในช่วงอ้างอิง"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--ui-text-secondary)]">
                      <span>สัญญาณชนเพดานโควตาแผน</span>
                      <Sparkles className="h-4 w-4 text-amber-300" />
                    </div>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="text-3xl font-semibold text-[var(--ui-text-primary)]">
                        {formatNumber((jobOutcomes?.quotaFailed ?? 0) + current.totals.quotaErrorCount)}
                      </span>
                      <span className="text-sm text-[var(--ui-text-secondary)]">ครั้งในช่วงนี้</span>
                    </div>
                    <p className="mt-2 text-xs text-[var(--ui-text-muted)]">
                      งาน VideoJob ชนเพดาน {formatNumber(jobOutcomes?.quotaFailed ?? 0)} ครั้ง — สัญญาณผู้ใช้ต้องการอัปเกรด ไม่ใช่บั๊กระบบ
                    </p>
                  </div>
                </div>

                <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
                  <Panel>
                    <div className="mb-4 flex items-start justify-between gap-3">
                      <div>
                        <h2 className="text-lg font-semibold leading-[1.35] text-[var(--ui-text-primary)]">
                          เส้นทางผู้สมัครใหม่ในช่วงนี้ (Window Cohort Funnel)
                        </h2>
                        <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                          ติดตามเฉพาะคนที่สมัครใหม่ใน {days === 1 ? "24 ชม." : `${days} วัน`} ({formatNumber(cohortFunnel.windowSignups)} คน) จนถึงส่งออกคลิปและเปลี่ยนเป็นสมาชิกแผนปกติ
                        </p>
                      </div>
                    </div>
                    <div className="space-y-3">
                      {cohortFunnel.windowSteps.map((step, index) => {
                        const width = cohortFunnel.windowSignups > 0 ? Math.max(6, Math.min(100, step.fromSignupPct)) : 6;
                        const barColor =
                          index === 0
                            ? "bg-slate-200 text-slate-950"
                            : step.dropOffPct > 55
                              ? "bg-rose-400/90 text-slate-950"
                              : step.dropOffPct > 30
                                ? "bg-amber-300 text-slate-950"
                                : "bg-violet-400 text-slate-950";
                        return (
                          <div key={step.key} className="grid gap-2 sm:grid-cols-[190px_1fr_210px] sm:items-center">
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold text-[var(--ui-text-primary)]">
                                {index + 1}. {step.label}
                              </div>
                              <div className="text-xs text-[var(--ui-text-muted)]">
                                {formatNumber(step.count)} คน ({step.fromSignupPct}% ของผู้สมัคร)
                              </div>
                            </div>
                            <div className="h-8 overflow-hidden rounded-lg bg-[var(--ui-surface-bg)] ring-1 ring-[var(--ui-surface-border)]">
                              <div
                                className={cn("flex h-full items-center justify-end rounded-lg px-2.5 text-xs font-semibold transition-all", barColor)}
                                style={{ width: `${width}%` }}
                              >
                                {step.conversionPct}%
                              </div>
                            </div>
                            <div className="text-xs text-[var(--ui-text-secondary)]">
                              {index === 0 ? (
                                <span className="text-[var(--ui-text-muted)]">ฐานเริ่มต้นของช่วงนี้</span>
                              ) : (
                                <>
                                  <span className={cn("font-semibold", step.dropOffPct > 55 ? "text-rose-300" : step.dropOffPct > 30 ? "text-amber-300" : "text-emerald-300")}>
                                    ไปต่อ {step.conversionPct}%
                                  </span>
                                  <span className="text-[var(--ui-text-muted)]"> · {step.actionHint}</span>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {activation && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ui-card-border)] pt-3 text-xs text-[var(--ui-text-muted)]">
                        <span>
                          ฐานสะสมตั้งแต่เปิดระบบ: สมัคร {formatNumber(activation.signups)} คน → ได้คลิปแรก {formatNumber(activation.completedFirstVideo)} คน ({pctOf(activation.completedFirstVideo, activation.signups)}%) → ทำซ้ำ ≥2 คลิป {formatNumber(activation.repeatCreators)} คน
                        </span>
                        {activation.internalTeam > 0 && (
                          <span>ตัดบัญชีทีมงาน/แอดมินออกแล้ว {formatNumber(activation.internalTeam)} บัญชี</span>
                        )}
                      </div>
                    )}
                  </Panel>

                  <Panel>
                    <div className="mb-3">
                      <h2 className="text-lg font-semibold leading-[1.35] text-[var(--ui-text-primary)]">
                        ตารางเปรียบเทียบรุ่นผู้สมัครรายสัปดาห์ (4-Week Cohorts)
                      </h2>
                      <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                        ใช้เช็กว่าการปรับ UX หรือ Onboarding ในแต่ละสัปดาห์ทำให้อัตราได้คลิปแรกดีขึ้นจริงหรือไม่
                      </p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs sm:text-sm">
                        <thead className="border-b border-[var(--ui-card-border)] text-[11px] uppercase text-[var(--ui-text-muted)]">
                          <tr>
                            <th className="py-2.5 pr-2 font-semibold">รุ่นสัปดาห์</th>
                            <th className="py-2.5 px-2 text-right font-semibold">สมัคร</th>
                            <th className="py-2.5 px-2 text-right font-semibold">ได้คลิปแรก</th>
                            <th className="py-2.5 px-2 text-right font-semibold">ทำซ้ำ ≥2</th>
                            <th className="py-2.5 pl-2 text-right font-semibold">สมัครแผน</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--ui-card-border)]">
                          {cohortFunnel.weeklyCohorts.map((row) => (
                            <tr key={row.key} className="text-[var(--ui-text-secondary)]">
                              <td className="py-2.5 pr-2 font-medium text-[var(--ui-text-primary)]">{row.label}</td>
                              <td className="py-2.5 px-2 text-right">{formatNumber(row.signups)}</td>
                              <td className="py-2.5 px-2 text-right">
                                <span className={cn("font-semibold", row.activationPct >= 30 ? "text-emerald-300" : row.activationPct >= 15 ? "text-amber-300" : "text-[var(--ui-text-primary)]")}>
                                  {row.activationPct}%
                                </span>{" "}
                                <span className="text-[11px] text-[var(--ui-text-muted)]">({formatNumber(row.activated)})</span>
                              </td>
                              <td className="py-2.5 px-2 text-right">{formatNumber(row.repeatCreators)}</td>
                              <td className="py-2.5 pl-2 text-right">
                                <span className="font-semibold text-violet-300">{row.conversionPct}%</span>{" "}
                                <span className="text-[11px] text-[var(--ui-text-muted)]">({formatNumber(row.converted)})</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Panel>
                </div>
              </section>
            )}

            {/* ── ZONE 2: Feature Adoption Matrix (Paying vs Trial/Free) ──────────── */}
            {featureMatrix && (
              <Panel id="adoption">
                <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    <h2 className="flex items-center gap-1.5 text-lg font-semibold leading-[1.35] text-[var(--ui-text-primary)]">
                      <Layers className="h-5 w-5 text-violet-300" /> Feature Adoption Matrix — ฟีเจอร์ไหนยึดสมาชิกให้อยู่ต่อ <InfoTip label="Feature Matrix" />
                    </h2>
                    <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                      เปรียบเทียบสัดส่วนผู้ใช้งานใน {days === 1 ? "24 ชม." : `${days} วัน`} ระหว่างสมาชิกแผนปกติที่มีสิทธิ์ ({formatNumber(featureMatrix.denominators.activePayingUsers)} คน) กับผู้ใช้ทดลอง/ฟรีที่เข้ามาใช้งาน ({formatNumber(featureMatrix.denominators.activeFreeTrialUsers)} คน)
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[740px] text-left text-sm">
                    <thead className="border-b border-[var(--ui-card-border)] text-xs uppercase text-[var(--ui-text-muted)]">
                      <tr>
                        <th className="py-3 pr-4 font-semibold">ความสามารถหลัก</th>
                        <th className="py-3 px-3 font-semibold">สมาชิกแผนปกติที่ใช้</th>
                        <th className="py-3 px-3 font-semibold">ผู้ใช้ทดลอง/ฟรีที่ใช้</th>
                        <th className="py-3 px-3 text-right font-semibold">ปริมาณงาน</th>
                        <th className="py-3 pl-3 font-semibold">ข้อสังเกตเชิงผลิตภัณฑ์</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--ui-card-border)]">
                      {featureMatrix.rows.map((row) => (
                        <tr key={row.key} className="align-middle">
                          <td className="py-3.5 pr-4">
                            <div className="font-semibold text-[var(--ui-text-primary)]">{row.label}</div>
                            <div className="text-xs text-[var(--ui-text-muted)]">{row.description}</div>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="h-2 w-24 overflow-hidden rounded-full bg-[var(--ui-surface-bg)]">
                                <div className="h-full rounded-full bg-violet-400" style={{ width: `${Math.max(4, row.payingPct)}%` }} />
                              </div>
                              <span className="font-semibold text-[var(--ui-text-primary)]">{row.payingPct}%</span>
                              <span className="text-xs text-[var(--ui-text-muted)]">({formatNumber(row.payingUsers)} คน)</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="flex items-center gap-2">
                              <div className="h-2 w-24 overflow-hidden rounded-full bg-[var(--ui-surface-bg)]">
                                <div className="h-full rounded-full bg-slate-400" style={{ width: `${Math.max(4, row.freeTrialPct)}%` }} />
                              </div>
                              <span className="font-medium text-[var(--ui-text-secondary)]">{row.freeTrialPct}%</span>
                              <span className="text-xs text-[var(--ui-text-muted)]">({formatNumber(row.freeTrialUsers)} คน)</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right font-semibold text-[var(--ui-text-primary)]">
                            {formatNumber(row.totalRuns)}
                          </td>
                          <td className="py-3.5 pl-3 text-xs leading-relaxed text-[var(--ui-text-secondary)]">
                            {row.signal}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {(featureMatrix.imageSurfaces.length > 0 || featureMatrix.voiceMix.length > 0) && (
                  <div className="mt-4 grid gap-3 border-t border-[var(--ui-card-border)] pt-4 md:grid-cols-2">
                    <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                      <div className="text-xs font-semibold text-[var(--ui-text-secondary)]">จุดที่ผู้ใช้สร้างภาพ AI มากที่สุด</div>
                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {featureMatrix.imageSurfaces.length === 0 ? (
                          <span className="text-[var(--ui-text-muted)]">ยังไม่มีงานภาพ AI ในช่วงนี้</span>
                        ) : (
                          featureMatrix.imageSurfaces.map((s) => (
                            <span key={s.surface} className="rounded-md border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] px-2.5 py-1 text-[var(--ui-text-secondary)]">
                              <strong className="text-[var(--ui-text-primary)]">{s.label}:</strong> {formatNumber(s.completedJobs)} ภาพ ({formatNumber(s.users)} คน)
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                      <div className="text-xs font-semibold text-[var(--ui-text-secondary)]">สัดส่วนโมเดลเสียงพากย์</div>
                      <div className="mt-2 flex flex-wrap gap-2 text-xs">
                        {featureMatrix.voiceMix.length === 0 ? (
                          <span className="text-[var(--ui-text-muted)]">ยังไม่มีงานเสียงพากย์ในช่วงนี้</span>
                        ) : (
                          featureMatrix.voiceMix.map((v) => (
                            <span key={v.model} className="rounded-md border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] px-2.5 py-1 text-[var(--ui-text-secondary)]">
                              <strong className="text-[var(--ui-text-primary)]">{v.label}:</strong> {formatNumber(v.count)} งาน
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </Panel>
            )}

            {/* ── ZONE 3: AI Output Quality & Server-Authoritative Pipeline Health ── */}
            <section id="reliability" className="space-y-5">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <MetricTile
                  label="Health Score"
                  value={`${current.totals.healthScore}`}
                  helper={`ช่วงก่อนหน้า ${previous?.totals.healthScore ?? 0} · คิดรวมเวลาเรนเดอร์จริง`}
                  icon={Gauge}
                  tone={statusTone(current.totals.healthScore)}
                />
                <MetricTile
                  label="Video completed"
                  value={`${current.totals.videoCompletionPct}%`}
                  helper={`สำเร็จ ${formatNumber(current.totals.videoJobs.completed)} จาก ${formatNumber(current.totals.videoJobs.settled)} งานที่จบแล้ว · ล้มเหลว ${formatNumber(current.totals.videoJobs.failed)} · ยกเลิก ${formatNumber(current.totals.videoJobs.canceled)} · กำลังทำอยู่ ${formatNumber(current.totals.videoJobs.inFlight)} (ไม่นับ)`}
                  icon={CheckCircle2}
                  tone="border-emerald-400/20 bg-emerald-500/12 text-emerald-300"
                />
                <MetricTile
                  label="Error telemetry"
                  value={formatNumber(current.totals.errors)}
                  helper={`client+server · คีย์ลูกค้า ${formatNumber(current.totals.byokErrorCount)} · โควตา ${formatNumber(current.totals.quotaErrorCount)} · noise ${formatNumber(current.totals.noiseEvents)}`}
                  icon={AlertTriangle}
                  tone="border-rose-400/20 bg-rose-500/12 text-rose-300"
                />
                <MetricTile
                  label="เปิด Editor (ครั้ง)"
                  value={formatNumber(current.totals.editorOpens)}
                  helper={`${formatNumber(current.totals.users)} users · ${formatNumber(current.totals.sessions)} sessions · jobs ${formatNumber(current.totals.pipelineJobs)}`}
                  icon={Users}
                  tone="border-violet-400/20 bg-violet-500/12 text-violet-300"
                />
              </div>

              {aiQuality && (
                <div className="grid gap-4 lg:grid-cols-4">
                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text-secondary)]">
                      ความแม่นภาพ B-roll รอบแรก <InfoTip label="First-Pass Visual" />
                    </div>
                    <div className="mt-2 text-2xl font-semibold text-[var(--ui-text-primary)]">
                      {aiQuality.firstPassVisual.acceptancePct != null ? `${aiQuality.firstPassVisual.acceptancePct}%` : "รอข้อมูล"}
                    </div>
                    <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                      ส่งออกผ่าน {formatNumber(aiQuality.firstPassVisual.exported)} · ปฏิเสธ {formatNumber(aiQuality.firstPassVisual.rejected)}
                    </div>
                    {aiQuality.firstPassVisual.byStylePack.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-[var(--ui-text-secondary)]">
                        {aiQuality.firstPassVisual.byStylePack.slice(0, 3).map((seg) => (
                          <span key={seg.packId} className="rounded bg-[var(--ui-surface-bg)] px-1.5 py-0.5">
                            {seg.packId}: {seg.acceptancePct ?? 0}%
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="text-xs font-medium text-[var(--ui-text-secondary)]">การกดสุ่มภาพซีนใหม่ (Scene Reroll)</div>
                    <div className="mt-2 text-2xl font-semibold text-[var(--ui-text-primary)]">
                      {formatNumber(aiQuality.sceneRerolls.created)}{" "}
                      <span className="text-xs font-normal text-[var(--ui-text-secondary)]">ครั้ง</span>
                    </div>
                    <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                      กดนำไปใช้จริง {formatNumber(aiQuality.sceneRerolls.applied)} ครั้ง
                      {aiQuality.sceneRerolls.applyRatePct != null ? ` (${aiQuality.sceneRerolls.applyRatePct}%)` : ""} · ใน {formatNumber(aiQuality.sceneRerolls.distinctJobs)} คลิป
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="text-xs font-medium text-[var(--ui-text-secondary)]">อัตราส่งออกหลังพรีวิว (Render → Burn)</div>
                    <div className="mt-2 text-2xl font-semibold text-[var(--ui-text-primary)]">
                      {aiQuality.renderToExport.ratioPct != null ? `${aiQuality.renderToExport.ratioPct}%` : "รอข้อมูล"}
                    </div>
                    <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                      พรีวิวเสร็จ {formatNumber(aiQuality.renderToExport.renderDone)} → ส่งออกฝังซับ {formatNumber(aiQuality.renderToExport.burnDone)} · Burn p95 {formatMs(aiQuality.renderToExport.burnP95Ms)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)] p-4">
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--ui-text-secondary)]">
                      <span>ความหน่วง AI GPU (คิวรอ vs ประมวลผล)</span>
                      <Cpu className="h-4 w-4 text-violet-300" />
                    </div>
                    <div className="mt-2 space-y-1 text-xs text-[var(--ui-text-secondary)]">
                      <div>
                        <strong className="text-[var(--ui-text-primary)]">Image ({formatNumber(aiQuality.aiJobsLatency.image.completed)}/{formatNumber(aiQuality.aiJobsLatency.image.total)}):</strong>{" "}
                        รอคิว p95 {formatMs(aiQuality.aiJobsLatency.image.queueDelayP95Ms)} · รัน {formatMs(aiQuality.aiJobsLatency.image.execP95Ms)}
                      </div>
                      <div>
                        <strong className="text-[var(--ui-text-primary)]">Voice ({formatNumber(aiQuality.aiJobsLatency.voice.completed)}/{formatNumber(aiQuality.aiJobsLatency.voice.total)}):</strong>{" "}
                        รอคิว p95 {formatMs(aiQuality.aiJobsLatency.voice.queueDelayP95Ms)} · รัน {formatMs(aiQuality.aiJobsLatency.voice.execP95Ms)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Server-authoritative VideoJob outcomes */}
              {jobOutcomes && jobOutcomes.total > 0 && (
                <Panel>
                  <div className="mb-1 flex items-center justify-between gap-3">
                    <h2 className="flex items-center gap-1.5 text-lg font-semibold leading-[1.35] text-[var(--ui-text-primary)]">
                      งานจริงฝั่งเซิร์ฟเวอร์ (VideoJob) — แยกบั๊กระบบออกจากคีย์ลูกค้าและโควตา <InfoTip label="Job outcomes" />
                    </h2>
                    <CheckCircle2 className="h-5 w-5 text-emerald-300" />
                  </div>
                  <p className="mb-4 text-xs text-[var(--ui-text-muted)]">
                    ข้อมูลชุดนี้บันทึกจากสถานะเซิร์ฟเวอร์โดยตรง ไม่สูญหายเมื่อผู้ใช้ปิดแท็บเบราว์เซอร์
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                      <div className="text-xs text-[var(--ui-text-muted)]">งานทั้งหมด</div>
                      <div className="mt-1 text-2xl font-semibold text-[var(--ui-text-primary)]">{formatNumber(jobOutcomes.total)}</div>
                      <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                        done {formatNumber(jobOutcomes.done)} · processing {formatNumber(jobOutcomes.processing)} · คิว {formatNumber(jobOutcomes.queued)} · ยกเลิก {formatNumber(jobOutcomes.canceled)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-rose-400/20 bg-rose-500/[0.07] p-3">
                      <div className="text-xs text-rose-300/80">ล้มเหลว: บั๊กระบบ</div>
                      <div className="mt-1 text-2xl font-semibold text-rose-200">{formatNumber(jobOutcomes.systemFailed)}</div>
                      <div className="mt-1 text-xs text-rose-300/70">
                        ของเรา → แก้โค้ด
                        {(jobOutcomes.unclassifiedSystemFailed ?? 0) > 0 && (
                          <span> · ยังไม่ติด errorCode {formatNumber(jobOutcomes.unclassifiedSystemFailed)} งาน</span>
                        )}
                      </div>
                    </div>
                    <div className="rounded-lg border border-violet-400/20 bg-violet-500/[0.07] p-3">
                      <div className="text-xs text-violet-300/80">ชนเพดานแผน (โควตา)</div>
                      <div className="mt-1 text-2xl font-semibold text-violet-200">{formatNumber(jobOutcomes.quotaFailed)}</div>
                      <div className="mt-1 text-xs text-violet-300/70">สัญญาณอัปเกรดแผน ไม่ใช่บั๊ก</div>
                    </div>
                    <div className="rounded-lg border border-amber-400/20 bg-amber-500/[0.07] p-3">
                      <div className="text-xs text-amber-300/80">ล้มเหลว: คีย์ลูกค้า</div>
                      <div className="mt-1 text-2xl font-semibold text-amber-200">{formatNumber(jobOutcomes.byokFailed)}</div>
                      <div className="mt-1 text-xs text-amber-300/70">BYOK → ให้ทีมซัปพอร์ตแนะนำ</div>
                    </div>
                    <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                      <div className="text-xs text-[var(--ui-text-muted)]">ล้มเหลว: noise</div>
                      <div className="mt-1 text-2xl font-semibold text-[var(--ui-text-secondary)]">{formatNumber(jobOutcomes.noiseFailed)}</div>
                      <div className="mt-1 text-xs text-[var(--ui-text-muted)]">superseded / กดยกเลิกเอง</div>
                    </div>
                  </div>
                  {jobOutcomes.failedByStage.length > 0 && (
                    <div className="mt-4 divide-y divide-[var(--ui-card-border)]">
                      {jobOutcomes.failedByStage.map((row) => (
                        <div key={`${row.stage}:${row.kind}`} className="grid gap-2 py-2.5 sm:grid-cols-[160px_1fr_56px] sm:items-center">
                          <div
                            className={cn(
                              "inline-flex w-fit items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold",
                              row.kind === "system"
                                ? "bg-rose-500/10 text-rose-300"
                                : row.kind === "quota"
                                  ? "bg-violet-500/10 text-violet-300"
                                  : row.kind === "byok"
                                    ? "bg-amber-500/10 text-amber-300"
                                    : "bg-white/10 text-slate-300",
                            )}
                          >
                            {row.stageLabel} · {row.kind === "system" ? "ระบบ" : row.kind === "quota" ? "ชนเพดานแผน" : row.kind === "byok" ? "คีย์ลูกค้า" : "noise"}
                          </div>
                          <div className="min-w-0 truncate text-sm text-[var(--ui-text-secondary)]">{row.sample || "-"}</div>
                          <div className="text-right text-lg font-semibold text-[var(--ui-text-primary)]">{formatNumber(row.count)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Panel>
              )}

              {/* VideoJob step funnel + Diagnostic recommendations + Reconcile */}
              <div className="grid gap-5 xl:grid-cols-[1.1fr_0.9fr]">
                <Panel>
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <div>
                      <h2 className="flex items-center gap-1.5 text-lg font-semibold leading-[1.35] text-[var(--ui-text-primary)]">
                        ขั้นตอนภายในงานสร้างวิดีโอ — หลุดตรงไหน <InfoTip label="Session funnel" />
                      </h2>
                      <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                        จุดหลุดสูงสุด: {worstJobDrop ? `${worstJobDrop.label} (${worstJobDrop.dropOffPct}%)` : "-"} · นับจากงานเรนเดอร์จริง (VideoJob) {formatNumber(current.totals.funnelRuns)} งาน
                      </p>
                    </div>
                    <BarChart3 className="h-5 w-5 text-violet-300" />
                  </div>
                  <div className="space-y-3">
                    {current.funnel.map((item, index) => {
                      const width = Math.max(5, Math.min(100, item.conversionPct));
                      return (
                        <div key={item.key} className="grid gap-2 sm:grid-cols-[150px_1fr_96px] sm:items-center">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-[var(--ui-text-primary)]">
                              {index + 1}. {item.label}
                            </div>
                            <div className="text-xs text-[var(--ui-text-muted)]">{formatNumber(item.count)} งาน</div>
                          </div>
                          <div className="h-8 overflow-hidden rounded-lg bg-[var(--ui-surface-bg)] ring-1 ring-[var(--ui-surface-border)]">
                            <div
                              className={cn(
                                "flex h-full items-center justify-end rounded-lg px-2 text-xs font-semibold text-slate-950 transition-all",
                                index === 0 ? "bg-slate-200" : item.dropOffPct > 35 ? "bg-rose-300" : item.dropOffPct > 20 ? "bg-amber-300" : "bg-emerald-300",
                              )}
                              style={{ width: `${width}%` }}
                            >
                              {item.conversionPct}%
                            </div>
                          </div>
                          <div className="flex items-center gap-1 text-xs text-[var(--ui-text-secondary)] sm:justify-end">
                            Drop-off <InfoTip label="Drop-off" />
                            <span className={cn("font-semibold", item.dropOffPct > 35 ? "text-rose-300" : item.dropOffPct > 20 ? "text-amber-300" : "text-emerald-300")}>
                              {item.dropOffPct}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                    {current.funnel.length === 0 && (
                      <div className="py-6 text-center text-xs text-[var(--ui-text-muted)]">ยังไม่มีงาน VideoJob ในช่วงเวลานี้</div>
                    )}
                  </div>
                </Panel>

                <div className="space-y-5">
                  <Panel>
                    <h2 className="text-lg font-semibold leading-[1.35] text-[var(--ui-text-primary)]">
                      ข้อสังเกตและคำแนะนำอัตโนมัติ (System Signals)
                    </h2>
                    <div className="mt-3 space-y-2.5">
                      {(current.recommendations.length
                        ? current.recommendations
                        : ["ยังไม่มีสัญญาณผิดปกติชัดเจนในช่วงเวลานี้ ระบบทำงานอยู่ในเกณฑ์ปกติ"]
                      ).map((item) => (
                        <div
                          key={item}
                          className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3 text-sm leading-relaxed text-[var(--ui-text-primary)]"
                        >
                          {item}
                        </div>
                      ))}
                    </div>
                  </Panel>

                  <Panel>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-[var(--ui-text-primary)]">งานค้างสถานะ PROCESSING เกิน 20 นาที</h3>
                      <span className="text-xs text-[var(--ui-text-muted)]">
                        ค้างรวม {formatNumber(current.staleProcessing.total)} งาน
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[var(--ui-text-muted)]">
                      มีไฟล์เสร็จแล้ว {formatNumber(current.staleProcessing.existingOutput)} งาน · เก่าสุด{" "}
                      {current.staleProcessing.oldestAgeMinutes == null
                        ? "-"
                        : `${formatNumber(current.staleProcessing.oldestAgeMinutes / 60, 1)} ชม.`}{" "}
                      · ซ่อมเป็นเสร็จได้ {formatNumber(current.staleProcessing.completeCandidates)} งาน
                    </p>
                    <button
                      type="button"
                      onClick={applyProcessingReconcile}
                      disabled={reconcileBusy || current.staleProcessing.completeCandidates <= 0}
                      className="mt-3 inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-emerald-400/20 bg-emerald-500/10 px-3 text-sm font-semibold text-emerald-200 transition hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {reconcileBusy && <Loader2 className="h-4 w-4 animate-spin" />} ซ่อมสถานะงานที่มีไฟล์เสร็จแล้ว
                    </button>
                    {reconcileMessage && <p className="mt-2 text-xs leading-relaxed text-[var(--ui-text-secondary)]">{reconcileMessage}</p>}
                  </Panel>
                </div>
              </div>
            </section>

            {/* ── ZONE 4: Collapsible Technical & Ops Drawer ──────────────────────── */}
            <section id="ops-drawer" className="overflow-hidden rounded-xl border border-[var(--ui-card-border)] bg-[var(--ui-card-bg)]">
              <button
                type="button"
                onClick={() => setDevOpen((v) => !v)}
                className="flex w-full items-center gap-3 px-5 py-4 text-left transition hover:bg-white/[0.03]"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/15">
                  <Database className="h-4 w-4 text-violet-300" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-[var(--ui-text-primary)]">
                    รายละเอียดเชิงลึกสำหรับทีมวิศวกรรม (Infrastructure &amp; Telemetry Drawer)
                  </div>
                  <div className="text-xs text-[var(--ui-text-muted)]">
                    RenderJob Worker · MCP Usage · Managed Stock Quota · Pipeline Steps · Error Telemetry · Web Vitals · Playback
                  </div>
                </div>
                <span className="ml-auto text-[var(--ui-text-muted)]">
                  {devOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </span>
              </button>

              {devOpen && (
                <div className="space-y-5 border-t border-[var(--ui-card-border)] p-4 sm:p-5">
                  <div className="grid gap-5 lg:grid-cols-2">
                    {renderStats && (
                      <Panel>
                        <h3 className="flex items-center gap-2 text-lg font-semibold text-[var(--ui-text-primary)]">
                          <TimerReset className="h-5 w-5 text-amber-300" /> Render Worker (จากตาราง RenderJob)
                        </h3>
                        <div className="mt-4 grid grid-cols-2 gap-3">
                          <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                            <div className="text-xs text-[var(--ui-text-muted)]">งานเรนเดอร์หลัก</div>
                            <div className="mt-1 text-2xl font-semibold text-[var(--ui-text-primary)]">
                              {formatNumber(renderStats.done)}
                              <span className="text-sm font-normal text-[var(--ui-text-muted)]">/{formatNumber(renderStats.total)}</span>
                            </div>
                            <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                              success {renderStats.successPct}% · fail {formatNumber(renderStats.failed)}
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                            <div className="text-xs text-[var(--ui-text-muted)]">เวลาเรนเดอร์ p95 / p50</div>
                            <div className="mt-1 text-2xl font-semibold text-[var(--ui-text-primary)]">{formatMs(renderStats.p95Ms)}</div>
                            <div className="mt-1 text-xs text-[var(--ui-text-muted)]">p50 {formatMs(renderStats.p50Ms)}</div>
                          </div>
                          <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                            <div className="text-xs text-[var(--ui-text-muted)]">แหล่งสั่งงาน Web / MCP</div>
                            <div className="mt-1 text-lg font-semibold text-[var(--ui-text-primary)]">
                              {formatNumber(renderStats.web)} / {formatNumber(renderStats.mcp)}
                            </div>
                          </div>
                          <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                            <div className="text-xs text-[var(--ui-text-muted)]">รอคิว / กำลังทำ</div>
                            <div className="mt-1 text-lg font-semibold text-[var(--ui-text-primary)]">
                              {formatNumber(renderStats.queued)} / {formatNumber(renderStats.running)}
                            </div>
                          </div>
                        </div>
                        <div className="mt-3 rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3 text-sm text-[var(--ui-text-secondary)]">
                          ฝังซับส่งออก (BURN):{" "}
                          <span className="font-semibold text-emerald-300">
                            {formatNumber(renderStats.burnDone)}/{formatNumber(renderStats.burnTotal)}
                          </span>{" "}
                          · ยกเลิก {formatNumber(renderStats.cancelled)}
                        </div>
                      </Panel>
                    )}

                    {data?.mcpUsage && <McpUsagePanel data={data.mcpUsage} />}
                    {data?.managedStock && <ManagedStockPanel data={data.managedStock} />}

                    <Panel>
                      <h3 className="text-lg font-semibold text-[var(--ui-text-primary)]">Web Vitals</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--ui-text-muted)]">
                        Baseline ({current.vitalsMeasurementVersion})
                      </p>
                      <div className="mt-4 grid gap-3 sm:grid-cols-3">
                        {current.vitals.map((vital) => (
                          <VitalPill key={vital.metric} vital={vital} />
                        ))}
                      </div>
                    </Panel>
                  </div>

                  {/* Legacy pipeline steps & Error telemetry */}
                  <div className="grid gap-5 lg:grid-cols-2">
                    <Panel>
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <h3 className="text-base font-semibold text-[var(--ui-text-primary)]">เวลาแยกตามขั้นตอน Pipeline</h3>
                        <div className="flex items-center gap-2 text-xs text-[var(--ui-text-muted)]">
                          p50 <InfoTip label="p50" /> p95 <InfoTip label="p95" />
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[520px] text-left text-xs sm:text-sm">
                          <thead className="border-b border-[var(--ui-card-border)] text-xs uppercase text-[var(--ui-text-muted)]">
                            <tr>
                              <th className="py-2.5 font-semibold">ขั้นตอน</th>
                              <th className="py-2.5 font-semibold">เริ่ม</th>
                              <th className="py-2.5 font-semibold">เสร็จ</th>
                              <th className="py-2.5 font-semibold">Error</th>
                              <th className="py-2.5 font-semibold">p50</th>
                              <th className="py-2.5 font-semibold">p95</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--ui-card-border)]">
                            {current.steps.map((step) => (
                              <tr key={step.step} className="text-[var(--ui-text-secondary)]">
                                <td className="py-2.5 font-semibold text-[var(--ui-text-primary)]">{step.label}</td>
                                <td className="py-2.5">{formatNumber(step.started)}</td>
                                <td className="py-2.5 text-emerald-300">{formatNumber(step.done)}</td>
                                <td className="py-2.5 text-rose-300">{formatNumber(step.error)}</td>
                                <td className="py-2.5">{formatMs(step.p50Ms)}</td>
                                <td className={cn("py-2.5", (step.p95Ms ?? 0) > 20 * 60_000 && "font-semibold text-amber-300")}>
                                  {formatMs(step.p95Ms)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {current.steps.length === 0 && (
                          <div className="py-6 text-center text-xs text-[var(--ui-text-muted)]">ยังไม่มีข้อมูลขั้นตอน</div>
                        )}
                      </div>
                    </Panel>

                    <Panel>
                      <h3 className="flex items-center gap-1.5 text-base font-semibold text-[var(--ui-text-primary)]">
                        Error Telemetry (Client + Server) <InfoTip label="Error telemetry" />
                      </h3>
                      <div className="mt-3 divide-y divide-[var(--ui-card-border)]">
                        {current.errors.length === 0 && (
                          <div className="py-4 text-xs text-emerald-300/80">ไม่มี error telemetry ของระบบในช่วงนี้</div>
                        )}
                        {current.errors.map((item) => (
                          <div key={`${item.stepLabel}:${item.label}`} className="grid gap-2 py-2.5 sm:grid-cols-[100px_1fr_56px] sm:items-center">
                            <div className="rounded-full bg-rose-500/10 px-2.5 py-0.5 text-center text-xs font-semibold text-rose-300">
                              {item.stepLabel}
                            </div>
                            <div className="min-w-0 text-xs text-[var(--ui-text-secondary)]">
                              <div className="truncate">{item.label}</div>
                            </div>
                            <div className="text-right text-sm font-semibold text-[var(--ui-text-primary)]">{formatNumber(item.count)}</div>
                          </div>
                        ))}
                      </div>
                    </Panel>
                  </div>

                  {/* Playback + B-roll */}
                  <div className="grid gap-5 lg:grid-cols-2">
                    <Panel>
                      <h3 className="flex items-center gap-2 text-base font-semibold text-[var(--ui-text-primary)]">
                        <Radio className="h-4 w-4 text-sky-300" /> Playback Health
                      </h3>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                          <div className="flex items-center gap-1 text-xs text-[var(--ui-text-muted)]">
                            First frame p95 <InfoTip label="First frame" />
                          </div>
                          <div className="mt-1.5 text-xl font-semibold text-[var(--ui-text-primary)]">
                            {formatMs(current.playback.firstFrameP95Ms)}
                          </div>
                          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">p50 {formatMs(current.playback.firstFrameP50Ms)}</div>
                        </div>
                        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                          <div className="flex items-center gap-1 text-xs text-[var(--ui-text-muted)]">
                            Buffering <InfoTip label="Buffering sessions" />
                          </div>
                          <div className="mt-1.5 text-xl font-semibold text-[var(--ui-text-primary)]">
                            {current.playback.bufferingSessionPct}%
                          </div>
                          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                            sessions {formatNumber(current.playback.sessions)} · errors {formatNumber(current.playback.errors)}
                          </div>
                        </div>
                      </div>
                    </Panel>

                    <Panel>
                      <h3 className="flex items-center gap-2 text-base font-semibold text-[var(--ui-text-primary)]">
                        <Database className="h-4 w-4 text-emerald-300" /> B-roll Stock Pipeline
                      </h3>
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                          <div className="text-xs text-[var(--ui-text-muted)]">B-roll p95</div>
                          <div className="mt-1.5 text-xl font-semibold text-[var(--ui-text-primary)]">{formatMs(current.broll.p95Ms)}</div>
                          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                            runs {formatNumber(current.broll.runs)} · success {current.broll.successPct}%
                          </div>
                        </div>
                        <div className="rounded-lg border border-[var(--ui-surface-border)] bg-[var(--ui-surface-bg)] p-3">
                          <div className="text-xs text-[var(--ui-text-muted)]">Cache hit / fail</div>
                          <div className="mt-1.5 text-xl font-semibold text-emerald-300">{current.broll.cacheHitPct}%</div>
                          <div className="mt-1 text-xs text-[var(--ui-text-muted)]">
                            fail {current.broll.downloadFailPct}% · new {formatNumber(current.broll.downloadedCount)}
                          </div>
                        </div>
                      </div>
                    </Panel>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
