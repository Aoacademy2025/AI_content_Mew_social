// Verification suite for HERO-126 & HERO-67:
// 1. HERO-67 30-day B-roll window duration audit report completeness & zero-PII guard
// 2. Auto B-roll <= 4.5s pacing cap (capAutoBrollWindows + orchestrator guards)
// 3. Within-clip stock deduplication (fetch-stock runner-up selection + generate-config dedupe)
// 4. Automatic place & cultural context query relevance (inferCulturalBrollContext + non-starving fallbacks)
//
// Run: npx tsx scripts/verify-hero-126-broll-pacing-dedupe-region.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AUTO_BROLL_MAX_WINDOW_MS,
  FILL_YOURSELF_MAX_WINDOW_MS,
  buildBrollWindows,
  canonicalStockMediaKey,
  canonicalStockMediaKeys,
  capAutoBrollWindows,
  capFillYourselfBrollWindows,
  dedupeBrollBgVideos,
  type BrollWindow,
  type BrollWindowCaption,
} from "../src/lib/broll-windows";
import {
  applyBrollPreferenceToSearchQueries,
  augmentRelevanceTermsWithCulturalContext,
  brollPreferenceCacheVariant,
  brollPreferenceInstruction,
  expandQueriesWithCulturalContext,
  inferCulturalBrollContext,
  type ResolvedStockMood,
} from "../src/lib/broll-preferences";
import { capManagedQueriesForKeyword } from "../src/lib/managed-stock";
import { profileToTerms, scoreCandidateSoft } from "../src/lib/relevance-spec";
import { stylePack } from "../src/lib/style-pack-catalog";
import type { BrollVideo } from "../src/remotion/types";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

// ---------------------------------------------------------------------------
// Part 1: HERO-67 30-day audit report verification
// ---------------------------------------------------------------------------
function verifyHero67AuditReport() {
  const auditPath = join(
    process.cwd(),
    "docs/audits/2026-12-02-hero-67-broll-window-duration-audit.md",
  );
  check("HERO-67 audit file exists", existsSync(auditPath));
  if (!existsSync(auditPath)) return;

  const content = readFileSync(auditPath, "utf8");
  const requiredTokens = [
    "HERO-67",
    "HERO-126",
    "2026-11-02",
    "2026-12-02",
    "bgVideos",
    "890",
    "14,297",
    "stock",
    "automix",
    "hero-ai",
    "fill-yourself",
    "mcp",
    "web",
    ">4.5s",
    ">5s",
    ">8s",
    ">12s",
    "p50",
    "p95",
    "81.8%",
    "88.9%",
    "ManagedStockJobBudget",
    "selectRepresentativeItems",
    "clampAutoMixAiSlots",
  ];
  for (const token of requiredTokens) {
    check(
      `HERO-67 audit contains required metric/token "${token}"`,
      content.toLowerCase().includes(token.toLowerCase()),
    );
  }

  // Zero PII guard: no email addresses, no Clerk/CUID user ids, no phone numbers.
  const emailLikeRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  const clerkIdRe = /\buser_[A-Za-z0-9]{16,}\b/;
  check("HERO-67 audit contains zero email addresses (PII guard)", !emailLikeRe.test(content));
  check("HERO-67 audit contains zero user IDs (PII guard)", !clerkIdRe.test(content));
}

// ---------------------------------------------------------------------------
// Part 2: Auto B-roll <= 4.5s pacing cap
// ---------------------------------------------------------------------------
function verifyAutoBrollPacingCap() {
  assert.equal(AUTO_BROLL_MAX_WINDOW_MS, 4_500);
  assert.equal(FILL_YOURSELF_MAX_WINDOW_MS, 5_000);

  // Captions that produce 8s-18s windows in buildBrollWindows (long sentences + trailing pause)
  const captions: BrollWindowCaption[] = [
    { startMs: 0, endMs: 4_100, text: "เปิดคลิปมาเล่าเรื่องที่โตเกียว" },
    { startMs: 4_100, endMs: 12_600, text: "ประโยคที่สองยาวแปดวินาทีครึ่งอธิบายรายละเอียดทั้งหมด" },
    { startMs: 12_600, endMs: 16_200, text: "ประโยคที่สามสั้นกว่า" },
    { startMs: 16_200, endMs: 25_000, text: "ประโยคที่สี่ยาวเกือบเก้าวินาทีก่อนจบคลิป" },
  ];
  const audioEndMs = 34_000; // +9s trailing silence -> raw last window spans 16.2s..34.0s (17.8s!)

  const rawWindows = buildBrollWindows(captions, 4, audioEndMs);
  check(
    "baseline buildBrollWindows stays untouched and produces 8s-18s windows on long captions/pauses",
    rawWindows.some((w) => w.endMs - w.startMs >= 8_000)
      && rawWindows.some((w) => w.endMs - w.startMs >= 17_000),
    JSON.stringify(rawWindows.map((w) => w.endMs - w.startMs)),
  );

  const fillYourselfCapped = capFillYourselfBrollWindows(rawWindows, captions);
  check(
    "capFillYourselfBrollWindows stays untouched at <= 5000ms",
    fillYourselfCapped.every((w) => w.endMs - w.startMs <= 5_000)
      && fillYourselfCapped.some((w) => w.endMs - w.startMs > 4_500),
    JSON.stringify(fillYourselfCapped.map((w) => w.endMs - w.startMs)),
  );

  const autoCapped = capAutoBrollWindows(rawWindows, captions);
  check(
    "capAutoBrollWindows splits 8s-18s windows into <= 4500ms pieces",
    autoCapped.length > rawWindows.length
      && autoCapped.every((w) => w.endMs - w.startMs <= 4_500 && w.endMs - w.startMs > 0),
    JSON.stringify(autoCapped.map((w) => w.endMs - w.startMs)),
  );

  // Hysteresis check: a natural 3-caption 5,400ms window (<= 5,500ms trigger) stays intact
  // on sentence boundaries instead of being chopped into two 2,700ms mid-caption halves.
  const naturalThreeCaps: BrollWindowCaption[] = [
    { startMs: 0, endMs: 1_800, text: "หนึ่ง" },
    { startMs: 1_800, endMs: 3_600, text: "สอง" },
    { startMs: 3_600, endMs: 5_400, text: "สาม" },
  ];
  const naturalWindow = buildBrollWindows(naturalThreeCaps, 4, 5_400);
  const naturalCapped = capAutoBrollWindows(naturalWindow, naturalThreeCaps);
  check(
    "capAutoBrollWindows keeps natural <=5500ms caption-aligned windows intact without mid-caption strobe cuts",
    naturalCapped.length === 1 && naturalCapped[0]?.endMs === 5_400,
    JSON.stringify(naturalCapped.map((w) => w.endMs - w.startMs)),
  );
  check(
    "capAutoBrollWindows outputs whole-ms contiguous windows tiling [0, audioEnd]",
    autoCapped[0]?.startMs === 0
      && autoCapped[autoCapped.length - 1]?.endMs === audioEndMs
      && autoCapped.every(
        (w, idx) =>
          Number.isInteger(w.startMs)
          && Number.isInteger(w.endMs)
          && (idx === 0 || w.startMs === autoCapped[idx - 1]!.endMs),
      ),
  );

  // Multi-caption parent window gets distinct overlapping caption text per split piece
  const multiCap: BrollWindowCaption[] = [
    { startMs: 0, endMs: 3_900, text: "ช็อตเปิดร้านราเม็ง" },
    { startMs: 3_900, endMs: 8_200, text: "ช็อตเชฟลวกเส้นในหม้อเดือด" },
  ];
  const multiParent: BrollWindow = {
    startMs: 0,
    endMs: 8_200,
    captionStartIdx: 0,
    captionEndIdx: 1,
    text: "ช็อตเปิดร้านราเม็ง ช็อตเชฟลวกเส้นในหม้อเดือด",
  };
  const splitMulti = capAutoBrollWindows([multiParent], multiCap);
  check(
    "capAutoBrollWindows snaps within +-750ms of caption boundary and assigns distinct piece text",
    splitMulti.length === 2
      && splitMulti[0]?.endMs === 3_900
      && splitMulti[0]?.text === "ช็อตเปิดร้านราเม็ง"
      && splitMulti[1]?.startMs === 3_900
      && splitMulti[1]?.text === "ช็อตเชฟลวกเส้นในหม้อเดือด",
    JSON.stringify(splitMulti),
  );

  // Slow Style Pack multiplier (1.6 -> 7,200ms) and extreme clamp (10,000ms)
  const slowCapped = capAutoBrollWindows(rawWindows, captions, { cadenceMultiplier: 1.6 });
  check(
    "capAutoBrollWindows respects slow pacing multiplier (1.6 -> <= 7200ms)",
    slowCapped.every((w) => w.endMs - w.startMs <= 7_200)
      && slowCapped.some((w) => w.endMs - w.startMs > 4_500),
    JSON.stringify(slowCapped.map((w) => w.endMs - w.startMs)),
  );
  const extremeSlowCapped = capAutoBrollWindows(rawWindows, captions, { cadenceMultiplier: 5 });
  check(
    "capAutoBrollWindows clamps extreme cadenceMultiplier at 10000ms",
    extremeSlowCapped.every((w) => w.endMs - w.startMs <= 10_000),
  );

  // Orchestrator guard inspection
  const orchestratorSource = readFileSync(
    join(process.cwd(), "src/lib/mcp/orchestrator.ts"),
    "utf8",
  );
  check(
    "orchestrator gates capAutoBrollWindows behind AUTO_BROLL_WINDOW_CAP !== '0' and excludes hero-ai / manual / narrative windows",
    orchestratorSource.includes('process.env.AUTO_BROLL_WINDOW_CAP === "0"')
      && orchestratorSource.includes("capAutoBrollWindows(")
      && orchestratorSource.includes("hasManualCount:")
      && orchestratorSource.includes("hasNarrativePreflightWindows:"),
  );
}

// ---------------------------------------------------------------------------
// Part 3: Within-clip stock deduplication (unit + route integration)
// ---------------------------------------------------------------------------
async function verifyStockDeduplication() {
  // 3a. Canonical key normalization
  assert.equal(
    canonicalStockMediaKey({
      provider: "pexels",
      id: 778899,
      url: "https://videos.pexels.com/video-files/778899/hd.mp4?token=123",
    }),
    "pexels:778899",
  );
  const pixabayKeys = canonicalStockMediaKeys({
    provider: "pixabay",
    id: 9_042_001,
    url: "https://cdn.pixabay.com/video/2025/42001_large.mp4?download=1",
  });
  check(
    "canonicalStockMediaKeys normalizes Pixabay offset ID and strips URL query string",
    pixabayKeys.includes("pixabay:42001")
      && pixabayKeys.includes("url:https://cdn.pixabay.com/video/2025/42001_large.mp4"),
    JSON.stringify(pixabayKeys),
  );

  // 3b. Pure dedupeBrollBgVideos: swaps duplicate to unused stockVideos item first,
  //     then assigns distinct clipOffset slice when pool is exhausted
  const baseSegments: BrollVideo[] = [
    { src: "/api/stocks/stock-a.mp4", start: 0, end: 4, clipOffset: 0, clipDuration: 12, sourceIndex: 0 },
    { src: "/api/stocks/stock-b.mp4", start: 4, end: 8, clipOffset: 0, clipDuration: 10, sourceIndex: 1 },
    { src: "/api/stocks/stock-a.mp4", start: 8, end: 12, clipOffset: 0, clipDuration: 12, sourceIndex: 2 },
    { src: "/api/stocks/stock-a.mp4", start: 12, end: 16, clipOffset: 0, clipDuration: 12, sourceIndex: 3 },
  ];
  const poolWithOneUnused = [
    { keyword: "k0", localUrl: "/api/stocks/stock-a.mp4", videoUrl: "https://ex/a.mp4", duration: 12 },
    { keyword: "k1", localUrl: "/api/stocks/stock-b.mp4", videoUrl: "https://ex/b.mp4", duration: 10 },
    { keyword: "k2", localUrl: "/api/stocks/stock-c.mp4", videoUrl: "https://ex/c.mp4", duration: 9 },
  ];
  const deduped = dedupeBrollBgVideos(baseSegments, poolWithOneUnused, { fps: 30 });
  check(
    "dedupeBrollBgVideos swaps first duplicate to unused pool clip stock-c.mp4",
    deduped[2]?.src === "/api/stocks/stock-c.mp4" && deduped[2]?.clipOffset === 0,
    JSON.stringify(deduped[2]),
  );
  check(
    "dedupeBrollBgVideos assigns non-overlapping clipOffset (>= 4s) when unused pool is exhausted and clipDuration >= windowDur*2+1",
    deduped[3]?.src === "/api/stocks/stock-a.mp4" && (deduped[3]?.clipOffset ?? 0) >= 4,
    JSON.stringify(deduped[3]),
  );
  check(
    "dedupeBrollBgVideos preserves timeline [start, end] and sourceIndex across all windows",
    deduped.every(
      (seg, idx) =>
        seg.start === baseSegments[idx]!.start
        && seg.end === baseSegments[idx]!.end
        && seg.sourceIndex === baseSegments[idx]!.sourceIndex,
    ),
  );

  // Presenter timelineAligned & motion:// segments remain untouched
  const cutawaySegments: BrollVideo[] = [
    { src: "/api/renders/presenter.mp4", start: 0, end: 4, clipOffset: 0, clipDuration: 16, timelineAligned: true },
    { src: "motion://hyperframe.kinetic-stat", start: 4, end: 8, clipOffset: 0, clipDuration: 16, provider: "motion" },
    { src: "/api/renders/presenter.mp4", start: 8, end: 12, clipOffset: 8, clipDuration: 16, timelineAligned: true },
    { src: "motion://hyperframe.kinetic-stat", start: 12, end: 16, clipOffset: 0, clipDuration: 16, provider: "motion" },
  ];
  const cutawayDeduped = dedupeBrollBgVideos(cutawaySegments, poolWithOneUnused, { fps: 30 });
  check(
    "dedupeBrollBgVideos leaves timelineAligned presenter and motion:// segments untouched",
    JSON.stringify(cutawayDeduped) === JSON.stringify(cutawaySegments),
  );

  // 3c. End-to-end route check on fetch-stock (download=false) + generate-config:
  //     6 windows sharing 1 query -> fetch-stock returns 6 DISTINCT video URLs from the
  //     single Pexels search response at ZERO extra search API calls!
  const tempDir = mkdtempSync(join(tmpdir(), "verify-hero-126-"));
  process.env.DATABASE_URL = `file:${join(tempDir, "test.db")}`;
  process.env.KEY_ENC_SECRET ??=
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  execFileSync("./node_modules/.bin/prisma", ["db", "push", "--skip-generate"], {
    stdio: "pipe",
    env: process.env,
  });

  const { prisma } = await import("../src/lib/prisma");
  const { encryptKey } = await import("../src/lib/key-crypto");
  const testUser = await prisma.user.create({
    data: {
      name: "Hero 126 Verifier",
      email: "hero126-verify@test.local",
      plan: "PRO",
      pexelsKey: encryptKey("test-pexels-key"),
    },
  });

  const Module = (await import("node:module")).default as unknown as {
    _load: (request: string, ...args: unknown[]) => unknown;
  };
  const originalLoad = Module._load;
  const originalFetch = globalThis.fetch;
  let pexelsApiCalls = 0;

  try {
    Module._load = function (request: string, ...args: unknown[]) {
      if (request === "server-only") return {};
      if (request.includes("clerk-auth")) {
        return { getCurrentUser: async () => testUser };
      }
      if (request.includes("mcp/service-actor")) {
        return {
          isServiceActorRequest: async () => false,
          resolveServiceVideoJobId: async () => null,
        };
      }
      return originalLoad.call(this, request, ...args);
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("api.pexels.com/videos/search")) {
        pexelsApiCalls += 1;
        const videos = Array.from({ length: 10 }, (_, idx) => ({
          id: 500_000 + idx,
          duration: 12,
          url: `https://www.pexels.com/video/tokyo-street-scene-${idx + 1}-${500_000 + idx}/`,
          image: `https://images.pexels.com/videos/${500_000 + idx}/thumb.jpg`,
          video_files: [
            {
              id: 700_000 + idx,
              quality: "hd",
              file_type: "video/mp4",
              width: 1080,
              height: 1920,
              link: `https://videos.pexels.com/video-files/${500_000 + idx}/portrait-${idx}.mp4?token=abc`,
            },
          ],
        }));
        return new Response(JSON.stringify({ videos }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected external fetch in verify-hero-126: ${url}`);
    }) as typeof fetch;

    const { POST: fetchStockPost } = await import("../src/app/api/videos/fetch-stock/route");
    const { POST: generateConfigPost } = await import("../src/app/api/videos/generate-config/route");

    const sixSameKeywords = Array.from({ length: 6 }, () => "tokyo city street");
    const stockRes = await fetchStockPost(
      new Request("http://localhost/api/videos/fetch-stock", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          keywords: sixSameKeywords,
          subtitleTexts: [
            "เดินเที่ยวโตเกียวตอนค่ำ",
            "บรรยากาศไฟนีออนญี่ปุ่น",
            "ผู้คนข้ามถนนชิบูย่า",
            "ร้านสะดวกซื้อในโตเกียว",
            "ตรอกอาหารญี่ปุ่นยามดึก",
            "รถไฟชินคันเซ็นวิ่งผ่านเมือง",
          ],
          perSubtitleMode: true,
          brollWindowMode: true,
          overrideClipCount: 6,
          totalDurationSec: 24,
          stockSource: "pexels",
          download: false,
        }),
      }),
    );
    assert.equal(stockRes.status, 200);
    const stockJson = (await stockRes.json()) as {
      results: Array<{ videoUrl: string; pexelsId: number; sourceIndex?: number; keyword: string; duration: number }>;
    };
    const distinctUrls = new Set(stockJson.results.map((r) => r.videoUrl));
    check(
      "fetch-stock assigns 6 distinct runner-up video URLs across 6 windows sharing the same query",
      stockJson.results.length === 6 && distinctUrls.size === 6,
      `results=${stockJson.results.length}, distinct=${distinctUrls.size}`,
    );
    check(
      "in-request search memoization makes only 1 Pexels API call for 6 identical window queries",
      pexelsApiCalls === 1,
      `pexelsApiCalls=${pexelsApiCalls}`,
    );

    // Feed duplicate window assignments + spare unused stock item into POST /api/videos/generate-config
    const cfgRes = await generateConfigPost(
      new Request("http://localhost/api/videos/generate-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          voiceFile: "/api/renders/test-voice.wav",
          audioDurationMs: 12_000,
          sceneCaptions: [
            { text: "หนึ่ง", startMs: 0, endMs: 4_000 },
            { text: "สอง", startMs: 4_000, endMs: 8_000 },
            { text: "สาม", startMs: 8_000, endMs: 12_000 },
          ],
          brollWindows: [
            { startMs: 0, endMs: 4_000 },
            { startMs: 4_000, endMs: 8_000 },
            { startMs: 8_000, endMs: 12_000 },
          ],
          stockVideos: [
            { keyword: "a", sourceIndex: 0, videoUrl: "/api/stocks/dup.mp4", duration: 10 },
            { keyword: "b", sourceIndex: 1, videoUrl: "/api/stocks/mid.mp4", duration: 10 },
            { keyword: "c", sourceIndex: 2, videoUrl: "/api/stocks/dup.mp4", duration: 10 },
            { keyword: "spare", videoUrl: "/api/stocks/unused-runner-up.mp4", duration: 10 },
          ],
        }),
      }),
    );
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as { config: { bgVideos: BrollVideo[] } };
    const cfgSrcs = cfgJson.config.bgVideos.map((v) => v.src);
    check(
      "POST /api/videos/generate-config swaps non-adjacent duplicate window src to unused pool item",
      new Set(cfgSrcs).size === 3 && cfgSrcs.includes("/api/stocks/unused-runner-up.mp4"),
      JSON.stringify(cfgSrcs),
    );
  } finally {
    globalThis.fetch = originalFetch;
    Module._load = originalLoad;
    await prisma.$disconnect();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// Part 4: Cultural & regional context inference + non-starving query expansion
// ---------------------------------------------------------------------------
function verifyCulturalLocaleRelevance() {
  // Existing contracts preserved byte-for-byte
  assert.deepEqual(applyBrollPreferenceToSearchQueries(["office workers", "growth chart"], {}), [
    "office workers",
    "growth chart",
  ]);
  assert.equal(brollPreferenceInstruction({}), "");
  assert.equal(brollPreferenceCacheVariant({}), "");

  // 1. Japanese script in Thai ("โตเกียว / ญี่ปุ่น") -> locale: "japan"
  const jpCtx = inferCulturalBrollContext({
    script: "พาเดินเที่ยวโตเกียว ประเทศญี่ปุ่น แวะกินราเม็งและเดินเล่นย่านชิบูย่า",
    explicitRegion: "auto",
  });
  check(
    "Japanese Thai script infers locale='japan' with qualifier='japan'",
    jpCtx.active && jpCtx.locale === "japan" && jpCtx.queryQualifier === "japan",
    JSON.stringify(jpCtx),
  );
  const jpExpanded = capManagedQueriesForKeyword(
    expandQueriesWithCulturalContext(["convenience store night", "city street lights"], jpCtx),
  );
  check(
    "Japan query expansion prepends 'japan <baseQuery>' and keeps unmodified '<baseQuery>' at index 1 within 3-query cap",
    jpExpanded[0] === "japan convenience store night"
      && jpExpanded[1] === "convenience store night"
      && jpExpanded.length <= 3,
    JSON.stringify(jpExpanded),
  );

  // 2. Explicit Thailand script ("กรุงเทพ") -> locale: "thailand"
  const thCtx = inferCulturalBrollContext({
    script: "รีวิวชีวิตคนทำงานในกรุงเทพ นั่งรถไฟฟ้าไปสยามและแวะกินสตรีทฟู้ดเยาวราช",
  });
  check(
    "Explicit Bangkok/Thailand script infers locale='thailand' with qualifier='thailand'",
    thCtx.active && thCtx.locale === "thailand" && thCtx.queryQualifier === "thailand",
  );
  const thExpanded = capManagedQueriesForKeyword(
    expandQueriesWithCulturalContext(["street market food", "night vendor cooking"], thCtx),
  );
  check(
    "Thailand query expansion prepends 'thailand <baseQuery>' and retains '<baseQuery>' right behind it",
    thExpanded[0] === "thailand street market food" && thExpanded[1] === "street market food",
    JSON.stringify(thExpanded),
  );

  // 3. General Thai narration without foreign place -> locale: "asian-default"
  const thaiGeneralCtx = inferCulturalBrollContext({
    script: "เทคนิคการวางแผนการเงินและทำงานร่วมกับทีมในออฟฟิศให้มีประสิทธิภาพมากขึ้น",
  });
  check(
    "General Thai narration without foreign cues infers locale='asian-default'",
    thaiGeneralCtx.active && thaiGeneralCtx.locale === "asian-default",
  );
  const thaiPeopleQueries = capManagedQueriesForKeyword(
    expandQueriesWithCulturalContext(["office workers meeting", "business presentation"], thaiGeneralCtx),
  );
  const thaiObjectQueries = capManagedQueriesForKeyword(
    expandQueriesWithCulturalContext(["growth chart", "rising bar graph"], thaiGeneralCtx),
  );
  check(
    "asian-default qualifies people/place queries with 'asian' while keeping '<baseQuery>' at index 1",
    thaiPeopleQueries[0] === "asian office workers meeting"
      && thaiPeopleQueries[1] === "office workers meeting",
    JSON.stringify(thaiPeopleQueries),
  );
  check(
    "asian-default leaves pure object/abstract queries ('growth chart') unmodified so stock search never starves",
    thaiObjectQueries[0] === "growth chart" && thaiObjectQueries[1] === "rising bar graph",
    JSON.stringify(thaiObjectQueries),
  );

  // Soft ranker boosts Asian matches and down-ranks Western/Caucasian people on asian-default
  const augmentedTerms = augmentRelevanceTermsWithCulturalContext(
    profileToTerms("business"),
    thaiGeneralCtx,
  );
  const asianScore = scoreCandidateSoft("asian office worker typing laptop", "office worker", augmentedTerms);
  const westernScore = scoreCandidateSoft("caucasian blonde office worker typing laptop", "office worker", augmentedTerms);
  check(
    "augmented RelevanceTerms ranks Asian people shot above Caucasian/blonde shot on Thai scripts",
    asianScore > westernScore,
    `asian=${asianScore} vs western=${westernScore}`,
  );

  // 4. European script narrated in Thai ("ลอนดอน / ปารีส") -> locale: "western", avoid: []
  const euroInThaiCtx = inferCulturalBrollContext({
    script: "ทริปเที่ยวยุโรปครั้งแรก พาเดินชมเมืองลอนดอนและแวะถ่ายรูปที่ปารีส",
  });
  check(
    "Thai narration about London/Paris infers locale='western' with empty avoid[]",
    euroInThaiCtx.active
      && euroInThaiCtx.locale === "western"
      && euroInThaiCtx.queryQualifier === "london"
      && euroInThaiCtx.avoid.length === 0,
    JSON.stringify(euroInThaiCtx),
  );
  const euroExpanded = capManagedQueriesForKeyword(
    expandQueriesWithCulturalContext(["city street rain", "historic bridge"], euroInThaiCtx),
  );
  check(
    "Western locale prepends place qualifier ('london city street rain') and retains unmodified fallback",
    euroExpanded[0] === "london city street rain" && euroExpanded[1] === "city street rain",
    JSON.stringify(euroExpanded),
  );

  // 5. Explicit user brollRegionPreference ALWAYS wins (returns { active: false })
  for (const explicit of ["thai", "asian", "european", "global", "no-people"] as const) {
    const overridden = inferCulturalBrollContext({
      script: "พาเดินเที่ยวโตเกียว ประเทศญี่ปุ่น",
      explicitRegion: explicit,
    });
    check(
      `explicit brollRegionPreference="${explicit}" disables automatic cultural inference`,
      overridden.active === false,
    );
  }

  // 6. Stock Mood guard: suppresses asian-default, but still preserves explicit Japan place cue
  const ghostMood: ResolvedStockMood = { packId: "thai-ghost", ...stylePack("thai-ghost").stockMood };
  const moodOnGeneralThai = inferCulturalBrollContext({
    script: "เรื่องลี้ลับในบ้านร้างกลางป่าลึกที่ไม่มีใครกล้าเข้าไปตอนกลางคืน",
    stockMood: ghostMood,
  });
  const moodOnJapan = inferCulturalBrollContext({
    script: "ตำนานเรื่องลี้ลับในโตเกียว ประเทศญี่ปุ่น ยามเที่ยงคืน",
    stockMood: ghostMood,
  });
  check("pinned stockMood disables asian-default regional inference", moodOnGeneralThai.active === false);
  check(
    "pinned stockMood still preserves explicit Japan place cue gently",
    moodOnJapan.active && moodOnJapan.locale === "japan",
  );
}

async function main() {
  verifyHero67AuditReport();
  verifyAutoBrollPacingCap();
  await verifyStockDeduplication();
  verifyCulturalLocaleRelevance();

  if (failures > 0) {
    console.error(`\n${failures} check(s) FAILED`);
    process.exit(1);
  }
  console.log("\nAll HERO-126 & HERO-67 verification checks passed.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
