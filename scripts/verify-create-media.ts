/**
 * Pictures, drawings and voice samples of the Create page (redesign step 3, task 6).
 * They are made by scripts/build-create-media.mjs from clips kept outside the repo.
 * The files are read directly; only the loudness of the voice samples needs ffmpeg (the one npm installs).
 * Run: npm run verify:create-media
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement, Fragment, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GEMINI_VOICES } from "../src/lib/gemini-voices";

const TILE_IDS = [
  "unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic",
  "news", "doodle", "compare", "tips",
] as const;
/** File name to the most it may weigh, in bytes. */
const TILE_FILES: Record<string, number> = {
  "small.mp4": 200_000,
  "big.mp4": 900_000,
  "small.jpg": 40_000,
  "big.jpg": 40_000,
};
const VOICE_LIMIT = 60_000;
/** Shortest and longest a voice sample may be, in seconds. */
const VOICE_SECONDS = [2, 6] as const;
/** The loudest and the quietest sample may be this far apart, in LU. */
const VOICE_SPREAD = 2;
/** H.264 level 4.0, as the parameter set writes it: older phones decode no higher. */
const TOP_LEVEL = 40;
const ROOT = "public/create";

let passed = 0;
const failures: string[] = [];
const check = (name: string, run: () => void) => {
  try {
    run();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${(error as Error).message.split("\n").join("\n       ")}`);
  }
};

/** The boxes of an MP4 between two offsets. */
function boxes(data: Buffer, start = 0, end = data.length) {
  const found: { type: string; from: number; to: number }[] = [];
  for (let at = start; at + 8 <= end; ) {
    let size = data.readUInt32BE(at);
    let header = 8;
    if (size === 1) { size = Number(data.readBigUInt64BE(at + 8)); header = 16; }
    if (size === 0) size = end - at;
    assert.ok(size >= header && at + size <= end, "broken MP4");
    found.push({ type: data.toString("latin1", at + 4, at + 8), from: at + header, to: at + size });
    at += size;
  }
  return found;
}

function child(data: Buffer, parent: { from: number; to: number }, type: string) {
  const box = boxes(data, parent.from, parent.to).find((b) => b.type === type);
  assert.ok(box, `MP4 has no ${type} box`);
  return box;
}

/** Level and colour range, from the H.264 parameter set inside the MP4. */
function h264(data: Buffer) {
  let box = { from: 0, to: data.length };
  for (const type of ["moov", "trak", "mdia", "minf", "stbl", "stsd"]) box = child(data, box, type);
  // Before the boxes: 8 bytes in stsd, 78 in the avc1 entry.
  const avc1 = child(data, { from: box.from + 8, to: box.to }, "avc1");
  const avcC = child(data, { from: avc1.from + 78, to: avc1.to }, "avcC");
  const nal = data.subarray(avcC.from + 8, avcC.from + 8 + data.readUInt16BE(avcC.from + 6));
  // Without the NAL header byte and the bytes that only keep start codes apart (00 00 03).
  const sps = [...nal].filter((byte, i) => i > 0 && !(i >= 3 && byte === 3 && nal[i - 1] === 0 && nal[i - 2] === 0));
  let at = 24; // after profile, constraints and level
  const bit = () => {
    assert.ok(at < sps.length * 8, "broken H.264 parameter set");
    const value = (sps[at >> 3] >> (7 - (at & 7))) & 1;
    at += 1;
    return value;
  };
  const bits = (count: number) => {
    let value = 0;
    for (let i = 0; i < count; i += 1) value = value * 2 + bit();
    return value;
  };
  const golomb = () => {
    let zeros = 0;
    while (!bit()) zeros += 1;
    return 2 ** zeros - 1 + bits(zeros);
  };
  golomb(); // parameter set id
  if (sps[0] >= 100) { // High profiles
    if (golomb() === 3) bit();
    golomb(); golomb(); bit();
    assert.equal(bit(), 0, "scaling matrices are not read by this check");
  }
  golomb(); // frame number size
  const order = golomb();
  if (order === 0) golomb();
  if (order === 1) { bit(); golomb(); golomb(); for (let n = golomb(); n > 0; n -= 1) golomb(); }
  golomb(); bit(); golomb(); golomb(); // references, gaps, width, height
  if (!bit()) bit();
  bit();
  if (bit()) { golomb(); golomb(); golomb(); golomb(); } // cropping
  let fullRange = 0;
  if (bit()) { // display information
    if (bit() && bits(8) === 255) bits(32);
    if (bit()) bit();
    if (bit()) { bits(3); fullRange = bit(); }
  }
  return { level: sps[2], fullRange };
}

function mp4Tracks(data: Buffer) {
  const moov = child(data, { from: 0, to: data.length }, "moov");
  return boxes(data, moov.from, moov.to)
    .filter((b) => b.type === "trak")
    .map((trak) => {
      const hdlr = child(data, child(data, trak, "mdia"), "hdlr");
      const tkhd = child(data, trak, "tkhd");
      return {
        kind: data.toString("latin1", hdlr.from + 8, hdlr.from + 12),
        width: data.readUInt32BE(tkhd.to - 8) / 65536,
        height: data.readUInt32BE(tkhd.to - 4) / 65536,
      };
    });
}

function jpegSize(data: Buffer) {
  assert.equal(data.readUInt16BE(0), 0xffd8, "not a JPEG");
  for (let at = 2; at + 9 < data.length; ) {
    const marker = data.readUInt16BE(at);
    if (marker >= 0xffc0 && marker <= 0xffc2) {
      return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    }
    at += 2 + data.readUInt16BE(at + 2);
  }
  throw new Error("JPEG without a size");
}

const isNineBySixteen = ({ width, height }: { width: number; height: number }) => width > 0 && width * 16 === height * 9;

console.log("pictures");
for (const id of TILE_IDS) {
  check(`${id}: four files, inside their sizes, 9:16, silent`, () => {
    const folder = path.join(ROOT, id);
    assert.ok(existsSync(folder), `${folder} is missing`);
    assert.deepEqual(readdirSync(folder).sort(), Object.keys(TILE_FILES).sort(), `files of ${id}`);
    for (const [name, limit] of Object.entries(TILE_FILES)) {
      const file = path.join(folder, name);
      const size = statSync(file).size;
      assert.ok(size > 0 && size <= limit, `${file} is ${size} bytes, limit ${limit}`);
      const data = readFileSync(file);
      if (name.endsWith(".jpg")) {
        assert.ok(isNineBySixteen(jpegSize(data)), `${file} is not 9:16`);
      } else {
        const tracks = mp4Tracks(data);
        assert.deepEqual(tracks.map((t) => t.kind), ["vide"], `${file} must hold one picture track and no sound`);
        assert.ok(isNineBySixteen(tracks[0]), `${file} is not 9:16`);
      }
    }
  });
}
check("nothing else lies in public/create", () => {
  const known = new Set<string>([...TILE_IDS, "voices"]);
  assert.deepEqual(readdirSync(ROOT).filter((name) => !known.has(name)), []);
});

for (const id of TILE_IDS) {
  check(`${id}: clips start at once, level 4.0 at most, tv range`, () => {
    for (const name of ["small.mp4", "big.mp4"]) {
      const file = path.join(ROOT, id, name);
      const data = readFileSync(file);
      const order = boxes(data).map((b) => b.type);
      assert.ok(order.indexOf("moov") < order.indexOf("mdat"), `${file}: moov must lie before mdat`);
      const { level, fullRange } = h264(data);
      assert.ok(level <= TOP_LEVEL, `${file} is H.264 level ${level / 10}`);
      assert.equal(fullRange, 0, `${file} is full range`);
    }
  });
}

/** Seconds of a mono MP3 that is nothing but frames: no tag, no cover picture, no other track. */
function monoMp3Seconds(data: Buffer) {
  const KBPS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const RATES = [44_100, 48_000, 32_000, 0];
  let frames = 0;
  let rate = 0;
  let at = 0;
  while (at + 4 <= data.length) {
    // MPEG-1 layer III, with or without a checksum.
    assert.ok(data[at] === 0xff && (data[at + 1] & 0xfe) === 0xfa, `something else than an MP3 frame at byte ${at}`);
    const kbps = KBPS[data[at + 2] >> 4];
    rate = RATES[(data[at + 2] >> 2) & 3];
    assert.ok(kbps && rate, `broken MP3 frame at byte ${at}`);
    assert.equal(data[at + 3] >> 6, 3, "the sound is not mono");
    at += Math.floor((144_000 * kbps) / rate) + ((data[at + 2] >> 1) & 1);
    frames += 1;
  }
  assert.ok(frames > 0 && at === data.length, "the MP3 ends in the middle of a frame");
  return (frames * 1152) / rate;
}

/** Integrated loudness in LUFS. */
function loudness(file: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { path: ffmpeg } = require("@ffmpeg-installer/ffmpeg") as { path: string };
  const run = spawnSync(ffmpeg, ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
  const found = run.stderr?.slice(run.stderr.lastIndexOf("Summary:")).match(/I:\s+(-?[\d.]+) LUFS/);
  assert.ok(run.status === 0 && found, `ffmpeg cannot measure ${file}`);
  return Number(found[1]);
}

console.log("voice samples");
{
  const folder = path.join(ROOT, "voices");
  const files = GEMINI_VOICES.map((voice) => path.join(folder, `${voice.id}.mp3`));
  check("every voice has its sample, and nothing else lies there", () => {
    assert.ok(existsSync(folder), `${folder} is missing`);
    assert.deepEqual(readdirSync(folder).sort(), files.map((file) => path.basename(file)).sort());
  });
  for (const file of files) {
    check(`${path.basename(file)}: size, length, one mono sound track and no picture`, () => {
      const size = statSync(file).size;
      assert.ok(size <= VOICE_LIMIT, `${file} is ${size} bytes, limit ${VOICE_LIMIT}`);
      const seconds = monoMp3Seconds(readFileSync(file));
      assert.ok(seconds >= VOICE_SECONDS[0] && seconds <= VOICE_SECONDS[1], `${file} is ${seconds.toFixed(2)} s long`);
    });
  }
  check("no two voices have the same sample", () => {
    assert.equal(new Set(files.map((file) => readFileSync(file).toString("base64"))).size, files.length);
  });
  check(`all samples are equally loud, within ${VOICE_SPREAD} LU`, () => {
    const levels = files.map((file) => ({ name: path.basename(file), lufs: loudness(file) })).sort((a, b) => a.lufs - b.lufs);
    const [quietest, loudest] = [levels[0], levels[levels.length - 1]];
    assert.ok(
      loudest.lufs - quietest.lufs <= VOICE_SPREAD,
      `${quietest.name} is ${quietest.lufs} LUFS, ${loudest.name} ${loudest.lufs} LUFS`,
    );
  });
}

check("no private path in the scripts that make the pictures, nor in their record", () => {
  for (const name of ["build-create-media.mjs", "create-media-record.mjs", "create-media-sources.json"]) {
    const file = path.join("scripts", name);
    if (!existsSync(file)) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), /\.heroai-ops|[A-Za-z]:[\\/]Users|\/Users\/|claude\.ai/, name);
  }
});

type Pair = { clean: string; words: string };
type Record_ = { clean: string; words: string | null; earlier?: Pair };

/** The rule that keeps an old clip with words out of big.* (scripts/create-media-record.mjs). */
async function sources() {
  console.log("sources of the pictures");
  const { isOldWords, nextRecord } = (await import("../scripts/create-media-record.mjs")) as {
    isOldWords: (record: Record_ | undefined, clean: string, words: string) => boolean;
    nextRecord: (record: Record_ | undefined, clean: string, words: string | null) => Record_;
  };
  check("a new clean clip beside an unchanged words clip leaves the words clip out, every time", () => {
    const first = nextRecord(undefined, "c1", "w1");
    assert.deepEqual(first, { clean: "c1", words: "w1" });
    assert.equal(isOldWords(first, "c1", "w1"), false, "the same pair again");
    assert.equal(isOldWords(first, "c2", "w1"), true, "another clean clip alone");
    assert.equal(isOldWords(first, "c2", "w2"), false, "both new");
    assert.equal(isOldWords(first, "c1", "w2"), false, "only the words clip new");
    assert.equal(isOldWords(undefined, "c1", "w1"), false, "nothing known");
    const after = nextRecord(first, "c2", null);
    assert.equal(isOldWords(after, "c2", "w1"), true, "the second run after the swap");
    assert.equal(isOldWords(nextRecord(after, "c3", null), "c3", "w1"), true, "a second swap");
    assert.equal(isOldWords(nextRecord(first, "c1", null), "c1", "w1"), false, "--words forgotten once");
  });
  check("the record holds every tile, hashes only", () => {
    const records = JSON.parse(readFileSync("scripts/create-media-sources.json", "utf8")) as Record<string, Record_>;
    assert.deepEqual(Object.keys(records).sort(), [...TILE_IDS].sort());
    for (const [id, record] of Object.entries(records)) {
      const { earlier, ...last } = record;
      for (const pair of earlier ? [last, earlier] : [last]) {
        assert.deepEqual(Object.keys(pair).sort(), ["clean", "words"], id);
        for (const value of Object.values(pair)) assert.match(value ?? "0".repeat(64), /^[0-9a-f]{64}$/, id);
      }
    }
  });
}

async function drawings() {
  // Node cannot read a style sheet; the components are drawn here without it.
  require.extensions[".css"] = () => {};
  // require, not import(): only then does the stub above apply on every Node version.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const things = require("../src/components/create/things") as Record<string, ComponentType> & {
    TILE_THINGS: Record<string, ComponentType[]>;
  };
  const names = ["Box", "Sail", "Jar", "JarHeap", "Cup", "Ship", "Kettle", "KettlePour", "PrinterMan"];
  const ids = (markup: string) => [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  for (const name of names) {
    check(`${name}: plain drawing, ids its own`, () => {
      const Thing = things[name];
      assert.ok(Thing, `${name} is not exported`);
      const twice = renderToStaticMarkup(createElement(Fragment, null, createElement(Thing), createElement(Thing)));
      assert.match(twice, /<svg/);
      assert.match(twice, /aria-hidden="true"/);
      assert.doesNotMatch(twice, /<script|<text|<tspan|<image|<foreignObject|\son[a-z]+=|javascript:|href=/i);
      assert.doesNotMatch(twice, /var\(--c\)|[\u0E00-\u0E7F]/, "design-only variable or words in a drawing");
      const all = ids(twice);
      assert.equal(new Set(all).size, all.length, "two drawings on one page share an id");
      for (const [, ref] of twice.matchAll(/url\(#([^)]+)\)/g)) assert.ok(all.includes(ref), `url(#${ref}) points nowhere`);
    });
  }
  const { drawPrinterMan } = await import("../src/components/create/printer-man-draw");
  check("the printer: two on one page share no id", () => {
    // Drawing him only writes markup, so a plain object stands in for the svg.
    const drawn = ["a", "b"].map((id) => {
      const svg = { innerHTML: "", querySelectorAll: () => [] };
      drawPrinterMan(svg as unknown as SVGSVGElement, { x: 0, y: 0, tube: 396, id });
      return svg.innerHTML;
    }).join("");
    assert.doesNotMatch(drawn, /<script|<text|<image|<foreignObject|\son[a-z]+=|javascript:|href=|undefined|NaN/i);
    const all = ids(drawn);
    assert.equal(all.length, 8, "four clip paths each");
    assert.equal(new Set(all).size, all.length, "two printers share an id");
    const refs = [...drawn.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);
    assert.ok(refs.length, "no clip path is used");
    for (const ref of refs) assert.ok(all.includes(ref), `url(#${ref}) points nowhere`);
  });
  check("every tile has its drawing", () => {
    assert.deepEqual(Object.keys(things.TILE_THINGS).sort(), [...TILE_IDS].sort());
    for (const id of ["news", "doodle", "compare", "tips"]) assert.deepEqual(things.TILE_THINGS[id], [things.Box], id);
  });
}

sources()
  .catch((error) => check("sources load", () => { throw error; }))
  .then(() => { console.log("drawings"); return drawings(); })
  .catch((error) => check("drawings load", () => { throw error; }))
  .finally(() => {
    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
  });
