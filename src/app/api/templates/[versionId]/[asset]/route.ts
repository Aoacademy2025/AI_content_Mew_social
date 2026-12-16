import { serveTemplateFile, templateFileError } from "@/lib/ai-template-storage.server";
import { teamTemplateFile } from "@/lib/template-team.server";

export async function GET(request: Request, { params }: { params: Promise<{ versionId: string; asset: string }> }) {
  const { versionId, asset } = await params;
  if (asset !== "preview" && asset !== "download") return templateFileError(404);
  return serveTemplateFile(request, asset === "preview" ? "preview" : "zip", () => teamTemplateFile(versionId));
}

export const HEAD = GET;
