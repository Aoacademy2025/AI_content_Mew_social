import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isStillBroll } from "./broll-playback";
import type { WindowEdit } from "./broll-rerender";
import { hasStructure, pictureLayout } from "./broll-window-structure";
import { isBrollMovement } from "./broll-window-style";
import { mediaWindows, previewWindowOwner } from "./external-media";
import { getFfprobePath } from "./upload-media-probe";
import { resolveStoredMediaDemuxer, safeInputArgs } from "./media-probe-args";
import { runtimeMediaStorage } from "./media-storage-rollout";
import type { VideoJobPreviewData } from "./mcp/video-job";
import { prisma } from "./prisma";

const probe = promisify(execFile);
const dimensions = new Map<string, boolean>();
const MAX_PROBED_FILES = 512;
const file = /^\/api\/(stocks|renders)\/([\w.-]+\.(?:mp4|jpg|jpeg|png|webp))$/i;

// A claim in the edit (or even the dimensions of the original upload) tells us
// nothing about how much detail remains in frame zero of the encoded file.
async function coversOutput(src: string): Promise<boolean> {
  const match = file.exec(src);
  if (!match) return false;
  try {
    const local = await runtimeMediaStorage().materialize({ area: match[1] as "stocks" | "renders", filename: match[2] });
    if (!local) return false;
    try {
      const info = await stat(local.absolutePath);
      const key = JSON.stringify([local.absolutePath, info.size, info.mtimeMs, info.ctimeMs]);
      const known = dimensions.get(key);
      if (known !== undefined) return known;
      const format = resolveStoredMediaDemuxer(local.absolutePath, ["video", "image"]);
      if (!format) return false;
      const { stdout } = await probe(getFfprobePath(), [
        "-v", "error", ...safeInputArgs(format), "-select_streams", "v:0", "-show_streams", "-of", "json", local.absolutePath,
      ], { timeout: 5000, maxBuffer: 65536 });
      const stream = JSON.parse(stdout).streams[0];
      const rotation = stream.side_data_list?.find((s: { rotation?: number }) => s.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0;
      const rotated = Math.abs(Number(rotation)) % 180 === 90;
      if (!(stream.width > 0 && stream.height > 0)) return false;
      const covers = (rotated ? stream.height : stream.width) >= 1080 && (rotated ? stream.width : stream.height) >= 1920;
      if (dimensions.size >= MAX_PROBED_FILES) dimensions.delete(dimensions.keys().next().value!);
      dimensions.set(key, covers);
      return covers;
    } finally {
      await local.release();
    }
  } catch {
    return false;
  }
}

/** Read only after owner and source checks. Never trust replacementKind, stillImage,
 * dimensions or shot counts supplied by a client. Resolve each distinct file once. */
export async function pictureMovementStates(
  userId: string, preview: VideoJobPreviewData, first: VideoJobPreviewData | null,
  edits: WindowEdit[], unavailable = new Set<number>(), requestedOnly = false,
) {
  const base = mediaWindows(preview.config);
  const originals = mediaWindows(first?.config ?? preview.config);
  const layout = edits.some(hasStructure) ? pictureLayout(base, edits) : base.map((_, index) => ({ index, baseIndex: index }));
  if (!Array.isArray(layout)) return [];
  const byIndex = new Map(edits.map(e => [e.index, e]));
  const blocked = new Set<unknown>();
  const stills = new Set<unknown>();
  for (const w of [...originals, ...base]) {
    if (w.timelineAligned || w.motionTemplate || w.provider === "motion" || (w.stillShotCount ?? 1) !== 1) blocked.add(w.src);
  }
  for (const w of originals) {
    if (isStillBroll({ stillImage: w.stillImage === true, provider: String(w.provider) })
      || /\.(png|jpe?g|webp)$/i.test(String(w.src))) stills.add(w.src);
  }
  const rows = layout.flatMap(({ index, baseIndex }) => {
    const w = base[baseIndex];
    const edit = byIndex.get(index);
    if (requestedOnly && !edit?.movement) return [];
    const src = edit?.src ?? w.src;
    const cover = (edit?.fit ?? w.fit) !== "contain";
    const presenter = preview.avatarModel === "upload-cutaway" && (!edit?.src || edit.src === w.src) && previewWindowOwner(preview, baseIndex) === "presenter";
    const movement = edit?.movement ?? (!edit?.src && cover ? w.movement : undefined);
    const candidate = !unavailable.has(index) && cover && !presenter && !blocked.has(src)
      && typeof src === "string" && file.test(src) ? src : null;
    return [{ index, candidate, ...(isBrollMovement(movement) ? { movement } : {}) }];
  });
  const sources = [...new Set(rows.flatMap(r => r.candidate ? [r.candidate] : []))];
  if (sources.length) {
    const [uploads, images] = await Promise.all([
      prisma.mediaImport.findMany({ where: { userId, status: "ready", resultSrc: { in: sources } }, select: { purpose: true, resultSrc: true } }),
      prisma.sceneRerollDerivative.findMany({ where: { userId, src: { in: sources }, status: { in: ["ready", "applied"] } }, select: { src: true } }),
    ]);
    for (const row of uploads) (row.purpose === "broll_image" ? stills : blocked).add(row.resultSrc);
    for (const image of images) stills.add(image.src);
  }
  const available = new Set<string>();
  const waiting = sources.filter(src => stills.has(src) && !blocked.has(src));
  await Promise.all(Array.from({ length: Math.min(2, waiting.length) }, async () => {
    for (let src = waiting.pop(); src; src = waiting.pop()) if (await coversOutput(src)) available.add(src);
  }));
  return rows.map(({ candidate, ...row }) => ({ ...row, movementAvailable: !!candidate && available.has(candidate) }));
}

export async function movementsAllowed(
  userId: string, preview: VideoJobPreviewData, first: VideoJobPreviewData | null, edits: WindowEdit[], unavailable?: Set<number>,
) {
  const requested = edits.filter(e => e.movement !== undefined);
  if (!requested.length) return true;
  const states = await pictureMovementStates(userId, preview, first, edits, unavailable, true);
  return states.length === requested.length && states.every(row => row.movementAvailable);
}
