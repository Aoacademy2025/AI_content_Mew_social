import assert from "node:assert/strict";
import { inferCulturalBrollContext } from "../src/lib/broll-preferences";
import { compareStockShots, sceneDirection, stockSceneFit, VERTICAL_FOCUS } from "../src/lib/broll-scene-direction";
import { buildHeroImagePrompt } from "../src/lib/hero-image-scene-brief";
import { buildKieImagePrompt } from "../src/lib/kie-image-prompt";

const script = "เรื่องผีสมัยสุโขทัย";
const locale = inferCulturalBrollContext({ script }).locale;
assert.equal(locale, "thailand");
const horror = sceneDirection({ script, locale });
assert.deepEqual(horror, { genre: "horror", thaiSetting: true });
assert.equal(sceneDirection({ script: "เรื่องผีเสื้อในสวน" }).genre, null);
assert.equal(sceneDirection({ script, locale, region: "european" }).thaiSetting, false);
assert.equal(sceneDirection({ script, styleSlug: "clip-news-fast" }).genre, null);
assert.equal(sceneDirection({ script: "คืนนั้นตอนตีสาม มีเสียงเคาะประตู" }).genre, "horror");
assert.equal(sceneDirection({ script: "เรื่องราวก่อนเสียกรุง" }).genre, "history");
const history = sceneDirection({ script, moodId: "thai-history", locale });
assert.equal(history.genre, "history");
assert.equal(sceneDirection({ script: "", styleSlug: "clip-2d-chronicle-legend" }).genre, "history");

const terms = { domainLabel: "general", positive: [], avoid: [], fallbackQueries: [], direction: horror };
const pool = ["Smiling office team in Bangkok", "Dark abandoned house in Sukhothai", "Quiet house"];
const ranked = pool.map((title, index) => ({ index, ...stockSceneFit(title, "house", script, terms) }));
assert.deepEqual(ranked.slice().sort((a,b) => compareStockShots(a,b,0)).map(r => r.index), [1,2,0]);
assert.equal(ranked.slice().sort((a,b) => compareStockShots(a,b,2))[0].index, 2);
assert.equal(stockSceneFit("", "dark abandoned house", script, terms).score, 0);
assert.equal(stockSceneFit("empty office", "corridor", "ที่สำนักงาน", terms).conflict, false);
assert.equal(stockSceneFit("happy office team", "corridor", "ที่สำนักงาน", terms).conflict, true);
assert.equal(stockSceneFit("Tokyo street", "street", script, terms).conflict, true);
assert.equal(stockSceneFit("Tokyo street", "street", "เมื่อถึงโตเกียว", terms).conflict, false);
const archive = { ...terms, direction: history };
assert.equal(stockSceneFit("Bangkok traffic at night", "city", "ยุคโบราณ", archive).conflict, true);
assert.equal(stockSceneFit("Bangkok traffic at night", "city", "ปัจจุบัน", archive).conflict, false);
assert.equal(stockSceneFit("ancient stone tablet", "inscription", "จารึก", archive).conflict, false);

// Broad searches and shared pools are common when only a few stock queries
// are available. The Thai line distinguishes scenes within the same topic.
const neutral = { ...terms, direction: undefined };
// A stock model may prefer the right action with the wrong banknotes.
const cash = ["US dollar banknotes in a jar", "Thai baht banknotes in a jar"];
const sortedCash = (caption: string) => cash.map((title, index) => ({
  index, ...stockSceneFit(title, "savings", caption, neutral),
})).sort((a, b) => compareStockShots(a, b, 0));
assert.equal(sortedCash("ออมเงินวันละ 50 บาท")[0].index, 1);
assert.equal(sortedCash("เก็บธนบัตรไทยไว้ในขวด")[0].index, 1);
assert.equal(sortedCash("แลกดอลลาร์เป็นเงินบาท")[0].index, 0);
assert.equal(sortedCash("เริ่มออมเงินวันนี้")[0].index, 0);
assert.equal(stockSceneFit("USD and THB", "savings", "เงินบาท", neutral).conflict, false);
assert.equal(stockSceneFit("Paper money", "savings", "เงินบาท", neutral).conflict, false);
assert.equal(stockSceneFit("USD bills", "savings", "ออมเงินทีละน้อย", terms).conflict, false);
for (const [caption, subject, alternative] of [
  ["คืนนั้นมีเสียงเคาะ ประตู", "old wooden door", "old wooden chair"],
  ["กองเรือสำเภาออกจากท่า", "historic sailing ship", "historic palace"],
  ["ไฟในห้องเซิร์ฟ เวอร์", "data center", "customer service"],
  ["หยิบโทรศัพท์ขึ้นมา", "hands on smartphone", "hands on laptop"],
  ["แกะกล่องพัสดุ", "unboxing package", "office high rise"],
  ["หยอดเหรียญใส่กระปุกออมสิน", "gold coins", "gold necklace"],
  ["ไปออกกำลังกายในสวนสาธารณะตอนเช้า", "วิ่ง,สวนสาธารณะ,ออกกำลังกาย", "ดื่มน้ำ,ตอนเช้า"],
]) {
  const fit = (title: string) => stockSceneFit(title, "detail", caption, neutral);
  assert.ok(fit(subject).score > fit(alternative).score, caption);
  assert.equal(fit("").score, 0);
}
const thaiTag = (title: string) => stockSceneFit(title, "detail", "ห้องประชุมทีมงาน", neutral).score;
assert.equal(thaiTag("ประชุม,ประชุม,ห้องประชุม"), thaiTag("ประชุม"));
assert.equal(thaiTag("teamwork,ทีมงาน,ทีมงาน"), thaiTag("ทีมงาน"));
assert.equal(thaiTag("meeting meeting"), thaiTag("meeting"));
assert.equal(stockSceneFit("servers", "detail", "พรุ่งนี้", neutral).score, 0);
assert.equal(stockSceneFit("old wooden door", "detail", "กาแฟ", neutral).score, 0);
assert.equal(stockSceneFit("smartphone near a sailing ship", "detail", "กองเรือสำเภา", archive).conflict, true);

const hero = buildHeroImagePrompt({
  sceneIndex: 1, subject: "a stone inscription", setting: "Sukhothai", narrativeBeat: script,
  action: "light falls across the stone", camera: "close detail", lighting: "late afternoon",
  palette: "sandstone", includesInterface: false, visualMode: "macro-process",
}, { direction: history });
assert.ok(hero.includes(VERTICAL_FOCUS));
assert.match(hero, /period-accurate/);
assert.match(hero, /Shot scale: close detail/);
assert.doesNotMatch(hero, /[ก-๙]/);
const creative = buildKieImagePrompt("old wooden house (บ้านไม้)", {
  direction: horror, creativeBrollSceneIndex: 1, region: "no-people",
});
assert.ok(creative.includes(VERTICAL_FOCUS));
assert.match(creative, /restrained suspense/);
assert.doesNotMatch(creative, /[ก-๙]|\(\)|hand movement|people shown|subtitle|blank/i);
const object = buildKieImagePrompt("stone inscription", { terms: { ...archive, positive: ["office team", "market stall"] } });
assert.doesNotMatch(object, /office team|market stall/);
console.log("PASS stock evidence, model preference, era exceptions, Thai context and AI framing");
