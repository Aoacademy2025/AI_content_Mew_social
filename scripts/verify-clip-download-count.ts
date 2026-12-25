// verify-clip-download-count.ts — redesign step 1, task 1
// (docs/plans/2026-12-23-downloads-and-subtitle-save.md): count clip downloads.
//
//  A) trackClipDownload sends only ids, never throws, and its payload survives the real ingest.
//  B) every finished-clip <a download> is wired with the right surface and kind.
//  C) scripts/clip-download-funnel.sql against a throwaway SQLite built from the real schema.
//
// Run: npm run verify:clip-download-count

import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";

const dir = mkdtempSync(join(tmpdir(), "clip-download-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
execSync("npx prisma db push --skip-generate --accept-data-loss", { stdio: "ignore", env: process.env });

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
  else { failed += 1; console.error(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`); }
}
function same(name: string, actual: unknown, expected: unknown) {
  const sorted = (_key: string, value: unknown) => value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => x.localeCompare(y))) : value;
  const a = JSON.stringify(actual, sorted);
  const e = JSON.stringify(expected, sorted);
  check(name, a === e, `expected ${e}\n        actual   ${a}`);
}
async function section(name: string, body: () => Promise<void>) {
  console.log(name);
  try {
    await body();
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${name} threw: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  }
}

const DAY = 86_400_000;
const BANGKOK = 7 * 3_600_000;
const V2 = "src/app/(dashboard)/video-editor/_v2";

type Anchor = { onClick: string; line: number };

function downloadAnchors(file: string): Anchor[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const anchors: Anchor[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === "a") {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      if (attributes.some((attribute) => attribute.name.getText() === "download")) {
        const onClick = attributes.find((attribute) => attribute.name.getText() === "onClick")?.initializer;
        anchors.push({
          onClick: onClick && ts.isJsxExpression(onClick) ? onClick.expression?.getText() ?? "" : "",
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return anchors;
}

/** Runs the anchor's real onClick expression with stand-ins, and reports what it did. */
function press(expression: string) {
  const calls = { tracked: [] as unknown[], viewed: 0, stopped: 0, prevented: 0 };
  const compiled = ts.transpileModule(`const handler = (${expression});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const factory = new Function(
    "trackClipDownload", "emitFirstClipViewed", "job", "video",
    `${compiled}\nreturn handler;`,
  );
  const handler = factory(
    (input: unknown) => { calls.tracked.push(input); },
    () => { calls.viewed += 1; },
    { jobId: "job-1", output: { videoId: "video-1" } },
    { id: "video-2" },
  ) as (event: unknown) => unknown;
  handler({
    stopPropagation: () => { calls.stopped += 1; },
    preventDefault: () => { calls.prevented += 1; },
  });
  return calls;
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");

  await section("A) trackClipDownload (ids only, never throws)", async () => {
    const { CLIP_DOWNLOAD_EVENT, trackClipDownload } = await import("../src/lib/clip-download-telemetry");
    const { normalizeTelemetryBatch, recordTelemetryBatch } = await import("../src/lib/telemetry");
    const { filterTelemetryBatchForIngest } = await import("../src/lib/telemetry-ingest-filter");

    const beacons: Array<{ url: string; blob: Blob }> = [];
    let beaconThrows = false;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { pathname: "/videos" }, localStorage: { getItem: () => "sess-1", setItem: () => {} } },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        sendBeacon: (url: string, blob: Blob) => {
          if (beaconThrows) throw new Error("beacon refused");
          beacons.push({ url, blob });
          return true;
        },
      },
    });

    same("the event name", CLIP_DOWNLOAD_EVENT, "clip_download_clicked");
    const extra = { surface: "post_desktop", kind: "clip", videoId: "video-1", jobId: "job-1", url: "/renders/a.mp4", title: "t" };
    trackClipDownload(extra as Parameters<typeof trackClipDownload>[0]);
    same("one beacon to the telemetry route", beacons.map((b) => b.url), ["/api/telemetry"]);
    const body = JSON.parse(await beacons[0]!.blob.text());
    same("the event is a product event", [body.name, body.category, body.source], ["clip_download_clicked", "product", "client"]);
    same("properties carry ids only (no url, title, script or file name)", body.properties, {
      surface: "post_desktop", kind: "clip", videoId: "video-1", jobId: "job-1",
    });

    const user = await prisma.user.create({ data: { name: "Payload", email: "payload@example.invalid" } });
    const events = filterTelemetryBatchForIngest(normalizeTelemetryBatch(body));
    await recordTelemetryBatch(user.id, events);
    const row = await prisma.telemetryEvent.findFirst({ where: { name: CLIP_DOWNLOAD_EVENT, userId: user.id } });
    same("the server stores the person and every key", JSON.parse(row?.properties ?? "null"), {
      surface: "post_desktop", kind: "clip", videoId: "video-1", jobId: "job-1",
    });

    // The clip pages of the new look (redesign step 4): new surfaces and the kind "share" come through the same way.
    const fromClipPages = (["finished_desktop", "finished_mobile", "edit_desktop", "edit_mobile"] as const).flatMap((surface) =>
      (["clip", "tiktok_sound", "share"] as const).map((kind) => ({ surface, kind, videoId: "video-3", jobId: "job-3" })));
    await prisma.telemetryEvent.deleteMany();
    beacons.length = 0;
    for (const download of fromClipPages) trackClipDownload(download);
    for (const { blob } of beacons) {
      await recordTelemetryBatch(user.id, filterTelemetryBatchForIngest(normalizeTelemetryBatch(JSON.parse(await blob.text()))));
    }
    const kept = await prisma.telemetryEvent.findMany({ where: { name: CLIP_DOWNLOAD_EVENT, userId: user.id } });
    const inOrder = (rows: unknown[]) => rows.map((one) => JSON.stringify(one, ["surface", "kind", "videoId", "jobId"])).sort();
    same("every surface and kind of the clip pages is stored as it was sent",
      inOrder(kept.map(({ properties }) => JSON.parse(properties ?? "null"))), inOrder(fromClipPages));
    await prisma.telemetryEvent.deleteMany();
    await prisma.user.deleteMany();

    let threw: unknown = null;
    beaconThrows = true;
    try { trackClipDownload({ surface: "gallery_touch" as "gallery_mobile", kind: "clip", videoId: "video-1" }); }
    catch (error) { threw = error; }
    check("a throwing sendBeacon does not escape", threw === null, String(threw));

    Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
    try { trackClipDownload({ surface: "gallery_mobile", kind: "clip" }); }
    catch (error) { threw = error; }
    check("a failure while building the payload does not escape", threw === null, String(threw));
    Reflect.deleteProperty(globalThis, "window");
  });

  await section("B) the eight download buttons", async () => {
    const editorIds = { videoId: "video-1", jobId: "job-1" };
    const files = [
      { file: `${V2}/PostPhase.tsx`, surfaces: [["post_desktop", "clip"], ["post_desktop", "tiktok_sound"]], ids: editorIds, gallery: false },
      { file: `${V2}/PostPhaseMobile.tsx`, surfaces: [["post_mobile", "clip"], ["post_mobile", "tiktok_sound"]], ids: editorIds, gallery: false },
      { file: `${V2}/EditorV2Shell.tsx`, surfaces: [["exported_view", "clip"], ["exported_view", "tiktok_sound"]], ids: editorIds, gallery: false },
      { file: "src/components/clips/classic-videos.tsx", surfaces: [["gallery_desktop", "clip"], ["gallery_mobile", "clip"]], ids: { videoId: "video-2" }, gallery: true },
    ];
    for (const { file, surfaces, ids, gallery } of files) {
      const anchors = downloadAnchors(file);
      same(`${file}: exactly two download anchors`, anchors.length, 2);
      surfaces.forEach(([surface, kind], index) => {
        const anchor = anchors[index];
        const label = `${surface}/${kind}`;
        if (!anchor?.onClick) { check(`${label}: has an onClick`, false, file); return; }
        let calls: ReturnType<typeof press>;
        try { calls = press(anchor.onClick); }
        catch (error) { check(`${label}: onClick runs`, false, `${file}:${anchor.line} ${String(error)}`); return; }
        same(`${label}: records the download`, calls.tracked, [{ surface, kind, ...ids }]);
        same(`${label}: never cancels the download`, calls.prevented, 0);
        // The touch button relies on its row's stopPropagation (verify:gallery-touch).
        if (gallery) same(`${label}: keeps its own stopPropagation`, calls.stopped, surface === "gallery_desktop" ? 1 : 0);
        else same(`${label}: keeps emitFirstClipViewed`, calls.viewed, 1);
      });
    }
  });

  await section("C) scripts/clip-download-funnel.sql", async () => {
    const sql = readFileSync("scripts/clip-download-funnel.sql", "utf8");
    // The production server has sqlite3 3.37; unixepoch() arrived in 3.38.
    check("no function newer than the server's sqlite3", !/\bunixepoch\s*\(/.test(sql));
    const code = sql.replace(/--.*$/gm, "").trim().replace(/;$/, "");
    const keywords = code.replace(/'[^']*'/g, "''"); // 'create' is a job type, not a statement
    check("one read-only statement", /^WITH\b/i.test(keywords) && !keywords.includes(";")
      && !/\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER|CREATE|ATTACH|PRAGMA|json_each)\b/i.test(keywords));

    const now = Date.now();
    const today = Math.floor((now + BANGKOK) / DAY);
    // Day 0 of the Unix epoch was a Thursday, so Monday is (day + 3) % 7 === 0.
    const thisMonday = (today - ((today + 3) % 7)) * DAY - BANGKOK;
    const weekStart = (weeksAgo: number) => thisMonday - weeksAgo * 7 * DAY;
    const weekLabel = (weeksAgo: number) => new Date(weekStart(weeksAgo) + BANGKOK).toISOString().slice(0, 10);

    async function person(key: string, signup: number, role: "USER" | "ADMIN" = "USER") {
      await prisma.user.create({
        data: { id: key, name: key, email: `${key}@example.invalid`, role, createdAt: new Date(signup) },
      });
    }
    const job = (userId: string, type: string, status: string, at: number) =>
      prisma.videoJob.create({ data: { userId, type, status, inputJson: "{}", createdAt: new Date(at) } });
    const pressed = (userId: string, at: number) =>
      prisma.telemetryEvent.create({ data: { userId, name: "clip_download_clicked", createdAt: new Date(at) } });
    const tool = (userId: string, toolName: string, status: string, at: number) =>
      prisma.toolCallAudit.create({ data: { userId, toolName, status, createdAt: new Date(at) } });

    // The first recorded press lands just after week 3 began.
    const firstPress = weekStart(3) + 3_600_000;
    await person("early", weekStart(3) - DAY);
    await pressed("early", firstPress);

    const cohort = weekStart(2) + DAY;
    for (const key of ["repeat", "day6", "day8", "ai", "denied", "both", "failed"]) await person(key, cohort);
    await job("repeat", "create", "done", cohort + DAY);
    await job("repeat", "export", "done", cohort + 2 * DAY);
    for (const offset of [0, 1_000, 2_000]) await pressed("repeat", cohort + 2 * DAY + offset);
    await pressed("day6", cohort + 6 * DAY);
    await pressed("day8", cohort + 8 * DAY);
    await tool("ai", "download_video", "ok", cohort + DAY);
    await tool("denied", "download_video", "denied", cohort + DAY);
    await tool("denied", "get_video", "ok", cohort + DAY);
    await pressed("both", cohort + DAY);
    await tool("both", "download_video", "ok", cohort + DAY);
    await job("failed", "create", "failed", cohort + DAY);
    await job("failed", "export", "processing", cohort + DAY);

    const fresh = Math.max(weekStart(0), now - 3_600_000);
    await person("fresh", fresh);
    await pressed("fresh", fresh);

    // Signed up long ago: counts in last_30_days only.
    await person("old", now - 200 * DAY);
    await job("old", "create", "done", now - 2 * DAY);
    await pressed("old", now - 2 * DAY);

    await person("team", cohort, "ADMIN");
    await job("team", "create", "done", cohort + DAY);
    await job("team", "export", "done", cohort + DAY);
    await pressed("team", cohort + DAY);
    await tool("team", "download_video", "ok", cohort + DAY);

    // SQLite column defaults write text timestamps; Prisma writes integer milliseconds.
    const asText = (table: string, column: string, key: string) => prisma.$executeRawUnsafe(
      `UPDATE "${table}" SET createdAt = datetime(createdAt / 1000, 'unixepoch') WHERE "${column}" = '${key}'`,
    );
    await asText("User", "id", "day6");
    await asText("User", "id", "day8");
    await asText("TelemetryEvent", "userId", "day6");
    await asText("TelemetryEvent", "userId", "day8");
    await asText("VideoJob", "userId", "repeat");
    await asText("ToolCallAudit", "userId", "both");

    const COLUMNS = ["signup_week", "signups", "made_clip", "exported", "downloaded", "fetched_by_ai", "got_file", "complete"];
    async function run() {
      const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(code);
      // Prisma returns a computed column that starts with NULL as text; sqlite3 prints it the same.
      return rows.map((row) => Object.fromEntries(Object.entries(row).map(([column, value]) =>
        [column, value !== null && column !== "signup_week" ? Number(value) : value])));
    }
    const values = (row: Record<string, unknown> | undefined) => (row ? COLUMNS.slice(1).map((c) => row[c]) : null);

    let rows = await run();
    const week = (weeksAgo: number) => values(rows.find((row) => row.signup_week === weekLabel(weeksAgo)));
    const recent = () => values(rows.find((row) => row.signup_week === "last_30_days"));
    same("only counts come out: no id, e-mail or name", Object.keys(rows[0] ?? {}).join(), COLUMNS.join());
    same("12 weeks oldest first, then the 30-day row", rows.map((row) => row.signup_week),
      [...Array.from({ length: 12 }, (_, i) => weekLabel(11 - i)), "last_30_days"]);
    //                                             signups made exp dl ai got complete
    same("repeat presses once, day 6 in, day 8 out, AI-only in got_file only, team out",
      week(2), [7, 1, 1, 3, 2, 4, 1]);
    same("a week younger than 7 days is not complete", week(0), [1, 0, 0, 1, 0, 1, 0]);
    same("a measured week with no signups reads 0", week(1), [0, 0, 0, 0, 0, 0, 1]);
    same("the week the first event landed in is NULL, not 0", week(3), [0, 0, 0, null, 0, null, 1]);
    same("an earlier week is NULL even though someone later pressed", week(4), [1, 0, 0, null, 0, null, 1]);
    same("last_30_days counts people whatever their signup date", recent(), [9, 2, 1, 7, 2, 8, null]);

    // The clip pages: a file that was handed over, given again and shared is one person, beside those of the old surfaces.
    await person("clip-page", cohort);
    for (const properties of [
      { surface: "finished_mobile", kind: "clip" }, { surface: "finished_mobile", kind: "share" }, { surface: "edit_mobile", kind: "clip" },
    ]) {
      await prisma.telemetryEvent.create({
        data: { userId: "clip-page", name: "clip_download_clicked", properties: JSON.stringify(properties), createdAt: new Date(cohort + DAY) },
      });
    }
    await person("only-shared", cohort);
    await prisma.telemetryEvent.create({
      data: { userId: "only-shared", name: "clip_download_clicked", properties: JSON.stringify({ surface: "edit_mobile", kind: "share" }), createdAt: new Date(cohort + DAY) },
    });
    rows = await run();
    same("new surfaces and kinds count each person once, and the old ones still count", week(2), [9, 1, 1, 5, 2, 6, 1]);
    same("the same in last_30_days", recent(), [11, 2, 1, 9, 2, 10, null]);
    for (const key of ["clip-page", "only-shared"]) {
      await prisma.telemetryEvent.deleteMany({ where: { userId: key } });
      await prisma.user.delete({ where: { id: key } });
    }

    await prisma.telemetryEvent.deleteMany();
    rows = await run();
    same("before any event: weeks are NULL", week(2), [7, 1, 1, null, 2, null, 1]);
    same("before any event: the 30-day row is NULL too", recent(), [9, 2, 1, null, 2, null, null]);
  });

  await prisma.$disconnect();
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows may still hold the file */ }
  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
