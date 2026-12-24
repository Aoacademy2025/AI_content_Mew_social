/**
 * Makes public/create/<tileId>/{small,big}.{mp4,jpg} and public/create/voices/<voiceId>.mp3 for the
 * Create page (redesign step 3). The source clips live outside the repo, one file per tile named
 * <tileId>.mp4 and one per voice named <voiceId>.mp4.
 *
 *   node scripts/build-create-media.mjs --clean <folder> [--words <folder>] [tileId ...]
 *   node scripts/build-create-media.mjs --voices <folder> [voiceId ...]
 *
 *   --clean  clips without words on them. Makes small.*, and big.* when there is no clip with words.
 *            Repeatable: the first folder that has the file wins.
 *   --words  the same clips with their words on. Makes big.*. Repeatable.
 *   CREATE_MEDIA_CLEAN and CREATE_MEDIA_WORDS say the same from the environment
 *   (several folders: separated the way PATH is).
 *   --voices clips of the voices of src/lib/gemini-voices.ts; only their sound is used.
 *   No names: all ten tiles and all voices, as far as their folder is given. FFMPEG_PATH and
 *   FFPROBE_PATH override the two programs on PATH.
 *
 * To change one example, put the new <tileId>.mp4 in the clean folder (and in the words folder, or
 * take the old one out of it) and run the script for that tile alone. Then look at its two stills.
 *
 * A words clip is taken for an old one, and left out with a warning, when it is not as long as the
 * clean one, or when it has not changed since it was last used and the clean one has. The second is
 * read from scripts/create-media-sources.json (hashes of the sources, written by this script; commit
 * it with the pictures). If such a words clip is right after all, delete the tile's entry there.
 *
 * Then: npm run verify:create-media, and `git add -f public/create` (.jpg files are ignored).
 */
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { hashFile, isOldWords, nextRecord, readRecords, saveRecord } from "./create-media-record.mjs";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const OUT = path.join(import.meta.dirname, "..", "public", "create");
const RECORDS = path.join(import.meta.dirname, "create-media-sources.json");

const TILE_IDS = [
  "unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic",
  "news", "doodle", "compare", "tips",
];
/** The second the two pictures are taken at: on the first frame the words are still fading in. */
const STILL_AT = 0.5;
/** The voices the product offers, read from its own list. */
const VOICE_IDS = [
  ...readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "gemini-voices.ts"), "utf8").matchAll(/\bid: "(\w+)"/g),
].map((match) => match[1]);
/** Every voice sample is set to this loudness, in LUFS, with this much quiet before and after, in ms. */
const VOICE_LUFS = -18;
const VOICE_QUIET_MS = 100;
/** Tried in this order; the first that fits its limit is kept. Limits are in bytes. */
const ladder = (sizes, values) => sizes.flatMap((width) => values.map((value) => ({ width, value })));
const SMALL_CLIP = { limit: 200_000, tries: [...ladder([360], [28, 30, 32]), ...ladder([270], [30, 32, 34, 36])] };
const BIG_CLIP = { limit: 900_000, tries: ladder([720], [23, 25, 27, 29, 31, 33, 35]) };
const SMALL_STILL = { limit: 40_000, tries: ladder([360, 270], [4, 5, 6, 7, 8, 9]) };
const BIG_STILL = { limit: 40_000, tries: [...ladder([720, 540, 450], [3, 4, 5, 6, 7, 8, 9]), ...ladder([360], [6, 9, 12])] };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    clean: { type: "string", multiple: true },
    words: { type: "string", multiple: true },
    voices: { type: "string" },
  },
});
const folders = (given, env) => given ?? (env ? env.split(path.delimiter).filter(Boolean) : []);
const cleanFolders = folders(values.clean, process.env.CREATE_MEDIA_CLEAN);
const wordsFolders = folders(values.words, process.env.CREATE_MEDIA_WORDS);
const voicesFolder = values.voices;
/** The names given, or all of them; none when their folder is not given. */
const pick = (all, given) => (!given ? [] : positionals.length ? positionals.filter((name) => all.includes(name)) : all);
const wanted = pick(TILE_IDS, cleanFolders.length);
const voices = pick(VOICE_IDS, voicesFolder);

const unknown = positionals.filter((name) => !wanted.includes(name) && !voices.includes(name));
const nothing = !cleanFolders.length && !voicesFolder;
if (unknown.length || nothing) {
  console.error(nothing ? "Give the folder of source clips with --clean, or of voice clips with --voices." : `Unknown name, or its folder is not given: ${unknown.join(", ")}`);
  console.error(`Tiles: ${TILE_IDS.join(" ")}\nVoices: ${VOICE_IDS.join(" ")}`);
  process.exit(1);
}
const missing = [...cleanFolders, ...wordsFolders, ...(voicesFolder ? [voicesFolder] : [])].filter(
  (folder) => !statSync(folder, { throwIfNoEntry: false })?.isDirectory(),
);
if (missing.length) {
  console.error(`No such folder: ${missing.join(", ")}`);
  process.exit(1);
}

const find = (list, id) => list.map((folder) => path.join(folder, `${id}.mp4`)).find((file) => existsSync(file));

async function probe(file) {
  const { stdout } = await run(FFPROBE, [
    "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width:format=duration", "-of", "json", file,
  ]);
  const data = JSON.parse(stdout);
  return { width: data.streams[0].width, seconds: Number(data.format.duration) };
}

/** Always 9:16 with even sides; a source of another shape is cut at its middle. */
function frame(width) {
  const unit = Math.floor(width / 18) * 2; // width = 9 * unit, height = 16 * unit, both even
  const [w, h] = [unit * 9, unit * 16];
  return `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
}
const PLAIN = ["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact"];

/** Encodes down the ladder until the file fits. Never wider than the source. */
async function fit(rule, sourceWidth, target, args) {
  const tried = new Set();
  for (const { width, value } of rule.tries) {
    const w = Math.min(width, sourceWidth);
    if (tried.has(`${w}/${value}`)) continue;
    tried.add(`${w}/${value}`);
    await run(FFMPEG, ["-v", "error", "-y", ...args(frame(w), String(value)), ...PLAIN, target]);
    const bytes = statSync(target).size;
    if (bytes <= rule.limit) return bytes;
  }
  throw new Error(`${path.basename(target)} stays above ${rule.limit} bytes: the source clip is too long or too busy`);
}

async function build(id, work) {
  const clean = find(cleanFolders, id);
  if (!clean) throw new Error(`no ${id}.mp4 in ${cleanFolders.join(", ")}`);
  const cleanInfo = await probe(clean);
  const record = readRecords(RECORDS)[id];
  const cleanHash = hashFile(clean);
  let words = find(wordsFolders, id);
  let wordsHash = words ? hashFile(words) : null;
  if (words) {
    const why =
      (Math.abs((await probe(words)).seconds - cleanInfo.seconds) > 0.25 && `is not as long as ${clean}`) ||
      (isOldWords(record, cleanHash, wordsHash) && `is unchanged although ${clean} is new`);
    if (why) {
      console.warn(`  !! ${id}: ${words} ${why}; taken for an old clip, big.* made without words`);
      words = undefined;
      wordsHash = null;
    }
  }
  const big = words ?? clean;
  const bigInfo = words ? await probe(words) : cleanInfo;

  // Clips are tv range: some players ignore the full-range flag and crush the contrast. The pictures
  // stay full range, as every JPEG is read. Four reference frames keep 720x1280 at H.264 level 3.1
  // (the preset's sixteen ask for 5.0, which older phones do not decode).
  const clip = (source) => (filter, crf) => [
    "-i", source,
    "-map", "0:v:0", "-an", "-vf", `${filter},scale=out_range=tv,format=yuv420p`,
    "-c:v", "libx264", "-preset", "veryslow", "-refs", "4", "-crf", crf,
    "-pix_fmt", "yuv420p", "-color_range", "tv", "-movflags", "+faststart",
  ];
  const picture = (source) => (filter, q) => [
    "-ss", String(STILL_AT), "-i", source, "-frames:v", "1", "-vf", filter, "-q:v", q, "-f", "image2", "-update", "1",
  ];
  const made = [
    ["small.mp4", SMALL_CLIP, cleanInfo.width, clip(clean)],
    ["big.mp4", BIG_CLIP, bigInfo.width, clip(big)],
    ["small.jpg", SMALL_STILL, cleanInfo.width, picture(clean)],
    ["big.jpg", BIG_STILL, bigInfo.width, picture(big)],
  ];
  const sizes = [];
  const scratch = path.join(work, id);
  mkdirSync(scratch);
  for (const [name, rule, width, args] of made) {
    sizes.push(`${name} ${await fit(rule, width, path.join(scratch, name), args)}`);
  }
  // Only a whole set replaces the old one.
  mkdirSync(path.join(OUT, id), { recursive: true });
  for (const [name] of made) copyFileSync(path.join(scratch, name), path.join(OUT, id, name));
  if (record?.words && !words) console.warn(`  !! ${id}: had words on big.* at the last build, has none now`);
  await saveRecord(RECORDS, id, nextRecord(record, cleanHash, wordsHash));
  console.log(`${id}\n  small from ${clean}\n  big from   ${big}\n  ${sizes.join(" | ")}`);
}

/** Loudness in LUFS and true peak in dB of a file's sound, taken as one channel. */
async function measure(file) {
  const { stderr } = await run(FFMPEG, [
    "-hide_banner", "-nostats", "-i", file, "-map", "0:a:0", "-ac", "1", "-af", "ebur128=peak=true", "-f", "null", "-",
  ]);
  const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
  return { lufs: Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)[1]), peak: Number(summary.match(/Peak:\s+(-?[\d.]+) dBFS/)[1]) };
}

/**
 * The sound of one voice clip as a small mono MP3: brought to VOICE_LUFS by level alone, its own
 * silence cut off both ends and VOICE_QUIET_MS put there instead. No tags.
 */
async function buildVoice(id, work) {
  const source = path.join(voicesFolder, `${id}.mp4`);
  if (!existsSync(source)) throw new Error(`no ${id}.mp4 in ${voicesFolder}`);
  const gain = VOICE_LUFS - (await measure(source)).lufs;
  // Cuts the silence at the start, then eases the new edge in. Run backwards, it does the end.
  const edge = "silenceremove=start_periods=1:start_threshold=-60dB:detection=peak,afade=t=in:d=0.005";
  const target = path.join(work, `${id}.mp3`);
  await run(FFMPEG, [
    "-v", "error", "-y", "-i", source, "-map", "0:a:0", "-vn",
    "-af", `aformat=channel_layouts=mono,volume=${gain.toFixed(2)}dB,${edge},areverse,${edge},areverse,` +
      `adelay=${VOICE_QUIET_MS},apad=pad_dur=${VOICE_QUIET_MS / 1000}`,
    "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "48000", "-ac", "1",
    "-map_metadata", "-1", "-id3v2_version", "0", "-write_xing", "0", "-fflags", "+bitexact", "-flags:a", "+bitexact", target,
  ]);
  const made = await measure(target);
  if (made.peak > -0.5) throw new Error(`${id}: too peaky to be set to ${VOICE_LUFS} LUFS without clipping (${made.peak} dB)`);
  mkdirSync(path.join(OUT, "voices"), { recursive: true });
  copyFileSync(target, path.join(OUT, "voices", `${id}.mp3`));
  console.log(`${id}: ${statSync(target).size} bytes, ${made.lufs} LUFS, peak ${made.peak} dB (gain ${gain.toFixed(1)} dB)`);
}

const work = mkdtempSync(path.join(os.tmpdir(), "create-media-"));
const queue = [...wanted.map((id) => [build, id]), ...voices.map((id) => [buildVoice, id])];
const failed = [];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const [make, id] = job;
      try {
        await make(id, work);
      } catch (error) {
        failed.push(id);
        console.error(`${id}: ${error.message}`);
      }
    }
  }),
);
rmSync(work, { recursive: true, force: true });
if (failed.length) {
  console.error(`Failed: ${failed.join(", ")}`);
  // Its pictures may be new already while the record still names the old clips: an old clip with words would then pass for a right one.
  console.error("Run the script again for these alone, before any other source clip changes.");
  process.exit(1);
}
