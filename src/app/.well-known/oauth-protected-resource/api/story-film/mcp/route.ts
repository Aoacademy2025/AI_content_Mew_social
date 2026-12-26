// RFC 9728 path-suffixed OAuth Protected Resource Metadata for internal `/api/story-film/mcp`.
import {
  buildMcpProtectedResourceResponse,
  mcpMetadataOptionsResponse,
} from "@/lib/mcp/oauth-protected-resource";

export const runtime = "nodejs";

export function GET(req: Request): Response {
  return buildMcpProtectedResourceResponse(req, "/api/story-film/mcp");
}

export function OPTIONS(): Response {
  return mcpMetadataOptionsResponse();
}
