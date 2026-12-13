import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { getFfmpegPath } from "./ffmpeg-path";
import { resolveStoredMediaDemuxer, safeInputArgs } from "./media-probe-args";
import { FRAME_BYTES, FRAME_HEIGHT, FRAME_WIDTH, frameStyle, type ReadFrames } from "./motion-frames";

// Only paths already resolved by render coverage. Never let ffmpeg resolve a URL,
// infer a demuxer, open a playlist or leave any frame files behind.
export const readMotionFrames = async (
  file: string,
  times: number[],
  contain: boolean,
  signal?: AbortSignal,
): ReturnType<ReadFrames> => {
  try {
    if (signal?.aborted || !(await lstat(file)).isFile()) return null;
    const demuxer = resolveStoredMediaDemuxer(file, ["video", "image"]);
    if (!demuxer) return null;
    const video = demuxer === "mov" || demuxer === "matroska";
    const pair = video && times.length === 2;
    const filters = [
      ...(pair ? ["select='eq(n,0)+gte(t," + (times[1] - times[0]).toFixed(4) + ")'"] : []),
      ...(contain ? [] : ["crop='min(iw,ih*9/16)':'min(ih,iw*16/9)'"]),
      "scale=" + FRAME_WIDTH + ":" + FRAME_HEIGHT + ":flags=area",
    ];
    const args = [
      "-nostdin",
      "-loglevel",
      "error",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      ...safeInputArgs(demuxer),
      ...(video ? ["-ss", String(times[0])] : []),
      "-i",
      file,
      "-an",
      "-sn",
      "-dn",
      "-vf",
      filters.join(","),
      "-frames:v",
      pair ? "2" : "1",
      "-vsync",
      "0",
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "pipe:1",
    ];
    return await new Promise<ReturnType<typeof frameStyle>>((resolve) => {
      execFile(
        getFfmpegPath(),
        args,
        { encoding: "buffer", signal, timeout: 1200, killSignal: "SIGKILL", maxBuffer: FRAME_BYTES * 2 + 1024 },
        (err, data) => resolve(err ? null : frameStyle(data)),
      );
    });
  } catch {
    return null;
  }
};
