/**
 * The pure rules and words of the Create page (redesign step 3, ADR 0072): which tiles an account gets, the
 * number of AI pictures and minutes it shows, the line under the box in every state, and the headline.
 * No database, no network, no React.
 * Run: npm run verify:create-page-rules
 */
import assert from "node:assert/strict";
import {
  CREATE_EXAMPLES,
  canUseAiImages,
  chosenPictures,
  createAiImages,
  createHeadline,
  createLine,
  createPageState,
  createReceipt,
  exampleTilesFor,
  usableTrialImages,
  type CreateAdjust,
  type CreatePageData,
  type CreateTileData,
  withNumbers,
} from "../src/lib/create-page";
import {
  buildCreateJobBody,
  CREATE_TILES,
  createJobInputFromDraft,
} from "../src/app/(dashboard)/video-editor/_v2/create-job-body";
import { PRESET_WEIGHTS } from "../src/app/(dashboard)/video-editor/_v2/mix-presets";
import { EDITOR_DEFAULT_DRAFT } from "../src/lib/editor-default-draft";
import { createDefaultHeadlineHook, MAX_AUTO_HEADLINE_HOOK_CHARS, truncateAtWordBoundary } from "../src/lib/headline-hook";
import { STYLE_BATCH_1_ITEMS } from "../src/lib/style-community-batch1-data";
import { FOUNDING_STYLE_ITEMS } from "../src/lib/style-community-seed-data";
import FIXTURE from "./fixtures/create-example-styles.json";

const EXAMPLE_IDS = CREATE_TILES.filter((tile) => tile !== "last");

function tilesAndStyles() {
  assert.deepEqual(Object.keys(CREATE_EXAMPLES).sort(), [...EXAMPLE_IDS].sort(), "ten tiles, the ten of the job request");
  const known = new Set([
    ...FIXTURE.styles.map((style) => style.slug),
    ...[...FOUNDING_STYLE_ITEMS, ...STYLE_BATCH_1_ITEMS].map((style) => style.slug),
  ]);
  for (const [id, tile] of Object.entries(CREATE_EXAMPLES)) {
    assert.ok(known.has(tile.styleSlug), `${id}: its style ${tile.styleSlug} is in the seed or in the fixture`);
    assert.ok(tile.name && tile.short && tile.script, `${id}: has a name, a short name and words`);
    assert.ok(!/\n\s*\n|^\s|\s$/.test(tile.script), `${id}: no blank lines in its words`);
  }
  assert.equal(CREATE_EXAMPLES["first-100k"].script, "เงินเดือนน้อย ก็เก็บแสนแรกได้\nหักเก็บอัตโนมัติก่อนใช้ทุกเดือน\nเริ่มแค่ 15% ตั้งแต่วันเงินเข้า");
}

function whoGetsWhat() {
  assert.deepEqual([8, 4, 3, 2, 1, 0].map(usableTrialImages), [8, 4, 3, 0, 0, 0], "fewer than three of the eight counts as none");
  const access = (mode: "internal" | "paid" | "trial" | "preview", canUse: boolean, remainingTrialImages = 0) => ({ mode, canUse, remainingTrialImages });
  assert.deepEqual(createAiImages(access("trial", true, 8), 8), { paidBy: "trial", left: 8, limit: 8 });
  assert.deepEqual(createAiImages(access("trial", true, 2), 8), { paidBy: "trial", left: 0, limit: 8 });
  assert.deepEqual(createAiImages(access("trial", false, 0), 8), { paidBy: "trial", left: 0, limit: 8 });
  assert.deepEqual(createAiImages(access("paid", true), 8), { paidBy: "credits" });
  assert.deepEqual(createAiImages(access("internal", true), 8), { paidBy: "credits" });
  assert.deepEqual(createAiImages(access("preview", false, 5), 8), { paidBy: "none" });
  assert.deepEqual(
    [{ paidBy: "credits" }, { paidBy: "none" }, { paidBy: "trial", left: 3, limit: 8 }, { paidBy: "trial", left: 0, limit: 8 }]
      .map((images) => canUseAiImages(images as never)),
    [true, false, true, false],
  );
  assert.deepEqual(exampleTilesFor(true).map((tile) => [tile.id, tile.locked]), [
    ["unboxing", false], ["ayutthaya", false], ["first-100k", false], ["rainy-chat", false], ["chaophraya", false], ["coffee-comic", false],
  ]);
  assert.deepEqual(exampleTilesFor(false).map((tile) => [tile.id, tile.locked]), [
    ["news", false], ["doodle", false], ["compare", false], ["tips", false], ["ayutthaya", true], ["rainy-chat", true],
  ]);
}

function headline() {
  for (const [id, tile] of Object.entries(CREATE_EXAMPLES)) {
    const first = tile.script.split("\n")[0];
    const line = createHeadline(tile.script);
    if (Array.from(first).length <= MAX_AUTO_HEADLINE_HOOK_CHARS) assert.equal(line, first, `${id}: the first line, whole`);
    else {
      assert.ok(first.startsWith(line) && line.length > 0, `${id}: the first words of the first line`);
      assert.ok(Array.from(line).length <= MAX_AUTO_HEADLINE_HOOK_CHARS, `${id}: not too long`);
    }
  }
  assert.equal(createHeadline("\n  \n# *ลองดู*  ก่อน \nบรรทัดสอง"), "ลองดู ก่อน", "blank lines and marks are left out");
  assert.equal(createHeadline(""), "");
  assert.equal(createHeadline(" \n\t\n"), "");
  assert.equal(createHeadline("ใครก็ทำได้ และ\nบรรทัดสอง"), "ใครก็ทำได้ และ", "a line that fits is not changed");
  // The project name keeps up to 44 characters; the title on the clip stops at the first complete thought.
  for (const [source, expected, title = expected] of [
    ["ร้านขนมเก่าแก่ในย่านชุมชนเมืองที่ส่งต่อสูตรต้นตำรับมาหลายชั่วอายุคน", "ร้านขนมเก่าแก่ในย่านชุมชนเมือง"],
    ["อาณาจักรที่ยิ่งใหญ่ที่สุดในโลกโบราณไม่ได้พ่ายแพ้ในสงครามเพียงคืนเดียว", "อาณาจักรที่ยิ่งใหญ่ที่สุดในโลกโบราณ"],
    ["ช่างแอร์ขอตอบ 3 เรื่องที่ลูกค้าถามเข้ามาทุกวันครับ", "ช่างแอร์ขอตอบ 3 เรื่องที่ลูกค้าถามเข้ามา", "ช่างแอร์ขอตอบ 3 เรื่องที่ลูกค้าถามเข้ามาทุกวันครับ"],
    ["อยากเปิดร้านใน Bio ให้ขายของและรับ PromptPay ได้เลยไหม?", "อยากเปิดร้านใน Bio ให้ขายของ", "อยากเปิดร้านใน Bio ให้ขายของและรับ PromptPay ได้เลยไหม?"],
    ["รับ PromptPay ได้แล้ว", "รับ PromptPay ได้แล้ว"],
    ["วันนี้ออกไปข้างนอกไม่ได้", "วันนี้ออกไปข้างนอกไม่ได้"],
  ]) {
    const script = source + "\nข้อความต่อมา";
    assert.equal(createHeadline(script), expected, "the name ends at a readable phrase");
    assert.equal(createDefaultHeadlineHook(script, 12_000).headline, title, "the title ends at a complete thought");
  }
  for (const [base, rest, clipped] of [
    ["ลองชิมขนม", "สูตรต้นตำรับ", "สูตรต้น"],
    ["สมัครวันนี้", "รับ PromptPay ได้เลย", "รับ"],
    ["ยอดรวม", " 1,250.50 บาท", " 1,250.50"],
    ["ได้คะแนน", " 5 ดาว", " 5"],
    ["ใช้เวลา", " 3 วิ", " 3"],
  ]) assert.equal(truncateAtWordBoundary(base + rest, Array.from(base + clipped).length), base);
  const long = "วันนี้เราจะมาเล่าเรื่องการเก็บเงินของคนทำงานที่ไม่เคยเก็บเงินได้เลยแม้แต่บาทเดียวตลอดสิบปีที่ผ่านมา";
  const cut = createHeadline(`${long}\nบรรทัดสอง`);
  assert.ok(long.startsWith(cut) && cut.length > 10 && Array.from(cut).length <= MAX_AUTO_HEADLINE_HOOK_CHARS, "cut at a word");
  const segments = [...new Intl.Segmenter("th", { granularity: "word" }).segment(long)];
  assert.ok(segments.some((part) => part.index + part.segment.length === cut.length), "cut at the end of a word");

  // An endless line is not read to its end: the word splitter only ever gets a few hundred characters.
  assert.equal(createHeadline(long.repeat(20)), createHeadline(long.repeat(2)), "what comes later does not change the first words");
  assert.equal(createHeadline(`${" ".repeat(5_000)}\n${"# ".repeat(2_000)}\n${" *".repeat(2_000)}ลองดู ก่อน`), "ลองดู ก่อน", "however much comes before the first word");
  const splitter = Intl.Segmenter.prototype;
  const { segment } = splitter;
  let longest = 0;
  splitter.segment = function (text) {
    longest = Math.max(longest, text.length);
    return segment.call(this, text);
  };
  try {
    const endless = createHeadline("ก".repeat(600_000));
    assert.ok(Array.from(endless).length <= MAX_AUTO_HEADLINE_HOOK_CHARS);
    createHeadline(`${long.repeat(5_000)}\nบรรทัดสอง`);
  } finally {
    splitter.segment = segment;
  }
  assert.ok(longest > 0 && longest <= 500, `the longest text it was given: ${longest} characters`);
}

const AI_ONLY = { source: "kie-image", weights: { video: 0, photo: 0, ai: 1 } } as const;
const MIX = { source: "automix", weights: PRESET_WEIGHTS.recommended } as const;
const STOCK = { source: "stock", weights: { video: 1, photo: 0, ai: 0 } } as const;
const DRAWN = { source: "drawn", weights: { video: 0, photo: 0, ai: 0 } } as const;

function tile(pictures: CreateTileData["pictures"], extra: Partial<CreateTileData> = {}): CreateTileData {
  return {
    id: "ayutthaya", kind: "example", name: "", short: "", script: "", locked: false, pictures, pictureCount: null, voiceSpeed: 1,
    media: { smallClip: null, bigClip: null, smallPicture: null, bigPicture: null },
    ...extra,
  };
}

function data(extra: Partial<CreatePageData> = {}): CreatePageData {
  return {
    state: "ready", plan: "PRO", tiles: [], selectedId: "unboxing", minutes: { limit: 80, left: 47 }, clips: null, maxClipMinutes: 6,
    credits: { left: 120, reserved: 0 }, perImageCredits: 2, minuteCreditRate: 2, aiImages: { paidBy: "credits" },
    voice: { engine: "gemini", id: "Aoede", label: "Aoede เสียงผู้หญิง" }, scriptHelp: { allowed: true, left: null, heroScript: true },
    brand: null, ownClipAllowed: true, resume: null,
    ...extra,
  };
}

/** The request of a draft made from the same choices, as `prepare` writes it. */
function request(pictures: CreateTileData["pictures"], script: string, targetClipCount: number) {
  return buildCreateJobBody(createJobInputFromDraft({
    ...EDITOR_DEFAULT_DRAFT,
    script,
    brollSource: pictures.source === "drawn" ? "stock" : pictures.source,
    ...(pictures.source === "drawn" ? { motionThemeId: "doodle-explainer" } : {}),
    mixPreset: "recommended",
    targetClipCount,
  }, { idempotencyKey: "k", projectId: "p", hasPersistedVisualPin: true, brandVisualAllowed: true, isAdmin: false }));
}

const LONG_SCRIPT = Array.from({ length: 24 }, (_, index) => `ประโยคที่ ${index + 1} เล่าเรื่องการออมเงินให้คนทำงานฟังแบบง่ายๆ`).join("\n");

function numbersShown() {
  const trial = (left: number) => data({ aiImages: { paidBy: "trial", left, limit: 8 }, credits: { left: 0, reserved: 0 } });
  const scripts = [...Object.values(CREATE_EXAMPLES).map((example) => example.script), LONG_SCRIPT];
  let compared = 0;
  for (const script of scripts) {
    for (const account of [data(), trial(8), trial(3)]) {
      const left = account.aiImages.paidBy === "trial" ? account.aiImages.left : Infinity;
      for (const pictures of [AI_ONLY, MIX, STOCK, DRAWN]) {
        for (const pictureCount of [undefined, 4, 16]) {
          const shown = createReceipt({ data: account, tile: tile(pictures), script, adjust: pictureCount ? { pictureCount } : {} });
          const body = request(pictures, script, shown.targetClipCount);
          if (pictures.source === "kie-image") {
            assert.ok(shown.aiImages > 0 && shown.aiImages <= left, "AI only: at least one and never above what is left");
            assert.equal(body.targetClipCount, shown.aiImages, "AI only: the number shown is the number asked for");
          } else if (pictures.source === "automix") {
            assert.equal(Math.min(body.maxAiImages as number, left), shown.aiImages, "mix: the number shown is the ceiling asked for, or what is left");
          } else assert.equal(shown.aiImages, 0, "no AI pictures");
          if (account.aiImages.paidBy === "trial") assert.equal(shown.receipt.estCredits, 0, "a trial pays its pictures from the eight");
          else assert.equal(shown.receipt.estCredits, shown.aiImages * 2, "credits follow the number of pictures shown");
          compared += 1;
        }
      }
    }
  }
  assert.equal(compared, 11 * 3 * 4 * 3);
  const chosen = createReceipt({ data: data(), tile: tile(AI_ONLY), script: "สั้นๆ", adjust: { pictureCount: 12 } });
  assert.deepEqual([chosen.targetClipCount, chosen.aiImages, chosen.receipt.estCredits], [12, 12, 24]);
  const empty = createReceipt({ data: data(), tile: tile(AI_ONLY), script: "  ", adjust: {} });
  assert.deepEqual([empty.targetClipCount, empty.aiImages, empty.receipt.estCredits], [0, 0, 0], "no words, no numbers");
  const emptyChosen = createReceipt({ data: trial(5), tile: tile(AI_ONLY), script: "", adjust: { pictureCount: 16 } });
  assert.equal(emptyChosen.targetClipCount, 5, "a chosen number stays inside the trial, also without words");
  const drawnCount = createReceipt({ data: data(), tile: tile(DRAWN), script: LONG_SCRIPT, adjust: { pictureCount: 12 } });
  assert.equal(drawnCount.targetClipCount, 0, "a chosen number does nothing while the pictures are drawn");
  const drawnOwn = createReceipt({ data: data(), tile: tile(DRAWN, { pictureCount: 5 }), script: LONG_SCRIPT, adjust: { pictureCount: 12 } });
  assert.deepEqual([drawnOwn.targetClipCount, drawnOwn.aiImages], [5, 0], "a drawn last clip keeps its own number of scenes");
  const slower = createReceipt({ data: data(), tile: tile(STOCK, { voiceSpeed: 1.2 }), script: LONG_SCRIPT, adjust: { voiceSpeed: 0.9 } });
  const faster = createReceipt({ data: data(), tile: tile(STOCK, { voiceSpeed: 1.2 }), script: LONG_SCRIPT, adjust: {} });
  assert.ok(slower.estSec > faster.estSec, "the chosen speed wins over the one of the tile");
  // With the count of clips instead of minutes there is no overflow to pay.
  const clips = createReceipt({ data: data({ clips: { limit: 2, left: 1 }, minutes: { limit: 5, left: 0 } }), tile: tile(STOCK), script: LONG_SCRIPT, adjust: {} });
  assert.equal(clips.receipt.overflowCredits, 0);
  const over = createReceipt({ data: data({ minutes: { limit: 5, left: 0 } }), tile: tile(STOCK), script: LONG_SCRIPT, adjust: {} });
  assert.equal(over.receipt.overflowCredits, over.receipt.estMinutes * 2);
}

function chosen() {
  const change = (pictures: CreateTileData["pictures"], adjust: CreateAdjust, pictureCount: number | null = null) => {
    const result = chosenPictures(tile(pictures, { pictureCount }), adjust);
    return [result.pictures.source, result.pictureCount];
  };
  assert.deepEqual(change(DRAWN, {}), ["drawn", null]);
  assert.deepEqual(change(DRAWN, { pictures: "stock" }), ["stock", null]);
  assert.deepEqual(change(STOCK, { pictures: "mix", pictureCount: 6 }), ["automix", 6]);
  assert.deepEqual(change(MIX, { pictures: "ai" }), ["kie-image", null]);
  assert.deepEqual(change(MIX, {}, 8), ["automix", 8]);
  assert.deepEqual(change(MIX, { pictureCount: 4 }, 8), ["automix", 4]);
  assert.deepEqual(chosenPictures(tile(STOCK), { pictures: "mix" }).pictures, MIX);
  assert.deepEqual(chosenPictures(tile(STOCK), { pictures: "ai" }).pictures, AI_ONLY);
  assert.deepEqual(chosenPictures(tile(MIX), { pictures: "stock" }).pictures, STOCK);
}

function states() {
  const facts = { minutesLeft: 5, clips: null, creditsLeft: null, minuteCreditRate: 2, trialOverOnFree: false };
  assert.equal(createPageState(facts), "ready");
  assert.equal(createPageState({ ...facts, minutesLeft: 0 }), "quota", "no minutes and no credits");
  assert.equal(createPageState({ ...facts, minutesLeft: 0, creditsLeft: 1 }), "quota", "one credit does not pay a minute");
  assert.equal(createPageState({ ...facts, minutesLeft: 0, creditsLeft: 2 }), "ready", "credits can pay");
  assert.equal(createPageState({ ...facts, trialOverOnFree: true }), "ended");
  assert.equal(createPageState({ ...facts, trialOverOnFree: true, minutesLeft: 0 }), "quota", "quota wins over ended");
  assert.equal(createPageState({ ...facts, clips: { limit: 2, left: 0 } }), "quota", "clips are counted when minutes are not");
  assert.equal(createPageState({ ...facts, clips: { limit: 2, left: 1 }, trialOverOnFree: true }), "ended");
}

/** `prepare` brings the numbers of now: the state of the page follows them. */
function numbersOfNow() {
  const page = data({ credits: { left: 3, reserved: 0 } });
  const now = { minutes: { limit: 80, left: 0 }, credits: { left: 3, reserved: 0 }, aiImages: { paidBy: "none" } } as const;
  assert.deepEqual(withNumbers(page, now), { ...page, ...now, state: "ready" }, "credits can pay for the minutes");
  assert.equal(withNumbers(page, { ...now, credits: { left: 0, reserved: 0 } }).state, "quota");
  assert.equal(withNumbers({ ...page, state: "quota" }, { ...now, minutes: { limit: 80, left: 5 } }).state, "ready", "a new month");
  assert.equal(withNumbers({ ...page, state: "ended" }, { ...now, minutes: { limit: 5, left: 1 } }).state, "ended");
}

function line() {
  const short = "สวัสดีค่ะ วันนี้มีเรื่องมาเล่า";
  const say = (input: Partial<Parameters<typeof createLine>[0]> & { data?: CreatePageData | null }) => {
    const answer = createLine({ data: data(), tile: tile(STOCK), script: short, adjust: {}, ...input });
    return [answer.button, answer.press, answer.bold, answer.rest].join(" | ");
  };
  const trial = data({ minutes: { limit: 15, left: 12 }, aiImages: { paidBy: "trial", left: 8, limit: 8 }, credits: { left: 0, reserved: 0 } });
  assert.equal(say({}), "สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที | จากที่เหลือ 47 นาที");
  const images = createReceipt({ data: trial, tile: tile(AI_ONLY), script: short, adjust: {} }).aiImages;
  assert.equal(say({ data: trial, tile: tile(AI_ONLY) }), `สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที และภาพ AI ${images} ภาพ | เหลือ 12 นาที ภาพ AI 8 ภาพ`);
  assert.equal(say({ data: trial, tile: tile(STOCK) }), "สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที | จากที่เหลือ 12 นาที", "a trial without AI pictures");
  assert.equal(say({ tile: tile(AI_ONLY) }), `สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที และ ${images * 2} เครดิต | เหลือ 47 นาที 120 เครดิต`);
  assert.equal(say({ tile: tile(AI_ONLY), data: data({ credits: null }) }), "สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที | จากที่เหลือ 47 นาที", "credits are not live");
  assert.equal(say({ data: data({ minutes: { limit: 80, left: 0 } }) }), "สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที และ 2 เครดิต | เหลือ 0 นาที 120 เครดิต");
  const trialOver = { ...trial, minutes: { limit: 15, left: 0 }, credits: { left: 12, reserved: 0 } };
  assert.equal(
    say({ data: trialOver, tile: tile(AI_ONLY) }),
    `สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที ภาพ AI ${images} ภาพ และ 2 เครดิต | เหลือ 0 นาที ภาพ AI 8 ภาพ 12 เครดิต`,
    "a trial over its minutes: its pictures are named beside the credits",
  );
  assert.equal(say({ data: trialOver, tile: tile(STOCK) }), "สร้างคลิป | create | ใช้โควตาประมาณ 1 นาที และ 2 เครดิต | เหลือ 0 นาที 12 เครดิต", "over its minutes without AI pictures");
  assert.equal(say({ tile: tile(AI_ONLY), data: data({ credits: { left: 12_300, reserved: 0 } }) }).endsWith("เหลือ 47 นาที 12,300 เครดิต"), true);
  assert.equal(say({ script: " \n " }), "สร้างคลิป | write | ยังไม่มีสคริปต์ | เหลือ 47 นาที");
  assert.equal(say({ script: "", pressedEmpty: true }), "สร้างคลิป | write | ใส่สคริปต์ก่อนนะ | แล้วกดสร้างคลิปได้เลย");
  assert.equal(say({ data: null }), "สร้างคลิป | wait | กำลังเปิดคลิปตัวอย่าง | รอสักครู่");
  assert.equal(say({ data: null, tile: null }), "สร้างคลิป | wait | กำลังเปิดคลิปตัวอย่าง | รอสักครู่");
  assert.equal(say({ data: data({ state: "quota", minutes: { limit: 15, left: 0 } }) }), "ดูแพ็กเกจ | plans | ใช้ครบ 15 นาทีแล้ว | สคริปต์นี้ยังอยู่ครบ");
  assert.equal(say({ data: data({ state: "quota", clips: { limit: 2, left: 0 } }) }), "ดูแพ็กเกจ | plans | ใช้ครบ 2 คลิปแล้ว | สคริปต์นี้ยังอยู่ครบ");
  const free = { plan: "FREE", state: "ended", minutes: { limit: 5, left: 3 }, maxClipMinutes: 2, aiImages: { paidBy: "none" }, credits: { left: 0, reserved: 0 } } as const;
  assert.equal(say({ data: data(free) }), "สร้างคลิป | create | ครบ 7 วันแล้ว ตอนนี้เป็นแผน Free | ยังสร้างได้ 3 นาที ใน 30 วัน คลิปละไม่เกิน 2 นาที");
  assert.equal(say({ data: data({ ...free, clips: { limit: 2, left: 1 } }) }), "สร้างคลิป | create | ครบ 7 วันแล้ว ตอนนี้เป็นแผน Free | ยังสร้างได้ 1 คลิป รวม 3 นาที ใน 30 วัน");
  assert.equal(say({ data: data(free), tile: tile(AI_ONLY, { locked: true }) }), "ดูแพ็กเกจ | plans | แนวนี้ใช้ภาพ AI | ใช้ได้ในแผน Pro");
  const tooLong = Array.from({ length: 4 }, () => LONG_SCRIPT).join("\n");
  const seconds = createReceipt({ data: data(free), tile: tile(STOCK), script: tooLong, adjust: {} }).estSec;
  assert.ok(seconds > 120);
  assert.equal(say({ data: data(free), script: tooLong }), `สร้างคลิป | wait | คลิปนี้ยาวประมาณ ${Math.ceil(seconds / 60)} นาที | แผนนี้ทำได้คลิปละไม่เกิน 2 นาที`);
  assert.equal(say({ pressed: true }), "กำลังสร้าง | wait | เริ่มทำคลิปให้แล้ว | กำลังเปิดหน้าถัดไป");
  assert.equal(say({ data: null, loadFailed: true }), "ลองอีกครั้ง | reload | โหลดหน้านี้ไม่สำเร็จ | สคริปต์ที่พิมพ์ไว้ยังอยู่");
  assert.equal(say({ refusal: {} }), "สร้างคลิป | create | ยังเริ่มไม่ได้ | กดอีกครั้งได้เลย ไม่คิดซ้ำ");
  assert.equal(say({ refusal: { error: "internal_error" } }), "สร้างคลิป | create | ยังเริ่มไม่ได้ | กดอีกครั้งได้เลย ไม่คิดซ้ำ");
  assert.equal(say({ refusal: { error: "invalid_script", message: "สคริปต์ว่าง" } }), "สร้างคลิป | create | สคริปต์ว่าง | ");
  // Words of the server that are too long for the line: whole sentences, else whole words.
  const server = (message: string) => {
    const { bold, full } = createLine({ data: data(), tile: tile(STOCK), script: short, adjust: {}, refusal: { message } });
    assert.equal(full, bold === message ? undefined : message, "all of it is there for a screen reader");
    assert.ok(message.startsWith(bold.replace(/…$/, "")), bold);
    return bold;
  };
  assert.equal(server("ใช้เสียง AI ครบแล้ว — รอรอบถัดไป"), "ใช้เสียง AI ครบแล้ว — รอรอบถัดไป");
  assert.equal(
    server("ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว — อัปเกรดเป็น Pro หรือเติมเครดิต Hero เพื่อใช้เสียง AI ต่อ หรือรอรอบถัดไป — เรนเดอร์วิดีโอที่ทำไว้แล้วยังทำได้ตามปกติ"),
    "ใช้เสียง AI (สร้างเสียง/ถอดเสียง) ครบเพดานรอบนี้แล้ว",
  );
  assert.equal(server("เสียงนี้ใช้ไม่ได้ — เลือกเสียงอื่น — เสียงของแพ็กเกจ Pro ใช้ได้เมื่ออัปเกรดแล้วเท่านั้นนะ และยังมีเสียงอื่นอีกมากมายให้เลือก"), "เสียงนี้ใช้ไม่ได้ — เลือกเสียงอื่น");
  assert.equal(server(`ระบบไม่ว่าง\n${"ลองใหม่ภายหลัง ".repeat(9)}`), "ระบบไม่ว่าง");
  assert.equal(server("คลิปนี้ใช้เสียงที่แพ็กเกจของคุณยังใช้ไม่ได้".repeat(5)), "คลิปนี้ใช้เสียงที่แพ็กเกจของคุณยังใช้ไม่ได้คลิปนี้ใช้เสียงที่แพ็กเกจ…", "never inside a word");
  assert.equal(say({ refusal: { error: "too_many_jobs", message: "x" } }), "สร้างคลิป | create | ทำพร้อมกันได้ 3 คลิป | รอให้เสร็จสักคลิปก่อน");
  assert.equal(say({ refusal: { error: "render_maintenance", message: "x" } }), "สร้างคลิป | create | กำลังอัปเดตระบบ | อีกไม่กี่นาทีลองใหม่ได้เลย");
}

tilesAndStyles();
whoGetsWhat();
headline();
chosen();
numbersShown();
numbersOfNow();
states();
line();
console.log("PASS rules and words of the Create page: tiles, numbers of minutes and AI pictures, every state, headline");
