/**
 * Verification suite for HERO-152:
 * Broadened Smart Viral Polish triggers for Motion B-Roll (`MotionBrollScene`) and Stat Cards.
 *
 * Run: npx tsx scripts/verify-hero-152-viral-polish-triggers.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  isAutoMixMotionDefaultsEnabled,
  planAutoMixMotionBeatIndices,
  planSemanticAutoMixSources,
  shouldEnableAutoMixMotionBeats,
  type AutoMixWeights,
} from "../src/lib/automix-plan";
import {
  extractStatCalloutFromText,
  planStatCardsForCaptions,
} from "../src/lib/stat-cards";
import { checkFastBrollRenderEligibility } from "../src/lib/render/fast-broll-compositor";
import { withAssetMetadata } from "../src/lib/broll-placeholders";
import {
  buildMotionBrollUri,
  planMotionSceneForWindow,
} from "../src/lib/motion-broll-catalog";
import type { BrollVideo, ShortVideoConfig } from "../src/remotion/types";

let passed = 0;
function check(label: string, condition: boolean, detail?: string) {
  if (!condition) {
    console.error(`✗ FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
    process.exit(1);
  }
  passed++;
  console.log(`✓ ${label}`);
}

type CorpusBeat = { text: string; startMs: number; endMs: number };
type CorpusScript = {
  id: string;
  category: "educational" | "product" | "tips" | "storytelling" | "control-narrative";
  description: string;
  beats: CorpusBeat[];
  expectMotion?: boolean;
  expectStatCard?: boolean;
};

function makeTimedBeats(lines: string[], windowMs = 3_500): CorpusBeat[] {
  return lines.map((text, idx) => ({
    text,
    startMs: idx * windowMs,
    endMs: (idx + 1) * windowMs,
  }));
}

// ── 20-script realistic Thai creator corpus (15 eligible creator scripts + 5 pure narrative controls) ──
const CREATOR_CORPUS: CorpusScript[] = [
  // Educational (4)
  {
    id: "E1",
    category: "educational",
    description: "AI video workflow — duration + structured steps + myth-vs-fact",
    beats: makeTimedBeats([
      "หลายคนคิดว่าตัดคลิปสั้นต้องใช้เวลานานทั้งวัน",
      "ความจริงคือเราตั้งระบบให้จบได้ในแค่ 30 วินาที",
      "ลองดูภาพรวมหน้าจอสตูดิโอที่ทีมใช้ทุกวัน",
      "สรุป 3 ขั้นตอนตั้งค่าครั้งเดียวแล้วใช้ซ้ำได้ตลอด",
      "กดเซฟคลิปนี้ไว้ลองทำตามกันได้เลยครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "E2",
    category: "educational",
    description: "Personal finance — timeframe + rule-of-thumb + currency",
    beats: makeTimedBeats([
      "อยากเก็บเงินให้อยู่ต้องเริ่มจากการแยกบัญชีให้ชัด",
      "กฎเหล็กของการออมคือแบ่งเก็บก่อนใช้เสมอ",
      "เริ่มจัดระบบรายจ่ายง่ายๆ ภายใน 7 วันก็เห็นความต่าง",
      "หลายคนที่ทำตามมีเงินเก็บเพิ่มกว่า 10,000 บาทในไม่กี่เดือน",
      "ลองเริ่มจากเดือนนี้ดูนะครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "E3",
    category: "educational",
    description: "Health & habit building — daily minutes + months + percentage",
    beats: makeTimedBeats([
      "ตื่นมาแล้วรู้สึกเพลียทั้งที่นอนครบทั้งคืนใช่ไหมครับ",
      "ลองเดินรับแสงแดดตอนเช้าแค่วันละ 10 นาที",
      "ทำต่อเนื่องให้ครบ 3 เดือนร่างกายจะปรับนาฬิกาชีวิตใหม่",
      "คุณภาพการนอนหลับดีขึ้นกว่า 50 เปอร์เซ็นต์อย่างชัดเจน",
      "แชร์ให้คนที่นอนหลับยากดูคลิปนี้ด้วยนะครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "E4",
    category: "educational",
    description: "Creator algorithm — common mistake + views + 3 things",
    beats: makeTimedBeats([
      "ลงคลิปทุกวันแต่ทำไมยอดคนดูยังนิ่งอยู่กับที่",
      "ข้อผิดพลาดที่เจอบ่อยคือเปิดคลิปช้าเกินไปในสามวิแรก",
      "ปรับแค่จุดนี้คลิปธรรมดาก็ทำยอดทะลุ 10,000 วิวได้ไม่ยาก",
      "เช็ก 3 สิ่งที่ควรตรวจก่อนกดโพสต์ทุกครั้ง",
      "คอมเมนต์บอกกันหน่อยว่าช่องคุณติดปัญหาข้อไหน",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },

  // Product / Sales / Review (4)
  {
    id: "P1",
    category: "product",
    description: "Skincare review — rating stars + people scale + 7 days",
    beats: makeTimedBeats([
      "เซรั่มตัวนี้คนพูดถึงเยอะมากจนต้องลองซื้อมาใช้เอง",
      "คะแนนรีวิวบนแอปสูงถึง 4.9 ดาวจากผู้ใช้จริงกว่า 100 คน",
      "เนื้อสัมผัสบางเบาซึมไวไม่เหนียวเหนอะหนะเลย",
      "ลองใช้ต่อเนื่องภายใน 7 วันผิวดูชุ่มชื้นขึ้นชัดเจน",
      "ใครเคยใช้แล้วมาเล่าความรู้สึกใต้คลิปหน่อยครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "P2",
    category: "product",
    description: "Coffee machine review — score fraction + before/after",
    beats: makeTimedBeats([
      "สายกาแฟที่ต้องรีบออกจากบ้านทุกเช้าต้องดูเครื่องนี้",
      "จากเดิมที่ต้องรอคิวร้านกาแฟ กลายเป็นชงเองเสร็จทันใจในบ้าน",
      "ฟองนมนุ่มและกลิ่นหอมชัดเหมือนร้านคาเฟ่ประจำเลย",
      "ให้คะแนนความคุ้มค่ารอบนี้ไปเลย 9.5/10 แบบไม่หัก",
      "พิกัดของอยู่ในตะกร้าหน้าโปรไฟล์นะครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "P3",
    category: "product",
    description: "Course & consulting — secret formula + 5 years + percent",
    beats: makeTimedBeats([
      "ทำร้านออนไลน์มานานแต่ยิงโฆษณาทีไรก็ขาดทุนทุกที",
      "สูตรลับที่แบรนด์ใหญ่ใช้คือวัดคอนเทนต์ก่อนอัดงบเสมอ",
      "นี่คือบทเรียนจากประสบการณ์จริงตลอด 5 ปีในวงการ",
      "ช่วยลดค่าโฆษณาที่เสียเปล่าได้กว่า 40 เปอร์เซ็นต์",
      "ทักแชตขอเช็กลิสต์ฉบับเต็มได้เลยครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "P4",
    category: "product",
    description: "Cafe & food review — soft taste review without hard numbers",
    beats: makeTimedBeats([
      "พาทุกคนมาลองร้านก๋วยเตี๋ยวเรือลับในซอยเล็กๆ แถวอารีย์",
      "น้ำซุปเคี่ยวจนเข้มข้นหอมเครื่องเทศแบบไม่ต้องปรุงเพิ่ม",
      "เนื้อตุ๋นนุ่มละลายในปากกินคู่กากหมูเจียวกรอบๆ ฟินมาก",
      "บรรยากาศร้านโปร่งสบายเหมาะกับแวะมากินมื้อเที่ยง",
      "ใครผ่านมาแถวนี้แนะนำให้แวะลองชิมดูครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },

  // Tips / Listicles / Myth-vs-Fact / Before-After (4)
  {
    id: "T1",
    category: "tips",
    description: "Short-form hooks — 5 items + before-after transformation",
    beats: makeTimedBeats([
      "ทำไมคลิปที่เราตั้งใจถ่ายถึงโดนคนเลื่อนผ่านเร็วมาก",
      "5 อย่างที่ทำให้คนดูไม่หยุดฟังตั้งแต่ประโยคแรก",
      "ก่อนหน้านี้ช่องแทบไม่มีคนทัก ตอนนี้ลูกค้าทักเข้ามาทุกวัน",
      "ลองปรับจังหวะภาพและข้อความเปิดให้กระชับขึ้นดูครับ",
      "กดติดตามไว้เดี๋ยวมาแชร์ตัวอย่างสคริปต์ต่อครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "T2",
    category: "tips",
    description: "Freelance positioning — myth-vs-fact + before-after (motion only, no digits)",
    beats: makeTimedBeats([
      "ฟรีแลนซ์มือใหม่มักกังวลว่าต้องตั้งราคาถูกที่สุดถึงจะได้งาน",
      "ความจริงคือลูกค้ายอมจ่ายแพงกว่าเพื่อความสบายใจและงานที่ตรงเวลา",
      "จากรับงานแก้ไม่รู้จบ กลายเป็นมีลูกค้าประจำที่ไว้ใจเราทุกเดือน",
      "ลองสื่อสารกระบวนการทำงานให้ชัดตั้งแต่ก่อนเริ่มโปรเจกต์",
      "เป็นกำลังใจให้เพื่อนฟรีแลนซ์ทุกคนนะครับ",
    ]),
    expectMotion: true,
    expectStatCard: false,
  },
  {
    id: "T3",
    category: "tips",
    description: "Morning productivity — duration + multiplier",
    beats: makeTimedBeats([
      "อยากทำงานเสร็จไวขึ้นโดยไม่ต้องอดนอนลองวิธีนี้ดูครับ",
      "แค่ 20 นาทีแรกของวันให้ปิดแจ้งเตือนแล้วเขียนงานสำคัญที่สุดก่อน",
      "โฟกัสจะนิ่งขึ้นและทำงานเสร็จเร็วขึ้นกว่าเดิมถึง 2 เท่า",
      "พอชิ้นใหญ่เสร็จก่อนเที่ยงช่วงบ่ายก็จะเบาลงมากเลยครับ",
      "พรุ่งนี้เช้าลองเอาไปใช้ดูแล้วมาบอกผลกันนะ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "T4",
    category: "tips",
    description: "Gentle creator mindset — soft advice, no stats/lists/contrasts",
    beats: makeTimedBeats([
      "วันไหนที่รู้สึกหมดแรงในการทำคอนเทนต์อย่าเพิ่งโทษตัวเองนะ",
      "พักสายตาออกไปเดินเล่นสูดอากาศข้างนอกสักพักก่อนก็ได้",
      "บางทีไอเดียดีๆ มักโผล่มาในจังหวะที่เราไม่ได้กดดันตัวเอง",
      "ค่อยๆ ลงมือทำทีละนิดในจังหวะที่พอดีกับชีวิตของเรา",
      "ส่งกำลังใจให้คนทำคอนเทนต์ทุกคนวันนี้ครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },

  // Storytelling / Vlog (3)
  {
    id: "S1",
    category: "storytelling",
    description: "Founder story with 5-year milestone & before/after",
    beats: makeTimedBeats([
      "ย้อนกลับไปตอนเปิดร้านเบเกอรี่แรกๆ มีแค่เตาอบตัวเดียวในครัวบ้าน",
      "ลองผิดลองถูกปรับสูตรขนมปังมาอย่างต่อเนื่องกว่า 5 ปี",
      "จากร้านเล็กๆ ในซอยเงียบ กลายเป็นมีลูกค้ามารอต่อคิวทุกเช้า",
      "ทุกก้าวที่เหนื่อยในวันนั้นกลายเป็นประสบการณ์ที่มีค่าที่สุด",
      "ขอบคุณทุกคนที่แวะมาอุดหนุนกันเสมอนะครับ",
    ]),
    expectMotion: true,
    expectStatCard: true,
  },
  {
    id: "S2",
    category: "storytelling",
    description: "Travel vlog — pure atmospheric narration (no triggers expected)",
    beats: makeTimedBeats([
      "เช้านี้เราออกเดินทางขึ้นดอยไปรับลมหนาวที่เชียงใหม่กันครับ",
      "หมอกบางๆ ลอยคลอเคลียยอดไม้ริมระเบียงสวยมากเลย",
      "นั่งจิบโกโก้อุ่นๆ ฟังเสียงนกร้องเงียบสงบดีจริงๆ",
      "ช่วงบ่ายแวะเดินเล่นตลาดชุมชนหาของกินพื้นเมืองอร่อยๆ",
      "ทริปนี้ชาร์จพลังกลับมาเต็มเปี่ยมเลยครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },
  {
    id: "S3",
    category: "storytelling",
    description: "Daily diary with calendar dates, clock times, and small people count (no triggers)",
    beats: makeTimedBeats([
      "บันทึกวันธรรมดาวันที่ 15 มกราคมที่อากาศเย็นกำลังดี",
      "ตื่นนอนตอน 8 โมงเช้าแล้วออกไปวิ่งเบาๆ กับเพื่อน 2 คน",
      "ปี 2569 นี้ตั้งใจว่าจะใช้ชีวิตให้ช้าลงและดูแลใจตัวเองมากขึ้น",
      "ตอนบ่าย 3 โมงแวะอ่านหนังสือเงียบๆ ในร้านประจำ",
      "จบวันอย่างเรียบง่ายและสบายใจมากเลยครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },

  // Pure Narrative / Emotional Control Scripts (5 — strict 0 false positives!)
  {
    id: "C1",
    category: "control-narrative",
    description: "Rainy morning nostalgia with clock time + 2 friends",
    beats: makeTimedBeats([
      "เช้าวันหนึ่งท่ามกลางสายฝนโปรยปรายในเมืองเล็กๆ",
      "เธอตื่นนอนตอน 7 โมงเช้าแล้วเดินไปร้านกาแฟกับเพื่อน 2 คน",
      "กลิ่นกาแฟอุ่นๆ ลอยคลุ้งไปทั่วห้องไม้เก่าหลังนั้น",
      "เรื่องราวความทรงจำดีๆ ที่ไม่มีวันลืมเลือน",
      "ขอบคุณทุกคนที่รับชมจนจบคลิปนะครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },
  {
    id: "C2",
    category: "control-narrative",
    description: "Emotional family dinner reflection",
    beats: makeTimedBeats([
      "โตขึ้นเรื่อยๆ ถึงเพิ่งเข้าใจว่ามื้อเย็นกับครอบครัวมีค่าแค่ไหน",
      "กับข้าวธรรมดาบนโต๊ะไม้เดิมกลับอร่อยกว่าทุกมื้อที่เคยกิน",
      "เสียงหัวเราะของแม่ในครัวทำให้ความเหนื่อยทั้งสัปดาห์หายไปหมด",
      "อย่าลืมหาเวลากลับไปกอดคนที่บ้านบ่อยๆ นะครับ",
      "คิดถึงบ้านจังเลยวันนี้",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },
  {
    id: "C3",
    category: "control-narrative",
    description: "Seaside sunset monologue with bare single digit",
    beats: makeTimedBeats([
      "แสงสีส้มยามเย็นค่อยๆ ลาลับขอบทะเลอย่างเงียบสงบ",
      "มี 3 เรื่องที่อยากเก็บไว้ในใจเวลาที่โลกหมุนเร็วเกินไป",
      "เสียงคลื่นกระทบฝั่งเบาๆ เหมือนช่วยปลอบใจเราในวันที่อ่อนล้า",
      "ปล่อยวางความกังวลไว้กับสายลมแล้วหายใจเข้าลึกๆ",
      "พรุ่งนี้ค่อยเริ่มต้นใหม่ด้วยรอยยิ้มนะครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },
  {
    id: "C4",
    category: "control-narrative",
    description: "Biographical timeline with Buddhist/Gregorian years, dates, episodes, and clock times",
    beats: makeTimedBeats([
      "เรื่องราวทั้งหมดเริ่มต้นขึ้นตั้งแต่ พ.ศ. 2568 ในเมืองเก่าริมแม่น้ำ",
      "บันทึกฉบับนี้ถูกเขียนไว้เมื่อวันที่ 12 ธันวาคม ค.ศ. 2026",
      "เราเจอกันอีกครั้งตอนเวลา 18:00 น. หน้าสถานีรถไฟเดิม",
      "ติดตามบรรยากาศการเดินทางต่อได้ในตอนที่ 2 เร็วๆ นี้ครับ",
      "ขอให้ทุกคนมีความสุขในทุกการเดินทาง",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },
  {
    id: "C5",
    category: "control-narrative",
    description: "Spelled-out Thai numbers and English quiet narrative",
    beats: makeTimedBeats([
      "Just relax by the wooden box and enjoy the warm sunlight",
      "บรรยากาศเงียบสงบในสวนหลังบ้านช่วงสายของวันหยุด",
      "เธอเล่าว่าช่วงนั้นงานเดินหน้าไปได้หลายชั่วโมงโดยไม่รู้ตัว",
      "ความสุขเล็กๆ ที่ไม่ต้องรีบร้อนแข่งกับใครเลย",
      "ขอบคุณที่อยู่ฟังกันจนจบนะครับ",
    ]),
    expectMotion: false,
    expectStatCard: false,
  },
];

const weights: AutoMixWeights = { video: 3, photo: 2, ai: 1 };

console.log("\n[1] Corpus Adoption & Precision Audit (20 Realistic Thai Creator Scripts)");
{
  const eligibleScripts = CREATOR_CORPUS.filter((s) => s.category !== "control-narrative");
  const controlScripts = CREATOR_CORPUS.filter((s) => s.category === "control-narrative");

  check(
    "corpus has >= 15 eligible creator scripts and 5 pure narrative control scripts",
    eligibleScripts.length >= 15 && controlScripts.length === 5,
    `eligible=${eligibleScripts.length} control=${controlScripts.length}`,
  );

  let eligibleWithMotion = 0;
  let eligibleWithStatCard = 0;
  let eligibleWithEither = 0;
  let controlMotionFalsePositives = 0;
  let controlStatFalsePositives = 0;

  for (const script of CREATOR_CORPUS) {
    const texts = script.beats.map((b) => b.text);
    const startsMs = script.beats.map((b) => b.startMs);
    const endsMs = script.beats.map((b) => b.endMs);

    // Simulate Smart Viral Polish defaults: 3s opening HeadlineHook active on clips >= 8s
    const hookEndMs = 3_000;
    const motionIndices = planAutoMixMotionBeatIndices(script.beats, {
      maxMotionBeats: 2,
      headlineHookEndMs: hookEndMs,
    });
    const semanticPlan = planSemanticAutoMixSources(script.beats.length, weights, texts, {
      allowMotionBeats: true,
      maxMotionBeats: 2,
      windowStartsMs: startsMs,
      windowEndsMs: endsMs,
      headlineHookEndMs: hookEndMs,
    });
    const motionSlots = semanticPlan
      .map((src, idx) => (src === "motion" ? idx : -1))
      .filter((idx) => idx >= 0);

    const statCards = planStatCardsForCaptions(script.beats, {
      enabled: true,
      headlineHookEndMs: hookEndMs,
    });

    // Hard visual discipline invariants on EVERY script
    assert.ok(motionIndices.length <= 2, `${script.id}: motionIndices exceeds cap 2`);
    assert.ok(motionSlots.length <= 2, `${script.id}: semantic motionSlots exceeds cap 2`);
    for (let i = 1; i < motionIndices.length; i++) {
      assert.ok(
        Math.abs(motionIndices[i]! - motionIndices[i - 1]!) > 1,
        `${script.id}: adjacent motionIndices ${JSON.stringify(motionIndices)}`,
      );
    }
    for (let i = 1; i < motionSlots.length; i++) {
      assert.ok(
        Math.abs(motionSlots[i]! - motionSlots[i - 1]!) > 1,
        `${script.id}: adjacent semantic motionSlots ${JSON.stringify(motionSlots)}`,
      );
    }
    for (const idx of motionSlots) {
      assert.ok(
        script.beats[idx]!.startMs >= hookEndMs,
        `${script.id}: motion beat idx=${idx} collided with HeadlineHook window`,
      );
    }
    for (const card of statCards) {
      assert.ok(
        card.startMs >= hookEndMs,
        `${script.id}: stat card ${card.valueText} collided with HeadlineHook window`,
      );
    }

    const hasMotion = motionSlots.length > 0;
    const hasStat = statCards.length > 0;

    if (script.expectMotion !== undefined) {
      assert.equal(
        hasMotion,
        script.expectMotion,
        `${script.id} (${script.description}): expected motion=${script.expectMotion}, got slots=${JSON.stringify(motionSlots)}`,
      );
    }
    if (script.expectStatCard !== undefined) {
      assert.equal(
        hasStat,
        script.expectStatCard,
        `${script.id} (${script.description}): expected statCard=${script.expectStatCard}, got cards=${JSON.stringify(statCards.map((c) => c.valueText))}`,
      );
    }

    if (script.category === "control-narrative") {
      if (hasMotion) controlMotionFalsePositives++;
      if (hasStat) controlStatFalsePositives++;
    } else {
      if (hasMotion) eligibleWithMotion++;
      if (hasStat) eligibleWithStatCard++;
      if (hasMotion || hasStat) eligibleWithEither++;
    }
  }

  const motionRate = eligibleWithMotion / eligibleScripts.length;
  const statRate = eligibleWithStatCard / eligibleScripts.length;
  const combinedRate = eligibleWithEither / eligibleScripts.length;

  console.log(
    `  → Eligible corpus rates: Motion=${eligibleWithMotion}/${eligibleScripts.length} (${(motionRate * 100).toFixed(1)}%), StatCards=${eligibleWithStatCard}/${eligibleScripts.length} (${(statRate * 100).toFixed(1)}%), Combined=${eligibleWithEither}/${eligibleScripts.length} (${(combinedRate * 100).toFixed(1)}%)`,
  );

  check(
    "eligible Thai creator scripts achieve >= 40% Motion B-Roll adoption",
    motionRate >= 0.4,
    `motionRate=${(motionRate * 100).toFixed(1)}%`,
  );
  check(
    "eligible Thai creator scripts achieve >= 40% Stat Card adoption",
    statRate >= 0.4,
    `statRate=${(statRate * 100).toFixed(1)}%`,
  );
  check(
    "pure narrative / emotional / date-only control scripts produce 0 Motion B-Roll false positives",
    controlMotionFalsePositives === 0,
    `falsePositives=${controlMotionFalsePositives}`,
  );
  check(
    "pure narrative / emotional / date-only control scripts produce 0 Stat Card false positives",
    controlStatFalsePositives === 0,
    `falsePositives=${controlStatFalsePositives}`,
  );
}

console.log("\n[2] Granular Thai Creator Pattern Precision & Date/Digit Guards");
{
  // Stat card extraction accepts clean Thai creator metrics and normalizes cleanly
  const validStatSamples: Array<[string, string]> = [
    ["ทำเสร็จภายใน 7 วันเท่านั้น", "7วัน"],
    ["แค่ 30 วินาทีก็เข้าใจทันที", "30วินาที"],
    ["ใช้เวลาวันละ 10 นาที", "10นาที"],
    ["เก็บออมต่อเนื่อง 3 เดือน", "3เดือน"],
    ["ประสบการณ์ทำงานกว่า 5 ปี", "5ปี"],
    ["รีวิวจากลูกค้าจริงกว่า 100 คน", "100คน"],
    ["คลิปนี้ทำยอดได้ 10,000 วิว", "10,000วิว"],
    ["ได้คะแนนรีวิวสูงถึง 4.9 ดาว", "4.9ดาว"],
    ["สรุปคะแนนความคุ้มค่า 9.5/10", "9.5/10"],
    ["ประหยัดเวลาได้ 50 เปอร์เซ็นต์เต็มๆ", "50%"],
    ["ยอดวิวพุ่งแตะ 1.5M ภายในสัปดาห์เดียว", "1.5M"],
    ["วันที่ 15 นี้ยอดขายพุ่งขึ้น 180% ทันที", "180%"],
    ["3 สิ่งที่ควรรู้ก่อนเริ่มลงทุน", "3สิ่ง"],
    ["5 อย่างที่ทำให้คลิปไม่ติดฟีด", "5อย่าง"],
  ];

  for (const [text, expectedValue] of validStatSamples) {
    const res = extractStatCalloutFromText(text);
    check(
      `extractStatCalloutFromText("${text}") -> "${expectedValue}"`,
      res?.valueText === expectedValue,
      `got ${JSON.stringify(res)}`,
    );
  }

  // Stat card extraction rejects stray dates, years, clock times, ordinals, and small people counts
  const rejectedStatSamples = [
    "เหตุการณ์สำคัญในปี 2569 ของวงการครีเอเตอร์",
    "บทเรียนการตลาด ค.ศ. 2026 ที่เปลี่ยนไป",
    "พบกันวันที่ 15 มกราคมที่งานเปิดตัว",
    "ตื่นนอนตอน 7 โมงเช้าแล้วออกไปเดินเล่น",
    "เจอกันเวลา 18:00 น. หน้าสถานีรถไฟ",
    "เดินไปร้านกาแฟกับเพื่อน 2 คนอย่างสบายใจ",
    "มี 3 เรื่องที่อยากแชร์ให้ทุกคนรู้",
    "ดูต่อในตอนที่ 12 คืนนี้ได้เลยครับ",
    "บ้านเลขที่ 45 อยู่ในซอยเงียบสงบ",
    "บันทึกวันที่ 15/03/2026 ในสมุดโน้ต",
  ];
  for (const text of rejectedStatSamples) {
    const res = extractStatCalloutFromText(text);
    check(
      `extractStatCalloutFromText rejects noise: "${text}"`,
      res === null,
      `unexpectedly extracted ${JSON.stringify(res)}`,
    );
  }
}

console.log("\n[3] HeadlineHook Collision Guard, Paid AI Preservation & Eligibility Policy");
{
  // HeadlineHook collision guard: beat 0 has a 300% stat inside [0, 3000ms), must be skipped
  const openingStatBeats: CorpusBeat[] = [
    { startMs: 0, endMs: 2_500, text: "ยอดขายพุ่ง 300% ตั้งแต่ต้นคลิป" },
    { startMs: 2_500, endMs: 5_000, text: "ความจริงคือคนดูตัดสินใจเร็วมาก" },
    { startMs: 5_000, endMs: 8_000, text: "บรรยากาศสตูดิโอทำงานยามเช้า" },
    { startMs: 8_000, endMs: 11_000, text: "สรุป 3 สิ่งที่ช่วยลดต้นทุน 15,000 บาท" },
  ];
  const noOverlap3s = planAutoMixMotionBeatIndices(openingStatBeats, {
    maxMotionBeats: 2,
    headlineHookEndMs: 3_000,
  });
  check(
    "headlineHookEndMs=3000 excludes beat 0 (0ms) and beat 1 (2500ms), picks only [3]",
    JSON.stringify(noOverlap3s) === JSON.stringify([3]),
    `got ${JSON.stringify(noOverlap3s)}`,
  );

  const avoidOpeningDefault2s = planAutoMixMotionBeatIndices(openingStatBeats, {
    maxMotionBeats: 2,
    avoidOpeningHook: true,
  });
  check(
    "avoidOpeningHook=true excludes 0–2s beat 0 and picks spaced beats [1, 3]",
    JSON.stringify(avoidOpeningDefault2s) === JSON.stringify([1, 3]),
    `got ${JSON.stringify(avoidOpeningDefault2s)}`,
  );

  // Paid AI slot preservation even when AI slot itself has currency ("บาท") salience
  const bahtTexts = [
    "เปิดคลิปแนะนำหัวข้อวันนี้",
    "เปรียบเหมือนกับดักจิตวิทยาที่ทำให้เสียเงิน 15,000 บาทในตลาดนัดกรุงเทพ",
    "กำลังเดินและพิมพ์งานบนโต๊ะทำงาน",
    "เห็นผลชัดเจนภายใน 7 วัน",
    "บรรยากาศร้านกาแฟยามบ่าย",
    "กฎเหล็กที่ครีเอเตอร์ต้องรู้",
  ];
  const basePlan = planSemanticAutoMixSources(6, weights, bahtTexts);
  const motionPlan = planSemanticAutoMixSources(6, weights, bahtTexts, {
    allowMotionBeats: true,
    maxMotionBeats: 2,
    avoidOpeningHook: true,
  });
  const baseAiIndices = basePlan.flatMap((s, i) => (s === "ai" ? [i] : []));
  const motionAiIndices = motionPlan.flatMap((s, i) => (s === "ai" ? [i] : []));
  const motionIndicesPicked = motionPlan.flatMap((s, i) => (s === "motion" ? [i] : []));
  check(
    "paid 'ai' slot index is 100% preserved while free salient slots upgrade to 'motion'",
    JSON.stringify(baseAiIndices) === JSON.stringify(motionAiIndices)
      && motionIndicesPicked.length === 2
      && motionIndicesPicked.every((i) => !baseAiIndices.includes(i)),
    `base=${basePlan.join(",")} motion=${motionPlan.join(",")}`,
  );

  // Eligibility policy: default ON for AutoMix, strictly OFF for external / opt-out / upload-only / motionTheme
  check(
    "shouldEnableAutoMixMotionBeats defaults true for eligible AutoMix",
    shouldEnableAutoMixMotionBeats({ stockSource: "auto-mix" }) === true
      && shouldEnableAutoMixMotionBeats({ brollSource: "automix" }) === true,
  );
  check(
    "shouldEnableAutoMixMotionBeats respects explicit opt-out allowMotionBeats=false",
    shouldEnableAutoMixMotionBeats({ stockSource: "auto-mix", allowMotionBeats: false }) === false,
  );
  check(
    "shouldEnableAutoMixMotionBeats NEVER forces Motion B-Roll on external / none / upload-only / motionTheme",
    shouldEnableAutoMixMotionBeats({ stockSource: "auto-mix", brollSource: "external" }) === false
      && shouldEnableAutoMixMotionBeats({ stockSource: "none" }) === false
      && shouldEnableAutoMixMotionBeats({ brollSource: "external" }) === false
      && shouldEnableAutoMixMotionBeats({ stockSource: "auto-mix", userUploadedOnly: true }) === false
      && shouldEnableAutoMixMotionBeats({ stockSource: "auto-mix", hasExplicitMotionTheme: true }) === false
      && shouldEnableAutoMixMotionBeats({ stockSource: "both" }) === false
      && shouldEnableAutoMixMotionBeats({ stockSource: "kie-image" }) === false,
  );
  check(
    "env rollback flags disable AutoMix Motion defaults cleanly",
    isAutoMixMotionDefaultsEnabled({ NEXT_PUBLIC_SMART_VIRAL_DEFAULTS: "0" }) === false
      && isAutoMixMotionDefaultsEnabled({ SMART_VIRAL_MOTION_BEATS: "0" }) === false
      && isAutoMixMotionDefaultsEnabled({}) === true
      && shouldEnableAutoMixMotionBeats({ stockSource: "auto-mix", smartDefaultsEnabled: false }) === false,
  );
}

console.log("\n[4] Fast-B-Roll Compositor Routing & Multi-Window Motion Metadata Preservation");
{
  const plainNarrativeConfig: ShortVideoConfig = {
    bgVideos: [
      { src: "/api/stocks/clip-1.mp4", start: 0, end: 4, provider: "pexels" },
      { src: "/api/stocks/clip-2.mp4", start: 4, end: 8, provider: "pixabay" },
      { src: "/api/stocks/clip-3.mp4", start: 8, end: 12, provider: "pexels" },
    ],
    keywordPopups: [],
    voiceFile: "/api/voices/v1.m4a",
    durationInFrames: 360,
  };
  const plainElig = checkFastBrollRenderEligibility(plainNarrativeConfig, {});
  check(
    "non-qualifying AutoMix clip (0 motion beats) stays eligible for Fast FFmpeg B-Roll compositor",
    plainElig.eligible === true,
    JSON.stringify(plainElig),
  );

  const motionBeat1 = planMotionSceneForWindow({
    themeId: "hyperframe-kinetic",
    windowIndex: 1,
    totalWindows: 5,
    spokenText: "เห็นผลในแค่ 30 วินาที",
  });
  const motionBeat2 = planMotionSceneForWindow({
    themeId: "hyperframe-kinetic",
    windowIndex: 3,
    totalWindows: 5,
    spokenText: "ลดต้นทุน 15,000 บาททันที",
  });
  const motionConfig: ShortVideoConfig = {
    bgVideos: [
      { src: "/api/stocks/clip-1.mp4", start: 0, end: 3.5, provider: "pexels" },
      {
        src: buildMotionBrollUri(motionBeat1.templateId),
        start: 3.5,
        end: 7,
        provider: "motion",
        motionTemplate: motionBeat1,
      },
      { src: "/api/stocks/clip-2.mp4", start: 7, end: 10.5, provider: "pixabay" },
      {
        src: buildMotionBrollUri(motionBeat2.templateId),
        start: 10.5,
        end: 14,
        provider: "motion",
        motionTemplate: motionBeat2,
      },
    ],
    keywordPopups: [],
    voiceFile: "/api/voices/v1.m4a",
    durationInFrames: 420,
  };
  const motionElig = checkFastBrollRenderEligibility(motionConfig, {});
  check(
    "qualifying clip with MotionBrollScene cleanly routes away from FFmpeg fast-broll to Remotion",
    motionElig.eligible === false && motionElig.reason === "motion_broll_present",
    JSON.stringify(motionElig),
  );

  // Two windows sharing the exact same `motion://hyperframe.kinetic-stat` URI must keep distinct motionTemplate props!
  const sharedUri = buildMotionBrollUri("hyperframe.kinetic-stat");
  const segA: BrollVideo = {
    src: sharedUri,
    start: 3.5,
    end: 7,
    sourceIndex: 1,
    provider: "motion",
    motionTemplate: { ...motionBeat1, templateId: "hyperframe.kinetic-stat", title: "30 วินาที" },
  };
  const segB: BrollVideo = {
    src: sharedUri,
    start: 10.5,
    end: 14,
    sourceIndex: 3,
    provider: "motion",
    motionTemplate: { ...motionBeat2, templateId: "hyperframe.kinetic-stat", title: "15,000 บาท" },
  };
  const metaMap = new Map<string, Partial<BrollVideo>>([
    [sharedUri, { provider: "motion", motionTemplate: segB.motionTemplate }],
  ]);
  const stamped = withAssetMetadata([segA, segB], metaMap);
  check(
    "withAssetMetadata preserves distinct per-window motionTemplate when two motion beats share the same URI",
    stamped[0]?.motionTemplate?.title === "30 วินาที"
      && stamped[1]?.motionTemplate?.title === "15,000 บาท"
      && stamped[0]?.sourceIndex === 1
      && stamped[1]?.sourceIndex === 3,
    JSON.stringify(stamped.map((s) => ({ idx: s.sourceIndex, title: s.motionTemplate?.title }))),
  );
}

console.log("\n[5] Pipeline Call-Site Wiring Audit");
{
  const fetchStockSrc = readFileSync(
    path.join(process.cwd(), "src/app/api/videos/fetch-stock/route.ts"),
    "utf8",
  );
  check(
    "fetch-stock wires shouldEnableAutoMixMotionBeats, HeadlineHook avoidance, and MotionBrollScene synthesis",
    fetchStockSrc.includes("shouldEnableAutoMixMotionBeats(")
      && fetchStockSrc.includes("allowMotionBeats: true")
      && fetchStockSrc.includes("autoMixMotionSlots")
      && fetchStockSrc.includes("planMotionSceneForWindow("),
  );

  const generateConfigSrc = readFileSync(
    path.join(process.cwd(), "src/app/api/videos/generate-config/route.ts"),
    "utf8",
  );
  check(
    "generate-config propagates motionTemplate from stockVideos into bgVideos",
    generateConfigSrc.includes("sv.motionTemplate"),
  );

  const orchestratorSrc = readFileSync(
    path.join(process.cwd(), "src/lib/mcp/orchestrator.ts"),
    "utf8",
  );
  check(
    "orchestrator forwards allowMotionBeats and headlineHookEndMs to fetch-stock while guarding external source",
    orchestratorSrc.includes("allowMotionBeats")
      && orchestratorSrc.includes("headlineHookEndMs")
      && orchestratorSrc.includes("brollWindowStartsMs") === false, // sent via buildStockPayload
  );

  const orchestratorStepsSrc = readFileSync(
    path.join(process.cwd(), "src/lib/mcp/orchestrator-steps.ts"),
    "utf8",
  );
  check(
    "buildStockPayload forwards brollWindowStartsMs for window-accurate HeadlineHook avoidance",
    orchestratorStepsSrc.includes("brollWindowStartsMs"),
  );

  const quoteServerSrc = readFileSync(
    path.join(process.cwd(), "src/lib/mcp/video-quote.server.ts"),
    "utf8",
  );
  check(
    "video-quote.server enables smart Stat Cards default for eligible non-external MCP jobs while honoring overrides",
    quoteServerSrc.includes("isSmartViralDefaultsEnabled()")
      && quoteServerSrc.includes("smartStatCardDefault")
      && quoteServerSrc.includes("allowMotionBeats"),
  );
}

console.log(`\n✅ ALL ${passed} HERO-152 VIRAL POLISH MOTION & STAT CARD CHECKS PASSED`);
