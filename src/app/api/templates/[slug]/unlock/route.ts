import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { z } from "zod";
import type { TemplateUnlockResponse } from "@/lib/ai-template-contract";
import { unlockTemplate } from "@/lib/ai-template-unlock.server";
import { templateSameOrigin, templateSession } from "@/lib/ai-templates.server";
import { TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import { recordTemplateFunnelEvent } from "@/lib/ai-template-funnel.server";

const confirmation = z.object({
  versionId: z.string().min(1).max(128),
  expectedPrice: z.number().int().min(0).max(2_147_483_647),
}).strict();

function reply(status: number, body: TemplateUnlockResponse) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!templateStoreEnabled) return reply(404, { ok: false, error: "not_available" });
  try {
    if (!templateSameOrigin(request)) return reply(403, { ok: false, error: "forbidden" });
    const session = await templateSession();
    if (session.status !== 200) {
      return reply(session.status, { ok: false, error: session.status === 401 ? "unauthorized" : "forbidden" });
    }
    const input = confirmation.safeParse(await request.json().catch(() => null));
    if (!input.success) return reply(400, { ok: false, error: "invalid_confirmation" });
    const slug = (await params).slug;
    const result = await unlockTemplate(session.viewer, slug, input.data);
    // HERO-206 funnel: outcome only (ok / error code), never the wallet balance.
    await recordTemplateFunnelEvent(session.viewer.id, TEMPLATE_FUNNEL_EVENTS.unlock,
      result.body.ok ? "ok" : result.body.error, { slug, price: input.data.expectedPrice });
    return reply(result.status, result.body);
  } catch {
    return reply(503, { ok: false, error: "unavailable" });
  }
}
