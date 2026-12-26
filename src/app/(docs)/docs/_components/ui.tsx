"use client";

import { AlertTriangle, Info, CheckCircle2, Lightbulb, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGuideKit } from "@/components/guide/guide-kit";

/** การ์ดหัวข้อย่อยภายในหน้า — สะอาด ใช้ token */
export function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.Section title={title}>{children}</kit.Section>;
  return (
    <section className="premium-card p-5 md:p-6">
      <div className="mb-3.5 flex items-center gap-2.5">
        {icon && (
          <span
            className="flex h-8 w-8 items-center justify-center rounded-lg"
            style={{ background: "hsl(262 83% 58% / 0.12)", border: "1px solid hsl(262 83% 58% / 0.28)" }}
          >
            {icon}
          </span>
        )}
        <h2 className="text-[16px] font-bold tracking-tight" style={{ color: "var(--ui-text-primary)" }}>{title}</h2>
      </div>
      <div className="space-y-3.5 text-[13.5px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>{children}</div>
    </section>
  );
}

/** ภาพแคปหน้าจอจริงพร้อมกรอบ Browser สะอาดตา + จุดสังเกตสำหรับมือใหม่ */
export function DocScreenshot({
  src,
  alt,
  caption,
  highlights,
}: {
  src: string;
  alt: string;
  caption?: string;
  highlights?: string[];
}) {
  const kit = useGuideKit();
  if (kit) return <kit.DocScreenshot src={src} alt={alt} caption={caption} highlights={highlights} />;
  return (
    <figure
      className="overflow-hidden rounded-2xl"
      style={{
        background: "hsl(250 24% 7%)",
        border: "1px solid hsl(262 83% 62% / 0.28)",
        boxShadow: "0 16px 40px rgba(0, 0, 0, 0.45)",
      }}
    >
      <div
        className="flex items-center justify-between gap-2 px-3.5 py-2 text-[11px]"
        style={{
          background: "hsl(250 20% 10%)",
          borderBottom: "1px solid hsl(0 0% 100% / 0.07)",
          color: "var(--ui-text-muted)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-400/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
          <span className="ml-2 font-medium text-violet-200/85 truncate">{alt}</span>
        </div>
        <span className="inline-flex items-center gap-1 text-[10px] text-violet-300/80 shrink-0">
          <Sparkles className="h-3 w-3" /> หน้าจอใช้งานจริง
        </span>
      </div>

      <div className="bg-[#09090E]">
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className="block w-full h-auto"
        />
      </div>

      {(caption || (highlights && highlights.length > 0)) && (
        <figcaption
          className="px-4 py-3 space-y-2 text-[12px]"
          style={{
            background: "hsl(250 22% 9%)",
            borderTop: "1px solid hsl(0 0% 100% / 0.06)",
          }}
        >
          {caption && (
            <p className="leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>
              {caption}
            </p>
          )}
          {highlights && highlights.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {highlights.map((item, idx) => (
                <span
                  key={item}
                  className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium"
                  style={{
                    background: "hsl(262 83% 58% / 0.12)",
                    border: "1px solid hsl(262 83% 58% / 0.25)",
                    color: "#DDD4FF",
                  }}
                >
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-violet-500/30 text-[10px] font-bold text-white">
                    {idx + 1}
                  </span>
                  {item}
                </span>
              ))}
            </div>
          )}
        </figcaption>
      )}
    </figure>
  );
}

export function QuickGrid({ children }: { children: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.QuickGrid>{children}</kit.QuickGrid>;
  return <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
}

export function FeatureCard({
  badge,
  title,
  children,
}: {
  badge?: string;
  title: string;
  children: React.ReactNode;
}) {
  const kit = useGuideKit();
  if (kit) return <kit.FeatureCard badge={badge} title={title}>{children}</kit.FeatureCard>;
  return (
    <div
      className="rounded-xl p-4 space-y-1.5"
      style={{
        background: "var(--ui-card-bg-2)",
        border: "1px solid var(--ui-divider)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13.5px] font-bold" style={{ color: "var(--ui-text-primary)" }}>
          {title}
        </p>
        {badge && (
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold"
            style={{
              background: "hsl(262 83% 58% / 0.16)",
              border: "1px solid hsl(262 83% 58% / 0.32)",
              color: "#D8CCFF",
            }}
          >
            {badge}
          </span>
        )}
      </div>
      <div className="text-[12.5px] leading-relaxed" style={{ color: "var(--ui-text-muted)" }}>
        {children}
      </div>
    </div>
  );
}

export function Step({ num, title, children }: { num: number | string; title: string; children: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.Step num={num} title={title}>{children}</kit.Step>;
  return (
    <div className="flex gap-3.5">
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[12px] font-bold text-violet-200"
        style={{ background: "hsl(262 83% 58% / 0.14)", border: "1px solid hsl(262 83% 58% / 0.30)" }}
      >
        {num}
      </span>
      <div className="flex-1 pt-0.5">
        <h3 className="mb-1 text-[13.5px] font-bold" style={{ color: "var(--ui-text-primary)" }}>{title}</h3>
        <div className="space-y-1.5 text-[13px]" style={{ color: "var(--ui-text-secondary)" }}>{children}</div>
      </div>
    </div>
  );
}

export function PipelineRow({ num, name, desc }: { num: number; name: string; desc: string }) {
  const kit = useGuideKit();
  if (kit) return <kit.PipelineRow num={num} name={name} desc={desc} />;
  return (
    <div className="flex items-start gap-3 py-2">
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-bold text-violet-300"
        style={{ background: "hsl(262 83% 58% / 0.10)", border: "1px solid hsl(262 83% 58% / 0.25)" }}
      >
        {String(num).padStart(2, "0")}
      </span>
      <div className="min-w-0 pt-0.5">
        <p className="text-[13px] font-bold" style={{ color: "var(--ui-text-primary)" }}>{name}</p>
        <p className="mt-0.5 text-[12px]" style={{ color: "var(--ui-text-muted)" }}>{desc}</p>
      </div>
    </div>
  );
}

export function ApiRow({ name, required, desc, link, linkLabel }: { name: string; required?: boolean; desc: string; link?: string; linkLabel?: string }) {
  const kit = useGuideKit();
  if (kit) return <kit.ApiRow name={name} required={required} desc={desc} link={link} linkLabel={linkLabel} />;
  return (
    <div className="rounded-xl p-3.5" style={{ background: "var(--ui-card-bg-2)", border: "1px solid var(--ui-divider)" }}>
      <div className="mb-1 flex items-start justify-between gap-3">
        <p className="text-[13px] font-bold" style={{ color: "var(--ui-text-primary)" }}>{name}</p>
        <span
          className={cn("shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide", required ? "text-violet-200" : "")}
          style={
            required
              ? { background: "hsl(262 83% 58% / 0.15)", border: "1px solid hsl(262 83% 58% / 0.35)" }
              : { background: "hsl(0 0% 100% / 0.05)", border: "1px solid var(--ui-divider)", color: "var(--ui-text-muted)" }
          }
        >
          {required ? "จำเป็น" : "ตัวเลือก"}
        </span>
      </div>
      <p className="text-[12px]" style={{ color: "var(--ui-text-muted)" }}>{desc}</p>
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-violet-300 hover:text-violet-200"
        >
          → {linkLabel ?? link}
        </a>
      )}
    </div>
  );
}

type CalloutKind = "warn" | "info" | "tip";
const CALLOUT: Record<CalloutKind, { icon: React.ElementType; fg: string; bg: string; bd: string }> = {
  warn: { icon: AlertTriangle, fg: "hsl(35 95% 75%)", bg: "hsl(35 100% 50% / 0.08)", bd: "hsl(35 100% 50% / 0.30)" },
  info: { icon: Info,          fg: "hsl(262 83% 80%)", bg: "hsl(262 83% 58% / 0.08)", bd: "hsl(262 83% 58% / 0.28)" },
  tip:  { icon: Lightbulb,     fg: "hsl(160 70% 72%)", bg: "hsl(160 70% 45% / 0.08)", bd: "hsl(160 70% 45% / 0.28)" },
};
export function Callout({ kind = "info", children }: { kind?: CalloutKind; children: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.Callout kind={kind}>{children}</kit.Callout>;
  const c = CALLOUT[kind];
  const Icon = c.icon;
  return (
    <div className="flex gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px]" style={{ background: c.bg, border: `1px solid ${c.bd}` }}>
      <Icon className="mt-px h-4 w-4 shrink-0" style={{ color: c.fg }} />
      <div className="leading-relaxed" style={{ color: c.fg }}>{children}</div>
    </div>
  );
}

/** ลิงก์ไปตั้งค่า key ที่ /settings (in-app) */
export function KeyLink({ children = "ไปที่ ตั้งค่าบัญชี → คีย์เชื่อมต่อ (API)" }: { children?: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.KeyLink>{children}</kit.KeyLink>;
  return (
    <a href="/settings?tab=api-keys" className="font-semibold text-violet-300 underline-offset-2 hover:underline">{children}</a>
  );
}

export function Tips({ children }: { children: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.Tips>{children}</kit.Tips>;
  return <ul className="space-y-2">{children}</ul>;
}
export function Tip({ children }: { children: React.ReactNode }) {
  const kit = useGuideKit();
  if (kit) return <kit.Tip>{children}</kit.Tip>;
  return (
    <li className="flex items-start gap-2.5">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" strokeWidth={2.5} />
      <span className="text-[13px] leading-relaxed" style={{ color: "var(--ui-text-secondary)" }}>{children}</span>
    </li>
  );
}
