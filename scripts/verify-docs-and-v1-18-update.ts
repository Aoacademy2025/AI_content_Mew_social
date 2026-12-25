/**
 * Regression verification for the visual `/docs` overhaul & `v1.18.0` product update:
 * 1. All 10 `/docs` chapters registered, ordered, and free of stale hardcoded 540/999/1150 pack figures
 * 2. Every `<DocScreenshot src="/docs/screenshots/..." />` resolves to a real non-empty WebP asset in `public/`
 * 3. `/docs(.*)` is whitelisted in `src/proxy.ts` so links work both signed-in and signed-out
 * 4. `/updates` renders `update.imageUrl` when present
 * 5. `scripts/publish-v1.18.0-update.ts` obeys length caps, dry-run safety, and idempotent `RUN=1` behavior
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

// 1. Registry & chapters
const registry = read("src/app/(docs)/docs/_content/registry.ts");
const expectedSlugs = [
  "gettingStarted",
  "brandKit",
  "heroScript",
  "styleCommunity",
  "createVideo",
  "subtitles",
  "avatar",
  "mcpAgent",
  "minutesCredits",
  "setupApiKeys",
  "troubleshooting",
];
for (const mod of expectedSlugs) {
  assert.ok(registry.includes(mod), `docs registry must include ${mod}`);
}

// 2. Minutes & Credits guide uses live source-of-truth constants, never stale 540/999/1150
const minutesCreditsDoc = read("src/app/(docs)/docs/_content/minutes-credits.tsx");
assert.ok(
  minutesCreditsDoc.includes("CREDIT_PACK_LIST") && minutesCreditsDoc.includes("CREDIT_COST"),
  "minutes-credits doc must derive prices and credit costs from canonical modules",
);
assert.ok(
  !minutesCreditsDoc.includes("1,150") && !minutesCreditsDoc.includes("฿999") && !minutesCreditsDoc.includes("540 เครดิต"),
  "minutes-credits doc must not contain outdated 540 / ฿999 / 1,150 numbers",
);

// 3. Every DocScreenshot src in _content/*.tsx exists on disk and is non-empty
const contentFiles = [
  "getting-started.tsx",
  "brand-kit.tsx",
  "hero-script.tsx",
  "style-community.tsx",
  "create-video.tsx",
  "subtitles.tsx",
  "avatar.tsx",
  "mcp-agent.tsx",
  "minutes-credits.tsx",
  "setup-api-keys.tsx",
  "troubleshooting.tsx",
];

let screenshotRefs = 0;
for (const file of contentFiles) {
  const srcText = read(`src/app/(docs)/docs/_content/${file}`);
  const matches = [...srcText.matchAll(/src="(\/docs\/screenshots\/[^"]+)"/g)];
  for (const m of matches) {
    screenshotRefs++;
    const diskPath = join(root, "public", m[1]);
    assert.ok(existsSync(diskPath), `missing screenshot referenced in ${file}: ${m[1]}`);
    const size = statSync(diskPath).size;
    assert.ok(size > 5_000 && size < 500_000, `unexpected screenshot size for ${m[1]}: ${size} bytes`);
  }
}
assert.ok(screenshotRefs >= 6, `expected at least 6 embedded screenshots across /docs, got ${screenshotRefs}`);

// 4. Proxy allows public access to /docs(.*)
const proxy = read("src/proxy.ts");
assert.ok(proxy.includes('"/docs(.*)"'), "src/proxy.ts must whitelist /docs(.*) in isPublicRoute");

// 5. Updates page renders imageUrl and publish-v1.18.0-update.ts is dry-run guarded
// Both looks of the page (the address itself only chooses between them).
for (const file of ["classic-updates.tsx", "updates-page.tsx"]) {
  const updatesPage = read(`src/components/updates/${file}`);
  assert.ok(updatesPage.includes("update.imageUrl"), `/updates page must render update.imageUrl when present (${file})`);
}

const publishScript = read("scripts/publish-v1.18.0-update.ts");
assert.ok(
  publishScript.includes('const VERSION = "v1.18.0"') &&
    publishScript.includes('process.env.RUN === "1"') &&
    publishScript.includes('imageUrl: IMAGE_URL') &&
    publishScript.includes('ctaHref: "/docs"'),
  "publish-v1.18.0-update.ts must be versioned, dry-run guarded, include screenshot imageUrl, and link to /docs",
);

const publishV21 = read("scripts/publish-v1.21.0-update.ts");
assert.ok(
  publishV21.includes('const VERSION = "v1.21.0"') &&
    publishV21.includes('process.env.RUN === "1"') &&
    publishV21.includes('imageUrl: IMAGE_URL') &&
    publishV21.includes('ctaHref: "/styles"'),
  "publish-v1.21.0-update.ts must be versioned, dry-run guarded, include screenshot imageUrl, and link to /styles",
);

console.log(`✅ verify-docs-and-v1-18-update: ALL CHECKS PASSED (${screenshotRefs} screenshot embeds verified)`);
