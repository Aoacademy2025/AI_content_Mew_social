import { templateStoreEnabled } from "@/lib/ai-template-contract";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { timingSafeStrEqual } from "@/lib/timing-safe-equal";
import { AFF_COOKIE, sanitizeRefCode } from "@/lib/affiliate-ref";

const isPublicRoute = createRouteMatcher([
  "/",
  "/login(.*)",
  "/register(.*)",
  "/forgot-password(.*)",
  "/reset-password(.*)",
  "/pricing(.*)",
  "/founding", // the campaign page; 404 inside the page until STUDIO_NEW_HOME=on
  "/docs(.*)",
  "/preview/(.*)", // the new public pages before they are on; 404 when STUDIO_NEW_HOME is not set
  "/styles(.*)",
  ...(templateStoreEnabled ? ["/templates", "/templates/:slug", "/api/templates/:slug/preview"] : []),
  "/api/style-community(.*)",
  "/api/clerk-webhook(.*)",
  "/api/payments/webhook(.*)",
  "/api/webhooks/sentry-line", // Sentry HMAC + hook GUID authenticated inside route
  "/api/internal/bundle-entitlement", // BUNDLE_SYNC_SECRET-authenticated inside route
  "/api/internal/story-film-worker(.*)", // STORY_FILM_WORKER_TOKEN-authenticated pull worker
  "/api/internal/story-film-media(.*)", // owner session or STORY_FILM_WORKER_TOKEN enforced inside route
  "/api/plans(.*)",
  "/api/health(.*)",   // public up/down probe for the OS watchdog (no auth, SELECT 1)
  "/api/founding/status(.*)",
  "/api/stocks(.*)",
  "/api/renders(.*)",
  "/api/music(.*)",
  "/api/telemetry(.*)",
  "/api/cron(.*)",  // protected by CRON_SECRET inside each route
  "/api/mcp(.*)",   // MCP server — authed by PAT/OAuth (Bearer) inside the route, no Clerk session
  // Media Import upload link (G26) — the single-use link token is the credential, checked in
  // the route. Belt and braces: the matcher below already keeps the proxy off this path.
  "/api/mcp-uploads(.*)",
  "/api/story-film(.*)", // internal Story Film MCP — PAT/OAuth + internal cohort enforced inside the route
  "/.well-known/(.*)", // OAuth discovery metadata for MCP (fetched unauthenticated by clients)
]);

const isAdminRoute = createRouteMatcher([
  "/admin(.*)",
  "/content(.*)",
]);

const isAuthRoute = createRouteMatcher(["/login(.*)", "/register(.*)"]);

export const proxy = clerkMiddleware(async (auth, req) => {
  const { userId, sessionClaims } = await auth();

  // Redirect logged-in users away from auth pages and homepage → dashboard
  if (isAuthRoute(req) && userId) {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  if (userId && req.nextUrl.pathname === "/") {
    const res = NextResponse.redirect(new URL("/dashboard", req.url));
    const ref = sanitizeRefCode(req.nextUrl.searchParams.get("ref"));
    if (ref) {
      res.cookies.set(AFF_COOKIE, ref, {
        maxAge: 30 * 24 * 60 * 60,
        path: "/",
        sameSite: "lax",
        secure: true,
      });
    }
    return res;
  }

  if (isPublicRoute(req)) return NextResponse.next();

  // Internal service calls (MCP orchestrator) carry a server-only secret header.
  // Entitlement is enforced inside each route via getCurrentUser → no Clerk session needed.
  const mcpSecret = process.env.MCP_SERVICE_SECRET;
  const svcHeader = req.headers.get("x-heroai-service-secret");
  if (mcpSecret && svcHeader && timingSafeStrEqual(svcHeader, mcpSecret) && req.headers.get("x-heroai-act-as")) {
    return NextResponse.next();
  }

  if (!userId) {
    // API routes: return 401 JSON so fetch/XHR callers get a clean, parseable
    // error. A 307 redirect to /login is auto-followed by the browser → it
    // re-POSTs to /login (a page-only route, no POST handler) → 500 HTML →
    // callers that do JSON.parse(responseText) fail and surface an opaque
    // "Upload failed". Pages still redirect to the sign-in screen as before.
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("redirect_url", req.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Admin route — role is stored in Prisma, not Clerk publicMetadata.
  // Let the request through; each admin page calls requireUser() and checks role itself.

  return NextResponse.next();
});

// `api/mcp-uploads/` is excluded from both patterns on purpose (Task 11, G26). When the proxy
// runs for a request, Next tees the WHOLE body into memory (up to proxyClientMaxBodySize,
// 510 MB) and waits for it to end before the route handler starts — so the upload route could
// not enforce its byte cap while streaming, and Next's over-limit warning would print the URL
// (= the upload token) to the app log. The route authenticates the link token itself.
// This one ADMIN endpoint authenticates Clerk independently before reading its body.
export const config = {
  matcher: [
    "/((?!_next|api/mcp-uploads/|api/admin/templates/[^/]+/versions/?$|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp4|webm|mov)).*)",
    "/(api(?!/mcp-uploads/|/admin/templates/[^/]+/versions/?$)|trpc)(.*)",
  ],
};
