import { isInternalAiTesterEmail } from "@/lib/internal-ai-access";
import type {
  StyleAccessTier,
  StyleCommunityAccessDecision,
} from "@/lib/style-community-contract";

/**
 * Pure access evaluation for คลังสไตล์ตัดต่อ (ADR 0068). Zero I/O.
 */

export type StyleCommunityViewerContext = {
  userId: string;
  effectivePlan: string;
  suspended: boolean;
  isInternalTeam: boolean;
  canUsePaidFeatures: boolean;
  activeConversionTrial: boolean;
};

/** Exact team boundary via `isInternalAiTesterEmail` (`aoacademy.co` / owner) or ADMIN role. */
export function isStyleCommunityTeamMember(
  user: { email?: string | null; role?: string | null } | null | undefined,
): boolean {
  if (!user) return false;
  return user.role === "ADMIN" || isInternalAiTesterEmail(user.email);
}

export function evaluateStyleCommunityItemAccess(input: {
  item: {
    status: string;
    accessTier: StyleAccessTier;
    hasExternalProviderCost: boolean;
  };
  viewer: StyleCommunityViewerContext | null;
  /**
   * The Create page prepares one of its fixed examples (ADR 0072): an active trial may then use a PRO style
   * whose pictures cost money. The pictures still come out of the trial's own eight. Server code decides
   * this; it is never read from a request, and the public apply route and MCP do not pass it.
   */
  exampleClip?: boolean;
}): StyleCommunityAccessDecision {
  const { item, viewer } = input;
  const isPublished = item.status === "published";

  if (!viewer) {
    return {
      canBrowse: isPublished,
      canApply: false,
      reason: "login_required",
      admitsFreeUserToEditor: false,
    };
  }

  if (viewer.suspended) {
    return {
      canBrowse: isPublished,
      canApply: false,
      reason: "account_suspended",
      admitsFreeUserToEditor: false,
    };
  }

  if (!isPublished) {
    if (viewer.isInternalTeam) {
      return {
        canBrowse: true,
        canApply: true,
        reason: "allowed_internal_team",
        admitsFreeUserToEditor: false,
      };
    }
    return {
      canBrowse: false,
      canApply: false,
      reason: "item_unavailable",
      admitsFreeUserToEditor: false,
    };
  }

  if (viewer.isInternalTeam) {
    return {
      canBrowse: true,
      canApply: true,
      reason: "allowed_internal_team",
      admitsFreeUserToEditor: true,
    };
  }

  if (item.accessTier === "FREE") {
    return {
      canBrowse: true,
      canApply: true,
      reason: "allowed_free",
      admitsFreeUserToEditor: true,
    };
  }

  if (viewer.canUsePaidFeatures) {
    return {
      canBrowse: true,
      canApply: true,
      reason: "allowed_paid_equivalent",
      admitsFreeUserToEditor: false,
    };
  }

  if (viewer.activeConversionTrial) {
    if (!item.hasExternalProviderCost) {
      return {
        canBrowse: true,
        canApply: true,
        reason: "allowed_trial_zero_external_cost",
        admitsFreeUserToEditor: false,
      };
    }
    if (input.exampleClip === true) {
      return {
        canBrowse: true,
        canApply: true,
        reason: "allowed_trial_example_clip",
        admitsFreeUserToEditor: false,
      };
    }
    return {
      canBrowse: true,
      canApply: false,
      reason: "locked_trial_external_cost",
      admitsFreeUserToEditor: false,
    };
  }

  return {
    canBrowse: true,
    canApply: false,
    reason: "locked_pro_preview",
    admitsFreeUserToEditor: false,
  };
}
