import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archive, restore } from "./style-preview-archive.mjs";

const dir = mkdtempSync(join(tmpdir(), "style-test-"));
try {
  mkdirSync(join(dir,"input"));
  const file = "clip-test.mp4";
  writeFileSync(join(dir,"input",file),"preview");
  const backup = join(dir,"backup");
  const copy = join(dir,"restored");
  archive(join(dir,"input"),backup);
  restore(backup,copy);
  assert.equal(readFileSync(join(copy,file),"utf8"),"preview");
  assert.throws(()=>restore(backup,copy),/EEXIST/);
  writeFileSync(join(backup,file),"corrupt");
  assert.throws(()=>restore(backup,join(dir,"bad")),/checksum/);
  writeFileSync(join(backup,"manifest.json"),JSON.stringify([ {name:"../outside.mp4"} ]));
  assert.throws(()=>restore(backup,join(dir,"unsafe")),/Invalid/);
  console.log("PASS preview archive roundtrip, overwrite refusal, corruption and traversal");
} finally {
  rmSync(dir,{recursive:true,force:true});
}
