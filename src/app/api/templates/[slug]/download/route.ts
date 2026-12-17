import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { teamTemplateFile } from "@/lib/template-team.server";
import { serveTemplateFile, templateFileError } from "@/lib/ai-template-storage.server";
import { ownedTemplateVersion, templateSession, templateVersionParam } from "@/lib/ai-templates.server";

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
    return serveTemplateFile(request, "zip", () => ownedTemplateVersion(session.viewer, slug, id));
  } catch {
    return templateFileError(503);
  }
}

export const HEAD = GET;
