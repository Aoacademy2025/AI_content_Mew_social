/**
 * Putting new pictures in is free ten times an hour, and the detailed editor never spends a minute on it: its job says
 * `mustBeFree`, and the server refuses instead of charging, both when it is asked and when it comes to the render. What
 * was chosen there keeps that promise in the draft, whatever page asks later. And its file is made of the version of the
 * project it shows.
 * The REAL jobs route, worker, draft and render route on a throwaway database; only the film itself is not made.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-free-pictures.ts
 */
import assert from "node:assert/strict";
import { subtitleSaveBody } from "../src/app/(dashboard)/video-editor/_v2/subtitle-save-queue";
import { DEFAULT_V2_SUB } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { PICTURES_LATER } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import {
  FREE_RERENDERS_USED_CODE, FREE_RERENDERS_USED_MESSAGE, RERENDER_NOT_FREE_CODE, RERENDER_SKIP_RATE_PER_HOUR, RERENDER_SKIP_WINDOW_MS,
  rerenderSkipBudgetAvailable, tryConsumeRerenderRate,
} from "../src/lib/rerender-skip-budget";
import { openStudio, type StudioClip } from "./clip-studio-server";

let passed = 0;
const check = async (name: string, body: () => unknown) => {
  await body();
  passed += 1;
  console.log(`PASS ${name}`);
};

type Answer = { status: number; body: { jobId?: string; error?: string; message?: string; created?: boolean; status?: string; errorCode?: string | null; errorMessage?: string | null } };

async function main() {
  const studio = await openStudio(undefined, { charges: true });
  const { prisma } = studio;
  const LINES = ["แมวตัวนี้ ขี้เกียจ มาก", "มันนอน ทั้งวัน ทั้งคืน", "ตื่นมา ก็กิน แล้วนอน"];

  /** Everything a charge would leave behind. */
  const spent = async (clip: StudioClip) => {
    const { minutesUsed, usageCount } = await prisma.user.findUniqueOrThrow({ where: { id: clip.userId } });
    return {
      minutesUsed, usageCount,
      credits: await prisma.creditLedger.count({ where: { userId: clip.userId } }),
      reserved: await prisma.renderJob.count({ where: { userId: clip.userId, reservedQuota: true } }),
      paidClips: await prisma.chargedClip.count({ where: { userId: clip.userId, chargedMinutes: { gt: 0 } } }),
    };
  };
  const rows = async (clip: StudioClip) => ({
    jobs: await prisma.videoJob.count({ where: { userId: clip.userId } }),
    renders: await prisma.renderJob.count({ where: { userId: clip.userId } }),
    clips: await prisma.chargedClip.count({ where: { userId: clip.userId } }),
  });

  let turn = 0;
  /** The next picture of the first place, chosen and kept in the draft as the page does it. */
  async function choose(clip: StudioClip, { index = 0, freeOnly = false } = {}) {
    const src = clip.stock(turn % 2 ? "tips" : "news");
    turn += 1;
    const { base, revision } = await keep(clip, { windows: [{ index, edit: { src, clipDuration: 7, enabled: true } }], ...(freeOnly ? { freeOnly } : {}) });
    return { base, edit: { index, src, clipDuration: 7, enabled: true }, revision };
  }
  /** Kept in the draft as a page does it. `freeOnly`: that page is the detailed editor. */
  async function keep(clip: StudioClip, additions: Parameters<typeof subtitleSaveBody>[0]["additions"], text = LINES.join(" ")) {
    const { activeJobId: base, pendingEditRevision } = await clip.row();
    const kept = await clip.answer({
      method: "PUT", path: `/api/editor-projects/${clip.id}/subtitle-draft`, query: "",
      body: JSON.parse(subtitleSaveBody({
        baseJobId: base!, expectedRevision: pendingEditRevision,
        state: { captions: [{ text, startMs: 0, endMs: 9_000, tag: "body" }], overrides: {}, cfg: DEFAULT_V2_SUB, cardLen: "sentence", tailHoldMs: 0 },
        additions,
      })),
    });
    assert.equal(kept?.status, 200, JSON.stringify(kept?.body));
    return { base: base!, revision: (await clip.row()).pendingEditRevision };
  }
  const fullHour = (clip: StudioClip) => { for (let slot = 0; slot < RERENDER_SKIP_RATE_PER_HOUR; slot += 1) tryConsumeRerenderRate(clip.userId); };
  const ask = async (clip: StudioClip, { base, edit, revision }: Awaited<ReturnType<typeof choose>>, more: Record<string, unknown> = { mustBeFree: true }, key = `ask-${turn}-${Math.random()}`) =>
    await clip.answer({
      method: "POST", path: "/api/videos/jobs", query: "",
      body: { idempotencyKey: key, mode: "broll-rerender", sourceJobId: base, windowEdits: [edit], expectedPendingRevision: revision, ...more },
    }) as Answer;
  /** Asked how far it is until it has ended, as the page does it. */
  async function ended(clip: StudioClip, id: string) {
    for (;;) {
      const { body } = await clip.answer({ method: "GET", path: `/api/videos/jobs/${id}`, query: "", body: null }) as Answer;
      if (["done", "failed", "error", "canceled"].includes(body.status!)) return body;
      await studio.worked();
    }
  }
  const newClip = () => studio.clip({ lines: LINES, durationMs: 9_000, config: { bgmVolume: 0 } });

  await check("the refusal says what the page says", () => assert.equal(FREE_RERENDERS_USED_MESSAGE, PICTURES_LATER));

  const clip = await newClip();
  const before = await spent(clip);
  await check("ten times in an hour new pictures go in, and nothing is taken for it", async () => {
    for (let time = 1; time <= RERENDER_SKIP_RATE_PER_HOUR; time += 1) {
      const wish = await choose(clip);
      const { status, body } = await ask(clip, wish);
      assert.equal(status, 200, `${time}: ${JSON.stringify(body)}`);
      const end = await ended(clip, body.jobId!);
      assert.equal(end.status, "done", `${time}: ${end.errorCode} ${end.errorMessage}`);
      assert.equal((await clip.windowsInClip())[0]!.src, wish.edit.src);
    }
    assert.deepEqual(await spent(clip), before);
  });

  const eleventh = await choose(clip);
  await check("the eleventh is refused before there is a job, with a code of its own", async () => {
    const there = await rows(clip);
    const { status, body } = await ask(clip, eleventh);
    assert.equal(status, 409);
    assert.equal(body.error, FREE_RERENDERS_USED_CODE);
    assert.equal(body.message, PICTURES_LATER);
    assert.deepEqual(await rows(clip), there);
    assert.deepEqual(await spent(clip), before);
  });
  await check("the chosen picture stays in the draft, and the clip shows the one before it", async () => {
    assert.equal((await clip.draft())!.windowEdits[0]!.src, eleventh.edit.src);
    assert.notEqual((await clip.windowsInClip())[0]!.src, eleventh.edit.src);
  });
  await check("only exactly `true` asks for it: anything else is the request of today", async () => {
    const other = await newClip();
    for (let slot = 0; slot < RERENDER_SKIP_RATE_PER_HOUR; slot += 1) tryConsumeRerenderRate(other.userId);
    assert.equal((await ask(other, await choose(other), { mustBeFree: "true" })).status, 200);
  });

  await check("the same request without the field is the old one: a minute is taken and the picture goes in", async () => {
    const { status, body } = await ask(clip, eleventh, {});
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(JSON.parse((await prisma.videoJob.findUniqueOrThrow({ where: { id: body.jobId! } })).inputJson).mcpMustBeFree, undefined);
    const end = await ended(clip, body.jobId!);
    assert.equal(end.status, "done", `${end.errorCode} ${end.errorMessage}`);
    const now = await spent(clip);
    assert.equal(now.minutesUsed, before.minutesUsed + 1);
    assert.equal(now.reserved, before.reserved + 1);
    assert.equal((await clip.windowsInClip())[0]!.src, eleventh.edit.src);
  });

  const late = await newClip();
  const untouched = await spent(late);
  let lateWish: Awaited<ReturnType<typeof choose>>;
  await check("the hour fills up between asking and rendering: the job ends without a charge, with the same code", async () => {
    late.rest();
    lateWish = await choose(late);
    const { status, body } = await ask(late, lateWish);
    assert.equal(status, 200, JSON.stringify(body));
    for (let slot = 0; slot < RERENDER_SKIP_RATE_PER_HOUR; slot += 1) assert.ok(tryConsumeRerenderRate(late.userId));
    const there = await rows(late);
    late.go();
    const end = await ended(late, body.jobId!);
    assert.equal(end.status, "failed");
    assert.equal(end.errorCode, FREE_RERENDERS_USED_CODE);
    assert.ok(end.errorMessage?.includes(PICTURES_LATER), String(end.errorMessage));
    assert.deepEqual(await rows(late), there);
    assert.deepEqual(await spent(late), untouched);
    assert.equal((await late.draft())!.windowEdits[0]!.src, lateWish.edit.src);
  });

  await check("an hour later the same picture goes in for free", async () => {
    const clock = Date.now;
    Date.now = () => clock() + RERENDER_SKIP_WINDOW_MS + 1_000;
    try {
      assert.ok(rerenderSkipBudgetAvailable(late.userId));
      const { status, body } = await ask(late, lateWish);
      assert.equal(status, 200, JSON.stringify(body));
      assert.equal((await ended(late, body.jobId!)).status, "done");
    } finally { Date.now = clock; }
    assert.equal((await late.windowsInClip())[0]!.src, lateWish.edit.src);
    assert.deepEqual(await spent(late), untouched);
  });

  await check("the same request sent again is the same job, also when the hour is full by then", async () => {
    const again = await newClip();
    const wish = await choose(again);
    const first = await ask(again, wish, { mustBeFree: true }, "sent-twice");
    for (let slot = 0; slot < RERENDER_SKIP_RATE_PER_HOUR; slot += 1) tryConsumeRerenderRate(again.userId);
    const second = await ask(again, wish, { mustBeFree: true }, "sent-twice");
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.jobId, first.body.jobId);
    // The field is a part of the request: without it the same key is another request, not a way round the refusal.
    assert.equal((await ask(again, wish, {}, "sent-twice")).status, 409);
  });

  await check("a clip whose own film was never paid for has no free pictures: refused, and not called a full hour", async () => {
    const unpaid = await newClip();
    await prisma.chargedClip.deleteMany({ where: { userId: unpaid.userId } });
    const there = await spent(unpaid);
    const { status, body } = await ask(unpaid, await choose(unpaid));
    assert.equal(status, 409);
    assert.equal(body.error, RERENDER_NOT_FREE_CODE);
    assert.deepEqual(await spent(unpaid), there);
  });

  // ── The promise stands in the draft ──

  /** The places whose picture is promised to be free. */
  const promised = async (clip: StudioClip) => (await clip.draft())?.freeOnly?.windowEdits.map(({ index }) => index) ?? null;
  /** Everything that waits, or what waits at these places, asked for as a page without the field does it. */
  async function askAll(clip: StudioClip, places?: number[]) {
    const { activeJobId, pendingEditRevision } = await clip.row();
    const windowEdits = (await clip.draft())!.windowEdits.filter(({ index }) => places?.includes(index) ?? true).map(({ index, src }) => ({ index, src, clipDuration: 7, enabled: true }));
    return await clip.answer({
      method: "POST", path: "/api/videos/jobs", query: "",
      body: { idempotencyKey: `all-${Math.random()}`, mode: "broll-rerender", sourceJobId: activeJobId, windowEdits, expectedPendingRevision: pendingEditRevision },
    }) as Answer;
  }
  const refusedForNothing = async (clip: StudioClip, before: Awaited<ReturnType<typeof spent>>) => {
    const there = await rows(clip);
    const { status, body } = await askAll(clip);
    assert.deepEqual([status, body.error, body.message], [409, FREE_RERENDERS_USED_CODE, PICTURES_LATER]);
    assert.deepEqual([await rows(clip), await spent(clip)], [there, before]);
  };

  await check("chosen in the detailed editor: free only through typed words, an agent's picture elsewhere and the next film of the clip", async () => {
    const kept = await newClip();
    const start = await spent(kept);
    const first = await choose(kept, { freeOnly: true });
    assert.deepEqual(await promised(kept), [0]);
    await keep(kept, {}, "แมวของฉัน ขี้เกียจ");
    await kept.agent((draft) => { draft.windowEdits.push({ ...draft.windowEdits[0]!, index: 1, src: kept.stock("tips") }); });
    assert.deepEqual([(await kept.draft())!.windowEdits.length, await promised(kept)], [2, [0]]);
    // Two of three go in, and one waits on over the new film: it is as free only as before.
    const last = await choose(kept, { index: 2, freeOnly: true });
    assert.deepEqual(await promised(kept), [0, 2]);
    const asked = await askAll(kept, [0, 1]);
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    assert.equal((await ended(kept, asked.body.jobId!)).status, "done");
    assert.deepEqual([(await kept.draft())!.baseJobId, (await kept.windowsInClip())[0]!.src, await promised(kept)], [asked.body.jobId, first.edit.src, [2]]);
    assert.equal((await kept.draft())!.windowEdits[0]!.src, last.edit.src);
    fullHour(kept);
    await refusedForNothing(kept, start);
  });

  await check("the promise ends with what it was given for: put in, replaced on another page or by an agent, or taken away", async () => {
    const put = await newClip();
    await choose(put, { freeOnly: true });
    assert.equal((await ended(put, (await askAll(put)).body.jobId!)).status, "done");
    assert.equal(await promised(put), null);

    const replaced = await newClip();
    const start = await spent(replaced);
    await choose(replaced, { freeOnly: true });
    fullHour(replaced);
    await refusedForNothing(replaced, start);
    await choose(replaced);
    assert.equal(await promised(replaced), null);
    const { status, body } = await askAll(replaced);
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal((await ended(replaced, body.jobId!)).status, "done");
    assert.equal((await spent(replaced)).minutesUsed, start.minutesUsed + 1, "today's price of today's page");

    const agents = await newClip();
    await choose(agents, { freeOnly: true });
    await agents.agent((draft) => { draft.windowEdits[0]!.src = agents.stock("tips"); });
    assert.equal(await promised(agents), null);

    const away = await newClip();
    await choose(away, { freeOnly: true });
    await keep(away, { windows: [{ index: 0, edit: null }] });
    assert.equal(await promised(away), null);
  });

  // ── The file is made of the version that was on the screen ──

  await check("a file for another version of the project is refused before there is a job; without the field nothing is asked", async () => {
    const film = await newClip();
    const { activeJobId, draftRevision } = await film.row();
    const { videoUrl } = JSON.parse((await prisma.videoJob.findUniqueOrThrow({ where: { id: activeJobId! } })).outputJson!) as { videoUrl: string };
    const file = async (more: Record<string, unknown>) => await film.answer({
      method: "POST", path: "/api/videos/jobs", query: "",
      body: { idempotencyKey: `file-${Math.random()}`, mode: "export", sourceJobId: activeJobId, subtitleOverlayConfig: { videoUrl, captions: [{ text: LINES[0], startMs: 0, endMs: 3_000 }] }, ...more },
    }) as Answer;
    const start = await spent(film);
    const there = await rows(film);
    for (const expectedProjectRevision of [draftRevision + 1, ...(draftRevision > 0 ? [draftRevision - 1] : [])]) {
      const { status, body } = await file({ expectedProjectRevision });
      assert.deepEqual([status, body.error], [409, "stale_project"]);
    }
    assert.deepEqual([await rows(film), await spent(film), film.burns().length], [there, start, 0]);
    const right = await file({ expectedProjectRevision: draftRevision });
    assert.equal(right.status, 200, JSON.stringify(right.body));
    assert.equal((await ended(film, right.body.jobId!)).status, "done");
    await prisma.editorProject.update({ where: { id: film.id }, data: { draftRevision: { increment: 1 } } });
    const old = await file({});
    assert.equal(old.status, 200, JSON.stringify(old.body));
    assert.equal((await ended(film, old.body.jobId!)).status, "done");
    assert.deepEqual([film.burns().length, await spent(film)], [2, start]);
  });

  console.log(`PASS verify-free-pictures (${passed} checks)`);
  process.exit(0);
}

main().catch((error: unknown) => { console.error("FAIL", error); process.exit(1); });
