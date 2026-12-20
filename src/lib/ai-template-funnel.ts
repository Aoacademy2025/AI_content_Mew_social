// HERO-206: AI Templates funnel telemetry. Pure helpers shared by the client
// emitters, the server emitters and the admin read-out. No PII: an event
// carries a template slug, price and a step/outcome — never a name or email.

export const TEMPLATE_FUNNEL_EVENTS = {
  listView: "template_list_view",
  detailView: "template_detail_view",
  unlockClick: "template_unlock_click",
  unlock: "template_unlock",
  download: "template_download",
  starterCard: "template_starter_card",
} as const;

export type TemplateFunnelEventName = (typeof TEMPLATE_FUNNEL_EVENTS)[keyof typeof TEMPLATE_FUNNEL_EVENTS];

export const TEMPLATE_FUNNEL_EVENT_NAMES: readonly TemplateFunnelEventName[] = Object.values(TEMPLATE_FUNNEL_EVENTS);

/** Ordered funnel steps the admin read-out reports. */
export const TEMPLATE_FUNNEL_STEPS = [
  { key: "list", label: "ดูหน้ารวม", event: TEMPLATE_FUNNEL_EVENTS.listView },
  { key: "detail", label: "เปิดหน้าเทมเพลต", event: TEMPLATE_FUNNEL_EVENTS.detailView },
  { key: "click", label: "กดรับ/ปลดล็อก", event: TEMPLATE_FUNNEL_EVENTS.unlockClick },
  { key: "unlock", label: "รับสำเร็จ", event: TEMPLATE_FUNNEL_EVENTS.unlock },
  { key: "download", label: "ดาวน์โหลด", event: TEMPLATE_FUNNEL_EVENTS.download },
] as const;

export type TemplateFunnelStepKey = (typeof TEMPLATE_FUNNEL_STEPS)[number]["key"];

export type TemplateFunnelRow = {
  name: string;
  status: string | null;
  userId: string | null;
  sessionId: string | null;
  /** Role of the linked user; null for anonymous visitors. */
  role: string | null;
};

export type TemplateFunnelStep = {
  key: TemplateFunnelStepKey;
  label: string;
  /** Distinct actors (signed-in users + anonymous sessions). */
  actors: number;
  /** Distinct signed-in users. */
  signedIn: number;
};

export type TemplateFunnelSummary = {
  steps: TemplateFunnelStep[];
  starterCard: { shown: number; claimed: number; dismissed: number };
};

/** A unlock / download event only counts as reaching the step when it succeeded. */
function reachedStep(row: TemplateFunnelRow): boolean {
  if (row.name === TEMPLATE_FUNNEL_EVENTS.unlock || row.name === TEMPLATE_FUNNEL_EVENTS.download) {
    return row.status === "ok";
  }
  return true;
}

function actorKey(row: TemplateFunnelRow): string | null {
  if (row.userId) return "u:" + row.userId;
  if (row.sessionId) return "s:" + row.sessionId;
  return null;
}

/**
 * Customer-only funnel: team accounts (role ADMIN) are dropped, the same rule
 * as the daily clip audit. Anonymous visitors count once per browser session.
 */
export function summarizeTemplateFunnel(rows: readonly TemplateFunnelRow[]): TemplateFunnelSummary {
  const actors = new Map<string, Set<string>>();
  const signedIn = new Map<string, Set<string>>();
  const card = { shown: new Set<string>(), claimed: new Set<string>(), dismissed: new Set<string>() };

  for (const row of rows) {
    if (row.role === "ADMIN") continue;
    const key = actorKey(row);
    if (!key) continue;
    if (row.name === TEMPLATE_FUNNEL_EVENTS.starterCard) {
      if (row.status === "shown" || row.status === "claimed" || row.status === "dismissed") card[row.status].add(key);
      continue;
    }
    if (!reachedStep(row)) continue;
    if (!actors.has(row.name)) actors.set(row.name, new Set());
    actors.get(row.name)!.add(key);
    if (row.userId) {
      if (!signedIn.has(row.name)) signedIn.set(row.name, new Set());
      signedIn.get(row.name)!.add(row.userId);
    }
  }

  return {
    steps: TEMPLATE_FUNNEL_STEPS.map(({ key, label, event }) => ({
      key,
      label,
      actors: actors.get(event)?.size ?? 0,
      signedIn: signedIn.get(event)?.size ?? 0,
    })),
    starterCard: { shown: card.shown.size, claimed: card.claimed.size, dismissed: card.dismissed.size },
  };
}

/**
 * A download counts once per file fetch: a GET with no Range, or the first
 * Range chunk. HEAD probes and later chunks of the same fetch are skipped.
 */
export function isCountableDownload(method: string, range: string | null): boolean {
  if (method.toUpperCase() !== "GET") return false;
  if (!range) return true;
  return /^bytes=0-/i.test(range.trim());
}

export const STARTER_CARD_DISMISS_KEY = "heroTemplateStarterDismissed";

/** GET /api/templates/starter — the dashboard free-template card. */
export type TemplateStarterResponse = {
  show: boolean;
  items: { slug: string; title: string; category: string; versionId: string }[];
};

export type GalleryPartition<T> = {
  /** All items matching the active filters (for counts and empty-state checks). */
  visible: T[];
  /** Free templates spotlighted above the main grid on the unfiltered default view. */
  starterBand: T[];
  /** Items rendered inside `#template-grid` (paid items on default view; all visible when filtered). */
  gridItems: T[];
  /** Total free templates in the unfiltered catalog. */
  freeCount: number;
};

/**
 * HERO-208: Separate the free starter templates into a dedicated top band on the
 * default unfiltered `/templates` view without duplicating them in `#template-grid`.
 * Any active filter (`category` or `freeOnly`) falls back to a single filtered grid.
 */
export function partitionGalleryTemplates<T extends { category: string; price: number }>(
  items: readonly T[],
  filters: { category: string; freeOnly: boolean },
): GalleryPartition<T> {
  const freeCount = items.filter(item => item.price === 0).length;
  const visible = items.filter(
    item => (!filters.category || item.category === filters.category) && (!filters.freeOnly || item.price === 0),
  );
  const showStarterBand = !filters.category && !filters.freeOnly && freeCount > 0;
  if (!showStarterBand) {
    return { visible, starterBand: [], gridItems: visible, freeCount };
  }
  return {
    visible,
    starterBand: visible.filter(item => item.price === 0),
    gridItems: visible.filter(item => item.price > 0),
    freeCount,
  };
}
