import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function verify() {
  delete process.env.NEXT_PUBLIC_AI_TEMPLATE_STORE;
  const root = mkdtempSync(join(tmpdir(), "template-team-"));
  process.env.AI_TEMPLATE_STORAGE_DIR = root;
  process.env.DATABASE_URL = "file:" + join(root, "test.db");
  process.env.INTERNAL_AI_ALLOWED_DOMAINS = "outside.test";
  let userId: string | null = null;
  let service = false;
  // Load the actual Prisma module only after the disposable datasource is set.
  const load = createRequire(__filename);
  load("@clerk/nextjs/server");
  load.cache[load.resolve("@clerk/nextjs/server")]!.exports = {
    auth: async () => ({ userId }),
  };
  load("@/lib/mcp/service-actor");
  load.cache[load.resolve("@/lib/mcp/service-actor")]!.exports = {
    isServiceActorRequest: async () => service,
  };
  execFileSync(process.execPath, [require.resolve("prisma/build/index.js"), "db", "push", "--skip-generate"]);
  const { prisma } = await import("@/lib/prisma");
  try {
    const { teamTemplates, templateTeamRole } = await import("@/lib/template-team.server");
    const { GET: download } = await import("@/app/api/templates/[slug]/download/route");
    const { GET: preview } = await import("@/app/api/templates/[slug]/preview/route");
    const { POST: unlock } = await import("@/app/api/templates/[slug]/unlock/route");
    const { createOrLaunch, versionAction } = await import("@/lib/ai-template-admin.server");
    const sha = (s: string) => createHash("sha256").update(s).digest("hex");
    const zipKey = sha("zip") + ".zip", previewKey = sha("preview") + ".mp4";
    writeFileSync(join(root, zipKey), "zip");
    writeFileSync(join(root, previewKey), "preview");
    const item = await prisma.aiTemplate.create({ data: {
      launchNumber: 1, slug: "demo", title: "Demo", category: "Test", description: "Demo",
      requirements: "test", tools: "test", externalCosts: "none", price: 100,
      versions: { create: { id: "v1", version: "1.0.0", zipKey, previewKey, zipBytes: 3,
        previewBytes: 7, zipSha256: sha("zip"), previewSha256: sha("preview") } },
    } });
    const file = (asset = "download", slug = "v1", headers = {}) =>
      (asset === "preview" ? preview : download)(new Request("https://example.test/", { headers }), { params: Promise.resolve({ slug }) });
    const denied = async () => {
      assert.equal(await templateTeamRole(), null);
      assert.equal(await teamTemplates(), null);
      for (const asset of ["download", "preview"]) assert.equal((await file(asset)).status, 404);
    };
    await denied();
    userId = "fixture";
    await denied();
    const user = await prisma.user.create({ data: { name: "Test", clerkId: userId, email: "test@outside.test", plan: "BUSINESS" } });
    const update = (data: { email?: string; role?: "ADMIN" | "USER"; suspended?: boolean }) =>
      prisma.user.update({ where: { id: user.id }, data });
    await denied();
    await update({ email: "test@other-aoacademy.co" });
    await denied();
    await update({ email: "test@aoacademy.co" });
    service = true;
    await denied();
    service = false;
    assert.equal(await templateTeamRole(), "USER");
    assert.equal((await teamTemplates())?.length, 1);
    const post = (body: object) => new Request("https://example.test/", {
      method: "POST", headers: { "Content-Type": "application/json", Origin: "https://example.test" }, body: JSON.stringify(body),
    });
    for (const expectedPrice of [0, 100]) {
      const res = await unlock(post({ versionId: "v1", expectedPrice }), { params: Promise.resolve({ slug: "demo" }) });
      assert.equal(res.status, 404);
      assert.equal((await res.json()).error, "not_available");
    }
    assert.equal((await file("download", "unknown")).status, 404);
    const zip = await file();
    assert.equal(zip.headers.get("cache-control"), "private, no-store");
    assert.equal(await zip.text(), "zip");
    const mp4 = await file("preview", "v1", { Range: "bytes=0-2" });
    assert.equal(mp4.status, 206);
    assert.equal(await mp4.text(), "pre");
    await update({ role: "ADMIN", email: "admin@example.test" });
    assert.equal(await templateTeamRole(), "ADMIN");
    const admin = { id: user.id, clerkId: userId };
    const pin = { versionId: "v1", zipSha256: sha("zip"), previewSha256: sha("preview") };
    const items = Array.from({ length: 10 }, (_, i) => ({ ...pin, launchNumber: i + 1 }));
    await assert.rejects(createOrLaunch(post({ action: "launch", items }), admin), { status: 403 });
    await assert.rejects(versionAction(post({ ...pin, action: "publish", expectedPrice: 100 }), admin, item.id, "v1"), { status: 403 });
    assert.equal(await prisma.aiTemplateLaunchItem.count(), 0);
    await update({ suspended: true });
    await denied();
    await update({ suspended: false });
    await prisma.aiTemplate.update({ where: { id: item.id }, data: { launchNumber: null } });
    assert.equal((await file()).status, 404);
    await prisma.aiTemplate.update({ where: { id: item.id }, data: { launchNumber: 1 } });
    for (const data of [{ version: "2.0.0" }, { version: "1.0.0", publishedAt: new Date() }]) {
      await prisma.aiTemplateVersion.update({ where: { id: "v1" }, data });
      assert.deepEqual(await teamTemplates(), []);
      assert.equal((await file()).status, 404);
    }
    await prisma.aiTemplateVersion.update({ where: { id: "v1" }, data: { publishedAt: null, withdrawnAt: new Date() } });
    assert.deepEqual(await teamTemplates(), []);
    assert.equal((await file()).status, 404);
    assert.equal(await prisma.aiTemplateUnlock.count(), 0);
    assert.equal(await prisma.creditLedger.count(), 0);
    console.log("Team-only listing, file access, withdrawal and zero charges verified");
  } finally {
    await prisma.$disconnect();
    rmSync(root, { recursive: true, force: true });
  }
}
verify().catch(error => { console.error(error); process.exitCode = 1; });
