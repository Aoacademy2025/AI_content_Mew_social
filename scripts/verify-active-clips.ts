/**
 * The clips the menu of the new look tells about (redesign step 3): being made, finished and not opened yet, failed.
 * And the files (a clip as a download, redesign step 4) of the last day, for the slip about them.
 * The real route, the real end of a job and the real save of a project on a throwaway database, no network.
 * Run: npm run verify:active-clips
 */
import assert from "node:assert/strict";
import { PrismaClient, type User } from "@prisma/client";
import { startCreatePageHarness } from "./create-page-harness";
import type { ActiveClip, ActiveClips, ActiveFile } from "../src/lib/active-clips";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

async function main() {
  const harness = await startCreatePageHarness("active-clips");
  const { prisma, state, makeAccount } = harness;
  const route = await import("../src/app/api/videos/jobs/active/route");
  const projectRoute = await import("../src/app/api/editor-projects/[id]/route");
  const { failJob, finishJob, finishJobWithTransition } = await import("../src/lib/mcp/video-job");

  const as = (user: Pick<User, "id"> | null) => { state.actingUserId = user?.id ?? null; };
  async function clipsOf(user: Pick<User, "id">): Promise<ActiveClips> {
    as(user);
    const response = await route.GET();
    assert.equal(response.status, 200);
    return await response.json() as ActiveClips;
  }
  const ids = (clips: ActiveClip[]) => clips.map(({ jobId }) => jobId);
  const ago = (ms: number) => new Date(Date.now() - ms);

  let serial = 0;
  type JobData = Partial<Parameters<typeof prisma.videoJob.create>[0]["data"]>;
  const makeJob = async (user: Pick<User, "id">, projectId: string | null, data: JobData = {}) => {
    serial += 1;
    const { id } = await prisma.videoJob.create({
      data: { id: `job-${serial}`, userId: user.id, projectId, status: "processing", startedAt: new Date(), inputJson: "{}", ...data } as never,
    });
    return id;
  };
  const makeProject = async (user: Pick<User, "id">, title: string, data: object = {}) =>
    (await prisma.editorProject.create({ data: { userId: user.id, title, ...data } })).id;
  const makeClip = async (user: Pick<User, "id">, title: string, data: JobData = {}) => {
    const projectId = await makeProject(user, title);
    return { projectId, jobId: await makeJob(user, projectId, data) };
  };
  const save = async (user: Pick<User, "id">, projectId: string, body: object) => {
    as(user);
    const response = await projectRoute.PATCH(
      new Request(`http://localhost/api/editor-projects/${projectId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: projectId }) },
    );
    assert.equal(response.status, 200, await response.clone().text());
  };
  const VIDEO = { videoUrl: "/renders/fixture.mp4" };

  // -- 1. To whom ------------------------------------------------------------------------------------
  {
    as(null);
    assert.equal((await route.GET()).status, 401, "signed out");
    const customer = await makeAccount("paid");
    const team = await makeAccount("team");
    state.everyoneSeesNewLook = false;
    as(customer);
    assert.equal((await route.GET()).status, 404, "an account on the old look");
    as(team);
    assert.equal((await route.GET()).status, 200, "an account of the team");
    state.everyoneSeesNewLook = true;
    assert.deepEqual(await clipsOf(customer), { making: [], ready: [], failed: [], files: [] });
    const suspended = await makeAccount("paid");
    await makeClip(suspended, "คลิปของบัญชีที่ถูกระงับ");
    await prisma.user.update({ where: { id: suspended.id }, data: { suspended: true } });
    as(suspended);
    assert.equal((await route.GET()).status, 403, "a suspended account");
    console.log("  ok  401 signed out, 404 on the old look, 403 suspended, empty lists for an account without clips");
  }

  // -- 2. Being made ---------------------------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const other = await makeAccount("paid");
    await makeClip(other, "ของคนอื่น");
    const jobs: string[] = [];
    for (const [at, status] of ["queued", "processing", "waiting_provider", "waiting_import", "processing", "queued"].entries()) {
      jobs.push((await makeClip(user, `คลิป ${at}`, { status, createdAt: ago((10 - at) * MINUTE) })).jobId);
    }
    const asking = await makeClip(user, "รอเจ้าของตอบตกลง", { status: "confirmation_required" });
    const old = await makeClip(user, "ค้างตั้งแต่เมื่อวาน", { status: "queued", createdAt: ago(30 * HOUR) });
    const exported = await makeClip(user, "ส่งออก", { type: "export" });
    await makeClip(user, "ยกเลิกแล้ว", { status: "canceled", finishedAt: new Date() });
    const clips = await clipsOf(user);
    assert.deepEqual(ids(clips.making), jobs.slice(1).reverse(), "his own, five at most, the newest first");
    assert.ok(!ids(clips.making).includes(exported.jobId), "an export is not a new clip");
    assert.ok(!JSON.stringify(clips).includes(asking.jobId), "nothing is made while it waits for a yes");
    assert.deepEqual([clips.ready, clips.failed], [[], []], "a clip that was stopped is no news");
    assert.deepEqual(Object.keys(clips.making[0]).sort(), ["at", "jobId", "projectId", "title"]);
    assert.equal(clips.making[0].title, "คลิป 5");
    await prisma.videoJob.updateMany({ where: { id: { in: jobs } }, data: { status: "canceled" } });
    assert.deepEqual(ids((await clipsOf(user)).making), [old.jobId], "also one that waits since yesterday");
    console.log("  ok  being made: every waiting and running state, own create clips only, five at most");
  }

  // -- 3. Finished: with the real end of a job -------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const revision = async (id: string) => (await prisma.editorProject.findUniqueOrThrow({ where: { id } })).draftRevision;
    /** The person comes later than the finishing job writes the same field. */
    const later = (jobId: string) => prisma.videoJob.update({ where: { id: jobId }, data: { finishedAt: ago(MINUTE) } });

    const touched = await makeClip(user, "ถูกเปิดแล้ว");
    assert.deepEqual(ids((await clipsOf(user)).making), [touched.jobId]);
    await finishJobWithTransition(touched.jobId, VIDEO);
    const opened = (await prisma.editorProject.findUniqueOrThrow({ where: { id: touched.projectId } })).lastOpenedAt;
    assert.ok(opened && Date.now() - opened.getTime() < 5_000, "the finishing job itself writes lastOpenedAt");
    const clips = await clipsOf(user);
    assert.deepEqual([ids(clips.making), ids(clips.ready)], [[], [touched.jobId]], "right after the end the clip is news");

    await later(touched.jobId);
    const before = await revision(touched.projectId);
    await save(user, touched.projectId, { touchLastOpened: true });
    assert.deepEqual((await clipsOf(user)).ready, [], "opened: no news any more");
    assert.equal(await revision(touched.projectId), before, "the touch alone does not raise the draft revision");

    const edited = await makeClip(user, "แก้ในหน้าตัดต่อ");
    await finishJobWithTransition(edited.jobId, VIDEO);
    await later(edited.jobId);
    await prisma.editorProject.update({ where: { id: edited.projectId }, data: { lastOpenedAt: ago(MINUTE) } });
    assert.deepEqual(ids((await clipsOf(user)).ready), [edited.jobId]);
    // As the editor saves (useV2Project.ts): the draft, and that the project was opened.
    await save(user, edited.projectId, { draft: { version: 2, script: "แก้แล้ว" }, touchLastOpened: true });
    assert.deepEqual((await clipsOf(user)).ready, [], "saved in the editor: no news any more");
    assert.equal(await revision(edited.projectId), 1);
    console.log("  ok  finished with the real end of a job: news, until a touch or a save; the touch leaves the draft alone");

  }
  {
    // The edge between the finishing job and a person.
    const user = await makeAccount("paid");
    const edge = await makeClip(user, "ขอบเวลา");
    const end = ago(10 * MINUTE);
    await finishJob(edge.jobId, VIDEO, { now: end });
    for (const [ms, news] of [[null, true], [-HOUR, true], [0, true], [5_000, true], [5_001, false]] as const) {
      await prisma.editorProject.update({ where: { id: edge.projectId }, data: { lastOpenedAt: ms === null ? null : new Date(end.getTime() + ms) } });
      assert.equal((await clipsOf(user)).ready.length, news ? 1 : 0, `lastOpenedAt ${ms} ms after the end`);
    }
    await prisma.editorProject.update({ where: { id: edge.projectId }, data: { lastOpenedAt: null, status: "archived" } });
    assert.deepEqual((await clipsOf(user)).ready, [], "a project that was thrown away");
    console.log("  ok  finished: opened means more than 5 seconds after the end");
  }
  {
    const user = await makeAccount("paid");
    const jobs: string[] = [];
    for (let at = 0; at < 6; at += 1) jobs.push((await makeClip(user, `คลิป ${at}`, { status: "done", createdAt: ago(2 * HOUR), finishedAt: ago((60 - at) * MINUTE) })).jobId);
    await makeClip(user, "เมื่อวาน", { status: "done", createdAt: ago(25 * HOUR), finishedAt: ago(24 * HOUR + MINUTE) });
    await makeJob(user, null, { status: "done", finishedAt: new Date() });
    assert.deepEqual(ids((await clipsOf(user)).ready), jobs.slice(1).reverse(), "five at most, the last one first, one day");
    const twice = await makeProject(user, "ทำสองรอบ");
    await makeJob(user, twice, { status: "done", createdAt: ago(30 * MINUTE), finishedAt: ago(20 * MINUTE) });
    const second = await makeJob(user, twice, { status: "done", createdAt: ago(10 * MINUTE), finishedAt: ago(5 * MINUTE) });
    assert.deepEqual(ids((await clipsOf(user)).ready).slice(0, 2), [second, jobs[5]], "a project is one piece of news");
    const { projectId } = await prisma.videoJob.findUniqueOrThrow({ where: { id: jobs[4] } });
    await save(user, projectId!, { touchLastOpened: true });
    assert.deepEqual(ids((await clipsOf(user)).ready), [second, jobs[5]], "who opened a clip went past the older ones");
    console.log("  ok  finished: the last day, five at most, one for a project, none without a project, none from before a clip that was opened");
  }

  // -- 4. Failed -------------------------------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const clip = await makeClip(user, "พัง", { createdAt: ago(20 * MINUTE) });
    await failJob(clip.jobId, { message: "fixture failure", code: "fixture", reservationRefundReason: "video_failed" } as never);
    assert.deepEqual(ids((await clipsOf(user)).failed), [clip.jobId]);
    const again = await makeJob(user, clip.projectId);
    let clips = await clipsOf(user);
    assert.deepEqual([ids(clips.making), clips.failed], [[again], []], "tried again: the failure is in the past");
    await failJob(again, { message: "fixture failure", code: "fixture", reservationRefundReason: "video_failed" } as never);
    clips = await clipsOf(user);
    assert.deepEqual([clips.making, ids(clips.failed)], [[], [again]], "only the newest one of a project");
    await makeJob(user, clip.projectId, { type: "export", status: "done", finishedAt: new Date() });
    assert.deepEqual((await clipsOf(user)).failed, [], "gone on with an older clip");
    await makeClip(user, "เมื่อวาน", { status: "failed", createdAt: ago(25 * HOUR), finishedAt: ago(24 * HOUR + MINUTE) });
    assert.deepEqual((await clipsOf(user)).failed, [], "one day");
    const jobs: string[] = [];
    for (let at = 0; at < 6; at += 1) jobs.push((await makeClip(user, `คลิป ${at}`, { status: "failed", createdAt: ago(2 * HOUR), finishedAt: ago((60 - at) * MINUTE) })).jobId);
    assert.deepEqual(ids((await clipsOf(user)).failed), jobs.slice(1).reverse(), "five at most");
    console.log("  ok  failed: the newest job of its project, the last day, five at most");
  }

  // -- 5. Files: the export jobs ---------------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const other = await makeAccount("paid");
    const filesOf = async (of: Pick<User, "id">) => (await clipsOf(of)).files;
    const short = (files: ActiveFile[]) => files.map(({ projectId, state }) => `${projectId} ${state}`).sort();
    const exportOf = async (of: Pick<User, "id">, title: string, data: JobData = {}) => {
      const projectId = await makeProject(of, title);
      return { projectId, jobId: await makeJob(of, projectId, { type: "export", ...data }) };
    };
    await exportOf(other, "ของคนอื่น", { status: "done", finishedAt: new Date(), outputJson: JSON.stringify({ videoUrl: "/renders/theirs.mp4" }) });

    const making: string[] = [];
    for (const status of ["queued", "processing", "waiting_provider", "waiting_import"]) {
      making.push(`${(await exportOf(user, status, { status, createdAt: ago(10 * MINUTE) })).projectId} making`);
    }
    const ready = await exportOf(user, "ไฟล์พร้อม", { status: "done", createdAt: ago(5 * MINUTE), finishedAt: ago(4 * MINUTE), outputJson: JSON.stringify({ videoUrl: "/renders/mine.mp4" }) });
    const failed = await exportOf(user, "ไฟล์พัง", { status: "failed", createdAt: ago(3 * MINUTE), finishedAt: ago(2 * MINUTE) });
    await exportOf(user, "ยกเลิกแล้ว", { status: "canceled", finishedAt: new Date() });
    await exportOf(user, "รอเจ้าของตอบตกลง", { status: "confirmation_required" });
    await exportOf(user, "เมื่อวาน", { status: "done", createdAt: ago(25 * HOUR), finishedAt: ago(24 * HOUR + MINUTE) });
    await makeJob(user, null, { type: "export", status: "done", finishedAt: new Date() });
    const thrown = await exportOf(user, "ทิ้งแล้ว", { status: "done", finishedAt: new Date() });
    await prisma.editorProject.update({ where: { id: thrown.projectId }, data: { status: "archived" } });
    await makeClip(user, "กำลังใส่ภาพ", { type: "broll-rerender" });

    const files = await filesOf(user);
    assert.deepEqual(short(files), [...making, `${ready.projectId} ready`, `${failed.projectId} failed`].sort(), "his own exports of the last day, with a project");
    const one = files.find(({ jobId }) => jobId === ready.jobId)!;
    assert.deepEqual(Object.keys(one).sort(), ["at", "jobId", "projectId", "state", "title"]);
    assert.equal(one.title, "ไฟล์พร้อม");
    assert.equal(one.at, (await prisma.videoJob.findUniqueOrThrow({ where: { id: ready.jobId } })).finishedAt!.toISOString(), "when it was ready");
    assert.ok(!JSON.stringify(files).includes("renders"), "no address of a file");
    const clips = await clipsOf(user);
    assert.deepEqual([clips.making, clips.ready, clips.failed].map((list) => list.length), [0, 0, 0], "an export and a picture run are no clips");
    console.log("  ok  files: own exports of the last day, being made, ready and failed, without an address");

    // One piece of news for a project: its newest export.
    const again = await exportOf(user, "สองรอบ", { status: "done", createdAt: ago(8 * MINUTE), finishedAt: ago(7 * MINUTE) });
    const second = await makeJob(user, again.projectId, { type: "export", createdAt: ago(MINUTE) });
    assert.deepEqual((await filesOf(user)).filter(({ projectId }) => projectId === again.projectId).map(({ jobId, state }) => [jobId, state]), [[second, "making"]]);
    // One that was stopped says nothing and leaves the one before it standing.
    await makeJob(user, ready.projectId, { type: "export", status: "canceled", finishedAt: new Date() });
    assert.deepEqual((await filesOf(user)).filter(({ projectId }) => projectId === ready.projectId).map(({ jobId }) => jobId), [ready.jobId]);
    console.log("  ok  files: the newest export of a project, one that was stopped does not count");

    const many = await makeAccount("paid");
    const jobs: string[] = [];
    for (let at = 0; at < 6; at += 1) jobs.push((await exportOf(many, `ไฟล์ ${at}`, { status: "done", createdAt: ago(2 * HOUR), finishedAt: ago((60 - at) * MINUTE) })).jobId);
    await exportOf(many, "กำลังทำ", { createdAt: ago(3 * HOUR) });
    const list = await filesOf(many);
    assert.deepEqual(list.filter(({ state }) => state === "ready").map(({ jobId }) => jobId), jobs.slice(1).reverse(), "five of each, the newest first");
    assert.equal(list.filter(({ state }) => state === "making").length, 1, "a file that is being made is not pushed out");
    console.log("  ok  files: five of each state");
  }

  // -- 6. What it asks the database ------------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    await makeClip(user, "กำลังทำ");
    await finishJobWithTransition((await makeClip(user, "เสร็จ")).jobId, VIDEO);
    const listening = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
    const asked: { query: string; params: string }[] = [];
    // Every table goes through the client that writes down its questions.
    const client = prisma as unknown as Record<string, unknown>;
    const tables = Object.keys(client).filter((key) => !/^[$_]/.test(key) && typeof (client[key] as { findFirst?: unknown } | null)?.findFirst === "function");
    const kept = tables.map((key) => [key, client[key]] as const);
    assert.ok(tables.includes("videoJob") && tables.includes("editorProject"));
    as(user);
    // The account itself is read by the stand-in for the sign-in.
    for (const key of tables) if (key !== "user") client[key] = (listening as unknown as Record<string, unknown>)[key];
    listening.$on("query", (event) => asked.push(event));
    const clips = await (await route.GET()).json() as ActiveClips;
    for (const [key, value] of kept) client[key] = value;
    assert.deepEqual([clips.making.length, clips.ready.length], [1, 1]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const questions = asked.filter(({ query }) => /^SELECT/i.test(query));
    assert.ok(questions.length >= 1 && questions.length <= 2, `${questions.length} queries`);
    for (const { query } of questions) {
      assert.doesNotMatch(query, /(input|output|draft|projectLook|providerCheckpoint|projectVisualContext|pendingEdit|snapshot|budgetCheckpoint)\w*Json/i, "no large columns");
      const holes = (query.match(/\?/g) ?? []).map(() => 1);
      const plan = await listening.$queryRawUnsafe<{ detail: string }[]>(`EXPLAIN QUERY PLAN ${query}`, ...holes);
      console.log(`      ${query.replaceAll("`main`.", "").replaceAll("`", "")}\n${plan.map(({ detail }) => `        -> ${detail}`).join("\n")}`);
      assert.ok(plan.every(({ detail }) => !/^SCAN/.test(detail)), "every table is found through an index");
    }
    await listening.$disconnect();
    console.log(`  ok  ${questions.length} queries, each through an index, without the large columns`);
  }

  await harness.close();
  console.log("verify-active-clips: PASS");
}

main().catch((error) => { console.error(error); process.exit(1); });
