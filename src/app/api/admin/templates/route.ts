import { adminOverview, adminRequest, createOrLaunch } from "@/lib/ai-template-admin.server";

export function GET(request: Request) {
  return adminRequest(request, adminOverview);
}

export function POST(request: Request) {
  return adminRequest(request, actor => createOrLaunch(request, actor));
}
