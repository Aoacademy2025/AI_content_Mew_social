import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const query = readFileSync(new URL("./style-showcase-funnel.sql", import.meta.url), "utf8");
const db = `
CREATE TABLE TelemetryEvent(name,sessionId,userId,properties,createdAt,dedupeKey);
CREATE TABLE EditorProject(id,userId,appliedStyleSlug);
CREATE TABLE VideoJob(projectId,userId,type,status,videoId,createdAt);
INSERT INTO TelemetryEvent VALUES
('style_preview_played','a',NULL,'{"slug":"clip-a","example":"one"}',100,NULL),
('style_preview_played','a',NULL,'{"slug":"clip-a","example":"one"}',110,NULL),
('style_preview_played','b','b','{"slug":"clip-a","example":"one"}',110,NULL),
('style_preview_played','c','c','{"slug":"clip-a","example":"one"}',110,NULL),
('style_preview_played','d','d','{"slug":"clip-a","example":"one"}',110,NULL),
('style_preview_played','e','e','{"slug":"clip-a","example":"one"}',110,NULL),
('style_applied','a','a','{"slug":"clip-a"}',120,'style_apply:p1'),
('style_applied','b','b','{"slug":"clip-a"}',120,'style_apply:p2'),
('style_applied','c','c','{"slug":"clip-a"}',90,'style_apply:p3'),
('style_applied','d','d','{"slug":"clip-b"}',120,'style_apply:p4'),
('style_applied','e','e','{"slug":"clip-a"}',120,NULL);
INSERT INTO EditorProject VALUES ('p1','a','clip-a'), ('p2','b','clip-a'), ('p3','c','clip-a'), ('p4','d','clip-b');
INSERT INTO VideoJob VALUES ('p1','a','export','done','v',121),('p1','a','export','done','w',122),
 ('p2','other','export','done','x',121),('p2','b','export','failed',NULL,121),
 ('p2','b','create','done',NULL,121),('p2','b','export','done','y',80);
`;
const run = (extra) =>
  execFileSync("sqlite3", [":memory:"], { input: db + extra + query, encoding: "utf8" }).trim();
assert.equal(run(""), "clip-a|one|5|2|1");
assert.equal(run("UPDATE VideoJob SET status='failed';"), "clip-a|one|5|2|0");
assert.equal(
  run("UPDATE TelemetryEvent SET createdAt=900000000 WHERE name='style_applied';"),
  "clip-a|one|5|0|0",
);
console.log("Showcase funnel checks passed");
