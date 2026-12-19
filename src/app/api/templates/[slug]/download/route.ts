import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { teamTemplateFile } from "@/lib/template-team.server";
import { serveTemplateFile, templateFileError } from "@/lib/ai-template-storage.server";
import { ownedTemplateVersion, templateSession, templateVersionParam } from "@/lib/ai-templates.server";
import { isCountableDownload, TEMPLATE_FUNNEL_EVENTS } from "@/lib/ai-template-funnel";
import { recordTemplateFunnelEvent } from "@/lib/ai-template-funnel.server";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    if (!templateStoreEnabled) {
      const { slug: versionId } = await params;
      return serveTemplateFile(request, "zip", () => teamTemplateFile(versionId));
    }
    const session = await templateSession();
    if (session.status !== 200) return templateFileError(session.status);
    const { slug } = await params;
    const id = templateVersionParam(request);
    if (id === null) return templateFileError(400);
    const response = await serveTemplateFile(request, "zip", () => ownedTemplateVersion(session.viewer, slug, id));
    // HERO-206 funnel: one event per file fetch (HEAD probes and later Range chunks skipped).
    if (isCountableDownload(request.method, request.headers.get("range"))) {
      await recordTemplateFunnelEvent(session.viewer.id, TEMPLATE_FUNNEL_EVENTS.download,
        response.ok ? "ok" : "http_" + response.status, { slug });
    }
    return response;
  } catch {
    return templateFileError(503);
  }
}

export const HEAD = GET;
