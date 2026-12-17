import { adminFile } from "@/lib/ai-template-admin.server";

export async function GET(request: Request, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  const { id, versionId } = await params;
  return adminFile(request, id, versionId, "zip");
}

export const HEAD = GET;
