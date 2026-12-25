import { getFoundingCoupon } from "@/lib/founding";

export type FoundingSeats = { active: boolean; remaining: number; total: number } | null;

/** Seats left at the founding price, for the small line on the sign-in and sign-up pages. Nothing when it cannot be read. */
export async function getFoundingSeats(): Promise<FoundingSeats> {
  try {
    const c = await getFoundingCoupon();
    if (!c || c.maxUses <= 0) return null;
    const remaining = Math.max(0, c.maxUses - c.usedCount);
    return { active: remaining > 0, remaining, total: c.maxUses };
  } catch {
    return null;
  }
}
