/**
 * The server's side of the waiting page (redesign step 3): what the answer about a job says, to whom, and what
 * "ลองอีกครั้ง" makes. The real routes and the page's own request code on a throwaway database, no network.
 * Run: npm run verify:making-server
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { User } from "@prisma/client";
import { startCreatePageHarness } from "./create-page-harness";
import type { CreateTile } from "../src/app/(dashboard)/video-editor/_v2/create-job-body";

const require = createRequire(import.meta.url);
type Body = Record<string, unknown>;

/** What the route answered before this page existed. */
const BEFORE = [
  "contentPreflightId", "createdAt", "currentStep", "errorCode", "errorMessage", "errorProvider", "id", "idempotencyFingerprint",
  "idempotencyKey", "progress", "projectId", "projectVisualContext", "queuePosition", "sceneRerollCapability", "status", "type",
];

async function main() {
  const harness = await startCreatePageHarness("making-server");
  const { prisma, state, makeAccount } = harness;
  const jobRoute = await import("../src/app/api/videos/jobs/[id]/route");
  const jobsRoute = await import("../src/app/api/videos/jobs/route");
  const projectRoute = await import("../src/app/api/editor-projects/[id]/route");
  const pageRoute = await import("../src/app/api/create-page/route");
  const prepareRoute = await import("../src/app/api/create-page/prepare/route");
  const videoJob = await import("../src/lib/mcp/video-job");

  // ── The browser's requests, answered by the real routes ──────────────────────────────────────────────
  const net = { asked: [] as string[], drop: null as ((path: string) => boolean) | null, before: null as ((path: string) => Promise<void>) | null };
  const standIn = (file: string, exports: object) => {
    const id = require.resolve(file);
    require.cache[id] = { id, filename: id, loaded: true, exports } as never;
  };
  standIn("../src/lib/authenticated-fetch", {
    authenticatedFetch: async (input: string, init: RequestInit = {}) => {
      const request = new Request(`http://localhost${input}`, { method: init.method, headers: init.headers, body: init.body });
      const { pathname } = new URL(request.url);
      const method = init.method ?? "GET";
      net.asked.push(`${method} ${pathname}`);
      await net.before?.(pathname);
      const params = (at: number) => ({ params: Promise.resolve({ id: decodeURIComponent(pathname.split("/")[at]) }) });
      const response = pathname === "/api/create-page" ? await pageRoute.GET(request)
        : pathname === "/api/create-page/prepare" ? await prepareRoute.POST(request)
        : pathname === "/api/videos/jobs" ? await jobsRoute.POST(request)
        : pathname.startsWith("/api/videos/jobs/") && method === "GET" ? await jobRoute.GET(request, params(4))
        : pathname.startsWith("/api/editor-projects/") ? await (method === "PATCH" ? projectRoute.PATCH : projectRoute.GET)(request, params(3))
        : null;
      assert.ok(response, `not a request of this page: ${pathname}`);
      if (net.drop?.(pathname)) throw new TypeError("Failed to fetch");
      return response;
    },
  });
  standIn("../src/lib/use-me", {
    fetchMe: async () => ({ id: state.actingUserId, role: "USER" }),
    askMe: async () => ({ id: state.actingUserId, role: "USER" }),
    resolveBrandVisualClientAccess: () => true,
  });
  standIn("../src/lib/client-telemetry", { getTelemetrySessionId: () => "fixture-session", trackEvent: () => {} });
  const { startClip, newAttempt } = await import("../src/components/create/start-clip");
  const making = await import("../src/components/making/retry-clip");
  /** As the page does it: with the time its clip was asked for. */
  const retryClip = async (input: { jobId: string; projectId: string; agreedCredits: number; stock?: boolean }) =>
    making.retryClip({ ...input, createdAt: (await row(input.jobId)).createdAt.toISOString() });

  const as = (user: Pick<User, "id"> | null) => { state.actingUserId = user?.id ?? null; };
  async function ask(user: Pick<User, "id"> | null, id: string, query = ""): Promise<{ status: number; body: Body }> {
    as(user);
    const response = await jobRoute.GET(new Request(`http://localhost/api/videos/jobs/${id}${query}`), { params: Promise.resolve({ id }) });
    return { status: response.status, body: await response.json() as Body };
  }
  const row = (id: string) => prisma.videoJob.findUniqueOrThrow({ where: { id } });
  const inputOf = async (id: string) => JSON.parse((await row(id)).inputJson) as Body;
  const draftOf = async (id: string) => JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id } })).draftJson!) as Body;
  /** The first clip of an account, as the Create page makes it. */
  async function firstClip(user: User, tileId: CreateTile) {
    as(user);
    const page = await harness.getPage(user);
    const tile = page.body.tiles.find((candidate) => candidate.id === tileId)!;
    const { createReceipt } = await import("../src/lib/create-page");
    const count = createReceipt({ data: page.body, tile, script: tile.script, adjust: {} });
    const result = await startClip({
      attempt: newAttempt(),
      accountId: user.id,
      request: { tileId, script: tile.script, scriptFromAi: false, voice: null, adjust: {} },
      data: page.body,
      agreed: { minutes: count.receipt.estMinutes, credits: count.receipt.totalEstimatedCredits },
      keep: () => {},
      learn: () => {},
    });
    assert.ok(result.kind === "started" && result.projectId, JSON.stringify(result));
    return { jobId: result.jobId, projectId: result.projectId };
  }
  async function breakIt(jobId: string, currentStep: string) {
    await prisma.videoJob.update({ where: { id: jobId }, data: { status: "processing", startedAt: new Date(), currentStep } });
    await videoJob.failJob(jobId, { message: "fixture failure", code: "fixture", reservationRefundReason: "video_failed" } as never);
  }

  // -- 1. The answer about a job ---------------------------------------------------------------------
  {
    const owner = await makeAccount("paid");
    const other = await makeAccount("paid");
    const { jobId } = await firstClip(owner, "unboxing");
    const queued = await ask(owner, jobId);
    assert.deepEqual([queued.status, queued.body.status, queued.body.startedAt], [200, "queued", null]);
    assert.deepEqual(Object.keys(queued.body).sort(), [...BEFORE, "startedAt"].sort(), "one new field, nothing else");

    const startedAt = new Date("2026-12-24T09:00:00.000Z");
    await prisma.videoJob.update({ where: { id: jobId }, data: { status: "processing", startedAt, currentStep: "stock" } });
    const running = await ask(owner, jobId);
    assert.deepEqual([running.body.startedAt, Object.keys(running.body).sort()], [startedAt.toISOString(), [...BEFORE, "startedAt"].sort()]);

    // Someone else's job is as unknown as one that never was, whatever its state.
    const unknown = await ask(owner, "never-was");
    assert.deepEqual(unknown, { status: 404, body: { error: "not_found" } });
    for (const status of ["queued", "processing", "failed", "canceled", "done"]) {
      await prisma.videoJob.update({ where: { id: jobId }, data: { status } });
      assert.deepEqual(await ask(other, jobId), unknown, `someone else's ${status} job`);
    }
    assert.equal((await ask(null, jobId)).status, 401);

    const settled = async (data: object) => {
      await prisma.videoJob.update({ where: { id: jobId }, data: data as never });
      const { body } = await ask(owner, jobId);
      return [body.refunded, body.refundPending];
    };
    for (const status of ["failed", "canceled"]) {
      assert.deepEqual(await settled({ status, fundingState: "none", reservationRefundPending: true }), [false, true], `${status}: on its way`);
      assert.deepEqual(await settled({ fundingState: "reserved", reservationRefundPending: false }), [false, false], `${status}: still held`);
      assert.deepEqual(await settled({ fundingState: "settled" }), [false, false], `${status}: paid`);
      assert.deepEqual(await settled({ fundingState: "refunded" }), [true, false], `${status}: came back`);
      const answer = await ask(owner, jobId);
      assert.deepEqual(Object.keys(answer.body).sort(), [...BEFORE, "finishedAt", "refunded", "refundPending", "startedAt"].sort());
      assert.equal(answer.body.finishedAt, null, "a time that is not known");
      const finishedAt = new Date("2026-12-24T09:03:00.000Z");
      await prisma.videoJob.update({ where: { id: jobId }, data: { finishedAt } });
      assert.equal((await ask(owner, jobId)).body.finishedAt, finishedAt.toISOString(), `${status}: when it ended`);
      await prisma.videoJob.update({ where: { id: jobId }, data: { finishedAt: null } });
    }
    const render = await prisma.renderJob.create({ data: { userId: owner.id, parentJobId: jobId, reservedQuota: true, type: "render", payload: "{}" } });
    assert.deepEqual(await settled({ status: "failed", fundingState: "refunded" }), [false, false], "a render that still holds the minutes");
    await prisma.renderJob.delete({ where: { id: render.id } });
    for (const status of ["queued", "processing", "done"]) assert.deepEqual(await settled({ status }), [undefined, undefined], `${status}: nothing about money`);
    await prisma.videoJob.update({ where: { id: jobId }, data: { status: "processing", finishedAt: null } });
    await breakIt(jobId, "stock");
    assert.ok(Math.abs(Date.now() - Date.parse(String((await ask(owner, jobId)).body.finishedAt))) < 60_000, "written by the server when it fails");
    console.log("PASS the answer about a job: one new field, three more when it failed or was stopped, nothing for others");

    // A clip page that opens asks for the words of an export that is still being made. The poll never gets them.
    const cards = [{ text: "คำที่แก้ไว้", startMs: 0, endMs: 1_000 }];
    const editSnapshot = {
      version: 1, captions: cards, originalCaptions: cards, cardLen: "sentence", captionOverrides: {}, tailHoldMs: 0, videoUrl: "/api/renders/base.mp4",
      subtitleConfig: {
        preset: "stroke", effect: "pop", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 80,
        textColor: "#FFFFFF", accentColor: "#FFE500", shadow: true, outline: false, outlineSize: 2, verticalPos: 82,
      },
      preview: { scenes: [], captions: cards, config: { fps: 30, bgVideos: [] }, voiceUrl: "/api/renders/voice.wav", audioDurationMs: 1_000 },
    };
    const file = await prisma.videoJob.create({
      data: { userId: owner.id, type: "export", status: "queued", inputJson: JSON.stringify({ mode: "export", sourceJobId: jobId, secret: "not for the page", editSnapshot }) },
    });
    for (const status of ["queued", "processing"]) {
      await prisma.videoJob.update({ where: { id: file.id }, data: { status } });
      const opened = (await ask(owner, file.id, "?opening=1")).body.runningExport as Body & { editSnapshot: { captions: { text: string }[] } };
      assert.deepEqual([Object.keys(opened).sort(), opened.sourceJobId, opened.editSnapshot.captions[0]!.text], [["editSnapshot", "sourceJobId"], jobId, "คำที่แก้ไว้"]);
      assert.equal("runningExport" in (await ask(owner, file.id)).body, false, "the poll");
      assert.deepEqual(await ask(other, file.id, "?opening=1"), unknown);
      await prisma.videoJob.update({ where: { id: jobId }, data: { status } });
      assert.equal("runningExport" in (await ask(owner, jobId, "?opening=1")).body, false, "a clip that is being made is no export");
    }
    await prisma.videoJob.delete({ where: { id: file.id } });
    console.log("PASS the words of an export that is being made: for its owner's page that opens, nothing else of the order");
  }

  // -- 2. A new account's first clip failed: tried again it keeps its look and its pictures -----------
  for (const [tile, source, kind] of [
    ["rainy-chat", "kie-image", "trial"], ["first-100k", "auto-mix", "trial"], ["news", "stock", "free"], ["doodle", "none", "free"],
  ] as const) {
    const user = await makeAccount(kind);
    const first = await firstClip(user, tile);
    const before = await inputOf(first.jobId);
    assert.equal(before.brollSource ?? before.stockSource ?? "stock", source, `${tile}: the source this check is about`);
    await breakIt(first.jobId, "stock");
    as(user);
    const result = await retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0 });
    assert.ok(result.kind === "started" && result.jobId !== first.jobId, JSON.stringify(result));
    const again = await row(result.jobId);
    assert.deepEqual([again.projectId, again.status, (await inputOf(first.jobId))], [first.projectId, "queued", before]);
    assert.deepEqual(await inputOf(result.jobId), before, `${tile}: the same clip, field by field`);
    assert.equal((await prisma.editorProject.findUniqueOrThrow({ where: { id: first.projectId } })).activeJobId, result.jobId);
    assert.equal(await prisma.videoJob.count({ where: { userId: user.id } }), 2);
  }
  console.log("PASS a new account's failed first clip, tried again, is the same clip: look, words, pictures");

  // -- 3. One retry = one clip ----------------------------------------------------------------------
  {
    const user = await makeAccount("trial");
    const first = await firstClip(user, "first-100k");
    await breakIt(first.jobId, "render");
    as(user);
    const retry = () => retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0 });
    const clips = () => prisma.videoJob.count({ where: { userId: user.id } });

    // The answer is lost on its way back, twice, also with another draft in between.
    net.drop = (path) => path === "/api/videos/jobs";
    const lost = await retry();
    assert.deepEqual([lost, await clips()], [{ kind: "refused", refusal: {} }, 2], "it started, but the page cannot know");
    net.drop = null;
    const second = await prisma.videoJob.findFirstOrThrow({ where: { userId: user.id, id: { not: first.jobId } } });
    assert.equal(second.idempotencyKey, `create-retry-${first.jobId}`, "the key belongs to the clip that failed");
    for (const round of ["pressed again", "after a reload", "in another tab"]) {
      const result = await retry();
      assert.deepEqual([result.kind === "started" && result.jobId, await clips()], [second.id, 2], round);
    }
    // The server forgot which clip is the newest, and the words have changed: the key still finds it.
    await prisma.editorProject.update({ where: { id: first.projectId }, data: { activeJobId: first.jobId } });
    await prisma.editorProject.update({ where: { id: first.projectId }, data: { draftJson: JSON.stringify({ ...await draftOf(first.projectId), punchZoom: true }) } });
    const changed = await retry();
    assert.deepEqual([changed.kind === "started" && changed.jobId, await clips()], [second.id, 2], "another request under the same key");

    const twice = await makeAccount("trial");
    const clip = await firstClip(twice, "first-100k");
    await breakIt(clip.jobId, "tts");
    as(twice);
    const both = await Promise.all([1, 2, 3].map(() => retryClip({ jobId: clip.jobId, projectId: clip.projectId, agreedCredits: 0 })));
    const ids = new Set(both.map((result) => result.kind === "started" ? result.jobId : JSON.stringify(result)));
    assert.deepEqual([ids.size, await prisma.videoJob.count({ where: { userId: twice.id } })], [1, 2], `three presses at once: ${[...ids]}`);

    // That one fails too: it has a key of its own.
    const [secondId] = [...ids];
    await breakIt(secondId, "render");
    const third = await retryClip({ jobId: secondId, projectId: clip.projectId, agreedCredits: 0 });
    assert.ok(third.kind === "started" && third.jobId !== secondId && third.jobId !== clip.jobId);
    assert.deepEqual(await retryClip({ jobId: clip.jobId, projectId: clip.projectId, agreedCredits: 0 }), { kind: "started", jobId: third.jobId },
      "from the page of the first one the newest clip opens");
    console.log("PASS one retry makes one clip: lost answers, reload, two tabs, three presses at once, a changed draft");
  }

  // -- 4. Credits are never spent without the question ----------------------------------------------
  {
    const user = await makeAccount("paid", { credits: 100 });
    const first = await firstClip(user, "rainy-chat");
    await breakIt(first.jobId, "stock");
    as(user);
    net.asked = [];
    const asked = await retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0 });
    assert.ok(asked.kind === "costs_more", JSON.stringify(asked));
    assert.ok(asked.count.receipt.totalEstimatedCredits > 0 && asked.balance === 100);
    assert.ok(!net.asked.includes("POST /api/videos/jobs"), "nothing was sent");
    const less = await retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: asked.count.receipt.totalEstimatedCredits - 1 });
    assert.equal(less.kind, "costs_more", "agreed to less than it costs");

    // Stock pictures instead: the project says so too, and it is free.
    const before = await inputOf(first.jobId);
    const stock = await retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0, stock: true });
    assert.ok(stock.kind === "started", JSON.stringify(stock));
    const [draft, input] = [await draftOf(first.projectId), await inputOf(stock.jobId)];
    assert.deepEqual([draft.brollSource, draft.mixPreset, draft.targetClipCount, draft.createTile, input.brollSource ?? input.stockSource ?? "stock"],
      ["stock", "free", 0, "rainy-chat", "stock"]);
    assert.deepEqual([input.script, input.geminiVoiceName, input.brandVisualSubtitle ?? null], [before.script, before.geminiVoiceName, before.brandVisualSubtitle ?? null]);

    const rich = await makeAccount("paid", { credits: 100 });
    const clip = await firstClip(rich, "rainy-chat");
    await breakIt(clip.jobId, "stock");
    as(rich);
    const agreed = await retryClip({ jobId: clip.jobId, projectId: clip.projectId, agreedCredits: asked.count.receipt.totalEstimatedCredits });
    assert.equal(agreed.kind, "started");
    assert.deepEqual(await inputOf((agreed as { jobId: string }).jobId), await inputOf(clip.jobId));
    console.log("PASS a retry that costs credits asks first, sends nothing before, and can take stock pictures");
  }

  // -- 5. What this page does not make itself, and what is not yours -------------------------------------
  {
    const user = await makeAccount("paid");
    const stranger = await makeAccount("paid");
    const first = await firstClip(user, "first-100k");
    await breakIt(first.jobId, "render");
    as(stranger);
    net.asked = [];
    const foreign = await retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 999 });
    assert.equal(foreign.kind, "refused");
    assert.ok(!net.asked.includes("POST /api/videos/jobs"));
    assert.equal(await prisma.videoJob.count({ where: { userId: stranger.id } }), 0);

    // Its length is that of a file: the editor counts it and asks there.
    const kept = await draftOf(first.projectId);
    for (const other of [{ mode: "upload", clipUrl: "/uploads/fixture.mp4", clipDurationSec: 40 }, { storyBgVideos: [{ url: "/uploads/fixture.mp4", start: 0, end: 9 }] }]) {
      await prisma.editorProject.update({ where: { id: first.projectId }, data: { draftJson: JSON.stringify({ ...kept, ...other }) } });
      as(user);
      assert.deepEqual(await retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0 }), { kind: "editor" });
    }
    assert.equal(await prisma.videoJob.count({ where: { userId: user.id } }), 1);
    console.log("PASS someone else's clip starts nothing; a clip from a file goes to the editor");
  }

  // -- 6. The other clip of the project is newer only when it was asked for later ------------------------
  {
    const user = await makeAccount("paid");
    const first = await firstClip(user, "unboxing");
    await breakIt(first.jobId, "render");
    as(user);
    const again = (jobId: string) => retryClip({ jobId, projectId: first.projectId, agreedCredits: 0 });
    const second = await again(first.jobId);
    assert.ok(second.kind === "started");
    await breakIt(second.jobId, "render");
    // The older one is finished after all, and with that it is the clip of the project.
    await prisma.videoJob.update({ where: { id: first.jobId }, data: { status: "done" } });
    await prisma.editorProject.update({ where: { id: first.projectId }, data: { activeJobId: first.jobId } });

    // It cannot be told whether it is newer: nothing is started and nothing opens.
    net.drop = (path) => path === `/api/videos/jobs/${first.jobId}`;
    net.asked = [];
    assert.deepEqual(await again(second.jobId), { kind: "refused", refusal: {} });
    assert.ok(!net.asked.includes("POST /api/videos/jobs"));
    net.drop = null;
    const third = await again(second.jobId);
    assert.ok(third.kind === "started" && ![first.jobId, second.jobId].includes(third.jobId), `an older clip is no answer to "ลองอีกครั้ง": ${JSON.stringify(third)}`);
    assert.equal(await prisma.videoJob.count({ where: { userId: user.id } }), 3);
    console.log("PASS an older clip of the same project is never opened in place of a new one");
  }

  // -- 7. Its time or its pictures are still on their way back ---------------------------------------------
  {
    const coming = { fundingState: "transferred", reservationRefundPending: true };
    const longAgo = new Date(Date.now() - 3 * 60_000);
    const images = (user: User, usedImages: number, reservedImages: number) =>
      prisma.conversionTrialAiImageAllowance.update({ where: { userId: user.id }, data: { usedImages, reservedImages } as never });
    for (const [name, kind, tile, hold, giveBack, held] of [
      // Counted here: it would take credits, and there are none.
      ["credits", "paid", "unboxing",
        (user: User) => prisma.user.update({ where: { id: user.id }, data: { minutesUsed: 80 } }),
        (user: User) => prisma.user.update({ where: { id: user.id }, data: { minutesUsed: 10 } }), "costs_more"],
      // Said by the server.
      ["pictures", "trial", "rainy-chat", (user: User) => images(user, 0, 8), (user: User) => images(user, 0, 0), "refused"],
    ] as const) {
      const user = await makeAccount(kind);
      const first = await firstClip(user, tile);
      await breakIt(first.jobId, "stock");
      await prisma.creditBalance.update({ where: { userId: user.id }, data: { purchased: 0 } });
      await hold(user);
      as(user);
      const again = () => retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0 });
      const set = (data: object) => prisma.videoJob.update({ where: { id: first.jobId }, data: data as never });

      await set(coming);
      assert.deepEqual(await again(), { kind: "returning" }, `${name}: on its way back`);
      await set({ ...coming, finishedAt: longAgo });
      assert.deepEqual(await again(), { kind: "returning" }, `${name}: on its way back for longer than usual`);
      // It only just failed: the mark is written a moment later.
      await set({ fundingState: "reserved", reservationRefundPending: false, finishedAt: new Date() });
      assert.deepEqual(await again(), { kind: "returning" }, `${name}: it only just failed`);
      net.drop = (path) => path === `/api/videos/jobs/${first.jobId}`;
      assert.equal((await again()).kind, held, `${name}: without an answer about it, what is known is said`);
      net.drop = null;
      // Nothing is coming any more: now it is a matter of buying.
      for (const settled of [
        { fundingState: "refunded", finishedAt: new Date() }, { fundingState: "settled", finishedAt: longAgo }, { fundingState: "settled", finishedAt: null },
      ]) {
        await set({ reservationRefundPending: false, ...settled });
        const answer = await again();
        assert.equal(answer.kind, held, `${name}: ${settled.fundingState}`);
        if (answer.kind === "refused") assert.equal(answer.refusal.error, "trial_allowance_exhausted");
      }
      assert.equal(await prisma.videoJob.count({ where: { userId: user.id } }), 1, `${name}: nothing was started`);
      await giveBack(user);
      assert.equal((await again()).kind, "started", `${name}: it is back`);
    }
    console.log("PASS no offer to buy while the time or the pictures of this clip are on their way back");
  }

  // -- 8. An AI presenter costs the person's own credits elsewhere: the editor says so before it starts --------
  {
    const user = await makeAccount("paid");
    const first = await firstClip(user, "unboxing");
    await breakIt(first.jobId, "render");
    as(user);
    const kept = await draftOf(first.projectId);
    const again = async (more: Body) => {
      await prisma.editorProject.update({ where: { id: first.projectId }, data: { draftJson: JSON.stringify({ ...kept, ...more }) } });
      return retryClip({ jobId: first.jobId, projectId: first.projectId, agreedCredits: 0 });
    };
    assert.deepEqual(await again({ useAvatar: true, avatarId: "fixture-presenter" }), { kind: "editor" });
    assert.equal(await prisma.videoJob.count({ where: { userId: user.id } }), 1);
    assert.equal((await again({ useAvatar: false, avatarId: "fixture-presenter" })).kind, "started", "chosen once, not used now");
    console.log("PASS a clip with a presenter goes to the editor");
  }

  await harness.close();
  console.log("PASS verify-making-server");
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
