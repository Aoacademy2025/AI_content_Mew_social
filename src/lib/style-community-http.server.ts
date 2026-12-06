import "server-only";

import { getCurrentUser } from "@/lib/clerk-auth";
import type { StyleCommunityViewerContext } from "@/lib/style-community-access";
import type { PublicStyleCommunityViewerInfo } from "@/lib/style-community-contract";

export type { PublicStyleCommunityViewerInfo };

export async function resolveOptionalStyleViewerUserId(): Promise<string | null> {
  try {
    const user = await getCurrentUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export function toPublicStyleViewerInfo(
  viewer: StyleCommunityViewerContext | null,
): PublicStyleCommunityViewerInfo {
  if (!viewer) {
    return {
      authenticated: false,
      effectivePlan: "FREE",
      isPaidEquivalent: false,
      isActiveConversionTrial: false,
      isInternalTeam: false,
    };
  }
  return {
    authenticated: true,
    effectivePlan: viewer.effectivePlan,
    isPaidEquivalent: viewer.canUsePaidFeatures,
    isActiveConversionTrial: viewer.activeConversionTrial,
    isInternalTeam: viewer.isInternalTeam,
  };
}

export function pickWhitelistedEnum<const T extends readonly string[]>(
  value: string | null | undefined,
  allowed: T,
): T[number] | undefined {
  if (!value) return undefined;
  return (allowed as readonly string[]).includes(value)
    ? (value as T[number])
    : undefined;
}
