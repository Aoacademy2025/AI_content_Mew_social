import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { marketingPlanFeatures } from "../src/lib/marketing-plan-facts";
import { MONTHLY_GRANT } from "../src/lib/credit-costs";

const pricingClient = readFileSync(resolve("src/app/(dashboard)/pricing/pricing-client.tsx"), "utf8");

// 1. Mobile-first tier ordering: PRO leads on mobile (order-1 md:order-2), FREE moves after paid tiers on mobile.
assert.match(
  pricingClient,
  /key:\s*"PRO"[\s\S]{0,120}orderClass:\s*"order-1 md:order-2"/,
  "PRO card must render first on mobile (order-1 md:order-2)",
);
assert.match(
  pricingClient,
  /key:\s*"FREE"[\s\S]{0,120}orderClass:\s*"order-3 md:order-1"/,
  "FREE card must move below paid tiers on mobile (order-3 md:order-1)",
);

// 2. Primary CTA sits above the feature list + progressive <details> collapse keeps cards compact.
const ctaPos = pricingClient.indexOf("{ctaElement}");
const featureListPos = pricingClient.indexOf("visibleFeatures.map");
assert.ok(ctaPos > 0 && featureListPos > ctaPos, "Primary CTA must render above the feature list inside tier cards");
assert.match(pricingClient, /ดูสิทธิ์ทั้งหมดอีก \{moreFeatures\.length\} ข้อ/, "Secondary features must collapse behind <details>");

// 3. Canonical monthly free credit grants lead PRO (50 cr) and BUSINESS (150 cr) feature lists.
const proFeatures = marketingPlanFeatures("pro", true);
const bizFeatures = marketingPlanFeatures("business", true);
assert.ok(
  proFeatures[0]?.includes(`รับฟรี ${MONTHLY_GRANT.PRO} เครดิตทุกเดือน`),
  `PRO first feature must highlight ${MONTHLY_GRANT.PRO} free monthly credits`,
);
assert.ok(
  bizFeatures[0]?.includes(`รับฟรี ${MONTHLY_GRANT.BUSINESS} เครดิตทุกเดือน`),
  `BUSINESS first feature must highlight ${MONTHLY_GRANT.BUSINESS} free monthly credits`,
);

// 4. Founding promo banner is interactive (1-click switch to annual) & annual pill badge reflects 50% off when active.
assert.match(pricingClient, /แตะดูราคารายปี/, "Founding banner must invite 1-click switch to annual");
assert.match(pricingClient, /ลด \$\{founding\.percentOff\}%/, "Annual toggle pill must surface Founding discount percentage");

// 5. Payment method segmented controls highlight QR PromptPay clearly for cardless buyers.
assert.match(pricingClient, /QrCode/, "Payment method toggle must render QR icon for PromptPay");
assert.match(pricingClient, /ไม่มีบัตรเครดิต\? แตะเลือก PromptPay/, "Card state must guide cardless buyers to PromptPay");

// 6. Coupon redemption sits AFTER the tier grid so it never distracts above the fold.
const tierGridEndPos = pricingClient.indexOf('id={`plan-${key.toLowerCase()}`}');
const couponTriggerPos = pricingClient.indexOf("มีโค้ดส่วนลด? แตะกรอกที่นี่");
assert.ok(
  tierGridEndPos > 0 && couponTriggerPos > tierGridEndPos,
  "Coupon trigger must appear below the tier cards rather than above the fold",
);

// 7. Credit packs section includes North Star FREE -> PRO upgrade guardrail.
assert.match(pricingClient, /ใช้แผน Free อยู่ใช่ไหม\?/, "Credit packs section must include North Star PRO upgrade callout for FREE users");

// 8. Upgraded FAQ removes stale English Settings -> Billing and respects no-annual-total rule.
assert.ok(!pricingClient.includes("Settings → Billing"), "Stale English Settings → Billing copy must be replaced");
assert.match(pricingClient, /ตั้งค่า → แพ็กเกจ & เครดิต/, "FAQ must reference current Thai settings tab");
assert.doesNotMatch(
  pricingClient.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""),
  /฿\s*\d[\d,]*\s*\/\s*ปี|ต่อปี/,
  "/pricing must never show annual lump-sum totals on cards or copy",
);

console.log("✅ verify-pricing-northstar-ux: ALL CHECKS PASSED");
