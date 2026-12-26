/**
 * Counted facts about clips made by customers (team accounts are left out). One source for every page that shows them.
 *
 * COUNTED BY HAND from the production database on the day in `to`, not live. A page that shows a count shows its dates too.
 * Count again, and change `count` and `to` together, before the public pages go on (`STUDIO_NEW_HOME=on`).
 */
export interface ProofNumber {
  count: number;
  /** First and last day that were counted, Thai time, both included: YYYY-MM-DD. */
  from: string;
  to: string;
}

export const PROOF_NUMBERS: { clipsByChat: ProofNumber; clipsMade: ProofNumber } = {
  /** Clips ordered in an AI chat and finished. */
  clipsByChat: { count: 1269, from: "2026-10-13", to: "2026-12-25" },
  /** All finished clips. */
  clipsMade: { count: 4827, from: "2026-06-17", to: "2026-12-25" },
};
