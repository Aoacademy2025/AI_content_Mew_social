/** Compare the shared player with real 360 × 640 files. CLIP_SHOTS keeps preview (left) and export (right). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import type { HTTPRequest } from "puppeteer";
import { coverProbedBrollTimeline } from "../src/lib/broll-coverage";
import { mergeWindowEdits, type WindowEdit } from "../src/lib/broll-rerender";
import { buildCutawayCompositeFilter } from "../src/lib/cutaway-composite";
import { planCutawayRecomposite } from "../src/lib/cutaway-plan";
import { renderFastBrollComposition } from "../src/lib/render/fast-broll-compositor";
import type { BrollVideo, ShortVideoConfig } from "../src/remotion/types";
import { openHarness } from "./clip-browser-harness.mts";

const view = `
import { useLayoutEffect, useRef } from "react";
import { windowsNow } from "./src/lib/broll-windows-now";
import { StagedBrollPreview } from "./src/app/(dashboard)/video-editor/_v2/StagedBrollPreview";
function View({ props: { config, edits, transition, frame, presenter, playing = false } }) {
  const videoRef = useRef(null);
  useLayoutEffect(() => { if (videoRef.current) videoRef.current.currentTime = (frame + .1) / 30; }, [frame]);
  if (!config) return null;
  const waiting = new Map(edits.map(({ index, start, end, ...rest }) => [index, { ...rest, startSec: start, endSec: end }]));
  const spans = config.bgVideos.map(({ start, end }, index) => ({ index, startMs: start * 1000, endMs: end * 1000 }));
  return <div id="screen" style={{ width: 360, height: 640, position: "relative" }}>
    <video ref={videoRef} src="/renders/base.mp4" muted playsInline />
    <StagedBrollPreview config={config} presenter={presenter} transition={transition} timeMs={frame * 1000 / 30}
      playing={playing} spans={windowsNow(config.bgVideos, waiting, spans)} edits={waiting} videoRef={videoRef} />
  </div>;
}`;
const harness = await openHarness({ view });
const root = process.cwd();
const dir = mkdtempSync(join(tmpdir(), "picture-preview-"));
const files = join(dir, "public/renders");
const shots = process.env.CLIP_SHOTS && resolve(process.env.CLIP_SHOTS);
mkdirSync(files, { recursive: true });
process.chdir(dir);
process.on("exit", () => { process.chdir(root); rmSync(dir, { recursive: true, force: true }); });
const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 32 << 20 });
const width = 360, height = 640, fps = 30;
const raw = { width, height, channels: 3 as const };
const bytes = width * height * 3;
const media = (name: string, colour: string, wide = false, photo = false) => {
  const source = `color=c=0x${colour}:s=${wide ? "640x360" : "360x640"}:r=30:d=8`;
  const marks = "drawbox=x=0:y=0:w=iw:h=ih:t=22:c=yellow,drawbox=x=iw*.42:y=ih*.23:w=iw*.14:h=ih*.12:t=fill:c=white";
  ffmpeg("-f", "lavfi", "-i", source, "-vf", marks + (photo ? "" : ",drawbox=x=iw*.4:y=ih*.6:w=iw*.2:h=ih*.2:t=fill:c=black:enable='gte(t,1)'"),
    ...(photo ? ["-frames:v", "1"] : ["-c:v", "libx264", "-threads", "2", "-g", "15"]), join(files, name));
  return "/renders/" + name;
};
const wide = media("wide.mp4", "c92630", true);
const tall = media("tall.mp4", "226bca");
const still = media("still.png", "249837", false, true);
const person = media("person.mp4", "ad42ad");
const base: BrollVideo[] = [tall, wide, tall, wide, tall, still].map((src, i) => ({
  src, start: i * 2, end: i * 2 + 2, sourceIndex: i, clipDuration: 8, ...(src === still && { stillImage: true }),
}));
const config: ShortVideoConfig = { bgVideos: base, brollTransition: "cut", voiceFile: "", voiceVolume: 1, keywordPopups: [], durationInFrames: 360 };

async function render(name: string, windows: BrollVideo[], transition: "cut" | "dissolve", speaker = false) {
  const coverage = coverProbedBrollTimeline(windows.map(asset => ({ asset, actualDurationSec: 8, probeRequired: true })), 12, fps);
  assert.ok(coverage.complete);
  const outputLocation = join(files, name + ".mp4");
  const result = await renderFastBrollComposition({
    jobId: "comparison", cfg: { ...config, bgVideos: coverage.segments, brollTransition: transition }, width, height, fps,
    rendersDir: files, outputLocation, env: { ...process.env, FAST_BROLL_CACHE_DIR: join(dir, "cache") },
  });
  assert.equal(result.status, "rendered", JSON.stringify(result));
  if (!speaker) return outputLocation;
  const { personRanges } = planCutawayRecomposite(windows, [], base);
  const graph = buildCutawayCompositeFilter(personRanges);
  assert.ok(graph);
  const composed = join(files, "composed.mp4");
  ffmpeg("-i", outputLocation, "-i", join(files, "person.mp4"), "-filter_complex", graph + ";[out]scale=360:640[small]",
    "-map", "[small]", "-threads", "2", "-preset", "ultrafast", composed);
  return composed;
}

harness.check("Edited windows, edges, playback offsets and seams match FFmpeg", async () => {
  await render("base", base, "cut");
  const { page, change, close } = await harness.open("ready", { size: [360, 640], netErrors: true });
  const errors: string[] = [];
  const look = async () => sharp(await page.screenshot({ clip: { x: 0, y: 0, width, height } })).removeAlpha().raw().toBuffer();
  const differs = (preview: Buffer, file: Buffer) => {
    let total = 0, missed = 0;
    for (let at = 0; at < bytes; at += 3) {
      const distance = Math.max(...[0, 1, 2].map(c => Math.abs(file[at + c] - preview[at + c])));
      total += distance;
      if (distance > 65) missed++;
    }
    return { mean: total / (width * height), missed: missed / (width * height) };
  };
  // Colours: ffmpeg 6 (CI) converts stills up to 9 levels further from Chrome than ffmpeg 8. Shapes and moments: `missed`.
  const wrong = ({ mean, missed }: ReturnType<typeof differs>) => mean > 24 || missed > .045;
  async function compare(name: string, edits: WindowEdit[], frames: number[], transition: "cut" | "dissolve" = "cut", speaker = false) {
    const merged = mergeWindowEdits(base, edits);
    if ("error" in merged) throw new Error(merged.error);
    const output = await render(name, merged.bgVideos as unknown as BrollVideo[], transition, speaker);
    const rendered = ffmpeg("-i", output, "-vf", "select='" + frames.map(n => `eq(n,${n})`).join("+") + "'",
      "-vsync", "0", "-pix_fmt", "rgb24", "-f", "rawvideo", "-");
    assert.equal(rendered.length, bytes * frames.length);
    for (const [i, frame] of frames.entries()) {
      await change({ props: { config, edits, transition, frame, presenter: speaker ? { src: person, ranges: [] } : undefined } });
      await page.waitForFunction(() => [...document.querySelectorAll("video")].every(video => video.readyState >= 2 && !video.seeking)
        && [...document.querySelectorAll("img")].every(image => image.naturalWidth > 0));
      assert.ok(await page.$$eval("#screen video[data-staged-broll-preview]", videos => videos.length <= 2));
      const file = rendered.subarray(i * bytes, (i + 1) * bytes);
      // Chrome says a seek has ended a moment before its frame is on screen, so a pair that differs is looked at again.
      let preview = await look();
      let off = differs(preview, file);
      for (let again = 0; again < 8 && wrong(off); again++) {
        await new Promise(next => setTimeout(next, 150));
        preview = await look();
        off = differs(preview, file);
      }
      if (shots) await sharp({ create: { width: width * 2, height, channels: 3, background: "black" } })
        .composite([{ input: preview, raw, left: 0, top: 0 }, { input: file, raw, left: width, top: 0 }])
        .png().toFile(join(shots, name + "-" + frame + ".png"));
      const line = `${name} frame ${frame} mean peak channel error ${off.mean.toFixed(1)}, over 65 at ${(100 * off.missed).toFixed(2)}%`;
      console.log(line);
      if (wrong(off)) {
        errors.push(line);
        // Which side is wrong: what each decoder holds beside what the page and the file show at the mark that comes after 1 s.
        const mark = (418 * width + 180) * 3;
        const held = () => page.$$eval("#screen video[data-staged-broll-preview]", videos => videos.map(element => {
          const video = element as HTMLVideoElement;
          const canvas = Object.assign(document.createElement("canvas"), { width: 100, height: 100 });
          const context = canvas.getContext("2d")!;
          context.drawImage(video, 0, 0, 100, 100);
          return { src: video.src.split("/").pop(), at: video.currentTime, of: video.duration, ready: video.readyState, seeking: video.seeking,
            shown: video.checkVisibility({ opacityProperty: true }), mark: [...context.getImageData(50, 70, 1, 1).data.slice(0, 3)] };
        }));
        console.log("  file", [...file.subarray(mark, mark + 3)], "page", [...preview.subarray(mark, mark + 3)], "videos", JSON.stringify(await held()));
        await page.$$eval("#screen video[data-staged-broll-preview]", videos => videos.forEach(video => { (video as HTMLVideoElement).currentTime += .002; }));
        await new Promise(next => setTimeout(next, 500));
        const moved = await look();
        console.log("  after one more seek: page", [...moved.subarray(mark, mark + 3)], "videos", JSON.stringify(await held()));
      }
    }
  }
  try {
    // Hold requests before the first frame. A bad response must leave the same film on screen.
    const show = (src: string, frame = 10) => change({ props: { config, edits: [{ index: 0, src }], transition: "cut", frame } });
    const original = async (frame: number) => {
      await change({ props: { config, edits: [], transition: "cut", frame } });
      await page.waitForFunction(() => {
        const video = document.querySelector<HTMLVideoElement>("#screen > video")!;
        return video.readyState >= 2 && !video.seeking;
      });
      return look();
    };
    const later = await original(45);
    const film = await original(10);
    const covered: string[] = [];
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    await page.setRequestInterception(true);
    const intercept = async (request: HTTPRequest) => {
      if (request.url().includes("slow.mp4")) await hold;
      if (request.url().includes("never.mp4")) return;
      await request.continue(request.url().includes("slow.mp4") ? { url: request.url().replace("slow.mp4", "wide.mp4") } : {});
    };
    page.on("request", intercept);
    for (const name of ["missing", "never", "slow"]) {
      await show("/renders/" + name + ".mp4");
      if (name === "missing") await page.waitForFunction(() => !!document.querySelector<HTMLVideoElement>("[data-staged-broll-preview]")?.error);
      if (differs(await look(), film).mean >= 2) covered.push(name);
    }
    release();
    const waitForPicture = () => page.waitForFunction(() => {
      const video = document.querySelector<HTMLVideoElement>("[data-staged-broll-preview]")!;
      return video.readyState >= 2 && !video.seeking && video.checkVisibility({ opacityProperty: true });
    });
    await waitForPicture();
    const marker = (pixels: Buffer) => pixels[(450 * width + 180) * 3];
    assert.ok(marker(await look()) > 100, "the red picture comes in");
    await page.$eval("[data-staged-broll-preview]", video => {
      Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
      video.dispatchEvent(new Event("waiting"));
    });
    await show("/renders/slow.mp4", 45);
    if (differs(await look(), later).mean >= 2) covered.push("stalled seek");
    await page.$eval("[data-staged-broll-preview]", video => {
      Reflect.deleteProperty(video, "readyState");
      video.dispatchEvent(new Event("canplay"));
    });
    await waitForPicture();
    assert.ok(marker(await look()) < 30, "the second frame has its black marker");
    assert.deepEqual(covered, [], "the film must stay visible until the new frame is ready");
    page.off("request", intercept);
    await page.setRequestInterception(false);

    await compare("fit-off-move-split", [
      { index: 0, src: wide, clipDuration: 8, fit: "cover" }, { index: 1, fit: "contain" }, { index: 2, enabled: false },
      { index: 3, end: 8.5 }, { index: 4, start: 8.5 }, { index: 6, splitFrom: 5, start: 11, src: wide, clipDuration: 8 },
    ], [29, 59, 60, 91, 119, 120, 179, 180, 239, 240, 254, 255, 299, 300, 329, 330, 354]);
    await compare("delete-dissolve-cut", [
      { index: 0, transition: "dissolve" }, { index: 2, removed: true }, { index: 3, transition: "cut" }, { index: 5, movement: "left" },
    ], [59, 60, 64, 68, 119, 120, 179, 180, 239, 240, 244, 299, 300, 329, 359], "dissolve");
    await compare("transition-only", [{ index: 0, transition: "dissolve" }], [59, 60, 61, 64, 67, 68]);
    await compare("new-contain", [{ index: 0, src: wide, fit: "contain", clipDuration: 8 }], [15, 35]);
    await compare("speaker", [{ index: 0, enabled: true }, { index: 1, enabled: false }], [59, 60, 91, 119, 120, 121], "cut", true);
    assert.deepEqual(errors, []);

    await change({ props: { config, edits: [{ index: 1, fit: "contain" }], transition: "cut", frame: 48, playing: true } });
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>("video[data-staged-broll-preview]")?.readyState ?? 0) >= 2);
    const ready = await page.$("video[data-staged-broll-preview]");
    await page.$eval("#screen > video", video => (video as HTMLVideoElement).play());
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>("#screen > video")!.currentTime > 2.25);
    assert.ok(await ready!.evaluate(video => video.isConnected && video.checkVisibility({ opacityProperty: true })
      && (video as HTMLVideoElement).readyState >= 2), "the preloaded video continues through the cut");
  } finally { await close(); }
});
await harness.finish();
