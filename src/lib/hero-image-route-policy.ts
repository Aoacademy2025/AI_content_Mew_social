export type HeroRunpodRoute = "runpod-custom" | "runpod-public";

/** Hero AI Image stays inside the customer-selected RunPod AI engine while an
 * operator may move traffic between the private worker and RunPod's fixed-price
 * public endpoint during an incident. Cloud/KIE routes are never admitted. */
export function isHeroRunpodRoute(route: unknown): route is HeroRunpodRoute {
  return route === "runpod-custom" || route === "runpod-public";
}

/** Live worker health and serverless GPU-ledger guards exist only for our
 * private endpoint. The public endpoint has fixed per-image pricing and does
 * not expose the custom `/health` contract to account API keys. */
export function usesCustomRunpodEndpoint(route: unknown): route is "runpod-custom" {
  return route === "runpod-custom";
}

export const DEFAULT_HERO_RUNPOD_CUSTOM_CONCURRENCY = 2;
export const MAX_HERO_RUNPOD_CUSTOM_CONCURRENCY = 2;
export const DEFAULT_HERO_RUNPOD_PUBLIC_CONCURRENCY = 4;
export const MAX_HERO_RUNPOD_PUBLIC_CONCURRENCY = 6;

/**
 * HERO-207: Resolve bounded Hero AI Image provider concurrency for the active RunPod route.
 * - `runpod-custom`: strictly capped to the private 2-GPU endpoint contract
 *   (`HERO_RUNPOD_CONCURRENCY`, default 2, max 2).
 * - `runpod-public`: fixed-price serverless endpoint (~100ms queue delay), safely supports
 *   higher request overlap (`HERO_RUNPOD_PUBLIC_CONCURRENCY`, default 4, max 6).
 */
export function resolveHeroRunpodConcurrency(
  route: unknown,
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (route === "runpod-public") {
    const raw = Number(env.HERO_RUNPOD_PUBLIC_CONCURRENCY);
    if (Number.isFinite(raw) && raw >= 1) {
      return Math.max(1, Math.min(MAX_HERO_RUNPOD_PUBLIC_CONCURRENCY, Math.floor(raw)));
    }
    return DEFAULT_HERO_RUNPOD_PUBLIC_CONCURRENCY;
  }
  const raw = Number(env.HERO_RUNPOD_CONCURRENCY);
  if (Number.isFinite(raw) && raw >= 1) {
    return Math.max(1, Math.min(MAX_HERO_RUNPOD_CUSTOM_CONCURRENCY, Math.floor(raw)));
  }
  return DEFAULT_HERO_RUNPOD_CUSTOM_CONCURRENCY;
}
