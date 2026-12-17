import { adminRequest, uploadVersion } from "@/lib/ai-template-admin.server";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminRequest(request, async actor => uploadVersion(request, actor, (await params).id), true);
}
