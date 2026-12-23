/**
 * Pictures, drawings and voice samples of the Create page (redesign step 3, task 6).
 * The pictures are made by scripts/build-create-media.mjs from clips kept outside the repo.
 * No ffmpeg here: the files are read directly, so the check runs anywhere.
 * Run: npm run verify:create-media
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement, Fragment, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GEMINI_VOICES } from "../src/lib/gemini-voices";

/** Turn on in the commit that adds the voice samples. */
const VOICE_SAMPLES_MADE: boolean = false;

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

function mp4Tracks(data: Buffer) {
  const child = (parent: { from: number; to: number }, type: string) => {
    const box = boxes(data, parent.from, parent.to).find((b) => b.type === type);
    assert.ok(box, `MP4 has no ${type} box`);
    return box;
  };
  const moov = child({ from: 0, to: data.length }, "moov");
  return boxes(data, moov.from, moov.to)
    .filter((b) => b.type === "trak")
    .map((trak) => {
      const hdlr = child(child(trak, "mdia"), "hdlr");
      const tkhd = child(trak, "tkhd");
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

console.log("voice samples");
{
  const files = GEMINI_VOICES.map((voice) => path.join(ROOT, "voices", `${voice.id}.mp3`));
  const made = files.filter((file) => existsSync(file));
  if (VOICE_SAMPLES_MADE) {
    check("every voice has its sample", () => assert.deepEqual(files.filter((file) => !existsSync(file)), []));
  } else {
    console.log(`  --  ${files.length - made.length} of ${files.length} voice samples not made yet`);
  }
  check("a voice sample that exists is inside its size", () => {
    for (const file of made) assert.ok(statSync(file).size <= VOICE_LIMIT, `${file} is above ${VOICE_LIMIT} bytes`);
  });
}

console.log("drawings");
check("no private path in the script that makes the pictures", () => {
  const script = readFileSync("scripts/build-create-media.mjs", "utf8");
  assert.doesNotMatch(script, /\.heroai-ops|[A-Za-z]:[\\/]Users|\/Users\/|claude\.ai/);
});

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

drawings()
  .catch((error) => check("drawings load", () => { throw error; }))
  .finally(() => {
    console.log(`\n${passed} passed, ${failures.length} failed`);
    if (failures.length) process.exitCode = 1;
  });
