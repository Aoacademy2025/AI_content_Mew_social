/** What "คลิปของฉัน" makes of the videos, projects and jobs the server names: one card per clip, in the right state. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_EDITOR_PROJECT_TITLE } from "../src/lib/editor-project-title";
import { clipCards, clipLength, fileName, goingSoon, lastDay, shownCards, type ClipCard, type ListedProject, type ListedVideo } from "../src/components/clips/clip-list";

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 10, 5, 0) - minutes * 60_000).toISOString();
const video = (id: string, more: Partial<ListedVideo> = {}): ListedVideo => ({
  id, status: "COMPLETED", videoUrl: `/${id}.mp4`, avatarVideoUrl: null, script: null, thumbnail: null, createdAt: at(0), expiresAt: null, ...more,
});
const project = (id: string, status: string, more: Partial<ListedProject> = {}): ListedProject => ({ id, title: id, status, createdAt: at(0), updatedAt: at(0), ...more });
const job = (id: string, projectId: string | null) => ({ jobId: id, projectId, title: id, at: at(0) });
const NONE = { making: [], failed: [] };
const brief = (cards: ClipCard[]) => cards.map(({ key, kind, href }) => [key, kind, href]);

let passed = 0;
function check(name: string, run: () => void) {
  run();
  passed += 1;
  console.log(`  ok  ${name}`);
}

check("nothing gives nothing", () => assert.deepEqual(clipCards([], [], NONE), []));

check("a file with a project opens the page of the clip, one without is played in the list", () => {
  const cards = clipCards([video("a", { project: { id: "pa", title: "ชื่อ" } }), video("b")], [project("pa", "exported")], NONE);
  assert.deepEqual(brief(cards), [["v-a", "done", "/clip/pa"], ["v-b", "done", null]]);
  assert.equal(cards[0].editHref, "/clip/pa/edit");
  assert.equal(cards[1].clip, "/b.mp4");
});

check("a finished clip without a file stands there too, and asks its job for a picture", () => {
  const [card] = clipCards([], [project("p", "post", { activeJobId: "j" })], NONE);
  assert.deepEqual([card.kind, card.href, card.file, card.lookAtJob], ["done", "/clip/p", null, "j"]);
});

check("while a new file is made, the clip stands there once", () => {
  assert.deepEqual(brief(clipCards([video("a", { project: { id: "p", title: "" } })], [project("p", "exporting")], NONE)), [["v-a", "done", "/clip/p"]]);
  const [card] = clipCards([], [project("p", "exporting")], NONE);
  assert.deepEqual([card.kind, card.filing], ["done", true]);
});

check("a clip that is being made is told once: by its job", () => {
  const cards = clipCards([video("a", { status: "PROCESSING", project: { id: "p", title: "" } })], [project("p", "rendering", { activeJobId: "j" })], { making: [job("j", "p")], failed: [] });
  assert.deepEqual(brief(cards), [["j-j", "making", "/making/j"]]);
});
check("the same without the job in the list of news", () => {
  const cards = clipCards([video("a", { status: "PROCESSING", project: { id: "p", title: "" } })], [project("p", "rendering", { activeJobId: "j" })], NONE);
  assert.deepEqual(brief(cards), [["p-p", "making", "/making/j"]]);
});

check("a clip that failed is one, not a draft beside it; made again since, it did not fail", () => {
  assert.deepEqual(brief(clipCards([], [project("p", "draft")], { making: [], failed: [job("j", "p")] })), [["j-j", "failed", "/making/j"]]);
  assert.deepEqual(brief(clipCards([], [project("p", "post")], { making: [], failed: [job("j", "p")] })), [["p-p", "done", "/clip/p"]]);
  assert.deepEqual(brief(clipCards([], [project("p", "rendering")], { making: [job("j2", "p")], failed: [job("j", "p")] })), [["j-j2", "making", "/making/j2"]]);
});

check("an export that failed leaves its clip and says so", () => {
  const cards = clipCards([video("a", { status: "FAILED", project: { id: "p", title: "" } })], [project("p", "post")], NONE);
  assert.deepEqual(cards.map(({ kind }) => kind).sort(), ["done", "failed"]);
});

check("a draft of Create goes back to Create, any other one to the editor", () => {
  const script = "คำแรก\nคำที่สอง";
  const cards = clipCards([], [
    project("made", "draft", { draft: { createTile: "tips", script, mediaSource: "hero_image" } }),
    project("editor", "draft", { draft: { script } }),
  ], NONE);
  assert.equal(cards.find(({ projectId }) => projectId === "editor")!.href, "/video-editor?projectId=editor");
  assert.equal(cards.find(({ projectId }) => projectId === "made")!.href, "/dashboard?from=made");
  assert.equal(cards.every(({ words }) => words === script), true);
});

check("a project without a name of its own is called by its first words", () => {
  const [card] = clipCards([], [project("p", "draft", { title: DEFAULT_EDITOR_PROJECT_TITLE, draft: { script: "กาแฟแก้วแรกของวัน\nอื่นๆ" } })], NONE);
  assert.equal(card.name, "กาแฟแก้วแรกของวัน");
  assert.equal(clipCards([], [project("p", "draft", { title: " " })], NONE)[0].name, "คลิปไม่มีชื่อ");
});

check("the newest first, and turned round", () => {
  const cards = clipCards([video("old", { createdAt: at(50) }), video("new", { createdAt: at(1) })], [project("mid", "post", { createdAt: at(20) })], NONE);
  assert.deepEqual(cards.map(({ key }) => key), ["v-new", "p-mid", "v-old"]);
  assert.deepEqual(shownCards(cards, "all", "", true).map(({ key }) => key), ["v-old", "p-mid", "v-new"]);
  assert.deepEqual(cards.map(({ key }) => key), ["v-new", "p-mid", "v-old"], "the list itself stays");
});

check("searching and choosing work together", () => {
  const cards = clipCards([video("a", { project: { id: "a", title: "กาแฟ ตอน 1" } })], [project("b", "draft", { title: "กาแฟ ตอน 2" }), project("c", "draft", { title: "ฝน" })], NONE);
  assert.deepEqual(shownCards(cards, "draft", " กาแฟ ").map(({ name }) => name), ["กาแฟ ตอน 2"]);
  assert.equal(shownCards(cards, "all", "ไม่มี").length, 0);
});

check("the last day is that of Bangkok", () => {
  // 23:30 in Bangkok on the 10th.
  const now = Date.parse("2026-01-10T16:30:00Z");
  assert.equal(lastDay(null, now), null);
  assert.equal(lastDay("no day", now), null);
  assert.equal(lastDay("2026-01-10T16:45:00Z", now)?.when, "today");
  assert.equal(lastDay("2026-01-10T17:15:00Z", now)?.when, "tomorrow");
  assert.equal(lastDay("2026-01-11T17:15:00Z", now)?.when, null);
  assert.match(lastDay("2026-01-11T17:15:00Z", now)!.text, /^เก็บถึง 12 /);
  assert.equal(lastDay("2026-01-10T16:00:00Z", now)?.text, "หมดเวลาเก็บแล้ว");
});

check("only a clip with a file is said to go soon, the first one by name", () => {
  const now = Date.parse(at(0));
  const cards = clipCards([video("b", { expiresAt: at(-60 * 26) }), video("a", { expiresAt: at(-60 * 20) }), video("c", { expiresAt: at(-60 * 24 * 9) }), video("gone", { expiresAt: at(5) }), video("no", { expiresAt: at(-60 * 20), videoUrl: null })], [], NONE);
  const soon = goingSoon(cards, now);
  assert.deepEqual([soon?.card.key, soon?.when, soon?.more], ["v-a", "tomorrow", 1]);
  assert.equal(goingSoon(cards.filter(({ key }) => key === "v-c"), now), null);
});

check("the length and the name of the file", () => {
  assert.deepEqual([0, NaN, Infinity, .3, 6.2, 61, 600].map(clipLength), [null, null, null, "0:01", "0:06", "1:01", "10:00"]);
  assert.match(fileName(clipCards([video("a", { project: { id: "p", title: "กาแฟ" } })], [], NONE)[0]), /กาแฟ.*\.mp4$/);
});

check("an unfinished video links to its project when known, and falls back to ?resume= only without one", () => {
  const cards = clipCards([
    video("a", { status: "PROCESSING", project: { id: "pa", title: "กำลังทำ" } }),
    video("b", { status: "PENDING", project: null }),
  ], [], NONE);
  assert.deepEqual(brief(cards), [
    ["v-a", "making", "/video-editor?projectId=pa"],
    ["v-b", "making", "/video-editor?resume=b"],
  ]);
  const classic = readFileSync("src/components/clips/classic-videos.tsx", "utf8");
  assert.doesNotMatch(classic, /href=\{`\/video-editor\?resume=\$\{video\.id\}`\}/, "classic gallery does not hardcode ?resume= when projectId is known");
});

console.log(`\nPASS: ${passed} checks`);
