import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { templateTeamRole } from "@/lib/template-team.server";

export const metadata = { title: "Admin Templates", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function AdminTemplatesPage() {
  if (await templateTeamRole() !== "ADMIN") notFound();
  const versions = await prisma.aiTemplateVersion.findMany({
    orderBy: { template: { launchNumber: "asc" } },
    select: {
      id: true, version: true, withdrawnAt: true, publishedAt: true, zipSha256: true, previewSha256: true,
      template: { select: { title: true, launchNumber: true } },
    },
  });
  return (
    <main className="mx-auto max-w-4xl space-y-5 p-6">
      <h1 className="text-2xl font-semibold">ตรวจรุ่น AI Templates</h1>
      <p>รอบทดสอบภายใน · {versions.length} รุ่น · ปิดการขายและการตัดเครดิต</p>
      <Link className="inline-block font-medium text-primary underline" href="/templates">ดูตัวอย่างและดาวน์โหลดในหน้าทีม</Link>
      {versions.map(v => (
        <details key={v.id} className="rounded-xl border border-border p-4">
          <summary className="cursor-pointer">
            {v.template.launchNumber} · {v.template.title} · v{v.version} · {v.withdrawnAt ? "ถอนแล้ว" : v.publishedAt ? "เคยเผยแพร่" : "ร่าง"}
          </summary>
          <div className="mt-3 space-y-1 break-all font-mono text-xs">
            <p>ID {v.id}</p><p>ZIP SHA-256 {v.zipSha256}</p><p>MP4 SHA-256 {v.previewSha256}</p>
          </div>
        </details>
      ))}
    </main>
  );
}
