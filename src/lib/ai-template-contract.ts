// Build-time switch shared by server routes, proxy and client navigation.
// A separate, explicit admin launch of all reviewed versions is still required.
export const templateStoreEnabled = process.env.NEXT_PUBLIC_AI_TEMPLATE_STORE === "1";

export type TemplateOffer = {
  owned: boolean;
  balance: number;
  creditsLive: boolean;
};

export type TemplateConfirmation = { versionId: string; expectedPrice: number };

export type TemplateUnlockResponse =
  | { ok: true; alreadyOwned: boolean; balanceAfter?: number }
  | { ok: false; error: "insufficient"; balance: number; shortfall: number }
  | { ok: false; error: "unauthorized" | "forbidden" | "invalid_confirmation" | "not_available"
    | "offer_changed" | "credits_disabled" | "unavailable" };

// Also used on the checkout and authentication boundaries. No query, fragment,
// second segment, percent escapes or URL normalization on a purchase return.
export function isTemplateDetailPath(path: string) {
  return path.length <= "/templates/".length + 128 && /^\/templates\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path);
}

export const templateLaunchPrices = [0, 0, 20, 20, 30, 30, 50, 50, 100, 100] as const;
export const templatePlatforms = ["macOS", "Windows"] as const;
export const templateAgents = ["Claude Code", "Codex"] as const;

export type TemplateRelease = {
  versionId: string;
  zipSha256: string;
  previewSha256: string;
};
