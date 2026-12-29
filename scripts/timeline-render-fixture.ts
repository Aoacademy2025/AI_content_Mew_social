// Real export engines, synthetic local media. Run these fixtures without the react-server condition.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { makeCancelSignal } from "@remotion/renderer";
import { runRender } from "../src/lib/render/run-render";
import type { SubtitleOverlayConfig } from "../src/remotion/types";

export const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
export const media = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 64 << 20 });
export const audioBytes = (file: string) => media("-i", file, "-map", "0:a", "-c:a", "copy", "-f", "adts", "-");

export async function withMovie(run: (fixture: {
  url: string;
  render: (props: SubtitleOverlayConfig, fast: boolean) => Promise<{ video: string; companion?: string }>;
}) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "timeline-media-"));
  const names = ["base.mp4", "voice.wav", "music.wav", "loud.wav", "normal.wav", "hot.wav"];
  const server = createServer((req, res) => {
    const name = basename(req.url ?? "");
    if (!names.includes(name)) return res.writeHead(404).end();
    const data = readFileSync(join(dir, name));
    res.writeHead(200, { "Content-Type": name.endsWith(".wav") ? "audio/wav" : "video/mp4",
      "Content-Length": data.length, "Access-Control-Allow-Origin": "*" });
    res.end(data);
  });
  let location: string | null = null, stamp = "";
  try {
    media("-f", "lavfi", "-i", "color=black:s=540x960:r=30:d=5", "-f", "lavfi", "-i", "sine=f=997:r=48000:d=5",
      "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", join(dir, names[0]));
    // The last source has a brief high peak so the peak ceiling is exercised.
    for (const [file, freq, gain] of [
      ["voice.wav", 440, 1], ["music.wav", 880, 1], ["loud.wav", 440, 3.125], ["normal.wav", 440, 1.78],
      ["hot.wav", 440, "'if(lt(t,0.022),7,0.55)':eval=frame"],
    ] as const) {
      media("-f", "lavfi", "-i", `sine=f=${freq}:r=48000:d=5`, "-af", `volume=${gain}`, "-ac", "2", join(dir, file));
    }
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    assert(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}`;
    const render = async (props: SubtitleOverlayConfig, fast: boolean) => {
      process.env.FAST_SUBTITLE_BURN = fast ? "1" : "0";
      process.env.RENDER_CONCURRENCY = "2";
      let engine = "";
      const output = await runRender({
        isSubtitleOverlay: true, isShortVideo: false, isAvatarMode: false,
        resolvedSubtitleConfig: props, resolvedShortConfig: null, resolvedScenes: null, audioUrl: null,
        captionsData: null, avatarVideoUrl: null, durationInFrames: props.durationInFrames!, fps: 30,
        customWidth: 540, customHeight: 960, watermark: false,
        entryPoint: resolve("src/remotion/index.tsx"), bundlePublicDir: resolve("public"), rendersDir: dir,
        bundleCache: {
          get: () => ({ location, mtime: stamp }),
          set: (next, mtime) => { location = next; stamp = mtime; },
        },
      }, { jobId: "verify-timeline", ...makeCancelSignal(), onProgress: () => {},
        hooks: { onRenderDone: report => { engine = report.renderEngine; } } });
      assert.equal(engine, fast ? "fast-burn" : "remotion");
      return { video: join(dir, basename(output.videoUrl)),
        companion: output.tiktokSoundVideoUrl ? join(dir, basename(output.tiktokSoundVideoUrl)) : undefined };
    };
    await run({ render, url });
  } finally {
    server.close();
    if (location) rmSync(location, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
