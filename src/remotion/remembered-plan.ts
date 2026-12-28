import { getActiveCompounds } from "../lib/thai-compounds";
import { getActiveLoanwords } from "../lib/thai-loanwords";

const kept: { inputs: readonly unknown[]; plan: unknown }[] = [];
/** Four plans a clip, and a page shows a few clips at once at most. */
const KEEP = 24;

/**
 * The plan of a clip is the same in every frame. It is made once for the same inputs, and again when
 * one of them, or the list of words that stay whole, is another one.
 */
export function rememberedPlan<T>(name: string, inputs: readonly unknown[], make: () => T): T {
  const all = [name, ...inputs, getActiveLoanwords(), getActiveCompounds()];
  const hit = kept.find(({ inputs: old }) => old.length === all.length && old.every((value, i) => Object.is(value, all[i])));
  if (hit) return hit.plan as T;
  const plan = make();
  kept.unshift({ inputs: all, plan });
  kept.length = Math.min(kept.length, KEEP);
  return plan;
}
