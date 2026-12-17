import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { teamTemplateFile } from "@/lib/template-team.server";
import { serveTemplateFile, templateFileError } from "@/lib/ai-template-storage.server";
import { publishedTemplateVersion, templateVersionParam } from "@/lib/ai-templates.server";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!templateStoreEnabled) return serveTemplateFile(request, "preview", () => teamTemplateFile(slug));
  const id = templateVersionParam(request);
  if (id === null) return templateFileError(400);
  return serveTemplateFile(request, "preview", async () => {
    const template = await prisma.aiTemplate.findUnique({ where: { slug }, include: { currentVersion: true } });
    const version = template && publishedTemplateVersion(template);
    return id && id !== version?.id ? null : version;
  });
}

export const HEAD = GET;
