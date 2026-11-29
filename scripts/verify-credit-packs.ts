// Proof of the CREDIT_PACKS contract (Task P3-2 + North Star pricing calibration).
// Run against a throwaway SQLite DB:
//   ROOT="$(pwd)"
//   DATABASE_URL="file:$ROOT/prisma/test-credit-packs.db" npx prisma db push --skip-generate --accept-data-loss
//   DATABASE_URL="file:$ROOT/prisma/test-credit-packs.db?connection_limit=1" npx tsx scripts/verify-credit-packs.ts
import { prisma } from "../src/lib/prisma";
import { CREDIT_PACKS, creditPack, grantCredits, grantCreditsOnce, getBalance } from "../src/lib/credits";
import {
  findCreditPaymentConfirmation,
  findPlanPaymentConfirmation,
} from "../src/lib/payment-confirmation";

let passed = 0;
function assert(c: boolean, m: string) {
  if (!c) { console.error("❌ " + m); process.exit(1); }
  console.log("✓ " + m);
  passed++;
}

async function main() {
  // Clean slate
  await prisma.creditLedger.deleteMany();
  await prisma.creditBalance.deleteMany();

  // ── CREDIT_PACKS values ───────────────────────────────────────────────────
  assert(CREDIT_PACKS.starter.baht === 199,    "CREDIT_PACKS.starter.baht === 199");
  assert(CREDIT_PACKS.starter.credits === 200, "CREDIT_PACKS.starter.credits === 200");
  assert(CREDIT_PACKS.popular.baht === 499,    "CREDIT_PACKS.popular.baht === 499");
  assert(CREDIT_PACKS.popular.credits === 550, "CREDIT_PACKS.popular.credits === 550 (+10%)");
  assert(CREDIT_PACKS.pro.baht === 799,        "CREDIT_PACKS.pro.baht === 799");
  assert(CREDIT_PACKS.pro.credits === 960,     "CREDIT_PACKS.pro.credits === 960 (+20%)");

  // ── creditPack lookup ─────────────────────────────────────────────────────
  const starter = creditPack("starter");
  assert(starter !== null,               'creditPack("starter") is not null');
  assert(starter?.baht === 199,          'creditPack("starter").baht === 199');
  assert(starter?.credits === 200,       'creditPack("starter").credits === 200');

  const popular = creditPack("popular");
  assert(popular !== null,               'creditPack("popular") is not null');
  assert(popular?.baht === 499,          'creditPack("popular").baht === 499');
  assert(popular?.credits === 550,       'creditPack("popular").credits === 550');

  const pro = creditPack("pro");
  assert(pro !== null,                   'creditPack("pro") is not null');
  assert(pro?.baht === 799,              'creditPack("pro").baht === 799');
  assert(pro?.credits === 960,           'creditPack("pro").credits === 960');

  // ── creditPack("nope") === null ───────────────────────────────────────────
  assert(creditPack("nope") === null,    'creditPack("nope") === null');
  assert(creditPack("") === null,        'creditPack("") === null');
  assert(creditPack("POPULAR") === null, 'creditPack("POPULAR") === null (case-sensitive)');

  // ── grantCredits "purchase" puts credits in purchased bucket ──────────────
  const userId = "user-pack-test-1";
  await grantCredits(userId, CREDIT_PACKS.popular.credits, "purchase", "pack");
  const bal = await getBalance(userId);
  assert(bal.purchased === 550, `grantCredits(popular.credits,"purchase") → purchased === 550 (got ${bal.purchased})`);
  assert(bal.granted === 0,     'grantCredits("purchase") does not touch granted bucket');
  assert(bal.total === 550,     "total === 550 after popular pack purchase");

  // ── grantCreditsOnce idempotency ─────────────────────────────────────────
  const userId2 = "user-pack-test-2";
  const r1 = await grantCreditsOnce(userId2, 550, "purchase", "pack:cs_test_1");
  assert(r1.granted === true, "grantCreditsOnce first call → granted:true");
  const bal2a = await getBalance(userId2);
  assert(bal2a.purchased === 550, `grantCreditsOnce first call → purchased === 550 (got ${bal2a.purchased})`);

  // Second call with same ref: should NOT double-grant
  const r2 = await grantCreditsOnce(userId2, 550, "purchase", "pack:cs_test_1");
  assert(r2.granted === false, "grantCreditsOnce duplicate ref → granted:false");
  const bal2b = await getBalance(userId2);
  assert(bal2b.purchased === 550, `grantCreditsOnce duplicate ref does NOT double-grant (got ${bal2b.purchased})`);

  // Third call with different ref: should grant again
  const r3 = await grantCreditsOnce(userId2, 960, "purchase", "pack:cs_test_2");
  assert(r3.granted === true, "grantCreditsOnce different ref → granted:true");
  const bal2c = await getBalance(userId2);
  assert(bal2c.purchased === 1510, `grantCreditsOnce different ref grants again → purchased === 1510 (got ${bal2c.purchased})`);

  // ── Credit vs Plan confirmation isolation (PromptPay / Card settlement) ───
  const testUser = await prisma.user.create({
    data: {
      email: "credit-confirm-test@example.invalid",
      name: "Credit Confirm Tester",
      plan: "PRO",
    },
  });
  const pendingSessionId = "cs_test_credit_pending_001";
  await prisma.payment.create({
    data: {
      userId: testUser.id,
      stripeSessionId: pendingSessionId,
      plan: "PRO",
      amount: 49900,
      currency: "thb",
      status: "PENDING",
      periodDays: 0,
      note: "credits",
    },
  });

  const beforePaid = await findCreditPaymentConfirmation(testUser.id, pendingSessionId);
  assert(beforePaid !== null && beforePaid.confirmed === false && beforePaid.status === "PENDING",
    "PENDING credit checkout does not prematurely report confirmed");
  assert(await findPlanPaymentConfirmation(testUser.id, pendingSessionId) === null,
    "PENDING credit checkout (periodDays=0) never resolves as a plan confirmation");

  await grantCreditsOnce(testUser.id, 550, "purchase", `pack:${pendingSessionId}`);
  await prisma.payment.updateMany({
    where: { stripeSessionId: pendingSessionId, status: "PENDING" },
    data: { status: "PAID", paidAt: new Date() },
  });

  const afterPaid = await findCreditPaymentConfirmation(testUser.id, pendingSessionId);
  assert(
    afterPaid !== null && afterPaid.confirmed === true && afterPaid.status === "PAID" && afterPaid.creditsGranted === 550,
    `PAID credit checkout confirms exact 550 granted credits (got ${JSON.stringify(afterPaid)})`,
  );
  assert(await findPlanPaymentConfirmation(testUser.id, pendingSessionId) === null,
    "PAID credit checkout (periodDays=0) still never confirms a plan upgrade");
  assert(await findCreditPaymentConfirmation("other-user-id", pendingSessionId) === null,
    "credit confirmation never leaks another user's session");

  // ── Cleanup ───────────────────────────────────────────────────────────────
  await prisma.payment.deleteMany({ where: { userId: testUser.id } });
  await prisma.user.delete({ where: { id: testUser.id } });
  await prisma.creditLedger.deleteMany();
  await prisma.creditBalance.deleteMany();
  await prisma.$disconnect();
  console.log(`\n✅ ALL ${passed} CREDIT PACK CHECKS PASSED`);
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
