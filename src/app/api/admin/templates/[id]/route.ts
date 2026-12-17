import { adminRequest, editTemplate } from "@/lib/ai-template-admin.server";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminRequest(request, async actor => editTemplate(request, actor, (await params).id));
}
