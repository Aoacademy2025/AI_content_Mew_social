import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { notFound, redirect } from "next/navigation";
import { MineLook } from "@/components/template-shop/look";
import { MyTemplates } from "@/components/templates/MyTemplates";
import { getMyTemplates, templateSession } from "@/lib/ai-templates.server";

export const dynamic = "force-dynamic";
export const metadata = { title: "My Templates", robots: { index: false } };

export default async function MyTemplatesPage() {
  if (!templateStoreEnabled) notFound();
  const session = await templateSession();
  if (session.status === 401) redirect("/login?redirect_url=%2Fmy-templates");
  if (session.status !== 200) return <MineLook items={null} classic={<p role="alert">บัญชีนี้เข้าใช้ My Templates ไม่ได้</p>} />;
  const items = await getMyTemplates(session.viewer);
  return <MineLook items={items} classic={<MyTemplates items={items} />} />;
}
