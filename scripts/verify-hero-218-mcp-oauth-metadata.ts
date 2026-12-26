#!/usr/bin/env tsx
/**
 * HERO-218 regression verification:
 *   RFC 9728 OAuth Protected Resource Metadata for MCP (/api/mcp & /api/story-film/mcp)
 *   so strict OAuth DCR clients (ChatGPT Apps & Connectors Web/Mobile) and Claude connectors
 *   both pass discovery and resource-URL validation.
 */
import fs from "node:fs";
import path from "node:path";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    passed += 1;
    console.log(`  PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  // Deterministic test Clerk publishable key: base64("clerk.studio.heroaiengine.com$")
  const prevPk = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const prevOrigin = process.env.MCP_PUBLIC_ORIGIN;
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_live_Y2xlcmsuc3R1ZGlvLmhlcm9haWVuZ2luZS5jb20k";
  process.env.MCP_PUBLIC_ORIGIN = "https://studio.heroaiengine.com/";

  try {
    console.log("[1] Shared RFC 9728 metadata helper (src/lib/mcp/oauth-protected-resource.ts)");
    const helperMod = await import("../src/lib/mcp/oauth-protected-resource");
    const { resolveMcpPublicOrigin, buildMcpProtectedResourceResponse } = helperMod;

    check(
      "1a. resolveMcpPublicOrigin uses trusted MCP_PUBLIC_ORIGIN (stripping trailing slash) over localhost req.url",
      resolveMcpPublicOrigin(new Request("http://127.0.0.1:3000/.well-known/oauth-protected-resource/api/mcp"))
        === "https://studio.heroaiengine.com",
    );

    process.env.MCP_PUBLIC_ORIGIN = "";
    check(
      "1b. resolveMcpPublicOrigin falls back to req.url origin in local dev when MCP_PUBLIC_ORIGIN is unset",
      resolveMcpPublicOrigin(new Request("http://localhost:3000/.well-known/oauth-protected-resource/api/mcp"))
        === "http://localhost:3000",
    );
    process.env.MCP_PUBLIC_ORIGIN = "https://studio.heroaiengine.com";

    const apiMcpRes = buildMcpProtectedResourceResponse(
      new Request("http://127.0.0.1:3000/.well-known/oauth-protected-resource/api/mcp"),
      "/api/mcp",
    );
    const apiMcpJson = (await apiMcpRes.json()) as Record<string, unknown>;
    check(
      "1c. /api/mcp metadata advertises exact RFC 9728 resource URL https://studio.heroaiengine.com/api/mcp",
      apiMcpRes.status === 200
        && apiMcpJson.resource === "https://studio.heroaiengine.com/api/mcp",
      JSON.stringify(apiMcpJson),
    );
    check(
      "1d. /api/mcp metadata advertises Clerk authorization_servers, header bearer method, and openid/profile/email scopes",
      Array.isArray(apiMcpJson.authorization_servers)
        && apiMcpJson.authorization_servers[0] === "https://clerk.studio.heroaiengine.com"
        && Array.isArray(apiMcpJson.bearer_methods_supported)
        && apiMcpJson.bearer_methods_supported.includes("header")
        && Array.isArray(apiMcpJson.scopes_supported)
        && apiMcpJson.scopes_supported.includes("openid")
        && apiMcpJson.scopes_supported.includes("profile")
        && apiMcpJson.scopes_supported.includes("email"),
      JSON.stringify(apiMcpJson),
    );
    check(
      "1e. response includes permissive CORS and cache headers",
      apiMcpRes.headers.get("access-control-allow-origin") === "*"
        && (apiMcpRes.headers.get("cache-control") ?? "").includes("max-age="),
    );

    const storyRes = buildMcpProtectedResourceResponse(
      new Request("http://127.0.0.1:3000/.well-known/oauth-protected-resource/api/story-film/mcp"),
      "/api/story-film/mcp",
    );
    const storyJson = (await storyRes.json()) as Record<string, unknown>;
    check(
      "1f. /api/story-film/mcp metadata advertises resource https://studio.heroaiengine.com/api/story-film/mcp",
      storyJson.resource === "https://studio.heroaiengine.com/api/story-film/mcp",
      JSON.stringify(storyJson),
    );

    console.log("[2] Next.js .well-known route handlers");
    const routes: Array<[string, string]> = [
      ["src/app/.well-known/oauth-protected-resource/api/mcp/route.ts", "https://studio.heroaiengine.com/api/mcp"],
      ["src/app/.well-known/oauth-protected-resource/route.ts", "https://studio.heroaiengine.com/api/mcp"],
      ["src/app/.well-known/oauth-protected-resource/mcp/route.ts", "https://studio.heroaiengine.com/api/mcp"],
      ["src/app/.well-known/oauth-protected-resource/api/story-film/mcp/route.ts", "https://studio.heroaiengine.com/api/story-film/mcp"],
    ];
    for (const [relPath, expectedResource] of routes) {
      const fullPath = path.resolve(process.cwd(), relPath);
      const exists = fs.existsSync(fullPath);
      if (!exists) {
        check(`2. ${relPath} exists and returns ${expectedResource}`, false, "file missing");
        continue;
      }
      const mod = await import(fullPath);
      const res = await mod.GET(new Request("http://127.0.0.1:3000/.well-known/oauth-protected-resource"));
      const json = (await res.json()) as Record<string, unknown>;
      const optRes = await mod.OPTIONS(new Request("http://127.0.0.1:3000/.well-known/oauth-protected-resource", { method: "OPTIONS" }));
      check(
        `2. ${relPath} GET returns resource=${expectedResource} and OPTIONS returns 200`,
        res.status === 200 && json.resource === expectedResource && optRes.status === 200,
        JSON.stringify({ status: res.status, resource: json.resource, optStatus: optRes.status }),
      );
    }

    console.log("[3] MCP route WWW-Authenticate resourceMetadataPath & public proxy allowlist");
    const mcpRouteSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/[transport]/route.ts"), "utf8");
    const storyRouteSrc = fs.readFileSync(path.resolve(process.cwd(), "src/app/api/story-film/[transport]/route.ts"), "utf8");
    const proxySrc = fs.readFileSync(path.resolve(process.cwd(), "src/proxy.ts"), "utf8");
    check(
      "3a. /api/[transport]/route.ts points resourceMetadataPath to /.well-known/oauth-protected-resource/api/mcp",
      mcpRouteSrc.includes('resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp"'),
    );
    check(
      "3b. /api/story-film/[transport]/route.ts points resourceMetadataPath to /.well-known/oauth-protected-resource/api/story-film/mcp",
      storyRouteSrc.includes('resourceMetadataPath: "/.well-known/oauth-protected-resource/api/story-film/mcp"'),
    );
    check(
      "3c. src/proxy.ts keeps /.well-known/(.*) public",
      proxySrc.includes('"/.well-known/(.*)"'),
    );
  } finally {
    if (prevPk === undefined) delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    else process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = prevPk;
    if (prevOrigin === undefined) delete process.env.MCP_PUBLIC_ORIGIN;
    else process.env.MCP_PUBLIC_ORIGIN = prevOrigin;
  }

  console.log(`\nHERO-218 verification complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main();
