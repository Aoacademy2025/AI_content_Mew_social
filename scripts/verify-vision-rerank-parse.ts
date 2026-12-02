// Verify Gemini 3.x thinking-token output headroom, B-roll vision re-rank JSON
// truncation salvage, and route token/JSON-mode wiring.
// Run: `npx tsx scripts/verify-vision-rerank-parse.ts`

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { effectiveGeminiMaxOutputTokens } from "../src/lib/gemini";
import { parseVisionRerankResponse } from "../src/lib/vision-rerank-parse";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  console.log(`PASS: ${name}`);
  passed++;
}

// 1) Clean JSON
check("clean JSON object", () => {
  assert.deepEqual(
    parseVisionRerankResponse('{"S0":"B","S1":"A","S3":"NONE"}'),
    { S0: "B", S1: "A", S3: "NONE" },
  );
});

// 2) Markdown-fenced JSON + whitespace/case normalization
check("markdown-fenced JSON", () => {
  assert.deepEqual(
    parseVisionRerankResponse('```json\n{\n  "S0": "c",\n  "S2": " A ",\n  "S4": "none"\n}\n```'),
    { S0: "C", S2: "A", S4: "NONE" },
  );
});

// 3) Truncated MAX_TOKENS partial JSON (mid-entry after colon)
check("truncated MAX_TOKENS partial JSON salvages completed pairs", () => {
  assert.deepEqual(
    parseVisionRerankResponse('{"S0":"B","S1":"A","S2":'),
    { S0: "B", S1: "A" },
  );
});

// 4) Truncated mid-string value ("N from "NONE") is not misread as option N
check("truncated unclosed string value is ignored safely", () => {
  assert.deepEqual(
    parseVisionRerankResponse('{"S0":"B","S1":"N'),
    { S0: "B" },
  );
});

// 5) Empty output / whitespace / prose refusal -> {} without throwing
check("empty output returns {} without throwing", () => {
  assert.deepEqual(parseVisionRerankResponse(""), {});
  assert.deepEqual(parseVisionRerankResponse("   \n  "), {});
  assert.deepEqual(parseVisionRerankResponse("Sorry, unable to inspect images."), {});
});

// 6) Malformed JSON with stray brace still salvages completed pairs
check("malformed JSON with inner brace salvages completed pairs", () => {
  assert.deepEqual(
    parseVisionRerankResponse('Here is the result: {"S0":"A", broken} {"S3":"NONE","S5":'),
    { S0: "A", S3: "NONE" },
  );
});

// 7) effectiveGeminiMaxOutputTokens headroom guarantees on Gemini 3.x
check("effectiveGeminiMaxOutputTokens adds >=1024 headroom on Gemini 3.x non-lite", () => {
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-3.8-flash", 200, 0), 1224);
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-3.8-flash", 512, 0), 1536);
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-3.8-flash", 1536, 0), 2048);
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-3.8-flash", 4096, 0), 4096);
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-3.8-flash", 512, 2048), 3072);
  // flash-lite and non-3.x models keep exact requested cap
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-3.5-flash-lite", 200, 0), 200);
  assert.equal(effectiveGeminiMaxOutputTokens("gemini-2.5-flash", 200, 0), 200);
});

// 8) Route token floor, responseMimeType wiring, and Next.js route export hygiene
const ALLOWED_ROUTE_EXPORTS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "runtime",
  "dynamic",
  "revalidate",
  "fetchCache",
  "preferredRegion",
  "maxDuration",
]);

function assertOnlyValidRouteExports(relPath: string, source: string) {
  const exportMatches = [
    ...source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_]+)/gm),
    ...source.matchAll(/^export\s*\{([^}]+)\}/gm),
  ];
  for (const m of exportMatches) {
    const names = m[1].split(",").map((s) => s.trim().split(/\s+as\s+/).pop()!.trim()).filter(Boolean);
    for (const name of names) {
      assert.ok(
        ALLOWED_ROUTE_EXPORTS.has(name),
        `${relPath} exports disallowed Next.js route symbol "${name}"`,
      );
    }
  }
}

check("fetch-stock, align-scenes, and extract-keywords route wiring & export hygiene", () => {
  const fetchStockPath = "src/app/api/videos/fetch-stock/route.ts";
  const alignScenesPath = "src/app/api/videos/align-scenes/route.ts";
  const extractKeywordsPath = "src/app/api/videos/extract-keywords/route.ts";

  const fetchStock = readFileSync(join(process.cwd(), fetchStockPath), "utf8");
  const alignScenes = readFileSync(join(process.cwd(), alignScenesPath), "utf8");
  const extractKeywords = readFileSync(join(process.cwd(), extractKeywordsPath), "utf8");

  // Vision re-rank uses >=1536 floor, responseMimeType: "application/json", and parseVisionRerankResponse
  assert.match(fetchStock, /Math\.max\(1536,\s*groupMap\.length\s*\*\s*24\s*\+\s*512\)/);
  assert.match(fetchStock, /geminiGenerateVision\([\s\S]*?responseMimeType:\s*"application\/json"/);
  assert.match(fetchStock, /parseVisionRerankResponse\(raw\)/);

  // Text ranker uses >=1536 floor and responseMimeType: "application/json"
  assert.match(fetchStock, /Math\.max\(1536,\s*keywords\.length\s*\*\s*20\s*\+\s*512\)/);
  assert.match(fetchStock, /geminiGenerateText\(llmKey,\s*prompt,\s*maxTokens,\s*0,\s*\{\s*responseMimeType:\s*"application\/json"\s*,?\s*\}\)/);

  // align-scenes uses >=1536 floor and responseMimeType: "application/json"
  assert.match(alignScenes, /Math\.max\(1536,\s*scenes\.length\s*\*\s*16\s*\+\s*512\)/);
  assert.match(alignScenes, /responseMimeType:\s*"application\/json"/);

  // extract-keywords callLLM enforces >=1536 floor and conditional JSON mode
  assert.match(extractKeywords, /Math\.max\(1536,\s*maxTokens\)/);
  assert.match(extractKeywords, /jsonMode\s*\?\s*\{\s*responseMimeType:\s*"application\/json"\s*\}\s*:\s*\{\}/);

  assertOnlyValidRouteExports(fetchStockPath, fetchStock);
  assertOnlyValidRouteExports(alignScenesPath, alignScenes);
  assertOnlyValidRouteExports(extractKeywordsPath, extractKeywords);
});

console.log(`\n${passed}/8 passed`);
