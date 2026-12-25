// Seats a presenter on the bottom edge of the frame.
//
// HeyGen keeps the WHOLE avatar in its 9:16 picture (see avatar-gen-framing.ts). An avatar whose own
// picture is not 9:16 then ends in a straight cut somewhere above the bottom edge, and laid over the
// B-roll it floats there. Here that cut is measured in the avatar's matte, and the presenter is moved
// down until the cut is out of the frame. Size and left/right stay as they are.
//
// Only for a presenter nobody has placed: a position chosen by hand always wins (the composite asks
// for this only when the layout is the untouched default). Anything unclear means "leave it": feet, a
// small presenter, a matte without a subject, frames that do not agree, an ffmpeg error.
import { buildKeyChain, runFfmpegRaw, type ChromaParams } from "@/lib/chroma-key";
import type { AvatarLayout } from "@/lib/avatar-layout";

/** Size of the measured matte. One row is 4px of the 1920px canvas. */
export const SEAT_W = 270;
export const SEAT_H = 480;
/** The first seconds are enough: the cut is part of the avatar's picture and never moves. */
const SEAT_SECONDS = 4;
/** Rows pushed past the edge, so that the soft edge of the cut is not left as a hairline. */
const HIDDEN_ROWS = 2;
/**
 * A presenter lower than this part of the frame (an avatar whose own picture is wide) stays: seated, its
 * face would come down to where the subtitles stand. It needs another size too, and that is chosen by hand.
 */
const MIN_HEIGHT = 0.5;

/** The lowest row of a straight cut in one matte frame (0..255 per pixel), or null without one. */
function cutRow(frame: Uint8Array): number | null {
  const widths: number[] = [];
  for (let y = 0; y < SEAT_H; y++) {
    let width = 0;
    for (let x = 0; x < SEAT_W; x++) if (frame[y * SEAT_W + x] > 127) width++;
    widths.push(width);
  }
  let last = SEAT_H - 1;
  while (last >= 0 && widths[last] < SEAT_W * 0.02) last--;
  const first = widths.findIndex((width) => width >= SEAT_W * 0.02);
  if (first < 0 || last + 1 - first < SEAT_H * MIN_HEIGHT) return null;
  // A cut body is about as wide at its last row as anywhere. Shoes and rounded shapes are not.
  const atCut = widths[Math.max(0, last - 2)];
  const widest = widths.reduce((most, width) => Math.max(most, width), 0);
  return atCut >= widest * 0.55 && atCut >= SEAT_W * 0.15 ? last : null;
}

/**
 * How far to move the presenter down, in the units of `AvatarLayout.offsetY` (400 = the height of the
 * canvas). `matte` holds one or more SEAT_W x SEAT_H gray frames. null = leave the presenter alone.
 */
export function seatOffsetFromMatte(matte: Uint8Array): number | null {
  const size = SEAT_W * SEAT_H;
  const frames = Math.floor(matte.length / size);
  if (!frames) return null;
  const cuts: number[] = [];
  for (let i = 0; i < frames; i++) {
    const cut = cutRow(matte.subarray(i * size, (i + 1) * size));
    if (cut !== null) cuts.push(cut);
  }
  // Raised arms can hide the cut's shape in a frame or two, but most frames must show the same one.
  if (cuts.length * 2 <= frames) return null;
  const lowest = Math.max(...cuts);
  if (lowest - Math.min(...cuts) > SEAT_H * 0.02) return null;
  const gap = SEAT_H - 1 - lowest;
  if (gap < 2) return null;
  return Math.round(((gap + HIDDEN_ROWS) / SEAT_H) * 400 * 100) / 100;
}

async function measure(ffmpegPath: string, input: string[], toMatte: string): Promise<AvatarLayout | null> {
  try {
    const matte = await runFfmpegRaw(ffmpegPath, [
      "-t", String(SEAT_SECONDS), ...input,
      "-an", "-vf", `fps=1,${toMatte},format=gray`,
      "-f", "rawvideo", "-pix_fmt", "gray", "-",
    ]);
    const offsetY = seatOffsetFromMatte(matte);
    return offsetY === null ? null : { scale: 1, offsetX: 0, offsetY };
  } catch (error) {
    console.warn("[presenter-seat] not measured, the presenter stays where it is:", error instanceof Error ? error.message.slice(0, 200) : error);
    return null;
  }
}

/** The seated layout of a green-screen avatar, keyed the way the composite keys it. */
export function seatFromGreenScreen(ffmpegPath: string, avatarPath: string, params: ChromaParams): Promise<AvatarLayout | null> {
  return measure(ffmpegPath, ["-i", avatarPath], `scale=${SEAT_W}:${SEAT_H},${buildKeyChain(params, false)},alphaextract`);
}

/** The seated layout of an avatar that was keyed already (the transparent webm of /api/heygen/preview-bg). */
export function seatFromKeyedWebm(ffmpegPath: string, webmPath: string): Promise<AvatarLayout | null> {
  // ffmpeg's own VP9 decoder drops the alpha plane; libvpx keeps it.
  return measure(ffmpegPath, ["-c:v", "libvpx-vp9", "-i", webmPath], `scale=${SEAT_W}:${SEAT_H},format=yuva420p,alphaextract`);
}
