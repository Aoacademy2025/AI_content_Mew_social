import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/clerk-auth";
import { resolveChromaParams, detectChromaColor, buildKeyChain, featherSupported } from "@/lib/chroma-key";
import { resolveMaxSec, resolveHalfRes, previewBgOutputName, buildPreviewBgFfmpegArgs, ensureEncodedOnce } from "@/lib/preview-bg-params";
import { assertSafeFetchUrl } from "@/lib/safe-fetch";
import { resolveLocalMediaFile } from "@/lib/contained-path";
import { safeInputArgs } from "@/lib/media-probe-args";
import { admitUserMediaFile } from "@/lib/upload-media-probe";
import { seatFromKeyedWebm } from "@/lib/presenter-seat";
import path from "path";
import fs from "fs";
import { execFile } from "child_process";

export const runtime = "nodejs";
export const maxDuration = 300;

function getFfmpegPath(): string {
  const ext = process.platform === "win32" ? ".exe" : "";
  return path.join(process.cwd(), "node_modules", "@ffmpeg-installer", `${process.platform}-${process.arch}`, `ffmpeg${ext}`);
}

// SSRF-safe fetch: validate the host, then follow redirects MANUALLY re-validating each
// hop, so a safe initial URL can't 302 into a private/internal target. Bounded to maxHops.
async function safeFetchFollow(url: string, init: RequestInit = {}, maxHops = 3): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= maxHops; hop++) {
    await assertSafeFetchUrl(current);
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      current = new URL(loc, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}

// 30 min bound — see composite/route.ts FFMPEG_TIMEOUT_MS.
const FFMPEG_TIMEOUT_MS = 30 * 60 * 1000;

function runFfmpeg(ffmpegPath: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { maxBuffer: 50 * 1024 * 1024, timeout: FFMPEG_TIMEOUT_MS }, (err, _stdout, stderr) => {
      if (err) reject(new Error(`ffmpeg: ${err.message}\n${stderr?.slice(-500)}`));
      else resolve(stderr ?? "");
    });
  });
}

// POST /api/heygen/preview-bg
// Body: { avatarVideoUrl: string, maxSec?: number, halfRes?: boolean }
// Returns: { previewUrl: string, seat: AvatarLayout | null } — a transparent webm video served via
// /api/stocks/, and where the composite puts this presenter when nobody has placed it.
//
// `maxSec` (clamped 1-10) and `halfRes` (scale output to 540px wide) are optional fast-preview
// knobs for the live avatar-adjust overlay — omitted, they preserve today's full-clip behavior
// for any other caller. The output filename is a deterministic hash of the inputs (see
// lib/preview-bg-params) instead of Date.now(), so re-opening the adjust panel with the same
// avatar hits the cache on disk and skips re-keying entirely.
export async function POST(req: Request) {
  const authUser = await getCurrentUser();
  if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { avatarVideoUrl, chromaColor, chromaSimilarity, chromaBlend, maxSec: rawMaxSec, halfRes: rawHalfRes } = await req.json().catch(() => ({}));
  if (!avatarVideoUrl) return NextResponse.json({ error: "avatarVideoUrl required" }, { status: 400 });

  const maxSec = resolveMaxSec(rawMaxSec);
  const halfRes = resolveHalfRes(rawHalfRes);

  const ffmpeg = getFfmpegPath();
  if (!fs.existsSync(ffmpeg)) return NextResponse.json({ error: "ffmpeg not found" }, { status: 500 });

  const stocksDir = path.join(process.cwd(), "stocks");
  fs.mkdirSync(stocksDir, { recursive: true });

  const outFile = previewBgOutputName(avatarVideoUrl, maxSec, halfRes);
  const outPath = path.join(stocksDir, outFile);

  // Cache hit — same avatar + same fast-preview params already keyed. Re-opening the adjust
  // panel must not re-run ffmpeg, so return immediately without touching the input at all.
  if (fs.existsSync(outPath)) {
    return NextResponse.json({ previewUrl: `/api/stocks/${outFile}`, seat: await seatFromKeyedWebm(ffmpeg, outPath) });
  }

  const ts = Date.now();

  // Resolve input path
  let inputPath: string;
  let needsCleanup = false;

  if (avatarVideoUrl.startsWith("/")) {
    // Containment guard (realpath): /api/stocks/ → stocks/, anything else → public/.
    const local = resolveLocalMediaFile(avatarVideoUrl, { stocks: true });
    if (!local.ok) return NextResponse.json({ error: "File not found" }, { status: 400 });
    inputPath = local.path;
  } else {
    inputPath = path.join(stocksDir, `tmp-avatar-${ts}.mp4`);
    let res: Response;
    try {
      res = await safeFetchFollow(avatarVideoUrl, { headers: { Accept: "video/mp4,video/*,*/*" } });
    } catch {
      return NextResponse.json({ error: "Download failed" }, { status: 400 });
    }
    if (!res.ok) return NextResponse.json({ error: `Download failed: ${res.status}` }, { status: 400 });
    fs.writeFileSync(inputPath, Buffer.from(await res.arrayBuffer()));
    needsCleanup = true;
  }

  try {
    // G24: only a real video container with a decodable stream reaches the keying ffmpeg
    // (detectChromaColor below auto-detects), and the encode reads it with a pinned demuxer.
    const demuxer = await admitUserMediaFile(inputPath, ["video"]);
    if (!demuxer) return NextResponse.json({ error: "Unsupported video file" }, { status: 400 });

    // ensureEncodedOnce (lib/preview-bg-params) gives us both: (1) an atomic write — `encode`
    // below writes to a temp path in the same dir, renamed onto `outPath` only on success, so a
    // crash/interleave can never leave a truncated file at the cache path readers hit; and (2) an
    // in-process lock keyed by `outPath` — if a concurrent request (StrictMode double-effect,
    // quick reopen, two tabs) is already encoding this exact key, we just await that single
    // in-flight encode instead of racing ffmpeg onto the same destination.
    await ensureEncodedOnce(outPath, async (tmpPath) => {
      // Same detection + key chain as the render composite (lib/chroma-key) so this transparent
      // preview asset matches the final output. Auto-detects the real green shade (the old
      // hardcoded 0x00FF00/0x00b140 passes catastrophically over-keyed 0x12FF05 HeyGen greens).
      // Keys at full chroma (yuva444p) with an alpha feather, then encodes to a VP9 alpha webm.
      const resolved = resolveChromaParams({ chromaColor, chromaSimilarity, chromaBlend });
      const keyColor = resolved.autoDetect ? await detectChromaColor(inputPath, ffmpeg) : resolved.color;
      // Not every ffmpeg build ships erosion/gblur (dev=darwin-arm64, prod=linux-x64 peer build) —
      // the keying path isn't fail-open, so resolve BEFORE building the filter. Cached per-process.
      const feather = await featherSupported(ffmpeg);
      const keyChain = buildKeyChain({ color: keyColor, similarity: resolved.similarity, blend: resolved.blend }, feather);
      console.log(`[preview-bg] chromakey removing green (color=${keyColor}) from entire video...`);
      await runFfmpeg(ffmpeg, buildPreviewBgFfmpegArgs({ keyChain, maxSec, halfRes, inputPath, outPath: tmpPath, inputArgs: safeInputArgs(demuxer) }));
    });

    const outSize = fs.statSync(outPath).size;
    console.log(`[preview-bg] done: ${outFile} (${outSize} bytes)`);

    return NextResponse.json({ previewUrl: `/api/stocks/${outFile}`, seat: await seatFromKeyedWebm(ffmpeg, outPath) });
  } catch (err) {
    console.error("[preview-bg] error:", err);
    // Never echo the error: it carries server paths and the ffmpeg command line.
    return NextResponse.json({ error: "Preview failed" }, { status: 500 });
  } finally {
    if (needsCleanup) try { fs.unlinkSync(inputPath); } catch {}
  }
}
