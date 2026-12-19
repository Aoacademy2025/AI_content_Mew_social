import { AdminTemplates } from "@/components/templates/AdminTemplates";
import { adminOverview, templateAdmin } from "@/lib/ai-template-admin.server";
import { readTemplateFunnel } from "@/lib/ai-template-funnel.server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin Templates", robots: { index: false } };

export default async function AdminTemplatesPage() {
  const initial = await templateAdmin().then(adminOverview).catch(() => null);
  // Read only after the admin check above succeeded (HERO-206 funnel, counts only).
  const funnel = initial ? await readTemplateFunnel().catch(() => null) : null;
  return initial ? <AdminTemplates initial={initial} funnel={funnel} /> : <p role="alert">เปิดรายการไม่ได้ กรุณาตรวจสิทธิ์ผู้ดูแลระบบแล้วโหลดหน้านี้อีกครั้ง</p>;
}
