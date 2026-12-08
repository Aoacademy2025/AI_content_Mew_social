import { z } from "zod";
import {
  MUSIC_MOODS,
  STYLE_PACK_IDS,
  isStylePackId,
  type PacingLevel,
  type StockMood,
  type StylePack,
  type StylePackId,
} from "@/lib/style-pack-catalog";

/** The Style Pack fields a Brand Revision (and, from wave 1 Task 7, a per-clip
 * Project Visual Context) SNAPSHOTS at publish time. A Revision is a promise
 * about what a clip will look like (ADR 0005): render-time consumers read this
 * snapshot out of the stored JSON and never re-resolve it from the catalog, so
 * a later catalog edit can't reach back and change an existing clip.
 *
 * This module owns only the wire/storage SHAPE. `broll-preferences.ts` owns
 * what the Stock Mood then does to a search. Both the storage schema and the
 * request schema live here so a stored snapshot and an API body can never
 * drift apart. */

const PACING_LEVELS = ["slow", "normal", "fast"] as const satisfies readonly PacingLevel[];

/** Wire limits. A Stock Mood arrives from a client on the per-window search
 * route, so every field is bounded before it can reach a provider query, an
 * LLM prompt, or a cache key. The bounds are the catalog's own ceilings with a
 * little headroom, not arbitrary numbers. */
export const STOCK_MOOD_LIMITS = {
  queryToken: 24,
  concept: 64,
  positive: 12,
  avoid: 8,
  direction: 160,
  fallbackQueries: 5,
} as const;

export const stockMoodSchema = z.object({
  queryToken: z.string().trim().min(1).max(STOCK_MOOD_LIMITS.queryToken),
  positive: z.array(z.string().trim().min(1).max(STOCK_MOOD_LIMITS.concept)).max(STOCK_MOOD_LIMITS.positive),
  avoid: z.array(z.string().trim().min(1).max(STOCK_MOOD_LIMITS.concept)).max(STOCK_MOOD_LIMITS.avoid),
  direction: z.string().trim().max(STOCK_MOOD_LIMITS.direction),
  fallbackQueries: z
    .array(z.string().trim().min(1).max(STOCK_MOOD_LIMITS.concept))
    .length(STOCK_MOOD_LIMITS.fallbackQueries),
});

/** The pack snapshot as written into `visualRecipeJson` (Task 2) and, later,
 * into `projectVisualContextJson` (Task 7). `pacing`/`musicMood` are carried
 * for the render-side consumers that land after this task; a snapshot missing
 * them is not a snapshot this system wrote, so it is ignored rather than
 * half-trusted. */
export const stylePackSnapshotSchema = z.object({
  id: z.enum(STYLE_PACK_IDS),
  version: z.string().trim().min(1).max(16),
  stockMood: stockMoodSchema,
  pacing: z.enum(PACING_LEVELS),
  musicMood: z.enum(MUSIC_MOODS),
});

export type StylePackSnapshot = z.infer<typeof stylePackSnapshotSchema>;

/** THE snapshot builder. Every surface that freezes a pack — a Brand Revision
 * recipe at publish time, a per-clip Project Look — must go through here: the
 * render-time reader (`stylePackSnapshotFromJson`) validates the whole shape
 * and IGNORES a partial one, so a second hand-written copy that forgets
 * `pacing` or `musicMood` would silently render as "no pack at all". Arrays are
 * copied because the catalog's are `readonly` and shared process-wide. */
export function stylePackSnapshotOf(pack: StylePack): StylePackSnapshot {
  return {
    id: pack.id,
    version: pack.version,
    stockMood: {
      queryToken: pack.stockMood.queryToken,
      positive: [...pack.stockMood.positive],
      avoid: [...pack.stockMood.avoid],
      direction: pack.stockMood.direction,
      fallbackQueries: [...pack.stockMood.fallbackQueries],
    },
    pacing: pack.pacing,
    musicMood: pack.musicMood,
  };
}

/** Id of the Stock Mood + Pacing an applied Style Community clip style carries when it pins no
 * Style Pack: `style:<slug>`. The prefix can never be a pack id, so a style's mood gets its own
 * cache variant and its own request-body id. */
export const STYLE_FACET_ID_PATTERN = /^style:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export type StyleFacetId = `style:${string}`;
const styleFacetIdSchema = z
  .string()
  .max(102)
  .regex(STYLE_FACET_ID_PATTERN)
  .transform((value) => value as StyleFacetId);

/** The two render facets a pack-less applied clip style supplies, in the SAME wire shape a
 * pack snapshot uses (`stockMoodSchema`), so the keyword/stock routes need no second rule. */
export const styleRenderFacetsSchema = z.object({
  id: styleFacetIdSchema,
  stockMood: stockMoodSchema,
  pacing: z.enum(PACING_LEVELS),
});
export type StyleRenderFacets = z.infer<typeof styleRenderFacetsSchema>;

/** One Stock Mood plus where it came from. `packId` rides along so the
 * managed-stock cache can discriminate two moods without hashing the whole
 * object (`brollPreferenceCacheVariant`). It is a Style Pack id, or a
 * `style:<slug>` id when the mood comes from a pack-less applied clip style. */
export type ResolvedStockMood = StockMood & { packId: StylePackId | StyleFacetId };

/** Request-body shape: the same mood, with the pack (or style) id the caller claims. */
export const stockMoodRequestSchema = stockMoodSchema.extend({
  packId: z.union([z.enum(STYLE_PACK_IDS), styleFacetIdSchema]),
});

/** Validate a `stockMood` field taken off a request body, and return the mood
 * only if it is genuinely well-formed.
 *
 * Two rules meet here and this is how they are reconciled: the mood is never
 * trusted raw (it would otherwise reach a provider query, an LLM prompt and a
 * cache key unbounded), and no render may fail because of a mood. So a
 * malformed mood is IGNORED rather than rejected — the request proceeds with
 * the no-mood behaviour, which is always safe, and one warning names the route
 * so a client sending junk is still visible in the logs. A missing/null field
 * is simply "no pack pinned" and warns about nothing. */
export function parseStockMoodRequest(
  raw: unknown,
  context: { route: string },
): ResolvedStockMood | null {
  if (raw === undefined || raw === null) return null;
  const parsed = stockMoodRequestSchema.safeParse(raw);
  if (!parsed.success) {
    // Only a RECOGNISED pack id is echoed — never the mood's free text, and
    // never the client's raw string. `packId` is client-controlled: echoed
    // verbatim, a newline in it forges a whole extra log line and any other
    // junk lands in the logs unbounded. Matching it against the catalog is the
    // whole sanitiser — anything else reads as the literal "unknown".
    const claimed = raw && typeof raw === "object" ? (raw as { packId?: unknown }).packId : undefined;
    const claimedPackId = isStylePackId(claimed) ? claimed : "unknown";
    console.warn(`[${context.route}] ignoring malformed stockMood (packId=${claimedPackId}) — continuing without a footage style`);
    return null;
  }
  const { packId, ...stockMood } = parsed.data;
  return { packId, ...stockMood };
}

/** Read the pack snapshot out of one stored recipe/context JSON blob. Fails
 * open to `null` on anything unreadable — a mood is a flavour, never a reason
 * for a render to stop. */
export function stylePackSnapshotFromJson(json: string | null | undefined): StylePackSnapshot | null {
  if (!json) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const snapshot = stylePackSnapshotSchema.safeParse((parsed as { stylePack?: unknown }).stylePack);
  return snapshot.success ? snapshot.data : null;
}
