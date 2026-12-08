// HERO-173: a generated still that stays on screen longer than 4.5 s is shown as two
// shots of the same picture (a wide move, then a closer framing) instead of one long hold.
// No new image is generated, so the clip costs the same.
//
// Run: npx tsx scripts/verify-hero-173-still-two-shots.ts  (also: npm run verify:hero-173)
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs";
import os from "os";
import path from "path";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { applyKenBurns, kenBurnsMotionExpressions } from "../src/lib/broll-asset-lib";
import {
  HERO_AI_BROLL_MAX_SHOT_SEC,
  planHeroAiWindowGeneration,
  secondShotAtSecForWindow,
} from "../src/lib/hero-ai-broll";
import { materializeRetainedBrandImage } from "../src/lib/retained-brand-image.server";

const execFileAsync = promisify(execFile);

let failures = 0;
const check = (name: string, cond: boolean, detail = "") => {
  console.log(`${cond ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!cond) failures++;
};

async function makeTestStill(outPath: string): Promise<void> {
  // A white square in the middle of a black 9:16 canvas: its on-screen width is the zoom.
  await execFileAsync(getFfmpegPath(), [
    "-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:d=1",
    "-vf", "drawbox=x=340:y=760:w=400:h=400:color=white:t=fill",
    "-frames:v", "1", outPath,
  ]);
}

async function squareWidthAt(mp4Path: string, atSec: number): Promise<number> {
  let stderr = "";
  try {
    const res = await execFileAsync(getFfmpegPath(), [
      "-y", "-ss", String(atSec), "-i", mp4Path, "-frames:v", "1",
      "-vf", "bbox=min_val=200", "-f", "null", "-",
    ]);
    stderr = res.stderr ?? "";
  } catch (err: unknown) {
    stderr = (err as { stderr?: string }).stderr ?? "";
  }
  const matches = [...stderr.matchAll(/w:(\d+)\s+h:(\d+)/g)];
  const last = matches[matches.length - 1];
  if (!last) throw new Error(`could not read the square at ${atSec}s:\n${stderr.slice(-800)}`);
  return Number(last[1]);
}

async function main() {
  // 1. Where the second shot starts.
  check("the limit is the top of the 2.5–4.5 s pacing band", HERO_AI_BROLL_MAX_SHOT_SEC === 4.5);
  check("a 3 s still keeps one shot", secondShotAtSecForWindow(3) === null);
  check("a 4.5 s still keeps one shot", secondShotAtSecForWindow(4.5) === null);
  check("a 4.6 s still cuts in the middle", secondShotAtSecForWindow(4.6) === 2.3);
  const longCut = secondShotAtSecForWindow(7.7);
  check(
    "a 7.7 s still cuts in the middle, on a whole frame",
    longCut !== null && Math.abs(longCut - 3.85) < 1 / 30 && Number.isInteger(Math.round(longCut * 30 * 1e6) / 1e6),
    `got ${longCut}`,
  );
  check("a broken duration keeps one shot", secondShotAtSecForWindow(Number.NaN) === null);

  // 2. The plan only cuts when the caller asks for it.
  const durations = [3, 4.5, 4.6, 7.7];
  const keywords = durations.map((_, index) => `scene ${index + 1}`);
  const untouched = planHeroAiWindowGeneration(keywords, durations);
  check(
    "a plan made the old way has no second shot (chapters a customer counted stay one move)",
    untouched.every((item) => item.secondShotAtSec === null),
  );
  const split = planHeroAiWindowGeneration(keywords, durations, { splitLongStills: true });
  check(
    "a plan with the split on cuts only the stills longer than 4.5 s",
    JSON.stringify(split.map((item) => item.secondShotAtSec === null)) === JSON.stringify([true, true, false, false]),
    JSON.stringify(split.map((item) => item.secondShotAtSec)),
  );
  check(
    "the split changes neither the clip length nor the number of images",
    split.length === untouched.length
      && split.every((item, index) => item.kenBurnsDurationSec === untouched[index].kenBurnsDurationSec),
  );

  // 3. The motion: one shot is exactly today's move.
  const single = kenBurnsMotionExpressions(150, null);
  check(
    "one shot is the move that shipped before",
    single.z === "min(zoom+0.001000000,1.15)"
      && single.x === "iw/2-(iw/zoom/2)"
      && single.y === "ih/2-(ih/zoom/2)",
    JSON.stringify(single),
  );
  const twoShot = kenBurnsMotionExpressions(240, 105);
  check("two shots switch on the cut frame", twoShot.z.includes("lt(on,105)") && twoShot.y.includes("lt(on,105)"));
  check(
    "a cut on the first or last frames is ignored",
    JSON.stringify(kenBurnsMotionExpressions(240, 0)) === JSON.stringify(kenBurnsMotionExpressions(240, null))
      && JSON.stringify(kenBurnsMotionExpressions(240, 239)) === JSON.stringify(kenBurnsMotionExpressions(240, null)),
  );

  // 4. A saved image that is reused gets the same cut as a new one.
  const seen: Array<{ durationSec: unknown; options: unknown }> = [];
  await materializeRetainedBrandImage(
    {
      asset: { outputUrl: "https://example.invalid/image.png" } as never,
      imagePath: "/tmp/in.png",
      outputPath: "/tmp/out.mp4",
      durationSec: 8.7,
      secondShotAtSec: 3.85,
    },
    {
      renderRoot: "/tmp",
      exists: () => true,
      copy: () => {},
      download: async () => {},
      renderKenBurns: async (_image: string, _out: string, durationSec?: number, options?: unknown) => {
        seen.push({ durationSec, options });
      },
      validMp4: () => true,
      markNormalized: () => {},
    } as never,
  );
  check(
    "a reused image is rendered with the planned cut",
    seen.length === 1
      && seen[0].durationSec === 8.7
      && (seen[0].options as { secondShotAtSec?: number } | undefined)?.secondShotAtSec === 3.85,
    JSON.stringify(seen),
  );

  // 5. The wiring: only clips whose scene count the system chose are split.
  const orchestrator = fs.readFileSync(path.join(process.cwd(), "src/lib/mcp/orchestrator.ts"), "utf8");
  const stockRoute = fs.readFileSync(path.join(process.cwd(), "src/app/api/videos/fetch-stock/route.ts"), "utf8");
  check(
    "the render asks for the split only when the customer did not count the pictures",
    /!\(input\.targetClipCount && input\.targetClipCount > 0\)\s*\?\s*\{ splitLongStills: true \}/.test(orchestrator),
  );
  check(
    "the stock step plans the split from the request",
    stockRoute.includes("planHeroAiWindowGeneration(keywords, heroWindowDurationsSec, { splitLongStills: splitLongStills === true })"),
  );
  check(
    "new, reused and borrowed images all render the planned cut",
    stockRoute.includes("await applyKenBurns(imagePath, outPath, kenBurnsDurationSec, { secondShotAtSec })")
      && stockRoute.includes("await applyKenBurns(imagePath, outPath, window.kenBurnsDurationSec, { secondShotAtSec: window.secondShotAtSec })")
      && /durationSec: kenBurnsDurationSec,\s*secondShotAtSec,/.test(stockRoute),
  );

  // 6. The real clip: the picture jumps closer at the cut and nowhere else.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero-173-"));
  try {
    const still = path.join(tmpDir, "still.png");
    await makeTestStill(still);
    const oneShot = path.join(tmpDir, "one.mp4");
    const twoShots = path.join(tmpDir, "two.mp4");
    await applyKenBurns(still, oneShot, 8);
    await applyKenBurns(still, twoShots, 8, { secondShotAtSec: 3.5 });

    const oneBefore = await squareWidthAt(oneShot, 3.3);
    const oneAfter = await squareWidthAt(oneShot, 3.7);
    check(
      "without a cut the picture moves smoothly through 3.5 s",
      oneAfter / oneBefore < 1.03,
      `${oneBefore}px → ${oneAfter}px`,
    );

    const twoStart = await squareWidthAt(twoShots, 0.1);
    const twoBefore = await squareWidthAt(twoShots, 3.3);
    const twoAfter = await squareWidthAt(twoShots, 3.7);
    const twoEnd = await squareWidthAt(twoShots, 7.8);
    check("the first shot still pushes in", twoBefore > twoStart, `${twoStart}px → ${twoBefore}px`);
    check(
      "the second shot starts clearly closer than the first one ended",
      twoAfter / twoBefore > 1.1,
      `${twoBefore}px → ${twoAfter}px`,
    );
    check("the second shot pulls back instead of repeating the push", twoEnd < twoAfter, `${twoAfter}px → ${twoEnd}px`);
    check(
      "the second shot never shows more than the first one did at its closest",
      twoEnd > twoBefore,
      `first shot ended at ${twoBefore}px, second shot ends at ${twoEnd}px`,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
