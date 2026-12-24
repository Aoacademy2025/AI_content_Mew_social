/**
 * Which source clips each tile's pictures were last made from (scripts/create-media-sources.json).
 * Hashes only, never a path: the file is in a public repo.
 *
 *   { "<tileId>": { "clean": <sha256>, "words": <sha256 or null>, "earlier"?: { "clean", "words" } } }
 *
 * `words` is null when big.* was made without words; `earlier` then keeps the last pair that had them.
 */
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";

export const hashFile = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The last clean clip and words clip that were used together. */
const lastPair = (record) => (record?.words ? record : record?.earlier);

/** The words file of last time beside another clean clip: it was not changed along with it. */
export function isOldWords(record, clean, words) {
  const pair = lastPair(record);
  return Boolean(pair) && pair.words === words && pair.clean !== clean;
}

/** `words` is null when big.* was made without words. */
export function nextRecord(record, clean, words) {
  if (words) return { clean, words };
  const pair = lastPair(record);
  return pair ? { clean, words: null, earlier: { clean: pair.clean, words: pair.words } } : { clean, words: null };
}

export function readRecords(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

/** Sets one tile's record and leaves the others, also when several runs write at the same time. */
export async function saveRecord(file, id, record) {
  const lock = `${file}.lock`;
  for (let tries = 0; ; tries += 1) {
    try {
      closeSync(openSync(lock, "wx"));
      break;
    } catch (error) {
      // Windows says EPERM for a lock that is just being removed.
      if (!["EEXIST", "EPERM"].includes(error.code) || tries >= 200) {
        throw new Error(`cannot lock the record (${error.code}); if no other run is going, delete ${lock}`);
      }
      await wait(50);
    }
  }
  try {
    const records = { ...readRecords(file), [id]: record };
    const sorted = Object.fromEntries(Object.keys(records).sort().map((key) => [key, records[key]]));
    writeFileSync(`${file}.new`, `${JSON.stringify(sorted, null, 2)}\n`);
    // A reader sees the old file or the new one, never half. Windows says no while somebody reads the old one.
    for (let tries = 0; ; tries += 1) {
      try {
        renameSync(`${file}.new`, file);
        break;
      } catch (error) {
        if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || tries >= 40) throw error;
        await wait(50);
      }
    }
  } finally {
    rmSync(lock, { force: true });
  }
}
