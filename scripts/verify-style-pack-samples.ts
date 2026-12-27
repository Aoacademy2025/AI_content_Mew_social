import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { activeStylePacks } from "../src/lib/style-pack-catalog";
import { ALL_SEEDED_STYLE_ITEMS } from "../src/lib/style-community-batch1-data";
import { featuredStylePreview, styleTypeSample } from "../src/lib/style-showcase";
import { stylePackSample } from "../src/lib/style-pack-samples";
import manifest from "../src/lib/style-pack-sample-manifest.json";

async function main() {
  for (const pack of activeStylePacks()) {
    const sample = stylePackSample(pack.id);
    assert.equal(sample.status, "illustrative", `${pack.id}: current recipe must have an honest illustration`);
    const entry = manifest.entries.find((e) => e.id === pack.id)!;
    const bytes = readFileSync(`public${sample.imageUrl}`);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), entry.sha256, `${pack.id}: provenance hash`);
    const decoded = await sharp(bytes).metadata();
    assert.equal(decoded.width, 720); assert.equal(decoded.height, 1280);
    assert.ok(bytes.length <= 120 * 1024);
    assert.equal(entry.review.status, "agent-reviewed");

    const style = ALL_SEEDED_STYLE_ITEMS.find((item) => item.slug === `clip-${pack.id}`)!;
    const preview = featuredStylePreview(style);
    assert.ok(preview.media.previewVideoUrl && preview.media.previewPosterUrl, pack.id);
    assert.equal(featuredStylePreview({ ...style, version: "unknown" }).exampleId, "original");
    const typeSample = styleTypeSample(style)!;
    assert.equal(typeSample.previewVideoUrl, `/style-type/${pack.id}.mp4`);
    const poster = await sharp(`public${typeSample.previewPosterUrl}`).metadata();
    assert.deepEqual([poster.width, poster.height], [540, 960]);
    const film = readFileSync(`public${typeSample.previewVideoUrl}`);
    assert.equal(film.toString("ascii", 4, 8), "ftyp");
    assert.ok(film.length <= 512 * 1024);
    if (preview.exampleId === "typography") {
      assert.equal(preview.silent, true);
      assert.equal(style.previewVideoUrl, null);
      assert.equal(preview.media.previewVideoUrl, typeSample.previewVideoUrl);
      const updated = { ...style, previewVideoUrl: "/publisher.mp4" };
      assert.equal(featuredStylePreview(updated).media, updated, "respect a published video");
    }
  }
  assert.equal(stylePackSample("dark-story").status, "unavailable", "unqualified packs do not acquire sample claims");
  console.log(`PASS ${activeStylePacks().length} versioned, decodable, size-limited style samples match their catalog identity and hashes`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
