import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { examples, examplesFor, featuredStylePreview, galleryFor, matchesCollection, collections } from "../src/lib/style-showcase";

function verifyMedia(base: string) {
  assert.ok(existsSync(base + ".jpg"), base);
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name,width,height:format=duration",
        "-of",
        "json",
        base + ".mp4",
      ],
      { encoding: "utf8" },
    ),
  );
  assert.equal(probe.streams[0].codec_name, "h264");
  assert.equal(probe.streams[0].height * 9, probe.streams[0].width * 16);
  assert.equal(probe.streams[1].codec_name, "aac");
  assert.ok(Number(probe.format.duration) > 2, base);
  execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", base + ".mp4", "-f", "null", "-"]);
}

const unique = new Set(examples.map((e) => e.id));
assert.equal(unique.size, examples.length);
for (const example of examples) {
  assert.match(example.id, /^[a-z0-9-]+$/);
  assert.ok(example.title && example.note);
  assert.ok(examplesFor(example.slug).length <= 3);
  verifyMedia("public/style-examples/" + example.id);
}
const studies = readdirSync("public/style-studies").filter((file) => file.endsWith(".mp4"));
assert.equal(studies.length, 22);
for (const file of studies) {
  const slug = file.slice(0, -4);
  assert.match(slug, /^(clip|motion|insert)-[a-z0-9-]+$/);
  const item = { slug, version: "v1.0.0", previewVideoUrl: "/original.mp4", previewPosterUrl: "/original.jpg" };
  const preview = featuredStylePreview(item);
  assert.equal(preview.exampleId, "study", slug);
  assert.equal(preview.silent, false, slug);
  assert.equal(preview.media.previewVideoUrl, `/style-studies/${file}`);
  assert.equal(preview.media.previewPosterUrl, `/style-studies/${slug}.jpg`);
  assert.equal(featuredStylePreview({ ...item, version: "v2.0.0" }).exampleId, "original", slug);
  assert.deepEqual(examplesFor(slug), []);
  verifyMedia("public/style-studies/" + slug);
  const poster = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height",
    "-of", "csv=p=0", "public/style-studies/" + slug + ".jpg",
  ], { encoding: "utf8" });
  assert.equal(poster.trim(), "mjpeg,540,960", slug);
}
const doodle = "clip-faceless-doodle-explainer";
assert.equal(examplesFor(doodle).length, 2);
assert.deepEqual(examplesFor("missing"), []);
for (const slug of [
  "clip-avatar-expert-bento",
  "clip-creator-cutaway-painpoint",
  "clip-pixza-bio-shop-promo",
  "clip-split-screen-news-take",
  "clip-walking-neighborhood-tour",
])
  assert.deepEqual(examplesFor(slug), []);
const eligible = { slug: doodle, version: "v1.0.0", thaiTitle: "Doodle" };
assert.deepEqual(galleryFor([]), []);
assert.equal(galleryFor([eligible]).length, examplesFor(doodle).length);
assert.ok(galleryFor([eligible]).every((x) => x.item === eligible));
assert.deepEqual(galleryFor([{ ...eligible, version: "v2.0.0" }]), []);
assert.ok(matchesCollection(doodle, "Doodle"));
assert.ok(matchesCollection("clip-heritage-streetfood-story", "ร้านอาหาร"));
assert.ok(!matchesCollection("clip-news-fast", "ร้านอาหาร"));
for (const group of Object.values(collections))
  assert.ok(Object.values(group).every((slugs) => slugs.length > 0));
console.log("Showcase selection, source restrictions and media passed", examples.length, "examples,", studies.length, "studies");
