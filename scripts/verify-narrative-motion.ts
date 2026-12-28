import assert from "node:assert/strict";
import { baseGraphemeCount } from "../src/lib/card-line-budget";
import { planAutoMixMotionBeatIndices, planSemanticAutoMixSources } from "../src/lib/automix-plan";
import { MOTION_THEME_IDS, normalizeMotionTemplateConfig, planMotionSceneForWindow } from "../src/lib/motion-broll-catalog";
import { clipDirection, directionForInsert } from "../src/lib/motion-direction";
import { narrativeMotionDirection } from "../src/lib/motion-narrative";
import { mixesPaint, readPaintMix } from "../src/lib/paint-mix";
import { placeStyleMotionCard } from "../src/lib/style-motion-card";
import { spokenClock } from "../src/lib/thai-clock";
import { boardStepArt } from "../src/remotion/board-step-art";
import { neutralTurn } from "../src/remotion/ClipMotionArt";
import { clipArtSubject, sceneSubject } from "../src/remotion/clip-art-subject";
import { paintMotionBrollCanvas } from "../src/remotion/MotionBrollScene";
import { stepPicture } from "../src/remotion/expert-steps";
import { withLookText } from "../src/lib/look";
import { motionQuantities, motionTextBoundaries } from "../src/lib/motion-text";
import { breakLines } from "../src/remotion/motion-lines";
import { paintStudyBento } from "../src/remotion/study-bento";
import { amountSaid } from "../src/remotion/amount-said";
import { rememberedPlan } from "../src/remotion/remembered-plan";
import { chatNoticeKind, chatPaidIn, chatSides, chatStars } from "../src/remotion/study-chat";
import { doodleMood, doodleProp, doodleScene, heldProp } from "../src/remotion/study-doodle";
import { clueKind, pressPicture } from "../src/remotion/study-paper-art";
import { shopScreen } from "../src/remotion/study-shop-screens";
import { createCanvas } from "@napi-rs/canvas";

const windowInput = { windowIndex: 1, totalWindows: 3, spokenText: "อีก 30 นาทีต่อมา เขาเดินกลับไปตามทางเดิม" };
const stories = [
  ["clip-thai-ghost", "เรื่อง ผี ในห้องพัก", "night"],
  ["clip-true-crime", "คดีคนหายที่ยังไขไม่ได้", "night"],
  ["clip-thai-history", "สมัยกรุงศรีอยุธยา", "archive"],
  ["clip-life-drama", "วันที่เขาสูญเสียแม่", "editorial"],
  ["dark-story", "คืนนั้นตอนตี ๓ มีเสียงเคาะประตู", "night"],
] as const;

for (const [styleSlug, text, direction] of stories) {
  assert.equal(narrativeMotionDirection(text), direction);
  const look = clipDirection({ styleSlug, palette: ["#123456", "#789ABC", "#FEDCBA"] });
  assert.equal(look?.direction, direction);
  const frozen = directionForInsert({ motionLook: look }, null, "", {});
  for (const themeId of MOTION_THEME_IDS) {
    const card = planMotionSceneForWindow({ ...windowInput, themeId, brandCi: frozen, keyword: "office presentation" });
    assert.equal(card.themeId, "paper-cutout-doc");
    assert.equal(card.brandCi?.direction, direction);
    assert.equal(card.brandCi?.backgroundColor, "#123456");
    assert.equal(card.subtitle, windowInput.spokenText);
    assert.equal(card.badgeText ?? card.boardStyle ?? card.headerText ?? card.leftText ?? card.rightText, undefined);
    assert.equal(normalizeMotionTemplateConfig(JSON.parse(JSON.stringify(card)))?.brandCi?.narrative, true);
  }
  const captions = [text, windowInput.spokenText, "เขาอยู่ที่นั่นมา 10 ปีแล้ว"];
  assert.deepEqual(planAutoMixMotionBeatIndices(captions.map(text => ({ text }))), []);
  const sources = planSemanticAutoMixSources(3, { video: 1, photo: 1, ai: 1 }, captions, { allowMotionBeats: true });
  assert.ok(!sources.includes("motion"));
  assert.equal(sources.filter(s => s === "ai").length, 1);
  const windows = captions.map((text, i) => ({ text, startMs: i * 4000, endMs: (i + 1) * 4000 }));
  const card = { templateId: "bento.glass-metrics", itemSlug: "clip-finance-clear", palette: null, version: "1.0.0" } as const;
  // A story card is a scene: with nothing to draw the footage stays.
  assert.equal(placeStyleMotionCard({ card, windows, headlineEndMs: 0 }), undefined, "words that name nothing to draw keep their footage");
  assert.equal(withLookText(undefined, () => placeStyleMotionCard({ card, windows, headlineEndMs: 0 }))?.["1"]?.itemSlug, card.itemSlug, "a clip without a look keeps the card it had");
  const seen = { night: "มีคนเปิดประตูบ้าน", archive: "เขาเปิดจดหมายที่เก็บไว้ในบ้าน", editorial: "รถไฟวิ่งออกจากสถานี" }[direction];
  const placed = placeStyleMotionCard({ card, windows: windows.map((window, i) => i === 1 ? { ...window, text: seen } : window), headlineEndMs: 0 });
  assert.equal(placed?.["1"]?.motionTemplate.brandCi?.direction, direction);
  const picked = placeStyleMotionCard({ card, windows, headlineEndMs: 0, explicitOverrides: {
    "1": { motionTemplate: { templateId: card.templateId, title: "ตั้งใจเลือกเอง" }, itemSlug: "motion-picked", version: card.version },
  } });
  assert.equal(picked?.["1"]?.motionTemplate.templateId, card.templateId);
  assert.equal(picked?.["1"]?.motionTemplate.title, "ตั้งใจเลือกเอง");
}

const plan = (spokenText: string) => planMotionSceneForWindow({ ...windowInput, themeId: "hyperframe-kinetic", spokenText });
assert.equal(plan("พ.ศ. ๒๕๖๙ เวลา 02:30 น.").badgeText, undefined);
assert.equal(plan("ใช้เวลา 30 นาที").badgeText, "30 นาที");
assert.equal(plan("ปี 2569 ยอดขายเพิ่ม 35%").templateId, "hyperframe.kinetic-stat");
assert.equal(plan("ปี 2569 ยอดขายเพิ่ม 35%").badgeText, "35%");
assert.equal(narrativeMotionDirection("เล่าเรื่องผีเสื้อในสวน"), undefined);
assert.equal(narrativeMotionDirection("สถิติคดีฆาตกรรมลดลง 15%"), undefined);
assert.equal(narrativeMotionDirection("ยอดขายสูงสุดเป็นประวัติการณ์ โต 35%"), undefined);
assert.equal(narrativeMotionDirection("ตำนานผีไทย"), "night");
assert.equal(narrativeMotionDirection("เวลา 03:00 น. มีเสียงฝีเท้าที่หน้าประตู"), "night");
assert.deepEqual(planAutoMixMotionBeatIndices([{ text: "ยอดขายเพิ่ม 35%" }]), [0]);
console.log("PASS narrative motion across themes, style cards, AutoMix, explicit picks and data controls");

// The picture on a card follows the words of its script.
const sum = (text: string, before: string[] = [], after: string[] = []) => {
  const mix = readPaintMix(text, before, after);
  return `${mix.parts.map(part => part.hue).join("+")}=${mix.result?.hue ?? (mix.open ? "?" : "")}`;
};
for (const [text, before, after, expected] of [
  ["แตะสีแดง แล้วผสมสีเหลือง จะได้สีส้ม", [], [], "red+yellow=orange"],
  ["สีแดงกับสีน้ำเงิน ผสมกันได้สีม่วง", [], [], "red+blue=purple"],
  ["ผสมสีแดงกับสีขาว", [], [], "red+white=pink"],
  ["สีม่วงได้จากสีแดงกับสีน้ำเงิน", [], [], "red+blue=purple"],
  ["ตักสีเหลือง ใส่สีฟ้า", [], ["คนจนเป็นสีเขียว"], "yellow+sky=?"],
  ["คนจนเป็นสีเขียว", ["ตักสีเหลือง ใส่สีฟ้า"], [], "yellow+sky=green"],
  // A paint put into a finished colour changes it. The finished colour itself is not another paint.
  ["แล้วเติมสีขาวผสมลงไป", ["ผสมสีแดงกับสีน้ำเงิน ได้สีม่วง"], ["จะได้สีม่วงอ่อน"], "red+blue+white=?"],
  ["แล้วเติมสีเหลืองผสมลงไป", ["ผสมสีแดงกับสีน้ำเงิน ได้สีม่วง"], [], "red+blue+yellow=brown"],
  ["ผสมสีเขียวกับสีแดงจะได้สีน้ำตาล", ["สีเหลืองผสมสีน้ำเงินได้สีเขียว"], [], "yellow+blue+red=brown"],
  ["ผสมสีเหลืองกับสีน้ำเงิน", ["วันนี้มาทำให้ได้สีเขียว"], [], "yellow+blue=green"],
] as const) assert.equal(sum(text, [...before], [...after]), expected, text);
assert.ok(mixesPaint("ผสมสีแดงกับสีเหลือง") && !mixesPaint("เสื้อสีแดงกับกางเกงสีดำ") && !mixesPaint("ใส่น้ำตาลกับครีมแล้วคน"));

for (const [text, hour, minute] of [
  ["ถึงสองทุ่ม", 20, 0], ["เปิดเก้าโมงเช้า", 9, 0], ["ปิดเที่ยงคืน", 0, 0], ["เริ่ม 18.30 น.", 18, 30],
] as const) {
  const clock = spokenClock(text);
  assert.deepEqual([clock?.hour, clock?.minute], [hour, minute], text);
}
for (const text of ["ลดเหลือ 199 บาท", "ใช้เวลาสองชั่วโมง", "มีสองทุ่งนา"]) assert.equal(spokenClock(text), null, text);

assert.equal(chatStars("ได้ 5 ดาว"), 5);
assert.equal(chatStars("ส่งของแล้ว"), 0);
assert.equal(new Set(["เงินเข้า 1,200 บาท", "ส่งของแล้ว", "ได้ 5 ดาว"].map(chatNoticeKind)).size, 3);
// A chat bubble changes sides only when the words show that someone else is talking.
const sides = (...texts: string[]) => chatSides(texts).map(right => (right ? "R" : "L")).join("");
assert.equal(sides("ใส่แล้วสวยค่ะ", "ผ้านุ่มมาก", "แนะนำเลย", "ขอบคุณนะคะ"), "LLLL");
assert.equal(sides("ใช้มา 7 วัน", "ผิวดีขึ้นจริง"), "LL");
assert.equal(sides("มีไซซ์ L ไหมคะ", "มีครับ", "ราคาเท่าไหร่", "390 บาทครับ", "งั้นเอาหนึ่งตัวค่ะ"), "LRLRL");
assert.equal(sides("ส่ง DHL ได้ไหม", "ได้เลย 2 วันถึง"), "LR");
assert.equal(sides("ของแตกมาค่ะ", "กล่องบุบด้วย", "ขอโทษนะครับ", "เดี๋ยวส่งใหม่ให้ครับ"), "LLRR");
assert.equal(sides("แอดมินตอบว่า ส่งพรุ่งนี้ค่ะ", "ลูกค้าถามต่อว่า กี่โมงคะ"), "RL", "the shop keeps its side when it speaks first");
assert.equal(sides("เดี๋ยวส่งเลขพัสดุให้", "วันเสาร์ลูกค้าส่งรูปมาบอกว่า ใส่พอดี"), "RL");
assert.equal(sides("ครูคะ", "หนูได้ทุนเรียนต่อแล้วค่ะ", "ปีก่อนหนูยังไม่ผ่านเลย"), "LLL", "calling somebody is no question the next message answers");
assert.equal(sides("แม่คะ", "ว่าไงลูก"), "LR", "the one who was called answers");
assert.equal(sides("ลูกค้า: ส่งวันไหน", "แอดมิน: ส่งพรุ่งนี้ค่ะ", "ลูกค้า: ขอบคุณค่ะ"), "LRL");
assert.equal(clueKind("กุญแจ"), "key");
assert.equal(clueKind("พยานปากสำคัญ"), null, "an unknown clue is tagged, not drawn as something else");
assert.equal(doodleProp("เข้านอนเร็วขึ้น"), "clock");
assert.equal(doodleProp("ความสุขของการให้"), null);
assert.deepEqual(["ขายไม่ได้เลย", "ยิ้มได้ทั้งวัน", "ยิ้มไม่ออก", "ไม่ค่อยสนุก", "ไม่เหนื่อยแล้ว", "เดินผ่านหน้าร้าน"].map(doodleMood),
  ["sad", "happy", "sad", "sad", "happy", null]);

// A picture is drawn only for a word that means that thing: a wrong picture is worse than the neutral one.
const pictures: Record<string, string[]> = {
  none: [
    "แสงเดินทางไกลขึ้นสีฟ้าหายไปเหลือแต่สีส้มกับสีแดง", "เสียงเดินทางในน้ำเร็วกว่าในอากาศ", "เราสามารถทำได้ทุกคน", "ความปรารถนาดีของแม่",
    "คุณสามารถเริ่มได้วันนี้", "ทำแบบนี้แน่นอนว่าได้ผล", "บทบาทของพ่อแม่ยุคใหม่", "สุดยอดเทคนิคจำแม่น", "ปีนขึ้นยอดเขาตอนเช้ามืด",
    "ตื่นเต้นมากกับโปรเจกต์นี้", "ระบบขับถ่ายดีขึ้นใน 7 วัน", "ตรวจสอบให้แน่ใจก่อนกดยืนยัน", "ทดสอบแล้วใช้ได้จริง", "สอบถามเพิ่มเติมได้เลย",
    "ลูกทำการบ้านไม่เสร็จ", "การตลาดยุคใหม่ต้องเล่าเรื่อง", "ส่วนแบ่งตลาดหุ้นวันนี้", "สีน้ำเงินกับสีเหลืองกลายเป็นเขียว", "กางเกงขายาวกับขาสั้น",
    "ท้องฟ้าเปลี่ยนสีได้ยังไง", "ช้างตัวใหญ่ที่สุดในโลก", "ภาชนะแบบไหนเข้าไมโครเวฟได้", "อาหารเสริมจำเป็นไหม", "หลอดอาหารอักเสบ",
    "กล่องเสียงของเราอยู่ตรงไหน", "แอปเปิ้ลวันละลูก", "โทรทัศน์เครื่องแรกของโลก", "โดนต้มจนหมดตัว", "ซุปเปอร์ฮีโร่ในชีวิตจริง", "เดดไลน์พรุ่งนี้แล้ว",
    "ค่าคอมมิชชั่นเดือนนี้", "คอมเมนต์มาบอกกันหน่อย", "ร้องเรียนเรื่องเสียงดัง", "คนถนัดซ้ายคิดต่างยังไง", "เวลาเราเครียดร่างกายจะเป็นยังไง",
    "ร่างกายซ่อมตัวเองอัตโนมัติ", "ระบบย่อยอาหารทำงานหนัก", "ระบบภูมิคุ้มกันอ่อนแอ", "ความสุขของการให้", "ขนส่งออกซิเจนไปทั่วร่างกาย",
    "รถไฟสายแรกของไทย", "จักรวาลกว้างใหญ่แค่ไหน", "มดคุยกันด้วยกลิ่น", "จดจ่อกับสิ่งเดียวให้นานพอ", "จดจำชื่อคนได้แม่น", "จำใบหน้าคนไม่ได้",
    "หัวใจเต้นวันละแสนครั้ง", "กินวิตามินซีตอนไหนดี", "แก้วน้ำใบนี้เก็บเย็นได้", "เขียนคิ้วให้ปังในสามสเต็ป", "ทำไมน้ำทะเลถึงเค็ม",
    "โลกหมุนรอบตัวเองทุกวัน", "ถ่ายทอดความรู้ให้รุ่นน้อง", "แม่บ้านยุคใหม่ต้องรู้", "ชาวบ้านช่วยกันสร้างฝาย", "นั่งรถไฟฟ้าไปทำงาน",
    "รถเมล์สาย 8 มาช้า", "กระสอบทรายกันน้ำท่วม",
  ],
  clock: [
    "เลือดเดินทางรอบตัวในหนึ่งนาที", "เวลาไปไหน ทำไมยังไม่เสร็จ", "ตื่นตีห้าทุกวัน", "เสียเวลาไปกับเรื่องไม่เป็นเรื่อง",
  ],
  book: [
    "ทักษะที่โรงเรียนไม่เคยสอน", "อ่านหนังสือวันละสิบหน้า",
  ],
  car: [
    "เวลาฝนตกรถจะติด", "แต่ก่อนล้างรถเองครึ่งวัน", "ขับรถไปทำงานทุกวัน", "ซื้อรถคันแรกต้องรู้อะไร",
  ],
  cash: [
    "ตัวถูกกินไฟเดือนละ 900 บาท", "หลังใช้รู้ทุกบาทว่าไปไหน", "ทำไมออมก่อนถึงรวยกว่า สมมติเก็บเดือนละ 1,000", "เงินเดือนหมดตั้งแต่กลางเดือน",
    "ขายของออนไลน์วันแรก",
  ],
  phone: [
    "มือถือของคุณรู้ทุกอย่าง", "ตอบแชทลูกค้าไม่ทัน", "ทักไลน์มาได้เลย",
  ],
  notebook: [
    "เมื่อก่อนจดมือ", "ก่อนใช้แอปจดบัญชีด้วยสมุดเงินหายเดือนละสามพัน",
  ],
  mic: [
    "ตอนนี้อัดเสียง", "พอดแคสต์ตอนแรกของเรา",
  ],
  house: [
    "เช่าบ้านเดือนละ 12,000", "กับผ่อนบ้านเดือนละ 15,500", "กลับบ้านไปหาแม่",
  ],
  bowl: [
    "กินข้าวเช้าทุกวัน", "เย็นนี้กินอะไรดี",
  ],
  cup: [
    "กาแฟแก้วแรกของวัน",
  ],
  parcel: [
    "แพ็คของส่งลูกค้าทั้งคืน",
  ],
  bag: [
    "เดินตลาดนัดวันหยุด",
  ],
  camera: [
    "ถ่ายคลิปด้วยมือถือเครื่องเดียว",
  ],
  laptop: [
    "เขียนโค้ดไม่เป็นก็ทำเว็บได้", "ใช้ AI ช่วยคิดคอนเทนต์", "คอมพังตอนงานจะเสร็จ",
  ],
};
for (const [kind, texts] of Object.entries(pictures))
  for (const text of texts) assert.equal(doodleProp(text) ?? "none", kind, text);
assert.equal(doodleProp("แล้วนัดรถ Flash มารับ"), "van", "a parcel is not picked up by a private car");
assert.equal(doodleProp("รอรถมารับของหน้าบ้าน"), "van");
// The drawn hero points at the sky, a star or an eye when the words name one, and at nothing wrong otherwise.
for (const [text, kind] of [
  ["ถ้าตกลงไปในหลุมดำ", "hole"], ["ดาวเสาร์มีวงแหวนกี่ชั้น", "planet"], ["ทำไมฟ้าถึงเป็นสีฟ้า", "sky"], ["แสงแดดมีเจ็ดสี", "sun"],
  ["ท้องฟ้าสีส้มตอนเย็น", "sunset"], ["ตาเรามองเห็นสีได้ล้านสี", "eye"], ["เริ่มช้าสิบปีจะเหลือแค่ครึ่งเดียว", "half"], ["เริ่มออมตั้งแต่อายุ 25", "piggy"],
  ["ครีมกันแดดต้องทาทุกวัน", null], ["นางงามจักรวาลปีนี้", null], ["แดดเดียวทอดกรอบ", null], ["ผ่าครึ่งแล้วทอด", null], ["ลูกตาลเชื่อม", null],
  ["ทำไมดวงจันทร์ถึงตามเรามา", "moon"], ["เจอกันวันจันทร์นะ", null], ["นาที อากาศหนาวติดลบ 60 องศา", null], ["พัก 5 นาที", "clock"],
] as const) {
  assert.equal(doodleProp(text, true), kind, text);
  if (kind && kind !== "clock") assert.ok(!["moon", "hole", "planet", "sky", "sun", "sunset", "eye", "half", "piggy"].includes(doodleProp(text) ?? ""), `${text}: only on the page of its own`);
  withLookText(undefined, () => assert.equal(doodleProp(text, true), doodleProp(text), `${text}: a clip from before looks were numbered`));
}
assert.equal(doodleScene(["ถ้าตกลงไปในหลุมดำ", "ร่างกายจะยืดออก"]), "hole", "the next phrases still happen there");
assert.equal(doodleScene(["แสงแดดมีเจ็ดสี"]), null);
// The pictures of the case file added for the new look stay out of older clips.
for (const [text, kind] of [["เบาะแสที่ 1 หน้าต่างเปิดอยู่", "window"], ["มีขนนกสีดำตกบนพื้น", "feather"], ["โทรแจ้ง 1441 ทันที", "call"]] as const) {
  assert.equal(clueKind(text), kind, text);
  withLookText(undefined, () => assert.notEqual(clueKind(text), kind, `${text}: a clip from before looks were numbered`));
}

// A price somebody asks about is no money: only what came in rains coins.
for (const [text, paid] of [
  ["คุณแพรโอนมัดจำแล้ว 500 บาท", true], ["ยอดโอนเข้า 2,490 บาท", true], ["เงินเข้า 1,200 บาท", true], ["ลูกค้าจ่ายแล้ว 350 บาท", true],
  ["คุณต้นถามราคาทำสี 1,800 บาท", false], ["ค่าส่ง 40 บาท", false], ["ยังไม่โอนมัดจำ 500 บาท", false], ["รอโอน 990 บาท", false], ["โอนคืนลูกค้า 300 บาท", false],
  ["อย่าโอนเงินก่อนเห็นของ", false], ["ถูกหลอกให้โอน 20,000 บาท", false], ["ยอดขายตก 15%", false], ["กำไรลดลงครึ่งหนึ่ง", false], ["ตกลงค่ะ โอนแล้ว 700", true],
] as const) assert.equal(chatPaidIn(text), paid, text);
assert.equal(chatNoticeKind("คุณต้นถามราคาทำสี 1,800 บาท"), "chat");
withLookText(undefined, () => assert.equal(chatNoticeKind("คุณต้นถามราคาทำสี 1,800 บาท"), "money"));

// The place named last of three phrases is no picture for the two before it.
assert.equal(clipArtSubject("archive", "ถ่ายรูปพระในรากไม้ อย่ายืนค้ำหัวพระนะคะ พักกินข้าวริมแม่น้ำ"), null);
assert.equal(clipArtSubject("archive", "ชาวบ้านล่องเรือออกไป แม่น้ำสายนั้นเงียบมาก ไม่มีใครกลับมา"), "river");
assert.equal(clipArtSubject("archive", "ร้อยปีก่อน ริมแม่น้ำสายหนึ่ง"), "river");
assert.ok(!sceneSubject("product", "รถคันนี้วิ่งมาแล้ว 80,000 กิโล"), "a distance is not weighed on a scale");
assert.equal(sceneSubject("product", "ซื้อหมู 3 กิโล"), "scale");

// An amount waits for the voice; one at the start of its phrase does not.
assert.equal(amountSaid("8 บาทต่อซอง", 0, 2, 6), 2);
{
  const text = "บะหมี่กึ่งสำเร็จรูปขอขึ้นราคาเป็นซองละ 8 บาท", said = amountSaid(text, text.indexOf("8"), 0, 3.2);
  assert.ok(said > 1.8 && said < 3.2, String(said));
  assert.ok(amountSaid(text, text.indexOf("8"), 0, 30) < 5, "a pause after the phrase is no part of it");
}

// A plan is made once for the same inputs, and again for another caption list.
{
  let made = 0;
  const captions = [{ text: "ก" }], plan = (list: unknown) => rememberedPlan("verify", [list, 30], () => ({ made: ++made }));
  assert.equal(plan(captions), plan(captions));
  assert.notEqual(plan(captions), plan([...captions]));
  assert.equal(made, 2);
}

// Money in the arms says it was earned.
for (const [text, kind] of [["ล้างรถ 150 บาท", "car"], ["จ่ายเดือนละ 900 บาท", null], ["ขายได้วันละ 900 บาท", "cash"], ["เก็บเงินได้เดือนละสามพันบาท", "cash"]] as const)
  assert.equal(heldProp(text), kind, text);
// A step gets a picture only where its word starts, and only when it can mean nothing else.
for (const [text, kind] of [
  ["คุณภาพชีวิตแย่", undefined], ["ทำใจให้สงบ", undefined], ["แผนกอื่นได้มากกว่า", undefined], ["วางไว้ข้างบน", undefined], ["ย้ายระบบขึ้นคลาวด์", undefined],
  ["ทดลองใช้ก่อน", "try"], ["วางแผนก่อนเริ่ม", "plan"], ["ตรวจสอบอีกครั้ง", "check"],
] as const) assert.equal(stepPicture(text), kind, text);
// Watching eyes only for being watched, anger and suspicion.
for (const [text, kind] of [
  ["ค่ารถไฟฟ้า BTS ปรับขึ้น", "train"], ["ไข่ไก่ขึ้นแผงละ 6 บาท", "eggs"], ["น้ำมันขึ้นลิตรละ 50 สตางค์", "coins"],
  ["ศาลนัดอ่านคำพิพากษา", "papers"], ["ตำรวจจับตาชายคนหนึ่ง", "eyes"], ["มีคนแอบมองอยู่", "eyes"],
] as const) assert.equal(pressPicture(text), kind, text);
// Words without a picture take turns between three neutral ones.
const plain = ["ข้อแรก", "ข้อสอง", "ข้อสอง ", "อีกข้อหนึ่ง", "ข้อสุดท้าย", "แล้วก็จบ"];
const turns = plain.map(text => neutralTurn(text, plain));
assert.ok(turns.every((turn, i) => turn !== turns[i - 1]) && new Set(turns).size === 3, String(turns));

// The same traps in the other picture lists, and in the mood of the drawn figure.
for (const text of ["ท้องฟ้าเปลี่ยนสีได้ยังไง", "ช้างตัวใหญ่ที่สุดในโลก", "กินข้าวเช้าทุกวัน", "ภาชนะแบบไหนเข้าไมโครเวฟได้", "แสงเดินทางไกลขึ้นสีฟ้าหายไป"])
  assert.equal(doodleMood(text), null, text);
for (const text of ["แสงเดินทางไกลขึ้น", "เราสามารถทำได้ทุกคน", "บทบาทของพ่อแม่", "ปีนขึ้นยอดเขา", "ระบบขับถ่ายดีขึ้น", "ลูกทำการบ้านไม่เสร็จ"]) {
  assert.equal(clueKind(text), null, text);
  assert.ok(!boardStepArt(text), text);
  assert.ok(!shopScreen(text), text);
  assert.equal(chatNoticeKind(text), "bell", text);
  for (const direction of ["archive", "editorial", "wellness"] as const) assert.ok(!sceneSubject(direction, text), text);
}

for (const text of ["เมื่อก่อนต้องนั่งตอบแชตลูกค้าเองทุกคืน", "ห้องสมุดเปิดดึก", "ผสมสีน้ำเงินกับสีเหลือง", "ใช้ TikTok ขายของออนไลน์"]) {
  const lines = breakLines(text, line => [...line].length * 20, { width: 210, height: 600, max: 54 })?.lines ?? [];
  assert.equal(lines.join("").replace(/\s/gu, ""), text.replace(/\s/gu, ""), text);
  assert.ok(lines.every(line => !/^[\u0E31\u0E33-\u0E3A\u0E45-\u0E4E]/u.test(line)), text);
  for (const word of ["แชต", "ลูกค้า", "ห้องสมุด", "น้ำเงิน", "TikTok"])
    if (text.includes(word)) assert.ok(lines.some(line => line.includes(word)), `${word} is cut: ${lines.join("|")}`);
}

// A line ends where a phrase ends. "หน้าสกปรกหมอ | ขอแนะนำ" would say that the doctor is dirty.
for (const [text, ...expected] of [
  ["สิวขึ้นซ้ำที่เดิมไม่ใช่เพราะหน้าสกปรกหมอขอแนะนำสามข้อ", "สิวขึ้นซ้ำที่เดิม", "ไม่ใช่เพราะหน้าสกปรก", "หมอขอแนะนำสามข้อ"],
  ["แอปจดบัญชีด้วยสมุดเงินหายเดือนละสามพัน", "แอปจดบัญชีด้วยสมุด", "เงินหาย", "เดือนละสามพัน"],
  ["ลูกค้าถามราคาแล้วหายไปเลย", "ลูกค้าถามราคา", "แล้วหายไปเลย"],
  ["ก่อนล็อกบ้าน เก็บกุญแจเข้ากระเป๋า", "ก่อนล็อกบ้าน", "เก็บกุญแจ", "เข้ากระเป๋า"],
] as const) {
  assert.deepEqual(breakLines(text, line => baseGraphemeCount(line) * 24, { width: 300, height: 260, max: 54 })?.lines, expected);
}
for (const [text, inside] of [
  ["หน้าสกปรกหมอขอแนะนำสามข้อ", "หมอขอแนะนำ"], ["บริษัทเสียเวลากับงานเอกสาร", "เสียเวลา"], ["ปีนี้ร้านเราขายกล้วยทอดไปแล้ว", "ไปแล้ว"],
  ["ลูกค้ามาถึงแล้วได้นั่งทันที", "มาถึงแล้ว"], ["เก็บเงินได้เดือนละสามพันบาท", "เดือนละสามพันบาท"],
] as const) {
  const at = text.indexOf(inside);
  assert.ok(motionTextBoundaries(text).every((edge) => edge <= at || edge >= at + inside.length), `${inside} stays whole`);
}
// A year and a floor count nothing.
assert.deepEqual(motionQuantities("เปิดปี 2475 คนต่อแถว 300 คน ถึงชั้น 13 คืนนั้น").map(([found]) => found), ["300 คน"]);

// A line without a fitting picture says so, and the caller keeps the footage.
for (const [direction, text, subject] of [
  ["editorial", "อย่าลืมพกร่ม", "umbrella"], ["editorial", "เก็บกุญแจเข้ากระเป๋า", "key-bag"],
  ["editorial", "ปิดไฟทุกห้อง", "house-lights"], ["product", "ล็อกประตูบ้าน", "door-lock"],
  ["editorial", "เดินกลับจากตลาด", "market"], ["editorial", "ตลาดน้ำยามเช้า", "market"],
  ["editorial", "ตลาดหุ้นวันนี้", null], ["editorial", "คนหายไปจากตลาดแรงงาน", null],
  ["editorial", "แป้งบางแค่ไหน", null], ["editorial", "ถึงลานกว้าง", null], ["editorial", "เริ่มเป็นตอนไหน", null],
  // Hills and a moon are a picture of hills or of the night, not of any other sentence.
  ["archive", "ข่าวลงหนังสือพิมพ์ทุกฉบับ", null], ["archive", "ราคา 2 ล้านบาท ฟรีค่าโอน", null], ["archive", "ได้คืนเงินทุกบาท", null], ["archive", "ขอบคุณน้ำใจทุกคน", null],
  ["archive", "ห้องนอนใหญ่สองห้อง", null], ["archive", "เต่าเข้าเส้นชัยไปแล้ว", null], ["night", "เขาเดินไปเก็บเงิน", null],
  ["archive", "กองทัพข้ามภูเขา", "hills"], ["archive", "น้ำหลากเข้าท่วมเมือง", "river"], ["archive", "ชาวนาหนีเข้าหมู่บ้าน", "house"],
  ["night", "คืนนั้นเงียบมาก", "moon"], ["night", "ตอนตีสาม", "moon"], ["night", "มีคนเคาะประตู", "house"],
  ["editorial", "คนในบ้านล็อกอินไม่ได้", null], ["editorial", "ไม่ต้องพกร่ม", null], ["editorial", "หยิบร่มหรือหมวก", null],
] as const) assert.equal(clipArtSubject(direction, text), subject, text);

/** Texts on a card at one moment, with the place each is painted at. */
function painted(templateId: string, props: Record<string, unknown>, seconds: number, total: number) {
  const canvas = createCanvas(540, 960), ctx = canvas.getContext("2d");
  const texts: { text: string; x: number; y: number; size: number }[] = [];
  ctx.fillText = (text, x, y) => {
    const m = ctx.getTransform();
    if (ctx.globalAlpha > .5) texts.push({ text, x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f, size: Math.hypot(m.a, m.b) * parseFloat(ctx.font.match(/([\d.]+)px/)?.[1] ?? "0") });
  };
  const spokenText = [props.title, props.leftText, props.rightText, ...((props.items as string[]) ?? [])].filter(Boolean).join(" ");
  const base = planMotionSceneForWindow({ ...windowInput, themeId: "paper-cutout-doc", templateId: templateId as never, spokenText });
  const config = { ...base, catalogSample: {}, props: { copySource: "script", subtitle: spokenText, backgroundVariant: base.props?.backgroundVariant, ...props } } as typeof base;
  paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, config, seconds / total, { look: 2, durationMs: total * 1000 });
  return texts;
}
// The phone in a shop card never spells out what the lines above it already say.
for (const items of [["ขายของในไบโอ", "เริ่มจากลิงก์เดียว"], ["Put one link in your bio", "start today"], ["แปะลิงก์ในโปรไฟล์ร้าน", "ลูกค้ากดดูสินค้า"]]) {
  const canvas = createCanvas(540, 960), ctx = canvas.getContext("2d"), words: string[] = [];
  ctx.fillText = (text) => { words.push(text); };
  const config = { templateId: "bento.pricing-verdict", brandCi: { study: "shop" }, props: { items, listStyle: "lines", copySource: "script", revealAtMs: [0, 1900] } };
  for (const p of [.1, .5, .9]) paintStudyBento(ctx as unknown as CanvasRenderingContext2D, config as never, p, true, 3800);
  assert.deepEqual(words, [], items.join(" "));
}
const key = (text: string) => text.replace(/[^\p{L}\p{M}\p{N}]/gu, "");
for (const [templateId, props, order] of [
  ["paper.headline-highlighter", { title: "ข่าวด่วน", items: ["รถไฟฟ้าหยุดวิ่ง", "ถึงเที่ยงคืน"] }, ["ข่าวด่วน", "รถไฟฟ้าหยุดวิ่ง", "เที่ยงคืน"]],
  ["paper.evidence-dossier", { title: "ใครกินเค้ก", items: ["รอยเท้าแมว", "จานเปล่า"] }, ["ใครกินเค้ก", "รอยเท้าแมว", "จานเปล่า"]],
  ["chat.notification-stack", { items: ["ออเดอร์ใหม่", "แพ็กของแล้ว", "ถึงมือลูกค้า"] }, ["ออเดอร์ใหม่", "แพ็กของแล้ว", "ถึงมือลูกค้า"]],
  ["chat.dm-conversation", { items: ["มีของไหมคะ", "มีค่ะ พร้อมส่ง", "เอาสองชิ้นค่ะ"] }, ["มีของไหมคะ", "มีค่ะ พร้อมส่ง", "เอาสองชิ้นค่ะ"]],
  ["doodle.before-after-split", { leftText: "เดินไปทำงาน", rightText: "ปั่นจักรยานไป" }, ["เดินไปทำงาน", "ปั่นจักรยานไป"]],
] as const) {
  const total = 6, revealAtMs = order.map((_, i) => i * 1500);
  const at = (seconds: number) => painted(templateId, { ...props, revealAtMs }, seconds, total);
  const copy = (seconds: number) => at(seconds).map(row => key(row.text)).join("");
  for (const [i, text] of order.entries()) {
    assert.ok(copy(total - .8).includes(key(text)), `${templateId} misses ${text}: ${copy(total - .8)}`);
    if (i) assert.ok(!copy(revealAtMs[i] / 1000 - .4).includes(key(text)), `${templateId} shows ${text} before it is said`);
    if (i) assert.ok(copy(revealAtMs[i] / 1000 + .2).includes(key(text)), `${templateId} is late with ${text}`);
  }
  // The finished card holds still long enough to be read.
  const held = at(total - .8), end = at(total - .04);
  assert.equal(held.length, end.length, templateId);
  held.forEach((row, i) => assert.ok(row.text === end[i].text && Math.hypot(row.x - end[i].x, row.y - end[i].y) < 4, `${templateId} still moves ${row.text}`));
}
// The first card uses the screen while it is alone, and the old side steps back for the new one.
const sizeOf = (templateId: string, props: Record<string, unknown>, text: string, seconds: number) =>
  Math.max(0, ...painted(templateId, props, seconds, 5).filter(row => key(text).includes(key(row.text)) && key(row.text)).map(row => row.size));
for (const [templateId, items] of [
  ["chat.notification-stack", ["มีออเดอร์ใหม่", "แพ็กของแล้ว", "ถึงมือลูกค้า"]],
  ["chat.notification-stack", ["ค่าคอมเข้า 2,300 บาท", "ปิดยอดวันนี้"]],
] as const) {
  const props = { items, revealAtMs: items.map((_, i) => i * 1700) };
  assert.ok(sizeOf(templateId, props, items[0], 1) > 1.1 * sizeOf(templateId, props, items[0], 4.8), `${templateId}: ${items[0]} opens small`);
}
// A chat only moves up, and no message changes its size before the last one comes.
for (const items of [
  ["ของถึงแล้วค่ะ", "ขอบคุณนะคะ"], ["สวัสดีค่ะ", "สนใจคอร์สนี้ค่ะ", "เริ่มเมื่อไหร่คะ"],
  ["โอนเงินแล้วนะคะ", "รบกวนเช็กให้หน่อย", "ได้รับแล้วค่ะ", "ขอบคุณมากค่ะ"],
  ["พัสดุมาแล้ว", "แพ็กมาดีมาก", "ไม่มีบุบเลย", "ส่งไวด้วย", "ไว้สั่งอีกค่ะ"],
]) {
  const step = 1300, total = items.length * step / 1000 + 1.5, props = { items, revealAtMs: items.map((_, i) => i * step) };
  let before: { y: number; size: number } | undefined;
  for (let t = .6; t < (items.length - 1) * step / 1000 - .2; t += 1 / 30) {
    const row = painted("chat.dm-conversation", props, t, total).find(line => key(items[0]).startsWith(key(line.text)) && key(line.text));
    assert.ok(row, `${items[0]} is gone at ${t}`);
    if (before) {
      assert.ok(row.y < before.y + .5, `${items.length} messages: the chat falls back at ${t.toFixed(2)}s`);
      assert.ok(Math.abs(row.size - before.size) < .05, `${items.length} messages: the first one changes size at ${t.toFixed(2)}s`);
    }
    before = row;
  }
}
// The coin carries the currency that is spoken of, and baht when none is named.
for (const [text, sign] of [["ยอดเข้า 850 บาท", "B"], ["เงินเข้าแล้ว", "B"], ["รายได้ 40 ดอลลาร์", "$"], ["รายได้ 1,200 เยน", "¥"]])
  assert.ok(painted("chat.notification-stack", { items: [text, "ปิดยอดวันนี้"], revealAtMs: [0, 2000] }, 1.2, 5).some(row => row.text === sign), `${text} without ${sign}`);
for (const [leftText, rightText, title] of [["เมื่อก่อนเดินไปทำงาน", "ตอนนี้ปั่นจักรยาน"], ["ซักมือทุกวัน", "ใช้เครื่องซัก"], ["พูดไม่ได้", "พูดคล่อง", "สามเดือนผ่านไป"]]) {
  const props = { leftText, rightText, ...(title ? { title, revealAtMs: [0, 900, 2200] } : { revealAtMs: [0, 2200] }) };
  const before = sizeOf("doodle.before-after-split", props, leftText, 1.5), after = sizeOf("doodle.before-after-split", props, leftText, 4.8);
  assert.ok(after < .9 * before && after < sizeOf("doodle.before-after-split", props, rightText, 4.8), `${leftText} stays as loud as ${rightText}`);
}
// A question about time gets busier near its end, never wordier.
for (const title of ["งานค้างเยอะ ทำไมทำไม่ทัน", "เวลาหายไปไหน ทำไมยังไม่เสร็จ", "ทำไมแมวชอบกล่อง"]) {
  const words = painted("doodle.hook-character", { title, revealAtMs: [0] }, 4.6, 5).map(row => key(row.text)).join("");
  assert.equal(words, key(title), title);
}
// The pencil rings the last clue after it is shown, in time for a still picture, or not at all.
for (const [items, last, total, rings] of [
  [["รอยเท้า", "กุญแจ", "รูปถ่าย"], 3.6, 5.2, true], [["รอยเท้า", "กุญแจ"], 2, 5, true], [["รอยเท้า", "กุญแจ"], 2.6, 3.6, false],
] as const) {
  const red = (seconds: number) => {
    const canvas = createCanvas(540, 960), revealAtMs = [0, ...items.map((_, i) => 1000 * (last - (items.length - 1 - i) * .9))];
    const base = planMotionSceneForWindow({ ...windowInput, themeId: "paper-cutout-doc", templateId: "paper.evidence-dossier", spokenText: items.join(" ") });
    paintMotionBrollCanvas(canvas as unknown as HTMLCanvasElement, { ...base, catalogSample: {}, props: { copySource: "script", subtitle: items.join(" "), title: "ปริศนา", items: [...items], revealAtMs } } as typeof base, seconds / total, { look: 2, durationMs: total * 1000 });
    const { data } = canvas.getContext("2d").getImageData(0, 0, 540, 960);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] > 170 && data[i + 1] < 75 && data[i + 2] < 75) count++;
    return count;
  };
  const shown = red(last + .02), held = red(total - .8), end = red(total - .04);
  assert.equal(held - shown > 900, rings, `${items.length} clues: ${shown} then ${held}`);
  assert.ok(Math.abs(end - held) < 250, `${items.length} clues still draw at the end: ${held} then ${end}`);
}
console.log("PASS script cards: colours, clocks, clues, props, whole words, spoken order and a still ending");
