// Offline only. No job, file path, URL, or customer input is accepted.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lintClipSample } from "../src/lib/ops-clip-quality-audit";
import { pairExports, summarize, unchangedCenter, type Render, type Burn } from "./hero-179-visible-repeat";

const still = "testsrc2=s=360x320:r=10:d=0.1,loop=loop=39:size=1:start=0,setpts=N/(10*TB)";
const fixed = still + ",crop=180:320:0:0";
const crops = still + ",crop=180:320:x='60*floor(t)':y=0";
const moving = "testsrc2=s=360x320:r=10:d=4,crop=180:320:x='40*t':y=0";
const cuts = ["red", "green", "blue", "white"].map((color, i) =>
  `color=${color}:s=180x320:r=10:d=1[c${i}]`).join(";") + ";[c0][c1][c2][c3]concat=n=4:v=1:a=0";

// Four seconds, one labelled shot each second. Text changes outside the central crop.
function burn(source: string, caption: boolean) {
  const labels = ["ONE", "TWO", "THREE", "FOUR"].map((word, i) =>
    `,drawtext=text=${word}:fontsize=24:fontcolor=white:box=1:boxcolor=black:x=20:y=265:enable='eq(floor(t),${i})'`).join("");
  return execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", source + (caption ? labels : ""),
    "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "-"]);
}

// Labels describe the center only. Origin is supplied by each fixture, never inferred from pixels.
const fixtures = [
  { owner: 1, source: fixed, origin: "automatic", repeat: true, asset: true },
  { owner: 1, source: moving, origin: "automatic", repeat: false, asset: false },
  { owner: 2, source: crops, origin: "explicit", repeat: false, asset: true },
  { owner: 2, source: fixed, origin: "explicit", repeat: true, asset: true, locked: true },
  { owner: 3, source: fixed, origin: "unknown", repeat: true, asset: true, caption: true },
  { owner: 4, source: cuts, origin: "unknown", repeat: false, asset: false },
  { owner: 5, source: fixed, origin: "automatic", repeat: true, asset: false, aliases: true, locked: true },
] as const;
const renders: Render[] = [];
const burns: Burn[] = [];
for (const [i, row] of fixtures.entries()) {
  const videoId = i % 2 ? i + 1 : null;
  const parentJobId = i + 100;
  renders.push({ owner: row.owner, videoId, parentJobId, origin: row.origin, locked: "locked" in row });
  burns.push({ owner: row.owner, videoId, sourceJobId: videoId ? null : parentJobId, id: i + 1 });
}
// Retry, second successful export, foreign owner, absent source, ambiguous match and missing keys.
burns.push({ ...burns[0] }, { ...burns[0], id: 8 }, { ...burns[0], owner: 9, id: 9 },
  { ...burns[0], sourceJobId: 999, id: 10 }, { ...burns[0], videoId: 99, id: 11 },
  { ...burns[0], sourceJobId: null, id: 12 });
renders.push({ ...renders[0], videoId: 99, parentJobId: 200 }, { ...renders[0], videoId: 99, parentJobId: 201 });
const { matched, ...stats } = pairExports(burns, renders);
assert.deepEqual(stats, { duplicateRows: 1, repeatExports: 1, unmatched: 3, ambiguous: 1 });
assert.equal(matched.length, 8);
const findings = matched.map(({ render }) => {
  const row = fixtures[render.parentJobId - 100];
  const bgVideos = Array.from({ length: 4 }, (_, i) => ({
    start: i, end: i + 1, clipOffset: row.source === moving ? i : 0,
    src: `/fixture/${row.source === cuts || "aliases" in row ? i : 0}.mp4`,
  }));
  const audit = lintClipSample({ rawId: "synthetic", renderConfig: { bgVideos } });
  const asset = audit.defects.some(d => d.code === "broll_repeated_asset");
  const mp4 = burn(row.source, "caption" in row);
  const repeated = unchangedCenter(mp4);
  assert.equal(asset, row.asset);
  assert.equal(repeated, row.repeat);
  return { render, repeated, asset };
});
const summary = summarize(findings);
assert.deepEqual(summary, {
  automatic: { creators: 2, exports: 4, repeatedCreators: 2, repeatedExports: 3, assetFlags: 2, eligible: 2 },
  explicit: { creators: 1, exports: 2, repeatedCreators: 1, repeatedExports: 1, assetFlags: 2, eligible: 0 },
  unknown: { creators: 2, exports: 2, repeatedCreators: 1, repeatedExports: 1, assetFlags: 1, eligible: 0 },
});
console.log({ stats, summary });
