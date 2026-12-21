/**
 * "AI Templates" section of the daily clip quality audit (read-only, Zero-PII).
 *
 * AI Templates (`/templates`) is a downloadable Remotion + AI-agent template storefront
 * backed by `AiTemplate`, `AiTemplateVersion`, `AiTemplateReview`, `AiTemplateQaResult`,
 * `AiTemplateLaunchItem`, `AiTemplateUnlock`, `AiTemplateAudit`, and `TelemetryEvent`
 * (`template_*` funnel events from HERO-206 / HERO-208).
 *
 * This section watches five areas without feeding the 0–100 clip quality scorecard:
 *  1. Catalog & Release Health — published/draft, free vs paid, current version integrity,
 *     team review + 4-combo QA hash bindings, withdrawn versions, live preview MP4 reachability
 *  2. Customer Funnel          — 24h window & 14d (matching /admin) distinct actors + starter card
 *  3. Unlocks & Credits        — customer vs team unlocks, free vs paid, credit funding split
 *  4. Failures & Admin Audit   — unlock/download telemetry errors + recent admin audit actions
 *  5. Alerts                   — automatic red flags for broken releases, unreachable previews, errors
 *
 * Zero-PII: template slugs and categories are catalog identifiers and are printed; user ids,
 * emails, session ids, actor ids, reviewer ids, raw details and wallet balances are never
 * selected or emitted. Team vs customer is split on `User.role = 'ADMIN'` only.
 */

import {
  TEMPLATE_FUNNEL_EVENTS,
  TEMPLATE_FUNNEL_STEPS,
  TEMPLATE_FUNNEL_EVENT_NAMES,
  type TemplateFunnelStepKey,
} from "./ai-template-funnel";
import { templateAgents, templateLaunchPrices, templatePlatforms } from "./ai-template-contract";

export const AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS = 14;
export const AI_TEMPLATE_REQUIRED_QA_COMBOS = templatePlatforms.length * templateAgents.length;
export const AI_TEMPLATE_LAUNCH_SLOT_COUNT = templateLaunchPrices.length;

// ── Raw rows (returned by read-only SQL) ─────────────────────────────────────

export interface RawAiTemplateCatalogRow {
  slug: string;
  category: string;
  price: number;
  launchNumber: number | null;
  isPublished: boolean;
  hasCurrentVersion: boolean;
  currentVersion: string | null;
  currentPublished: boolean;
  currentWithdrawn: boolean;
  reviewApproved: boolean;
  qaPassedCombos: number;
  withdrawnVersions: number;
  withdrawnInWindow: number;
  hasLaunchItem: boolean;
}

export interface RawAiTemplateUnlockRow {
  slug: string;
  inWindow: boolean;
  isTeam: boolean;
  freeCount: number;
  paidCount: number;
  credits: number;
  fromPurchased: number;
  fromGranted: number;
  fromPromotional: number;
}

export interface RawAiTemplateFunnelRow {
  name: string;
  bucketStatus: string | null;
  isTeam: boolean;
  events: number;
  actors: number;
  signedIn: number;
}

export interface RawAiTemplateFunnelDetailRow {
  inWindow: boolean;
  name: string;
  status: string | null;
  slug: string | null;
  isTeam: boolean;
  events: number;
}

export interface RawAiTemplateAuditActionRow {
  action: string;
  slug: string | null;
  count: number;
}

export interface AiTemplatePreviewCheck {
  slug: string;
  previewOk: boolean | null;
}

export interface AiTemplateAuditInput {
  catalog: RawAiTemplateCatalogRow[];
  unlocks: RawAiTemplateUnlockRow[];
  funnelWindow: RawAiTemplateFunnelRow[];
  funnel14d: RawAiTemplateFunnelRow[];
  funnelDetail: RawAiTemplateFunnelDetailRow[];
  auditActions: RawAiTemplateAuditActionRow[];
  /** null = HTTP check did not run (local sources, or `--no-style-preview-check`). */
  previewChecks: AiTemplatePreviewCheck[] | null;
}

// ── Aggregated Section Shape ─────────────────────────────────────────────────

export interface AiTemplateFunnelStepRow {
  key: TemplateFunnelStepKey;
  label: string;
  actors: number;
  signedIn: number;
  events: number;
}

export interface AiTemplateStarterCardMetrics {
  shown: number;
  claimed: number;
  dismissed: number;
}

export interface AiTemplateFunnelPeriod {
  steps: AiTemplateFunnelStepRow[];
  starterCard: AiTemplateStarterCardMetrics;
  teamEvents: number;
}

export interface AiTemplateUnlockPeriod {
  customerTotal: number;
  customerFree: number;
  customerPaid: number;
  customerCredits: number;
  customerFromPurchased: number;
  customerFromGranted: number;
  customerFromPromotional: number;
  teamTotal: number;
}

export interface AiTemplateAuditSection {
  catalog: {
    total: number;
    published: number;
    unpublished: number;
    publishedFree: number;
    publishedPaid: number;
    launchSlotsFilled: number;
    launchSlotsTotal: number;
    missingOrUnpublishedVersionSlugs: string[];
    withdrawnCurrentSlugs: string[];
    unverifiedReleaseSlugs: string[];
    withdrawnVersionsTotal: number;
    withdrawnVersionsInWindow: number;
    previewChecked: boolean;
    previewFailedSlugs: string[];
  };
  funnel: {
    window: AiTemplateFunnelPeriod;
    last14d: AiTemplateFunnelPeriod;
    topViewedSlugsWindow: { slug: string; views: number }[];
    topViewedSlugs14d: { slug: string; views: number }[];
  };
  unlocks: {
    window: AiTemplateUnlockPeriod;
    allTime: AiTemplateUnlockPeriod;
    bySlugCustomerAllTime: { slug: string; count: number; credits: number }[];
  };
  errors: {
    unlockErrorsWindow: { code: string; count: number }[];
    unlockErrors14d: { code: string; count: number }[];
    downloadErrorsWindow: { code: string; count: number }[];
    downloadErrors14d: { code: string; count: number }[];
  };
  adminAuditWindow: { action: string; count: number; slugs: string[] }[];
  alerts: string[];
}

// ── Read-only SQL (single statements, no `json_each`, no PII columns) ────────

function msExpr(col: string): string {
  return `(CASE WHEN typeof(${col}) IN ('integer','real') THEN ${col}
    WHEN typeof(${col})='text' AND trim(${col}) <> '' AND trim(${col}) NOT GLOB '*[^0-9]*'
      THEN CAST(${col} AS INTEGER)
    ELSE CAST(round((julianday(${col}) - 2440587.5) * 86400000) AS INTEGER) END)`;
}

function sqlList(values: readonly string[]): string {
  return values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", ");
}

function buildFunnelQuery(sinceMs: number): string {
  const safeSince = Math.max(0, Math.floor(sinceMs));
  const eventList = sqlList(TEMPLATE_FUNNEL_EVENT_NAMES);
  const bucketStatusExpr = `(CASE
    WHEN e.name = '${TEMPLATE_FUNNEL_EVENTS.starterCard}' THEN e.status
    WHEN e.name IN ('${TEMPLATE_FUNNEL_EVENTS.unlock}', '${TEMPLATE_FUNNEL_EVENTS.download}')
      THEN CASE WHEN e.status = 'ok' THEN 'ok' ELSE 'error' END
    ELSE 'any' END)`;
  const actorExpr = `(CASE
    WHEN e.userId IS NOT NULL THEN 'u:' || e.userId
    WHEN e.sessionId IS NOT NULL THEN 's:' || e.sessionId
    ELSE NULL END)`;

  return `SELECT json_object(
    'name', e.name,
    'bucketStatus', ${bucketStatusExpr},
    'isTeam', COALESCE(usr.role = 'ADMIN', 0),
    'events', COUNT(*),
    'actors', COUNT(DISTINCT ${actorExpr}),
    'signedIn', COUNT(DISTINCT e.userId)
  ) AS row_json
  FROM TelemetryEvent e
  LEFT JOIN User usr ON usr.id = e.userId
  WHERE e.name IN (${eventList})
    AND ${msExpr("e.createdAt")} >= ${safeSince}
  GROUP BY e.name, ${bucketStatusExpr}, COALESCE(usr.role = 'ADMIN', 0)
  LIMIT 500;`;
}

export function buildAiTemplateAuditSql(sinceMs: number, asOfMs = Date.now()): {
  catalog: string;
  unlocks: string;
  funnelWindow: string;
  funnel14d: string;
  funnelDetail: string;
  auditActions: string;
} {
  const safeSince = Math.max(0, Math.floor(sinceMs));
  const safeAsOf = Math.max(safeSince, Math.floor(asOfMs));
  const since14d = Math.min(
    safeSince,
    Math.max(0, safeAsOf - AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS * 86_400_000),
  );
  const detailEvents = sqlList([
    TEMPLATE_FUNNEL_EVENTS.detailView,
    TEMPLATE_FUNNEL_EVENTS.unlockClick,
    TEMPLATE_FUNNEL_EVENTS.unlock,
    TEMPLATE_FUNNEL_EVENTS.download,
  ]);
  const slugExpr = `(CASE WHEN json_valid(e.properties) THEN json_extract(e.properties, '$.slug') ELSE NULL END)`;

  return {
    catalog: `SELECT json_object(
      'slug', t.slug,
      'category', t.category,
      'price', t.price,
      'launchNumber', t.launchNumber,
      'isPublished', (t.isPublished = 1),
      'hasCurrentVersion', (t.currentVersionId IS NOT NULL),
      'currentVersion', v.version,
      'currentPublished', (v.publishedAt IS NOT NULL),
      'currentWithdrawn', (v.withdrawnAt IS NOT NULL),
      'reviewApproved', (r.versionId IS NOT NULL AND r.decision = 'approved' AND r.zipSha256 = v.zipSha256 AND r.previewSha256 = v.previewSha256),
      'qaPassedCombos', (SELECT COUNT(DISTINCT q.platform || '/' || q.agent) FROM AiTemplateQaResult q WHERE q.versionId = v.id AND q.zipSha256 = v.zipSha256 AND q.previewSha256 = v.previewSha256),
      'withdrawnVersions', (SELECT COUNT(*) FROM AiTemplateVersion w WHERE w.templateId = t.id AND w.withdrawnAt IS NOT NULL),
      'withdrawnInWindow', (SELECT COUNT(*) FROM AiTemplateVersion w WHERE w.templateId = t.id AND w.withdrawnAt IS NOT NULL AND ${msExpr("w.withdrawnAt")} >= ${safeSince}),
      'hasLaunchItem', (EXISTS (SELECT 1 FROM AiTemplateLaunchItem li WHERE li.launchNumber = t.launchNumber))
    ) AS row_json
    FROM AiTemplate t
    LEFT JOIN AiTemplateVersion v ON v.id = t.currentVersionId
    LEFT JOIN AiTemplateReview r ON r.versionId = v.id
    ORDER BY COALESCE(t.launchNumber, 9999), t.slug
    LIMIT 500;`,

    unlocks: `SELECT json_object(
      'slug', t.slug,
      'inWindow', (${msExpr("u.createdAt")} >= ${safeSince}),
      'isTeam', COALESCE(usr.role = 'ADMIN', 0),
      'freeCount', SUM(CASE WHEN u.price = 0 THEN 1 ELSE 0 END),
      'paidCount', SUM(CASE WHEN u.price > 0 THEN 1 ELSE 0 END),
      'credits', SUM(u.price),
      'fromPurchased', SUM(u.fromPurchased),
      'fromGranted', SUM(u.fromGranted),
      'fromPromotional', SUM(u.fromPromotional)
    ) AS row_json
    FROM AiTemplateUnlock u
    JOIN AiTemplate t ON t.id = u.templateId
    LEFT JOIN User usr ON usr.id = u.userId
    GROUP BY t.slug, (${msExpr("u.createdAt")} >= ${safeSince}), COALESCE(usr.role = 'ADMIN', 0)
    LIMIT 2000;`,

    funnelWindow: buildFunnelQuery(safeSince),
    funnel14d: buildFunnelQuery(since14d),

    funnelDetail: `SELECT json_object(
      'inWindow', (${msExpr("e.createdAt")} >= ${safeSince}),
      'name', e.name,
      'status', e.status,
      'slug', ${slugExpr},
      'isTeam', COALESCE(usr.role = 'ADMIN', 0),
      'events', COUNT(*)
    ) AS row_json
    FROM TelemetryEvent e
    LEFT JOIN User usr ON usr.id = e.userId
    WHERE e.name IN (${detailEvents})
      AND ${msExpr("e.createdAt")} >= ${since14d}
    GROUP BY (${msExpr("e.createdAt")} >= ${safeSince}), e.name, e.status, ${slugExpr}, COALESCE(usr.role = 'ADMIN', 0)
    LIMIT 2000;`,

    auditActions: `SELECT json_object(
      'action', a.action,
      'slug', t.slug,
      'count', COUNT(*)
    ) AS row_json
    FROM AiTemplateAudit a
    LEFT JOIN AiTemplate t ON t.id = a.templateId
    WHERE ${msExpr("a.createdAt")} >= ${safeSince}
    GROUP BY a.action, t.slug
    ORDER BY COUNT(*) DESC, a.action
    LIMIT 200;`,
  };
}

// ── Row Normalizers ──────────────────────────────────────────────────────────

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function bool(v: unknown): boolean {
  return v === true || v === 1 || v === "1" || v === "true";
}

export function normalizeAiTemplateCatalogRow(row: Record<string, unknown>): RawAiTemplateCatalogRow {
  const launchRaw = row.launchNumber;
  const launchNumber =
    launchRaw === null || launchRaw === undefined ? null : Number.isFinite(Number(launchRaw)) ? Number(launchRaw) : null;
  return {
    slug: str(row.slug) ?? "",
    category: str(row.category) ?? "",
    price: num(row.price),
    launchNumber,
    isPublished: bool(row.isPublished),
    hasCurrentVersion: bool(row.hasCurrentVersion),
    currentVersion: str(row.currentVersion),
    currentPublished: bool(row.currentPublished),
    currentWithdrawn: bool(row.currentWithdrawn),
    reviewApproved: bool(row.reviewApproved),
    qaPassedCombos: num(row.qaPassedCombos),
    withdrawnVersions: num(row.withdrawnVersions),
    withdrawnInWindow: num(row.withdrawnInWindow),
    hasLaunchItem: bool(row.hasLaunchItem),
  };
}

export function normalizeAiTemplateUnlockRow(row: Record<string, unknown>): RawAiTemplateUnlockRow {
  return {
    slug: str(row.slug) ?? "",
    inWindow: bool(row.inWindow),
    isTeam: bool(row.isTeam),
    freeCount: num(row.freeCount),
    paidCount: num(row.paidCount),
    credits: num(row.credits),
    fromPurchased: num(row.fromPurchased),
    fromGranted: num(row.fromGranted),
    fromPromotional: num(row.fromPromotional),
  };
}

export function normalizeAiTemplateFunnelRow(row: Record<string, unknown>): RawAiTemplateFunnelRow {
  return {
    name: str(row.name) ?? "",
    bucketStatus: str(row.bucketStatus),
    isTeam: bool(row.isTeam),
    events: num(row.events),
    actors: num(row.actors),
    signedIn: num(row.signedIn),
  };
}

export function normalizeAiTemplateFunnelDetailRow(row: Record<string, unknown>): RawAiTemplateFunnelDetailRow {
  return {
    inWindow: bool(row.inWindow),
    name: str(row.name) ?? "",
    status: str(row.status),
    slug: str(row.slug),
    isTeam: bool(row.isTeam),
    events: num(row.events),
  };
}

export function normalizeAiTemplateAuditActionRow(row: Record<string, unknown>): RawAiTemplateAuditActionRow {
  return {
    action: str(row.action) ?? "",
    slug: str(row.slug),
    count: num(row.count),
  };
}

// ── Pure Aggregation ─────────────────────────────────────────────────────────

function emptyUnlockPeriod(): AiTemplateUnlockPeriod {
  return {
    customerTotal: 0,
    customerFree: 0,
    customerPaid: 0,
    customerCredits: 0,
    customerFromPurchased: 0,
    customerFromGranted: 0,
    customerFromPromotional: 0,
    teamTotal: 0,
  };
}

function addUnlockRow(acc: AiTemplateUnlockPeriod, row: RawAiTemplateUnlockRow): void {
  const total = row.freeCount + row.paidCount;
  if (row.isTeam) {
    acc.teamTotal += total;
    return;
  }
  acc.customerTotal += total;
  acc.customerFree += row.freeCount;
  acc.customerPaid += row.paidCount;
  acc.customerCredits += row.credits;
  acc.customerFromPurchased += row.fromPurchased;
  acc.customerFromGranted += row.fromGranted;
  acc.customerFromPromotional += row.fromPromotional;
}

function summarizeFunnelPeriod(rows: readonly RawAiTemplateFunnelRow[]): AiTemplateFunnelPeriod {
  const stepMap = new Map<string, { actors: number; signedIn: number; events: number }>();
  const starterCard: AiTemplateStarterCardMetrics = { shown: 0, claimed: 0, dismissed: 0 };
  let teamEvents = 0;

  for (const row of rows) {
    if (row.isTeam) {
      teamEvents += row.events;
      continue;
    }
    if (row.name === TEMPLATE_FUNNEL_EVENTS.starterCard) {
      if (row.bucketStatus === "shown") starterCard.shown += row.actors;
      else if (row.bucketStatus === "claimed") starterCard.claimed += row.actors;
      else if (row.bucketStatus === "dismissed") starterCard.dismissed += row.actors;
      continue;
    }
    const requiresOk =
      row.name === TEMPLATE_FUNNEL_EVENTS.unlock || row.name === TEMPLATE_FUNNEL_EVENTS.download;
    if (requiresOk && row.bucketStatus !== "ok") continue;

    const prev = stepMap.get(row.name) ?? { actors: 0, signedIn: 0, events: 0 };
    prev.actors += row.actors;
    prev.signedIn += row.signedIn;
    prev.events += row.events;
    stepMap.set(row.name, prev);
  }

  return {
    steps: TEMPLATE_FUNNEL_STEPS.map(({ key, label, event }) => {
      const hit = stepMap.get(event) ?? { actors: 0, signedIn: 0, events: 0 };
      return { key, label, actors: hit.actors, signedIn: hit.signedIn, events: hit.events };
    }),
    starterCard,
    teamEvents,
  };
}

function topCounts(map: Map<string, number>, limit = 5): { code: string; count: number }[] {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([code, count]) => ({ code, count }));
}

const BENIGN_UNLOCK_ERROR_CODES = new Set(["insufficient", "unauthorized"]);

export function buildAiTemplateAudit(input: AiTemplateAuditInput): AiTemplateAuditSection {
  const alerts: string[] = [];

  // 1. Catalog & Release Health
  const published = input.catalog.filter((c) => c.isPublished);
  const unpublished = input.catalog.filter((c) => !c.isPublished);
  const missingOrUnpublishedVersionSlugs: string[] = [];
  const withdrawnCurrentSlugs: string[] = [];
  const unverifiedReleaseSlugs: string[] = [];
  let launchSlotsFilled = 0;

  for (const item of input.catalog) {
    if (item.launchNumber !== null && item.hasLaunchItem) {
      launchSlotsFilled += 1;
    }
    if (!item.isPublished) continue;
    if (!item.hasCurrentVersion || !item.currentPublished) {
      missingOrUnpublishedVersionSlugs.push(item.slug);
    } else if (item.currentWithdrawn) {
      withdrawnCurrentSlugs.push(item.slug);
    }
    if (!item.reviewApproved || item.qaPassedCombos < AI_TEMPLATE_REQUIRED_QA_COMBOS) {
      unverifiedReleaseSlugs.push(item.slug);
    }
  }

  const previewFailedSlugs = (input.previewChecks ?? [])
    .filter((c) => c.previewOk === false)
    .map((c) => c.slug)
    .sort();

  const withdrawnVersionsTotal = input.catalog.reduce((s, c) => s + c.withdrawnVersions, 0);
  const withdrawnVersionsInWindow = input.catalog.reduce((s, c) => s + c.withdrawnInWindow, 0);

  if (missingOrUnpublishedVersionSlugs.length > 0) {
    alerts.push(
      `${missingOrUnpublishedVersionSlugs.length} published AI template(s) missing an active published version: ${missingOrUnpublishedVersionSlugs.sort().join(", ")}`,
    );
  }
  if (withdrawnCurrentSlugs.length > 0) {
    alerts.push(
      `${withdrawnCurrentSlugs.length} published AI template(s) point to a withdrawn version: ${withdrawnCurrentSlugs.sort().join(", ")}`,
    );
  }
  if (unverifiedReleaseSlugs.length > 0) {
    alerts.push(
      `${unverifiedReleaseSlugs.length} published AI template(s) lack approved review or ${AI_TEMPLATE_REQUIRED_QA_COMBOS}/${AI_TEMPLATE_REQUIRED_QA_COMBOS} QA hash match: ${unverifiedReleaseSlugs.sort().join(", ")}`,
    );
  }
  if (previewFailedSlugs.length > 0) {
    alerts.push(
      `${previewFailedSlugs.length} AI template preview MP4 endpoint(s) unreachable: ${previewFailedSlugs.join(", ")}`,
    );
  }

  // 2. Customer Funnel (24h window & 14d)
  const funnelWindow = summarizeFunnelPeriod(input.funnelWindow);
  const funnel14d = summarizeFunnelPeriod(input.funnel14d);

  const viewsWindow = new Map<string, number>();
  const views14d = new Map<string, number>();
  const unlockErrWindow = new Map<string, number>();
  const unlockErr14d = new Map<string, number>();
  const downloadErrWindow = new Map<string, number>();
  const downloadErr14d = new Map<string, number>();

  for (const row of input.funnelDetail) {
    if (row.isTeam) continue;
    if (row.name === TEMPLATE_FUNNEL_EVENTS.detailView && row.slug) {
      views14d.set(row.slug, (views14d.get(row.slug) ?? 0) + row.events);
      if (row.inWindow) {
        viewsWindow.set(row.slug, (viewsWindow.get(row.slug) ?? 0) + row.events);
      }
    } else if (row.name === TEMPLATE_FUNNEL_EVENTS.unlock && row.status && row.status !== "ok") {
      unlockErr14d.set(row.status, (unlockErr14d.get(row.status) ?? 0) + row.events);
      if (row.inWindow) {
        unlockErrWindow.set(row.status, (unlockErrWindow.get(row.status) ?? 0) + row.events);
      }
    } else if (row.name === TEMPLATE_FUNNEL_EVENTS.download && row.status && row.status !== "ok") {
      downloadErr14d.set(row.status, (downloadErr14d.get(row.status) ?? 0) + row.events);
      if (row.inWindow) {
        downloadErrWindow.set(row.status, (downloadErrWindow.get(row.status) ?? 0) + row.events);
      }
    }
  }

  const severeUnlockErrorsWindow = [...unlockErrWindow.entries()].filter(
    ([code]) => !BENIGN_UNLOCK_ERROR_CODES.has(code),
  );
  if (severeUnlockErrorsWindow.length > 0) {
    const summary = severeUnlockErrorsWindow
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([code, count]) => `${code}×${count}`)
      .join(", ");
    alerts.push(`Customer AI template unlock errors in window: ${summary}`);
  }
  if (downloadErrWindow.size > 0) {
    const summary = topCounts(downloadErrWindow, 5)
      .map((r) => `${r.code}×${r.count}`)
      .join(", ");
    alerts.push(`Customer AI template download errors in window: ${summary}`);
  }

  // 3. Unlocks & Credits
  const unlocksWindow = emptyUnlockPeriod();
  const unlocksAllTime = emptyUnlockPeriod();
  const bySlugAll = new Map<string, { count: number; credits: number }>();

  for (const row of input.unlocks) {
    addUnlockRow(unlocksAllTime, row);
    if (row.inWindow) addUnlockRow(unlocksWindow, row);
    if (!row.isTeam && row.slug) {
      const count = row.freeCount + row.paidCount;
      if (count > 0) {
        const prev = bySlugAll.get(row.slug) ?? { count: 0, credits: 0 };
        prev.count += count;
        prev.credits += row.credits;
        bySlugAll.set(row.slug, prev);
      }
    }
  }

  // 4. Admin Audit Actions in window
  const auditByAction = new Map<string, { count: number; slugs: Set<string> }>();
  for (const row of input.auditActions) {
    if (!row.action) continue;
    const acc = auditByAction.get(row.action) ?? { count: 0, slugs: new Set<string>() };
    acc.count += row.count;
    if (row.slug) acc.slugs.add(row.slug);
    auditByAction.set(row.action, acc);
  }

  return {
    catalog: {
      total: input.catalog.length,
      published: published.length,
      unpublished: unpublished.length,
      publishedFree: published.filter((c) => c.price === 0).length,
      publishedPaid: published.filter((c) => c.price > 0).length,
      launchSlotsFilled,
      launchSlotsTotal: AI_TEMPLATE_LAUNCH_SLOT_COUNT,
      missingOrUnpublishedVersionSlugs: missingOrUnpublishedVersionSlugs.sort(),
      withdrawnCurrentSlugs: withdrawnCurrentSlugs.sort(),
      unverifiedReleaseSlugs: unverifiedReleaseSlugs.sort(),
      withdrawnVersionsTotal,
      withdrawnVersionsInWindow,
      previewChecked: input.previewChecks !== null,
      previewFailedSlugs,
    },
    funnel: {
      window: funnelWindow,
      last14d: funnel14d,
      topViewedSlugsWindow: topCounts(viewsWindow, 5).map(({ code, count }) => ({ slug: code, views: count })),
      topViewedSlugs14d: topCounts(views14d, 5).map(({ code, count }) => ({ slug: code, views: count })),
    },
    unlocks: {
      window: unlocksWindow,
      allTime: unlocksAllTime,
      bySlugCustomerAllTime: [...bySlugAll.entries()]
        .map(([slug, v]) => ({ slug, count: v.count, credits: v.credits }))
        .sort((a, b) => b.count - a.count || b.credits - a.credits || a.slug.localeCompare(b.slug))
        .slice(0, 10),
    },
    errors: {
      unlockErrorsWindow: topCounts(unlockErrWindow, 8),
      unlockErrors14d: topCounts(unlockErr14d, 8),
      downloadErrorsWindow: topCounts(downloadErrWindow, 8),
      downloadErrors14d: topCounts(downloadErr14d, 8),
    },
    adminAuditWindow: [...auditByAction.entries()]
      .map(([action, v]) => ({ action, count: v.count, slugs: [...v.slugs].sort() }))
      .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action)),
    alerts,
  };
}

// ── Markdown Renderer ────────────────────────────────────────────────────────

function listOrDash(values: string[], limit = 8): string {
  if (values.length === 0) return "—";
  const shown = values.slice(0, limit).join(", ");
  return values.length > limit ? `${shown} (+${values.length - limit} more)` : shown;
}

function codes(rows: { code: string; count: number }[]): string {
  return rows.length === 0 ? "—" : rows.map((r) => `${r.code}×${r.count}`).join(", ");
}

function pct(part: number, whole: number): string {
  if (whole <= 0) return "—";
  return `${Math.round((part / whole) * 100)}%`;
}

export function renderAiTemplateMarkdown(section: AiTemplateAuditSection): string {
  const { catalog, funnel, unlocks, errors, adminAuditWindow } = section;
  const lines: string[] = [];

  lines.push("## 8. AI Templates (คลังเทมเพลต AI — /templates)");
  lines.push("");
  lines.push("_Not part of the 0–100 scorecard. Customer-only funnel & unlocks (team `ADMIN` separated); slugs are catalog ids, not customer data._");
  lines.push("");

  if (section.alerts.length > 0) {
    lines.push("**Alerts**");
    for (const alert of section.alerts) lines.push(`- ⚠️ ${alert}`);
    lines.push("");
  }

  lines.push("### 8.1 Catalog & release health");
  lines.push("");
  lines.push(
    `- Catalog: **${catalog.published}** published (${catalog.publishedFree} free, ${catalog.publishedPaid} paid) · ${catalog.unpublished} unpublished · Launch slots: **${catalog.launchSlotsFilled}/${catalog.launchSlotsTotal}**`,
  );
  lines.push(
    `- Published without active version: **${catalog.missingOrUnpublishedVersionSlugs.length}** — ${listOrDash(catalog.missingOrUnpublishedVersionSlugs)}`,
  );
  lines.push(
    `- Published pointing to withdrawn version: **${catalog.withdrawnCurrentSlugs.length}** — ${listOrDash(catalog.withdrawnCurrentSlugs)}`,
  );
  lines.push(
    `- Published missing approved review or ${AI_TEMPLATE_REQUIRED_QA_COMBOS}/${AI_TEMPLATE_REQUIRED_QA_COMBOS} QA hash match: **${catalog.unverifiedReleaseSlugs.length}** — ${listOrDash(catalog.unverifiedReleaseSlugs)}`,
  );
  lines.push(
    `- Withdrawn versions: **${catalog.withdrawnVersionsTotal}** all time (${catalog.withdrawnVersionsInWindow} in window)`,
  );
  lines.push(
    catalog.previewChecked
      ? `- Preview MP4 reachability (\`/api/templates/<slug>/preview\`): **${catalog.previewFailedSlugs.length}** unreachable — ${listOrDash(catalog.previewFailedSlugs)}`
      : "- Preview MP4 reachability: not checked on this source",
  );
  lines.push("");

  lines.push("### 8.2 Customer funnel (team excluded)");
  lines.push("");
  lines.push(
    `| Step | This window actors (signed-in) | Conv vs list | Last ${AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS}d actors (signed-in) | Conv vs list |`,
  );
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  const winTop = funnel.window.steps[0]?.actors ?? 0;
  const d14Top = funnel.last14d.steps[0]?.actors ?? 0;
  for (let i = 0; i < funnel.window.steps.length; i += 1) {
    const w = funnel.window.steps[i]!;
    const d14 = funnel.last14d.steps[i]!;
    const wConv = i === 0 ? "100%" : pct(w.actors, winTop);
    const d14Conv = i === 0 ? "100%" : pct(d14.actors, d14Top);
    lines.push(
      `| ${w.label} (\`${w.key}\`) | ${w.actors} (${w.signedIn}) | ${wConv} | ${d14.actors} (${d14.signedIn}) | ${d14Conv} |`,
    );
  }
  lines.push("");
  lines.push(
    `- Dashboard free starter card (customer actors): window shown ${funnel.window.starterCard.shown} · claimed ${funnel.window.starterCard.claimed} · dismissed ${funnel.window.starterCard.dismissed} | ${AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS}d shown ${funnel.last14d.starterCard.shown} · claimed ${funnel.last14d.starterCard.claimed} · dismissed ${funnel.last14d.starterCard.dismissed}`,
  );
  lines.push(
    `- Top viewed templates (customer): window ${funnel.topViewedSlugsWindow.length === 0 ? "—" : funnel.topViewedSlugsWindow.map((s) => `${s.slug}×${s.views}`).join(", ")} | ${AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS}d ${funnel.topViewedSlugs14d.length === 0 ? "—" : funnel.topViewedSlugs14d.map((s) => `${s.slug}×${s.views}`).join(", ")}`,
  );
  lines.push(
    `- Team template telemetry events excluded: window ${funnel.window.teamEvents} · ${AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS}d ${funnel.last14d.teamEvents}`,
  );
  lines.push("");

  lines.push("### 8.3 Unlocks & credits");
  lines.push("");
  lines.push(
    "| Window | Customer unlocks | Free | Paid | Credits | Purchased / Granted / Promo | Team unlocks |",
  );
  lines.push("| --- | ---: | ---: | ---: | ---: | --- | ---: |");
  for (const [label, u] of [
    ["This window", unlocks.window],
    ["All time", unlocks.allTime],
  ] as const) {
    lines.push(
      `| ${label} | ${u.customerTotal} | ${u.customerFree} | ${u.customerPaid} | ${u.customerCredits} | ${u.customerFromPurchased} / ${u.customerFromGranted} / ${u.customerFromPromotional} | ${u.teamTotal} |`,
    );
  }
  lines.push("");
  lines.push(
    `- Customer unlocks by template (all time): ${unlocks.bySlugCustomerAllTime.length === 0 ? "—" : unlocks.bySlugCustomerAllTime.map((s) => `${s.slug}×${s.count}${s.credits > 0 ? ` (${s.credits}cr)` : ""}`).join(", ")}`,
  );
  lines.push("");

  lines.push("### 8.4 Errors & admin audit activity");
  lines.push("");
  lines.push(
    `- Customer unlock errors: window ${codes(errors.unlockErrorsWindow)} · ${AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS}d ${codes(errors.unlockErrors14d)}`,
  );
  lines.push(
    `- Customer download errors: window ${codes(errors.downloadErrorsWindow)} · ${AI_TEMPLATE_FUNNEL_LOOKBACK_DAYS}d ${codes(errors.downloadErrors14d)}`,
  );
  lines.push(
    `- Admin audit actions in window: ${adminAuditWindow.length === 0 ? "—" : adminAuditWindow.map((a) => `${a.action}×${a.count}${a.slugs.length > 0 ? ` (${listOrDash(a.slugs, 4)})` : ""}`).join(" · ")}`,
  );
  lines.push("");

  return lines.join("\n");
}
