// Legacy OAuth Protected Resource Metadata path kept compatible for existing MCP connectors.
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
