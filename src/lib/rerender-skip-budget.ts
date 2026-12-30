/**
 * The budget of FREE b-roll re-renders (the `rerenderOf` charge-skip in /api/videos/render):
 * 10 accepted skips per user per hour, sliding window, in-process. Mirrors
 * `tryConsumeKieImageRate`. With RENDER_VIA_QUEUE=1 every render funnels through the one
 * Next.js render route, so a per-process window is the effective ceiling.
 *
 * T5 (G4): extracted from the render route so the MCP free-render pre-check
 * (`assertMcpRenderFree`) reads the SAME window instead of a copy. The window is anchored on
 * `globalThis` so every route bundle in the Next.js process shares one Map.
 */
export const RERENDER_SKIP_WINDOW_MS = 60 * 60 * 1000; // 1 hour
export const RERENDER_SKIP_RATE_PER_HOUR = 10;

/** Web picture re-renders never spend minutes: over the budget a job is refused with this. */
export const FREE_RERENDERS_USED_CODE = "free_rerenders_used";
export const FREE_RERENDERS_USED_MESSAGE = "ใส่ภาพใหม่ครบ 10 ครั้งในชั่วโมงนี้แล้ว ลองใหม่อีกครั้งภายหลัง ภาพที่เลือกไว้ยังอยู่";
/** And with this when the clip itself has no free re-render: its own render was never paid for, or its sound is another. */
export const RERENDER_NOT_FREE_CODE = "rerender_not_free";
export const RERENDER_NOT_FREE_MESSAGE = "ใส่ภาพใหม่ในคลิปนี้แบบไม่เสียนาทีไม่ได้ เลยยังไม่ได้ใส่ให้ และไม่ได้ตัดนาที";

const globalForRerenderBudget = globalThis as unknown as {
  __heroRerenderSkipHits?: Map<string, number[]>;
};
const rerenderHits: Map<string, number[]> =
  globalForRerenderBudget.__heroRerenderSkipHits ?? new Map<string, number[]>();
globalForRerenderBudget.__heroRerenderSkipHits = rerenderHits;

function recentHits(userId: string, now: number): number[] {
  const cutoff = now - RERENDER_SKIP_WINDOW_MS;
  return (rerenderHits.get(userId) ?? []).filter((t) => t > cutoff);
}

/**
 * Consume one free re-render slot. Call ONLY when a re-render is otherwise valid for the
 * skip — an over-limit re-render returns false (and `broll-rerender` jobs are then refused
 * by `videoJobMustBeFree` rather than charged).
 */
export function tryConsumeRerenderRate(userId: string, now: number = Date.now()): boolean {
  const recent = recentHits(userId, now);
  if (recent.length >= RERENDER_SKIP_RATE_PER_HOUR) {
    rerenderHits.set(userId, recent);
    return false;
  }
  recent.push(now);
  rerenderHits.set(userId, recent);
  return true;
}

/** Read-only peek: would one more free re-render fit in this user's window right now? */
export function rerenderSkipBudgetAvailable(userId: string, now: number = Date.now()): boolean {
  return recentHits(userId, now).length < RERENDER_SKIP_RATE_PER_HOUR;
}
