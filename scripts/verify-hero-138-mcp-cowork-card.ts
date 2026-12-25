import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  MCP_COWORK_CLICKED_EVENT,
  MCP_COWORK_DISMISS_DAYS,
  MCP_COWORK_DISMISS_STORAGE_KEY,
  MCP_COWORK_DISMISS_TTL_MS,
  MCP_COWORK_DOCS_HREF,
  MCP_COWORK_SETTINGS_HREF,
  MCP_COWORK_VIEWED_EVENT,
  isMcpCoworkDismissed,
  parseMcpCoworkDismissedAt,
  readMcpCoworkDismissedAt,
  shouldShowMcpCoworkCard,
  writeMcpCoworkDismissedAt,
} from "@/components/dashboard/mcp-cowork-card";

const REPO_ROOT = path.resolve(__dirname, "..");
const DAY_MS = 24 * 60 * 60 * 1_000;
const NOW_MS = Date.parse("2026-12-01T12:00:00Z");

function readRepo(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function main() {
  // ── 1. Visibility predicate across paid/free/trial/connected/dismissed cohorts ──
  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 0,
      hasActiveMcpToken: false,
      isAdmin: false,
      onFirstClipPath: false,
      dismissedAtMs: null,
      nowMs: NOW_MS,
    }),
    true,
    "Paid-equivalent PRO creator with 0 active MCP tokens sees McpCoworkCard",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "BUSINESS",
      activeMcpTokensCount: 0,
      hasActiveMcpToken: false,
      isAdmin: false,
      onFirstClipPath: false,
      dismissedAtMs: null,
      nowMs: NOW_MS,
    }),
    true,
    "Paid-equivalent BUSINESS creator with 0 active MCP tokens sees McpCoworkCard",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: false,
      plan: "FREE",
      activeMcpTokensCount: 0,
      hasActiveMcpToken: false,
      nowMs: NOW_MS,
    }),
    false,
    "FREE users never see the paid MCP Cowork reactivation card",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: false,
      plan: "PRO",
      activeMcpTokensCount: 0,
      hasActiveMcpToken: false,
      nowMs: NOW_MS,
    }),
    false,
    "Unpaid Conversion Trial users (plan=PRO, isPaidEquivalent=false) stay hidden",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "FREE",
      activeMcpTokensCount: 0,
      nowMs: NOW_MS,
    }),
    false,
    "Defense-in-depth: non-paid plan string stays hidden even if flag mismatches",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 1,
      hasActiveMcpToken: true,
      nowMs: NOW_MS,
    }),
    false,
    "Paid creator who already has >=1 active MCP token never sees the setup nudge",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 0,
      hasActiveMcpToken: true,
      nowMs: NOW_MS,
    }),
    false,
    "hasActiveMcpToken=true suppresses the card even if count is stale",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: undefined,
      nowMs: NOW_MS,
    }),
    false,
    "Loading / missing activeMcpTokensCount fails closed (no premature flash)",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 0,
      onFirstClipPath: true,
      nowMs: NOW_MS,
    }),
    false,
    "Brand-new user on FirstClipHero does not get distracted before clip #1",
  );

  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 0,
      isAdmin: true,
      nowMs: NOW_MS,
    }),
    false,
    "Admin dashboard hides creator nudge",
  );

  // ── 2. 14-day localStorage dismissal window & storage fault tolerance ──────
  assert.equal(MCP_COWORK_DISMISS_DAYS, 14);
  assert.equal(MCP_COWORK_DISMISS_TTL_MS, 14 * DAY_MS);

  const dismissed3dAgo = NOW_MS - 3 * DAY_MS;
  assert.equal(isMcpCoworkDismissed(dismissed3dAgo, NOW_MS), true);
  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 0,
      dismissedAtMs: dismissed3dAgo,
      nowMs: NOW_MS,
    }),
    false,
    "Card stays hidden during 14-day snooze window",
  );

  const dismissed14dAgo = NOW_MS - 14 * DAY_MS;
  assert.equal(isMcpCoworkDismissed(dismissed14dAgo, NOW_MS), false);
  assert.equal(
    shouldShowMcpCoworkCard({
      isPaidEquivalent: true,
      plan: "PRO",
      activeMcpTokensCount: 0,
      dismissedAtMs: dismissed14dAgo,
      nowMs: NOW_MS,
    }),
    true,
    "Card reappears cleanly after 14 days if still 0 active MCP tokens",
  );

  assert.equal(parseMcpCoworkDismissedAt(null), null);
  assert.equal(parseMcpCoworkDismissedAt("not-a-timestamp"), null);
  assert.equal(parseMcpCoworkDismissedAt("-50"), null);
  assert.equal(isMcpCoworkDismissed(NOW_MS + 5 * DAY_MS, NOW_MS), false, "corrupt future timestamp fails open");

  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  const written = writeMcpCoworkDismissedAt(NOW_MS, mockStorage);
  assert.equal(written, NOW_MS);
  assert.equal(mem.get(MCP_COWORK_DISMISS_STORAGE_KEY), String(NOW_MS));
  assert.equal(readMcpCoworkDismissedAt(mockStorage), NOW_MS);

  const throwingStorage = {
    getItem: () => {
      throw new Error("QuotaExceeded / SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceeded / SecurityError");
    },
  };
  assert.equal(readMcpCoworkDismissedAt(throwingStorage), null, "blocked localStorage read never throws");
  assert.equal(writeMcpCoworkDismissedAt(NOW_MS, throwingStorage), NOW_MS, "blocked localStorage write never throws");

  // ── 3. CTA destinations & telemetry event names ────────────────────────────
  assert.equal(MCP_COWORK_SETTINGS_HREF, "/settings?tab=mcp#mcp");
  assert.equal(MCP_COWORK_DOCS_HREF, "/docs/mcp-agent");
  assert.equal(MCP_COWORK_VIEWED_EVENT, "mcp_cowork_nudge_viewed");
  assert.equal(MCP_COWORK_CLICKED_EVENT, "mcp_cowork_nudge_clicked");

  // Verify /docs/mcp-agent chapter exists with matching slug
  const mcpDocPath = path.join(REPO_ROOT, "src/app/(docs)/docs/_content/mcp-agent.tsx");
  assert.ok(existsSync(mcpDocPath), "/docs/mcp-agent content file exists");
  const mcpDocSrc = readRepo("src/app/(docs)/docs/_content/mcp-agent.tsx");
  assert.match(mcpDocSrc, /slug:\s*"mcp-agent"/, "/docs/mcp-agent registers slug 'mcp-agent'");

  // Verify /settings supports ?tab=mcp, ?section=mcp, and #mcp with id="mcp" scroll target
  const settingsSrc = readRepo("src/components/settings/classic-settings.tsx");
  assert.match(
    settingsSrc,
    /hash === "#mcp"\s*\|\|\s*section === "mcp"\s*\|\|\s*t === "mcp"/,
    "/settings activates MCP tab for ?tab=mcp, ?section=mcp, and #mcp",
  );
  assert.match(settingsSrc, /id="mcp"/, "/settings MCP container exposes id='mcp' scroll target");
  assert.match(settingsSrc, /scrollToMcp/, "/settings scrolls smoothly to #mcp when requested");

  // ── 4. /api/user/stats, McpCoworkCard, and /dashboard source invariants ────
  const statsRouteSrc = readRepo("src/app/api/user/stats/route.ts");
  assert.match(
    statsRouteSrc,
    /prisma\.mcpToken\.count\(\{\s*where:\s*\{\s*userId,\s*revokedAt:\s*null,\s*OR:\s*\[\{\s*expiresAt:\s*null\s*\},\s*\{\s*expiresAt:\s*\{\s*gt:\s*now\s*\}\s*\}\]/,
    "/api/user/stats counts non-revoked, non-expired McpToken rows via indexed userId",
  );
  assert.match(statsRouteSrc, /isPaidEquivalent:\s*paidEquivalent\.canUsePaidFeatures/, "/api/user/stats returns durable isPaidEquivalent");
  assert.match(statsRouteSrc, /activeMcpTokensCount,/, "/api/user/stats returns activeMcpTokensCount");
  assert.match(statsRouteSrc, /hasActiveMcpToken:\s*activeMcpTokensCount\s*>\s*0/, "/api/user/stats returns hasActiveMcpToken");

  const cardSrc = readRepo("src/components/dashboard/mcp-cowork-card.tsx");
  assert.match(cardSrc, /ve-card/, "McpCoworkCard uses Editor v2 .ve-card surface");
  assert.match(cardSrc, /#8B5CF6/, "McpCoworkCard uses Editor v2 Violet single-accent token");
  assert.match(cardSrc, /Claude \/ Codex \(MCP\)/, "McpCoworkCard highlights Claude / Codex (MCP)");
  assert.match(cardSrc, /ตั้งค่าเพียง 2 นาที/, "McpCoworkCard communicates 2-minute setup");
  assert.match(cardSrc, /ไปหน้าสร้างรหัสเชื่อมต่อ MCP/, "McpCoworkCard renders primary CTA to /settings");
  assert.match(cardSrc, /ดูคู่มือเชื่อมต่อทีละขั้น/, "McpCoworkCard renders secondary CTA to /docs/mcp-agent");
  assert.match(cardSrc, /trackEvent\(MCP_COWORK_VIEWED_EVENT/, "McpCoworkCard emits mcp_cowork_nudge_viewed");
  assert.match(cardSrc, /trackEvent\(MCP_COWORK_CLICKED_EVENT/, "McpCoworkCard emits mcp_cowork_nudge_clicked");

  const dashboardSrc = readRepo("src/components/dashboard/classic-dashboard.tsx");
  assert.match(
    dashboardSrc,
    /!isAdmin\s*&&\s*showLegacyBlocks\s*&&\s*stats\s*&&\s*\(\s*<McpCoworkCard/,
    "/dashboard mounts McpCoworkCard cleanly alongside ReturnLoopCard and away from FirstClipHero",
  );

  console.log(
    "verify-hero-138-mcp-cowork-card: PASS — paid-equivalent 0-token visibility, 14-day snooze, /settings?tab=mcp#mcp & /docs/mcp-agent CTAs, and telemetry verified",
  );
}

main();
