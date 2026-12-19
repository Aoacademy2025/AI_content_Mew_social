import { prisma } from "@/lib/prisma";
import { recordTelemetryEvent } from "@/lib/telemetry";
import {
  summarizeTemplateFunnel,
  TEMPLATE_FUNNEL_EVENT_NAMES,
  type TemplateFunnelEventName,
  type TemplateFunnelSummary,
} from "@/lib/ai-template-funnel";

/** Record a server-side funnel event. Never throws: telemetry must not fail an unlock or a download. */
export async function recordTemplateFunnelEvent(
  userId: string | null,
  name: TemplateFunnelEventName,
  status: string,
  properties: { slug?: string; price?: number } = {},
): Promise<void> {
  try {
    await recordTelemetryEvent(userId, {
      name,
      category: "product",
      source: "server",
      status,
      properties,
    });
  } catch {
    // Swallowed on purpose.
  }
}

export const TEMPLATE_FUNNEL_WINDOW_DAYS = 14;

export async function readTemplateFunnel(days = TEMPLATE_FUNNEL_WINDOW_DAYS): Promise<TemplateFunnelSummary & { days: number }> {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await prisma.telemetryEvent.findMany({
    where: { name: { in: [...TEMPLATE_FUNNEL_EVENT_NAMES] }, createdAt: { gte: since } },
    select: { name: true, status: true, userId: true, sessionId: true, user: { select: { role: true } } },
    take: 50_000,
  });
  return {
    days,
    ...summarizeTemplateFunnel(rows.map(({ user, ...row }) => ({ ...row, role: user?.role ?? null }))),
  };
}
