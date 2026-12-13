import assert from "node:assert/strict";
import { shotPlan, shotFit, shotHint } from "../src/lib/stock-shot-plan";

const news = ["ภาพรวม", "ผู้สื่อข่าว", "แผนที่และเอกสาร", "ผลกระทบต่อชุมชน"];
const bulletin = shotPlan("clip-news-fast", news);
assert.deepEqual(bulletin, ["place","action","detail","outcome"]);
const review = shotPlan("clip-tiktok-affiliate-unboxing", ["เปิดกล่อง","เนื้อผ้า","ลองใส่","ใช้จริง"]);
assert.deepEqual(review, ["product","detail","action","outcome"]);
assert.deepEqual(shotPlan("clip-2d-chronicle-legend", ["เปิดเมือง","จารึก","กองเรือ","ปัจจุบัน"]), ["place","detail","action","outcome"]);
for (const style of ["clip-avatar-expert-bento","clip-faceless-doodle-explainer","unknown", null]) {
  assert.deepEqual(shotPlan(style, news), []);
}
assert.deepEqual(shotPlan("clip-news-fast", ["ข่าว"]), []);
assert.ok(shotFit("detail","close up newspaper texture") > shotFit("detail","wide aerial of town"));
assert.ok(shotFit("place","Bangkok street aerial") > shotFit("place","kitchen close-up"));
assert.equal(shotFit("detail","unrelated"),0);
assert.equal(shotHint(undefined),"");
assert.match(shotHint("action"),/subject and location/);
assert.deepEqual(shotPlan("clip-news-fast", ["ตลาด", "ภาพรวม", "ป้ายประกาศ", "ลงพื้นที่","ชุมชน"], [0,2,4]),["place",undefined,"detail",undefined,"outcome"]);
console.log("PASS shot roles, scene cues, sparse eligible slots, scarcity, theme bypass and relevance guard");
