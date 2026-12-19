import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { prisma } from "@/lib/prisma";
import { getPublicTemplates, templateSession } from "@/lib/ai-templates.server";
import type { TemplateStarterResponse } from "@/lib/ai-template-funnel";

// HERO-206: the dashboard "รับฟรี 2 ชุด" card. Shows the free templates to a
// signed-in account that has never unlocked one. The claim itself goes through
// the existing POST /api/templates/[slug]/unlock (same-origin + confirmation).
const none: TemplateStarterResponse = { show: false, items: [] };

function reply(body: TemplateStarterResponse) {
  return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
}

export async function GET() {
  if (!templateStoreEnabled) return reply(none);
  try {
    const session = await templateSession();
    if (session.status !== 200) return reply(none);
    const owned = await prisma.aiTemplateUnlock.findFirst({ where: { userId: session.viewer.id }, select: { id: true } });
    if (owned) return reply(none);
    const items = (await getPublicTemplates())
      .filter(item => item.price === 0)
      .map(({ slug, title, category, versionId }) => ({ slug, title, category, versionId }));
    return reply(items.length ? { show: true, items } : none);
  } catch {
    return reply(none);
  }
}
