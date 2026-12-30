/**
 * Putting new pictures in is free ten times an hour, and no web picture change (`mode: "broll-rerender"`) through
 * POST /api/videos/jobs ever spends a minute or credit, with or without `mustBeFree`. The server refuses instead of
 * charging, both when it is asked and when it comes to the render (including pre-deploy queued jobs without
 * `mcpMustBeFree`). And a detailed-editor file is made of the version of the project it shows.
 * The REAL jobs route, worker, draft and render route on a throwaway database; only the film itself is not made.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-free-pictures.ts
 */
import assert from "node:assert/strict";
import { subtitleSaveBody } from "../src/app/(dashboard)/video-editor/_v2/subtitle-save-queue";
import { DEFAULT_V2_SUB } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { PICTURES_LATER } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import {
  FREE_RERENDERS_USED_CODE, FREE_RERENDERS_USED_MESSAGE, RERENDER_NOT_FREE_CODE, RERENDER_NOT_FREE_MESSAGE,
  RERENDER_SKIP_RATE_PER_HOUR, RERENDER_SKIP_WINDOW_MS, rerenderSkipBudgetAvailable, tryConsumeRerenderRate,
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
  await check("without mustBeFree or with a non-true flag when the hour is full: refused 409, no job, no reservation", async () => {
    const other = await newClip();
    const start = await spent(other);
    const wish = await choose(other);
    fullHour(other);
    const there = await rows(other);
    for (const more of [{}, { mustBeFree: false }, { mustBeFree: "true" }] as Record<string, unknown>[]) {
      const { status, body } = await ask(other, wish, more);
      assert.equal(status, 409, JSON.stringify({ more, body }));
      assert.equal(body.error, FREE_RERENDERS_USED_CODE);
      assert.equal(body.message, PICTURES_LATER);
    }
    assert.deepEqual(await rows(other), there);
    assert.deepEqual(await spent(other), start);
    assert.equal((await other.draft())!.windowEdits[0]!.src, wish.edit.src);
  });

  await check("the same eleventh request without the field is refused too, nothing taken, picture stays", async () => {
    const there = await rows(clip);
    const { status, body } = await ask(clip, eleventh, {});
    assert.equal(status, 409, JSON.stringify(body));
    assert.equal(body.error, FREE_RERENDERS_USED_CODE);
    assert.equal(body.message, PICTURES_LATER);
    assert.deepEqual(await rows(clip), there);
    assert.deepEqual(await spent(clip), before);
    assert.equal((await clip.draft())!.windowEdits[0]!.src, eleventh.edit.src);
    assert.notEqual((await clip.windowsInClip())[0]!.src, eleventh.edit.src);
  });

  await check("ten times in an hour without mustBeFree work and are free; the eleventh is refused", async () => {
    const plain = await newClip();
    const start = await spent(plain);
    for (let time = 1; time <= RERENDER_SKIP_RATE_PER_HOUR; time += 1) {
      const wish = await choose(plain);
      const { status, body } = await ask(plain, wish, {});
      assert.equal(status, 200, `${time}: ${JSON.stringify(body)}`);
      assert.equal(JSON.parse((await prisma.videoJob.findUniqueOrThrow({ where: { id: body.jobId! } })).inputJson).mcpMustBeFree, true);
      const end = await ended(plain, body.jobId!);
      assert.equal(end.status, "done", `${time}: ${end.errorCode} ${end.errorMessage}`);
      assert.equal((await plain.windowsInClip())[0]!.src, wish.edit.src);
    }
    assert.deepEqual(await spent(plain), start);
    const extra = await choose(plain);
    const there = await rows(plain);
    const refused = await ask(plain, extra, {});
    assert.deepEqual([refused.status, refused.body.error, refused.body.message], [409, FREE_RERENDERS_USED_CODE, PICTURES_LATER]);
    assert.deepEqual([await rows(plain), await spent(plain)], [there, start]);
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

  await check("without mustBeFree, the hour fills up between asking and rendering: fails with the same code, no charge", async () => {
    const latePlain = await newClip();
    const start = await spent(latePlain);
    latePlain.rest();
    const wish = await choose(latePlain);
    const { status, body } = await ask(latePlain, wish, {});
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal(JSON.parse((await prisma.videoJob.findUniqueOrThrow({ where: { id: body.jobId! } })).inputJson).mcpMustBeFree, true);
    fullHour(latePlain);
    const there = await rows(latePlain);
    latePlain.go();
    const end = await ended(latePlain, body.jobId!);
    assert.equal(end.status, "failed");
    assert.equal(end.errorCode, FREE_RERENDERS_USED_CODE);
    assert.equal(end.errorMessage, FREE_RERENDERS_USED_MESSAGE);
    assert.deepEqual(await rows(latePlain), there);
    assert.deepEqual(await spent(latePlain), start);
    assert.equal((await latePlain.draft())!.windowEdits[0]!.src, wish.edit.src);
  });

  await check("a pre-deploy queued broll-rerender without mcpMustBeFree also fails without charging", async () => {
    const queuedFull = await newClip();
    const startFull = await spent(queuedFull);
    const wishFull = await choose(queuedFull);
    fullHour(queuedFull);
    const preDeployFull = await prisma.videoJob.create({
      data: {
        userId: queuedFull.userId,
        projectId: queuedFull.id,
        type: "create",
        status: "queued",
        idempotencyKey: `pre-deploy-full-${Math.random()}`,
        inputJson: JSON.stringify({
          mode: "broll-rerender",
          previewMode: true,
          sourceJobId: wishFull.base,
          windowEdits: [wishFull.edit],
          webPendingEditRevision: wishFull.revision,
        }),
      },
    });
    const thereFull = await rows(queuedFull);
    const endFull = await ended(queuedFull, preDeployFull.id);
    assert.equal(endFull.status, "failed");
    assert.equal(endFull.errorCode, FREE_RERENDERS_USED_CODE);
    assert.equal(endFull.errorMessage, FREE_RERENDERS_USED_MESSAGE);
    assert.deepEqual(await rows(queuedFull), thereFull);
    assert.deepEqual(await spent(queuedFull), startFull);

    const queuedUnpaid = await newClip();
    await prisma.chargedClip.deleteMany({ where: { userId: queuedUnpaid.userId } });
    const startUnpaid = await spent(queuedUnpaid);
    const wishUnpaid = await choose(queuedUnpaid);
    const preDeployUnpaid = await prisma.videoJob.create({
      data: {
        userId: queuedUnpaid.userId,
        projectId: queuedUnpaid.id,
        type: "create",
        status: "queued",
        idempotencyKey: `pre-deploy-unpaid-${Math.random()}`,
        inputJson: JSON.stringify({
          mode: "broll-rerender",
          previewMode: true,
          sourceJobId: wishUnpaid.base,
          windowEdits: [wishUnpaid.edit],
          webPendingEditRevision: wishUnpaid.revision,
        }),
      },
    });
    const thereUnpaid = await rows(queuedUnpaid);
    const endUnpaid = await ended(queuedUnpaid, preDeployUnpaid.id);
    assert.equal(endUnpaid.status, "failed");
    assert.equal(endUnpaid.errorCode, RERENDER_NOT_FREE_CODE);
    assert.equal(endUnpaid.errorMessage, RERENDER_NOT_FREE_MESSAGE);
    assert.deepEqual(await rows(queuedUnpaid), thereUnpaid);
    assert.deepEqual(await spent(queuedUnpaid), startUnpaid);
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
    // The field is a part of the request: without it the same key is another request (idempotency_conflict).
    assert.equal((await ask(again, wish, {}, "sent-twice")).status, 409);

    const againPlain = await newClip();
    const plainWish = await choose(againPlain);
    const plainFirst = await ask(againPlain, plainWish, {}, "sent-twice-plain");
    assert.equal(plainFirst.status, 200, JSON.stringify(plainFirst.body));
    fullHour(againPlain);
    const plainSecond = await ask(againPlain, plainWish, {}, "sent-twice-plain");
    assert.equal(plainSecond.status, 200, JSON.stringify(plainSecond.body));
    assert.equal(plainSecond.body.jobId, plainFirst.body.jobId);
  });

  await check("a clip told with the real sound of its footage has no voice file: its pictures go in for nothing too", async () => {
    const real = await studio.clip({ lines: LINES, durationMs: 9_000, config: { bgmVolume: 0, voiceFile: "" } });
    const start = await spent(real);
    const wish = await choose(real);
    const { status, body } = await ask(real, wish, {});
    assert.equal(status, 200, JSON.stringify(body));
    const end = await ended(real, body.jobId!);
    assert.equal(end.status, "done", `${end.errorCode} ${end.errorMessage}`);
    assert.equal((await real.windowsInClip())[0]!.src, wish.edit.src);
    assert.deepEqual(await spent(real), start);
  });

  await check("a clip whose own film was never paid for has no free pictures: refused, and not called a full hour", async () => {
    const unpaid = await newClip();
    await prisma.chargedClip.deleteMany({ where: { userId: unpaid.userId } });
    const there = await spent(unpaid);
    const wish = await choose(unpaid);
    const { status, body } = await ask(unpaid, wish);
    assert.equal(status, 409);
    assert.equal(body.error, RERENDER_NOT_FREE_CODE);
    assert.equal(body.message, RERENDER_NOT_FREE_MESSAGE);
    const plain = await ask(unpaid, wish, {});
    assert.equal(plain.status, 409);
    assert.equal(plain.body.error, RERENDER_NOT_FREE_CODE);
    assert.equal(plain.body.message, RERENDER_NOT_FREE_MESSAGE);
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
    await refusedForNothing(replaced, start);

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
