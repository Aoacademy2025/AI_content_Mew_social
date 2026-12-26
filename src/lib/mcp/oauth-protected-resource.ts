const DEFAULT_SCOPES_SUPPORTED = ["openid", "profile", "email"] as const;
const DEFAULT_BEARER_METHODS_SUPPORTED = ["header"] as const;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Max-Age": "86400",
};

/**
 * Derive Clerk's Frontend API issuer URL from `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
 * (same decoding used by `@clerk/mcp-tools`: strip `pk_(live|test)_`, base64-decode,
 * strip trailing `$`).
 */
export function deriveClerkAuthServerUrl(publishableKey: string): string {
  const encoded = publishableKey.trim().replace(/^pk_(?:test|live)_/, "");
  const host = Buffer.from(encoded, "base64").toString("utf8").replace(/\$$/, "").trim();
  if (!host) {
    throw new Error("Invalid NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY environment variable");
  }
  return `https://${host}`;
}

/**
 * Resolve the trusted public origin for MCP OAuth Protected Resource Metadata (RFC 9728).
 * Behind a reverse proxy, `req.url` reflects the internal bind host (e.g. `127.0.0.1:3000`),
 * so `MCP_PUBLIC_ORIGIN` takes precedence instead of spoofable `Host` / `X-Forwarded-Host`.
 */
export function resolveMcpPublicOrigin(req: Request): string {
  const configured = process.env.MCP_PUBLIC_ORIGIN?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  return new URL(req.url).origin;
}

/**
 * Build an RFC 9728 OAuth Protected Resource Metadata response whose `resource` matches
 * the exact MCP endpoint URL (`${origin}${resourcePath}`), as required by strict MCP
 * OAuth DCR clients (e.g. ChatGPT Apps & Connectors) alongside Claude connectors.
 */
export function buildMcpProtectedResourceResponse(req: Request, resourcePath: string): Response {
  const publishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!publishableKey) {
    throw new Error("Missing NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY environment variable");
  }
  const normalizedPath = resourcePath.startsWith("/") ? resourcePath : `/${resourcePath}`;
  const origin = resolveMcpPublicOrigin(req);
  const authServerUrl = deriveClerkAuthServerUrl(publishableKey);

  const metadata = {
    resource: `${origin}${normalizedPath}`,
    authorization_servers: [authServerUrl],
    bearer_methods_supported: [...DEFAULT_BEARER_METHODS_SUPPORTED],
    scopes_supported: [...DEFAULT_SCOPES_SUPPORTED],
    token_types_supported: ["urn:ietf:params:oauth:token-type:access_token"],
    token_introspection_endpoint: `${authServerUrl}/oauth/token`,
    token_introspection_endpoint_auth_methods_supported: [
      "client_secret_post",
      "client_secret_basic",
    ],
    jwks_uri: `${authServerUrl}/.well-known/jwks.json`,
    authorization_data_types_supported: ["oauth_scope"],
    authorization_data_locations_supported: ["header", "body"],
    key_challenges_supported: [
      {
        challenge_type: "urn:ietf:params:oauth:pkce:code_challenge",
        challenge_algs: ["S256"],
      },
    ],
    service_documentation: "https://clerk.com/docs",
  };

  return Response.json(metadata, {
    headers: {
      "Cache-Control": "max-age=3600",
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

export function mcpMetadataOptionsResponse(): Response {
  return new Response(null, {
    status: 200,
    headers: CORS_HEADERS,
  });
}
