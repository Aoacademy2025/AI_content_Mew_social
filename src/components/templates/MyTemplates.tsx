import Link from "next/link";
import { ArrowRight, Download, FileArchive, FolderOpen } from "lucide-react";
import type { getMyTemplates } from "@/lib/ai-templates.server";

type Items = Awaited<ReturnType<typeof getMyTemplates>>;

const focus = "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary";
const date = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });

function fileSize(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function TemplateItem({ item }: { item: Items[number] }) {
  const { template, versionId, price, createdAt } = item;
  const { slug, title, category, currentVersionId, versions } = template;
  // Prefer the team's active release even after a rollback.
  const current = versions.find(v => v.id === currentVersionId);
  const releases = current ? [current, ...versions.filter(v => v !== current)] : versions;

  return (
    <article className="overflow-hidden rounded-2xl border border-border bg-card [overflow-wrap:anywhere]">
      <header className="flex items-start gap-3 p-4 sm:p-5">
        <span className="rounded-xl bg-primary/10 p-3 text-primary">
          <FileArchive aria-hidden className="size-6" />
        </span>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{category}</p>
          <h2 className="my-1 text-lg font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">
            ปลดล็อกเมื่อ <time dateTime={createdAt.toISOString()}>{date.format(createdAt)}</time>
            {" · "}{price === 0 ? "รับฟรี" : `${price} เครดิต`}
          </p>
        </div>
      </header>
      {!releases.length && (
        <p className="border-t border-border p-4 text-sm sm:px-5">
          ยังไม่มีรุ่นที่พร้อมให้ดาวน์โหลด คุณยังมีสิทธิ์ในเทมเพลตนี้ กรุณากลับมาตรวจสอบอีกครั้ง
        </p>
      )}
      {releases.map(v => (
        <div key={v.id} className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 text-sm">
              <strong>รุ่น {v.version}</strong>
              {v === current && <span className="font-medium text-primary">รุ่นปัจจุบัน</span>}
              {v.id === versionId && <span className="text-muted-foreground">รุ่นที่ปลดล็อก</span>}
            </div>
            {v.releaseNotes && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{v.releaseNotes}</p>}
          </div>
          <a
            href={`/api/templates/${encodeURIComponent(slug)}/download?versionId=${encodeURIComponent(v.id)}`}
            aria-label={`ดาวน์โหลด ZIP ${title} รุ่น ${v.version}`}
            className={`${focus} flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-medium ${v === current
              ? "bg-primary text-primary-foreground hover:bg-primary/90"
              : "border border-border hover:bg-muted"}`}
          >
            <Download aria-hidden className="size-4" />
            ดาวน์โหลด ZIP · {fileSize(v.zipBytes)}
          </a>
        </div>
      ))}
    </article>
  );
}

export function MyTemplates({ items }: { items: Items }) {
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-6 text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">My Templates</h1>
          <p className="mt-1 text-sm text-muted-foreground">ดาวน์โหลดซ้ำและรับอัปเดตฟรี แม้เปลี่ยนแพ็กเกจหรือหมดสมาชิก</p>
        </div>
        <Link href="/templates" className={`${focus} inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm font-medium hover:bg-muted`}>
          ดู AI Templates <ArrowRight aria-hidden className="size-4" />
        </Link>
      </header>

      {items.length ? items.map(item => <TemplateItem key={item.template.slug} item={item} />) : (
        <div className="rounded-2xl border border-dashed border-border px-4 py-14 text-center">
          <FolderOpen className="mx-auto mb-4 size-10 text-primary" aria-hidden />
          <h2 className="font-semibold">ยังไม่มีเทมเพลตในคลัง</h2>
          <p className="mt-1 text-sm text-muted-foreground">เลือกเทมเพลตจาก AI Templates แล้วกดรับฟรีหรือปลดล็อก ชุดที่เลือกจะมาอยู่ที่นี่</p>
        </div>
      )}

      <footer className="space-y-2 text-sm leading-relaxed text-muted-foreground">
        <p>ใช้คลิปสร้างรายได้และรับงานลูกค้าได้ ห้ามแจกหรือขายต่อไฟล์ต้นฉบับของ HERO โปรดตรวจเงื่อนไขของส่วนประกอบแต่ละรายการใน ZIP</p>
        <p>
          หากดาวน์โหลดไม่สำเร็จ ให้ลองอีกครั้งโดยไม่เสียเครดิตเพิ่ม หรือ
          <a href="https://support.mewsocial.com" target="_blank" rel="noopener noreferrer" className={`${focus} ml-1 font-medium text-foreground underline underline-offset-4`}>
            แจ้งปัญหาพร้อมชื่อเทมเพลตและรุ่น
          </a>
        </p>
      </footer>
    </div>
  );
}
