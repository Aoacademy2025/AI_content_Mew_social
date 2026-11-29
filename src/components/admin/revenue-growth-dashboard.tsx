"use client";

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  CircleDollarSign,
  Crown,
  Focus,
  HelpCircle,
  Hourglass,
  Lightbulb,
  Maximize2,
  Minimize2,
  RefreshCw,
  Rocket,
  Tag,
  Target,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { RevenueGrowthDashboardData } from "@/lib/revenue-growth.server";
import type { DynamicRevenueSignal, RevenueGrowthOpportunity } from "@/lib/revenue-growth-opportunities";

const BRAND = "#8B5CF6";
const BRAND_LIGHT = "#B9A6FF";
const SKY = "#60A5FA";
const SUCCESS = "#34D399";
const WARNING = "#FBBF24";
const DANGER = "#FB7185";

const surfaceStyle = {
  background: "var(--ui-card-bg)",
  border: "1px solid var(--ui-card-border)",
} as const;

const terms = {
  "MAPC": "ลูกค้าจ่ายเงินจริงที่ยังมีสิทธิ์ และกลับมาสร้างวิดีโอ สคริปต์ หรือภาพสำเร็จอย่างน้อย 1 ครั้งใน 30 วัน",
  "รายได้รวม": "เงินเข้าจริงจากลูกค้า ก่อนหักค่าธรรมเนียมการรับชำระ และหักยอดคืนเงินแล้ว (แบ่งแท่งตามวันเวลาไทย 00:00–23:59)",
  "เป้ารายเดือน": "รายได้รวมย้อนหลัง 30 วัน เทียบกับเป้า ฿100,000 ต่อเดือน คู่กับอัตราวิ่งของเดือนปฏิทินปัจจุบัน (MTD Pace)",
  "ฐานต่ออายุ": "มูลค่ารายเดือนจาก Subscription และ Bundle ที่ระบบจะเรียกเก็บรอบถัดไปอัตโนมัติ",
  "จ่ายล่วงหน้า": "มูลค่ารายเดือนเทียบเท่าของเงินที่ลูกค้าจ่ายครั้งเดียว จึงไม่ต่ออายุเอง",
  "ARR": "ฐานต่ออายุ × 12 เดือน ไม่รวมยอดจ่ายล่วงหน้าที่จะไม่เรียกเก็บเอง",
  "เงินรอส่งมอบ": "ส่วนของเงินจ่ายล่วงหน้าที่เรายังมีภาระให้บริการลูกค้าจนสิทธิ์หมด",
  "ยอดรอตรวจ": "ส่วนต่างระหว่างเงินเข้าจริงกับ Ledger จำแนกสินค้า แสดงไว้เพื่อให้ตรวจสอบโดยไม่บวกซ่อนในสินค้าใด",
  "MRR Waterfall": "การเคลื่อนไหวของฐานรายเดือนในช่วงที่เลือก แยกยอดบิลแรกของลูกค้าใหม่ ยอดต่ออายุ และยอดเสี่ยงหลุด",
  "Checkout Abandon": "คนที่กดเปิดหน้าชำระเงิน Stripe แล้วไม่จ่ายจนหมดเวลา (ตัดคนที่กลับมาจ่ายสำเร็จในช่วงเดียวกันออกแล้ว)",
  "B-roll": "ภาพหรือวิดีโอแทรกที่ช่วยเล่าเรื่องแทนการเห็นผู้พูดตลอดคลิป",
  "Face Lock": "การล็อกใบหน้าหรือตัวละครให้ยังดูเป็นคนเดิมข้ามหลายภาพและหลายซีน",
  "Pre-sell": "เปิดรับความสนใจหรือคำสั่งซื้อก่อนพัฒนาเต็ม เพื่อพิสูจน์ว่าลูกค้ายอมจ่ายจริง",
  "Impact": "ขนาดผลลัพธ์ที่คาดว่าจะส่งต่อยอดขาย การใช้ซ้ำ หรือการรักษาลูกค้า",
  "Confidence": "ความมั่นใจจากข้อมูลใช้งาน คำขอลูกค้า และหลักฐานรายได้ที่มีอยู่",
  "Effort": "แรงพัฒนา ออกแบบ ทดสอบ และดูแลระบบโดยประมาณ",
  "Trial→Paid": "อัตราที่ผู้ทดลองใช้เปลี่ยนเป็นลูกค้าจ่ายเงินจริง",
} as const;

type Term = keyof typeof terms;

function TermTip({ term }: { term: Term }) {
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label={`${term}: ${terms[term]}`}
        className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full transition hover:bg-white/[.06] focus:outline-none focus:ring-2"
        style={{ color: "var(--ui-text-muted)", "--tw-ring-color": `${BRAND}80` } as CSSProperties}
      >
        <HelpCircle className="h-3.5 w-3.5" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute left-1/2 top-6 z-50 hidden w-64 -translate-x-1/2 rounded-lg px-3 py-2 text-left text-xs font-normal leading-5 shadow-2xl group-hover:block group-focus-within:block"
        style={{ ...surfaceStyle, color: "var(--ui-text-secondary)", background: "var(--ui-card-bg-3)" }}
      >
        {terms[term]}
      </span>
    </span>
  );
}

function Panel({ children, className, ...props }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-xl shadow-sm", className)} style={surfaceStyle} {...props}>{children}</div>;
}

function number(value: number, digits = 0) {
  return new Intl.NumberFormat("th-TH", { maximumFractionDigits: digits }).format(value);
}

function money(value: number) {
  return `฿${number(value)}`;
}

function compactMoney(value: number) {
  return new Intl.NumberFormat("th-TH", {
    style: "currency",
    currency: "THB",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function changeLabel(value: number | null) {
  if (value == null) return "ยังไม่มีฐานเทียบ";
  return `${value >= 0 ? "+" : ""}${Math.round(value)}%`;
}

function RevenueTrend({ data }: { data: RevenueGrowthDashboardData["cash"]["trend"] }) {
  const [active, setActive] = useState<number | null>(null);
  const width = 760;
  const height = 260;
  const left = 58;
  const right = 18;
  const top = 20;
  const bottom = 38;
  const innerWidth = width - left - right;
  const innerHeight = height - top - bottom;
  const values = data.flatMap((row) => [row.current, row.previous]);
  const max = Math.max(1, ...values);
  const min = Math.min(0, ...values);
  const span = Math.max(1, max - min);
  const x = (index: number) => left + (data.length <= 1 ? innerWidth / 2 : (index / (data.length - 1)) * innerWidth);
  const y = (value: number) => top + ((max - value) / span) * innerHeight;
  const path = (key: "current" | "previous") => data.map((row, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(row[key]).toFixed(1)}`).join(" ");
  const selected = active == null ? null : data[active];

  function pick(clientX: number, target: SVGSVGElement) {
    const bounds = target.getBoundingClientRect();
    const local = ((clientX - bounds.left) / bounds.width) * width;
    const index = Math.round(((local - left) / innerWidth) * Math.max(0, data.length - 1));
    setActive(Math.min(data.length - 1, Math.max(0, index)));
  }

  return (
    <div className="relative min-w-0">
      <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-4" style={{ color: "var(--ui-text-muted)" }}>
          <span className="inline-flex items-center gap-2"><i className="h-0.5 w-5" style={{ background: BRAND }} />ช่วงนี้ (เที่ยงคืนไทย)</span>
          <span className="inline-flex items-center gap-2"><i className="h-0.5 w-5" style={{ background: "var(--ui-text-muted)" }} />ช่วงก่อน</span>
        </div>
        {selected && (
          <div className="rounded-lg px-3 py-1.5" style={{ ...surfaceStyle, background: "var(--ui-card-bg-2)", color: "var(--ui-text-secondary)" }}>
            {selected.label} · ช่วงนี้ {money(selected.current)} / ช่วงก่อน {money(selected.previous)}
          </div>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full touch-pan-y overflow-visible"
        role="img"
        aria-label="กราฟรายได้รวมรายวัน เปรียบเทียบช่วงนี้กับช่วงก่อน"
        onPointerMove={(event) => pick(event.clientX, event.currentTarget)}
        onPointerLeave={() => setActive(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
          const value = min + span * tick;
          const yy = y(value);
          return (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={yy} y2={yy} stroke="var(--ui-divider)" strokeWidth="1" />
              <text x={left - 10} y={yy + 4} textAnchor="end" fill="var(--ui-text-muted)" fontSize="11">{compactMoney(value)}</text>
            </g>
          );
        })}
        <path d={path("previous")} fill="none" stroke="var(--ui-text-muted)" strokeWidth="2" strokeDasharray="6 7" vectorEffect="non-scaling-stroke" />
        <path d={path("current")} fill="none" stroke={BRAND} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {data.map((row, index) => {
          const every = Math.max(1, Math.ceil(data.length / 5));
          if (index % every !== 0 && index !== data.length - 1) return null;
          return <text key={row.date} x={x(index)} y={height - 11} textAnchor="middle" fill="var(--ui-text-muted)" fontSize="11">{row.label}</text>;
        })}
        {active != null && selected && (
          <g>
            <line x1={x(active)} x2={x(active)} y1={top} y2={top + innerHeight} stroke={WARNING} strokeOpacity=".55" />
            <circle cx={x(active)} cy={y(selected.current)} r="5" fill="var(--ui-card-bg)" stroke={BRAND} strokeWidth="3" />
          </g>
        )}
      </svg>
    </div>
  );
}

function NorthStarTrend({ data }: { data: RevenueGrowthDashboardData["northStar"]["history"] }) {
  const width = 540;
  const height = 180;
  const pad = 18;
  const max = Math.max(1, ...data.flatMap((row) => [row.activeCreators, row.activePayingCustomers]));
  const x = (index: number) => pad + (data.length <= 1 ? (width - pad * 2) / 2 : (index / (data.length - 1)) * (width - pad * 2));
  const y = (value: number) => height - pad - (value / max) * (height - pad * 2);
  const path = (key: "activeCreators" | "activePayingCustomers") => data.map((row, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(row[key])}`).join(" ");
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" role="img" aria-label="แนวโน้ม MAPC และฐานลูกค้าจ่ายจริง">
        {[0.25, 0.5, 0.75, 1].map((tick) => <line key={tick} x1={pad} x2={width - pad} y1={y(max * tick)} y2={y(max * tick)} stroke="var(--ui-divider)" />)}
        <path d={path("activePayingCustomers")} fill="none" stroke={SKY} strokeWidth="2" strokeDasharray="5 6" />
        <path d={path("activeCreators")} fill="none" stroke={BRAND} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        {data.map((row, index) => <circle key={row.date} cx={x(index)} cy={y(row.activeCreators)} r={data.length === 1 ? 6 : 2.5} fill={BRAND} />)}
      </svg>
      <div className="mt-1 flex flex-wrap items-center gap-4 text-xs" style={{ color: "var(--ui-text-muted)" }}>
        <span className="inline-flex items-center gap-2"><i className="h-1 w-5 rounded-full" style={{ background: BRAND }} />MAPC</span>
        <span className="inline-flex items-center gap-2"><i className="h-0.5 w-5 border-t border-dashed" style={{ borderColor: SKY }} />ลูกค้าจ่ายจริง</span>
      </div>
    </div>
  );
}

function SignalCard({ signal }: { signal: DynamicRevenueSignal }) {
  const accent = signal.severity === "urgent" ? DANGER : signal.severity === "opportunity" ? BRAND : WARNING;
  return (
    <article className="flex flex-col justify-between rounded-xl p-5" style={surfaceStyle}>
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-md px-2.5 py-1 text-xs font-semibold" style={{ color: accent, background: `${accent}1A` }}>
            {signal.lane}
          </span>
          <span className="text-xs font-semibold" style={{ color: SUCCESS }}>{signal.expectedImpactThb}</span>
        </div>
        <h3 className="mt-3 text-lg font-semibold leading-snug" style={{ color: "var(--ui-text-primary)", fontFamily: "Kanit, sans-serif" }}>
          {signal.title}
        </h3>
        <p className="mt-2 rounded-lg p-2.5 text-xs leading-5" style={{ background: "var(--ui-card-bg-2)", color: "var(--ui-text-secondary)" }}>
          <b style={{ color: "var(--ui-text-primary)" }}>หลักฐานจริง:</b> {signal.evidence}
        </p>
        <p className="mt-3 text-sm leading-6" style={{ color: "var(--ui-text-secondary)" }}>
          {signal.action}
        </p>
      </div>
      {signal.href && signal.ctaLabel && (
        <div className="mt-4 pt-3 border-t" style={{ borderColor: "var(--ui-divider)" }}>
          <Link href={signal.href} className="inline-flex items-center text-xs font-semibold hover:underline" style={{ color: BRAND_LIGHT }}>
            {signal.ctaLabel} →
          </Link>
        </div>
      )}
    </article>
  );
}

function Level({ label, value, tip }: { label: string; value: string; tip: "Impact" | "Confidence" | "Effort" }) {
  const color = value === "สูง" ? SUCCESS : value === "กลาง" ? WARNING : "var(--ui-text-muted)";
  return (
    <div>
      <dt className="flex items-center text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{label}<TermTip term={tip} /></dt>
      <dd className="mt-1 text-sm font-semibold" style={{ color }}>{value}</dd>
    </div>
  );
}

function OpportunityCard({ item }: { item: RevenueGrowthOpportunity }) {
  const accent = item.lane === "ทำก่อน" ? BRAND : item.lane === "ทดลองขาย" ? WARNING : SKY;
  return (
    <article className="flex flex-col rounded-xl p-5" style={surfaceStyle}>
      <div className="flex items-center justify-between gap-4">
        <span className="rounded-md px-2.5 py-1 text-xs font-semibold" style={{ color: accent, background: `${accent}18` }}>{item.lane}</span>
        <span className="text-xs font-semibold tabular-nums" style={{ color: "var(--ui-text-muted)" }}>0{item.rank}</span>
      </div>
      <h3 className="mt-4 flex items-center text-lg font-semibold" style={{ color: "var(--ui-text-primary)", fontFamily: "Kanit, sans-serif" }}>
        {item.title}
        {item.id === "broll-control" && <TermTip term="B-roll" />}
        {item.id === "face-lock" && <TermTip term="Face Lock" />}
      </h3>
      <p className="mt-2 text-sm leading-6" style={{ color: "var(--ui-text-secondary)" }}>{item.recommendation}</p>
      <div className="mt-3 rounded-lg p-2.5 text-xs leading-5" style={{ background: "var(--ui-card-bg-2)", color: "var(--ui-text-secondary)" }}>
        <span className="font-semibold" style={{ color: "var(--ui-text-primary)" }}>ข้อมูลที่ใช้: </span>{item.evidence}
      </div>
      <div className="mt-auto pt-4">
        <dl className="grid grid-cols-3 gap-3 border-t pt-3" style={{ borderColor: "var(--ui-divider)" }}>
          <Level label="ผลต่อรายได้" value={item.impact} tip="Impact" />
          <Level label="ความมั่นใจ" value={item.confidence} tip="Confidence" />
          <Level label="แรงพัฒนา" value={item.effort} tip="Effort" />
        </dl>
        <div className="mt-3 text-xs" style={{ color: "var(--ui-text-muted)" }}>
          วัดผล: <b style={{ color: "var(--ui-text-secondary)" }}>{item.metric}</b>{item.metric.includes("Trial→Paid") && <TermTip term="Trial→Paid" />}
        </div>
      </div>
    </article>
  );
}

function LoadingState() {
  return (
    <div className="grid gap-5 py-3">
      <div className="dash-skeleton h-28 rounded-xl" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="dash-skeleton h-28 rounded-xl" />)}
      </div>
      <div className="dash-skeleton h-80 rounded-xl" />
    </div>
  );
}

export interface RevenueGrowthDashboardProps {
  days?: 7 | 30 | 90;
  onDaysChange?: (days: 7 | 30 | 90) => void;
  onPlanPricesLoaded?: (prices: { pro: number; business: number }) => void;
  unitEconomicsSlot?: ReactNode;
  manualPaymentSlot?: ReactNode;
}

export default function RevenueGrowthDashboard({
  days: controlledDays,
  onDaysChange,
  onPlanPricesLoaded,
  unitEconomicsSlot,
  manualPaymentSlot,
}: RevenueGrowthDashboardProps = {}) {
  const [internalDays, setInternalDays] = useState<7 | 30 | 90>(30);
  const days = controlledDays ?? internalDays;
  const setDays = (d: 7 | 30 | 90) => {
    setInternalDays(d);
    onDaysChange?.(d);
  };

  const [meeting, setMeeting] = useState(false);
  const [showProductRoadmap, setShowProductRoadmap] = useState(false);
  const [data, setData] = useState<RevenueGrowthDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/admin/revenue?days=${days}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "โหลดข้อมูลไม่สำเร็จ");
        return response.json() as Promise<RevenueGrowthDashboardData>;
      })
      .then((payload) => {
        setData(payload);
        if (payload.planPrices) onPlanPricesLoaded?.(payload.planPrices);
      })
      .catch((reason) => {
        if (reason?.name !== "AbortError") setError(reason instanceof Error ? reason.message : "โหลดข้อมูลไม่สำเร็จ");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [days, reload, onPlanPricesLoaded]);

  const northStarHistory = useMemo(() => {
    if (!data) return [];
    const rows = [...data.northStar.history];
    const today = data.northStar.asOf.slice(0, 10);
    if (!rows.some((row) => row.date === today)) {
      rows.push({
        date: today,
        activeCreators: data.northStar.activeCreators,
        activePayingCustomers: data.northStar.activePayingCustomers,
        videoCreators: data.northStar.outcomes.videoCreators,
        scriptCreators: data.northStar.outcomes.scriptCreators,
        imageCreators: data.northStar.outcomes.imageCreators,
      });
    }
    return rows;
  }, [data]);

  if (loading && !data) return <LoadingState />;
  if (error && !data) {
    return (
      <Panel className="mx-auto mt-12 max-w-lg p-8 text-center">
        <p style={{ color: "var(--ui-text-primary)" }}>{error}</p>
        <button
          type="button"
          onClick={() => setReload((value) => value + 1)}
          className="mt-5 inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white"
          style={{ background: BRAND }}
        >
          <RefreshCw className="h-4 w-4" />ลองใหม่
        </button>
      </Panel>
    );
  }
  if (!data) return null;

  const mixRows = [
    { label: "Studio (แพ็กเกจหลัก)", value: data.cash.mix.studio, color: BRAND },
    { label: "Bundle (AO Academy)", value: data.cash.mix.bundle, color: SKY },
    { label: "เครดิตแพ็ก", value: data.cash.mix.credit, color: WARNING },
    { label: "บันทึกมือ (โอนตรง)", value: data.cash.mix.manual, color: "#D946EF" },
    { label: "อื่น ๆ", value: data.cash.mix.other, color: "var(--ui-text-muted)" },
  ].filter((row) => row.value > 0);
  const mixMax = Math.max(1, ...mixRows.map((row) => row.value));
  const recurringShare = data.base.activeMonthlyValue > 0
    ? (data.base.recurringMonthly / data.base.activeMonthlyValue) * 100
    : 0;
  const wf = data.mrrWaterfall;
  const rec = data.recovery;

  return (
    <div style={{ color: "var(--ui-text-primary)" }}>
      <div className={cn("mx-auto space-y-6", meeting ? "max-w-[1600px]" : "max-w-7xl")}>
        {/* ── Single Unified Header & Time Control ───────────────────────────── */}
        <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[.16em]" style={{ color: BRAND_LIGHT }}>
              <CircleDollarSign className="h-4 w-4" />ผู้ดูแลระบบ · CFO &amp; Growth Command
            </div>
            <h1 className="text-3xl font-bold leading-tight tracking-tight sm:text-4xl" style={{ fontFamily: "var(--font-kanit), Kanit, sans-serif" }}>
              รายได้ ต้นทุน และการเติบโต
            </h1>
            <p className="mt-1.5 text-sm" style={{ color: "var(--ui-text-secondary)" }}>
              เงินสดจริงจาก Stripe → ฐานต่ออายุ → รูรั่วที่กู้ได้ → กำไรต่อหัว (หน้าเดียวที่แสดงตัวเลขเงินตาม ADR 0062)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl p-1" style={{ ...surfaceStyle, background: "var(--ui-card-bg-2)" }} aria-label="เลือกช่วงเวลา">
              {([7, 30, 90] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setDays(option)}
                  className="min-h-9 rounded-lg px-4 text-sm font-semibold transition"
                  style={days === option ? { background: BRAND, color: "white" } : { color: "var(--ui-text-secondary)" }}
                >
                  {option} วัน
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setMeeting((value) => !value)}
              aria-pressed={meeting}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition hover:brightness-110"
              style={{ ...surfaceStyle, color: "var(--ui-text-secondary)" }}
            >
              {meeting ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              {meeting ? "ออกจากมุมประชุม" : "มุมประชุม"}
            </button>
          </div>
        </header>

        {/* ── Row 1: North Star MAPC + Cash Goal & MTD Pace ─────────────────── */}
        <section className="grid gap-5 lg:grid-cols-[1.25fr_.75fr]" aria-labelledby="north-star-title">
          <Panel className="relative overflow-hidden p-6">
            <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full opacity-10 blur-3xl" style={{ background: BRAND }} />
            <div className="relative">
              <div className="flex items-center text-xs font-semibold uppercase tracking-[.14em]" style={{ color: BRAND_LIGHT }}>
                <Focus className="mr-2 h-4 w-4" />North Star · MAPC<TermTip term="MAPC" />
              </div>
              <div className="mt-4 grid gap-5 sm:grid-cols-[1fr_auto] sm:items-end">
                <div>
                  <h2 id="north-star-title" className="text-2xl font-semibold" style={{ fontFamily: "Kanit, sans-serif" }}>
                    คนจ่ายที่กลับมาสร้างจริง
                  </h2>
                  <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-1">
                    <strong className="text-5xl font-bold tabular-nums" style={{ color: BRAND, fontFamily: "Kanit, sans-serif" }}>
                      {number(data.northStar.activeCreators)}
                    </strong>
                    <span className="pb-1 text-sm leading-6" style={{ color: "var(--ui-text-secondary)" }}>
                      จากลูกค้าจ่ายจริง {number(data.northStar.activePayingCustomers)} คน<br />
                      <b style={{ color: "var(--ui-text-primary)" }}>อัตรากลับมา {number(data.northStar.creatorRatePct)}%</b> ใน 30 วัน
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4 text-sm">
                  {[
                    { label: "วิดีโอ", value: data.northStar.outcomes.videoCreators },
                    { label: "สคริปต์", value: data.northStar.outcomes.scriptCreators },
                    { label: "ภาพ AI", value: data.northStar.outcomes.imageCreators },
                  ].map((item) => (
                    <div key={item.label}>
                      <div className="text-xs" style={{ color: "var(--ui-text-muted)" }}>{item.label}</div>
                      <b className="mt-1 block text-xl tabular-nums">{number(item.value)}</b>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Panel>

          <Panel className="p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center text-xs font-semibold uppercase tracking-[.14em]" style={{ color: BRAND_LIGHT }}>
                <Target className="mr-2 h-4 w-4" />เป้ารอบนี้<TermTip term="เป้ารายเดือน" />
              </div>
              <span className="text-xs font-semibold tabular-nums" style={{ color: data.goal.progressPct >= 80 ? SUCCESS : BRAND_LIGHT }}>
                {number(data.goal.progressPct)}% ของเป้า
              </span>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-3xl font-bold tabular-nums" style={{ fontFamily: "Kanit, sans-serif" }}>
                {money(data.goal.last30DaysGross)}
              </span>
              <span className="text-sm" style={{ color: "var(--ui-text-muted)" }}>
                / {money(data.goal.monthlyRevenueTarget)} (30 วันล่าสุด)
              </span>
            </div>
            <div className="mt-4 h-2.5 overflow-hidden rounded-full" style={{ background: "var(--ui-card-bg-2)" }}>
              <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${data.goal.progressPct}%`, background: BRAND }} />
            </div>
            <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs" style={{ color: "var(--ui-text-secondary)" }}>
              <span>ยังขาดอีก <b>{money(data.goal.gap)}</b></span>
              <span>
                เดือนนี้ ({data.goal.mtdDayOfMonth}/{data.goal.daysInMonth} วัน): รับแล้ว <b>{money(data.goal.mtdGross)}</b> · Pace ≈ <b>{money(data.goal.mtdProjectedMonthly)}/ด.</b>
              </span>
            </div>
          </Panel>
        </section>

        {/* ── Row 2: Canonical Customer & Base Strip (Rendered ONCE, zero duplication) ─ */}
        <section aria-label="สรุปฐานลูกค้าและรายได้ต่อเดือน" className="space-y-2.5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Panel
              className="p-4"
              style={{ background: "rgba(139,92,246,0.10)", border: "1px solid rgba(139,92,246,0.42)" }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: BRAND_LIGHT }}>จ่ายจริง (จ่ายเงินสด)</span>
                <Crown className="h-4 w-4" style={{ color: BRAND }} />
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white" style={{ fontFamily: "Kanit, sans-serif" }}>
                {number(data.base.activePayingCustomers)}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--ui-text-secondary)" }}>
                Studio {number(data.base.directPayers)} · Bundle {number(data.base.bundlePayers)}
                {data.base.payingCanceling > 0 ? ` · รอหมดรอบ ${number(data.base.payingCanceling)}` : ""}
              </p>
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>MRR (รายได้/เดือน)</span>
                <BarChart3 className="h-4 w-4" style={{ color: BRAND }} />
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums" style={{ fontFamily: "Kanit, sans-serif" }}>
                {money(Math.round(data.base.activeMonthlyValue))}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--ui-text-muted)" }}>
                ต่ออายุ {money(Math.round(data.base.recurringMonthly))} · จ่ายล่วงหน้า {money(Math.round(data.base.prepaidMonthlyEquivalent))}
              </p>
            </Panel>

            <Panel className="p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: "var(--ui-text-secondary)" }}>รอเก็บเงินครั้งแรก (trial ผูกบัตรแล้ว)</span>
                <Hourglass className="h-4 w-4" style={{ color: SKY }} />
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums" style={{ fontFamily: "Kanit, sans-serif" }}>
                {number(rec.committedTrials.users)}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--ui-text-muted)" }}>
                {rec.committedTrials.users === 0
                  ? "ยังไม่มีบัญชีรอตัดเงินรอบแรก"
                  : `คาด ≈ ${money(Math.round(rec.committedTrials.expectedMonthlyThb))}/ด. · ตัด ${rec.committedTrials.earliestChargeDate ?? "—"}–${rec.committedTrials.latestChargeDate ?? "—"}`}
              </p>
            </Panel>

            <Panel
              className="p-4"
              style={rec.pastDue.users > 0 ? { background: "rgba(251,113,133,0.08)", border: "1px solid rgba(251,113,133,0.38)" } : surfaceStyle}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: rec.pastDue.users > 0 ? DANGER : "var(--ui-text-secondary)" }}>
                  บัตรเก็บไม่ผ่าน (past_due)
                </span>
                <AlertTriangle className="h-4 w-4" style={{ color: rec.pastDue.users > 0 ? DANGER : "var(--ui-text-muted)" }} />
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums" style={{ color: rec.pastDue.users > 0 ? DANGER : "var(--ui-text-primary)", fontFamily: "Kanit, sans-serif" }}>
                {number(rec.pastDue.users)}
              </div>
              <p className="mt-1 text-xs" style={{ color: "var(--ui-text-muted)" }}>
                {rec.pastDue.users === 0
                  ? "ไม่มีบัตรค้างชำระในขณะนี้"
                  : `ยังมีสิทธิ์ ${rec.pastDue.stillEntitled} · หลุดเป็น Free แล้ว ${rec.pastDue.lapsed}`}
              </p>
            </Panel>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-lg px-4 py-2.5 text-xs" style={{ ...surfaceStyle, color: "var(--ui-text-secondary)" }}>
            <span>ARR (เฉพาะต่ออัตโนมัติ): <b className="text-white">{money(Math.round(data.base.arr))}</b><TermTip term="ARR" /></span>
            <span>เงินรอส่งมอบ: <b className="text-white">{money(Math.round(data.base.deferredRevenue))}</b><TermTip term="เงินรอส่งมอบ" /></span>
            <span>Trial (ทดลอง): <b className="text-white">{number(data.base.trials)}</b> คน</span>
            <span className="inline-flex items-center gap-1"><Tag className="h-3 w-3" />Comped (แจกสิทธิ์): <b className="text-white">{number(data.base.comped)}</b> คน</span>
            <span>เติมเครดิตสะสม: <b className="text-white">{money(Math.round(data.base.creditRevenue))}</b> ({number(data.base.creditBuyers)} คน)</span>
          </div>
        </section>

        {/* ── Row 3: Cash Collected Trend & Revenue Source Mix ──────────────── */}
        <section className="grid gap-5 lg:grid-cols-[1.45fr_.55fr]" aria-labelledby="cash-title">
          <Panel className="p-6">
            <div className="grid gap-6 xl:grid-cols-[.34fr_.66fr]">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[.14em]" style={{ color: "var(--ui-text-muted)" }}>
                  Cash Collected (Stripe Net + Manual)
                </div>
                <h2 id="cash-title" className="mt-2 flex items-center text-lg font-semibold">
                  รายได้รวม {days} วัน<TermTip term="รายได้รวม" />
                </h2>
                <div className="mt-3 text-4xl font-bold tabular-nums sm:text-5xl" style={{ fontFamily: "Kanit, sans-serif" }}>
                  {money(data.cash.currentGross)}
                </div>
                <div
                  className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold"
                  style={{ color: data.cash.changePct == null ? "var(--ui-text-muted)" : data.cash.changePct >= 0 ? SUCCESS : DANGER }}
                >
                  {data.cash.changePct != null && (data.cash.changePct >= 0 ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />)}
                  {changeLabel(data.cash.changePct)} จาก {days} วันก่อน ({money(data.cash.previousGross)})
                </div>
                <dl className="mt-5 space-y-2.5 border-t pt-4 text-sm" style={{ borderColor: "var(--ui-divider)" }}>
                  <div className="flex justify-between"><dt style={{ color: "var(--ui-text-muted)" }}>เงินเข้าตลอดกาล</dt><dd className="font-semibold tabular-nums">{money(data.cash.lifetimeGross)}</dd></div>
                  <div className="flex justify-between"><dt style={{ color: "var(--ui-text-muted)" }}>รายการรับเงินสำเร็จ</dt><dd className="tabular-nums">{number(data.cash.transactions)} รายการ</dd></div>
                  <div className="flex justify-between"><dt style={{ color: "var(--ui-text-muted)" }}>ผู้จ่ายใหม่ / จ่ายซ้ำ</dt><dd className="tabular-nums">{number(data.cash.newPayers)} / {number(data.cash.repeatPayers)} คน</dd></div>
                  {data.cash.refunds > 0 && <div className="flex justify-between" style={{ color: DANGER }}><dt>หักคืนเงินแล้ว</dt><dd className="tabular-nums">-{money(data.cash.refunds)}</dd></div>}
                </dl>
              </div>
              <RevenueTrend data={data.cash.trend} />
            </div>
          </Panel>

          <Panel className="p-6">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[.14em]" style={{ color: "var(--ui-text-muted)" }}>
              <BarChart3 className="h-4 w-4" />เงินมาจากไหน ({days} วัน)
            </div>
            <div className="mt-5 space-y-4">
              {mixRows.length === 0 && (
                <p className="text-sm" style={{ color: "var(--ui-text-muted)" }}>ยังไม่มีรายการรับเงินในช่วงนี้</p>
              )}
              {mixRows.map((row) => (
                <div key={row.label}>
                  <div className="mb-1.5 flex items-center justify-between text-sm">
                    <span>{row.label}</span>
                    <b className="tabular-nums">{money(row.value)}</b>
                  </div>
                  <div className="h-2 rounded-full" style={{ background: "var(--ui-card-bg-2)" }}>
                    <div className="h-full rounded-full" style={{ width: `${(row.value / mixMax) * 100}%`, background: row.color }} />
                  </div>
                </div>
              ))}
            </div>
            {Math.abs(data.cash.mix.reconciliation) > 0.5 && (
              <div className="mt-5 flex items-start justify-between gap-3 rounded-lg p-3 text-xs" style={{ background: `${DANGER}14` }}>
                <span style={{ color: "var(--ui-text-secondary)" }}>ยอดรอตรวจทาน<TermTip term="ยอดรอตรวจ" /></span>
                <b style={{ color: DANGER }}>{money(data.cash.mix.reconciliation)}</b>
              </div>
            )}
          </Panel>
        </section>

        {/* ── Row 4 (#waterfall): MRR Movement Waterfall & MAPC Trend ──────── */}
        <section id="waterfall" className="grid gap-5 lg:grid-cols-2">
          <Panel className="p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-[.14em]" style={{ color: BRAND_LIGHT }}>
                MRR Waterfall &amp; โครงสร้างฐานรายได้<TermTip term="MRR Waterfall" />
              </div>
              <span className="text-xs" style={{ color: "var(--ui-text-muted)" }}>ช่วง {days} วัน</span>
            </div>
            <div className="mt-4 flex h-3 overflow-hidden rounded-full" style={{ background: "var(--ui-card-bg-2)" }}>
              <div style={{ width: `${recurringShare}%`, background: BRAND }} title={`ฐานต่ออายุ ${Math.round(recurringShare)}%`} />
              <div style={{ width: `${100 - recurringShare}%`, background: WARNING }} title={`จ่ายล่วงหน้า ${Math.round(100 - recurringShare)}%`} />
            </div>
            <div className="mt-2 flex justify-between text-xs" style={{ color: "var(--ui-text-secondary)" }}>
              <span>ฐานต่ออายุอัตโนมัติ <b style={{ color: BRAND_LIGHT }}>{Math.round(recurringShare)}%</b> ({money(Math.round(data.base.recurringMonthly))}/ด.)</span>
              <span>จ่ายครั้งเดียวไม่ต่อเอง <b style={{ color: WARNING }}>{Math.round(100 - recurringShare)}%</b> ({money(Math.round(data.base.prepaidMonthlyEquivalent))}/ด.)</span>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg p-3" style={{ background: "var(--ui-card-bg-2)" }}>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>+ New MRR (ลูกค้าใหม่)</div>
                <div className="mt-1 text-lg font-bold tabular-nums" style={{ color: SUCCESS }}>+{money(Math.round(wf.newMrr))}</div>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{number(wf.newCustomers)} คนบิลแรก</div>
              </div>
              <div className="rounded-lg p-3" style={{ background: "var(--ui-card-bg-2)" }}>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>+ ต่ออายุสำเร็จ</div>
                <div className="mt-1 text-lg font-bold tabular-nums" style={{ color: SKY }}>{money(Math.round(wf.renewalMrr))}</div>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{number(wf.renewalCustomers)} คนจ่ายซ้ำ</div>
              </div>
              <div className="rounded-lg p-3" style={{ background: "var(--ui-card-bg-2)" }}>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>เสี่ยงหลุด (กดยกเลิกแล้ว)</div>
                <div className="mt-1 text-lg font-bold tabular-nums" style={{ color: wf.atRiskCancelingMrr > 0 ? WARNING : "var(--ui-text-primary)" }}>
                  -{money(Math.round(wf.atRiskCancelingMrr))}
                </div>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>{number(wf.cancelingCustomers)} คนรอหมดรอบ</div>
              </div>
              <div className="rounded-lg p-3" style={{ background: "var(--ui-card-bg-2)" }}>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>เคยจ่ายแล้วหลุดสะสม</div>
                <div className="mt-1 text-lg font-bold tabular-nums" style={{ color: wf.lapsedPayers > 0 ? DANGER : "var(--ui-text-primary)" }}>
                  {number(wf.lapsedPayers)} คน
                </div>
                <div className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>past_due ตอนนี้ {number(wf.pastDueUsers)} คน</div>
              </div>
            </div>

            {data.base.prepaidExpiry.customers > 0 && (
              <div className="mt-4 rounded-lg px-3.5 py-2.5 text-xs" style={{ background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.28)", color: "#FDE68A" }}>
                <b>ปฏิทินหมดอายุแพ็กจ่ายครั้งเดียว:</b> {number(data.base.prepaidExpiry.customers)} คน
                {data.base.prepaidExpiry.firstMonth ? ` (${data.base.prepaidExpiry.firstMonth} → ${data.base.prepaidExpiry.lastMonth})` : ""}
                {data.base.prepaidExpiry.within90Days > 0 ? ` · ใกล้หมดใน 90 วัน ${number(data.base.prepaidExpiry.within90Days)} คน (${money(Math.round(data.base.prepaidExpiry.within90DaysMrr))}/ด.)` : ""}
              </div>
            )}
          </Panel>

          <Panel className="p-6">
            <div className="grid gap-5 md:grid-cols-[.45fr_.55fr] md:items-center">
              <div>
                <div className="text-xs font-semibold uppercase tracking-[.14em]" style={{ color: BRAND_LIGHT }}>สัญญาณนำ (Leading Signal)</div>
                <h2 className="mt-2 text-xl font-semibold" style={{ fontFamily: "Kanit, sans-serif" }}>MAPC กำลังไปทางไหน</h2>
                <p className="mt-1.5 text-xs leading-5" style={{ color: "var(--ui-text-secondary)" }}>
                  เงินบอกอดีต ส่วน MAPC บอกว่าลูกค้าจ่ายยังได้รับคุณค่าและจะต่ออายุรอบหน้าหรือไม่
                </p>
                <div className="mt-4 flex gap-6">
                  <div>
                    <span className="text-xs" style={{ color: "var(--ui-text-muted)" }}>MAPC รายเดือน</span>
                    <div className="mt-0.5 text-2xl font-semibold tabular-nums">{number(data.northStar.monthlyCreators)}</div>
                  </div>
                  <div>
                    <span className="text-xs" style={{ color: "var(--ui-text-muted)" }}>MAPC รายปี</span>
                    <div className="mt-0.5 text-2xl font-semibold tabular-nums">{number(data.northStar.annualCreators)}</div>
                  </div>
                </div>
              </div>
              <NorthStarTrend data={northStarHistory} />
            </div>

            <div className="mt-4 grid gap-2.5 border-t pt-4 sm:grid-cols-3" style={{ borderColor: "var(--ui-divider)" }}>
              {data.insights.map((insight) => (
                <div key={insight.title} className="rounded-lg p-2.5 text-xs" style={{ background: "var(--ui-card-bg-2)" }}>
                  <div className="font-semibold" style={{ color: insight.tone === "positive" ? SUCCESS : insight.tone === "attention" ? WARNING : "var(--ui-text-primary)" }}>
                    {insight.title}
                  </div>
                  <div className="mt-1 leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>{insight.detail}</div>
                </div>
              ))}
            </div>
          </Panel>
        </section>

        {/* ── Row 5 (#recovery): Money Leaks, Dunning Rescue & Attribution ─── */}
        <section id="recovery" className="grid gap-5 lg:grid-cols-3">
          {/* Card 1: Past-Due Dunning Accounts */}
          <Panel className="p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold" style={{ color: rec.pastDue.users > 0 ? DANGER : "var(--ui-text-primary)" }}>
                กู้บิลบัตรตัดไม่ผ่าน (past_due)
              </h3>
              <Link href="/admin/users" className="text-xs font-semibold hover:underline" style={{ color: BRAND_LIGHT }}>
                จัดการผู้ใช้ →
              </Link>
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--ui-text-muted)" }}>
              ลูกค้าที่ตั้งใจซื้อแล้วแต่ตัดบัตรไม่สำเร็จ (รวมคาด ≈ {money(Math.round(rec.pastDue.expectedMonthlyThb))}/เดือน)
            </p>
            {rec.pastDue.accounts.length === 0 ? (
              <div className="mt-4 rounded-lg p-4 text-center text-xs" style={{ background: "var(--ui-card-bg-2)", color: SUCCESS }}>
                ✓ ไม่มีรายการบัตรตัดไม่ผ่านในขณะนี้
              </div>
            ) : (
              <div className="mt-3 divide-y text-xs" style={{ borderColor: "var(--ui-divider)" }}>
                {rec.pastDue.accounts.slice(0, 6).map((acc) => (
                  <div key={acc.id} className="flex items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <Link href="/admin/users" className="block truncate font-semibold hover:underline" style={{ color: "var(--ui-text-primary)" }}>
                        {acc.name ? `${acc.name} · ` : ""}{acc.email}
                      </Link>
                      <span style={{ color: "var(--ui-text-muted)" }}>
                        {acc.plan} {acc.billingPeriod === "annual" ? "รายปี" : "รายเดือน"} · เตือนแล้ว {acc.remindersDelivered} ครั้ง
                      </span>
                    </div>
                    <span
                      className="shrink-0 rounded px-2 py-0.5 text-[10px] font-semibold"
                      style={acc.stillEntitled ? { background: `${WARNING}22`, color: WARNING } : { background: `${DANGER}22`, color: DANGER }}
                    >
                      {acc.stillEntitled ? "ยังมีสิทธิ์" : "กลับเป็น Free"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          {/* Card 2: Committed Trial & Checkout Abandonment */}
          <Panel className="p-5">
            <h3 className="flex items-center text-sm font-semibold">
              ไปป์ไลน์รอตัดบิล &amp; เปิดหน้าจ่ายแล้วถอย<TermTip term="Checkout Abandon" />
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg p-3" style={{ background: "var(--ui-card-bg-2)" }}>
                <div style={{ color: "var(--ui-text-muted)" }}>ผูกบัตร Trial ใหม่ ({days}d)</div>
                <div className="mt-1 text-xl font-bold tabular-nums">{number(rec.committedTrials.startedInWindow)} คน</div>
                <div className="mt-0.5 text-[11px]" style={{ color: SUCCESS }}>
                  ตัดเงินแรกผ่านแล้ว {number(rec.committedTrials.convertedInWindow)} คน
                </div>
              </div>
              <div className="rounded-lg p-3" style={{ background: "var(--ui-card-bg-2)" }}>
                <div style={{ color: "var(--ui-text-muted)" }}>เปิด Checkout ไม่จ่าย ({days}d)</div>
                <div className="mt-1 text-xl font-bold tabular-nums" style={{ color: rec.checkoutAbandonment.uniqueUsers > 0 ? WARNING : "var(--ui-text-primary)" }}>
                  {number(rec.checkoutAbandonment.uniqueUsers)} คน
                </div>
                <div className="mt-0.5 text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                  {number(rec.checkoutAbandonment.sessions)} ครั้ง · เปิดซ้ำ ≥2 รอบ {number(rec.checkoutAbandonment.repeatUsers)} คน
                </div>
              </div>
            </div>
            <div className="mt-3 rounded-lg p-3 text-xs space-y-1.5" style={{ background: "var(--ui-card-bg-2)", color: "var(--ui-text-secondary)" }}>
              <div className="font-semibold" style={{ color: "var(--ui-text-primary)" }}>แผนที่คนเปิดดูราคาแล้วถอย ({days} วัน):</div>
              <div className="flex justify-between"><span>PRO รายเดือน</span><b>{number(rec.checkoutAbandonment.proMonthlyUsers)} คน</b></div>
              <div className="flex justify-between"><span>PRO รายปี</span><b>{number(rec.checkoutAbandonment.proAnnualUsers)} คน</b></div>
              <div className="flex justify-between"><span>BUSINESS</span><b>{number(rec.checkoutAbandonment.businessUsers)} คน</b></div>
            </div>
          </Panel>

          {/* Card 3: Founding Seats, Coupons & Affiliate Attribution */}
          <Panel className="p-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">แคมเปญ คูปอง &amp; ช่องทางแนะนำ</h3>
              <Link href="/admin/coupons" className="text-xs font-semibold hover:underline" style={{ color: BRAND_LIGHT }}>
                จัดการคูปอง →
              </Link>
            </div>
            <div className="mt-3 rounded-lg p-3 text-xs" style={{ background: "var(--ui-card-bg-2)" }}>
              <div className="flex items-center justify-between">
                <span style={{ color: "var(--ui-text-secondary)" }}>Founding-100 ที่นั่งใช้แล้ว</span>
                <b className="tabular-nums">{number(rec.attribution.foundingUsed)} / {number(rec.attribution.foundingMax)}</b>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: "var(--ui-card-bg)" }}>
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.min(100, Math.round((100 * rec.attribution.foundingUsed) / Math.max(1, rec.attribution.foundingMax)))}%`,
                    background: BRAND,
                  }}
                />
              </div>
              <div className="mt-2 flex justify-between text-[11px]" style={{ color: "var(--ui-text-muted)" }}>
                <span>ยืนยันใน {days} วัน: +{number(rec.attribution.foundingConfirmedWindow)}</span>
                <span>ใช้คูปองลด {number(rec.attribution.couponDiscountWindow)} · แจกสิทธิ์ {number(rec.attribution.couponGrantWindow)}</span>
              </div>
            </div>

            <div className="mt-3 text-xs">
              <div className="mb-1.5 font-semibold" style={{ color: "var(--ui-text-secondary)" }}>Affiliate / Ref Code ยอดนิยม:</div>
              {rec.attribution.affiliates.length === 0 ? (
                <p style={{ color: "var(--ui-text-muted)" }}>ยังไม่มีผู้สมัครผูกรหัสแนะนำ</p>
              ) : (
                <div className="space-y-1.5">
                  {rec.attribution.affiliates.map((aff) => (
                    <div key={aff.refCode} className="flex items-center justify-between rounded px-2.5 py-1.5" style={{ background: "var(--ui-card-bg-2)" }}>
                      <span className="font-mono font-semibold" style={{ color: BRAND_LIGHT }}>{aff.refCode}</span>
                      <span style={{ color: "var(--ui-text-secondary)" }}>
                        สมัคร {number(aff.signups)} → จ่ายจริง <b style={{ color: SUCCESS }}>{number(aff.payers)}</b>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Panel>
        </section>

        {/* ── Row 6: AI Unit Economics & Credit Economy Slot ───────────────── */}
        {unitEconomicsSlot}

        {/* ── Row 7: Dynamic Action Signals + Optional Product Bets ────────── */}
        <section className="py-2" aria-labelledby="growth-title">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[.14em]" style={{ color: BRAND_LIGHT }}>
                <Rocket className="h-4 w-4" />Data-Driven Revenue Moves
              </div>
              <h2 id="growth-title" className="mt-2 text-2xl font-semibold sm:text-3xl" style={{ fontFamily: "Kanit, sans-serif" }}>
                ถ้าจะโตแบบก้าวกระโดด ทำอะไรต่อ
              </h2>
              <p className="mt-1 text-sm" style={{ color: "var(--ui-text-secondary)" }}>
                ลำดับความสำคัญคำนวณสดจากรูรั่วและพฤติกรรมจริงในระบบ (ปิดรูรั่วเงินที่มีอยู่ก่อน แล้วขยายฟีเจอร์ขายเพิ่ม)
              </p>
            </div>
            <div className="rounded-xl px-4 py-3 text-xs" style={{ background: `${BRAND}12`, border: `1px solid ${BRAND}40` }}>
              <div className="flex items-center gap-2 font-semibold" style={{ color: BRAND_LIGHT }}>
                <Lightbulb className="h-4 w-4" />คำตัดสินรอบนี้:
                <span className="text-white">{data.growthPlan.verdict}</span>
                {data.growthPlan.verdict.includes("Pre-sell") && <TermTip term="Pre-sell" />}
              </div>
            </div>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.dynamicSignals.map((sig) => (
              <SignalCard key={sig.id} signal={sig} />
            ))}
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={() => setShowProductRoadmap((v) => !v)}
              className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition hover:brightness-110"
              style={{ ...surfaceStyle, color: "var(--ui-text-secondary)" }}
            >
              {showProductRoadmap ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              {showProductRoadmap ? "ซ่อนแผนเดิมพันฟีเจอร์ระยะกลาง (Product Bets)" : "ดูแผนเดิมพันฟีเจอร์ระยะกลาง (Product Bets 4 ข้อ)"}
            </button>
            {showProductRoadmap && (
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {data.growthPlan.opportunities.map((item) => <OpportunityCard key={item.id} item={item} />)}
              </div>
            )}
          </div>
        </section>

        {/* ── Row 8: Off-Stripe Manual Payment Drawer Slot ─────────────────── */}
        {manualPaymentSlot}
      </div>
    </div>
  );
}
