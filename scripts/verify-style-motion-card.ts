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
  MOTION_TEMPLATE_IDS,
  motionTemplateEntry,
  normalizeMotionTemplateConfig,
  planMotionSceneForWindow,
  yieldMotionHeadersToHeadline,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "../src/lib/motion-broll-catalog";
import { ALL_SEEDED_STYLE_ITEMS } from "../src/lib/style-community-batch1-data";
import {
  SCRIPT_FILLED_MOTION_CARD_TEMPLATES,
  placeStyleMotionCard,
  styleMotionCardFromSnapshotJson,
  writePickedInsertsFromScript,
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
function drawnText(
  config: Parameters<typeof paintMotionBrollCanvas>[1],
  progresses: readonly number[] = [0.5, 1],
): string[] {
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
  for (const progress of progresses) paintMotionBrollCanvas(canvas, config, progress);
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

  const skipsVerdict = styleMotionCardFromSnapshotJson(snapshotJson("clip-true-crime"));
  check(
    "a featured card whose layout passes a verdict on the script is skipped for the next one",
    skipsVerdict?.templateId === "paper.quote-stamp",
    JSON.stringify(skipsVerdict),
  );

  check(
    "a style whose featured card used to draw sample text now brings it",
    styleMotionCardFromSnapshotJson(snapshotJson("clip-health-simple"))?.templateId === "doodle.step-checklist"
      && styleMotionCardFromSnapshotJson(snapshotJson("clip-finance-clear"))?.templateId === "bento.glass-metrics"
      && styleMotionCardFromSnapshotJson(snapshotJson("clip-shop-review"))?.templateId === "doodle.price-slash-cta",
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

/**
 * What a card may draw that the script did not say: the template's own layout labels,
 * its step counter, and icons. Everything else must be the customer's words.
 */
const LAYOUT_LABELS = new Set([
  "KEY METRICS", "PROCESS FLOW", "SPECIAL REPORT", "CASE FILE", "EDITORIAL VERDICT",
  "HISTORICAL CHRONICLE", "PERFORMANCE ENGINE", "ARCHITECTURE", "SMART UPGRADE",
  "ERA COMPARISON", "ERA A", "ERA B", "VS",
]);
const isLayoutChrome = (line: string) => {
  const text = line.replace(/^[✦\s]+/u, "").trim();
  return (
    LAYOUT_LABELS.has(text)
    || /^STEP \d+\/\d+$/.test(text)
    || /^0\d$/.test(text)
    || !/[\p{L}\p{N}]/u.test(text)
  );
};
/** Strips list numbering, bullets and the "type this word" frame around a script keyword. */
const cardLineBody = (line: string) =>
  line
    .replace(/^[\d.•◆✦✓“”💬\s]+/u, "")
    .replace(/^(พิมพ์คอมเมนต์|พิมพ์)\s*(?=")/u, "")
    .replace(/["“”]/gu, "");
const digitRuns = (text: string) => (text.match(/\d[\d,]*/g) ?? []).map((run) => run.replace(/,/g, ""));

/** Lines on the card that are neither the script nor layout chrome, incl. numbers it never states. */
function strangersOnCard(config: MotionTemplateConfig, script: string): string[] {
  const said = squash(script);
  const saidDigits = new Set(digitRuns(script));
  const strangers = new Set<string>();
  for (const line of drawnText(config, [0.1, 0.5, 1])) {
    if (isLayoutChrome(line)) continue;
    const body = squash(cardLineBody(line));
    if (body && !said.includes(body)) strangers.add(line);
  }
  // Count-up numbers animate, so a number is judged where it lands.
  for (const line of drawnText(config, [1])) {
    if (isLayoutChrome(line)) continue;
    const numbered = line.replace(/^\d+\.\s/u, "");
    if (digitRuns(numbered).some((run) => !saidDigits.has(run))) strangers.add(line);
  }
  return [...strangers];
}

const SCRIPTS: Record<string, string> = {
  plain: "ผู้คนอพยพลงใต้ แล้วตั้งเมืองใหม่ริมแม่น้ำ จนกลายเป็นเมืองหลวงแห่งใหม่",
  price: "สนใจคอร์สนี้ ราคาพิเศษเพียง 990 บาท ทักแชตมาได้เลย",
  keyword: "อยากได้เทมเพลตนี้ พิมพ์คำว่า สนใจ ใต้คลิป แล้วรอรับลิงก์ได้เลย",
  stat: "ยอดขายพุ่งขึ้น 35% ภายในสามเดือน เพราะเปลี่ยนวิธีเล่าเรื่อง",
  year: "ปี 2310 กรุงศรีอยุธยาเสียเมือง หลังถูกล้อมนานกว่าหนึ่งปี",
  contrast: "แทนที่จะเกริ่นยาว ลองเปิดด้วยคำตอบ แล้วคนดูจะอยู่ต่อ",
};

console.log("\n5. Every motion template says only what the script says");
{
  for (const templateId of MOTION_TEMPLATE_IDS) {
    const entry = motionTemplateEntry(templateId);
    const strangers: string[] = [];
    let blank = 0;
    for (const [name, script] of Object.entries(SCRIPTS)) {
      // Every position in the clip: the opening, the middle windows, and the last one.
      for (let windowIndex = 0; windowIndex < 8; windowIndex += 1) {
        const config = planMotionSceneForWindow({
          themeId: entry.themeId,
          templateId,
          windowIndex,
          totalWindows: 8,
          spokenText: script,
        });
        for (const line of strangersOnCard(config, script)) strangers.push(`${name}#${windowIndex}: ${line}`);
        const saysSomething = drawnText(config).some(
          (line) => !isLayoutChrome(line) && squash(script).includes(squash(cardLineBody(line))),
        );
        if (!saysSomething) blank += 1;
      }
    }
    check(
      `${templateId}: no sample text, no number the script never states, never blank`,
      strangers.length === 0 && blank === 0,
      `blank=${blank} strangers=${JSON.stringify([...new Set(strangers)].slice(0, 6))}`,
    );
  }

  const preview = normalizeMotionTemplateConfig({ templateId: "paper.headline-highlighter" });
  check(
    "a gallery preview with no script still shows the catalog sample",
    preview !== null && drawnText(preview).some((line) => THAI.test(line)),
  );
}

console.log("\n6. An insert the customer picked is written from the script too");
{
  const sampleInsert = (templateId: MotionTemplateId) => {
    const entry = motionTemplateEntry(templateId);
    return {
      motionTemplate: { templateId, themeId: entry.themeId, props: { ...entry.defaultProps }, ...entry.defaultProps },
      itemSlug: "motion-insert-under-test",
      version: "1.0.0",
    };
  };
  const script = windows.map((window) => window.text).join(" ");

  for (const templateId of ["paper.headline-highlighter", "bento.glass-metrics", "bento.pricing-verdict", "chat.viral-comment-reply"] as const) {
    for (const saved of [false, true]) {
      const overrides = { "3": sampleInsert(templateId) };
      const placed = placeStyleMotionCard({
        card: null,
        windows,
        headlineEndMs: 3_000,
        explicitOverrides: saved ? JSON.parse(JSON.stringify(overrides)) : overrides,
      });
      const template = placed?.["3"]?.motionTemplate;
      check(
        `${templateId} (${saved ? "saved" : "new"}): an unedited insert shows the script, not the catalog sample`,
        template !== undefined
          && template.templateId === templateId
          && placed?.["3"]?.itemSlug === "motion-insert-under-test"
          && strangersOnCard(template, script).length === 0
          && drawnText(template).some((line) => squash(windows[3]!.text).includes(squash(cardLineBody(line))) && THAI.test(line)),
        `strangers=${JSON.stringify(template ? strangersOnCard(template, script) : [])} drawn=${JSON.stringify(template ? drawnText(template) : [])}`,
      );
    }
  }

  const edited = sampleInsert("paper.headline-highlighter");
  edited.motionTemplate = {
    ...edited.motionTemplate,
    title: "โปรเปิดร้านใหม่ของเรา",
    props: { ...edited.motionTemplate.props, title: "โปรเปิดร้านใหม่ของเรา" },
  };
  const keptAsTyped = placeStyleMotionCard({
    card: null,
    windows,
    headlineEndMs: 3_000,
    explicitOverrides: { "3": edited },
  });
  check(
    "authored copy survives while untouched example fields are script-filled",
    keptAsTyped?.["3"]?.motionTemplate.title === "โปรเปิดร้านใหม่ของเรา"
      && keptAsTyped["3"]!.motionTemplate.copySource === "script",
    JSON.stringify(keptAsTyped?.["3"]?.motionTemplate),
  );

  const silent = windows.map((window) => ({ ...window, text: "" }));
  check(
    "an unedited insert on a window where nothing is said is dropped, not shown with sample text",
    writePickedInsertsFromScript({ "3": sampleInsert("paper.headline-highlighter") }, silent) === undefined,
  );

  const orchestratorSource = readFileSync(path.join(__dirname, "../src/lib/mcp/orchestrator.ts"), "utf8");
  check(
    "the upload render writes picked inserts from the script as well",
    /writePickedInsertsFromScript\(/.test(orchestratorSource),
  );

  const inspector = readFileSync(
    path.join(__dirname, "../src/app/(dashboard)/video-editor/_v2/BrollWindowInspector.tsx"),
    "utf8",
  );
  check(
    "the editor never refills a card's text from the catalog sample",
    !/defaultProps\.(headerText|title|subtitle|badgeText|leftText|rightText|items)/.test(inspector),
    "typing over one line must not bring the sample list back on the others",
  );
}

console.log("\n7. The card reaches the render");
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
    (scriptPath.match(/input\.styleCommunityWindowOverrides/g) ?? []).length === 2
      && scriptPath.includes("Object.keys(input.styleCommunityWindowOverrides ?? {}).length === 0")
      && (scriptPath.match(/styleWindowOverrides/g) ?? []).length >= 7,
    "raw overrides may only protect authored window boundaries and seed explicitOverrides; downstream consumers use the placed card",
  );
}

console.log("\n8. A card under the headline gives up its own header");
{
  // The headline is laid over the finished preview at export, so the preview is rendered
  // without it: the card has to be told at plan time that the headline will be there.
  const opening = planMotionSceneForWindow({
    themeId: "paper-cutout-doc",
    templateId: "paper.headline-highlighter",
    windowIndex: 0,
    totalWindows: 6,
    spokenText: windows[0]!.text,
  });
  const later = planMotionSceneForWindow({
    themeId: "paper-cutout-doc",
    templateId: "paper.headline-highlighter",
    windowIndex: 3,
    totalWindows: 6,
    spokenText: windows[3]!.text,
  });
  const bgVideos = [
    { src: "motion://paper.headline-highlighter", provider: "motion", start: 0, end: 2.6, motionTemplate: opening },
    { src: "stock.mp4", provider: "pexels", start: 2.6, end: 5.6 },
    { src: "motion://paper.headline-highlighter", provider: "motion", start: 9, end: 12.4, motionTemplate: later },
  ];
  const yielded = yieldMotionHeadersToHeadline(bgVideos, 3_000);
  const flag = (segment: unknown) =>
    (segment as { motionTemplate?: { suppressTopHeader?: boolean } }).motionTemplate?.suppressTopHeader === true;
  check(
    "only a motion card that starts while the headline is up yields its header",
    flag(yielded[0]) && !flag(yielded[1]) && !flag(yielded[2]) && yielded[1] === bgVideos[1] && yielded[2] === bgVideos[2],
    JSON.stringify(yielded.map(flag)),
  );
  check(
    "with no headline nothing changes",
    yieldMotionHeadersToHeadline(bgVideos, 0).every((segment, i) => segment === bgVideos[i]),
  );

  const yieldedCard = (yielded[0] as { motionTemplate: MotionTemplateConfig }).motionTemplate;
  check(
    "the yielding card no longer draws its header label; the same card later in the clip still does",
    drawnText(opening).includes("SPECIAL REPORT")
      && !drawnText(yieldedCard).includes("SPECIAL REPORT")
      && drawnText(yieldedCard).some((line) => THAI.test(line)),
    JSON.stringify(drawnText(yieldedCard)),
  );
  check(
    "the flag survives the config being stored and read back",
    normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(yieldedCard)))?.suppressTopHeader === true
      && normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(opening)))?.suppressTopHeader === undefined,
  );

  const orchestrator = readFileSync(path.join(__dirname, "../src/lib/mcp/orchestrator.ts"), "utf8");
  check(
    "both the script render and the upload render tell their opening cards about the headline",
    (orchestrator.match(/yieldMotionHeadersToHeadline\(/g) ?? []).length >= 2,
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
