import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { rmSync, linkSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plan, PrismaClient } from "@prisma/client";

const load = createRequire(import.meta.url);
const scratch = realpathSync(tmpdir());
const hash = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const randomKey = () => randomBytes(32).toString("hex");
const expected = {
  AC2: {
    staleGrantOnly: [false, 0],
    free: [200, 0, 0],
    paid: [20, 30, 50, 100],
    mixed: [30, 0, 10, 5, 15, "promotional", "granted", "purchased"],
    short: [19, 402, 1],
    expired: [20, 200, 0, 0],
    trial: [20, 200, 0, 0],
    reset: [50, 200, 30, 1],
    lapse: [50, 402, 20, 0, 0, 0],
    business: [150, 200, 50, 1],
    disabled: [false, 503, 0],
    owner: [200, true, 0],
  },
  AC3: {
    concurrent: [200, 200, 1, 1, 0],
    rollback: [503, 0, 0, 20],
    retry: [200, 1, 1, 0],
    denied: [401, 403, 403, 403, 400, 400, 409, 409, 404, 404, 503, 503, 0, 0, 20],
  },
  AC4: {
    initial: [200, 1, 1, 11],
    preview: [200, 206, 206, 206, 416, 416, 416, 404, 404, 503],
    denied: [401, 404, 404, 403, 403, 404, 404, 404, 400, 400],
    library: [2, 2, 0],
    repeat: [200, 200, 200, 404, 1, 1, 11],
    integrity: [503, 503, 503, 503, 200],
    race: [404, 2, 503, 2],
    withdrawal: [404, 404, 0, 200, 1, 1, 11],
    replacement: [0, 404, 404, 402],
    survivor: [2, 200, 200, 2, 1, 4],
    history: [3, 3, 60, 60],
  },
};

type Criterion = keyof typeof expected;
const observations: Record<Criterion, Record<string, unknown>> = { AC2: {}, AC3: {}, AC4: {} };
function record<K extends Criterion>(ac: K, key: keyof typeof expected[K] & string, row: unknown[]) {
  assert.deepEqual(row, expected[ac][key], ac + " " + key + " " + JSON.stringify(row));
  observations[ac][key] = row;
}

async function run() {
  const storage = mkdtempSync(join(scratch, "ai-template-wallet-"));
  Object.assign(process.env, {
    DATABASE_URL: "file:" + join(storage, "wallet.db"),
    NEXT_PUBLIC_AI_TEMPLATE_STORE: "1", AI_TEMPLATE_STORAGE_DIR: storage,
    NEXTAUTH_URL: "http://127.0.0.1:3000", CREDITS_LIVE: "1", MCP_SERVICE_SECRET: "",
  });
  execFileSync(process.execPath, [load.resolve("prisma/build/index.js"), "db", "push", "--skip-generate"]);
  const { prisma } = await import("../src/lib/prisma");
  try {
    await exercise(prisma, storage, randomKey().slice(0, 12));
    assert.deepEqual(observations, expected);
    console.log("Template purchases, balances, ownership and downloads", observations);
  } finally {
    await prisma.$disconnect();
    rmSync(storage, { recursive: true, force: true });
  }
}

async function exercise(db: PrismaClient, storage: string, prefix: string) {
  const { spendCreditsInTransaction } = await import("../src/lib/credits");
  const now = new Date();
  const future = new Date(+now + 86_400_000);
  const past = new Date(+now - 31 * 86_400_000);
  async function account(name: string, purchased: number, granted = 0, plan: Plan = "FREE", reset: Date | null = now) {
    const id = prefix + "-" + name;
    await db.user.create({ data: { id, email: id + "@test.invalid", clerkId: id, name, plan } });
    await db.creditBalance.create({ data: { userId: id, purchased, granted, grantedResetAt: reset } });
    return id;
  }
  const stale = await account("stale", 0, 50);
  const debit = await db.$transaction(tx => spendCreditsInTransaction(
    tx, stale, 20, "test-stale", now, { includeMonthly: false, ledgerId: randomKey() },
  ));
  record("AC2", "staleGrantOnly", [debit.ok, debit.balanceAfter]);

  let actor: string | null = null;
  let session: string | null = null;
  function login(id: string | null) { actor = session = id; }
  function stub(name: string, exports: object) {
    const id = load.resolve(name);
    load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
  }
  stub("@clerk/nextjs/server", { auth: async () => ({ userId: session }) });
  stub("../src/lib/clerk-auth", {
    getCurrentUser: () => actor && db.user.findUnique({ where: { id: actor } }),
  });
  const { POST } = await import("../src/app/api/templates/[slug]/unlock/route");
  const { getTemplateOffer } = await import("../src/lib/ai-templates.server");
  async function item(name: string, price: number) {
    const slug = prefix + "-" + name;
    const template = await db.aiTemplate.create({
      data: { slug, title: name, category: "demo", description: "fixture", price,
        tools: "test", requirements: "test", externalCosts: "none" },
    });
    const zipKey = randomKey() + ".zip", previewKey = randomKey() + ".mp4";
    writeFileSync(join(storage, zipKey), "zip", { flag: "wx" });
    writeFileSync(join(storage, previewKey), "mp4", { flag: "wx" });
    const version = await db.aiTemplateVersion.create({
      data: {
        templateId: template.id, version: "1.0", publishedAt: now,
        zipKey, previewKey, zipBytes: 3, previewBytes: 3, zipSha256: hash("zip"), previewSha256: hash("mp4"),
      },
    });
    await db.aiTemplate.update({ where: { id: template.id }, data: {
      isPublished: true, currentVersionId: version.id, firstPublishedAt: now,
    } });
    return { slug, versionId: version.id, expectedPrice: price, zipKey };
  }
  type Item = Awaited<ReturnType<typeof item>>;
  const origin = process.env.NEXTAUTH_URL!;
  async function unlock({ slug, versionId, expectedPrice }: Item, extra = {}, site = origin) {
    const request = new Request(origin + "/api/templates/" + slug + "/unlock", {
      method: "POST", headers: { Origin: site, "Content-Type": "application/json" },
      body: JSON.stringify({ versionId, expectedPrice, ...extra }),
    });
    const res = await POST(request, { params: Promise.resolve({ slug }) });
    assert.match(res.headers.get("cache-control") ?? "", /no-store/);
    const data = await res.json();
    assert(!JSON.stringify(data).includes("zipKey"));
    return { status: res.status, ...data };
  }
  const spendCount = (userId: string) => db.creditLedger.count({ where: { userId, kind: "spend" } });
  const rights = (userId: string) => db.aiTemplateUnlock.findMany({ where: { userId }, include: { ledger: true } });
  const wallet = (userId: string) => db.creditBalance.findUniqueOrThrow({ where: { userId } });
  async function totals(userId: string) {
    return [(await rights(userId)).length, await spendCount(userId), (await wallet(userId)).purchased];
  }
  const free = await item("free", 0), basic = await item("basic", 20);
  const premium = await item("premium", 30), signature = await item("signature", 50);
  const masterpiece = await item("masterpiece", 100);

  const buyer = await account("buyer", 200, 100);
  login(buyer);
  process.env.CREDITS_LIVE = "0";
  const off = await getTemplateOffer(basic.slug);
  record("AC2", "disabled", [off?.creditsLive, (await unlock(basic)).status, (await rights(buyer)).length]);
  const accepted = await unlock(free);
  const [first] = await rights(buyer);
  assert.equal(first.ledgerId, null);
  record("AC2", "free", [accepted.status, first.price, await spendCount(buyer)]);
  process.env.CREDITS_LIVE = "1";
  const paid = [];
  let available = 200;
  for (const product of [basic, premium, signature, masterpiece]) {
    assert.equal((await getTemplateOffer(product.slug))?.balance, available);
    const result = await unlock(product);
    assert.equal(result.status, 200);
    available -= product.expectedPrice;
    assert.equal(result.balanceAfter, available);
    const purchase = (await rights(buyer)).find(row => row.versionId === product.versionId)!;
    assert.equal(purchase.fromPurchased, product.expectedPrice);
    assert.equal(purchase.ledger?.delta, -purchase.price);
    assert.equal(purchase.ledger?.userId, buyer);
    assert.equal(purchase.ledger?.kind, "spend");
    paid.push(purchase.price);
  }
  record("AC2", "paid", paid);
  assert.equal((await wallet(buyer)).granted, 100);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: buyer } })).plan, "FREE");
  process.env.CREDITS_LIVE = "0";
  const repeat = await unlock(basic, { expectedPrice: 99, versionId: "old" });
  record("AC2", "owner", [repeat.status, repeat.alreadyOwned, (await wallet(buyer)).purchased]);
  assert.equal(await spendCount(buyer), 4);
  process.env.CREDITS_LIVE = "1";

  const short = await account("short", 19, 120);
  login(short);
  const declined = await unlock(basic);
  record("AC2", "short", [(await getTemplateOffer(basic.slug))?.balance, declined.status, declined.shortfall]);
  assert.deepEqual(await totals(short), [0, 0, 19]);

  async function eligible(userId: string, plan: Plan) {
    await db.administratorGrant.create({
      data: { userId, plan, reason: "fixture", grantedById: "fixture", expiresAt: future },
    });
  }
  const mixed = await account("mixed", 15, 10, "PRO");
  await eligible(mixed, "PRO");
  for (const [amount, expiresAt] of [[5, future], [50, past]] as const) {
    const coupon = await db.coupon.create({ data: { code: randomKey(), type: "DISCOUNT" } });
    const redemption = await db.couponRedemption.create({
      data: { userId: mixed, couponId: coupon.id, outcome: "PROMO_ONLY" },
    });
    await db.promotionalCreditGrant.create({ data: {
      userId: mixed, couponRedemptionId: redemption.id, expiresAt, initialAmount: amount, remainingAmount: amount,
    } });
  }
  await db.aiGenerationJob.create({ data: {
    userId: mixed, kind: "image", provider: "demo", model: "demo", chargeState: "reserved", creditCost: 3,
  } });
  await db.renderJob.create({ data: {
    userId: mixed, type: "RENDER", reservedQuota: true, creditsSpent: 4, payload: "{}",
  } });
  login(mixed);
  const offer = await getTemplateOffer(premium.slug);
  const purchase = await unlock(premium);
  const [snapshot] = await rights(mixed);
  const funding = JSON.parse(snapshot.creditFundingJson);
  record("AC2", "mixed", [offer?.balance, purchase.balanceAfter, snapshot.fromGranted, snapshot.fromPromotional,
    snapshot.fromPurchased, ...funding.debits.map((d: { bucket: string }) => d.bucket)]);
  assert.equal((await getTemplateOffer(premium.slug))?.balance, 0);
  assert.equal(await db.promotionalCreditGrant.count({ where: { userId: mixed, remainingAmount: { gt: 0 } } }), 0);

  for (const key of ["trial", "expired", "reset", "business"] as const) {
    const plan = key === "business" ? "BUSINESS" : "PRO";
    const id = await account(key, key === "trial" || key === "expired" ? 20 : 0, 100, plan, past);
    if (key === "reset" || key === "business") await eligible(id, plan);
    else await db.user.update({ where: { id }, data: key === "trial" ? { trialEndsAt: future }
      : { planExpiresAt: past, subStatus: "active", stripeSubscriptionId: "expired" } });
    login(id);
    const product = key === "business" ? masterpiece : basic;
    const display = await getTemplateOffer(product.slug);
    const result = await unlock(product);
    record("AC2", key, [display?.balance, result.status, result.balanceAfter,
      await db.creditLedger.count({ where: { userId: id, kind: "grant" } })]);
    assert.equal((await getTemplateOffer(product.slug))?.balance, result.balanceAfter);
    if (key === "trial" || key === "expired") assert.equal((await rights(id))[0].fromGranted, 0);
  }

  // A valid quote is not authority to use a monthly grant after a downgrade.
  const lapse = await account("lapse", 0, 50, "PRO");
  await eligible(lapse, "PRO");
  login(lapse);
  const before = await getTemplateOffer(basic.slug);
  await db.administratorGrant.updateMany({ where: { userId: lapse }, data: { revokedAt: now } });
  await db.user.update({ where: { id: lapse }, data: { plan: "FREE" } });
  const after = await unlock(basic);
  record("AC2", "lapse", [before?.balance, after.status, after.shortfall, ...await totals(lapse)]);
  assert.equal((await wallet(lapse)).granted, 50);

  const race = await account("race", 20);
  login(race);
  const both = await Promise.all([unlock(basic), unlock(basic)]);
  record("AC3", "concurrent", [...both.map(r => r.status), ...await totals(race)]);
  assert.equal(both.filter(r => r.alreadyOwned).length, 1);
  const rollback = await account("rollback", 20);
  login(rollback);
  // Abort the entitlement INSERT only after the real debit and ledger INSERT ran.
  await db.$executeRawUnsafe(`CREATE TRIGGER fail_${prefix} BEFORE INSERT ON AiTemplateUnlock
    WHEN NEW.userId='${rollback}' AND EXISTS (SELECT 1 FROM CreditLedger WHERE id=NEW.ledgerId)
    BEGIN SELECT RAISE(ABORT, 'fixture post-debit failure'); END`);
  try {
    record("AC3", "rollback", [(await unlock(basic)).status, ...await totals(rollback)]);
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER fail_${prefix}`);
  }
  record("AC3", "retry", [(await unlock(basic)).status, ...await totals(rollback)]);

  const denied = await account("denied", 20);
  const failures: number[] = [];
  login(null);
  failures.push((await unlock(basic)).status);
  login(denied);
  session = buyer;
  failures.push((await unlock(basic)).status);
  login(denied);
  await db.user.update({ where: { id: denied }, data: { suspended: true } });
  failures.push((await unlock(basic)).status);
  await db.user.update({ where: { id: denied }, data: { suspended: false } });
  failures.push((await unlock(basic, {}, "https://wrong.invalid")).status);
  for (const extra of [{ userId: buyer }, { price: 0 }, { expectedPrice: 0 }, { versionId: free.versionId }]) {
    failures.push((await unlock(basic, extra)).status);
  }
  await db.aiTemplate.update({ where: { slug: basic.slug }, data: { isPublished: false } });
  failures.push((await unlock(basic)).status);
  await db.aiTemplate.update({ where: { slug: basic.slug }, data: { isPublished: true } });
  await db.aiTemplateVersion.update({ where: { id: basic.versionId }, data: { withdrawnAt: now } });
  failures.push((await unlock(basic)).status);
  await db.aiTemplateVersion.update({ where: { id: basic.versionId }, data: { withdrawnAt: null, zipKey: randomKey() + ".zip" } });
  failures.push((await unlock(basic)).status);
  await db.aiTemplateVersion.update({ where: { id: basic.versionId }, data: { zipKey: basic.zipKey, zipSha256: hash("bad") } });
  failures.push((await unlock(basic)).status);
  record("AC3", "denied", [...failures, ...await totals(denied)]);

  // Published and draft revisions share a template. Exercise real handlers, with
  // Clerk stubbed only at the same session boundary as the unlock tests.
  const collector = await account("collector", 31, 0, "PRO");
  await eligible(collector, "PRO");
  login(collector);
  const archive = await item("archive", 20);
  record("AC4", "initial", [(await unlock(archive)).status, ...await totals(collector)]);
  const original = await db.aiTemplateVersion.findUniqueOrThrow({ where: { id: archive.versionId } });
  async function revision(version: string, publishedAt: Date | null) {
    const zipKey = randomKey() + ".zip", previewKey = randomKey() + ".mp4";
    const zip = randomBytes(512 * 1024);
    const preview = Buffer.from("preview " + version);
    writeFileSync(join(storage, zipKey), zip, { flag: "wx" });
    writeFileSync(join(storage, previewKey), preview, { flag: "wx" });
    return db.aiTemplateVersion.create({ data: {
      templateId: original.templateId, version, publishedAt, zipKey, previewKey,
      zipBytes: zip.length, zipSha256: hash(zip), previewBytes: preview.length, previewSha256: hash(preview),
    } });
  }
  const update = await revision("2.0", now);
  const draft = await revision("3.0", null);
  await db.aiTemplate.update({ where: { slug: archive.slug }, data: { currentVersionId: update.id } });
  const base = origin + "/api/templates/" + archive.slug;
  const params = Promise.resolve({ slug: archive.slug });
  const { GET: preview } = await import("../src/app/api/templates/[slug]/preview/route");
  login(null);
  const firstPreview = await preview(new Request(base + "/preview"), { params });
  assert.equal(firstPreview.status, 200, "AC4 anonymous visitor can stream the current published preview");
  const { GET: download } = await import("../src/app/api/templates/[slug]/download/route");
  const { default: library } = await import("../src/app/(dashboard)/my-templates/page");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const view = async () => renderToStaticMarkup(await library());
  const countDownloads = (html: string) => html.match(/\/download\?versionId=/g)?.length ?? 0;
  function protectedHeaders(res: Response) {
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert(!JSON.stringify([...res.headers]).includes(storage));
    assert(!JSON.stringify([...res.headers]).includes(update.zipKey));
  }
  async function getPreview(range?: string, versionId?: string) {
    const request = new Request(base + "/preview" + (versionId ? "?versionId=" + versionId : ""), {
      headers: range ? { Range: range } : {},
    });
    const response = await preview(request, { params });
    protectedHeaders(response);
    return response;
  }
  protectedHeaders(firstPreview);
  assert.equal(firstPreview.headers.get("content-type"), "video/mp4");
  assert.equal(hash(Buffer.from(await firstPreview.arrayBuffer())), update.previewSha256);
  const previews = [firstPreview.status];
  for (const [range, data, bounds] of [["bytes=0-2","pre","0-2"],["bytes=-3","2.0","8-10"],["bytes=8-","2.0","8-10"]]) {
    const res = await getPreview(range, update.id);
    assert.equal(res.headers.get("accept-ranges"), "bytes");
    assert.equal(res.headers.get("content-range"), "bytes " + bounds + "/11");
    assert.equal(res.headers.get("content-length"), "3");
    assert.equal(await res.text(), data);
    previews.push(res.status);
  }
  for (const range of ["bytes=0-1,3-4", "bytes=11-", "bytes=-0"]) {
    const res = await getPreview(range);
    assert.equal(res.headers.get("content-range"), "bytes */11");
    previews.push(res.status);
  }
  for (const version of [draft, original]) previews.push((await getPreview(undefined, version.id)).status);
  const previewPath = join(storage, update.previewKey);
  writeFileSync(previewPath, "invalid 2.0");
  previews.push((await getPreview("bytes=8-")).status);
  writeFileSync(previewPath, "preview 2.0");
  record("AC4", "preview", previews);

  async function getZip(query = "", method = "GET") {
    const res = await download(new Request(base + "/download" + query, { method }), { params });
    protectedHeaders(res);
    if (!res.ok) {
      const message = await res.text();
      assert(!message.includes(storage) && !message.includes(update.zipKey) && !message.includes(collector));
    } else {
      assert.match(res.headers.get("content-disposition") ?? "", /^attachment; filename="[^"]+\.zip"$/);
      assert.equal(res.headers.get("content-type"), "application/zip");
    }
    return res;
  }
  const pin = (id: string) => "?versionId=" + id;
  const refused = [(await getZip()).status];
  login(denied);
  refused.push((await getZip(pin(original.id))).status, (await getZip(pin(update.id))).status);
  const empty = await view();
  assert(!empty.includes(archive.slug) && empty.includes("/templates"));
  login(collector);
  session = denied;
  refused.push((await getZip()).status);
  login(collector);
  await db.user.update({ where: { id: collector }, data: { suspended: true } });
  refused.push((await getZip()).status);
  await db.user.update({ where: { id: collector }, data: { suspended: false, plan: "FREE" } });
  await db.administratorGrant.updateMany({ where: { userId: collector }, data: { revokedAt: now } });
  for (const id of [draft.id, free.versionId, "../" + update.zipKey]) refused.push((await getZip(pin(id))).status);
  refused.push((await getZip("?userId=" + collector)).status, (await getZip(pin(update.id) + "&versionId=x")).status);
  record("AC4", "denied", refused);

  await db.aiTemplate.update({ where: { slug: archive.slug }, data: { isPublished: false, price: 100 } });
  process.env.CREDITS_LIVE = "0";
  const html = await view();
  assert(!html.includes(draft.id) && !html.includes("รุ่น " + draft.version) && !html.includes(storage));
  assert(html.includes("https://support.mewsocial.com") && html.includes("20 เครดิต") && !html.includes("100 เครดิต"));
  writeFileSync(join(storage, "library.html"), html, { flag: "wx" });
  record("AC4", "library", [countDownloads(html), countDownloads(await view()), countDownloads(empty)]);
  const head = await getZip("", "HEAD");
  assert.equal(head.body, null);
  assert.equal(head.headers.get("content-length"), String(update.zipBytes));
  const reader = (await getZip()).body!.getReader();
  const chunk = await reader.read();
  assert(chunk.value && chunk.value.byteLength > 0 && chunk.value.byteLength < update.zipBytes);
  await reader.cancel("client disconnected");
  const retries = [];
  for (const [query, version] of [[pin(original.id), original], ["", update], [pin(update.id), update]] as const) {
    const res = await getZip(query);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.equal(hash(bytes), version.zipSha256);
    assert.equal(res.headers.get("content-length"), String(bytes.length));
    if (query) writeFileSync(join(storage, "response-" + version.version + ".bin"), bytes, { flag: "wx" });
    retries.push(res.status);
  }
  record("AC4", "repeat", [...retries, (await getPreview()).status, ...await totals(collector)]);

  const zipPath = join(storage, update.zipKey);
  const backup = zipPath + ".saved";
  renameSync(zipPath, backup);
  const integrity = [(await getZip()).status];
  symlinkSync(backup, zipPath);
  integrity.push((await getZip()).status);
  unlinkSync(zipPath);
  linkSync(backup, zipPath);
  integrity.push((await getZip()).status);
  unlinkSync(zipPath);
  writeFileSync(zipPath, Buffer.alloc(update.zipBytes), { flag: "wx" });
  integrity.push((await getZip()).status);
  unlinkSync(zipPath);
  renameSync(backup, zipPath);
  const restored = await getZip();
  assert.equal(hash(Buffer.from(await restored.arrayBuffer())), update.zipSha256);
  record("AC4", "integrity", [...integrity, restored.status]);

  // Access may change while the descriptor is being hashed. Separately
  // switch the path to an identical new inode to test descriptor identity.
  const { serveTemplateFile } = await import("../src/lib/ai-template-storage.server");
  let checks = 0;
  const lost = await serveTemplateFile(new Request(base + "/download"), "zip", async () => {
    if (++checks === 2) await db.aiTemplateVersion.update({ where: { id: update.id }, data: { withdrawnAt: now } });
    return db.aiTemplateVersion.findFirst({ where: { id: update.id, withdrawnAt: null } });
  });
  protectedHeaders(lost);
  await db.aiTemplateVersion.update({ where: { id: update.id }, data: { withdrawnAt: null } });
  let reads = 0;
  const swapped = await serveTemplateFile(new Request(base + "/download"), "zip", async () => {
    if (++reads === 2) {
      renameSync(zipPath, backup);
      writeFileSync(zipPath, readFileSync(backup), { flag: "wx" });
    }
    return update;
  });
  protectedHeaders(swapped);
  unlinkSync(zipPath);
  renameSync(backup, zipPath);
  record("AC4", "race", [lost.status, checks, swapped.status, reads]);
  assert(html.includes("3 B</a>"), "AC4 show the real size for a three-byte fixture");
  await db.aiTemplateVersion.update({ where: { id: update.id }, data: { withdrawnAt: now } });
  const unavailable = [(await getZip()).status, (await getZip(pin(update.id))).status];
  await db.aiTemplateVersion.update({ where: { id: original.id }, data: { withdrawnAt: now } });
  const withdrawn = await view();
  assert(withdrawn.includes("https://support.mewsocial.com") && withdrawn.includes("archive"));
  await db.aiTemplateVersion.update({ where: { id: original.id }, data: { withdrawnAt: null } });
  await db.aiTemplate.update({ where: { slug: archive.slug }, data: { currentVersionId: original.id } });
  const safe = await getZip();
  assert.equal(hash(Buffer.from(await safe.arrayBuffer())), original.zipSha256);
  record("AC4", "withdrawal", [...unavailable, countDownloads(withdrawn), safe.status, ...await totals(collector)]);

  // Account deletion severs ownership while retaining historical sale totals.
  process.env.CREDITS_LIVE = "1";
  const gift = await item("erase-free", 0), sale = await item("erase-paid", 20);
  const direct = await account("direct", 24), ledgerFirst = await account("ledger-first", 24);
  const survivor = await account("survivor", 24);
  for (const id of [direct, ledgerFirst, survivor]) {
    login(id);
    for (const product of [gift, sale]) assert.equal((await unlock(product)).status, 200);
    assert.deepEqual(await totals(id), [2, 1, 4]);
  }
  const { adminOverview } = await import("../src/lib/ai-template-admin.server");
  const admin = await account("admin", 0);
  await db.user.update({ where: { id: admin }, data: { role: "ADMIN" } });
  const overview = () => adminOverview({ id: admin, clerkId: admin });
  const prior = await overview();

  // Direct admin/Clerk deletion can leave the independent credit ledger in place.
  assert.equal((await db.user.deleteMany({ where: { id: direct, clerkId: direct } })).count, 1);
  assert.equal(await spendCount(direct), 1);
  assert.equal((await rights(direct)).length, 0);
  assert.equal((await db.creditLedger.deleteMany({ where: { userId: direct } })).count, 1);
  // The isolated account cleanup deletes financial records before the user.
  await db.$transaction(async tx => {
    assert.equal((await tx.creditLedger.deleteMany({ where: { userId: ledgerFirst } })).count, 1);
    assert.equal(await tx.aiTemplateUnlock.count({ where: { userId: ledgerFirst, ledgerId: null } }), 2);
    await tx.creditBalance.deleteMany({ where: { userId: ledgerFirst } });
    assert.equal((await tx.user.deleteMany({ where: { id: ledgerFirst } })).count, 1);
  });
  const replacement = await account("replacement", 0);
  await db.user.update({ where: { id: replacement }, data: { clerkId: direct, email: direct + "@test.invalid" } });
  actor = replacement;
  session = direct;
  async function access({ slug }: Item) {
    const res = await download(new Request(origin + "/api/templates/" + slug + "/download", { method: "HEAD" }),
      { params: Promise.resolve({ slug }) });
    return res.status;
  }
  for (const product of [gift, sale]) assert.equal((await getTemplateOffer(product.slug))?.owned, false);
  record("AC4", "replacement", [countDownloads(await view()), await access(gift), await access(sale), (await unlock(sale)).status]);
  login(survivor);
  record("AC4", "survivor", [countDownloads(await view()), await access(gift), await access(sale), ...await totals(survivor)]);

  const afterDeletion = await overview();
  assert.deepEqual(afterDeletion.totals, prior.totals);
  const history = [gift, sale].map(({ slug }) => {
    const stats = afterDeletion.items.find(t => t.slug === slug)!.stats;
    assert.deepEqual(stats, prior.items.find(t => t.slug === slug)!.stats);
    assert.deepEqual(stats.first30, stats.all);
    return stats.all;
  });
  record("AC4", "history", [history[0].free, history[1].paid, history[1].credits, history[1].purchased]);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
