/** Compare the shared player with real 360 × 640 files. CLIP_SHOTS keeps preview (left) and export (right). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import type { HTTPRequest, Page } from "puppeteer";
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
  useLayoutEffect(() => {
    const film = videoRef.current;
    if (!film) return;
    film.currentTime = (frame + .1) / 30;
    const id = film.requestVideoFrameCallback((_, meta) => { film.dataset.presented = meta.mediaTime; });
    return () => film.cancelVideoFrameCallback(id);
  }, [frame]);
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

await render("base", base, "cut");
const look = async (page: Page) => sharp(await page.screenshot({ clip: { x: 0, y: 0, width, height } })).removeAlpha().raw().toBuffer();
const marker = (pixels: Buffer) => pixels[(450 * width + 180) * 3];
const waitForPicture = (page: Page) => page.waitForFunction(() => {
  const video = document.querySelector<HTMLVideoElement>("[data-staged-broll-preview]");
  return video && video.readyState >= 2 && !video.seeking && video.checkVisibility({ opacityProperty: true });
});

harness.check("Edited windows, edges, playback offsets and seams match FFmpeg", async () => {
  const { page, change, close } = await harness.open("ready", { size: [360, 640], netErrors: true });
  const errors: string[] = [];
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
      let preview = await look(page);
      let off = differs(preview, file);
      for (let again = 0; again < 8 && wrong(off); again++) {
        await new Promise(next => setTimeout(next, 150));
        preview = await look(page);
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
        const held = () => page.$$eval("#screen video", videos => videos.map(element => {
          const video = element as HTMLVideoElement;
          const canvas = Object.assign(document.createElement("canvas"), { width: 100, height: 100 });
          const context = canvas.getContext("2d")!;
          context.drawImage(video, 0, 0, 100, 100);
          return { src: video.src.split("/").pop(), at: video.currentTime, of: video.duration, ready: video.readyState, seeking: video.seeking,
            presented: video.dataset.presented, shown: video.checkVisibility({ opacityProperty: true }), mark: [...context.getImageData(50, 70, 1, 1).data.slice(0, 3)] };
        }));
        console.log("  file", [...file.subarray(mark, mark + 3)], "page", [...preview.subarray(mark, mark + 3)], "videos", JSON.stringify(await held()));
        await page.$$eval("#screen video", videos => videos.forEach(video => { (video as HTMLVideoElement).currentTime += .002; }));
        await new Promise(next => setTimeout(next, 500));
        const moved = await look(page);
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
      return look(page);
    };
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
      if (differs(await look(page), film).mean >= 2) covered.push(name);
    }
    release();
    await waitForPicture(page);
    const red = await look(page);
    assert.ok(marker(red) > 100, "the red picture comes in");
    await page.$eval("[data-staged-broll-preview]", video => {
      // Hold the decoded image despite a new seek until canplay lets the decoder catch up.
      Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: (video as HTMLVideoElement).currentTime });
      Object.defineProperty(video, "readyState", { configurable: true, value: 1 });
      video.dispatchEvent(new Event("waiting"));
    });
    await show("/renders/slow.mp4", 45);
    if (differs(await look(page), red).mean >= 2) covered.push("stalled seek");
    await page.$eval("[data-staged-broll-preview]", video => {
      Reflect.deleteProperty(video, "currentTime");
      Reflect.deleteProperty(video, "readyState");
      video.dispatchEvent(new Event("canplay"));
    });
    await waitForPicture(page);
    assert.ok(marker(await look(page)) < 30, "the second frame has its black marker");
    page.off("request", intercept);
    await page.setRequestInterception(false);

    assert.deepEqual(covered, [], "keep the film until the first frame, then keep the edited picture");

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

harness.check("The edited picture stays visible when dragged in either direction and during playback", async () => {
  const drag = "/renders/drag.mp4";
  const { page, change, close } = await harness.open("ready", { size: [360, 640] });
  try {
    ffmpeg("-f", "lavfi", "-i", "color=c=0xc92630:s=1080x1920:r=30:d=9",
      "-vf", "drawbox=x=400:y=1200:w=280:h=300:t=fill:c=black:enable='gte(t,1)'",
      "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-g", "250", "-sc_threshold", "0", join(files, "drag.mp4"));
    const show = (frame: number) => change({ props: { config, edits: [{ index: 0, src: drag }], transition: "cut", frame } });
    const covered: string[] = [];
    await show(4);
    await waitForPicture(page);
    const sample = async (name: string, run: () => Promise<void>) => {
      const tracker = await page.evaluateHandle(() => {
        let frames = 0, visible = 0, flips = 0, last = true;
        const read = () => {
          const video = document.querySelector<HTMLVideoElement>("#screen video[data-staged-broll-preview]");
          const shown = !!video?.checkVisibility({ opacityProperty: true });
          frames++;
          if (shown) visible++;
          if (shown !== last) flips++;
          last = shown;
          id = requestAnimationFrame(read);
        };
        let id = requestAnimationFrame(read);
        return () => { cancelAnimationFrame(id); return { frames, visible, flips }; };
      });
      await run();
      const { frames, visible, flips } = await tracker.evaluate(stop => stop());
      await tracker.dispose();
      console.log(`${name}: ${visible}/${frames} visible, ${flips} flips`);
      if (!frames || frames !== visible || flips) covered.push(name);
    };
    for (const step of [1, -1]) {
      await sample(step > 0 ? "forward" : "backward", async () => {
        for (let frame = step > 0 ? 5 : 54; frame >= 4 && frame <= 55; frame += step) {
          await show(frame);
          await new Promise(resolve => setTimeout(resolve, 16));
        }
        await waitForPicture(page);
      });
      assert.ok(step > 0 ? marker(await look(page)) < 30 : marker(await look(page)) > 100, "drag reaches the right frame");
    }
    await sample("playback", async () => {
      await change({ props: { config, edits: [{ index: 0, src: drag }], transition: "cut", frame: 4, playing: true } });
      await page.$eval("#screen > video", video => (video as HTMLVideoElement).play());
      await page.waitForFunction(() => document.querySelector<HTMLVideoElement>("#screen > video")!.currentTime >= 4 / 30 + 1.4);
      await page.$eval("#screen > video", video => (video as HTMLVideoElement).pause());
    });
    assert.ok(marker(await look(page)) < 30, "playback reaches the second mark");
    assert.deepEqual(covered, [], "the edited picture stays visible through seeks and playback");
  } finally { await close(); }
});
await harness.finish();
