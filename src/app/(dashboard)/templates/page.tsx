import { Download } from "lucide-react";
import { notFound } from "next/navigation";
import { TemplatePreview } from "@/components/templates/TemplatePreview";
import { teamTemplates } from "@/lib/template-team.server";

export const metadata = { title: "AI Templates · HERO AI", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function TeamTemplatesPage() {
  const items = await teamTemplates();
  if (!items) notFound();

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 md:px-8">
      <header className="mb-7 space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">AI Templates</h1>
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">เฉพาะทีมมิว</span>
        </div>
        <p>ดูตัวอย่างแล้วดาวน์โหลด ZIP ได้โดยไม่หักเครดิต ชุดทดสอบนี้ยังไม่เปิดขาย กรุณาเก็บไฟล์ไว้ภายในทีม</p>
        <p className="text-sm text-muted-foreground">
          แตกไฟล์ในโฟลเดอร์ใหม่ เปิด README.md แล้วทำตามขั้นตอนสำหรับ Codex บน Mac หรือ Windows
          · Claude Code ยังอยู่ระหว่างทดสอบ
        </p>
      </header>
      {!items.length && <p role="status">ยังไม่มีชุดทดสอบพร้อมให้ดาวน์โหลด</p>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4 xl:grid-cols-5">
        {items.map(({ id, template, version, zipBytes }) => (
          <article key={id} className="flex min-w-0 flex-col gap-2 [overflow-wrap:anywhere]">
            <TemplatePreview versionId={id} title={template.title} />
            <p className="mt-1 text-xs text-muted-foreground">{String(template.launchNumber).padStart(2, "0")} · {template.category} · v{version}</p>
            <h2 className="font-semibold">{template.title}</h2>
            <details className="mb-1 text-sm">
              <summary className="cursor-pointer text-muted-foreground">สิ่งที่ต้องเตรียม</summary>
              <p className="mt-2">{template.requirements}</p>
              <p>{template.tools}</p>
            </details>
            <a className="mt-auto flex min-h-11 flex-wrap items-center justify-center gap-1.5 rounded-xl bg-primary px-2 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
              href={"/api/templates/" + encodeURIComponent(id) + "/download"} download
              aria-label={"ดาวน์โหลด ZIP " + template.title}>
              <Download className="size-4" aria-hidden /> ZIP · {(zipBytes / 1048576).toFixed(1)} MB
            </a>
          </article>
        ))}
      </div>
    </main>
  );
}
