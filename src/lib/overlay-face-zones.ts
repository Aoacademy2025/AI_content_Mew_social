import { normalizeFaceBoxes } from "./face-safe-placement";

/** Source compositions use seconds. The editor and subtitle burns use ms. */
export type OverlayShot = {
  startMs?: number;
  endMs?: number;
  start?: number;
  end?: number;
  brollEnabled?: boolean;
  faceBoxes?: unknown;
};

export function overlayFaceZones(shots?: readonly OverlayShot[]) {
  if (!Array.isArray(shots)) return [];
  return shots.flatMap((shot: OverlayShot) => {
    if (!shot || shot.brollEnabled === false) return [];
    const startMs = shot.startMs ?? (shot.start ?? 0) * 1000;
    const endMs = shot.endMs ?? (shot.end ?? 0) * 1000;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
    const faceBoxes = normalizeFaceBoxes(shot.faceBoxes);
    return faceBoxes.length ? [{ startMs, endMs, faceBoxes }] : [];
  });
}

/** Hold a single placement across every shot the overlay spans, including cuts. */
export function facesDuringOverlay(zones: ReturnType<typeof overlayFaceZones>, startMs: number, endMs: number) {
  return zones.flatMap(zone => zone.startMs < endMs && zone.endMs > startMs ? zone.faceBoxes : [])
    .filter(face => face.x + face.width > 0.06 && face.x < 0.94);
}
