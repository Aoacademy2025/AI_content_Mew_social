/**
 * Pure visibility, dismissal, destination, and telemetry rules for the
 * Dashboard MCP Cowork quick-connect card (HERO-138).
 *
 * Kept import-free so `scripts/verify-hero-138-mcp-cowork-card.ts` and client
 * components share one exact source of truth.
 */

export const MCP_COWORK_SETTINGS_HREF = "/settings?tab=mcp#mcp";
export const MCP_COWORK_DOCS_HREF = "/docs/mcp-agent";

export const MCP_COWORK_DISMISS_STORAGE_KEY = "hero-mcp-cowork-nudge-dismissed-at";
export const MCP_COWORK_VIEWED_SESSION_KEY = "hero-mcp-cowork-nudge-viewed";

export const MCP_COWORK_DISMISS_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1_000;
export const MCP_COWORK_DISMISS_TTL_MS = MCP_COWORK_DISMISS_DAYS * DAY_MS;

export const MCP_COWORK_VIEWED_EVENT = "mcp_cowork_nudge_viewed";
export const MCP_COWORK_CLICKED_EVENT = "mcp_cowork_nudge_clicked";
export const MCP_COWORK_DISMISSED_EVENT = "mcp_cowork_nudge_dismissed";

export type McpCoworkClickTarget =
  | "settings_mcp"
  | "docs_guide"
  | "copy_starter_prompt";

export type McpCoworkVisibilityInput = {
  /** Durable paid-equivalent entitlement (`PRO` / `BUSINESS`) from `/api/user/stats`. */
  isPaidEquivalent: boolean;
  /** Effective plan (`FREE` | `PRO` | `BUSINESS`) when present. */
  plan?: "FREE" | "PRO" | "BUSINESS" | string | null;
  /** Count of active (non-revoked, non-expired) MCP tokens from `/api/user/stats`. */
  activeMcpTokensCount: number | null | undefined;
  /** Optional boolean mirror from `/api/user/stats`. */
  hasActiveMcpToken?: boolean | null;
  /** Operator/admin dashboard uses its own control layout. */
  isAdmin?: boolean;
  /** True while a brand-new user is still on the day-one `FirstClipHero` stepper. */
  onFirstClipPath?: boolean;
  /** Epoch ms when the user dismissed the card in `localStorage`, if any. */
  dismissedAtMs?: number | null;
  /** Current wall-clock ms (injectable for deterministic tests). */
  nowMs?: number;
};

export function parseMcpCoworkDismissedAt(raw: string | null | undefined): number | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed);
}

/**
 * Returns true while `dismissedAtMs` is within the 14-day snooze window.
 * Corrupt, non-positive, or absurdly future (>1 day skew) values fail open to
 * not-dismissed rather than permanently hiding the card.
 */
export function isMcpCoworkDismissed(
  dismissedAtMs: number | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (typeof dismissedAtMs !== "number" || !Number.isFinite(dismissedAtMs) || dismissedAtMs <= 0) {
    return false;
  }
  if (!Number.isFinite(nowMs)) return false;
  if (dismissedAtMs > nowMs + DAY_MS) return false;
  return nowMs - dismissedAtMs < MCP_COWORK_DISMISS_TTL_MS;
}

/**
 * Pure visibility predicate for `McpCoworkCard`:
 * - Shown ONLY for paid-equivalent (`PRO` / `BUSINESS`) non-admin creators who
 *   have `0` active MCP tokens, are not on `FirstClipHero`, and have not
 *   dismissed the card within the past 14 days.
 * - Hidden for `FREE` accounts, unpaid Conversion Trial accounts (`isPaidEquivalent === false`),
 *   accounts that already hold `>= 1` active MCP token, loading/unknown counts,
 *   admins, First-Clip Path accounts, and recently-dismissed sessions.
 */
export function shouldShowMcpCoworkCard(input: McpCoworkVisibilityInput): boolean {
  if (input.isAdmin === true) return false;
  if (input.onFirstClipPath === true) return false;
  if (input.isPaidEquivalent !== true) return false;
  if (input.plan != null && input.plan !== "PRO" && input.plan !== "BUSINESS") {
    return false;
  }
  if (input.hasActiveMcpToken === true) return false;
  if (
    typeof input.activeMcpTokensCount !== "number"
    || !Number.isFinite(input.activeMcpTokensCount)
    || input.activeMcpTokensCount !== 0
  ) {
    return false;
  }
  const nowMs = input.nowMs ?? Date.now();
  if (isMcpCoworkDismissed(input.dismissedAtMs, nowMs)) return false;
  return true;
}

export function readMcpCoworkDismissedAt(
  storage?: Pick<Storage, "getItem"> | null,
): number | null {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (!target || typeof target.getItem !== "function") return null;
    return parseMcpCoworkDismissedAt(target.getItem(MCP_COWORK_DISMISS_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeMcpCoworkDismissedAt(
  nowMs: number = Date.now(),
  storage?: Pick<Storage, "setItem"> | null,
): number {
  const stamped = Math.floor(nowMs);
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;
    if (target && typeof target.setItem === "function") {
      target.setItem(MCP_COWORK_DISMISS_STORAGE_KEY, String(stamped));
    }
  } catch {
    // Private browsing or blocked storage — still dismiss in memory for this mount.
  }
  return stamped;
}
