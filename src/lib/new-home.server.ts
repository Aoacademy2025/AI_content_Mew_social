import "server-only";

/**
 * Who sees the new public pages (home, campaign, sign-in, sign-up, guide). They are the same for everyone who opens
 * them, so the account switch `STUDIO_NEW_LOOK` cannot decide it. See docs/ops/studio-new-look.md.
 *
 * `off`: nobody, their preview addresses answer 404. `preview`: only on the preview addresses (`/preview/…`, not in
 * search engines), the real addresses keep the old pages. `on`: everyone, on the real addresses.
 */
export type NewHomeState = "off" | "preview" | "on";

export function newHomeState(): NewHomeState {
  const value = process.env.STUDIO_NEW_HOME?.trim();
  return value === "preview" || value === "on" ? value : "off";
}
