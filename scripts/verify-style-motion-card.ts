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

import { CURRENT_LOOK, withLookText } from "../src/lib/look";
import { firstCardWindow, ownStyleCards, presenterWindows } from "../src/lib/restyled-cards";
import { firstClearWindow, placeUnplacedInsert } from "../src/lib/style-community-window-overrides";
import { hasRoomForCards } from "../src/lib/study-cards";
import { closingMarks } from "../src/remotion/expert-steps";
import { chatVoices } from "../src/lib/chat-voices";
import { pickedMotionInsert } from "../src/lib/picked-motion-insert";
import { otherCount, spokenLists } from "../src/lib/spoken-list";
import { spokenValues } from "../src/lib/motion-insert-copy";

import {
  MOTION_TEMPLATE_IDS,
  motionTemplateEntry,
  normalizeMotionTemplateConfig,
  planMotionSceneForWindow,
  resolveMotionBrandCiFromPalette,
  yieldMotionHeadersToHeadline,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "../src/lib/motion-broll-catalog";
import {
  buildBrollWindows, buildFixedCountBrollWindows, buildPacedAutoBrollWindows, capAutoBrollWindows,
  type BrollWindowCaption,
} from "../src/lib/broll-windows";
import { baseGraphemeCount } from "../src/lib/card-line-budget";
import { clipDirection } from "../src/lib/motion-direction";
import { layoutFor, motionCardTexts, phraseClock, planInsertWindows, retimeMotionWindows, spokenKey, spokenPhrases, sureInsert, timeMotionCard, timeMotionWindows, wholePhrases } from "../src/lib/motion-insert-copy";
import { buildScriptedMotionWindows } from "../src/lib/motion-windows";
import { ALL_SEEDED_STYLE_ITEMS } from "../src/lib/style-community-batch1-data";
import {
  SCRIPT_FILLED_MOTION_CARD_TEMPLATES,
  motionCopyWindows,
  placeStyleMotionCard,
  planPresenterCard,
  planStyleCard,
  stockWithCards,
  styleMotionCardFromSnapshotJson,
  styleMotionPlan,
  writePickedInsertsFromScript,
  type StyleMotionCard,
} from "../src/lib/style-motion-card";
import {
  applyStyleCommunityWindowOverridesToBgVideos,
  enforceMotionOverrideWindowMinHoldMs,
} from "../src/lib/style-community-window-overrides";
import { scriptHeadline } from "../src/lib/headline-hook";
import { captionsSpeakForCard, motionVisibleCopy, overlayMotionCards } from "../src/lib/motion-visible-copy";
import { previewCaptions } from "../src/lib/overlay-caption-placement";
import { planStudyCards } from "../src/lib/study-cards";
import { currencySign, priceTags } from "../src/lib/spoken-price";
import { ownMark, withoutOwnMark } from "../src/lib/waiting-rows";
import { stepPicture } from "../src/remotion/expert-steps";
import { sideMoods, timeHead } from "../src/remotion/study-doodle";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { shopScreen } from "../src/remotion/study-shop-screens";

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
  for (const progress of progresses) paintMotionBrollCanvas(canvas, config, progress, { look: 2 });
  return [...new Set(lines)];
}

const THAI = /[฀-๿]/u;
const squash = (text: string) => text.replace(/[\s….]+/gu, "");

const windows = [
  { startMs: 0, endMs: 2_600, text: "รู้ไหมว่าอยุธยาล่มเพราะอะไร" },
  { startMs: 2_600, endMs: 6_400, text: "กรุงศรีอยุธยาสร้างกำแพงเมืองไว้รอบเกาะ" },
  { startMs: 6_400, endMs: 10_800, text: "แต่ประตูเมืองพังลงในคืนเดียว จนเหลือเพียงซากปรักหักพัง" },
  { startMs: 10_800, endMs: 14_400, text: "ผู้คนอพยพลงใต้ แล้วตั้งเมืองใหม่ริมแม่น้ำ" },
  { startMs: 14_400, endMs: 17_500, text: "และนั่นคือจุดเริ่มต้นของกรุงเทพ" },
  { startMs: 17_500, endMs: 20_000, text: "กดติดตามไว้ดูตอนต่อไป" },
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
  const unpictured = windows.map((window, index) => index === 2 ? { ...window, text: "แต่สงครามครั้งเดียวเปลี่ยนทุกอย่าง จนเหลือเพียงซากปรักหักพัง" } : window);
  const moved = placeStyleMotionCard({ card, windows: unpictured, headlineEndMs: 3_000 });
  check("words the story card has no picture for keep their footage, and the card takes the next window that has one",
    Object.keys(moved ?? {}).join(",") === "3", JSON.stringify(moved && Object.keys(moved)));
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

{
  const LONG = [
    "รองเท้าวิ่งคู่นี้พื้นนุ่มใส่สบายเดินทั้งวันไม่เมื่อยเท้าและถ้าไม่พอใจเรายินดีคืนเงินให้ภายใน 7 วันโดยไม่ถามเหตุผล",
    "ครีมกันแดดหลอดนี้เนื้อบางเบาไม่ทิ้งคราบขาวกันน้ำกันเหงื่อและคุมมันได้นานถึง 12 ชั่วโมงเหมาะกับอากาศเมืองไทย",
    "คอร์สนี้สอนตั้งแต่เริ่มต้นจนขายของออนไลน์ได้จริงมีแบบฝึกหัดทุกบทและมีทีมงานคอยตอบคำถามตลอด 24 ชั่วโมง",
    "Every order ships from our own warehouse within two business days and arrives with a full refund guarantee",
  ];
  const segments = (text: string) => [...new Intl.Segmenter("th", { granularity: "word" }).segment(text)].map((part) => part.index);
  const cut = (text: string, props: object) => planMotionSceneForWindow({
    themeId: "doodle-explainer", templateId: "doodle.before-after-split", windowIndex: 1, totalWindows: 4, spokenText: text, propsOverride: props,
  }).props!;
  const wrong = LONG.flatMap((text) => {
    const { title, subtitle, items, leftText, rightText } = cut(text, { title: text, subtitle: text, items: [text], leftText: text, rightText: text });
    return ([[title, 80], [subtitle, 140], [items?.[0], 80], [leftText, 64], [rightText, 64]] as const).filter(([line, max]) => {
      if (line === text) return text.length > max;
      return !line?.endsWith("…") || line.length > max || !text.startsWith(line.slice(0, -1))
        || ![0, 1, 2].some((space) => segments(text).includes(line.length - 1 + space)) || /\d$/u.test(line.slice(0, -1));
    }).map(([line]) => line);
  });
  check("a line too long for its card ends after a whole word with an ellipsis", !wrong.length, JSON.stringify(wrong));
  const old = normalizeMotionTemplateConfig({ templateId: "doodle.before-after-split", props: { title: LONG[0], copySource: "script" } })!;
  check("a card that is already stored keeps its text as it was", old.title === LONG[0].slice(0, 80)
    && withLookText(undefined, () => cut(LONG[0], { title: LONG[0] })).title === LONG[0].slice(0, 80));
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
  check(
    "a job without a title of its own still tells the card what the title will say, own recording or not",
    (orchestrator.match(/HookEndMs > 0 \? scriptHeadline\(/g) ?? []).length === 2,
    "the Create page leaves the title to be written from the script",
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
  const stored = (value: object) => normalizeMotionTemplateConfig(JSON.parse(JSON.stringify({ ...opening, ...value })))?.titleUntilMs;
  check(
    "the card knows when the headline has gone, and only a card under a headline does",
    yieldedCard.titleUntilMs === 3_000 && stored(yieldedCard) === 3_000
      && stored({ suppressTopHeader: true, titleUntilMs: -5 }) === undefined && stored({ titleUntilMs: 3_000 }) === undefined,
  );

  const orchestrator = readFileSync(path.join(__dirname, "../src/lib/mcp/orchestrator.ts"), "utf8");
  check(
    "both the script render and the upload render tell their opening cards about the headline",
    (orchestrator.match(/yieldMotionHeadersToHeadline\(/g) ?? []).length >= 2,
  );
}

console.log("\n9. A card replaces footage only when it shows what is said");
{
  type Look = { strategy: string; featured: readonly string[]; palette: readonly string[]; person?: boolean };
  const LOOKS = {
    news: { strategy: "stock", featured: ["paper.headline-highlighter", "hyperframe.kinetic-stat"], palette: ["#111827", "#DC2626", "#E5E7EB"] },
    list: { strategy: "stock", featured: ["cue.step-checklist", "doodle.three-cards-progression"], palette: ["#FFFFFF", "#7C3AED", "#FDE047"] },
    food: { strategy: "stock", featured: ["paper.headline-highlighter", "chat.dm-conversation"], palette: ["#292524", "#EA580C", "#FEF3C7"] },
    repair: { strategy: "stock", featured: ["cue.step-checklist", "bento.glass-metrics"], palette: ["#FFFFFF", "#111827", "#F59E0B"] },
    money: { strategy: "auto_mix", featured: ["bento.glass-metrics", "doodle.chart-vs-reality"], palette: ["#0B132B", "#FACC15", "#F8FAFC"] },
    review: { strategy: "stock", featured: ["bento.pricing-verdict", "doodle.price-slash-cta"], palette: ["#18181B", "#F43F5E", "#FEF08A"] },
    versus: { strategy: "motion_heavy", featured: ["cue.before-after-split", "bento.pricing-verdict"], palette: ["#0F172A", "#10B981", "#FDE047"] },
    talk: { strategy: "cutaway", featured: ["paper.quote-stamp", "bento.glass-metrics"], palette: ["#111827", "#F59E0B", "#F9FAFB"], person: true },
  } satisfies Record<string, Look>;

  const plan = (name: keyof typeof LOOKS, script: string, fixed = false, title?: string) => {
    const style: Look = LOOKS[name];
    const base = JSON.parse(snapshotJson("clip-news-fast"));
    const snapshot = JSON.stringify({ ...base, itemSlug: `clip-${name}-test`, recipe: {
      ...base.recipe, brollStrategy: style.strategy, featuredMotionTemplateIds: style.featured, palette: style.palette,
    } });
    let endMs = 0;
    const captions = spokenPhrases(script).map((text) => {
      const startMs = endMs;
      endMs += 250 + baseGraphemeCount(text) * 115;
      return { text, startMs, endMs };
    });
    const { card, comparison } = styleMotionPlan({ snapshot, brollDisabled: false, automaticTimeline: true });
    const cut = (part: BrollWindowCaption[], partEndMs: number, text: string) => style.strategy === "motion_heavy"
      ? buildScriptedMotionWindows({ script: text, captions: part, audioEndMs: partEndMs, cadenceSec: 2.72 })
      : capAutoBrollWindows(buildPacedAutoBrollWindows(part, 4, partEndMs), part, { enforcePacingWindow: true });
    const clipLook = clipDirection({ styleSlug: `clip-${name}-test`, palette: style.palette, text: script, fontFamily: "Mitr" });
    const shared = {
      captions, clipLook, clock: phraseClock({ script, captions, audioEndMs: endMs }), headlineEndMs: 3_000, headlineOnTop: true, title,
    };
    const before = style.person
      ? endMs < 10_000 ? buildFixedCountBrollWindows(captions, 1, endMs, 120) : buildBrollWindows(captions, 4, endMs)
      : cut(captions, endMs, script);
    const planned = style.person
      ? planPresenterCard({ ...shared, card, windows: before })
      : planStyleCard({ ...shared, card, comparison, windows: before, fixed, cut });
    const windows = planned?.windows ?? before;
    const placed = planned?.at && placeStyleMotionCard({
      card: card ?? comparison, at: planned.at, windows, headlineEndMs: 3_000, clipLook,
    });
    return { before, windows, endMs, index: planned?.at?.index ?? -1, template: placed && Object.values(placed)[0]!.motionTemplate };
  };

  // Places, repairs, food, packing lists and advice: a page with those words says less than the picture.
  const FOOTAGE: readonly (readonly [keyof typeof LOOKS, string])[] = [
    ["food", "ตลาดน้อยวันเสาร์ เดินจากริมน้ำเข้าซอยเล็ก ผ่านศาลเจ้าเก่า แวะกินก๋วยเตี๋ยว จบที่ร้านกาแฟในบ้านไม้"],
    ["repair", "ท่อน้ำรั่วใต้อ่าง ปิดวาล์วก่อนเลย คลายข้อต่อออก พันเทปใหม่ให้แน่น เปิดน้ำแล้วเช็กอีกที"],
    ["food", "ข้าวขาหมูร้านนี้ต้มทั้งคืน หนังนุ่มละลายในปาก น้ำจิ้มรสจัด กินคู่ไข่ต้ม มาก่อนเที่ยงไม่งั้นหมด"],
    ["list", "จัดกระเป๋าไปทะเล ใส่ครีมกันแดด หมวกปีกกว้าง ผ้าเช็ดตัวแห้งไว อย่าลืมถุงกันน้ำ"],
    ["news", "ขนส่งเพิ่มรอบรถช่วงวันหยุด คนเริ่มเดินทางตั้งแต่เย็นนี้ เผื่อเวลาหน่อยนะ จองตั๋วผ่านแอป BUSGO ได้เลย"],
    ["news", "วันนี้ฝนตกหนักทั่วกรุงเทพระวังน้ำท่วมขัง"],
    ["review", "รองเท้าคู่นี้ใส่วิ่งมาสามเดือน พื้นยังนุ่มเหมือนเดิม ระบายอากาศดี ส่งฟรีทั่วไทย กดตะกร้าได้เลย"],
    ["money", "ค่าไฟขึ้นทุกเดือน ไม่ต้องจ่ายเพิ่ม 500 บาทก็ได้ แค่ปิดแอร์ก่อนนอน ถอดปลั๊กที่ไม่ใช้ ลองทำเดือนนี้เลย"],
    ["money", "ถ้าขายได้ 900 บาทต่อวันจะพอไหม ลองคิดต้นทุนก่อน ค่าเช่าเท่าไหร่ ค่าของเท่าไหร่ แล้วค่อยตัดสินใจ"],
    ["versus", "พาวเวอร์แบงก์ตัวนี้ชาร์จไว ใส่กระเป๋ากางเกงได้ ไฟบอกแบตชัด สายอยู่ในตัว เหมาะกับสายเที่ยว"],
    ["talk", "วันนี้มาคุยกับเจ้าของร้านหนังสือ ร้านเปิดมาสิบปีแล้ว ลูกค้าส่วนใหญ่เป็นเด็กแถวนี้ ตอนเย็นจะคนเยอะหน่อย เดี๋ยวพาไปดูหลังร้านกัน"],
  ];
  for (const [look, script] of FOOTAGE) {
    const { template, windows: kept, before } = plan(look, script);
    check(`${look}: "${script.slice(0, 28)}…" keeps its pictures and its cuts`,
      !template && JSON.stringify(kept) === JSON.stringify(before), JSON.stringify(template));
  }

  // The sentence each layout was made for, in scripts nobody wrote the rule from.
  const CARDS: readonly (readonly [keyof typeof LOOKS, MotionTemplateId, string, readonly string[]])[] = [
    ["money", "bento.glass-metrics", "เงินเดือนออกแล้วหายไปไหน ลองแบ่งก่อนใช้ เก็บก่อนเลยเดือนละ 3,000 บาท ครบหนึ่งปีจะมี 36,000 บาท ที่เหลือค่อยใช้ให้สบายใจ เดือนหน้าลองเริ่มกันดู", ["3,000 บาท", "36,000 บาท"]],
    ["money", "bento.glass-metrics", "เริ่มต้นง่าย ๆ หยอดกระปุกวันละ 50 บาท หนึ่งเดือนได้ 1,500 บาท ลองดูนะ", ["50 บาท", "1,500 บาท"]],
    ["news", "hyperframe.kinetic-stat", "อัปเดตเช้านี้ น้ำท่วมถนนสายหลัก รถติดยาวกว่า 5 กิโลเมตร เจ้าหน้าที่เร่งสูบน้ำออก คาดว่าเปิดทางได้ช่วงบ่าย เลี่ยงไปใช้ทางด่วนก่อน", ["5 กิโลเมตร"]],
    ["review", "bento.pricing-verdict", "รีวิวกระทะใบนี้หลังใช้มาสองเดือน ทอดไข่ไม่ติดเลย ราคาปกติ 590 บาท ตอนนี้เหลือ 390 บาท น้ำหนักเบาล้างง่าย ใครทำกับข้าวทุกวันลองดูได้", ["590 บาท", "390 บาท"]],
    ["versus", "cue.before-after-split", "แก้วแบบฝาปิด เหมาะกับคนขับรถ ส่วนแบบหูจับ เหมาะกับโต๊ะทำงาน", ["แบบฝาปิด", "คนขับรถ", "แบบหูจับ", "โต๊ะทำงาน"]],
    ["versus", "cue.before-after-split", "หมอนยางพารา หนุนแล้วเย็นกว่า ส่วนหมอนขนเป็ด หนุนแล้วนุ่มกว่า", ["หมอนยางพารา", "เย็นกว่า", "หมอนขนเป็ด", "นุ่มกว่า"]],
    ["versus", "cue.before-after-split", "เลือกหูฟังตัวไหนดี รุ่นครอบหู เสียงเต็มใส่นานสบาย ส่วนรุ่นอินเอียร์ เบาพกง่ายใส่ออกกำลังกาย งบเท่ากันเลือกตามที่ใช้จริง", ["รุ่นครอบหู", "ใส่นานสบาย", "รุ่นอินเอียร์", "เบาพกง่าย"]],
    ["talk", "paper.quote-stamp", "ทำงานเก่งแต่ไม่มีใครเห็น เรื่องนี้เจอกันบ่อยมาก หัวใจคือการเล่าให้คนอื่นเข้าใจ ไม่ใช่การทำให้มากขึ้น ลองสรุปงานสั้น ๆ ทุกวันศุกร์ ส่งให้หัวหน้าอ่านในหนึ่งนาที แล้วดูว่าเดือนหน้าเปลี่ยนไปไหม", ["หัวใจคือ", "ไม่ใช่การทำให้มากขึ้น"]],
    ["talk", "paper.quote-stamp", "เปิดร้านกาแฟปีแรกเหนื่อยมาก อย่าเพิ่งขายทุกอย่าง เลือกของเดียวให้คนจำ แล้วค่อยเพิ่มเมนูใหม่ทีหลัง", ["อย่าเพิ่งขายทุกอย่าง"]],
  ];
  for (const [look, templateId, script, shown] of CARDS) {
    const { template, windows: planned, before, endMs, index } = plan(look, script);
    const window = planned[index];
    const texts = template ? motionCardTexts(template) : [];
    const name = `${look}: "${script.slice(0, 28)}…"`;
    check(`${name} gets ${templateId} with what it says`,
      template?.templateId === templateId && shown.every((words) => texts.join(" ").includes(words)), JSON.stringify(template?.props));
    if (!window || !template) continue;
    check(`${name}: the card holds every word of its window and no other`,
      spokenKey(texts.join("")) === spokenKey(window.text) && script.includes(window.text), `${texts.join("|")} / ${window.text}`);
    check(`${name}: the clip is still covered without a gap, a flash or an extra shot`,
      planned[0]!.startMs === 0 && planned.at(-1)!.endMs === endMs
        && planned.every((w, i) => i === 0 || w.startMs === planned[i - 1]!.endMs)
        && planned.every((w) => w.endMs - w.startMs >= 1_500) && window.endMs - window.startMs >= 3_000
        && planned.length <= Math.max(before.length, LOOKS[look] === LOOKS.talk ? 3 : 1),
      JSON.stringify(planned.map((w) => [w.startMs, w.endMs])));
    check(`${name}: the card wears the style's own colours and font`,
      [template.brandCi?.backgroundColor, template.brandCi?.primaryColor, template.brandCi?.accentColor].join() === LOOKS[look].palette.join()
        && template.brandCi?.fontFamily === "Mitr", JSON.stringify(template.brandCi));
  }

  // The title already says the statement, so the card goes on from there.
  const AFTER_TITLE: readonly (readonly [string, readonly string[]])[] = [
    ["ทำแบรนด์เล็ก เริ่มจากฟังลูกค้า เขาติดปัญหาตรงไหน แก้ตรงนั้นให้ได้ก่อน", ["เขาติดปัญหาตรงไหน", "แก้ตรงนั้นให้ได้ก่อน"]],
    ["อยากขายดี เริ่มจากรู้ต้นทุน จดทุกอย่างที่จ่ายไป แล้วค่อยตั้งราคาขาย ลองทำสัปดาห์เดียว จะเห็นว่ากำไรหายไปไหน แล้วเดือนหน้าจะขายสบายขึ้นมาก", ["จดทุกอย่างที่จ่ายไป", "แล้วค่อยตั้งราคาขาย"]],
  ];
  for (const [script, shown] of AFTER_TITLE) {
    const { headline } = scriptHeadline(script);
    const { template, windows: planned, index, endMs } = plan("talk", script, false, headline);
    const texts = template ? motionCardTexts(template) : [];
    check(`talk: "${script.slice(0, 28)}…" the card brings what the title did not say`,
      shown.every((text) => texts.join(" ").includes(text)) && !texts.some((text) => spokenKey(headline).includes(spokenKey(text))),
      `${headline} / ${texts.join("|")}`);
    check(`talk: "${script.slice(0, 28)}…" the presenter opens and the card keeps the clip covered`,
      index > 0 && planned[0]!.startMs === 0 && planned.at(-1)!.endMs === endMs
        && planned[index]!.endMs - planned[index]!.startMs >= 3_000, JSON.stringify(planned.map((w) => [w.startMs, w.endMs])));
  }

  const [, , savings] = CARDS[0]!;
  const waiting = plan("money", savings, true);
  check("pictures already ordered for these cuts keep them",
    waiting.index === -1 && JSON.stringify(waiting.windows) === JSON.stringify(waiting.before));

  const { windows: shots, index, template } = plan("money", savings);
  const found = shots.map((_, i) => ({ videoUrl: `/clip-${i}.mp4`, provider: "pexels" }));
  const overrides = { [String(index)]: { motionTemplate: template!, itemSlug: "clip-money-test", version: "1" } };
  const filled = stockWithCards(found, overrides, shots) as { provider: string; videoUrl: string; duration: number }[];
  check("the card itself fills its window, so pacing never cuts it, and other shots keep their place",
    filled.length === found.length && filled[index]!.provider === "motion"
      && filled[index]!.duration * 1_000 >= shots[index]!.endMs - shots[index]!.startMs
      && filled.every((shot, i) => i === index || shot.videoUrl === `/clip-${i}.mp4`));
  check("without a card the stock is untouched", JSON.stringify(stockWithCards(found, undefined, shots)) === JSON.stringify(found));

  check("an amount and the time that follows it are two phrases",
    JSON.stringify(spokenPhrases("เก็บวันละ 20 บาท สิบวันได้ 200 บาท")) === JSON.stringify(["เก็บวันละ 20 บาท", "สิบวันได้ 200 บาท"])
      && spokenPhrases("แพ็กเกจ 99 บาท 1 เดือน").length === 1);

  const orchestrator = readFileSync(path.join(__dirname, "../src/lib/mcp/orchestrator.ts"), "utf8");
  check("behind the cards a styled clip uses the style's colours before the account's",
    /const backdropPalette = currentLook \? motionPalette : input\.brandPalette;\s*const resolvedBrandPalette = brollDisabled\s*\? \(backdropPalette\?\.length \? \[\.\.\.backdropPalette\] : await resolveBrandPalette\(\)\)/u.test(orchestrator));
}

console.log("\n9b. A clip that is already made keeps its presenter and its own cards");
{
  const SCRIPTS = [
    "ตื่นเช้าให้สดชื่น นอนก่อนห้าทุ่ม วางมือถือไกลเตียง เปิดม่านรับแดด ดื่มน้ำหนึ่งแก้ว แล้วยืดตัวสองนาที",
    "ทำไมลูกค้าทักแล้วหาย? เพราะตอบช้า ตั้งข้อความตอบกลับไว้ บอกราคาให้ครบ แล้วถามต่อทันที",
    "ค่าไฟเดือนก่อน 2,400 บาท เดือนนี้เหลือ 1,650 บาท แค่ล้างแอร์ ปรับเป็น 26 องศา แล้วถอดปลั๊กก่อนนอน",
    "ใช้ Google Sheet คุมสต็อก เปิด template ใส่ชื่อสินค้า ใส่จำนวน แล้วแชร์ให้ทีม",
    "ร้านใหม่ใกล้ BTS อารีย์ ลด 20% ถึงสิ้นเดือน",
    "วันนี้จะมาเล่าวิธีเก็บเงินก้อนแรกแบบที่คนเงินเดือนน้อยก็ทำได้จริง",
    "แต่ก่อนส่งของต้องเขียนจ่าหน้าเอง ตอนนี้พิมพ์ใบปะหน้าทีเดียวร้อยใบ ประหยัดเวลาไปครึ่งวัน เอาเวลาไปตอบลูกค้าได้มากขึ้น ยอดขายก็โตตาม",
  ];
  const styles = ALL_SEEDED_STYLE_ITEMS.flatMap(({ slug, recipe }) =>
    recipe.kind === "clip_style" && recipe.brollStrategy === "motion_heavy"
      ? [{ slug, recipe, layouts: recipe.featuredMotionTemplateIds as MotionTemplateId[], themeId: motionTemplateEntry(recipe.featuredMotionTemplateIds![0])!.themeId }] : []);
  const MODES = ["none", "bookend", "bookend-both", "full"];
  /** A clip as the render makes it: windows, cards, and who is on screen. */
  const made = (slug: string, script: string, avatarMode: string, seconds = 5, palette?: string[]) => {
    const { recipe, layouts, themeId } = styles.find((style) => style.slug === slug)!;
    let at = 0;
    const captions = spokenPhrases(script).map((text) => {
      const startMs = at;
      at += 500 + baseGraphemeCount(text) * 170;
      return { text, startMs, endMs: at, tag: "body" };
    });
    const brandCi = clipDirection({
      styleSlug: slug, palette: palette ?? recipe.palette, lockPalette: !!palette, text: script, motionThemeId: themeId,
      fontFamily: recipe.subtitle.fontFamily,
    })!;
    const presenter = { mode: avatarMode, introSecs: seconds, tailSecs: seconds };
    const study = brandCi.study && !brandCi.narrative ? planStudyCards({
      study: brandCi.study, captions, audioEndMs: at, clock: phraseClock({ script, captions, audioEndMs: at }),
      presenter: avatarMode.startsWith("bookend") ? presenter : null,
    }) : null;
    const windows = study?.windows ?? buildBrollWindows(captions as BrollWindowCaption[], 4, at);
    const spans = windows.map(({ startMs, endMs }, index) => ({ index, startMs, endMs }));
    const room = hasRoomForCards(presenter, at);
    const bgVideos = timeMotionWindows(windows.map((window, i) => {
      const row = { start: window.startMs / 1_000, end: window.endMs / 1_000 };
      return !room || study?.copy[i] === null ? { ...row, brollEnabled: false } : { ...row, motionTemplate: planMotionSceneForWindow({
        themeId, allowedTemplateIds: layouts, propsOverride: study?.copy[i] ?? undefined, windowIndex: i,
        totalWindows: windows.length, spokenText: window.text, brandCi,
      }) };
    }), captions)!;
    const preview = { config: { look: CURRENT_LOOK, bgVideos, motionLook: brandCi }, captions, avatarMode, avatarIntroSecs: seconds, avatarTailSecs: seconds };
    const again = (change: Partial<Parameters<typeof ownStyleCards>[0]> = {}) => ownStyleCards({
      preview, spans, captions, themeId, layouts, palette: recipe.palette, brandCi, madeWithTheme: true, stylePalette: true, ...change,
    });
    return { preview, spans, captions, endMs: at, brandCi, room, bgVideos, again, themeId };
  };
  check("there are card styles to test", styles.length >= 3, styles.map((style) => style.slug).join(" "));
  for (const { slug } of styles) for (const mode of MODES) {
    const moved: string[] = [], given: string[] = [];
    for (const script of SCRIPTS) for (const seconds of [2, 5]) {
      const clip = made(slug, script, mode, seconds);
      if (clip.again().some((kept) => kept !== "stays")) moved.push(`${seconds} s ${script}`);
      const theirs = presenterWindows(clip.preview, clip.spans, clip.endMs);
      const covered = clip.spans.filter(({ startMs, endMs }) => mode.startsWith("bookend")
        && (!clip.room || endMs <= seconds * 1_000 || mode === "bookend-both" && startMs >= clip.endMs - seconds * 1_000));
      if (covered.some(({ index }) => !theirs.has(index)) || !mode.startsWith("bookend") && theirs.size
        || clip.spans.some(({ index }) => clip.bgVideos[index].brollEnabled === false && !theirs.has(index))) given.push(`${seconds} s ${script} ${[...theirs]}`);
    }
    check(`${slug}, presenter ${mode}: its own style again changes no window`, !moved.length, moved[0]);
    check(`${slug}, presenter ${mode}: no window of the presenter gets a card`, !given.length, given[0]);
  }

  const expert = made("clip-avatar-expert-bento", SCRIPTS[0], "bookend-both", 4);
  const theirs = presenterWindows(expert.preview, expert.spans, expert.endMs);
  check("the presenter's first and last window stay when another style is chosen, the cards do not",
    theirs.has(0) && theirs.has(expert.spans.length - 1) && theirs.size === 2 && expert.spans.length > 2
      && expert.again({ themeId: "doodle-explainer", madeWithTheme: false, stylePalette: false }).every((kept) => kept === null));
  const at = expert.spans.findIndex(({ index }) => !theirs.has(index)), before = expert.bgVideos[at].motionTemplate as MotionTemplateConfig;
  const step = expert.captions.find((caption) => before.props!.items![0] === caption.text)!;
  const edited = expert.again({ captions: expert.captions.map((caption) => caption === step ? { ...caption, text: "ปิดจอก่อนนอน" } : caption) });
  const card = edited[at] as MotionTemplateConfig;
  check("a caption typed anew is on the card too, and nothing else on it changes",
    card.props?.items?.join("|") === before.props!.items!.map((row) => row === step.text ? "ปิดจอก่อนนอน" : row).join("|")
      && JSON.stringify(card.brandCi) === JSON.stringify(before.brandCi) && edited.every((kept, i) => i === at || kept === "stays"), JSON.stringify(edited));
  const regrouped = expert.captions.flatMap((caption) => {
    const middle = (caption.startMs + caption.endMs) / 2, cut = Math.ceil(caption.text.length / 2);
    return [{ ...caption, endMs: middle, text: caption.text.slice(0, cut) }, { ...caption, startMs: middle, text: caption.text.slice(cut) }];
  });
  check("captions that are only grouped differently change no card", expert.again({ captions: regrouped }).every((kept) => kept === "stays"));

  // The customer corrects one short caption. The words belong to the row that was spoken then.
  const correct = (script: string, from: string, to: string, change: (clip: ReturnType<typeof made>) => void = () => {}) => {
    const clip = made("clip-avatar-expert-bento", script, "none");
    change(clip);
    const small = clip.captions.flatMap((caption) => {
      const words = caption.text.split(/ (?!บาท|องศา|ครั้ง|%)/u), step = (caption.endMs - caption.startMs) / words.length;
      return words.map((text, i) => ({ ...caption, text, startMs: caption.startMs + i * step, endMs: caption.startMs + (i + 1) * step }));
    });
    const typed = small.map((caption) => caption.text === from ? { ...caption, text: to } : caption);
    const cards = clip.again({ captions: typed }).map((kept, i) => kept === "stays" ? clip.bgVideos[i].motionTemplate as MotionTemplateConfig : kept);
    return { clip, typed, cards, rows: cards.flatMap((one) => [one?.props?.title, ...one?.props?.items ?? []].filter(Boolean)) };
  };
  for (const [script, from, to, want] of [
    ["เลือกกระเป๋าสองรุ่น รุ่นหนัง 1,290 บาท รุ่นผ้า 290 บาท", "290 บาท", "250 บาท", ["รุ่นหนัง 1,290 บาท", "รุ่นผ้า 250 บาท"]],
    ["ฝึกหน้าท้องที่บ้าน ยกขา 15 ครั้ง ลุกนั่ง 5 ครั้ง", "5 ครั้ง", "8 ครั้ง", ["ยกขา 15 ครั้ง", "ลุกนั่ง 8 ครั้ง"]],
    ["เทียบแพ็กเกจเน็ต แพ็กเล็ก 100 บาท แพ็กใหญ่ 2,100 บาท", "2,100 บาท", "2,300 บาท", ["แพ็กเล็ก 100 บาท", "แพ็กใหญ่ 2,300 บาท"]],
    ["ค่าส่งสองแบบ ส่งธรรมดา 40 บาท ส่งด่วน 40 บาท", "ส่งด่วน", "ส่งไว", ["ส่งธรรมดา 40 บาท", "ส่งไว 40 บาท"]],
  ] as const) {
    const { rows, typed, cards, clip } = correct(script, from, to);
    check(`"${from}" to "${to}" changes that row and no number that only contains it`, want.every((row) => rows.includes(row)), JSON.stringify(rows));
    // After an export the clip holds the corrected cards and still the captions as they were spoken.
    const exported = clip.bgVideos.map((row, i) => ({ ...row, motionTemplate: cards[i] ?? row.motionTemplate }));
    const preview = { ...clip.preview, config: { ...clip.preview.config, bgVideos: exported } };
    check("... and after an export the corrected card stays, with its times",
      clip.again({ preview, captions: typed }).every((kept) => kept === "stays")
        && JSON.stringify(retimeMotionWindows(exported, clip.captions)) === JSON.stringify(exported), JSON.stringify(rows));
  }
  {
    const { rows } = correct("เทียบแพ็กเกจเน็ต แพ็กเล็ก 100 บาท แพ็กใหญ่ 2,100 บาท", "แพ็กใหญ่", "แพ็กใหญ่", (clip) => {
      // Rows nobody can find in the speech: which of them changed is a guess.
      const card = clip.bgVideos.find((row) => (row.motionTemplate as MotionTemplateConfig)?.props?.items?.length)!.motionTemplate as MotionTemplateConfig;
      card.props!.items = card.props!.items!.map((_, i) => `แถว ${i + 1}`);
    });
    check("a card nobody corrected stays as it is, whatever its words", rows.includes("แถว 1"), JSON.stringify(rows));
    const lost = correct("เทียบแพ็กเกจเน็ต แพ็กเล็ก 100 บาท แพ็กใหญ่ 2,100 บาท", "2,100 บาท", "2,300 บาท", (clip) => {
      for (const row of clip.bgVideos) if ((row.motionTemplate as MotionTemplateConfig)?.props) (row.motionTemplate as MotionTemplateConfig).props!.items = ["แถว 1", "แถว 2"];
    });
    check("when the row is not certain the card is planned anew from the captions",
      lost.rows.includes("แพ็กใหญ่ 2,300 บาท") && !lost.rows.some((row) => /แถว|2,100/u.test(row!)), JSON.stringify(lost.rows));
  }
  const branded = made("clip-avatar-expert-bento", SCRIPTS[0], "bookend-both", 4, ["#102A43", "#E11D48", "#FDE68A"]);
  const recoloured = expert.again({ brandCi: branded.brandCi, palette: ["#102A43", "#E11D48", "#FDE68A"], stylePalette: false })[at] as MotionTemplateConfig;
  check("brand colours change the colours of a card, not its words",
    recoloured.brandCi?.primaryColor !== before.brandCi?.primaryColor && recoloured.props?.items?.join("|") === before.props!.items!.join("|")
      && recoloured.props?.revealAtMs?.join() === before.props!.revealAtMs!.join());

  // A timed word is "20" where the card says "20%": the card still follows the voice when its window moves.
  {
    const words = ["ร้านใหม่", "ลด", "20", "ทุกจาน", "ถึง", "สิ้นเดือน"].map((word, i) => ({ word, startMs: i * 500, endMs: i * 500 + 450 }));
    const row = (start: number) => ({ start, end: 5, motionTemplate: { templateId: "paper.evidence-dossier", themeId: "paper-cutout",
      props: { copySource: "script", title: "ร้านใหม่", items: ["ลด 20% ทุกจาน", "ถึง สิ้นเดือน"] } } });
    const timed = timeMotionWindows([row(0)], words)![0] as unknown as { motionTemplate: MotionTemplateConfig };
    const moved = retimeMotionWindows([{ ...timed, start: -1 }] as never[], words)[0] as unknown as { motionTemplate: MotionTemplateConfig };
    check("a card with a percent sign is timed by the voice, also after its window moved",
      timed.motionTemplate.props?.revealAtMs?.join() === "0,500,2000" && moved.motionTemplate.props?.revealAtMs?.join() === "1000,1500,3000",
      JSON.stringify([timed.motionTemplate.props?.revealAtMs, moved.motionTemplate.props?.revealAtMs]));
  }

  // A clip from before looks were numbered: its cards were planned plain, window by window.
  for (const { slug, recipe, layouts, themeId } of styles) {
    const moved = SCRIPTS.filter((script) => {
      const clip = made(slug, script, "none"), text = script;
      const config = withLookText(undefined, () => {
        const motionLook = clipDirection({ styleSlug: slug, palette: recipe.palette, text, motionThemeId: themeId, fontFamily: recipe.subtitle.fontFamily });
        const brandCi = motionLook ?? resolveMotionBrandCiFromPalette({ themeId, palette: recipe.palette, fontFamily: recipe.subtitle.fontFamily });
        return { ...(motionLook ? { motionLook } : {}), bgVideos: clip.spans.map(({ startMs, endMs }, i) => ({
          start: startMs / 1_000, end: endMs / 1_000, motionTemplate: planMotionSceneForWindow({
            themeId, allowedTemplateIds: layouts, windowIndex: i, totalWindows: clip.spans.length, brandCi,
            spokenText: clip.captions.filter((caption) => caption.startMs >= startMs && caption.endMs <= endMs).map((caption) => caption.text).join(" "),
          }) })) };
      });
      return clip.again({ preview: { ...clip.preview, config } }).some((kept) => kept !== "stays");
    });
    check(`${slug}: a clip in the first look keeps its cards when its own style is applied again`, !moved.length, moved[0]);
  }

  const speaker = { avatarModel: "upload-cutaway", cutawayPersonRanges: [{ start: 0, end: 3 }, { start: 9, end: 12 }],
    config: { bgVideos: [[0, 3], [3, 6], [6, 9], [9, 12]].map(([start, end], i) => ({ start, end, brollEnabled: i === 1 || i === 2 })) } };
  const windows = [0, 1, 2, 3].map((index) => ({ index, startMs: index * 3_000, endMs: index * 3_000 + 3_000 }));
  check("an uploaded speaker keeps the windows without a cutaway", [...presenterWindows(speaker, windows, 12_000)].join() === "0,3");

  const bookend = (avatarMode: string, avatarIntroSecs: number, avatarTailSecs = 2) => ({ avatarMode, avatarIntroSecs, avatarTailSecs, config: { bgVideos: [] } });
  check("a card nobody gave a window goes to the first one that is not the presenter's",
    firstCardWindow(bookend("bookend", 3), windows, 12_000) === 1 && firstCardWindow(bookend("bookend-both", 5), windows, 12_000) === 2
      && firstCardWindow(speaker, windows, 12_000) === 1 && firstCardWindow({ avatarMode: "none", config: { bgVideos: [] } }, windows, 12_000) === 0
      && firstCardWindow(bookend("bookend-both", 6, 5), windows, 12_000) === undefined);
  const pick = (unplaced?: true) => ({ 0: { motionTemplate: normalizeMotionTemplateConfig(undefined, "cue.step-checklist")!, scope: "window" as const, ...(unplaced ? { unplaced } : {}) } });
  const clear = windows.indexOf(firstClearWindow(windows, [{ startMs: 0, endMs: 3_000 }])!);
  check("the same when the card is ordered with the clip, a chosen window stays chosen",
    Object.keys(placeUnplacedInsert(pick(true), clear)!).join() === "1" && Object.keys(placeUnplacedInsert(pick(), clear)!).join() === "0");

  check("less than a second and a half between the presenter's turns is no time for a card",
    !hasRoomForCards({ mode: "bookend-both", introSecs: 5, tailSecs: 5 }, 11_000) && hasRoomForCards({ mode: "bookend-both", introSecs: 5, tailSecs: 5 }, 11_500)
      && !hasRoomForCards({ mode: "bookend", introSecs: 5, tailSecs: 5 }, 6_200) && hasRoomForCards({ mode: "full", introSecs: 5, tailSecs: 5 }, 6_200)
      && hasRoomForCards({ mode: null, introSecs: 5, tailSecs: 5 }, 1_000));

  // A job stored before the release gets the cards of its time.
  for (const { slug, recipe, themeId } of styles) {
    const wrong = SCRIPTS.filter((text) => {
      const at = (look?: number) => withLookText(look, () => clipDirection({ styleSlug: slug, palette: recipe.palette, text, motionThemeId: themeId }));
      const first = at(), now = at(CURRENT_LOOK);
      return first?.study || first?.narrative || slug === "clip-avatar-expert-bento" && !now?.study;
    });
    check(`${slug}: only a job with the current look gets the drawn cards`, !wrong.length, wrong[0]);
  }
}

console.log("\n10. A look that draws its own cards cuts them where the speaker starts a phrase");
{
  const timed = (rows: readonly string[], pace = 1) => {
    let endMs = 0;
    const captions = rows.map((text) => {
      const startMs = endMs;
      endMs += Math.round((250 + baseGraphemeCount(text) * 115) * pace);
      return { text, startMs, endMs };
    });
    return { captions, endMs };
  };
  const plan = (study: "shop" | "expert", script: string, mode?: string, seconds = 5, rows: readonly string[] = spokenPhrases(script), pace = 1) => {
    const { captions, endMs } = timed(rows, pace);
    const title = scriptHeadline(script).headline;
    const planned = planStudyCards({
      study, captions, audioEndMs: endMs, title, clock: phraseClock({ script, captions, audioEndMs: endMs }),
      presenter: mode ? { mode, introSecs: seconds, tailSecs: seconds } : null,
    });
    return { planned, endMs, title };
  };
  const SCRIPTS = [
    "สอนให้เข้าใจ เลือกหัวข้อ ยกตัวอย่าง ลองทำตาม แล้วค่อยสรุป",
    "ทำคลิปสอนให้คนดูจบ เปิดด้วยคำถามที่เขาสงสัย เล่าปัญหาให้เห็นภาพ บอกวิธีแก้ทีละขั้น ยกเคสลูกค้าจริงมาประกอบ แล้วปิดด้วยสรุปสั้น ๆ",
    "ทำไมคอร์สออนไลน์ถึงขายไม่ออก? เพราะหน้าขายไม่บอกผลลัพธ์ ลองเขียนผลลัพธ์ให้ชัด ใส่รีวิว 3 คน แล้วตั้งราคาที่ 1,990 บาท",
    "ใช้ AI ช่วยงานเร็วขึ้น เปิด ChatGPT เขียน prompt ให้ชัด ตรวจงานก่อนส่งทุกครั้ง แล้วเก็บ prompt ที่ดีไว้ใช้ต่อ",
    "เริ่มพูดหน้ากล้องยังไงดี หายใจลึก ๆ ก่อนกดอัด มองเลนส์เหมือนมองเพื่อน พูดช้าลงครึ่งหนึ่ง เว้นจังหวะเมื่อจบประโยค อัดใหม่ได้เสมอ ไม่ต้องสมบูรณ์แบบ ทำทุกวันวันละ 1 คลิป ครบเดือนแล้วกลับมาดูคลิปแรก จะเห็นว่าตัวเองพัฒนาขึ้นเยอะ",
    "รีวิวหูฟังตัวนี้ เสียงกลางชัด เบสไม่บวม ใส่นานไม่เจ็บหู แบตอยู่ได้ 30 ชั่วโมง คุ้มกับราคานี้",
  ];
  const SPOKEN = [
    ...SCRIPTS,
    "ปวดหลังเพราะนั่งนานใช่ไหม ลุกยืนทุก 45 นาที ยืดหลังช้า ๆ 5 ครั้ง ปรับจอให้อยู่ระดับสายตา ใครทำแล้วดีขึ้นคอมเมนต์บอกกัน",
    "เปิดร้านกาแฟต้องรู้อะไรบ้าง คำนวณต้นทุนต่อแก้ว เลือกทำเลที่คนเดินผ่าน ตั้งราคาให้มีกำไร ฝึกชงให้นิ่ง ถ่ายรูปเมนูลงเพจ กดติดตามไว้มีสูตรมาฝาก",
    "จัดโต๊ะทำงานให้โล่ง เก็บสายไฟ ทิ้งกระดาษเก่า วางของใช้บ่อยไว้ใกล้มือ เช็ดโต๊ะทุกเย็น",
    "ลงทุนครั้งแรก ต้องรู้อะไร",
  ];
  const SECONDS = [[1, 1], [3, 2], [5, 5], [8, 3], [30, 30]] as const;
  for (const script of SPOKEN) for (const mode of ["bookend", "bookend-both"]) {
    const wrong = { seconds: [] as string[], covered: [] as string[], words: [] as string[], held: [] as string[], caption: [] as string[], twice: [] as string[] };
    for (const pace of [.7, 1, 1.6, 3]) for (const [introSecs, tailSecs] of SECONDS) {
      const { captions, endMs } = timed(spokenPhrases(script), pace);
      const title = scriptHeadline(script).headline;
      const planned = planStudyCards({
        study: "expert", captions, audioEndMs: endMs, title, clock: phraseClock({ script, captions, audioEndMs: endMs }),
        presenter: { mode, introSecs, tailSecs },
      });
      const at = `${endMs} ms, ${introSecs}+${tailSecs} s: ${JSON.stringify(planned)}`;
      const { windows = [], copy = [] } = planned ?? {};
      const opens = introSecs * 1_000, closes = mode === "bookend" ? endMs : endMs - tailSecs * 1_000;
      if (closes - opens < 1_500) {
        // No time to read a card between the presenter's own seconds.
        if (copy.length !== 1 || copy[0] !== null || windows[0].endMs !== endMs) wrong.seconds.push(at);
        continue;
      }
      const turns = windows.filter((_, i) => copy[i] === null);
      if (turns[0]?.startMs !== 0 || turns[0].endMs !== opens || turns.length !== (mode === "bookend" ? 1 : 2)
        || mode === "bookend-both" && (turns[1].startMs !== closes || turns[1].endMs !== endMs)) wrong.seconds.push(at);
      if (windows.length <= turns.length || windows[0]?.startMs !== 0 || windows.at(-1)?.endMs !== endMs
        || windows.some((w, i) => i > 0 && w.startMs !== windows[i - 1].endMs)) wrong.covered.push(at);
      // Whatever stands on the cards is one stretch of the script, word for word.
      const onCards = copy.flatMap((card) => card ? [card.title, ...card.items!] : []).join(" ");
      if (!spokenKey(script).includes(spokenKey(onCards))) wrong.words.push(at);

      const shots = timeMotionWindows(windows.map((w, i) => ({
        start: w.startMs / 1_000, end: w.endMs / 1_000, brollEnabled: !!copy[i],
        ...(copy[i] ? { motionTemplate: planMotionSceneForWindow({
          themeId: "apple-bento-glass", allowedTemplateIds: ["bento.feature-matrix"], propsOverride: copy[i]!, windowIndex: i,
          totalWindows: windows.length, spokenText: w.text, brandCi: clipDirection({ styleSlug: "clip-avatar-expert-bento", text: script }),
        }) } : {}),
      })), captions)!;
      const last = windows.length - (mode === "bookend" ? 1 : 2);
      const card = (shots[last] as { motionTemplate?: MotionTemplateConfig }).motionTemplate!;
      const ms = windows[last].endMs - windows[last].startMs;
      const lines = motionVisibleCopy(card, ms);
      if (lines.length !== copy[last]!.items!.length + (copy[last]!.title ? 1 : 0)
        || lines.some((line) => ms - line.fromMs < Math.min(1_000, ms) - 1)) wrong.held.push(at);

      // The card that is up while words are said that no card has. The other cards keep their full height.
      const heardOffCard = captions.filter((caption) => !spokenKey(onCards).includes(spokenKey(caption.text)));
      if (windows.some((w, i) => copy[i] && !copy[i]!.captionBelow && heardOffCard.some((caption) =>
        Math.min(caption.endMs, closes, w.endMs) - Math.max(caption.startMs, opens, w.startMs) > 180))) wrong.caption.push(at);
      const cards = overlayMotionCards({ bgVideos: shots, durationInFrames: Math.round(endMs * .03) }, { presenter: { avatarMode: mode, avatarIntroSecs: introSecs, avatarTailSecs: tailSecs } });
      for (const { popup, visibleStart, dur } of previewCaptions(captions, { fps: 30, topPercent: 78, motionCards: cards, look: CURRENT_LOOK })) {
        const from = visibleStart / .03, to = (visibleStart + dur) / .03;
        // A caption stays whole only when its words are said both before and after the card has them.
        if (dur > 0 && cards.some(({ texts }) => texts.some((line) => spokenKey(line.text) === spokenKey(popup.text)
          && Math.min(line.toMs, to) - Math.max(line.fromMs, from) > 300
          && !(line.fromMs - popup.start / .03 > 300 && popup.end / .03 - line.toMs > 300)))) wrong.twice.push(`${popup.text} ${from}-${to} ${at}`);
      }
    }
    const name = `${mode}: "${script.slice(0, 26)}…"`;
    check(`${name} the presenter gets exactly the seconds that were chosen, at the end(s) that were chosen`, !wrong.seconds.length, wrong.seconds[0]);
    check(`${name} cards fill all of the rest`, !wrong.covered.length, wrong.covered[0]);
    check(`${name} cards say a stretch of the script, once and in order`, !wrong.words.length, wrong.words[0]);
    check(`${name} the last card is complete for its last second`, !wrong.held.length, wrong.held[0]);
    check(`${name} what no card says has room for its caption`, !wrong.caption.length, wrong.caption[0]);
    check(`${name} no words stand on the card and in the caption for longer than a blink`, !wrong.twice.length, wrong.twice[0]);
  }
  const teaching = plan("expert", SCRIPTS[0], "bookend", 5, undefined, 2).planned!;
  check("an opening-only presenter leaves the summing up to a caption under the finished list",
    teaching.copy.length === 2 && teaching.copy[1]!.captionBelow === true && teaching.copy[1]!.items!.join("|") === "เลือกหัวข้อ|ยกตัวอย่าง|ลองทำตาม");
  const long = plan("expert", "เตรียมไลฟ์ขายของ จัดไฟหน้าโต๊ะ เช็กเสียงไมค์ ตั้งกล้องให้ตรง เปิดเพลงคลอ เขียนราคาบนป้าย ทดสอบสัญญาณเน็ต กดเริ่มไลฟ์ตรงเวลา", "bookend", 9).planned!;
  check("steps nobody counted out loud are ticked, never numbered",
    long.copy[1]!.listStyle === "steps" && long.copy[1]!.rowMarks!.every((mark) => mark === "check"), JSON.stringify(long.copy));
  check("spoken steps get a tick, statements stay plain",
    teaching.copy[1]!.rowMarks!.join("|") === "check|check|check" && plan("expert", SCRIPTS[5], "bookend").planned!.copy[1]!.listStyle === "lines");

  /** Every card of the clip as "heading: mark row | …". */
  const drawn = (script: string, mode: string, intro: number, tail = 2, numbers?: boolean, pace = 1) => {
    const { captions, endMs } = timed(spokenPhrases(script), pace);
    return (planStudyCards({
      study: "expert", captions, audioEndMs: endMs, title: scriptHeadline(script).headline, numbers,
      clock: phraseClock({ script, captions, audioEndMs: endMs }), presenter: { mode, introSecs: intro, tailSecs: tail },
    })?.copy ?? []).flatMap((card) => card ? [`${card.title ?? ""}: ${card.items!.map((row, i) => `${card.rowMarks?.[i] ?? ""} ${row}`).join(" | ")}`] : []);
  };
  const DESK = "จัดโต๊ะทำงานให้โล่ง เริ่มจาก 3 ขั้นตอนนี้ เก็บสายไฟ เก็บกระดาษเก่า เก็บแก้วน้ำ แค่นี้โต๊ะก็โล่งขึ้น กดติดตามไว้นะ";
  for (const mode of ["bookend", "bookend-both"]) {
    const [first] = drawn(DESK, mode, 3);
    check(`${mode}: the announcement heads the card and the three steps are 1 to 3`,
      first?.startsWith("เริ่มจาก 3 ขั้นตอนนี้: 1 เก็บสายไฟ | 2 เก็บกระดาษเก่า | 3 เก็บแก้วน้ำ"), first);
    const numbered = [.7, 1, 1.6, 2.4].flatMap((pace) => [2, 3, 5, 7].flatMap((intro) => drawn(DESK, mode, intro, 2, undefined, pace)));
    check(`${mode}: every step keeps its spoken number, whatever the presenter said first`,
      numbered.some((card) => card.includes("3 เก็บแก้วน้ำ")) && numbered.every((card) => (card.match(/\d+ เก็บ\S+/gu) ?? [])
        .every((row) => ["1 เก็บสายไฟ", "2 เก็บกระดาษเก่า", "3 เก็บแก้วน้ำ"].includes(row)) && !/(?:\d|check) (?:เริ่มจาก|แค่นี้|กดติดตาม)/u.test(card)),
      JSON.stringify(numbered));
    check(`${mode}: with the numbers switched off the card has ticks`,
      drawn(DESK, mode, 3, 2, false)[0]?.includes("check เก็บสายไฟ | check เก็บกระดาษเก่า | check เก็บแก้วน้ำ"), drawn(DESK, mode, 3, 2, false)[0]);
  }
  const marksOf = (script: string, intro = 2) => drawn(script, "bookend", intro).join(" / ");
  for (const [script, want] of [
    ["นอนหลับยากทุกคืน ลอง 2 วิธีนี้ ปิดจอก่อนนอน ดื่มน้ำอุ่น แล้วคุณจะหลับง่ายขึ้น", "1 ปิดจอก่อนนอน | 2 ดื่มน้ำอุ่น"],
    ["ผิวแห้งมากช่วงหน้าหนาว เลี่ยง 3 อย่างนี้ อาบน้ำร้อนจัด ขัดผิวบ่อย ลืมทาครีม", "1 อาบน้ำร้อนจัด | 2 ขัดผิวบ่อย | 3 ลืมทาครีม"],
  ] as const) check(`the announced list is numbered: ${want}`, marksOf(script).includes(want), marksOf(script));
  for (const script of [
    "สามารถจองคิวนี้ได้เลย เลือกวันที่ว่าง แจ้งชื่อเล่น รอข้อความยืนยัน มาก่อนเวลานัด",
    "ร้านนี้เปิดมา 3 ปี กาแฟหอมมาก ขนมอบใหม่ทุกวัน ที่นั่งเยอะ จอดรถสะดวก",
    SCRIPTS[3], SCRIPTS[4], "ผสมปูนฉาบเอง ปูน 1 ส่วน ทราย 2 ส่วน น้ำครึ่งส่วน คนให้เข้ากัน",
  ]) check(`no list was announced, so no number: "${script.slice(0, 24)}…"`, !/(?:: |\| )\d/u.test(marksOf(script)), marksOf(script));
  for (const [script, want] of [
    ["เคล็ดลับ 3 ข้อ: ตื่นเช้า ออกกำลัง อ่านหนังสือ แล้ววันของคุณจะดีขึ้น", "1 ตื่นเช้า | 2 ออกกำลัง | 3 อ่านหนังสือ"],
    ["ผิวแห้งทั้งปี ลอง 3 วิธีนี้ ดื่มน้ำบ่อย ทาครีมหลังอาบน้ำ เพราะผิวยังหมาด นอนก่อนเที่ยงคืน", "3 นอนก่อนเที่ยงคืน"],
    ["ซื้อมือถือใหม่ ดู 3 จุด กล้อง AI สวย แบตอึด จอลื่น", "1 กล้อง AI สวย | 2 แบตอึด | 3 จอลื่น"],
  ] as const) check(`the points of the list are told apart: ${want}`, marksOf(script).includes(want), marksOf(script));
  const unsure = marksOf("ก่อนซื้อครีมกันแดด ดู 3 จุด ค่า SPF เนื้อครีม วันหมดอายุ แล้วลองทาที่แขนก่อน");
  check("a list whose points can be read in two ways has no numbers", !/(?:: |\| )\d/u.test(unsure), unsure);
  const LISTS = [
    "ร้านเงียบเพราะสองเรื่องนี้ ตอบแชตช้า แพ็กของไม่ดี แก้สองข้อนี้ ยอดกลับมา ลูกค้าบอกต่อ",
    "3 ข้อห้ามก่อนนอน เล่นมือถือ กินมื้อดึก ดื่มกาแฟ เลิก 3 ข้อนี้ ตื่นมาสดชื่น หน้าใส อารมณ์ดี",
    "ก่อนออกทริปเช็ก 3 อย่างนี้ เช็กลมยาง เช็กน้ำมัน เช็กไฟหน้า แล้วพก 3 อย่างนี้ พกน้ำ พกยา พกไฟฉาย",
  ].map((script) => ["bookend", "bookend-both"].flatMap((mode) => [.7, 1, 1.6, 2.4].flatMap((pace) => [2, 3, 5, 7].flatMap((intro) => drawn(script, mode, intro, 2, undefined, pace)))));
  check("points named again are not counted as new ones", LISTS.slice(0, 2).flat().every((card) => !/\d (?:ยอดกลับมา|ลูกค้าบอกต่อ|ตื่นมาสดชื่น|หน้าใส|อารมณ์ดี)/u.test(card)),
    LISTS.slice(0, 2).flat().find((card) => /\d (?:ยอดกลับมา|ลูกค้าบอกต่อ|ตื่นมาสดชื่น|หน้าใส|อารมณ์ดี)/u.test(card)));
  check("a second list of its own keeps its numbers", LISTS[2].some((card) => card.includes("1 พกน้ำ | 2 พกยา | 3 พกไฟฉาย")), LISTS[2].join(" / "));
  const announcedRow = /: [^|]*(?:สองเรื่องนี้|สองข้อนี้|3 ข้อห้าม|3 ข้อนี้|3 อย่างนี้)[^|]* \||\| [^|]*(?:สองเรื่องนี้|สองข้อนี้|3 ข้อห้าม|3 ข้อนี้|3 อย่างนี้)/u;
  check("what announces a list is never one of the rows", LISTS.flat().every((card) => !announcedRow.test(card)), LISTS.flat().find((card) => announcedRow.test(card)));
  {
    const { captions } = timed(["ร้านเงียบเพราะสองเรื่อง", "ตอบแชตช้า", "แพ็กของไม่ดี", "แก้ให้ครบ", "ยอดจะกลับมา"]);
    const list = (from: number) => timeMotionCard({
      templateId: "bento.feature-matrix", themeId: "bento-grid-tech", brandCi: { study: "expert", direction: "neutral" },
      props: { items: ["ตอบแชตช้า", "แพ็กของไม่ดี"], listStyle: "lines", captionBelow: true, copySource: "script" },
    } as never, { startMs: captions[from].startMs, endMs: captions[4].endMs }, captions).props?.revealAtMs;
    check("rows that were all said before the card comes stand there from its start", list(3)?.join("|") === "0|0", JSON.stringify(list(3)));
    check("rows that are still to be said come with the voice", list(1)?.[0] === 0 && list(1)![1] > 500, JSON.stringify(list(1)));
  }
  check("every step of a lesson has its own picture",
    new Set(teaching.copy[1]!.items!.map((step) => stepPicture(step))).size === teaching.copy[1]!.items!.length
      && teaching.copy[1]!.items!.every(stepPicture));
  const closings = SPOKEN.flatMap((script) => [.7, 1, 1.6, 3].flatMap((pace) => [2, 3, 5].flatMap((seconds) => {
    const { planned, endMs } = plan("expert", script, "bookend", seconds, undefined, pace);
    return (planned?.copy ?? []).flatMap((copy, i) => {
      if (!copy) return [];
      const { startMs } = planned!.windows[i], total = (planned!.windows[i].endMs - startMs) / 1_000;
      const at = copy.items!.map((_, row) => row * Math.max(0, total - 1.2) / copy.items!.length);
      return [{ marks: closingMarks(at, total, copy.items!.at(-1)!), at, total, endMs }];
    });
  })));
  check("the closing marks of a finished list come in order, after its last line was heard, and leave the picture still for 0.8 s",
    closings.some(({ marks }) => marks) && closings.every(({ marks, at, total }) => !marks
      || marks.length === at.length && marks[0] >= at.at(-1)! + 1.2 - 1e-6 && marks.at(-1)! + .5 <= total - .8 + 1e-6
        && marks.every((mark, i) => !i || mark - marks[i - 1] >= .26 - 1e-6)),
    JSON.stringify(closings.find(({ marks }) => marks)));
  check("a card that leaves soon after its last line gets no closing", closingMarks([0, 1.5, 3], 5, "ลองทำตาม") === null);
  check("a script without a break is cut where its captions change",
    plan("expert", "วันนี้จะมาแชร์เทคนิคการตั้งเป้าหมายให้ทำได้จริงแบบไม่กดดันตัวเองจนเกินไปนะครับ", "bookend", 5,
      ["วันนี้จะมาแชร์เทคนิค", "การตั้งเป้าหมายให้ทำได้จริง", "แบบไม่กดดันตัวเอง", "จนเกินไปนะครับ"]).planned?.copy[1]?.items?.join("|") === "แบบไม่กดดันตัวเอง|จนเกินไปนะครับ");
  check("a presenter for the whole clip leaves today's plan", !plan("expert", SCRIPTS[0], "full").planned);
  check("a phrase never starts with the mark that repeats the word before it",
    spokenPhrases("ยืดหลังช้า ๆ 5 ครั้ง ปรับจอ").every((phrase) => !phrase.startsWith("ๆ")));

  const orchestrator = readFileSync(path.join(__dirname, "../src/lib/mcp/orchestrator.ts"), "utf8").replace(/\r\n/gu, "\n");
  const order = orchestrator.slice(orchestrator.indexOf("// 6b. Avatar (optional)"), orchestrator.indexOf("await persistProviderCheckpoint(checkpoint)) throw"));
  check("the avatar order is what was approved, whatever the cards do",
    order.includes("const introSecs = input.avatarIntroSecs ?? 5;") && order.includes("const tailSecs = input.avatarTailSecs ?? 5;")
      && order.includes("avatarMode: input.avatarMode,") && order.includes("mode: input.avatarMode,") && !/studyPlan|studyCopy/u.test(order));

  const shop = plan("shop", "ขายของในไบโอ เริ่มจากลิงก์เดียว เลือกรูปสินค้า ใส่ราคาขาย ลูกค้าเปิดดู สแกนจ่าย แล้วส่งสลิป");
  check("a shop card starts on the first words after the title and says only what is heard while it is up",
    spokenKey(shop.planned!.windows[0].text) === spokenKey(shop.title)
      && shop.planned!.copy.every((card, i) => spokenKey(card!.items!.join("")) === spokenKey(shop.planned!.windows[i].text) && card!.items!.length <= 3));

  const SHOWS: readonly (readonly [string, string | undefined])[] = [
    ["สแกนจ่าย", "qr"], ["จ่ายผ่าน PromptPay ได้เลย", "qr"], ["ลูกค้าโอนเงินเข้าบัญชี", "qr"], ["แล้วส่งสลิป", "slip"], ["ใส่ราคาขาย", "price"],
    ["ตั้งราคา 199 บาท", "price"], ["เลือกรูปสินค้า", "photo"], ["กดสั่งซื้อในตะกร้า", "checkout"], ["เพิ่มสินค้าเข้าร้าน", "grid"],
    ["เพียง 20 ดอลลาร์", "price"], ["แค่ £15 เท่านั้น", "price"], ["เค้ก 2 ปอนด์ อบสด", undefined],
    ["ขนมปังอบใหม่ทุกเช้า", undefined], ["ส่งถึงบ้านใน 2 วัน", undefined], ["ผ้าใส่สบายไม่ร้อน", undefined],
  ];
  for (const [line, screen] of SHOWS) check(`the phone for "${line}" shows ${screen ?? "no payment, slip or price"}`, shopScreen(line) === screen, String(shopScreen(line)));

  // What the tag says while each line is heard: an amount somebody pays for the thing, else only the sign.
  const TAGS: readonly (readonly [string, string])[] = [
    ["ราคาปกติ 1,200 บาท|วันนี้ราคา 890 บาท|ทักมาได้เลย", "1,200 บาท|890 บาท|890 บาท"], ["เสื้อตัวละ 390 บาท|ใส่โค้ดลดราคา 50 บาท|จ่ายแค่ 340 บาท", "390 บาท|฿|340 บาท"],
    ["จากราคา 590 บาท ลดเหลือ 290 บาท", "290 บาท"], ["ลดจาก 890 บาท เป็น 490 บาท", "490 บาท"], ["ราคาหลังลด 720 บาท", "720 บาท"], ["ราคา 290 บาท ค่าส่ง 40 บาท", "290 บาท"],
    ["กระเป๋าใบนี้ 1,590 บาท|สั่งครบ 2,000 บาท ส่งฟรี", "1,590 บาท|1,590 บาท"], ["สั่งครบ 500 บาท|รับส่วนลด 50 บาท", "฿|฿"], ["ค่าส่ง 40 บาท ทั่วประเทศ", "฿"], ["เก็บคูปอง 100 บาท|ใช้ได้ถึงสิ้นเดือน", "฿|฿"],
    ["ครีมหลอดละ 250 บาท|ค่าส่ง 30 บาท", "250 บาท|250 บาท"], ["เดิม 990 บาท|เหลือเพียง 690 บาท|ลดไปเลย 300 บาท", "990 บาท|690 บาท|690 บาท"], ["หูฟังรุ่นนี้ราคา 1,290 บาท|วันนี้ลดทันที 200 บาท", "1,290 บาท|฿"],
    ["มัดจำ 500 บาท|รับของค่อยจ่ายส่วนที่เหลือ", "฿|฿"], ["ผ่อนเดือนละ 990 บาท|ราคาเต็ม 9,900 บาท", "฿|9,900 บาท"], ["งบไม่ถึง 300 บาท|ก็ซื้อได้", "฿|฿"], ["ร้านอื่นขาย 590 บาท|ร้านเราขาย 390 บาท", "฿|390 บาท"],
    ["เสื้อราคา 290 บาท กางเกงราคา 390 บาท", "฿"], ["ราคา 590 บาท ใช้โค้ดลดอีก 100 บาท", "฿"], ["ไม่ต้องจ่าย 1,500 บาท|วันนี้จ่ายเพียง 990 บาท", "฿|990 บาท"], ["เค้ก 2 ปอนด์ ราคา 650 บาท", "650 บาท"],
    ["ถูกกว่าเดิม 100 บาท", "฿"], ["ประหยัดไป 150 บาท|จ่ายจริง 350 บาท", "฿|350 บาท"], ["จ่ายมัดจำ 300 บาท|ที่เหลือ 700 บาทจ่ายวันรับของ", "฿|฿"], ["ซื้อ 1 แถม 1 เพียง 259 บาท", "259 บาท"], ["ลดแค่ 140 บาท", "฿"],
    ["แถมถุงผ้ามูลค่า 250 บาท", "฿"], ["เก็บปลายทาง 390 บาท", "฿"], ["ตัวละห้าร้อยบาท", "ห้าร้อยบาท"], ["ราคาไม่เกิน 500 บาท", "฿"], ["ราคาเพียง 45 ยูโร", "45 ยูโร"], ["ลดราคา 5 ดอลลาร์", "$"], ["ส่วนลด 1,000 วอน", ""],
  ];
  for (const [lines, want] of TAGS) {
    const got = priceTags(lines.split("|")).map(({ amount, sign }) => amount || sign).join("|");
    check(`the tag for "${lines}" says ${want || "nothing"}`, got === want, got);
  }
  // Sentence by sentence: "lines => the price on the tag after the last line => amounts that stood there before".
  // Nothing after the lines means no amount at all. The second list was written after the rule was done.
  const PRICES = [`
ราคา 390 บาท|ซื้อ 2 ชิ้น|ประหยัดชิ้นละ 40 บาท => 390 บาท
ราคา 390 บาท|ค่าส่งกล่องละ 40 บาท => 390 บาท
ลดเหลือ 890 จาก 1,290 บาท => 890
วันนี้เพียง 890 บาท|จากปกติ 1,290 บาท => 890 บาท
ราคาสองพัน ห้าร้อยบาท => สองพัน ห้าร้อยบาท
ราคา 5,000 บาท|รวม VAT แล้ว 5,350 บาท => 5,350 บาท => 5,000 บาท
คลินิกอื่นราคา 5,000 บาท|ที่นี่ราคาเพียง 2,900 บาท => 2,900 บาท
หยุดจ่าย 1,290 บาท|วันนี้เหลือแค่ 690 บาท => 690 บาท
เซรั่มขวดนี้ราคา 590 บาท|ส่งฟรีทั่วไทย => 590 บาท
ปกติ 1,590 บาท|ลดเหลือ 990 บาท => 990 บาท => 1,590 บาท
ราคาเต็ม 2,490 บาท|ใช้โค้ดลด 500 บาท|เหลือเพียง 1,990 บาท => 1,990 บาท => 2,490 บาท
กระเป๋าใบนี้ราคาแค่ 299 บาท => 299 บาท
โปรวันนี้ชิ้นละ 99 บาท => 99 บาท
กาแฟแก้วละ 45 บาท|อร่อยทุกเมนู => 45 บาท
เริ่มต้นเพียง 199 บาท => เริ่มต้น 199 บาท
ราคาเริ่มต้นที่ 1,900 บาท => เริ่มต้น 1,900 บาท
คอร์สนี้ราคา 3,900 บาท|ผ่อน 0% ได้ 3 เดือน|เดือนละ 1,300 บาท => 3,900 บาท
ราคารถ 599,000 บาท|ดาวน์เริ่มต้น 9,999 บาท => 599,000 บาท
ขายเพียง 159 บาท|ค่าส่ง 30 บาท => 159 บาท
ราคาพิเศษ 1,490 บาท|จองวันนี้มัดจำคนละ 500 บาท => 1,490 บาท
ทุกตัว 199 บาท|สั่งในตะกร้าได้เลย => 199 บาท
ราคาปกติ 890 บาท|วันนี้ลด 200 บาท|จ่ายจริง 690 บาท => 690 บาท => 890 บาท
ลดราคาเหลือ 1,290 บาท|เฉพาะวันนี้เท่านั้น => 1,290 บาท
จาก 2,000 บาท เหลือ 1,500 บาท => 1,500 บาท
ครีมกระปุกนี้ 450 บาท => 450 บาท
ในไลฟ์นี้เหลือแค่ 79 บาท|ปกติ 159 บาท => 79 บาท
ราคาแค่ 350 บาท|ถูกกว่าห้าง 150 บาท => 350 บาท
วันนี้ราคา 690 บาท|พรุ่งนี้ขึ้นเป็น 990 บาท => 690 บาท
โปรเดือนนี้ 1,290 บาท|หมดเขตแล้วกลับไป 1,990 บาท => 1,290 บาท
ราคาคอร์ส 4,500 บาท|รับเงินคืน 300 บาท => 4,500 บาท
บุฟเฟต์หัวละ 299 บาท|กินได้ไม่อั้น => 299 บาท
เป็นเจ้าของได้ในราคา 12,900 บาท => 12,900 บาท
ราคาสุทธิ 2,140 บาท|รวมภาษีแล้ว => 2,140 บาท
หูฟังรุ่นนี้ราคา 1,990 บาท|รุ่นใหญ่แพงกว่า 500 บาท => 1,990 บาท
ลด 50%|เหลือ 445 บาท => 445 บาท
ซื้อ 1 แถม 1|ราคา 259 บาท => 259 บาท
สองพันเก้าร้อยบาท|ไม่ใช่ราคาวันนี้|วันนี้ราคาหนึ่งพันห้าร้อยบาท => หนึ่งพันห้าร้อยบาท
ราคาเพียง $29 => $29
ราคาเบาๆ แค่ 120 บาท|ทักแชทเลย => 120 บาท
เสื้อยืดราคา 250 บาท|ซื้อ 2 ตัวลดอีก 50 บาท => 250 บาท
ห้องพักราคา 1,200 บาทต่อคืน|รวมอาหารเช้า|จองวันนี้เหลือ 990 บาท => 990 บาท => 1,200 บาท
ราคาหน้าร้าน 790 บาท|ราคาออนไลน์ 590 บาท => 590 บาท => 790 บาท
ครบทั้งเซ็ตราคา 990 บาท => 990 บาท
ทั้งหมดนี้ราคาเดียว 1,500 บาท => 1,500 บาท
ป้ายราคา 3,200 บาท|ลดเหลือ 1,600 บาท => 1,600 บาท => 3,200 บาท
ข้าวกล่องละ 55 บาท|ค่าส่ง 10 บาท => 55 บาท
ราคาขาย 4,990 บาท|แถมเคสมูลค่า 490 บาท => 4,990 บาท
ลดแล้วเหลือ 349 บาท|จำนวนจำกัด => 349 บาท
ราคาใหม่ 1,190 บาท => 1,190 บาท
โปรโมชั่นวันนี้ 499 บาท|ส่งฟรี => 499 บาท
ราคาตั๋ว 1,800 บาท|ค่าธรรมเนียม 50 บาท => 1,800 บาท
ราคาลดเหลือเพียง 2.5 ล้านบาท => 2.5 ล้านบาท
แชมพูขวดละ 189 บาท|ช่วยลดผมร่วง => 189 บาท
ราคานี้ 690 บาท|คุ้มมาก => 690 บาท
จ่ายเพียง 1,490 บาท|เรียนได้ตลอดชีพ => 1,490 บาท
ราคา 890 บาท|เงินเดือนออกแล้วจัดเลย => 890 บาท
ค่าส่งกล่องละ 40 บาท
มัดจำคนละ 500 บาท
ค่าส่งเหลือ 20 บาท
ดาวน์เริ่มต้น 999 บาท
ผ่อนเริ่มต้น 990 บาท
คลินิกอื่นราคา 5,000 บาท
หยุดจ่าย 1,290 บาท
วันนี้ลดตัวละ 100 บาท
ประหยัดชิ้นละ 40 บาท
ลดทันที 300 บาท
รับส่วนลดเพียง 100 บาท
โค้ดลดเหลือ 50 บาท
ค่าเปิดบัตรเหลือ 0 บาท
ซื้อครบ 500 บาท ส่งฟรี
ช้อปขั้นต่ำเพียง 300 บาท
ผ่อนเพียงเดือนละ 590 บาท
ตกวันละแค่ 10 บาท
เก็บเงินวันละ 20 บาท
รายได้เดือนละ 30,000 บาท
เงินเดือนเหลือ 2,000 บาท
กำไรชิ้นละ 50 บาท
ต้นทุนกล่องละ 35 บาท
ขายได้วันละ 5,000 บาท
งบโฆษณาเริ่มต้น 300 บาท
แถมฟรีมูลค่า 990 บาท
คืนเงินชิ้นละ 20 บาท
แคชแบ็กเหลือ 100 บาท
ซื้อ 3 ชิ้น 500 บาท
ชิ้นที่สองเพียง 1 บาท
เพิ่มเพียง 49 บาท
ร้านอื่นขาย 990 บาท
ราคาตลาด 1,500 บาท
ไม่ใช่ราคา 5,000 บาท
ไม่ต้องจ่าย 3,000 บาท
พรุ่งนี้ราคา 1,290 บาท
คุณคิดว่าราคา 5,000 บาท
ราคา 2,000 บาทหรือเปล่า
ราคาไม่ถึง 500 บาท
ราคาประมาณ 500 บาท
ราคาเกิน 1,000 บาท
ค่าเรียนครั้งละ 500 บาท
ค่าแรงวันละ 400 บาท
ค่าจัดส่งเริ่มต้น 35 บาท
ค่าติดตั้งเพียง 500 บาท
ค่าประกันเหลือ 1,200 บาท
บริจาคคนละ 100 บาท
หารกันคนละ 250 บาท
รางวัลละ 10,000 บาท
เป็นหนี้คนละ 50,000 บาท
ลดสูงสุดตัวละ 200 บาท
ถูกกว่าร้านอื่นขวดละ 30 บาท
ค่าน้ำมันเหลือ 500 บาท
ค่าปรับคนละ 2,000 บาท
ทองขึ้นบาทละ 300 บาท
เติมเงินขั้นต่ำ 100 บาท
ราคาทอง 40,000 บาท
เริ่มลงทุนแค่ 100 บาท
ยอดขายวันนี้ 9,900 บาท
รับเลยคูปอง 50 บาท
ค่าธรรมเนียมเริ่มต้น 25 บาท
รองเท้าวิ่งคู่นี้เบามาก|ราคาแค่ 1,290 บาท|กดสั่งได้เลย => 1,290 บาท
ลิปสติกแท่งละ 129 บาท|มี 8 สีให้เลือก => 129 บาท
จากราคาเต็ม 4,900 บาท|วันนี้เหลือเพียง 2,900 บาท|สมัครก่อนเต็มนะคะ => 2,900 บาท => 4,900 บาท
น้ำพริกกระปุกละ 89 บาท|สั่ง 3 กระปุกส่งฟรี => 89 บาท
หม้อทอดใบนี้ราคา 1,590 บาท|ประหยัดค่าน้ำมันเดือนละ 200 บาท => 1,590 บาท
ราคาพิเศษเฉพาะในไลฟ์ 259 บาท|ปกติขาย 390 บาท => 259 บาท
คอร์สเรียนออนไลน์ราคา 1,990 บาท|เรียนซ้ำได้ไม่จำกัด => 1,990 บาท
เคสมือถือลดเหลือ 99 บาท|จากปกติ 199 บาท => 99 บาท
ชุดนอนผ้านุ่ม|ขายแค่ตัวละ 159 บาท => 159 บาท
พัดลมเครื่องนี้ 690 บาท|ประกันศูนย์ 1 ปี => 690 บาท
ราคาเปิดตัว 7,990 บาท|มัดจำแค่ 500 บาทก็จองได้ => 7,990 บาท
ค่าส่ง 50 บาท|ตัวสินค้าราคา 450 บาท => 450 บาท
ก๋วยเตี๋ยวชามละ 40 บาท|พิเศษเพิ่ม 10 บาท => 40 บาท
ลดทั้งร้าน 30%|กระเป๋าใบนี้เหลือ 1,050 บาท => 1,050 บาท
โปรเปิดร้าน|กาแฟทุกแก้ว 35 บาท => 35 บาท
แพ็กเกจทัวร์ราคา 15,900 บาท|รวมตั๋วเครื่องบินแล้ว => 15,900 บาท
เดิมทีขาย 2,500 บาท|ตอนนี้ขายแค่ 1,700 บาท => 1,700 บาท => 2,500 บาท
ร้านทั่วไปคิด 800 บาท|ร้านเราคิดแค่ 500 บาท => 500 บาท
สมุดเล่มนี้ราคาหนึ่งร้อยยี่สิบบาท => หนึ่งร้อยยี่สิบบาท
ราคาสินค้า 800 บาท|ค่าจัดส่ง 50 บาท|รวมทั้งหมด 850 บาท => 850 บาท => 800 บาท
ครีมหลอดนี้เพียง 199 บาท|ใช้ได้นาน 2 เดือน => 199 บาท
ราคาอยู่ที่ 3,500 บาท|ผ่อนได้นานสุด 10 เดือน => 3,500 บาท
วันนี้วันเดียว|ราคาเหลือ 299 บาทเท่านั้น => 299 บาท
ทุเรียนกิโลละ 120 บาท|ของสดจากสวน => 120 บาท
ซื้อตอนนี้ในราคา 990 บาท|พร้อมของแถมมูลค่า 500 บาท => 990 บาท
หนังสือเล่มนี้ 280 บาท|ลดพิเศษเหลือ 220 บาท => 220 บาท => 280 บาท
ราคาเต็ม 1,000 บาท|ลด 200 บาท|เหลือแค่ 800 บาท => 800 บาท => 1,000 บาท
เสื้อโปโลตัวละ 350 บาท|ถ้าซื้อ 3 ตัวเหลือ 900 บาท => 350 บาท
แว่นกันแดดราคาเบาๆ|แค่ 250 บาทเอง => 250 บาท
จ่ายแค่ 599 บาท|ได้ครบทั้งเซ็ต => 599 บาท
ออมวันละ 50 บาท|ครบปีมีเงินหมื่น
ค่าไฟเดือนนี้เหลือ 800 บาท
ใส่โค้ดนี้ลดไปเลย 150 บาท
ช่างข้างนอกคิดราคา 3,000 บาท
เลิกเสียเงิน 1,500 บาททุกเดือน
ผ่อนสบายๆ เริ่มต้นเดือนละ 1,290 บาท
วางมัดจำเพียง 1,000 บาท|ที่เหลือจ่ายวันรับรถ
สั่งครบ 599 บาทขึ้นไป|ส่งฟรีทันที
ลูกค้าประหยัดไปได้คนละ 300 บาท
ลงโฆษณาวันละ 100 บาทก็พอ
ยอดขายเดือนแรกแค่ 5,000 บาท
ใครยังซื้อกาแฟแก้วละ 150 บาทอยู่บ้าง
ค่าที่จอดรถชั่วโมงละ 40 บาท
แถมบัตรกำนัลใบละ 100 บาท
สมัยก่อนทองราคาแค่ 400 บาท
ให้ทายว่ากระเป๋าใบนี้ราคาเท่าไหร่|5,000 บาทหรือ 500 บาท
รับคูปองส่วนลดใบละ 50 บาท
ค่าแรกเข้าเพียง 200 บาท
ดอกเบี้ยเหลือเดือนละ 300 บาท
ลดค่าใช้จ่ายได้เดือนละ 2,000 บาท
เพิ่มอีกแค่ 20 บาทได้ไข่ดาว
คู่แข่งขายตัวละ 450 บาท
ราคาหุ้นเหลือ 12 บาท
ถ้าราคา 9,900 บาทคุณจะซื้อไหม
ต้นทุนอยู่ที่ขวดละ 60 บาท
ลูกค้าโอนมาให้ 3,500 บาท
เหลือเงินในบัญชีแค่ 200 บาท
ค่าคอมต่อชิ้นเริ่มต้น 30 บาท
ปีหน้าราคาจะขึ้นเป็น 1,990 บาท
ซ่อมทีหมดไป 4,000 บาท
ไหมพรมม้วนละ 35 บาท|มีทุกสี => 35 บาท
โบท็อกซ์ที่คลินิกเรา|ราคาเพียง 2,500 บาท|ไม่มีบวกเพิ่ม => 2,500 บาท
ฟิลเลอร์ปกติ 12,000 บาท|จองผ่านไลน์เหลือ 8,900 บาท => 8,900 บาท => 12,000 บาท
ข้าวมันไก่จานละ 50 บาท|เพิ่มไข่ 10 บาท => 50 บาท
บ้านหลังนี้ราคา 2,590,000 บาท|ฟรีค่าโอน => 2,590,000 บาท
คอนโดเริ่มต้น 1.89 ล้านบาท|ผ่อนล้านละ 4,000 บาท => เริ่มต้น 1.89 ล้านบาท
เทมเพลตชุดนี้ราคา 490 บาท|จ่ายครั้งเดียวใช้ได้ตลอด => 490 บาท
อีบุ๊กเล่มนี้แค่ 99 บาท|ความรู้คุ้มหลักหมื่น => 99 บาท
น้ำหอมขวดนี้เคาน์เตอร์ขาย 3,900 บาท|เราขาย 1,290 บาท => 1,290 บาท
ไก่ทอดชิ้นละ 15 บาท|ลงทุนน้อยกำไรดี => 15 บาท
ราคาลดพิเศษเหลือ 690 บาท|หมดแล้วหมดเลย => 690 บาท
ตอนแรกตั้งราคาไว้ 1,500 บาท|วันนี้ขาย 990 บาท => 990 บาท => 1,500 บาท
ผ้าห่มผืนนี้หกร้อยห้าสิบบาท => หกร้อยห้าสิบบาท
ราคาสามร้อยเก้าสิบบาท|ส่งถึงบ้าน => สามร้อยเก้าสิบบาท
เซ็ตนี้ 3 ชิ้น|ราคาเพียง 990 บาท => 990 บาท
จัดเซ็ต 3 ขวด ราคา 1,190 บาท => 1,190 บาท
เตารีดตัวนี้ลดจาก 1,290 บาท|เหลือ 790 บาทเท่านั้น => 790 บาท => 1,290 บาท
กางเกงยีนส์ราคา 590 บาท|คืนสินค้าได้ใน 7 วัน => 590 บาท
โปร 11.11|ราคาเหลือแค่ 111 บาท => 111 บาท
รับทำโลโก้|ราคาเริ่มต้น 500 บาท => เริ่มต้น 500 บาท
ฝึกโยคะคลาสละ 250 บาท|ครั้งแรกฟรี => 250 บาท
ไอศกรีมถ้วยละ 25 บาท|เด็กๆ ชอบมาก => 25 บาท
คีย์บอร์ดตัวนี้ราคา 1,890 บาท|ถูกกว่าซื้อที่ห้าง 400 บาท => 1,890 บาท
ปกติขายกล่องละ 350 บาท|ช่วงนี้กล่องละ 250 บาท => 250 บาท => 350 บาท
สบู่ก้อนละ 59 บาท|ใช้คูปองร้านลดได้อีก => 59 บาท
ของแท้ราคา 2,900 บาท|ระวังของปลอม 500 บาท => 2,900 บาท
พาวเวอร์แบงก์ราคา 790 บาท|เก็บเงินปลายทางได้ => 790 บาท
ลดเหลือชิ้นละ 39 บาท|จากชิ้นละ 59 บาท => 39 บาท
แพ็กเกจตรวจสุขภาพ 1,500 บาท|จากราคาปกติ 3,000 บาท => 1,500 บาท
วันนี้จ่ายแค่ 1,490 บาท|จากเดิม 2,990 บาท => 1,490 บาท
มีงบแค่ 500 บาทก็เริ่มได้
เงินหายไป 2,000 บาท|เพราะค่าธรรมเนียม
บัตรเครดิตลดเพิ่ม 200 บาท
รีวิวแล้วรับเลย 50 บาท
ลูกค้าถามว่าลดได้ไหม|ขอ 300 บาทได้หรือเปล่า
ค่าฟิตเนสที่ไม่ได้ไปเดือนละ 1,500 บาท
แม่ค้าคนอื่นขายกิโลละ 80 บาท
ค่าทำฟันซี่ละ 900 บาท
ปลอมทั้งนั้นตัวละ 200 บาท
ขายกาแฟได้กำไรแก้วละ 20 บาท
ช่วยร้านลดต้นทุนชิ้นละ 5 บาท
ค่าแอดต่อออเดอร์เหลือ 35 บาท
ลงทุนครั้งแรกเริ่มต้น 5,000 บาท
น้ำมันขึ้นลิตรละ 1 บาท
ค่าเทอมลูกเหลืออีก 20,000 บาท
กินข้าวมื้อละ 300 บาททุกวัน
เงินรางวัลรวม 100,000 บาท
โอนมัดจำ|แค่ 300 บาท|เพื่อจองคิว
ลดค่าบริการ|เหลือ 100 บาท
ใช้พอยต์แลก|เหลือ 0 บาท
ของปลอมราคา 199 บาท|อย่าไปซื้อ
คุณเคยซื้อครีมกระปุกละ 3,000 บาทไหม
ราคาขึ้นจากเดิม 50 บาท
ค่าเช่าร้านเดือนละ 8,000 บาท
ผ่อนมือถือเหลืองวดละ 890 บาท
ขนส่งเจ้านี้คิดกล่องละ 25 บาท
ปล่อยเช่าได้คืนละ 1,200 บาท
ขั้นต่ำในการสั่งตัวละ 100 บาท
ลดให้สมาชิกชิ้นละ 30 บาท
ราคาพุ่งไปถึง 45,000 บาท
แจกันใบละ 180 บาท|ปั้นมือทุกใบ => 180 บาท
ที่นอนยางพารา|จาก 9,900 บาท|ลดเหลือ 5,900 บาท => 5,900 บาท => 9,900 บาท
ข้าวสารถุงละ 5 กิโล|ราคา 189 บาท => 189 บาท
นวดเท้าราคา 300 บาท|นวด 60 นาทีเต็ม => 300 บาท
เสื้อกันหนาวตัวนี้ฮิตมาก|ราคาปกติ 790 บาท|แต่ในไลฟ์เหลือ 490 บาท => 490 บาท => 790 บาท
ทำเล็บเจลเริ่มต้น 250 บาท|จองคิวได้เลย => เริ่มต้น 250 บาท
ครีมซองละ 39 บาท|หาซื้อได้ที่เซเว่น => 39 บาท
ราคาไม่ใช่ 2,000 บาท|แต่เพียง 1,200 บาทเท่านั้น => 1,200 บาท
หูฟังบลูทูธ|ราคานี้ 590 บาท|แบตใช้ได้ 20 ชั่วโมง => 590 บาท
กระทะราคา 450 บาท|ไม่ติดกระทะ|ล้างง่าย => 450 บาท
จากเดิมราคา 690 บาท|พิเศษ 390 บาท => 390 บาท => 690 บาท
ที่ชาร์จหัวละ 290 บาท|สายเส้นละ 90 บาท => 90 บาท => 290 บาท
ทริปนี้ราคา 6,900 บาท|จ่ายมัดจำก่อน 2,000 บาท|ที่เหลือจ่ายก่อนเดินทาง => 6,900 บาท
ปลาทูเข่งละ 35 บาท => 35 บาท
แค่ 1,290 บาท|ได้ทั้งกระเป๋าและสายสะพาย => 1,290 บาท
ป้ายราคาบอก 1,500 บาท|เคาะเหลือ 1,000 บาท => 1,000 บาท => 1,500 บาท
วิตามินขวดนี้ราคา 650 บาท|ตกเม็ดละ 10 บาท => 650 บาท
สั่งวันนี้เหลือ 279 บาท|จาก 459 บาท => 279 บาท
ราคาสมาชิก 199 บาท|ราคาปกติ 299 บาท => 299 บาท => 199 บาท
โปรแกรมนี้ราคา $49|จ่ายครั้งเดียว => $49
กล้องตัวนี้ราคาสองหมื่นห้าพันบาท|แถมเลนส์ => สองหมื่นห้าพันบาท
ราคาเต็มสามพันบาท|ลดแล้วเหลือสองพันบาท => สองพันบาท => สามพันบาท
ข้าวแกงราดสองอย่าง|จานละ 45 บาท => 45 บาท
แผ่นมาส์กแผ่นละ 25 บาท|ใช้วันละแผ่น => 25 บาท
เช่าชุดราคา 900 บาท|มัดจำ 1,000 บาทได้คืน => 900 บาท
โต๊ะทำงานตัวนี้|ราคาส่งฟรี 1,490 บาท => 1,490 บาท
ลดแรงมาก|เหลือแค่ 99 บาท => 99 บาท
กระถางต้นไม้ใบละ 20 บาท|5 ใบร้อย => 20 บาท
ค่าคอร์สปกติ 5,000 บาท|วันนี้คอร์สนี้ราคา 3,500 บาท => 3,500 บาท
ขายจริง 890 บาท|ไม่ใช่ 1,890 บาท => 890 บาท
พนักงานได้ทิปคนละ 100 บาท
กองทุนนี้เริ่มต้นแค่ 1 บาท
ทำอาหารกินเองมื้อละ 40 บาท
ค่าไฟลดเหลือเดือนละ 900 บาท
โฆษณาเสียไป 3,000 บาท|ขายไม่ได้สักชิ้น
ขนมที่ร้านดังชิ้นละ 180 บาท
ได้ส่วนลดค่าส่งสูงสุด 40 บาท
สลากใบละ 80 บาท|ลุ้นหกล้าน
ให้ลูกไปโรงเรียนวันละ 50 บาท
โดนหักเงินคนละ 200 บาท
พรีออเดอร์จ่ายก่อนครึ่งหนึ่ง 500 บาท
ภาษีที่ดินปีละ 1,200 บาท
ตั๋วเข้าชมสำหรับเด็กเหลือ 50 บาท
ลดจากปกติ 500 บาท
ลดราคาสูงสุดถึง 1,000 บาท
อย่าหลงเชื่อราคา 99 บาท
เมื่อก่อนข้าวจานละ 20 บาท
รายได้เสริมวันละ 500 บาท
ค่าซักผ้ากิโลละ 40 บาท
ราคาต่างกันแค่ 50 บาท
แพงกว่ากันนิดเดียว 30 บาท
ถูกกว่าถึงตัวละ 80 บาท
ซื้อหวยงวดละ 200 บาท
ปรับปรุงร้านหมดไป 80,000 บาท
ทุกๆ 25 บาทได้ 1 แต้ม
จ่ายดอกวันละ 100 บาท
ประกันจ่ายให้วันละ 1,000 บาท
น้องขอเงินซื้อขนม 20 บาท
ขายของออนไลน์ได้วันละ 3,000 บาท
บัตรคอนเสิร์ตรีเซลใบละ 9,000 บาท
ราคา 1,000 บาท ไม่รวม VAT|รวม VAT แล้ว 1,070 บาท => 1,070 บาท
วันนี้เพียง 890 บาท|ลดเพิ่มอีก 100 บาท =>  => 890 บาท
ราคา 890 จากปกติ 1,290 บาท => 890
ลด 50%|จากราคา 1,000 บาท
ราคาสองพัน|ห้าร้อยบาท
เริ่มต้นเพียง 0 บาท
ราคา 199,- => 199,-
`, `
หมอนใบนี้นุ่มมาก|ราคา 350 บาท|รีบกดก่อนของหมด => 350 บาท
บราวนี่กล่องละ 120 บาท|หวานน้อย => 120 บาท
แชมพูสมุนไพร|ปกติขวดละ 290 บาท|วันนี้ขวดละ 190 บาท => 190 บาท => 290 บาท
โปรสิ้นปี|เหลือเพียง 1,999 บาท|จากเดิม 3,500 บาท => 1,999 บาท
เก้าอี้ทำงานราคา 2,390 บาท|รับประกัน 3 ปี => 2,390 บาท
ข้าวเหนียวมะม่วงชุดละ 100 บาท|สั่งผ่านแอปได้ => 100 บาท
สเปรย์ขวดนี้ราคา 169 บาท|ค่าส่ง 25 บาท|รวมเป็น 194 บาท => 194 บาท => 169 บาท
ชาเขียวแก้วละ 55 บาท|เพิ่มไข่มุก 10 บาท => 55 บาท
สนใจคอร์สนี้|ลงทุนเพียง 4,900 บาท|ราคาคอร์ส 4,900 บาท => 4,900 บาท
ผ้าปูที่นอนชุดนี้ราคาแค่ 690 บาท|มีครบทุกขนาด => 690 บาท
ลดกระหน่ำเหลือตัวละ 89 บาท => 89 บาท
รองเท้าแตะคู่ละ 79 บาท|ซื้อ 3 คู่ 200 บาท => 79 บาท
ราคาห้าสิบเก้าบาทเท่านั้น|ของมีน้อย => ห้าสิบเก้าบาท
สปาเท้าราคา 590 บาท|ผ่อนคลายสุดๆ => 590 บาท
เปิดราคาที่ 8,900 บาท|วันนี้ลดเหลือ 6,900 บาท => 6,900 บาท => 8,900 บาท
จักรยานคันนี้ราคา 3,900 บาท|ประหยัดค่ารถวันละ 40 บาท => 3,900 บาท
กล่องสุ่มกล่องละ 99 บาท|ลุ้นของมูลค่า 5,000 บาท => 99 บาท
น้ำปลาร้าขวดละ 45 บาท|อร่อยนัว => 45 บาท
แพ็กเกจแต่งงานราคา 59,000 บาท|มัดจำ 10,000 บาท => 59,000 บาท
คุณภาพระดับนี้|ราคาแค่ 199 บาท => 199 บาท
เดรสตัวนี้สวยมาก|ลดเหลือ 390 บาทแล้ว => 390 บาท
ถุงเท้าคู่ละ 20 บาท|10 คู่ 150 บาท => 20 บาท
ราคาโปรโมชั่น 2,490 บาท|ถึงสิ้นเดือนนี้ => 2,490 บาท
แปรงสีฟันไฟฟ้า|ราคาเต็ม 1,990 บาท|ลดครึ่งราคาเหลือ 995 บาท => 995 บาท => 1,990 บาท
สลัดโรลกล่องละ 65 บาท|แคลอรีต่ำ => 65 บาท
ซื้อขาดในราคา 1,200 บาท|ไม่มีรายเดือน => 1,200 บาท
กระบอกน้ำใบนี้ 290 บาท|เก็บเย็น 12 ชั่วโมง => 290 บาท
ลูกชิ้นไม้ละ 10 บาท|น้ำจิ้มเด็ด => 10 บาท
ร้านเราขาย 150 บาท|ร้านข้างๆ ขาย 200 บาท => 150 บาท
ราคาน่าคบ|เริ่มต้นเพียง 129 บาท => เริ่มต้น 129 บาท
แต่งบ้านทั้งหลังด้วยงบ 5,000 บาท
ค่ายกเลิกคนละ 500 บาท
ทุกออเดอร์ได้กำไรอย่างน้อย 80 บาท
ลูกค้าคนแรกสั่งไป 3,000 บาท
พี่วินคิดเที่ยวละ 30 บาท
ขาดทุนไปเดือนละ 10,000 บาท
ลดค่าไฟได้ถึง 500 บาท
จ้างคนตัดต่อคลิปละ 800 บาท
จ่ายค่าตัดต่อคลิปละ 1,500 บาทอยู่หรือเปล่า
เปิดบัญชีขั้นต่ำแค่ 500 บาท
เก็บเหรียญวันละ 10 บาท|ครบเดือนได้ 300 บาท
ค่าแพ็กของกล่องละ 5 บาท
แม่ให้เงินมา 1,000 บาท
ผ่อนบ้านเดือนละ 9,000 บาท|เหลืออีก 20 ปี
คูปองมูลค่า 100 บาท|ใช้ได้ทุกสาขา
แอปนี้คืนเงินบิลละ 20 บาท
ถูกหวยได้ 2,000 บาท
ราคาที่ร้านอื่นตั้งไว้ 890 บาท
ค่าปรับจราจรเหลือ 400 บาท
รับสมัครพนักงานวันละ 450 บาท
ค่าจ้างชิ้นละ 15 บาท
ขอยืมเพื่อน 200 บาท
ซื้อกาแฟทุกวันวันละ 60 บาท
หมดเงินกับครีมไป 20,000 บาท
สมัครวันนี้รับเครดิต 200 บาท
เหลือทุนแค่ 1,000 บาท
ต่อราคาได้อีก 50 บาท
ดอลลาร์ละ 33 บาท
ขายตัวละ 100 บาทได้กำไร 40 บาท
ลดภาษีได้สูงสุด 50,000 บาท
`];
  for (const [i, table] of PRICES.entries()) {
    const wrong: string[] = [], missed: string[] = [], rows = table.trim().split(/\r?\n/u);
    let sure = 0;
    for (const row of rows) {
      const [script, price = "", ...before] = row.split("=>").map(part => part.trim());
      const shown = priceTags(script.split("|")).map(({ amount }) => amount), last = shown.length - 1;
      if (price) sure += 1;
      if (shown.some((amount, n) => amount && amount !== price && !(n < last && before.includes(amount)))) wrong.push(`${script} (${shown.join("|")})`);
      else if (price && shown[last] !== price) missed.push(script);
    }
    const name = i ? "sentences written after the rule" : "sentences";
    check(`no wrong amount in ${rows.length} ${name}`, wrong.length === 0, wrong.join("; "));
    check(`under 15 % of ${sure} sure prices are missed in the ${name}`, missed.length / sure < .15, missed.join("; "));
  }
  // A long row of the same words must not slow the picture down.
  const began = Date.now();
  for (const words of ["สุดพิเศษ", "ราคาปกติ", "รวมแล้ว"]) priceTags([`${words.repeat(60)}ฮ 500 บาท`]);
  check("repeated price words are read at once", Date.now() - began < 1000, `${Date.now() - began} ms`);
  // The sign follows the words; a currency without a sign of its own gets none.
  for (const [text, sign, ...others] of [
    ["ยอดเข้า 100 ปอนด์", "£"], ["ได้รับ £80", "£"], ["เงินเข้า 1,000 วอน", ""], ["เงินเข้า 30 EUR", "€"], ["โอนแล้ว 250 USD", "$"], ["ยอดขาย 1,200 เยน", "¥"], ["ค่าของ 500 รูปี", ""], ["ยอดเข้า 850 บาท", "฿"],
    ["เงินเข้าแล้ว", "฿"], ["เงินเข้าแล้ว", "€", "ยอดขาย 40 ยูโร"], ["แลก 100 ดอลลาร์ เป็น 3,500 บาท", ""],
  ]) check(`the coin for "${text}" carries ${sign || "no sign"}`, currencySign(text, others) === sign, currencySign(text, others));

  // A sign nobody says ("฿", "&", an emoji, a dash) stands with the phrase beside it; every other phrase keeps its own time.
  for (const [script, phrases] of [
    ["กันแดดตัวนี้ดี 🔥 เนื้อบางเบา ไม่เหนอะ", ["กันแดดตัวนี้ดี 🔥", "เนื้อบางเบา", "ไม่เหนอะ"]],
    ["สบู่ & แชมพู ทำเองได้ที่บ้าน 😊", ["สบู่ & แชมพู", "ทำเองได้ที่บ้าน 😊"]],
    ["ราคา 990 ฿ ส่งฟรี ❤️ วันนี้วันเดียว", ["ราคา 990 ฿", "ส่งฟรี ❤️", "วันนี้วันเดียว"]],
    ["ของที่ใช้มีดังนี้\n- นมสด\n- ไข่ไก่", ["ของที่ใช้มีดังนี้", "- นมสด", "- ไข่ไก่"]],
    ["✅ ส่งฟรี ✅ ผ่อนได้ ✅ เปลี่ยนไซซ์ได้", ["✅ ส่งฟรี", "✅ ผ่อนได้", "✅ เปลี่ยนไซซ์ได้"]],
    ["… เคยไหม ง่วงทั้งวัน", ["… เคยไหม", "ง่วงทั้งวัน"]],
    ["ตื่นเช้า ออกกำลัง กินดี", ["ตื่นเช้า", "ออกกำลัง", "กินดี"]],
  ] as [string, string[]][]) {
    // The transcript has only what can be heard, a second for each phrase.
    const words = phrases.map((phrase, i) => ({ word: phrase.replace(/[^\p{L}\p{N}\u0e31-\u0e4e]/gu, ""), startMs: 200 + i * 1_000, endMs: 1_000 + i * 1_000 }));
    const clock = phraseClock({ script, captions: words, words, audioEndMs: phrases.length * 1_000 + 200 });
    check(`the clock survives "${script.replace(/\n/g, " ")}"`, clock?.phrases.join("|") === phrases.join("|")
      && clock.at.join() === [0, ...phrases.slice(1).map((_, i) => 1_200 + i * 1_000), phrases.length * 1_000 + 200].join(), JSON.stringify(clock));
  }
  check("a script nobody can hear has no clock", phraseClock({ script: "🔥 & ฿", captions: [{ word: "ครับ", startMs: 0, endMs: 500 }], audioEndMs: 500 }) === null);
  const signed = timeMotionCard({ templateId: "bento.feature-matrix", props: { copySource: "script", items: ["เลือกสี", "🔥", "จ่ายเงิน", "😊"] } } as never,
    { startMs: 0, endMs: 3_000 }, [{ word: "เลือกสี", startMs: 100, endMs: 900 }, { word: "จ่ายเงิน", startMs: 1_500, endMs: 2_400 }]);
  check("a row with only a sign comes with the words beside it", signed.props?.revealAtMs?.length === 4 && signed.props.revealAtMs[1] === 1_500
    && signed.props.revealAtMs[3] >= 1_500 && signed.props.revealAtMs[3] <= 2_400, JSON.stringify(signed.props?.revealAtMs));

  const card = (study: "shop" | "expert", items: string[], suppressTopHeader = false) => normalizeMotionTemplateConfig({
    templateId: "bento.feature-matrix", themeId: "bento-grid-tech", suppressTopHeader,
    props: { items, listStyle: "lines", subtitle: items.join(" "), revealAtMs: [0, 2_000], copySource: "script" },
    brandCi: { study, direction: "neutral" },
  } as never)!;
  const shown = motionVisibleCopy(card("shop", ["เลือกรูปสินค้า", "ใส่ราคาขาย"]), 5_000);
  check("captions know each line from the moment it is drawn",
    shown.map(({ text }) => text).join("|") === "เลือกรูปสินค้า|ใส่ราคาขาย" && shown[0].fromMs === 0 && shown[1].fromMs > 1_500 && shown[1].fromMs <= 2_000,
    JSON.stringify(shown));
  check("under the clip's title the shop leaves its lines to the captions, the expert's rows stay",
    motionVisibleCopy(card("shop", ["เลือกรูปสินค้า", "ใส่ราคาขาย"], true), 5_000).length === 0
      && motionVisibleCopy(card("expert", ["เลือกหัวข้อ", "ยกตัวอย่าง"], true), 5_000).length === 2);
}

console.log("\nwhen it is not sure, a clip shows less\n");
withLookText(CURRENT_LOOK, () => {
  // A window that starts or ends inside a phrase of the author has no words of its own on the picture.
  const script = "ร้านนี้เปิดมาสามสิบปี ใช้เตาถ่านทุกวัน ลูกค้าต่อแถวตั้งแต่เช้า";
  const torn = motionCopyWindows([{ text: "ร้านนี้เปิดมาสามสิบปี" }, { text: "ใช้เตา" }, { text: "ถ่านทุกวัน" }, { text: "ลูกค้าต่อแถวตั้งแต่เช้า" }], script);
  check("a window cut inside a phrase is marked", torn.map((window) => window.torn === true).join() === "false,true,true,false", JSON.stringify(torn));
  check("and is no whole phrase later on", wholePhrases(torn).join() === "true,false,false,true");
  const picture = normalizeMotionTemplateConfig({
    templateId: "doodle.hook-character", themeId: "doodle-explainer", captionsSpeak: true,
    props: { title: "ใช้เตา", copySource: "script" }, brandCi: { study: "expert", direction: "neutral" },
  } as never)!;
  check("the mark survives saving", picture.captionsSpeak === true);
  const typed = { ...picture, props: { ...picture.props, copySource: undefined } } as MotionTemplateConfig;
  const captions = [{ text: "ใช้เตาถ่านทุกวัน", startMs: 0, endMs: 3_000 }];
  check("words somebody typed are never taken off a card", !captionsSpeakForCard(typed, captions as never, 0, 90, 30)
    || captionsSpeakForCard({ ...typed, captionsSpeak: undefined }, captions as never, 0, 90, 30));

  // Two panels want two sides the speaker really sets against each other.
  for (const [text, sides] of [
    ["เมื่อก่อนส่งของสามวัน ตอนนี้ส่งถึงในวันเดียว", true],
    ["ก่อนใช้แอปเงินหายทุกเดือน หลังใช้รู้ว่าเงินไปไหน", true],
    ["กาแฟร้านนี้หอมมาก", false],
    ["ซักเองกับส่งร้านอันไหนคุ้มกว่า", false],
    ["แบบไหนดีกว่า ซักเองประหยัดเงิน แต่เสียเวลาทุกวันอาทิตย์", false],
    // Good and bad of one and the same thing: after "แต่" nothing else is named.
    ["ซักเองประหยัดเงิน แต่เสียเวลาทุกวันอาทิตย์", false],
    ["ร้านหน้าปากซอยถูกกว่า แต่ร้านในห้างเปิดถึงสี่ทุ่ม", true],
    ["ร้านแรกถูก แต่ไกลมาก แต่ของสดกว่า", false],
  ] as [string, boolean][]) check(`"${text}" ${sides ? "has" : "has no"} two sides`, sureInsert("doodle.before-after-split", text) === sides);
  check("one good sentence goes on the plain card", layoutFor("doodle.before-after-split", "กาแฟร้านนี้หอมมาก") === "doodle.hook-character", layoutFor("doodle.before-after-split", "กาแฟร้านนี้หอมมาก"));

  // A number is about the thing named before it, not about a sentence that is already whole.
  for (const [text, sure] of [["โครงการนี้ เสร็จไปแล้ว 60%", true], ["รายได้เดือนนี้ เพิ่มขึ้น 40%", true], ["ชอบร้านนี้ ลูกค้ากลับมา 80%", false], ["กินแบบนี้ น้ำหนักลง 5 กิโล", false]] as [string, boolean][])
    check(`"${text}" is ${sure ? "a" : "no"} number card`, sureInsert("bento.glass-metrics", text) === sure);

  // The next price belongs to the next offer, and which time it was is no count.
  check("a price stays with its own count", spokenPhrases("1 ถุง 120 บาท 3 ถุง 330 บาท").join("|") === "1 ถุง 120 บาท|3 ถุง 330 บาท", spokenPhrases("1 ถุง 120 บาท 3 ถุง 330 บาท").join("|"));
  const steps = spokenPhrases("1. ล้างผักให้สะอาด 2. หั่นเป็นท่อน 3. ลวกหนึ่งนาที เท่านี้ก็พร้อมกินแล้ว");
  check("the sentence after a list is no part of its last step", steps[steps.length - 1] === "เท่านี้ก็พร้อมกินแล้ว", steps.join("|"));

  // A face is glad or sad only when the words say so.
  const mood = (left: string, right: string) => { const { left: a, right: b } = sideMoods(left, right); return `${a}/${b}`; };
  for (const [left, right, want] of [
    ["เช่าคอนโด 5 ปีจ่าย 6 แสน", "ผ่อนคอนโด 5 ปีจ่าย 9 แสน", "calm/calm"],
    ["ก่อนใช้แอปเงินหายทุกเดือน", "หลังใช้เงินเหลือเก็บ", "sad/happy"],
    ["เมื่อก่อนจดด้วยมือ", "ตอนนี้ระบบทำให้", "sad/happy"],
    ["เมื่อก่อนเปิดเก้าโมง", "ตอนนี้เปิดแปดโมง", "calm/calm"],
    ["เช่าแผง ไม่เป็นของเรา", "ซื้อแผง จ่ายแพง", "calm/calm"],
    ["ก่อนจัดสายไฟพันกันหาของไม่เจอ", "หลังจัดเหลือแค่จอโคมไฟ", "sad/happy"],
  ]) check(`"${left}" beside "${right}" looks ${want}`, mood(left, right) === want, mood(left, right));
  check("a time word that leans on the next word stays with it", timeHead("ก่อนใช้แอปเงินหาย") === "" && timeHead("เมื่อก่อน เงินหาย").trim() === "เมื่อก่อน");

  // A row carries the number the script gave it, or none.
  for (const [row, mark] of [["2. ล้างด้วยน้ำอุ่น", "2"], ["เบาะแสที่ 3 รอยเท้า", "3"], ["วันที่ 15 ส่งงาน", ""], ["บ้านที่ 4 คนอยู่", ""], ["ล้างด้วยน้ำอุ่น", ""], ["2.5 ลิตรต่อวัน", ""]])
    check(`"${row}" is ${mark ? `number ${mark}` : "not numbered"}`, ownMark(row) === mark, ownMark(row));

  // A clip of three minutes is planned while nobody waits.
  const long = Array.from({ length: 90 }, (_, i) => ["ร้านนี้เปิดมานาน", "ลดเหลือ 390 บาท", "เมื่อก่อนรอสามวัน", "ตอนนี้รอวันเดียว", "คนมาทุกเช้า"][i % 5]);
  const words = long.map((word, i) => ({ word, startMs: i * 2_000, endMs: i * 2_000 + 1_800 }));
  let slowest = 0, planned = 0;
  for (const templateId of MOTION_TEMPLATE_IDS) {
    const began = Date.now();
    const plan = planInsertWindows({ templateId, script: long.join(" "), captions: words.map(({ word, ...time }) => ({ ...time, text: word })), words, audioEndMs: 180_000 });
    if (plan) planned += 1;
    slowest = Math.max(slowest, Date.now() - began);
  }
  check("three minutes are planned in under a second in every layout", slowest < 1_000 && planned > MOTION_TEMPLATE_IDS.length / 2, `${slowest} ms, ${planned} planned`);
});

console.log("\nCards follow what is counted, compared and quoted");
withLookText(CURRENT_LOOK, () => {
  // What belongs together is one phrase, so no card can end inside it.
  for (const [text, phrases] of [
    ["ครีมกันแดด ซื้อ 3 แถม 1 เฉพาะวันศุกร์", "ซื้อ 3 แถม 1"],
    ["ขยายจาก 80 บ้านเป็น 3,400 บ้านในหกเดือน ลูกค้าสั่งซ้ำ", "ขยายจาก 80 บ้านเป็น 3,400 บ้านในหกเดือน"],
    ["หูฟังตัวละ 890 กับตัวละ 4,500 ตัวไหนคุ้มกว่า ลองฟังก่อน", "หูฟังตัวละ 890 กับตัวละ 4,500 ตัวไหนคุ้มกว่า"],
    ["เตาอบ 1,990 กับหม้อทอด 890 ต่างกันยังไง เตาอบใหญ่กว่า", "เตาอบ 1,990 กับหม้อทอด 890 ต่างกันยังไง"],
  ]) check(`"${phrases}" stays whole`, spokenPhrases(text).some((phrase) => phrase.startsWith(phrases)), spokenPhrases(text).join("|"));

  // As many rows as were announced.
  check("satang stay with their number", spokenPhrases("ขึ้นราคาดีเซลลิตรละ 50 สตางค์ มีผลวันจันทร์").join("|") === "ขึ้นราคาดีเซลลิตรละ 50 สตางค์|มีผลวันจันทร์", spokenPhrases("ขึ้นราคาดีเซลลิตรละ 50 สตางค์ มีผลวันจันทร์").join("|"));
  const points = spokenPhrases("สวนหลังบ้านปลูกได้ 5 อย่าง โหระพา กะเพรา พริกขี้หนู ตะไคร้ และมะนาวในกระถาง");
  check("five announced things are five rows", points.length === 6, points.join("|"));
  check("three rows of five carry no numbers that say they are all", otherCount("เตรียม 5 อย่าง", 3) && !otherCount("เตรียม 5 อย่าง", 5));
  check("a row with a number does not say its place again", withoutOwnMark("ข้อแรกเช็กค่ามัดจำ", "1") === "เช็กค่ามัดจำ"
    && withoutOwnMark("แล้วปิดฝาให้สนิท", "4") === "ปิดฝาให้สนิท", `${withoutOwnMark("ข้อแรกเช็กค่ามัดจำ", "1")}|${withoutOwnMark("แล้วปิดฝาให้สนิท", "4")}`);

  // Under a share stands only what it is counted from.
  const said = ["คลินิกฟันเปิดใหม่", "คนไข้พอใจ 97%", "จาก 320 คน", "เปิดสาขาใหม่ 9 มกราคม", "จองคิวล่วงหน้า 3 วัน"];
  const heard = said.map((text, i) => ({ text, startMs: i * 1_800, endMs: i * 1_800 + 1_700 }));
  const cut = planInsertWindows({ templateId: "bento.glass-metrics", script: said.join(" "), captions: heard, audioEndMs: 9_000 });
  check("the sentence after a share gets a card of its own", Boolean(cut?.some((window) => /320 คน$/u.test(window.text))), JSON.stringify(cut?.map((window) => window.text)));

  // A number stands beside the model it belongs to.
  const models = ["พัดลมรุ่นเล็กใช้ในห้อง 12 ตารางเมตร", "กินไฟ 25 วัตต์", "รุ่นใหญ่ใช้ในห้อง 30 ตารางเมตร", "กินไฟ 55 วัตต์", "รับประกัน 3 ปี"];
  const sized = models.map((text, i) => ({ text, startMs: i * 2_000, endMs: i * 2_000 + 1_900 }));
  const byModel = planInsertWindows({ templateId: "hyperframe.kinetic-stat", script: models.join(" "), captions: sized, audioEndMs: 10_000 });
  check("the number of one model does not open the card of the next", Boolean(byModel?.length) && !byModel!.some((window) => /^กินไฟ 25.*รุ่นใหญ่/u.test(window.text)), JSON.stringify(byModel?.map((window) => window.text)));

  // Each part of a sum stands with what it is for.
  const shares = "เงินเดือนออก แบ่ง 60% ใช้จ่ายในบ้าน 25% ผ่อนรถ อีก 15% ใส่บัญชีออม";
  check("a share is not read as the end of the sentence before it",
    spokenPhrases(shares).join("|") === "เงินเดือนออก|แบ่ง 60% ใช้จ่ายในบ้าน|25% ผ่อนรถ|อีก 15% ใส่บัญชีออม"
      && withLookText(undefined, () => spokenPhrases(shares)).includes("ใช้จ่ายในบ้าน 25%"), spokenPhrases(shares).join("|"));
  check("a number in a name is no amount, and a harvest is weighed in tons",
    !spokenValues("เซรั่ม Hya B5 ขวดนี้เนื้อบางมาก").length && spokenValues("เซรั่ม 5 ขวดราคาส่ง")[0]?.text === "5 ขวด" && spokenValues("เก็บทุเรียนได้ 8 ตัน")[0]?.text === "8 ตัน"
      && !withLookText(undefined, () => spokenValues("เก็บทุเรียนได้ 8 ตัน")).length);
  check("the stalls stay with their number", spokenPhrases("งานวัดปีนี้มีซุ้มอาหารทั้งหมด 24 ร้านกินฟรีทุกคน").length === 1);
  const licence = spokenPhrases("ไปทำใบขับขี่เตรียมแค่ 3 อย่าง บัตรประชาชน ใบรับรองแพทย์ และเงินสด 505 บาท ไปแต่เช้าหน่อย คิวจะได้ไม่ยาว");
  check("'and' closes the list on the last announced thing", spokenLists(licence).some((list) => list.from === 1 && list.to === 4), `${licence.join("|")} ${JSON.stringify(spokenLists(licence))}`);
  const field = ["ปีนี้ไร่ของลุงเก็บข้าวโพดได้ 20 ตัน", "มากกว่าปีก่อน 40%", "ทั้งที่น้ำน้อยกว่าทุกปี", "เคล็ดลับคือคลุมฟางตั้งแต่วันแรก", "แล้วรดน้ำตอนเช้ามืด"];
  const grown = planInsertWindows({ templateId: "hyperframe.kinetic-stat", script: field.join(" "), audioEndMs: 10_300,
    captions: field.map((text, i) => ({ text, startMs: [0, 2_340, 3_730, 5_630, 8_260][i], endMs: [2_330, 3_670, 5_620, 8_250, 10_300][i] })) });
  check("one sentence left over does not end the clip on an empty ground", Boolean(grown) && spokenPhrases(grown!.at(-1)!.text).length > 1, JSON.stringify(grown?.map((window) => window.text)));

  check("a change told later does not hold two other facts on one number",
    !sureInsert("bento.glass-metrics", "ปั่นครบ 20 วันแล้ว ระยะรวม 310 กิโลเมตร เอวลดจาก 92 เหลือ 85 เซนติเมตร")
      && sureInsert("bento.glass-metrics", "เอวลดจาก 92 เหลือ 85 เซนติเมตร"));

  // Only quoted words are messages.
  const never = () => false;
  const voices = (text: string) => { const phrases = spokenPhrases(text); return phrases.map((phrase, i) => `${chatVoices(phrases, never)?.[i]}:${phrase}`).join("|"); };
  const quoted = voices('ลูกค้าทักมาว่า "ร้านเปิดไหมคะ" แอดมินตอบว่า "เปิดแปดโมงค่ะ จองคิวไว้ให้ได้" เช้านั้นลูกค้ามาคนแรก');
  check("a quote is one message up to its closing mark, and the narrator is none",
    /^left:/u.test(quoted) && /right:แอดมิน/u.test(quoted) && /right:จองคิวไว้ให้ได้"/u.test(quoted) && /note:เช้านั้น/u.test(quoted), quoted);
  const family = voices("ผมบอกว่าอยากเปิดร้าน แม่บอกว่าคิดดีแล้วหรือยัง พ่อบอกว่าลองดูสักปี ผมตอบว่าขอบคุณครับ");
  check("everybody the narrator talks with is on the other side", /right:ผมบอก/u.test(family) && /left:แม่/u.test(family) && /left:พ่อ/u.test(family) && /right:ผมตอบ/u.test(family), family);
  check("a story without a quote has no voices", chatVoices(spokenPhrases("เปิดร้านวันแรก ขายได้สามชิ้น อยากบอกว่าอย่าท้อ"), never) === null);
});
// A card made later wears the clothes of the clip that will draw it.
{
  const card = (look: unknown) => withLookText(look, () => pickedMotionInsert({ template: "doodle.before-after-split", captionText: "กาแฟร้านนี้หอมมาก", index: 0, count: 1, fit: true }));
  check("a new card follows its words in a clip of today and keeps the picked layout in an old one",
    card(CURRENT_LOOK)?.templateId === "doodle.hook-character" && card(undefined)?.templateId === "doodle.before-after-split", `${card(CURRENT_LOOK)?.templateId} ${card(undefined)?.templateId}`);
  const read = (file: string) => readFileSync(path.join(__dirname, file), "utf8");
  const bare = (code: string) => [...code.matchAll(/pickedMotionInsert\(\{/gu)].filter((match) => !/inClipLook\([^]{0,60}$/u.test(code.slice(0, match.index))).length;
  check("chat and editor both plan a new card in the look of the clip",
    bare(read("../src/lib/mcp/edit-tools.ts")) === 0 && bare(read("../src/app/(dashboard)/video-editor/_v2/BrollWindowInspector.tsx")) === 0);
}
withLookText(undefined, () => {
  check("a clip from before cuts its phrases as it did", spokenPhrases("เตาอบ 1,990 กับหม้อทอด 890 ต่างกันยังไง").length === 2);
  const faces = sideMoods("เช่าคอนโด 5 ปีจ่าย 6 แสน", "ผ่อนคอนโด 5 ปีจ่าย 9 แสน");
  check("a clip from before keeps its two faces", faces.left === "sad" && faces.right === "happy" && timeHead("ก่อนใช้แอปเงินหาย") !== "");
  check("and none of its windows is marked", motionCopyWindows([{ text: "ใช้เตา" }, { text: "ถ่านทุกวัน" }], "ใช้เตาถ่านทุกวัน").every((window) => !window.torn));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
