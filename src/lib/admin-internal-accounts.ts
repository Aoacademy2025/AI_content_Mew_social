/**
 * Canonical internal/team account predicate shared across every admin surface
 * (/admin trends, /admin/revenue, /admin/insights, MCP health, Subscription North Star).
 *
 * Excludes:
 *   - Any account with `role === "ADMIN"`
 *   - Owner/test account `duckyhero@gmail.com`
 *   - Any `@aoacademy` team account (`@aoacademy.co`, etc.)
 *
 * Workshop students and coupon recipients with external emails stay INCLUDED as
 * real customer/prospect accounts (their paid vs comped status is handled by
 * entitlement classification, not internal-account exclusion).
 */
export type InternalAccountCandidate = {
  email?: string | null;
  role?: string | null;
};

export function isInternalAdminAccount(user: InternalAccountCandidate): boolean {
  if (user.role === "ADMIN") return true;
  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) return false;
  if (email === "duckyhero@gmail.com") return true;
  if (email.includes("@aoacademy")) return true;
  return false;
}

export function collectInternalUserIds<T extends InternalAccountCandidate & { id: string }>(
  users: readonly T[],
): Set<string> {
  const ids = new Set<string>();
  for (const user of users) {
    if (isInternalAdminAccount(user)) ids.add(user.id);
  }
  return ids;
}
