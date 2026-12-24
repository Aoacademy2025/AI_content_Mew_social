/**
 * The words of the waiting page (redesign step 3): every row of the state table in the plan, both edges of ten
 * minutes, the four steps, and what may be said about time that comes back. Pure: no page, no network.
 * Run: npm run verify:wait-view
 */
import assert from "node:assert/strict";
import { failureViewCopy, type FailureKind } from "../src/app/(dashboard)/video-editor/_v2/failure-view";
import { askAgainAfterMs, CANCEL_QUESTION, failedAgoMs, isComingBack, ONE_PHRASE, WAIT_STEPS, waitView, type WaitInput, type WaitJob, type WaitView } from "../src/lib/wait-view";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const ago = (minutes: number, seconds = 0) => new Date(NOW - minutes * 60_000 - seconds * 1000).toISOString();
const job = (more: Partial<WaitJob> = {}): WaitJob => ({
  status: "processing", currentStep: "stock", createdAt: ago(3), startedAt: ago(2),
  errorCode: null, errorMessage: null, errorProvider: null, ...more,
});
const view = (more: Partial<WaitJob> = {}, input: Partial<WaitInput> = {}) => waitView(job(more), { now: NOW, online: true, ...input });
const failed = (more: Partial<WaitJob> = {}, input: Partial<WaitInput> = {}) => view({ status: "failed", refunded: true, refundPending: false, ...more }, input);
/** Everything a person can read or hear on the page. */
const all = (shown: WaitView) => [
  shown.heading, ...shown.rows.map((row) => row.text), shown.tab, shown.spoken, shown.note?.bold, shown.note?.rest,
  shown.strip?.text, shown.strip?.time, shown.strip?.usual, shown.strip?.presenter, shown.main?.text, shown.second?.text,
  ...shown.links.map((link) => link.text), ...shown.steps.map((step) => step.text),
].filter((text): text is string => Boolean(text));

/** The line under the headline, as it is read. */
const told = (shown: WaitView) => shown.note && `${shown.note.bold} ${shown.note.rest}`;

const LEAVE = { bold: "ปิดหน้านี้ได้เลย", rest: "คลิปจะไปรอที่คลิปของฉัน" };
const USUAL = "ปกติใช้ 3 ถึง 6 นาที";
const PRESENTER = "คลิปที่มีพิธีกร AI ใช้ 15 ถึง 25 นาที";

function everyRow() {
  const queue = view({ status: "queued", currentStep: null, startedAt: null });
  assert.deepEqual([queue.state, queue.heading, queue.strip], ["queue", "อยู่ในคิวแล้ว ไปพักได้เลย", {
    text: "อยู่ในคิว เริ่มเองเมื่อถึงลำดับ", time: "ผ่านไป 3 นาที", usual: USUAL, presenter: null,
  }]);
  assert.deepEqual([queue.note, queue.links.map((link) => link.text)], [LEAVE, ["ทำอีกคลิปหนึ่ง", "ยกเลิก"]]);

  const working = view();
  assert.deepEqual([working.state, working.heading, working.strip], ["working", "กำลังทำคลิป ไปพักได้เลย", {
    text: "กำลังหาภาพให้แต่ละฉาก", time: "ผ่านไป 2 นาที", usual: USUAL, presenter: null,
  }]);
  assert.deepEqual([working.note, working.links.map((link) => link.text)], [LEAVE, ["ทำอีกคลิปหนึ่ง", "ยกเลิก"]]);
  assert.deepEqual(working.steps, [
    { text: "สร้างเสียงพากย์", is: "done" }, { text: "แบ่งฉากตามจังหวะเสียง", is: "done" },
    { text: "หาภาพให้แต่ละฉาก", is: "now" }, { text: "ประกอบคลิป ใส่เพลงและซับ", is: "next" },
  ]);

  const long = view({ startedAt: ago(12) });
  assert.deepEqual([long.state, long.heading, long.strip?.time], ["long", "คลิปนี้นานกว่าปกติ", "ผ่านไป 12 นาที"]);
  assert.deepEqual(long.note, { bold: "ยังทำอยู่ ไม่ต้องรอหน้านี้", rest: "คลิปจะไปรอที่คลิปของฉัน" });
  assert.equal(long.strip?.usual, USUAL);

  const offline = view({}, { online: false });
  assert.deepEqual([offline.state, offline.heading, offline.strip?.text], ["offline", "เน็ตหลุด คลิปยังทำอยู่", "ล่าสุด: หาภาพให้แต่ละฉาก"]);
  assert.deepEqual(offline.note, { bold: "ปิดหน้านี้ได้เลย", rest: "ฝั่งเราทำต่อให้ ต่อเน็ตแล้วอัปเดตเอง" });
  assert.deepEqual(offline.links, [{ does: "reconnect", text: "ลองเชื่อมต่ออีกครั้ง" }]);

  const canceled = view({ status: "canceled", refunded: false, refundPending: true });
  assert.deepEqual([canceled.state, canceled.heading, canceled.note?.bold], ["canceled", "หยุดทำคลิปนี้แล้ว", "สคริปต์ยังอยู่"]);
  assert.deepEqual([canceled.main, canceled.strip, canceled.steps, canceled.links], [{ does: "script", text: "กลับไปที่สคริปต์" }, null, [], []]);

  const done = view({ status: "done", currentStep: "done" });
  assert.deepEqual([done.state, done.heading, done.main], ["done", "คลิปเสร็จแล้ว", { does: "open", text: "ดูคลิป" }]);
  assert.deepEqual([done.steps.every((step) => step.is === "done"), done.links], [true, []]);

  const missing = waitView("missing", { now: NOW, online: true });
  assert.deepEqual([missing.state, missing.heading, missing.main, missing.second], ["missing", "ไม่พบคลิปนี้", null, { does: "clips", text: "คลิปของฉัน" }]);

  // Before the first answer nothing is claimed about the clip.
  const loading = waitView(null, { now: NOW, online: true });
  assert.deepEqual([loading.state, loading.note, loading.strip, loading.main, loading.links], ["loading", null, null, null, []]);
  const lostFirst = waitView(null, { now: NOW, online: false });
  assert.deepEqual([lostFirst.state, lostFirst.strip, lostFirst.links.length], ["offline", null, 1]);
}

function theSteps() {
  const table: [string | null, number][] = [
    [null, 1], ["import", 1], ["tts", 1], ["captions", 2], ["keywords", 3], ["stock", 3], ["config", 4], ["render", 4], ["avatar", 4],
    ["composite_queue", 4], ["composite", 4], ["burn", 4], ["save", 4], ["a step of next year", 4],
  ];
  for (const [currentStep, step] of table) {
    const shown = view({ currentStep });
    assert.deepEqual([shown.step, shown.strip?.text], [step, `กำลัง${WAIT_STEPS[step - 1]}`], `${currentStep}`);
    assert.equal(shown.steps.findIndex((row) => row.is === "now"), step - 1);
  }
  // A person's own file is still on its way: public status "queued", step "import".
  const file = view({ status: "queued", currentStep: "import", startedAt: null });
  assert.deepEqual([file.state, file.step, file.heading, file.strip?.text], ["queue", 0, "อยู่ในคิวแล้ว ไปพักได้เลย", "กำลังรับไฟล์คลิปของคุณ"]);
  assert.ok(file.steps.every((step) => step.is === "next"));
  // Asked for again after the server restarted: it waits in the queue, whatever step it had reached.
  const again = view({ status: "queued", currentStep: "stock", createdAt: ago(20), startedAt: ago(15) });
  assert.deepEqual([again.state, again.step, again.strip?.time], ["queue", 0, "ผ่านไป 20 นาที"]);
  assert.equal(view({ status: "queued", currentStep: null }, { online: false }).strip?.text, "ล่าสุด: อยู่ในคิว");
  assert.equal(view({ status: "queued", currentStep: "import" }, { online: false }).strip?.text, "ล่าสุด: รับไฟล์คลิปของคุณ");
}

function theTime() {
  const at = (minutes: number, seconds: number) => view({ startedAt: ago(minutes, seconds) });
  assert.deepEqual([at(0, 0).strip?.time, at(0, 59).strip?.time, at(1, 0).strip?.time], ["เพิ่งเริ่ม", "เพิ่งเริ่ม", "ผ่านไป 1 นาที"]);
  assert.deepEqual([at(9, 59).state, at(9, 59).strip?.time], ["working", "ผ่านไป 9 นาที"], "just under ten minutes");
  assert.deepEqual([at(10, 0).state, at(10, 0).strip?.time], ["long", "ผ่านไป 10 นาที"], "ten minutes");
  assert.equal(at(-1, 0).strip?.time, "เพิ่งเริ่ม", "a clock that is behind");
  assert.equal(view({ status: "queued", currentStep: null, createdAt: ago(45), startedAt: null }).state, "queue", "waiting long is not working long");
  assert.equal(view({ createdAt: ago(40), startedAt: ago(1) }).state, "working", "time in the queue does not make it long");
  assert.equal(view({ startedAt: null, createdAt: ago(11) }).state, "long", "without a start the order counts");

  // The time of a clip with a presenter is said from the start, not only when it takes long.
  for (const more of [{ status: "queued", currentStep: null }, {}, { startedAt: ago(12) }]) {
    assert.equal(view(more, { presenter: true }).strip?.presenter, PRESENTER);
    assert.equal(view(more, { presenter: false }).strip?.presenter, null);
  }
  assert.equal(view({}, { presenter: true, online: false }).strip?.presenter, null);
}

function itFailed() {
  const table: [string | null, string, string][] = [
    ["tts", "ทำเสียงไม่สำเร็จ", "หยุดที่ขั้นทำเสียง"], [null, "ทำเสียงไม่สำเร็จ", "หยุดที่ขั้นทำเสียง"], ["captions", "แบ่งฉากไม่สำเร็จ", "หยุดที่ขั้นแบ่งฉาก"],
    ["keywords", "หาภาพไม่ครบ", "หยุดที่ขั้นหาภาพ"], ["stock", "หาภาพไม่ครบ", "หยุดที่ขั้นหาภาพ"],
    ["render", "ประกอบคลิปไม่สำเร็จ", "หยุดที่ขั้นประกอบคลิป"], ["burn", "ประกอบคลิปไม่สำเร็จ", "หยุดที่ขั้นประกอบคลิป"],
  ];
  for (const [currentStep, words, strip] of table) {
    const shown = failed({ currentStep });
    assert.deepEqual([shown.state, shown.heading, shown.strip?.text], ["failed", `${words} ลองใหม่ได้เลย`, strip]);
    assert.deepEqual([shown.main, shown.second], [{ does: "retry", text: "ลองอีกครั้ง" }, { does: "script", text: "แก้สคริปต์" }]);
    assert.deepEqual([shown.note, shown.links], [null, []], "a common failure needs no more words");
    assert.equal(shown.steps.filter((step) => step.is === "failed").length, 1);
  }
  // The file never came: no step of the clip has run, so none is blamed.
  const file = failed({ currentStep: "import" });
  assert.deepEqual([file.step, file.steps], [0, []]);
  assert.ok(told(file)?.includes("แก้ไฟล์"));
  assert.ok(!file.heading.includes("ทำเสียง"));
  assert.equal(file.strip?.text, "หยุดที่ขั้นรับไฟล์");
  assert.equal(failed({ currentStep: "import", refunded: false, refundPending: false }).strip?.time, null, "nothing was taken, so nothing is on its way back");

  // The reason, when there is a known one, in the words the editor already uses.
  const noKey = failed({ currentStep: "tts", errorCode: "invalid_key", errorProvider: "elevenlabs" });
  assert.equal(told(noKey), "เชื่อมต่อบริการภายนอกไม่สำเร็จ API Key ของ ElevenLabs ใช้ไม่ได้หรือหมดอายุ ไปที่ Settings เพื่ออัปเดต Key แล้วลองใหม่");
  const secret = failed({ currentStep: "render", errorMessage: "ffmpeg exited with code 1 at /var/www/secret" });
  assert.ok(!all(secret).join(" ").includes("ffmpeg"), "the stored error is never shown");
}

/** "คืนให้แล้ว" only when the server says so, also inside the words that come from the editor. */
function whatComesBack() {
  const RETURNED = "เวลาที่ใช้คืนให้แล้ว";
  const COMING = "กำลังคืนเวลาให้";
  const time = (more: Partial<WaitJob>, input: Partial<WaitInput> = {}) => failed(more, input).strip?.time ?? null;
  assert.equal(time({ refunded: true, refundPending: false }), RETURNED);
  assert.equal(time({ refunded: false, refundPending: true }), COMING);
  assert.equal(time({ refunded: false, refundPending: false }, { failedForMs: 119_000 }), COMING, "it only just failed");
  assert.equal(time({ refunded: false, refundPending: false }, { failedForMs: 120_000 }), null, "two minutes later: nothing is said");
  assert.equal(time({ refunded: false, refundPending: true }, { failedForMs: 600_000 }), COMING);
  assert.equal(time({ refunded: undefined, refundPending: undefined }, { failedForMs: 600_000 }), null, "a server that does not say");

  const kinds: [FailureKind, Partial<WaitJob>][] = [
    ["hero-image-transient", { errorCode: "HERO_IMAGE_TIMEOUT" }],
    ["heygen-quota", { errorCode: "quota", errorProvider: "heygen", currentStep: "avatar" }],
    ["plan-quota", { errorCode: "quota_exceeded" }], ["ai-audio-quota", { errorCode: "QUOTA_AI_AUDIO" }],
    ["content-preflight", { errorCode: "CONTENT_PREFLIGHT_X" }], ["insufficient-credits", { errorCode: "INSUFFICIENT_CREDITS" }],
    ["rate-limited", { errorCode: "RATE_LIMITED" }], ["provider-quota", { errorCode: "quota", errorProvider: "gemini" }],
    ["heygen-avatar-rejected", { errorCode: "HEYGEN_AVATAR_NOT_FOUND", errorProvider: "heygen" }],
  ];
  for (const [kind, more] of kinds) {
    for (const answer of [{ refunded: false, refundPending: true }, { refunded: false, refundPending: false }, { refunded: undefined, refundPending: undefined }]) {
      const words = all(failed({ ...more, ...answer }, { failedForMs: 600_000 })).join(" ");
      assert.ok(!/คืนให้แล้ว|คืน[^ ]*แล้ว|คืนสิทธิ์[^—]*แล้ว/.test(words), `${kind} promises money back: ${words}`);
    }
    const shown = failed({ ...more, refunded: true, refundPending: false });
    assert.equal(shown.note?.bold, failureViewCopy(kind, job(more), false).heading, kind);
    assert.ok(!told(shown)?.includes("—"), "sentences without dashes");
  }
  assert.ok(told(failed({ errorCode: "HERO_IMAGE_TIMEOUT", refunded: true }))?.includes("ถูกคืนให้แล้ว"), "with the money back it may be said");

  assert.equal(view({ status: "canceled", refunded: true }).strip, null);
  assert.ok(!all(view({ status: "canceled", refunded: false })).join(" ").includes("คืน"));
}

function besideTheNoteAndTheCount() {
  const clips = { does: "clips", text: "คลิปของฉัน" };
  for (const shown of [view({}), view({ status: "queued" }), view({}, { online: false }), view({ startedAt: "2026-01-01T00:00:00Z" })]) {
    assert.deepEqual(shown.aside, clips, shown.state);
  }
  assert.equal(waitView(null, { now: NOW, online: false }).aside?.does, "clips");
  for (const shown of [view({ status: "failed" }), view({ status: "canceled" }), view({ status: "done" }), waitView("missing", { now: NOW, online: true }), waitView(null, { now: NOW, online: true })]) {
    assert.equal(shown.aside, null, shown.state);
  }
  assert.deepEqual([view({ currentStep: "stock" }).count, view({ status: "failed", currentStep: "stock" }).count], ["3 จาก 4", "3 จาก 4"]);
  assert.deepEqual([view({ status: "queued" }).count, view({ status: "failed", currentStep: "import" }).count], [null, null]);
}

/** The two minutes count from when the clip failed, whenever the page was opened. */
function whenItFailed() {
  const lost = (more: Partial<WaitJob> = {}) => job({ status: "failed", refunded: false, refundPending: false, ...more });
  assert.equal(failedAgoMs(lost({ finishedAt: ago(1, 30) }), NOW, 0), 90_000);
  assert.equal(failedAgoMs(lost({ finishedAt: ago(4_000) }), NOW, 0), 4_000 * 60_000, "opened days later");
  assert.equal(failedAgoMs(lost({ finishedAt: ago(-1) }), NOW, 5_000), 0, "a clock that is behind");
  for (const finishedAt of [null, undefined, "never"]) assert.equal(failedAgoMs(lost({ finishedAt }), NOW, 7_000), 7_000, "without a time: as long as the page knows it");

  assert.deepEqual([119_999, 120_000].map((ms) => isComingBack(lost(), ms)), [true, false]);
  assert.equal(isComingBack(lost({ refundPending: true }), 600_000), true);
  assert.equal(isComingBack(lost({ refunded: true, refundPending: false }), 0), false);
  assert.equal(isComingBack(lost({ currentStep: "import" }), 0), false, "nothing was taken");
}

/** Trying again cannot be paid before the time of the failed clip is back: wait, no offer to buy. */
function firstTheTimeComesBack() {
  const coming = { refunded: false, refundPending: true };
  const shown = failed({ ...coming, errorCode: "invalid_key", errorProvider: "elevenlabs" }, { returning: true });
  assert.deepEqual(shown.note, { bold: "กำลังคืนเวลาให้", rest: "รอสักครู่แล้วลองอีกครั้ง" });
  assert.equal(shown.spoken, "หาภาพไม่ครบ ลองใหม่ได้เลย กำลังคืนเวลาให้ รอสักครู่แล้วลองอีกครั้ง", "said once");
  assert.equal(shown.main?.does, "retry");
  assert.equal(failed({}, { returning: true }).note, null, "it is back: the words go");
}

function whileItStops() {
  const shown = view({}, { stopping: true });
  assert.deepEqual([shown.state, shown.note, shown.links], ["working", LEAVE, [{ does: "another", text: "ทำอีกคลิปหนึ่ง" }, { does: "cancel", text: "กำลังหยุด", busy: true }]]);
  assert.equal(shown.spoken, "กำลังทำคลิป ไปพักได้เลย กำลังหยุด");
  assert.equal(view({}, { stopping: false }).links[1].busy, undefined);
}

function tooLateToStop() {
  const shown = view({ currentStep: "burn" }, { tooLate: true });
  assert.deepEqual([shown.state, shown.note, shown.links.map((link) => link.does)], ["working", { bold: "หยุดไม่ทันแล้ว", rest: "คลิปใกล้เสร็จแล้ว" }, ["another"]]);
  assert.ok(shown.spoken.includes("หยุดไม่ทันแล้ว คลิปใกล้เสร็จแล้ว"), "it is said aloud too");
  assert.equal(view({ status: "done" }, { tooLate: true }).state, "done");
  // No answer to the question at all: it says so, and it can be asked again.
  const unheard = view({ currentStep: "stock" }, { stopFailed: true });
  assert.deepEqual([unheard.state, unheard.note, unheard.links.map((link) => link.does)], ["working", { bold: "ยังหยุดไม่ได้", rest: "คลิปยังทำอยู่ ลองกดอีกครั้ง" }, ["another", "cancel"]]);
  assert.ok(unheard.spoken.includes("ยังหยุดไม่ได้"));
  assert.equal(view({ status: "canceled" }, { stopFailed: true }).note?.bold, "สคริปต์ยังอยู่");
  assert.deepEqual(CANCEL_QUESTION, { ask: "หยุดทำคลิปนี้ไหม", tell: "ถ้าหยุดตอนนี้ ต้องเริ่มทำใหม่ตั้งแต่ต้น", keep: "ทำต่อ", stop: "หยุดเลย" });
}

/** What is finished, failed or stopped does not change without a net: it is not called "still being made". */
function theNetIsGone() {
  for (const status of ["done", "failed", "canceled"]) assert.notEqual(view({ status, refunded: true }, { online: false }).state, "offline", status);
  assert.equal(waitView("missing", { now: NOW, online: false }).state, "missing");
}

function theTabAndTheVoice() {
  const tab = (shown: WaitView) => shown.tab.replace(" | HERO AI Creator Studio", "");
  assert.deepEqual([view(), view({ status: "queued" }), view({ startedAt: ago(20) }), view({}, { online: false })].map(tab), Array(4).fill("กำลังทำคลิป"));
  assert.deepEqual([view({ status: "done" }), failed(), view({ status: "canceled" }), waitView("missing", { now: NOW, online: true })].map(tab),
    ["คลิปเสร็จแล้ว", "คลิปทำไม่สำเร็จ", "หยุดทำคลิปนี้แล้ว", "ไม่พบคลิปนี้"]);
  assert.ok(view().tab.endsWith(" | HERO AI Creator Studio"));
  // A reader hears a change of state or step once: the minutes that go by do not change the sentence.
  assert.equal(view({ startedAt: ago(1) }).spoken, view({ startedAt: ago(7) }).spoken);
  assert.notEqual(view().spoken, view({ currentStep: "render" }).spoken);
  assert.notEqual(failed({ refunded: false, refundPending: true }).spoken, failed().spoken);
}

function howOftenItAsks() {
  const after = (more: Partial<WaitJob> | null | "missing", input: { visible?: boolean; failures?: number; failedForMs?: number } = {}) =>
    askAgainAfterMs(more === null || more === "missing" ? more : job(more), { visible: true, failures: 0, failedForMs: 0, ...input });
  assert.deepEqual([after(null), after({}), after({ status: "queued" })], [5_000, 5_000, 5_000]);
  assert.deepEqual([after({}, { visible: false }), after({}, { failures: 2 }), after({}, { failures: 3 })], [30_000, 5_000, 30_000]);
  assert.deepEqual([after({ status: "done" }), after({ status: "canceled" }), after("missing")], [null, null, null], "nothing more to learn");
  const lost = { status: "failed", refunded: false, refundPending: false };
  assert.deepEqual([after({ ...lost, refunded: true }), after(lost), after(lost, { failedForMs: 119_999 }), after(lost, { failedForMs: 120_000 })],
    [null, 5_000, 5_000, null]);
  assert.equal(after({ ...lost, refundPending: true }, { failedForMs: 120_000 }), null, "at most two minutes, also when it is on its way");
}

function neverSaid() {
  const jobs: Partial<WaitJob>[] = [];
  for (const status of ["queued", "processing", "done", "failed", "canceled"]) {
    for (const currentStep of [null, "import", "tts", "captions", "stock", "render", "burn"]) {
      for (const startedAt of [null, ago(0, 5), ago(3), ago(12), ago(90)]) jobs.push({ status, currentStep, startedAt });
    }
  }
  const shown = [
    ...jobs.flatMap((more) => [true, false].flatMap((online) => [true, false].map((presenter) => view(more, { online, presenter })))),
    ...jobs.flatMap((more) => [view(more, { stopping: true }), view({ ...more, refundPending: true }, { returning: true })]),
    waitView(null, { now: NOW, online: true }), waitView("missing", { now: NOW, online: true }),
  ];
  for (const one of shown) {
    const words = all(one).join(" ");
    assert.ok(!/%|แป๊บ|—|วินาที|undefined|null|NaN/.test(words), words);
    for (const [, from] of words.matchAll(/(\d+) ถึง \d+ นาที/g)) assert.ok(Number(from) >= 3, words);
    assert.equal(one.rows.map((row) => row.text).join(ONE_PHRASE.includes(one.state) ? "" : " "), one.heading, "the drawn words are the words");
    assert.ok(one.rows.length <= 2 && !(one.main && one.links.length > 2));
  }
}

for (const run of [everyRow, theSteps, theTime, itFailed, whatComesBack, besideTheNoteAndTheCount, whenItFailed, firstTheTimeComesBack, whileItStops, tooLateToStop, theNetIsGone, theTabAndTheVoice, howOftenItAsks, neverSaid]) {
  run();
  console.log(`PASS ${run.name}`);
}
