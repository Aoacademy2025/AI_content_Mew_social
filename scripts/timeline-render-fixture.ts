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
  dir: string;
  render: (props: SubtitleOverlayConfig, fast: boolean, onProgress?: (pct: number) => void) => Promise<{ video: string; companion?: string }>;
}) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "timeline-media-"));
  const names = ["base.mp4", "quiet.wav", "music.wav", "loud.wav", "normal.wav", "hot.wav"];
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
    media("-f", "lavfi", "-i", "sine=f=880:r=48000:d=5", "-ac", "2", join(dir, "music.wav"));
    media("-f", "lavfi", "-i", "sine=f=440:r=48000:d=5", "-af", "volume='if(lt(t,0.022),7,0.55)':eval=frame", "-ac", "2", join(dir, "hot.wav"));
    // Four syllables per second with a brief strong onset twice in the clip.
    // The second harmonic (440 Hz) is distinct from the bed (880 Hz).
    const vowel = "(sin(2*PI*220*t)+0.5*sin(2*PI*440*t)+0.35*sin(2*PI*660*t))";
    for (const [name, body, burst] of [
      ["quiet", 0.164, 0.46], ["normal", 0.30, 0.44], ["loud", 0.61, 0.08],
    ] as const) {
      const syllables = `${body}*pow(sin(4*PI*t),2)`;
      const peaks = `${burst}*exp(-pow((mod(t,2)-1.625)/0.006,2))`;
      media("-f", "lavfi", "-i", `aevalsrc='${vowel}*(${syllables}+${peaks})':s=48000:d=5`, "-ac", "2", join(dir, name + ".wav"));
    }
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    assert(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}`;
    const render = async (props: SubtitleOverlayConfig, fast: boolean, onProgress = (_pct: number) => {}) => {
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
      }, { jobId: "verify-timeline", ...makeCancelSignal(), onProgress,
        hooks: { onRenderDone: report => { engine = report.renderEngine; } } });
      assert.equal(engine, fast ? "fast-burn" : "remotion");
      return { video: join(dir, basename(output.videoUrl)),
        companion: output.tiktokSoundVideoUrl ? join(dir, basename(output.tiktokSoundVideoUrl)) : undefined };
    };
    await run({ render, url, dir });
  } finally {
    server.close();
    if (location) rmSync(location, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
}
