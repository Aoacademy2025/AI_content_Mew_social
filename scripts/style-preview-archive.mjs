// Local directories only. Restore always targets a fresh staging directory.
import { createHash } from "node:crypto";
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const media = /^[a-zA-Z0-9_-]+\.(?:mp4|webm|png|jpe?g|webp)$/i;
function describe(dir, name) {
  if (typeof name !== "string" || !media.test(name) || !lstatSync(join(dir, name)).isFile()) {
    throw new Error("Invalid preview file");
  }
  const data = readFileSync(join(dir, name));
  return { name, bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

function copyVerified(source, destination, entries) {
  if (!Array.isArray(entries) || !entries.length) throw new Error("Invalid or empty manifest");
  const verify = (dir, entry) => {
    const observed = describe(dir, entry.name);
    if (observed.bytes !== entry.bytes || observed.sha256 !== entry.sha256) throw new Error("Preview checksum mismatch");
  };
  entries.forEach(entry => verify(source, entry));
  mkdirSync(destination);
  for (const entry of entries) {
    copyFileSync(join(source, entry.name), join(destination, entry.name), constants.COPYFILE_EXCL);
    verify(destination, entry);
  }
  console.log("Verified", entries.length, "preview files");
}

export function archive(source, destination) {
  const entries = readdirSync(source).filter(name => media.test(name)).sort().map(name => describe(source, name));
  copyVerified(source, destination, entries);
  writeFileSync(join(destination, "manifest.json"), JSON.stringify(entries, null, 2) + "\n", { flag: "wx" });
}

export function restore(source, destination) {
  copyVerified(source, destination, JSON.parse(readFileSync(join(source, "manifest.json"), "utf8")));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , command, source, destination] = process.argv;
  if (!["archive", "restore"].includes(command) || !source || !destination) {
    throw new Error("Usage: node scripts/style-preview-archive.mjs archive|restore SOURCE NEW_DIRECTORY");
  }
  (command === "archive" ? archive : restore)(source, destination);
}
