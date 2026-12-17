import { AdminTemplates } from "@/components/templates/AdminTemplates";
import { adminOverview, templateAdmin } from "@/lib/ai-template-admin.server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin Templates", robots: { index: false } };

export default async function AdminTemplatesPage() {
  const initial = await templateAdmin().then(adminOverview).catch(() => null);
  return initial ? <AdminTemplates initial={initial} /> : <p role="alert">เปิดรายการไม่ได้ กรุณาตรวจสิทธิ์ผู้ดูแลระบบแล้วโหลดหน้านี้อีกครั้ง</p>;
}
