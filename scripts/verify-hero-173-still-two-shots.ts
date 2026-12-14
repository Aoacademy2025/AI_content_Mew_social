// HERO-173: a still that stays on screen longer than 4.5 s is shown as several shots of the
// same picture (a wide move, a closer framing, wide again, ...) instead of one long hold.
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
import { mergeWindowEdits } from "../src/lib/broll-rerender";
import {
  HERO_AI_BROLL_MAX_SHOT_SEC,
  planHeroAiWindowGeneration,
  stillShotsForWindow,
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

async function squareAt(mp4Path: string, atSec: number): Promise<{ width: number; top: number }> {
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
  const matches = [...stderr.matchAll(/y1:(\d+).*?w:(\d+)\s+h:(\d+)/g)];
  const last = matches[matches.length - 1];
  if (!last) throw new Error(`could not read the square at ${atSec}s:\n${stderr.slice(-800)}`);
  return { width: Number(last[2]), top: Number(last[1]) };
}

const squareWidthAt = async (mp4Path: string, atSec: number) => (await squareAt(mp4Path, atSec)).width;

async function main() {
  // 1. How many shots a still gets, and how long each one is.
  check("the limit is the top of the 2.5–4.5 s pacing band", HERO_AI_BROLL_MAX_SHOT_SEC === 4.5);
  check("a 3 s still keeps one shot", stillShotsForWindow(3) === null);
  check("a 4.5 s still keeps one shot", stillShotsForWindow(4.5) === null);
  check("a 4.6 s still is two shots of 2.3 s", JSON.stringify(stillShotsForWindow(4.6)) === JSON.stringify({ count: 2, lengthSec: 2.3 }));
  const twoLong = stillShotsForWindow(7.7);
  check(
    "a 7.7 s still is two shots, cut on a whole frame",
    twoLong !== null && twoLong.count === 2 && Math.abs(twoLong.lengthSec - 3.85) < 1 / 30
      && Number.isInteger(Math.round(twoLong.lengthSec * 30 * 1e6) / 1e6),
    JSON.stringify(twoLong),
  );
  check("a 9 s still is still two shots", stillShotsForWindow(9)?.count === 2 && stillShotsForWindow(9)?.lengthSec === 4.5);
  check("an 11.5 s still (8 pictures on a 92 s clip) is three shots", stillShotsForWindow(11.5)?.count === 3, JSON.stringify(stillShotsForWindow(11.5)));
  check(
    "no shot of any still runs past 4.5 s",
    [4.6, 6, 9, 9.1, 11.5, 15, 22.4, 30, 61.3, 600].every((sec) => {
      const shots = stillShotsForWindow(sec);
      return shots !== null && shots.lengthSec <= HERO_AI_BROLL_MAX_SHOT_SEC + 1e-9 && shots.lengthSec >= 2.25;
    }),
  );
  check("a broken duration keeps one shot", stillShotsForWindow(Number.NaN) === null);

  // 2. The plan only cuts when the caller asks for it.
  const durations = [3, 4.5, 4.6, 7.7, 11.5];
  const keywords = durations.map((_, index) => `scene ${index + 1}`);
  const untouched = planHeroAiWindowGeneration(keywords, durations);
  check("a plan made the old way has one shot per still", untouched.every((item) => item.shots === null));
  const split = planHeroAiWindowGeneration(keywords, durations, { splitLongStills: true });
  check(
    "a plan with the split on cuts only the stills longer than 4.5 s",
    JSON.stringify(split.map((item) => item.shots?.count ?? 1)) === JSON.stringify([1, 1, 2, 2, 3]),
    JSON.stringify(split.map((item) => item.shots)),
  );
  check(
    "the split changes neither the clip length nor the number of images",
    split.length === untouched.length
      && split.every((item, index) => item.kenBurnsDurationSec === untouched[index].kenBurnsDurationSec),
  );

  // 3. The motion: one shot is exactly the move that shipped before.
  const single = kenBurnsMotionExpressions(150, null);
  check(
    "one shot is the move that shipped before",
    single.z === "min(zoom+0.001000000,1.15)"
      && single.x === "iw/2-(iw/zoom/2)"
      && single.y === "ih/2-(ih/zoom/2)",
    JSON.stringify(single),
  );
  const threeShot = kenBurnsMotionExpressions(375, { count: 3, lengthSec: 3.5 });
  check(
    "several shots change framing every shot length and stay on the last one to the end of the clip",
    threeShot.z.includes("min(floor(on/105),2)") && threeShot.y.includes("min(floor(on/105),2)"),
    JSON.stringify(threeShot),
  );
  check(
    "a plan that cannot be cut is rendered as one shot",
    [{ count: 1, lengthSec: 3 }, { count: 2, lengthSec: 0 }, { count: 2, lengthSec: 8 }, { count: Number.NaN, lengthSec: 3 }]
      .every((shots) => JSON.stringify(kenBurnsMotionExpressions(240, shots)) === JSON.stringify(kenBurnsMotionExpressions(240, null))),
  );

  // 4. A saved image that is reused gets the same shots as a new one.
  const seen: Array<{ durationSec: unknown; options: unknown }> = [];
  await materializeRetainedBrandImage(
    {
      asset: { outputUrl: "https://example.invalid/image.png" } as never,
      imagePath: "/tmp/in.png",
      outputPath: "/tmp/out.mp4",
      durationSec: 8.7,
      shots: { count: 2, lengthSec: 3.85 },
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
    "a reused image is rendered with the planned shots",
    seen.length === 1
      && seen[0].durationSec === 8.7
      && JSON.stringify((seen[0].options as { shots?: unknown } | undefined)?.shots) === JSON.stringify({ count: 2, lengthSec: 3.85 }),
    JSON.stringify(seen),
  );

  // 5. The wiring.
  const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), "utf8");
  const orchestrator = read("src/lib/mcp/orchestrator.ts");
  const stockRoute = read("src/app/api/videos/fetch-stock/route.ts");
  const configRoute = read("src/app/api/videos/generate-config/route.ts");
  check(
    "a clip made from a script always asks for the split, whether or not a picture count is set",
    /\n\s+splitLongStills: true,\n/.test(orchestrator) && !/targetClipCount > 0\)\s*\?\s*\{ splitLongStills/.test(orchestrator),
  );
  check(
    "the stock step plans the split from the request",
    stockRoute.includes("planHeroAiWindowGeneration(keywords, heroWindowDurationsSec, { splitLongStills: splitLongStills === true })"),
  );
  check(
    "new, reused and borrowed generated pictures all render the planned shots",
    stockRoute.includes("await applyKenBurns(imagePath, outPath, kenBurnsDurationSec, { shots })")
      && stockRoute.includes("await applyKenBurns(imagePath, outPath, window.kenBurnsDurationSec, { shots: window.shots })")
      && /durationSec: kenBurnsDurationSec,\s*shots,/.test(stockRoute),
  );
  check(
    "a still in a mixed-source clip is planned from its own scene length",
    stockRoute.includes("const slotShots = splitLongStills === true ? stillShotsForWindow(slotWindowDurSec ?? 0) : null;"),
  );
  check(
    "vault stills, all 7 stock photo providers and generated pictures in a mixed-source clip render those shots",
    (stockRoute.match(/await applyKenBurns\(imagePath, outPath, slotKbDurationSec, \{ shots: slotShots \}\);/g) ?? []).length === 2
      && stockRoute.includes("tryUnsplashKenBurns(query, unsplashKey!, imagePath, outPath, slotKbDurationSec, slotShots)")
      && stockRoute.includes("tryPexelsPhotoKenBurns(query, pexelsKey!, imagePath, outPath, usedAutoMixPhotoIds, slotKbDurationSec, slotShots)")
      && stockRoute.includes("tryPixabayPhotoKenBurns(query, pixabayKey!, imagePath, outPath, usedAutoMixPhotoIds, slotKbDurationSec, slotShots)")
      && stockRoute.includes("tryFlickrKenBurns(query, flickrKey!, imagePath, outPath, slotKbDurationSec, slotShots)")
      && stockRoute.includes("tryWikimediaKenBurns(query, imagePath, outPath, slotKbDurationSec, slotShots)")
      && stockRoute.includes("tryNasaKenBurns(query, imagePath, outPath, slotKbDurationSec, slotShots)")
      && stockRoute.includes("tryMetKenBurns(query, imagePath, outPath, slotKbDurationSec, slotShots)"),
  );
  check(
    "mixed-source photo slots mark every cut still with stillShotMark(slotShots) and allow up to 60s windows",
    !stockRoute.includes('provider === "pexels-photo" || provider === "pixabay-photo" ? slotShots : null')
      && stockRoute.includes("Math.min(60, Math.ceil((typeof slotWindowDurSec"),
  );
  check(
    "every still rendered as several shots says so on its result, and the scene keeps that mark",
    (stockRoute.match(/\.\.\.stillShotMark\(/g) ?? []).length >= 7
      && configRoute.includes("stillShotCount: sv.stillShotCount,"),
    String((stockRoute.match(/\.\.\.stillShotMark\(/g) ?? []).length),
  );

  // 5b. The mark describes one rendered clip, so it must not outlive that clip.
  const swapped = mergeWindowEdits(
    [
      { src: "/api/stocks/a.mp4", start: 0, end: 9, provider: "runpod", stillShotCount: 2 },
      { src: "/api/stocks/b.mp4", start: 9, end: 18, provider: "runpod", stillShotCount: 2 },
    ],
    [{ index: 0, src: "/api/stocks/replacement.mp4" }],
  );
  check(
    "a scene whose picture is replaced drops the mark, and an untouched scene keeps it",
    "bgVideos" in swapped
      && swapped.bgVideos[0].stillShotCount === undefined
      && swapped.bgVideos[1].stillShotCount === 2,
    JSON.stringify(swapped),
  );

  // 6. The real clip: the picture changes framing at each cut and nowhere else.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero-173-"));
  try {
    const still = path.join(tmpDir, "still.png");
    await makeTestStill(still);
    const oneShot = path.join(tmpDir, "one.mp4");
    const twoShots = path.join(tmpDir, "two.mp4");
    const fourShots = path.join(tmpDir, "four.mp4");
    await applyKenBurns(still, oneShot, 8);
    await applyKenBurns(still, twoShots, 8, { shots: { count: 2, lengthSec: 3.5 } });
    await applyKenBurns(still, fourShots, 13, { shots: { count: 4, lengthSec: 3 } });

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

    // Four shots of 3 s: wide, close (upper), wide, close (lower); the last runs to the end.
    const second = await squareAt(fourShots, 4.5);
    const secondEnd = await squareAt(fourShots, 5.8);
    const third = await squareAt(fourShots, 6.2);
    const thirdEnd = await squareAt(fourShots, 8.8);
    const fourth = await squareAt(fourShots, 9.3);
    const tail = await squareAt(fourShots, 12.6);
    check("the third shot cuts back out to the wide framing", secondEnd.width / third.width > 1.1, `${secondEnd.width}px → ${third.width}px`);
    check("the third shot pushes in again", thirdEnd.width > third.width, `${third.width}px → ${thirdEnd.width}px`);
    check("the fourth shot cuts in close again", fourth.width / thirdEnd.width > 1.1, `${thirdEnd.width}px → ${fourth.width}px`);
    check(
      "the two close shots frame different parts of the picture",
      Math.abs(fourth.top - second.top) > 60,
      `second shot top ${second.top}px, fourth shot top ${fourth.top}px`,
    );
    check("the last shot holds its framing to the end of the clip", tail.width / fourth.width > 0.85 && tail.width <= fourth.width, `${fourth.width}px → ${tail.width}px`);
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
