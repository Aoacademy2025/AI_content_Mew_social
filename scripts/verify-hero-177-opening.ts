// Run with tsx. Uses a local Chrome, FFmpeg and generated MP4s only.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { buildSync } from "esbuild";
import puppeteer from "puppeteer";

function fixture(filter: string, seconds = 4.5) {
  const data = execFileSync("ffmpeg", [
    "-loglevel", "error", "-f", "lavfi", "-i", `color=black:s=180x320:r=30:d=${seconds}`,
    "-vf", filter + ",drawbox=x=0:y=180:w=180:h=140:color=white:t=fill",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "-",
  ]);
  return "data:video/mp4;base64," + data.toString("base64");
}

async function main() {
  const bundle = buildSync({
    stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
      import {createRoot} from "react-dom/client";
      import {OpeningReview} from "./src/app/(dashboard)/video-editor/_v2/OpeningReview";
      const video = document.querySelector("video");
      const ed = {
        videoRef: { current: video },
        setTimeMs: t => document.querySelector("output").value = t,
        brollTimelineSpans: [{index: 2, startMs: 0}, {index: 4, startMs: 1000}],
        isBrollWindowEnabled: index => index === 4, windowEdits: document.body.dataset.staged ? new Map([[2, {}]]) : new Map(),
      };
      createRoot(document.querySelector("main")).render(<OpeningReview ed={ed}
        onEdit={i => document.body.dataset.edit = i} />);
    ` },
    write: false, bundle: true, platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
  }).outputFiles[0].text;
  const browser = await puppeteer.launch({ channel: "chrome", headless: true });
  try {
    const dark = fixture("drawbox=color=white:t=fill:enable='gte(t,3.8)'");
    const cases = [
      ["dark", dark], ["fade", fixture("drawbox=color=white:t=fill,fade=in:d=0.4")],
      ["subject", fixture("drawbox=x=45:y=30:w=40:h=60:color=gray:t=fill")],
      ["third visible", fixture("drawbox=color=white:t=fill:enable='gte(t,2)'")],
      ["staged", dark], ["short", fixture("null", 1.2)], ["unreadable", dark], ["cancel", dark], ["missing", ""],
    ];
    for (const [name, url] of cases) {
      const page = await browser.newPage();
      const errors: Error[] = [];
      page.on("pageerror", error => errors.push(error as Error));
      await page.setViewport({ width: 375, height: 667 });
      await page.setContent('<video muted playsinline width="180"></video><output></output><main></main><button id="export">Export</button>');
      if (name === "staged") await page.evaluate(() => { document.body.dataset.staged = "1"; });
      if (url) await page.evaluate(async (src, broken) => {
        const video = document.querySelector("video")!;
        video.src = src;
        await new Promise<void>(resolve => { video.onloadeddata = () => resolve(); });
        video.currentTime = Math.min(3.9, video.duration - 0.2);
        await new Promise<void>(resolve => { video.onseeked = () => resolve(); });
        if (broken) HTMLCanvasElement.prototype.getContext = () => null;
      }, url, name === "unreadable");
      const before = await page.$eval("video", v => v.currentTime);
      await page.addScriptTag({ content: bundle });
      await page.waitForSelector("main button");
      await page.focus("main button");
      await page.keyboard.press("Enter");
      if (url) {
        await page.waitForFunction(() => document.querySelector("video")!.currentTime < 0.8);
        if (name === "cancel") await page.keyboard.press("Enter");
        await page.waitForFunction(t => {
          const v = document.querySelector("video")!;
          return v.paused && Math.abs(v.currentTime - t) < 0.04 &&
            Math.abs(Number(document.querySelector("output")!.value) / 1000 - t) < 0.04;
        }, {timeout: 7000}, before);
      }
      assert.equal(await page.$eval("#export", b => b.matches(":disabled")), false);
      assert.equal(!!(await page.$('[role="status"]')), name === "dark", name);
      if (name === "dark") {
        assert.equal(await page.evaluate(() => document.body.scrollWidth <= 375), true);
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        await page.waitForSelector('[role="status"]', { hidden: true, timeout: 1000 });
        await page.click("main button");
        await page.waitForSelector('[role="status"]', { timeout: 6500 });
        await page.click("main button:last-of-type");
        assert.equal(await page.evaluate(() => document.body.dataset.edit), "4");
      }
      assert.deepEqual(errors, []);
      console.log("PASS", name);
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
