import assert from "node:assert/strict";
import { fetchVisionThumbnails } from "../src/lib/stock-vision-thumbnails";

async function main() {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("missing")) throw new Error("synthetic failure");
    return new Response(url, { headers: { "Content-Type": "image/jpeg" } });
  };
  try {
    const urls = ["a?v=1", "a?v=2", "b", "missing"].map(key => "https://stock.invalid/" + key);
    const groups = Array.from({ length: 15 }, (_, ki) => ({
      ki, entries: urls.map((thumb, index) => ({ thumb, candIdx: ki + index })),
    }));
    const fetched = await fetchVisionThumbnails(groups);
    assert.equal(fetched.length, groups.length);
    for (const { ki, images } of fetched) {
      assert.deepEqual(images.map(i => i.candIdx), groups[ki].entries.map(e => e.candIdx));
      assert.equal(images[3].img, null);
      assert.deepEqual(images.slice(0, 3).map(i => Buffer.from(i.img!.dataBase64, "base64").toString()), urls.slice(0, 3));
    }
    console.log("60 candidate slots, fetch calls:", calls.length);
    assert.equal(calls.length, 4);
    await fetchVisionThumbnails(groups.slice(0, 1));
    assert.equal(calls.length, 8, "requests never share media or negative results");
  } finally {
    globalThis.fetch = originalFetch;
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
