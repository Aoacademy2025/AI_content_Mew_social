/** Read a local JSON snapshot {runs,events}; print aggregate counts and timing only. */
import fs from "node:fs";
import { aggregateClipStageTimings } from "../src/lib/render/clip-stage-timings";

const file = process.argv[2];
if (!file) throw new Error("usage: npx tsx scripts/diagnose-clip-stage-timings.ts <offline-snapshot.json>");
const input = JSON.parse(fs.readFileSync(file, "utf8"));
console.log(JSON.stringify(aggregateClipStageTimings(input), null, 2));
