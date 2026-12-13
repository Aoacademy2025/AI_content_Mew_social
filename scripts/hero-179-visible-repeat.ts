// Research helpers for the synthetic HERO-179 fixture matrix only.
import { execFileSync } from "node:child_process";

type Origin = "automatic" | "explicit" | "unknown";
type Media = { owner: number; videoId: number | null };
export type Render = Media & { parentJobId: number; origin: Origin; locked: boolean };
// sourceJobId comes from the parent export VideoJob.inputJson, not the BURN id.
export type Burn = Media & { id: number; sourceJobId: number | null };
type Pair = { burn: Burn; render: Render };

export function pairExports(burns: Burn[], renders: Render[]) {
  const matched: Pair[] = [];
  const seen = new Set<number>();
  const sources = new Set<number>();
  let duplicateRows = 0, repeatExports = 0, unmatched = 0, ambiguous = 0;
  for (const burn of burns) {
    if (seen.has(burn.id)) {
      duplicateRows++;
      continue;
    }
    seen.add(burn.id);
    const matches = renders.filter(render => render.owner === burn.owner && (
      burn.videoId != null ? render.videoId === burn.videoId :
        burn.sourceJobId != null && render.parentJobId === burn.sourceJobId
    ));
    if (!matches.length) unmatched++;
    else if (matches.length > 1) ambiguous++;
    else {
      const render = matches[0];
      if (sources.has(render.parentJobId)) repeatExports++;
      sources.add(render.parentJobId);
      matched.push({ burn, render });
    }
  }
  return { matched, duplicateRows, repeatExports, unmatched, ambiguous };
}

export function unchangedCenter(mp4: Buffer) {
  const pixels = execFileSync("ffmpeg", ["-v", "error", "-i", "pipe:0",
    "-vf", "fps=2,scale=90:160,crop=90:80:0:30,format=gray", "-f", "rawvideo", "-"], { input: mp4 });
  const size = 90 * 80;
  const count = pixels.length / size;
  if (!Number.isInteger(count) || count < 8) throw new Error("Incomplete synthetic sample");
  let similar = 0;
  for (let frame = 1; frame < count; frame++) {
    let distance = 0;
    for (let i = 0; i < size; i++) distance += Math.abs(pixels[i] - pixels[frame * size + i]);
    if (distance / size <= 3) similar++;
  }
  return similar / (count - 1) >= 0.9;
}

export function summarize(findings: { render: Render; repeated: boolean; asset: boolean }[]) {
  return Object.fromEntries((["automatic", "explicit", "unknown"] as const).map(origin => {
    const group = findings.filter(f => f.render.origin === origin);
    const repeated = group.filter(f => f.repeated);
    return [origin, {
      creators: new Set(group.map(f => f.render.owner)).size,
      exports: group.length,
      repeatedCreators: new Set(repeated.map(f => f.render.owner)).size,
      repeatedExports: repeated.length,
      assetFlags: group.filter(f => f.asset).length,
      eligible: repeated.filter(f => origin === "automatic" && !f.render.locked).length,
    }];
  }));
}
