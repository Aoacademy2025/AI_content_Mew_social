// RFC 9728 root OAuth Protected Resource Metadata fallback for `/api/mcp`.
import {
  buildMcpProtectedResourceResponse,
  mcpMetadataOptionsResponse,
} from "@/lib/mcp/oauth-protected-resource";

export const runtime = "nodejs";

export function GET(req: Request): Response {
  return buildMcpProtectedResourceResponse(req, "/api/mcp");
}

export function OPTIONS(): Response {
  return mcpMetadataOptionsResponse();
}
