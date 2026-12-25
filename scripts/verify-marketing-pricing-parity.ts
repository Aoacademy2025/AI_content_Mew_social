import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalPlanCapabilities, corePlanFacts, supplementalPlanFeatures } from "../src/lib/marketing-plan-facts";
import { PLAN_CONFIG_DEFAULTS } from "../src/lib/plan-config";
import { limitsForPlan, minutesPerMonthForPlan } from "../src/lib/plan-limits";
import { marketingPriceBlock } from "../src/lib/pricing-display";
import { PLANS } from "../src/lib/stripe";

assert.equal(Number(PLAN_CONFIG_DEFAULTS.pro_price), PLANS.PRO.thb, "public Pro fallback price matches checkout");
assert.equal(Number(PLAN_CONFIG_DEFAULTS.business_price), PLANS.BUSINESS.thb, "public Business fallback price matches checkout");

for (const [tier, plan] of [["free", "FREE"], ["pro", "PRO"], ["business", "BUSINESS"]] as const) {
  // With MINUTE_QUOTA on, only minutes are metered: the clip-count cap is not checked
  // (src/app/api/videos/jobs/route.ts). A clip costs at least one minute, so N minutes
  // is about N clips. Naming limitsForPlan().clips here would promise a limit nobody has.
  const minutes = minutesPerMonthForPlan(plan);
  const facts = corePlanFacts(tier, true).join(" | ");
  assert.ok(
    facts.includes(`${minutes} นาทีสร้างคลิปต่อ 30 วัน (ราว ${minutes} คลิป)`),
    `${tier} states the metered minutes and about how many clips they make: ${facts}`,
  );
  assert.doesNotMatch(facts, /สูงสุด \d+ คลิป/u, `${tier} names no clip cap while minutes are the limit`);

  const legacyFacts = corePlanFacts(tier, false).join(" | ");
  assert.ok(
    legacyFacts.includes(`สูงสุด ${limitsForPlan(plan).clips} คลิป/30 วัน`),
    `${tier} exposes the clip cap where clips are the limit`,
  );
}

// The same wrong cap was written by hand in these texts.
for (const [name, value] of Object.entries(PLAN_CONFIG_DEFAULTS)) {
  assert.doesNotMatch(value, /สูงสุด \d+ คลิป/u, `${name} names no clip cap`);
}
// What the page knows and does is in `usePricing`, shared by both looks.
const pricingClient = readFileSync("src/app/(dashboard)/pricing/pricing-client.tsx", "utf8")
  + ["use-pricing.ts", "pricing-page.tsx", "pay-dialog.tsx", "plan-facts.ts"].map((name) => readFileSync("src/components/prices/" + name, "utf8")).join("");
assert.doesNotMatch(pricingClient, /นาที\/เดือน \(สูงสุด \d+ คลิป\)/u, "signed-in pricing names no clip cap beside the minutes");
const saleDemo = readFileSync("src/components/marketing/sale-v3/editor-demo.tsx", "utf8");
assert.ok(saleDemo.includes(`12/${minutesPerMonthForPlan("PRO")} นาที`), "the demo quota counts minutes like the app");

const freeCapabilities = canonicalPlanCapabilities("free").join(" | ");
assert.match(freeCapabilities, /ไม่ต้องสมัครหรือใส่รหัสเชื่อมต่อ AI เอง/u, "Free explains managed AI without technical setup jargon");
assert.match(freeCapabilities, /ภาพประกอบจากคลัง/u, "Free explains the included automatic supporting visuals in plain Thai");

const proCapabilities = canonicalPlanCapabilities("pro").join(" | ");
assert.match(proCapabilities, /รับฟรี 50 เครดิตทุกเดือน/u, "Pro highlights canonical 50 monthly free credits");
assert.match(proCapabilities, /ทุกอย่างใน Free/u, "Pro explicitly inherits Free capabilities");
assert.match(proCapabilities, /ช่วยคิดและเขียนสคริปต์ได้ไม่จำกัด/u, "Pro includes unlimited AI-assisted scripts");
assert.match(proCapabilities, /บันทึกข้อมูลแบรนด์ได้สูงสุด 5 แบรนด์/u, "Pro exposes the enforced five-profile cap");
assert.match(proCapabilities, /คุมภาพทุกฉากให้ตรงกับแบรนด์/u, "Pro includes consistent brand visuals");
assert.match(proCapabilities, /สร้างและเลือกภาพประกอบให้อัตโนมัติ/u, "Pro includes generated and automatically mixed supporting visuals");
assert.match(proCapabilities, /ภาพ AI 2 เครดิต\/ภาพ/u, "Pro discloses the canonical Hero AI Image credit cost");

const businessCapabilities = canonicalPlanCapabilities("business").join(" | ");
assert.match(businessCapabilities, /รับฟรี 150 เครดิตทุกเดือน/u, "Business highlights canonical 150 monthly free credits");
assert.match(businessCapabilities, /ทุกอย่างใน Pro/u, "Business explicitly inherits Pro capabilities");
assert.match(businessCapabilities, /บันทึกข้อมูลแบรนด์ได้ไม่จำกัด/u, "Business exposes unlimited brand profiles");

const annual = marketingPriceBlock({ monthlyPrice: PLANS.PRO.thb, period: "annual", founding: null });
assert.equal(annual.amount, "฿499", "Pro annual monthly-equivalent is rounded to ฿499");
assert.match(annual.sub, /฿5,990\/ปี/u, "Pro annual card states the actual amount charged");
assert.match(annual.billingNote, /PromptPay จ่ายครั้งเดียว/u, "annual copy explains PromptPay semantics");
assert.match(annual.billingNote, /บัตรต่ออัตโนมัติ/u, "annual copy explains card renewal semantics");

const founding = marketingPriceBlock({
  monthlyPrice: PLANS.PRO.thb,
  period: "annual",
  founding: { active: true, percentOff: 50 },
});
assert.equal(founding.amount, "฿250", "active founding Pro is ฿250 monthly-equivalent");
assert.match(founding.sub, /฿2,995\/ปี/u, "active founding Pro states the exact annual charge");
assert.match(founding.sub, /ราคาพิเศษลด 50%/u, "founding pricing is explained in everyday Thai");

const descriptive = supplementalPlanFeatures([
  "80 นาที/เดือน · ~80 คลิป · ยาวสุด 6 นาที",
  "เติมเครดิตเมื่อใช้เกินโควต้า · เก็บวิดีโอ 7 วัน",
  "บันทึกข้อมูลแบรนด์ได้ไม่จำกัด สำหรับหลายแบรนด์หรือหลายลูกค้า",
]);
assert.deepEqual(descriptive, ["เติมเครดิตเมื่อใช้เกินโควต้า"], "free-form benefits cannot override canonical limits");

console.log("PASS marketing pricing matches checkout prices, entitlement limits, and billing semantics");
