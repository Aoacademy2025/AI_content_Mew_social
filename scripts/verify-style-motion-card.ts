/**
 * Style Community — the motion card a clip style shows in its preview.
 *
 * A clip style's preview clip carries one motion card, but applying the style
 * never asked for it: `featuredMotionTemplateIds` was read by nothing. The
 * render now adds that card itself, with the text taken from the script.
 *
 * Run: npx tsx scripts/verify-style-motion-card.ts
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  motionTemplateEntry,
  type MotionTemplateId,
} from "../src/lib/motion-broll-catalog";
import { ALL_SEEDED_STYLE_ITEMS } from "../src/lib/style-community-batch1-data";
import {
  SCRIPT_FILLED_MOTION_CARD_TEMPLATES,
  placeStyleMotionCard,
  styleMotionCardFromSnapshotJson,
  type StyleMotionCard,
} from "../src/lib/style-motion-card";
import {
  applyStyleCommunityWindowOverridesToBgVideos,
  enforceMotionOverrideWindowMinHoldMs,
} from "../src/lib/style-community-window-overrides";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`);
  }
}

function snapshotJson(slug: string, overrides: Record<string, unknown> = {}): string {
  const item = ALL_SEEDED_STYLE_ITEMS.find((candidate) => candidate.slug === slug);
  if (!item) throw new Error(`seed style not found: ${slug}`);
  return JSON.stringify({
    schemaVersion: 1,
    itemSlug: item.slug,
    itemKind: item.kind,
    version: item.version,
    accessTier: item.accessTier,
    useBrandColorsOverride: false,
    recipe: item.recipe,
    appliedAt: "2026-12-08T00:00:00.000Z",
    ...overrides,
  });
}

/** Records every line the painter draws, so a test can read the card like a viewer does. */
function drawnText(config: Parameters<typeof paintMotionBrollCanvas>[1]): string[] {
  const lines: string[] = [];
  const noop = () => {};
  const base: Record<string, unknown> = {
    measureText: (text: string) => ({ width: String(text).length * 10 }),
    fillText: (text: string) => { lines.push(String(text)); },
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
  };
  const ctx = new Proxy(base, {
    get: (target, key) => (key in target ? target[key as string] : noop),
    set: () => true,
  });
  const canvas = {
    width: 1080,
    height: 1920,
    getContext: (kind: string) => (kind === "2d" ? ctx : null),
  } as unknown as HTMLCanvasElement;
  for (const progress of [0.5, 1]) paintMotionBrollCanvas(canvas, config, progress);
  return [...new Set(lines)];
}

const THAI = /[฀-๿]/u;
const squash = (text: string) => text.replace(/[\s….]+/gu, "");

const windows = [
  { startMs: 0, endMs: 2_600, text: "รู้ไหมว่าอยุธยาล่มเพราะอะไร" },
  { startMs: 2_600, endMs: 5_600, text: "กรุงศรีอยุธยาเคยเป็นเมืองท่าที่รุ่งเรืองที่สุด" },
  { startMs: 5_600, endMs: 9_000, text: "แต่สงครามครั้งเดียวเปลี่ยนทุกอย่าง จนเหลือเพียงซากปรักหักพัง" },
  { startMs: 9_000, endMs: 12_400, text: "ผู้คนอพยพลงใต้ แล้วตั้งเมืองใหม่ริมแม่น้ำ" },
  { startMs: 12_400, endMs: 15_500, text: "และนั่นคือจุดเริ่มต้นของกรุงเทพ" },
  { startMs: 15_500, endMs: 18_000, text: "กดติดตามไว้ดูตอนต่อไป" },
];

console.log("\n1. Which card a style brings");
{
  const card = styleMotionCardFromSnapshotJson(snapshotJson("clip-3d-diorama-world-history"));
  check(
    "a clip style brings the first featured card",
    card?.templateId === "paper.chronicle-timeline" && card.itemSlug === "clip-3d-diorama-world-history",
    JSON.stringify(card),
  );
  check(
    "the card uses the style's own palette",
    Array.isArray(card?.palette) && card!.palette!.length === 3,
    JSON.stringify(card?.palette),
  );

  const branded = styleMotionCardFromSnapshotJson(
    snapshotJson("clip-3d-diorama-world-history", { useBrandColorsOverride: true }),
  );
  check("with 'use my brand colours' the style palette is not forced", branded?.palette === null);

  const skipsUnsafe = styleMotionCardFromSnapshotJson(snapshotJson("clip-true-crime"));
  check(
    "a featured card that would draw sample text is skipped for the next safe one",
    skipsUnsafe?.templateId === "paper.quote-stamp",
    JSON.stringify(skipsUnsafe),
  );

  check(
    "a style whose featured cards all draw sample text brings no card",
    styleMotionCardFromSnapshotJson(snapshotJson("clip-health-simple")) === null,
  );
  check(
    "a motion-heavy style brings no extra card (every window is already motion)",
    styleMotionCardFromSnapshotJson(snapshotJson("clip-faceless-doodle-explainer")) === null,
  );
  check(
    "a style with no featured card brings none",
    styleMotionCardFromSnapshotJson(snapshotJson("clip-thai-ghost")) === null,
  );
  const insert = ALL_SEEDED_STYLE_ITEMS.find((item) => item.kind === "motion_insert");
  check(
    "a motion insert snapshot brings no style card",
    insert !== undefined && styleMotionCardFromSnapshotJson(snapshotJson(insert.slug)) === null,
  );
  check(
    "an unreadable snapshot brings no card",
    styleMotionCardFromSnapshotJson("{not json") === null
      && styleMotionCardFromSnapshotJson(null) === null
      && styleMotionCardFromSnapshotJson(JSON.stringify({ schemaVersion: 9 })) === null,
  );
}

const card: StyleMotionCard = {
  templateId: "paper.chronicle-timeline",
  itemSlug: "clip-3d-diorama-world-history",
  version: "1.0.0",
  palette: ["#1c1917", "#b45309", "#fde68a"],
};

console.log("\n2. Where the card goes");
{
  const placed = placeStyleMotionCard({ card, windows, headlineEndMs: 3_000 });
  check(
    "the card takes the first window that starts after the headline has gone",
    placed !== undefined && Object.keys(placed).join(",") === "2",
    JSON.stringify(placed && Object.keys(placed)),
  );
  const noHeadline = placeStyleMotionCard({ card, windows, headlineEndMs: 0 });
  check(
    "with no headline it takes the window right after the opening hook",
    noHeadline !== undefined && Object.keys(noHeadline).join(",") === "1",
    JSON.stringify(noHeadline && Object.keys(noHeadline)),
  );
  check("no card is given a place when no style card exists", placeStyleMotionCard({ card: null, windows, headlineEndMs: 0 }) === undefined);
  check(
    "a clip with fewer than three windows gets no card",
    placeStyleMotionCard({ card, windows: windows.slice(0, 2), headlineEndMs: 0 }) === undefined,
  );
  check(
    "the closing window is never replaced",
    placeStyleMotionCard({ card, windows, headlineEndMs: 15_000 }) === undefined,
  );

  const explicit = {
    "3": { motionTemplate: { templateId: "bento.glass-metrics" }, itemSlug: "motion-insert-picked-by-user", version: "1.0.0" },
  };
  const kept = placeStyleMotionCard({ card, windows, headlineEndMs: 3_000, explicitOverrides: explicit });
  check(
    "an insert the customer picked wins — no second card is added",
    kept !== undefined
      && Object.keys(kept).join(",") === "3"
      && kept["3"]?.itemSlug === "motion-insert-picked-by-user",
    JSON.stringify(kept && Object.keys(kept)),
  );
}

console.log("\n3. What the card says");
{
  const placed = placeStyleMotionCard({ card, windows, headlineEndMs: 3_000 });
  const template = placed?.["2"]?.motionTemplate;
  const defaults = motionTemplateEntry("paper.chronicle-timeline").defaultProps;
  check("the card keeps the style's template", template?.templateId === "paper.chronicle-timeline");
  check(
    "title and list come from the script, not the sample text",
    template !== undefined
      && template.props.title !== defaults.title
      && (template.props.items ?? []).every((item) => !(defaults.items ?? []).includes(item)),
    JSON.stringify(template?.props),
  );
  check(
    "the title is not repeated as the first list line",
    template !== undefined && !(template.props.items ?? []).includes(template.props.title ?? ""),
    JSON.stringify(template?.props),
  );
  check(
    "the card is tinted with the style palette",
    template?.brandCi.primaryColor.toLowerCase() === "#b45309",
    JSON.stringify(template?.brandCi),
  );
  check("the entry records which style it came from", placed?.["2"]?.itemSlug === card.itemSlug);

  const thin = windows.map((window) => ({ ...window, text: "ครับ" }));
  check(
    "a window with too little to say gets no card rather than sample text",
    placeStyleMotionCard({ card, windows: thin, headlineEndMs: 3_000 }) === undefined,
  );
}

console.log("\n4. No sample text reaches the screen");
{
  const script = windows.map((window) => window.text).join(" ");
  for (const templateId of SCRIPT_FILLED_MOTION_CARD_TEMPLATES) {
    const placed = placeStyleMotionCard({
      card: { ...card, templateId: templateId as MotionTemplateId },
      windows,
      headlineEndMs: 3_000,
    });
    const template = placed?.["2"]?.motionTemplate;
    const lines = template ? drawnText(template) : [];
    const thaiLines = lines.filter((line) => THAI.test(line));
    const strangers = thaiLines.filter((line) => {
      const body = squash(line.replace(/^[\d.•◆✦✓“”\s]+/u, ""));
      return body.length > 0 && !squash(script).includes(body);
    });
    check(
      `${templateId}: every Thai line on the card is the customer's own words`,
      template !== undefined && thaiLines.length > 0 && strangers.length === 0,
      `strangers=${JSON.stringify(strangers)} drawn=${JSON.stringify(lines)}`,
    );
  }
}

console.log("\n5. The card reaches the render");
{
  const placed = placeStyleMotionCard({ card, windows, headlineEndMs: 3_000 });
  const bgVideos = windows.map((window) => ({
    src: "stock.mp4",
    provider: "pexels",
    start: window.startMs / 1_000,
    end: window.endMs / 1_000,
  }));
  const out = applyStyleCommunityWindowOverridesToBgVideos(bgVideos, placed);
  check(
    "only the chosen window becomes a motion card",
    out.map((segment) => segment.provider).join(",") === "pexels,pexels,motion,pexels,pexels,pexels",
    out.map((segment) => segment.provider).join(","),
  );

  const held = enforceMotionOverrideWindowMinHoldMs(windows, placed, 18_000, { minOpeningWindowMs: 3_000 });
  check(
    "the card is held long enough to read and still starts after the headline",
    held[2]!.endMs - held[2]!.startMs >= 4_200 && held[2]!.startMs >= 3_000,
    `${held[2]!.startMs}–${held[2]!.endMs}`,
  );

  const orchestrator = readFileSync(
    path.join(__dirname, "../src/lib/mcp/orchestrator.ts"),
    "utf8",
  );
  const scriptPath = orchestrator.slice(orchestrator.indexOf("const scriptHeadlineHookEndMs"));
  check(
    "the script render places the style card once the windows exist",
    /placeStyleMotionCard\(\{/.test(scriptPath),
  );
  const cardGuard = scriptPath.slice(
    scriptPath.indexOf("const styleMotionCard ="),
    scriptPath.indexOf("const styleWindowOverrides ="),
  );
  check(
    "a render whose AI images were planned ahead still gets the card",
    cardGuard.length > 0 && !/narrativeAlignedWindows/.test(cardGuard),
    "ai_image styles on Hero AI Image always carry a visual plan — skipping them hides the card on the styles that feature it",
  );
  check(
    "min-hold, stock fetch and the final overlay all use the placed card",
    (scriptPath.match(/input\.styleCommunityWindowOverrides/g) ?? []).length === 1
      && (scriptPath.match(/styleWindowOverrides/g) ?? []).length >= 7,
    "the script path must read input.styleCommunityWindowOverrides only as the card's explicitOverrides",
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
