import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileBrandVisualPrompt } from "../src/lib/brand-visual-system";
import {
  applySceneContentPolicy,
  sceneContentPolicyFromPreference,
  sceneContentPolicyPromptBlock,
} from "../src/lib/scene-content-policy";

const baseBeat = {
  beatKey: "window-0",
  sourceExcerpt: "A founder explains a better workflow in a coffee shop.",
  subject: "a founder and a laptop",
  action: "the founder points to one clear workflow on the laptop",
  setting: "a neighborhood coffee shop",
  emotion: "focused optimism",
  emphasis: "the practical workflow",
};

const thai = applySceneContentPolicy([baseBeat], "thai");
assert.equal(thai.warnings.length, 0);
assert.match(thai.beats[0].subject, /Thai or Southeast Asian/);
assert.match(thai.beats[0].setting, /Thai local context/);

const compiledThai = compileBrandVisualPrompt({
  visualFormatId: "simple-editorial-story",
  contentDomain: "creator workflow",
  treatment: "clear and encouraging",
  visualBeat: { ...thai.beats[0], phase: "hook" },
});
assert.match(compiledThai.positive, /Thai or Southeast Asian/);
assert.match(compiledThai.positive, /Thai local context/);
assert.match(compiledThai.positive, /full-frame flat editorial story illustration/i);

const objectOnly = applySceneContentPolicy([{
  ...baseBeat,
  subject: "a red savings jar and three coins",
  action: "one coin rests beside the jar",
  setting: "a clean tabletop",
  emphasis: "the first saved coin",
  policyApplicability: "not-applicable" as const,
}], "thai");
assert.equal(objectOnly.beats[0].subject, "a red savings jar and three coins");
assert.equal(objectOnly.beats[0].setting, "a clean tabletop");
assert.doesNotMatch(objectOnly.beats[0].subject, /person|people|Thai/i);

const conflict = applySceneContentPolicy([{
  ...baseBeat,
  sourceExcerpt: "The story begins at Shibuya Crossing in Tokyo.",
  setting: "Shibuya Crossing in Tokyo at night",
  policyApplicability: "story-conflict" as const,
  policyConflict: "The source explicitly names Tokyo.",
}], "thai");
assert.equal(conflict.beats[0].setting, "Shibuya Crossing in Tokyo at night");
assert.equal(conflict.warnings.length, 1);
assert.match(conflict.warnings[0].message, /คงตามเนื้อหาเดิม/);

const noPeople = applySceneContentPolicy([baseBeat], "no-people");
assert.equal(noPeople.beats[0].policyFallbackApplied, true);
assert.doesNotMatch(
  [noPeople.beats[0].subject, noPeople.beats[0].action, noPeople.beats[0].setting, noPeople.beats[0].emphasis].join(" "),
  /\b(?:founder|person|people|man|woman|crowd|team)\b/i,
);
assert.match(noPeople.beats[0].subject, /objects|hands/);

assert.deepEqual(sceneContentPolicyFromPreference("auto"), {
  locale: "narrative",
  people: "narrative",
});
assert.deepEqual(sceneContentPolicyFromPreference("no-people"), {
  locale: "narrative",
  people: "avoid-visible-people",
});
assert.match(sceneContentPolicyPromptBlock(sceneContentPolicyFromPreference("thai")), /WHO and WHERE/);
assert.doesNotMatch(sceneContentPolicyPromptBlock(sceneContentPolicyFromPreference("thai")), /cinematic|documentary/i);

async function verifyWiring() {
  const directory = mkdtempSync(join(tmpdir(), "scene-content-policy-"));
  process.env.DATABASE_URL ||= `file:${join(directory, "test.db")}`;
  const { contentPreflightSourceHash, planNarrativeVisualWindows } = await import("../src/lib/content-preflight.server");
  const narrative = "A founder explains one practical workflow.";
  const defaultHash = contentPreflightSourceHash("creator-script", narrative, { windowCount: 2 });
  const thaiHash = contentPreflightSourceHash("creator-script", narrative, {
    windowCount: 2,
    sceneContentPolicy: sceneContentPolicyFromPreference("thai"),
  });
  const noPeopleHash = contentPreflightSourceHash("creator-script", narrative, {
    windowCount: 2,
    sceneContentPolicy: sceneContentPolicyFromPreference("no-people"),
  });
  assert.notEqual(thaiHash, defaultHash, "changing people/location intent must invalidate the preflight identity");
  assert.notEqual(noPeopleHash, thaiHash, "different scene policies must never share generated assets");

  // Thai without spaces is halved between two words, and an analysis saved before that is still found.
  const unspaced = "ร้านก๋วยเตี๋ยวเรือเจ้านี้เปิดมาตั้งแต่รุ่นคุณยายและยังใช้สูตรเดิมทุกวัน";
  const halves = planNarrativeVisualWindows(unspaced, 2).map((window) => window.text);
  assert.equal(halves.join(""), unspaced);
  const edges = new Set([0]);
  for (const { index, segment } of new Intl.Segmenter("th", { granularity: "word" }).segment(unspaced)) edges.add(index + segment.length);
  assert.ok(halves.length === 2 && edges.has(halves[0].length), `cut inside a word: ${halves.join(" | ")}`);
  // A very long line without a space is cut between words too, and soon.
  const endless = unspaced.repeat(700), began = performance.now();
  const parts = planNarrativeVisualWindows(endless, 2).map((window) => window.text);
  const took = Math.round(performance.now() - began);
  assert.equal(parts.join(""), endless);
  assert.ok(parts.length === 2 && edges.has(parts[0].length % unspaced.length), `cut inside a word at ${parts[0].length}`);
  assert.ok(took < 2_000, `a line of ${endless.length} letters took ${took} ms`);
  const letters = Array.from(unspaced), middle = Math.floor(letters.length / 2);
  assert.equal(
    contentPreflightSourceHash("creator-script", unspaced, { windowCount: 2 }),
    contentPreflightSourceHash("creator-script", unspaced, { windows: [{ text: letters.slice(0, middle).join("") }, { text: letters.slice(middle).join("") }] }),
    "a better cut must not lose the analyses that are already saved",
  );

  const selectorSource = readFileSync("src/app/(dashboard)/video-editor/_v2/BrandVisualSelector.tsx", "utf8");
  assert.match(
    selectorSource,
    /sceneContentPolicy:\s*sceneContentPolicyFromPreference\(\s*settledSceneContentPreference \?\? p\.brollRegionPreference,?\s*\)/,
    "Content Preflight receives the settled people/location preference",
  );
  assert.match(
    selectorSource,
    /const sceneContentPreference = narrative \? p\.brollRegionPreference : null/,
    "an Upload without a transcript has no scene-content work to invalidate",
  );
  assert.match(
    selectorSource,
    /settledTargetClipCount, settledSceneContentPreference, onPreflightStatusChange/,
    "Visual Context reloads only after count and people/location intent settle",
  );

  const jobsRouteSource = readFileSync("src/app/api/videos/jobs/route.ts", "utf8");
  assert.match(jobsRouteSource, /contentPreflightSourceHash\(kind, script,[\s\S]*?sceneContentPolicy/);
  assert.match(jobsRouteSource, /sceneContentPolicy,[\s\S]*?\.\.\.\(kieModel/);

  const stepTwoSource = readFileSync("src/app/(dashboard)/video-editor/_v2/Step2Elements.tsx", "utf8");
  assert.match(stepTwoSource, />คนและสถานที่</);
  assert.match(stepTwoSource, /ใช้ Brand Visual ที่เลือกด้านบนเพียงจุดเดียว/);
  assert.doesNotMatch(stepTwoSource, />แนวภาพ \/ โซนภาพ</);

  console.log("verify-scene-content-policy: PASS policy → preflight → Brand Visual contract and UI clarity");
}

void verifyWiring().catch((error) => {
  console.error(error);
  process.exit(1);
});
