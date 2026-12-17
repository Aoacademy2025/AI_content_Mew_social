import { adminRequest, versionAction } from "@/lib/ai-template-admin.server";

export function POST(request: Request, { params }: { params: Promise<{ id: string; versionId: string }> }) {
  return adminRequest(request, async actor => {
    const { id, versionId } = await params;
    return versionAction(request, actor, id, versionId);
  });
}
