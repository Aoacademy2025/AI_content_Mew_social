const VISION_THUMB_TIMEOUT_MS = 5_000;
const VISION_THUMB_MAX_BYTES = 400_000;

async function fetchThumbBase64(url: string): Promise<{ mimeType: string; dataBase64: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(VISION_THUMB_TIMEOUT_MS) });
    if (!res.ok) return null;
    const mimeType = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
    if (!mimeType.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > VISION_THUMB_MAX_BYTES) return null;
    return { mimeType, dataBase64: buf.toString("base64") };
  } catch { return null; }
}

// Scope pending downloads to one ranking call. The judge still sees the same
// candidate order and labels, even when adjacent shots share a search result.
export async function fetchVisionThumbnails(
  groups: { ki: number; entries: { candIdx: number; thumb: string }[] }[],
) {
  const pending = new Map<string, ReturnType<typeof fetchThumbBase64>>();
  return Promise.all(groups.map(async ({ ki, entries }) => ({
    ki,
    images: await Promise.all(entries.map(async entry => {
      let image = pending.get(entry.thumb);
      if (!image) {
        image = fetchThumbBase64(entry.thumb);
        pending.set(entry.thumb, image);
      }
      return { ...entry, img: await image };
    })),
  })));
}
