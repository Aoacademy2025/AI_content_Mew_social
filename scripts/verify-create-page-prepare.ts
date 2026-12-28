/**
 * What `POST /api/create-page/prepare` makes (redesign step 3, ADR 0072), up to the job the jobs route accepts:
 * the numbers shown against the numbers asked for, who may use which pictures, one request = one project, one
 * attempt = one job, and what a hostile request cannot do.
 * The real routes on a throwaway database.
 * Run: npm run verify:create-page-prepare
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { User } from "@prisma/client";
import { startCreatePageHarness, type AccountKind, type AccountOptions } from "./create-page-harness";
import type { CreateAdjust, CreateNumbers, CreatePageData, CreateTileData } from "../src/lib/create-page";
import type { HeadlineHookConfig } from "../src/lib/headline-hook";
import type { Attempt, ClipRequest } from "../src/components/create/start-clip";

type Draft = Record<string, unknown> & { headlineHook?: { headline?: string; enabled?: boolean; preset?: string; durationMs?: number; headlineFromScript?: boolean } };
const SECRET = "ข้อความลับของผู้ใช้";
/** Long enough that a faster or slower voice changes the minutes. */
const LONG_SCRIPT = Array.from({ length: 32 }, (_, index) => `ประโยคที่ ${index + 1} เล่าเรื่องการออมเงินให้คนทำงานฟังแบบง่ายๆ`).join("\n");
const SUBTITLE = {
  preset: "box-rounded", effect: "pop", cardLen: "3", fontFamily: "Kanit", bold: true, fontWeight: 900, fontSize: 51,
  textColor: "#FFFFFF", accentColor: "#12AB34", shadow: true, outline: false, outlineSize: 2, verticalPos: 78,
};

async function main() {
  // Everything any part writes to the log is kept: no script text may be in it.
  const logged: string[] = [];
  const say = console.log;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    console[level] = (...parts: unknown[]) => {
      logged.push(parts.map((part) => part instanceof Error ? `${part.stack}` : typeof part === "string" ? part : JSON.stringify(part)).join(" "));
    };
  }

  const harness = await startCreatePageHarness("create-prepare");
  const { prisma, state, makeAccount, getPage, postPrepare, postJob } = harness;
  const { CREATE_EXAMPLES, createHeadline, createReceipt, withNumbers } = await import("../src/lib/create-page");
  const { scriptHeadline, titleInLook } = await import("../src/lib/headline-hook");
  const { buildCreateJobBody, createJobInputFromDraft } = await import("../src/app/(dashboard)/video-editor/_v2/create-job-body");
  const { EDITOR_DEFAULT_DRAFT } = await import("../src/lib/editor-default-draft");
  const { createJobKey } = await import("../src/lib/create-page.server");
  const { estimateScriptPacedDurationSec } = await import("../src/app/(dashboard)/video-editor/_v2/estimate");
  const { DEFAULT_AUTO_MIX_PROVIDERS } = await import("../src/app/(dashboard)/video-editor/_components/types");
  const { isInternalAiTester } = await import("../src/lib/internal-ai-access");

  const requestOf = (tileId: string, more: Record<string, unknown> = {}) => ({
    attemptId: randomUUID(), tileId, script: "ประโยคแรกของคลิปนี้\nประโยคที่สองของคลิปนี้", scriptFromAi: false, target: "job", ...more,
  });
  const projectsOf = (user: Pick<User, "id">) => prisma.editorProject.findMany({ where: { userId: user.id }, orderBy: { id: "asc" } });
  const storedDraft = async (id: string) => JSON.parse((await prisma.editorProject.findUniqueOrThrow({ where: { id } })).draftJson ?? "null") as Draft;
  /** Everything a request could change, to compare before and after. */
  async function everything() {
    return JSON.stringify(await Promise.all([
      prisma.editorProject.findMany({ orderBy: { id: "asc" } }),
      prisma.videoJob.findMany({ orderBy: { id: "asc" } }),
      prisma.telemetryEvent.findMany({ orderBy: { id: "asc" } }),
      prisma.user.findMany({ orderBy: { id: "asc" } }),
      prisma.creditBalance.findMany({ orderBy: { userId: "asc" } }),
      prisma.conversionTrialAiImageAllowance.findMany({ orderBy: { userId: "asc" } }),
      prisma.creditLedger.findMany({ orderBy: { id: "asc" } }),
      prisma.promotionalCreditGrant.findMany({ orderBy: { id: "asc" } }),
      prisma.brandProfile.count(), prisma.contentPreflight.count(), prisma.renderJob.count(),
    ]));
  }
  /** What the page shows now; every answer of `prepare` brings the same. */
  async function numbersOf(user: Pick<User, "id">): Promise<CreateNumbers> {
    const { minutes, credits, aiImages } = (await getPage(user)).body;
    return { minutes, credits, aiImages };
  }
  async function prepared(user: User, request: Record<string, unknown>) {
    const { status, body } = await postPrepare(user, request);
    assert.equal(status, 200, JSON.stringify(body));
    assert.ok(body.projectId && body.draft && body.notices, JSON.stringify(body));
    assert.deepEqual(await storedDraft(body.projectId), body.draft, "the answer is what is stored");
    const { minutes, credits, aiImages } = body;
    assert.deepEqual({ minutes, credits, aiImages }, await numbersOf(user), "with the numbers of now");
    return { projectId: body.projectId, draft: body.draft as Draft, notices: body.notices as string[], pinned: body.hasPersistedVisualPin === true };
  }
  /** What the page then posts to the jobs route. */
  function jobBody(user: User, attemptId: unknown, project: Awaited<ReturnType<typeof prepared>>, minutes: number, brandVisualAllowed: boolean) {
    return buildCreateJobBody(createJobInputFromDraft(project.draft, {
      idempotencyKey: createJobKey(String(attemptId)),
      confirmedMeteredMinutes: minutes,
      projectId: project.projectId,
      hasPersistedVisualPin: project.pinned,
      brandVisualAllowed,
      isAdmin: user.role === "ADMIN" && isInternalAiTester(user),
    }));
  }
  /** How the captions and the title of a new project are drawn: 1 is before looks were numbered. */
  const looksOf = (draft: { brandSubtitleDefault?: unknown; headlineHook?: unknown }) => {
    const captions = (draft.brandSubtitleDefault as { look?: number } | null | undefined)?.look;
    return [captions ?? 1, (titleInLook(draft.headlineHook as HeadlineHookConfig | undefined, captions))?.look ?? 1];
  };
  /** The whole way of one press: page, prepare, job. Compares what was shown with what was asked and accepted. */
  async function press(user: User, tileId: string, script: string, adjust: CreateAdjust = {}, more: Record<string, unknown> = {}) {
    const { body: page } = await getPage(user, undefined, tileId.includes(":") ? tileId : undefined);
    const tile = page.tiles.find((candidate) => candidate.id === tileId) as CreateTileData;
    assert.ok(tile, `${tileId} is on the page`);
    const shown = createReceipt({ data: page, tile, script, adjust });
    const request = requestOf(tileId, { script, ...(Object.keys(adjust).length ? { adjust } : {}), ...more });
    const project = await prepared(user, request);
    const body = jobBody(user, request.attemptId, project, shown.receipt.estMinutes, page.aiImages.paidBy === "credits");
    // Look, subtitles, voice and words: what starting the clip must leave as the example made it.
    const ofTheExample = async () => {
      const row = await prisma.editorProject.findUniqueOrThrow({ where: { id: project.projectId } });
      return [row.appliedStyleSlug, row.projectLookJson, row.draftJson, row.brandProfileRevisionId];
    };
    const before = await ofTheExample();
    if (tileId in CREATE_EXAMPLES) {
      assert.equal(before[0], CREATE_EXAMPLES[tileId as keyof typeof CREATE_EXAMPLES].styleSlug, `${tileId}: its own style`);
      assert.deepEqual(looksOf(project.draft), [2, 2], `${tileId}: captions and title are drawn as today`);
    }
    const answer = await postJob(user, body);
    assert.equal(answer.status, 200, `${tileId}: ${JSON.stringify(answer.body)}`);
    assert.deepEqual(await ofTheExample(), before, `${tileId}: the project keeps the look, subtitles and voice of its example`);
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: answer.body.jobId } });
    const input = JSON.parse(job.inputJson) as Record<string, unknown>;
    return { page, tile, shown, project, body, job, input };
  }

  // Cuts are timed before export. Keep the saved design through the jobs route,
  // honour explicit controls and never store an unchecked client object.
  for (const scenario of ["preset", "explicit", "invalid"]) {
    const user = await makeAccount("paid", { credits: 5_000 });
    const request = requestOf("unboxing");
    const project = await prepared(user, request);
    project.draft.brandSubtitleDefault = { ...SUBTITLE, cardLen: "2", fontSize: 64 };
    const body = jobBody(user, request.attemptId, project, 1, true);
    assert.deepEqual(body.subtitlePreset, project.draft.brandSubtitleDefault);
    if (scenario === "explicit") Object.assign(body, { subtitleMode: "1", subtitlePosition: "top" });
    if (scenario === "invalid") body.subtitlePreset = { ...SUBTITLE, fontSize: 999 };
    const answer = await postJob(user, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const job = await prisma.videoJob.findUniqueOrThrow({ where: { id: answer.body.jobId } });
    const input = JSON.parse(job.inputJson);
    assert.equal(input.subtitlePreset, undefined);
    assert.deepEqual([input.subtitleCardLen, input.subtitleDesign?.fontSize, input.subtitleDesign?.verticalPos],
      scenario === "invalid" ? [undefined, undefined, undefined]
        : scenario === "explicit" ? ["1", 64, 12] : ["2", 64, 78]);
  }

  // -- 1. Who may ask, and requests the page does not send -----------------------------------------
  {
    const user = await makeAccount("paid");
    const suspended = await makeAccount("paid", { user: { suspended: true } });
    const before = await everything();
    assert.equal((await postPrepare(null, requestOf("unboxing"))).status, 401);
    assert.equal((await postPrepare(suspended, requestOf("unboxing"))).status, 403);
    state.everyoneSeesNewLook = false;
    assert.equal((await postPrepare(user, requestOf("unboxing"))).status, 404, "an account on the old look");
    assert.equal((await postPrepare(user, { attemptId: randomUUID(), lookupOnly: true })).status, 404);
    state.everyoneSeesNewLook = true;
    const adjust = (value: unknown) => requestOf("unboxing", { adjust: value });
    const refused: [string, unknown][] = [
      ["no JSON", "{"], ["null", "null"], ["a list", "[]"], ["a word", '"unboxing"'],
      ["no attempt", requestOf("unboxing", { attemptId: undefined })],
      ["attempt too short", requestOf("unboxing", { attemptId: "abc" })],
      ["attempt too long", requestOf("unboxing", { attemptId: "a".repeat(65) })],
      ["attempt with a path", requestOf("unboxing", { attemptId: "../../etc/passwd" })],
      ["attempt is a list", requestOf("unboxing", { attemptId: [randomUUID()] })],
      ["lookupOnly is a word", requestOf("unboxing", { lookupOnly: "true" })],
      ["unknown tile", requestOf("clip-thai-history")],
      ["tile of the object prototype", requestOf("constructor")],
      ["tile is an object", requestOf("unboxing", { tileId: { id: "unboxing" } })],
      ["unknown target", requestOf("unboxing", { target: "render" })],
      ["no target", requestOf("unboxing", { target: undefined })],
      ["script is a list", requestOf("unboxing", { script: ["a"] })],
      ["no words", requestOf("unboxing", { script: " \n " })],
      ["20,001 characters", requestOf("unboxing", { script: "ก".repeat(20_001) })],
      ["20,001 characters for the editor", requestOf("unboxing", { script: "ก".repeat(20_001), target: "editor" })],
      ["scriptFromAi is a word", requestOf("unboxing", { scriptFromAi: "yes" })],
      ["unknown voice", requestOf("unboxing", { voice: "Nobody" })],
      ["voice of another engine", requestOf("unboxing", { voice: { engine: "elevenlabs", id: "x" } })],
      ["project is a number", requestOf("unboxing", { projectId: 7 })],
      ["project of 121 characters", requestOf("unboxing", { projectId: "a".repeat(121) })],
      ["project with half a character", requestOf("unboxing", { projectId: "create_\ud83d" })],
      ["adjust is a list", adjust([])], ["adjust is null", adjust(null)],
      ["unknown pictures", adjust({ pictures: "kie-image" })],
      ["0 pictures", adjust({ pictureCount: 0 })], ["61 pictures", adjust({ pictureCount: 61 })],
      ["half a picture", adjust({ pictureCount: 4.5 })], ["pictures as text", adjust({ pictureCount: "8" })],
      ["too slow", adjust({ voiceSpeed: 0.84 })], ["too fast", adjust({ voiceSpeed: 1.26 })], ["speed as text", adjust({ voiceSpeed: "1" })],
      ["unknown transition", adjust({ transition: "explode" })],
      ["music is a word", adjust({ music: "calm.mp3" })],
      ["unknown kind of music", adjust({ music: { kind: "stranger", filename: "calm.mp3" } })],
      ["music without a file", adjust({ music: { kind: "system", filename: "" } })],
      ["music with a path", adjust({ music: { kind: "system", filename: "../../../etc/passwd" } })],
      ["music with half a character", adjust({ music: { kind: "system", filename: "calm\udcdd.mp3" } })],
      ["own music with half a character", adjust({ music: { kind: "user", filename: "\ud83dcalm.mp3" } })],
      ["music that is not there", adjust({ music: { kind: "system", filename: "gone.mp3" } })],
    ];
    for (const [name, request] of refused) {
      const { status, body } = await postPrepare(user, request);
      assert.equal(status, 400, `${name}: ${JSON.stringify(body).slice(0, 200)}`);
      assert.ok(body.error && body.message, `${name}: words for the person`);
      assert.ok(!JSON.stringify(body).includes("passwd"), `${name}: nothing is repeated`);
    }
    assert.equal(await everything(), before, "none of them wrote anything");
    // Fields that open doors elsewhere are not read here.
    const project = await prepared(user, requestOf("news", { exampleClip: true, styleSlug: "clip-thai-history", createTile: "last", userId: suspended.id, draft: { script: SECRET } }));
    assert.deepEqual([project.draft.createTile, project.draft.script], ["news", "ประโยคแรกของคลิปนี้\nประโยคที่สองของคลิปนี้"]);
    assert.equal((await projectsOf(suspended)).length, 0);
    say(`PASS signed out, old look, suspended, and ${refused.length} malformed requests: refused, nothing written`);
  }

  // Catalog handoff, using the same real application, preparation and job routes.
  {
    const { POST: apply } = await import("../src/app/api/style-community/apply/route");
    const user = await makeAccount("paid");
    state.actingUserId = user.id;
    const slug = "clip-thai-history";
    const applyFromCatalog = (extra: Record<string, unknown>) => apply(new Request("http://localhost/api/style-community/apply", {
      method: "POST", body: JSON.stringify({ slug, ...extra }),
    }));
    const link = await applyFromCatalog({ target: "create", useBrandColorsOverride: true });
    assert.equal(link.status, 200);
    const id = `brand:${slug}`;
    assert.equal((await link.json()).redirectUrl, `/dashboard?style=${encodeURIComponent(id)}`);
    const news = "catalog:clip-news-fast";
    const page = (await getPage(user, undefined, news)).body;
    const featured = page.tiles.find((tile) => tile.id === news);
    assert.equal(featured?.media.bigClip, "/style-examples/new-route.mp4");
    assert.equal(featured?.media.bigPicture, "/style-examples/new-route.jpg");
    const study = "catalog:clip-thai-ghost";
    const studyPage = (await getPage(user, undefined, study)).body;
    assert.equal(studyPage.selectedId, study);
    assert.deepEqual(studyPage.tiles.find((tile) => tile.id === study)?.media, {
      smallClip: null, bigClip: "/style-studies/clip-thai-ghost.mp4",
      smallPicture: "/style-studies/clip-thai-ghost.jpg", bigPicture: "/style-studies/clip-thai-ghost.jpg",
    });
    assert.equal((await projectsOf(user)).length, 0);
    const result = await press(user, id, "ประวัติศาสตร์ไทยในหนึ่งนาที");
    assert.equal(result.tile.kind, "catalog");
    assert.equal(result.page.selectedId, id);
    assert.equal(result.project.draft.createTile, id);
    const rows = await projectsOf(user);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].appliedStyleSlug, slug);
    assert.equal(JSON.parse(rows[0].appliedStyleSnapshotJson!).useBrandColorsOverride, true);
    assert.equal((await getPage(user, rows[0].id)).body.selectedId, id);
    await prisma.editorProject.update({ where: { id: rows[0].id }, data: { status: "post" } });
    const again = await prepared(user, requestOf("last"));
    const next = await prisma.editorProject.findUniqueOrThrow({ where: { id: again.projectId } });
    assert.deepEqual([next.appliedStyleSlug, JSON.parse(next.appliedStyleSnapshotJson!).useBrandColorsOverride], [slug, true], "the next clip keeps the colours of the brand");
    state.actingUserId = user.id;
    assert.match((await (await applyFromCatalog({})).json()).redirectUrl, /^\/video-editor\?/);
    const trial = await makeAccount("trial");
    const locked = `catalog:${CREATE_EXAMPLES.ayutthaya.styleSlug}`;
    assert.equal((await getPage(trial, undefined, locked)).body.catalogUnavailable, true);
    assert.equal((await postPrepare(trial, requestOf(locked, { exampleClip: true }))).status, 403);
    assert.equal((await postPrepare(user, requestOf("catalog:../bad"))).status, 400);
    assert.equal((await projectsOf(trial)).length, 0);
    say("PASS catalog: one project, exact style and brand policy through the job, classic unaffected, trial exception denied");
  }

  // -- 2. The ten examples, from the page to a started clip ----------------------------------------
  {
    const providers = [...DEFAULT_AUTO_MIX_PROVIDERS];
    assert.equal(providers.length, 9, "the real list");
    const { createBlankBrandProfileSeed } = await import("../src/lib/brand-profile-seed");
    const { brandProfilePayloadSchema, createBrandProfileFromPayload } = await import("../src/lib/brand-profile-library.server");
    const accounts: [string, AccountKind, AccountOptions, number | null, string[]][] = [
      ["paid", "paid", {}, null, ["unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic"]],
      ["brand voice at 1.2", "grant", {}, 1.2, ["unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic"]],
      ["team", "team", {}, null, ["unboxing", "ayutthaya", "first-100k"]],
      ["trial, 8 left", "trial", { imagesLeft: 8, credits: 0 }, null, ["unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic"]],
      ["trial, 3 left", "trial", { imagesLeft: 3, credits: 0 }, null, ["unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic"]],
      ["free", "free", { credits: 0 }, null, ["news", "doodle", "compare", "tips"]],
      ["free, brand voice at 1.2", "free", { credits: 0 }, 1.2, ["news", "doodle", "compare", "tips"]],
    ];
    const lines: string[] = [];
    const seen = new Set<string>();
    const longMinutes: Record<string, number> = {};
    for (const [name, kind, options, brandSpeed, tiles] of accounts) {
      for (const tileId of tiles) {
        for (const script of [CREATE_EXAMPLES[tileId as keyof typeof CREATE_EXAMPLES].script, LONG_SCRIPT]) {
          const user = await makeAccount(kind, options);
          if (brandSpeed) {
            const seed = createBlankBrandProfileSeed();
            await createBrandProfileFromPayload({
              userId: user.id, source: "manual",
              payload: brandProfilePayloadSchema.parse({ ...seed, name: "ร้านของฉัน", niche: "ของกิน", voice: { ...seed.voice, provider: "gemini", voiceId: "Kore", ttsSpeed: brandSpeed } }),
            });
          }
          const { page, tile, shown, project, body, input } = await press(user, tileId, script);
          const label = `${name} / ${tileId} / ${script === LONG_SCRIPT ? "long" : "example"} script`;
          // The jobs route answers 409 when its own minutes differ, so 200 already proves them equal.
          assert.equal(body.confirmedMeteredMinutes, shown.receipt.estMinutes, label);
          if (script === LONG_SCRIPT) longMinutes[`${name} / ${tileId}`] = shown.receipt.estMinutes;
          const { source } = tile.pictures;
          const asked = source === "kie-image" ? body.targetClipCount : source === "automix" ? body.maxAiImages : 0;
          const accepted = source === "kie-image" ? input.targetClipCount : source === "automix" ? input.maxAiImages : 0;
          assert.equal(accepted, shown.aiImages, `${label}: AI pictures shown and AI pictures in the job`);
          if (page.aiImages.paidBy === "trial") assert.ok(shown.aiImages <= page.aiImages.left, `${label}: never above what is left`);
          assert.deepEqual([body.startedFrom, body.stockSource], ["create", { "kie-image": "kie-image", automix: "auto-mix", stock: "stock", drawn: "none" }[source]], label);
          if (source === "automix") assert.deepEqual(body.autoMixProviders, providers, label);
          assert.equal(project.draft.headlineHook?.headline, scriptHeadline(script).headline, label);
          assert.equal(project.draft.headlineHook?.enabled, true, label);
          const clipMs = estimateScriptPacedDurationSec(script, { ttsSpeed: Number(project.draft.ttsSpeed ?? 1) }) * 1000;
          assert.equal(project.draft.headlineHook?.durationMs, 3_000, `${label}: the clip style uses the same opening beat as MCP`);
          if (clipMs < 30_000) assert.ok(project.draft.headlineHook!.durationMs! <= Math.max(3_000, clipMs / 4 + 1), `${label}: a quarter of a short clip`);
          const { title } = await prisma.editorProject.findUniqueOrThrow({ where: { id: project.projectId } });
          assert.deepEqual([title, project.draft.projectTitle], [createHeadline(script), createHeadline(script)], `${label}: named after its own words`);
          assert.equal(project.draft.createTile, tileId, label);
          assert.equal(project.draft.script, script, label);
          assert.match(String(project.draft.musicTrack), /^[a-z]+\.mp3$/, `${label}: a real track is stored`);
          assert.equal(input.bgmFile, `/music/${project.draft.musicTrack}`, label);
          assert.equal(project.draft.musicTrack, `${project.draft.musicMoodDefault}.mp3`, `${label}: by the mood of the style`);
          assert.deepEqual([body.voiceProvider, body.geminiVoiceName], ["gemini", brandSpeed ? "Kore" : "Aoede"], label);
          assert.equal(body.ttsSpeed ?? 1, tile.voiceSpeed, `${label}: the pace shown`);
          if (name === "paid" || name === "free" || name.startsWith("trial")) {
            seen.add(tileId);
            lines.push([name, tileId, script === LONG_SCRIPT ? "long" : "example", tile.pictures.source, shown.receipt.estMinutes, body.confirmedMeteredMinutes, shown.aiImages, asked, accepted, shown.receipt.totalEstimatedCredits].join(" | "));
          }
        }
      }
    }
    assert.equal(seen.size, 10);
    assert.deepEqual(
      ["paid / ayutthaya", "brand voice at 1.2 / ayutthaya", "paid / unboxing", "brand voice at 1.2 / chaophraya"].map((key) => longMinutes[key]),
      [3, 2, 2, 3],
      "the pace of the style and of the brand voice is in the minutes",
    );
    for (const tile of ["coffee-comic", "unboxing", "tips"] as const) {
      const project = await prepared(await makeAccount("paid"), requestOf(tile, { script: CREATE_EXAMPLES[tile].script }));
      assert.equal(project.draft.headlineHook?.headline, CREATE_EXAMPLES[tile].script.split("\n")[0], "the first line, whole");
    }
    assert.deepEqual(DEFAULT_AUTO_MIX_PROVIDERS, providers, "the shared list is as it was");
    assert.equal(EDITOR_DEFAULT_DRAFT.script, "", "the shared draft is as it was");
    if (process.env.CREATE_PAGE_TABLE === "1") say(["account | tile | script | pictures | minutes shown | minutes asked | AI shown | AI asked | AI in the job | credits", ...lines].join("\n"));
    say(`PASS ${accounts.reduce((sum, [, , , , tiles]) => sum + tiles.length * 2, 0)} clips from the ten examples: started, with the minutes and AI pictures that were shown`);
  }

  // -- 3. A draft without its own list of picture sources gives the same request ------------------
  {
    const user = await makeAccount("paid");
    const request = requestOf("first-100k");
    const project = await prepared(user, request);
    const { autoMixProviders, ...without } = project.draft;
    assert.ok(autoMixProviders);
    assert.deepEqual(
      jobBody(user, request.attemptId, { ...project, draft: without }, 1, true),
      jobBody(user, request.attemptId, project, 1, true),
    );
    say("PASS a draft without autoMixProviders asks for the same nine sources");
  }

  // -- 3b. The team always gets the recommended mix, whatever the style says -----------------------
  {
    const { PRESET_WEIGHTS } = await import("../src/app/(dashboard)/video-editor/_v2/mix-presets");
    state.stylesHaveHeavyMix = true;
    for (const [kind, weights] of [["team", PRESET_WEIGHTS.recommended], ["paid", PRESET_WEIGHTS.full]] as const) {
      const { tile, shown, project, input } = await press(await makeAccount(kind), "unboxing", LONG_SCRIPT);
      assert.equal(project.draft.mixPreset, "full", kind);
      assert.equal(shown.aiImages, input.maxAiImages, `${kind}: AI pictures shown and AI pictures in the job`);
      assert.deepEqual(tile.pictures.weights, weights, kind);
    }
    state.stylesHaveHeavyMix = false;
    say("PASS the page counts the mix of a team account as the job does");
  }

  // -- 4. AI pictures: only for who can have them --------------------------------------------------
  {
    const refusals: [string, AccountKind, AccountOptions, string, CreateAdjust, string][] = [
      ["Free asks for an AI example", "free", {}, "ayutthaya", {}, "locked_pro_preview"],
      ["Free asks for it with stock footage", "free", {}, "ayutthaya", { pictures: "stock" }, "locked_pro_preview"],
      ["Free asks for a mixed example", "free", {}, "unboxing", {}, "locked_pro_preview"],
      ["Free asks for AI pictures in a free example", "free", {}, "news", { pictures: "ai" }, "plan_required"],
      ["Free asks for the mix in a drawn example", "free", {}, "doodle", { pictures: "mix" }, "plan_required"],
      ["trial over", "ended", {}, "rainy-chat", {}, "locked_pro_preview"],
      ["trial over, not swept yet", "ended, not swept yet", {}, "news", { pictures: "ai" }, "plan_required"],
      ["trial with 2 left", "trial", { imagesLeft: 2 }, "ayutthaya", {}, "trial_allowance_exhausted"],
      ["trial with 2 left, the mix", "trial", { imagesLeft: 2 }, "news", { pictures: "mix" }, "trial_allowance_exhausted"],
      ["trial with 0 left", "trial", { imagesLeft: 0 }, "unboxing", {}, "trial_allowance_exhausted"],
    ];
    for (const [name, kind, options, tileId, adjust, error] of refusals) {
      const user = await makeAccount(kind, options);
      const { status, body } = await postPrepare(user, requestOf(tileId, { adjust }));
      assert.deepEqual([status, body.error], [403, error], `${name}: ${JSON.stringify(body)}`);
      assert.ok(body.message, name);
      assert.equal((await projectsOf(user)).length, 0, `${name}: no project`);
    }
    // Stock footage in the style of an AI example is open to a trial with none left.
    const trial = await makeAccount("trial", { imagesLeft: 0, credits: 0 });
    const stock = await prepared(trial, requestOf("ayutthaya", { adjust: { pictures: "stock" } }));
    assert.deepEqual([stock.draft.brollSource, stock.draft.mixPreset, stock.draft.targetClipCount], ["stock", "free", 0]);
    // A trial can ask for as many as it likes: it gets at most what is left.
    for (const imagesLeft of [8, 3]) {
      for (const [tileId, adjust] of [["coffee-comic", { pictureCount: 60 }], ["first-100k", { pictures: "ai", pictureCount: 16 }], ["unboxing", { pictureCount: 60 }]] as const) {
        const user = await makeAccount("trial", { imagesLeft, credits: 0 });
        const { shown, input } = await press(user, tileId, LONG_SCRIPT, adjust);
        const made = tileId === "unboxing" ? input.maxAiImages : input.targetClipCount;
        assert.deepEqual([made, shown.aiImages], [imagesLeft, imagesLeft], `${tileId} on a trial with ${imagesLeft} left`);
      }
      const user = await makeAccount("trial", { imagesLeft, credits: 0 });
      const empty = await prepared(user, requestOf("coffee-comic", { target: "editor", script: "", adjust: { pictureCount: 60 } }));
      assert.equal(empty.draft.targetClipCount, imagesLeft, "also without words");
    }
    const paid = await makeAccount("paid");
    const { shown, input } = await press(paid, "coffee-comic", LONG_SCRIPT, { pictureCount: 12 });
    assert.deepEqual([shown.aiImages, input.targetClipCount, shown.receipt.estCredits], [12, 12, 24]);
    say(`PASS AI pictures: ${refusals.length} refusals without a project, and a trial never above what is left`);
  }

  // -- 5. The same project again: nothing of the last filling stays --------------------------------
  {
    const user = await makeAccount("paid");
    const first = await prepared(user, requestOf("doodle", { script: "หัวข้อแรก\nเนื้อหา" }));
    assert.ok(first.draft.motionThemeId, "doodle is drawn");
    const second = await prepared(user, requestOf("ayutthaya", { projectId: first.projectId, script: "หัวข้อใหม่\nเนื้อหา" }));
    assert.equal(second.projectId, first.projectId);
    assert.ok(!("motionThemeId" in second.draft) && !("motionMascot" in second.draft), "no motion theme is left");
    assert.deepEqual([second.draft.brollSource, second.draft.headlineHook?.headline, second.draft.createTile], ["kie-image", "หัวข้อใหม่", "ayutthaya"]);
    const [row, ...others] = await projectsOf(user);
    assert.deepEqual([others.length, row.appliedStyleSlug, row.draftRevision, row.status], [0, "clip-3d-diorama-world-history", 1, "draft"]);
    const fresh = await prepared(user, requestOf("ayutthaya", { script: "หัวข้อใหม่\nเนื้อหา" }));
    assert.deepEqual(second.draft, fresh.draft, "as if it were new");
    const freshRow = await prisma.editorProject.findUniqueOrThrow({ where: { id: fresh.projectId } });
    const look = (project: typeof row) => {
      const { id, createdAt, updatedAt, lastOpenedAt, draftRevision, projectLookUpdatedAt, treatmentPinnedAt, appliedStyleAt, brandVisualPinAdmittedAt, appliedStyleSnapshotJson, ...rest } = project;
      void [id, createdAt, updatedAt, lastOpenedAt, draftRevision, projectLookUpdatedAt, treatmentPinnedAt, appliedStyleAt, brandVisualPinAdmittedAt];
      return { ...rest, appliedStyleSnapshotJson: { ...JSON.parse(appliedStyleSnapshotJson ?? "{}"), appliedAt: null } };
    };
    assert.deepEqual(look(row), look(freshRow));

    // The last look without a style, on a project that had one: no style, no look and no pin of it is left.
    await prisma.editorProject.create({ data: { userId: user.id, status: "post", draftJson: JSON.stringify({ ...EDITOR_DEFAULT_DRAFT, script: "เดิม" }) } });
    const plain = await prepared(user, requestOf("last", { projectId: first.projectId }));
    assert.deepEqual([plain.projectId, plain.pinned], [first.projectId, false]);
    const plainRow = await prisma.editorProject.findUniqueOrThrow({ where: { id: plain.projectId } });
    const kept = Object.entries(plainRow).filter(([column, value]) => (
      value !== null && /^(appliedStyle|projectLook|treatment|brand|active|pending.*Json)/.test(column)
    ));
    assert.deepEqual(kept, []);

    // ปรับเพิ่ม: any choice of pictures takes the motion theme out.
    for (const [pictures, expected] of [
      ["stock", ["stock", "free"]], ["mix", ["automix", "recommended"]], ["ai", ["kie-image", "full_ai"]],
    ] as const) {
      const { draft } = await prepared(user, requestOf("compare", { projectId: first.projectId, adjust: { pictures } }));
      assert.deepEqual([draft.brollSource, draft.mixPreset, "motionThemeId" in draft], [...expected, false]);
      if (pictures === "mix") assert.deepEqual(draft.autoMixProviders, ["video", "pexels-photo", "pixabay-photo", "kie-ai"]);
    }
    const { draft: adjusted } = await prepared(user, requestOf("news", { voice: "Puck", scriptFromAi: true, adjust: { voiceSpeed: 1.2, transition: "dissolve", music: null } }));
    assert.deepEqual(
      [adjusted.voiceEngine, adjusted.geminiVoiceName, adjusted.ttsSpeed, adjusted.brollTransition, adjusted.musicTrack, adjusted.narrativeSourceKind],
      ["gemini", "Puck", 1.2, "dissolve", null, "ai-script"],
    );
    const { draft: normal } = await prepared(user, requestOf("news", { adjust: { voiceSpeed: 1, transition: "cut" } }));
    assert.deepEqual([normal.ttsSpeed, normal.brollTransition, normal.narrativeSourceKind], [undefined, "cut", "creator-script"], "normal speed also over the pace of the example");
    say("PASS filling a project again: nothing of the earlier example, script or choice is left");
  }

  // -- 6. Music ------------------------------------------------------------------------------------
  {
    const [user, stranger] = [await makeAccount("paid"), await makeAccount("paid")];
    await prisma.userMusic.create({ data: { userId: user.id, title: "mine", filename: "mine.mp3" } });
    await prisma.userMusic.create({ data: { userId: stranger.id, title: "theirs", filename: "theirs.mp3" } });
    const music = (kind: string, filename: string) => requestOf("news", { adjust: { music: { kind, filename } } });
    const own = await prepared(user, music("user", "mine.mp3"));
    assert.deepEqual([own.draft.musicTrack, own.draft.musicTrackKind], ["mine.mp3", "user"]);
    const system = await prepared(user, music("system", "epic.mp3"));
    assert.deepEqual([system.draft.musicTrack, system.draft.musicTrackKind], ["epic.mp3", "system"]);
    for (const request of [music("user", "theirs.mp3"), music("system", "theirs.mp3"), music("system", "mine.mp3"), music("user", "epic.mp3")]) {
      const { status, body } = await postPrepare(user, request);
      assert.deepEqual([status, body.error], [400, "music_not_found"]);
    }
    say("PASS music: a system track or an own one, never someone else's");
  }

  // -- 7. Whose project ----------------------------------------------------------------------------
  {
    const [user, stranger] = [await makeAccount("paid"), await makeAccount("paid")];
    const theirs = await prepared(stranger, requestOf("news", { script: `${SECRET}\nของคนอื่น` }));
    const make = async (data: Record<string, unknown>) => (await prisma.editorProject.create({
      data: { userId: user.id, draftJson: JSON.stringify({ createTile: "news", script: SECRET }), ...data } as never,
    })).id;
    const jobFor = (projectId: string, status: string) => prisma.videoJob.create({ data: { userId: user.id, projectId, status, inputJson: "{}" } });
    const running = await make({}); await jobFor(running, "queued");
    const waiting = await make({}); await jobFor(waiting, "waiting_import");
    const done = await make({}); await jobFor(done, "done");
    const cases: [string, string][] = [
      ["someone else's", theirs.projectId],
      ["one the editor made", await make({ draftJson: JSON.stringify({ script: SECRET }) })],
      ["one with a preview", await make({ status: "post" })],
      ["one that was exported", await make({ status: "exported" })],
      ["one with a clip", await make({ latestVideoId: "video" })],
      ["one that was put away", await make({ status: "archived" })],
      ["one that is being made", running], ["one that waits", waiting], ["one that is done", done],
      ["unknown", "nothing"], ["empty", ""], ["as long as it may be", "a".repeat(120)], ["with a whole emoji", "create_\u{1f4dd}"],
    ];
    for (const [name, projectId] of cases) {
      const before = projectId ? await prisma.editorProject.findUnique({ where: { id: projectId } }) : null;
      const project = await prepared(user, requestOf("tips", { projectId }));
      assert.notEqual(project.projectId, projectId, name);
      assert.ok(!JSON.stringify(project).includes(SECRET), `${name}: nothing of it comes back`);
      if (before) assert.deepEqual(await prisma.editorProject.findUnique({ where: { id: projectId } }), before, `${name}: untouched`);
      assert.equal((await prisma.editorProject.findUniqueOrThrow({ where: { id: project.projectId } })).userId, user.id);
    }
    // A clip that failed or was stopped leaves a project that may be filled again.
    const failed = await make({}); await jobFor(failed, "failed"); await jobFor(failed, "canceled");
    assert.equal((await prepared(user, requestOf("tips", { projectId: failed }))).projectId, failed);
    say(`PASS ${cases.length} project ids that are not to be used: each left alone, a new project made`);
  }

  // -- 8. Pressing twice ---------------------------------------------------------------------------
  {
    const [user, stranger] = [await makeAccount("paid"), await makeAccount("paid")];
    const request = requestOf("first-100k", { telemetrySession: randomUUID() });
    const first = await prepared(user, request);
    const again = await prepared(user, request);
    assert.deepEqual([again.projectId, again.draft], [first.projectId, first.draft], "the same attempt, the same project");
    const other = await prepared(stranger, request);
    assert.notEqual(other.projectId, first.projectId, "the same attempt id of another person");
    // A changed request gets a project of its own, always the same one; only the page can say "fill the earlier one".
    const adjust = { pictures: "mix", transition: "cut" };
    const others = [
      { script: "เปลี่ยนใจ\nเขียนใหม่" }, { tileId: "news" }, { scriptFromAi: true }, { voice: "Puck" }, { target: "editor" }, { adjust }, { adjust: { ...adjust, pictureCount: 6 } },
    ];
    const ids = new Set([first.projectId]);
    for (const other of others) {
      const { projectId } = await prepared(user, { ...request, ...other });
      assert.ok(!ids.has(projectId), `${JSON.stringify(other)}: another project`);
      ids.add(projectId);
      assert.equal((await prepared(user, { ...request, ...other, telemetrySession: randomUUID(), projectId: "nothing" })).projectId, projectId, "the session and an unknown project do not count");
    }
    assert.ok(ids.has((await prepared(user, { ...request, adjust: { transition: "cut", pictures: "mix" } })).projectId), "nor does the order of the choices");
    assert.deepEqual(await storedDraft(first.projectId), first.draft, "the first project is as it was");
    const changed = await prepared(user, { ...request, script: "เปลี่ยนใจ\nเขียนใหม่", projectId: first.projectId });
    assert.deepEqual([changed.projectId, changed.draft.script], [first.projectId, "เปลี่ยนใจ\nเขียนใหม่"], "also when something changed");

    // Not started yet: nothing to find, and looking writes nothing.
    const lookup = { attemptId: request.attemptId, lookupOnly: true };
    const nothing = { projectId: null, jobId: null, ...await numbersOf(user) };
    let before = await everything();
    assert.deepEqual((await postPrepare(user, lookup)).body, nothing);
    assert.deepEqual((await postPrepare(user, { attemptId: randomUUID(), lookupOnly: true })).body, nothing);
    assert.deepEqual((await postPrepare(user, { ...request, ...lookup, attemptId: randomUUID() })).body, nothing, "also with everything else in the request");
    assert.equal(await everything(), before, "lookupOnly writes nothing");

    const body = jobBody(user, request.attemptId, changed, 1, true);
    const started = await postJob(user, body);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal((await postJob(user, body)).body.jobId, started.body.jobId, "the same body with the same key");
    const conflict = await postJob(user, { ...body, script: "อีกแบบ" });
    assert.deepEqual([conflict.status, conflict.body.error], [409, "idempotency_conflict"], "one key never makes two clips");
    const found = { projectId: first.projectId, jobId: started.body.jobId, ...await numbersOf(user) };
    assert.equal(found.minutes.left, nothing.minutes.left - 1, "the clip took its minute");
    const nothingOfStranger = { projectId: null, jobId: null, ...await numbersOf(stranger) };
    before = await everything();
    for (const ask of [request, { ...request, script: "เปลี่ยนอีก" }, { ...request, tileId: "news", projectId: other.projectId }]) {
      assert.deepEqual((await postPrepare(user, ask)).body, found);
    }
    assert.deepEqual((await postPrepare(user, lookup)).body, found);
    assert.deepEqual((await postPrepare(stranger, lookup)).body, nothingOfStranger, "a job of someone else is not told");
    assert.equal(await everything(), before, "an attempt that started changes nothing any more");

    // Its clip is found first, also when the account could not start it again.
    const trial = await makeAccount("trial", { imagesLeft: 8, credits: 0 });
    const used = await press(trial, "ayutthaya", "ประโยคแรก");
    await prisma.conversionTrialAiImageAllowance.updateMany({ where: { userId: trial.id }, data: { usedImages: 8 } });
    const attemptId = String(used.job.idempotencyKey).replace(/^create-/, "");
    assert.deepEqual((await postPrepare(trial, requestOf("ayutthaya", { attemptId }))).body, { projectId: used.project.projectId, jobId: used.job.id, ...await numbersOf(trial) });
    assert.deepEqual((await numbersOf(trial)).aiImages, { paidBy: "trial", left: 0, limit: 8 });
    assert.equal((await postPrepare(trial, requestOf("ayutthaya"))).status, 403, "a new attempt is refused");

    // After a refusal: a new attempt with the earlier project leaves no second project behind.
    const refused = requestOf("news");
    const refusedProject = await prepared(user, refused);
    const count = (await projectsOf(user)).length;
    assert.equal((await prepared(user, requestOf("news", { projectId: refusedProject.projectId }))).projectId, refusedProject.projectId);
    assert.equal((await projectsOf(user)).length, count);
    // The project of this attempt was put away: the next one is made, always the same next one.
    await prisma.editorProject.update({ where: { id: refusedProject.projectId }, data: { status: "archived" } });
    const next = await prepared(user, refused);
    assert.notEqual(next.projectId, refusedProject.projectId);
    assert.equal((await prepared(user, refused)).projectId, next.projectId);

    // The job of this attempt starts after `prepare` looked for it, just before it writes: it is seen there too.
    const hurried = requestOf("rainy-chat");
    const ready = await prepared(user, hurried);
    const transaction = prisma.$transaction;
    let startedBetween = "";
    let afterStart = "";
    Object.defineProperty(prisma, "$transaction", {
      configurable: true,
      value: async (...args: unknown[]) => {
        Object.defineProperty(prisma, "$transaction", { configurable: true, value: transaction });
        const answer = await postJob(user, jobBody(user, hurried.attemptId, ready, 1, true));
        assert.equal(answer.status, 200, JSON.stringify(answer.body));
        startedBetween = String(answer.body.jobId);
        afterStart = await everything();
        return Reflect.apply(transaction, prisma, args);
      },
    });
    const late = await postPrepare(user, hurried);
    assert.ok(startedBetween, "the job did start in between");
    assert.equal(await everything(), afterStart, "and nothing is written for it any more");
    assert.deepEqual([late.status, late.body], [200, { projectId: ready.projectId, jobId: startedBetween, ...await numbersOf(user) }]);

    // Two presses at the same moment.
    for (const kind of ["paid", "free"] as const) {
      const hasty = await makeAccount(kind);
      const press = requestOf(kind === "paid" ? "rainy-chat" : "doodle", { telemetrySession: randomUUID() });
      const answers = await Promise.all(Array.from({ length: 5 }, () => prepared(hasty, press)));
      assert.equal(new Set(answers.map((answer) => answer.projectId)).size, 1);
      assert.equal((await projectsOf(hasty)).length, 1, "five presses at once, one project");
      assert.equal(await prisma.telemetryEvent.count({ where: { userId: hasty.id } }), 1, "and one event");
    }
    say("PASS pressing twice: one attempt, one project, one clip; lookupOnly writes nothing");
  }

  // -- 8b. The first job request is still on its way when the person changes the clip --------------
  {
    const one = { tileId: "rainy-chat", script: "เรื่องแรกของฉัน\nประโยคที่สอง" };
    const two = { tileId: "ayutthaya", script: "เรื่องใหม่ของฉัน\nประโยคที่สองที่เขียนใหม่" };
    const styleOf = { "rainy-chat": "clip-comic-story", ayutthaya: "clip-3d-diorama-world-history" } as Record<string, string>;
    /** The clip of this job and the project it opens are of the same request. */
    const isWhole = async (user: User, jobId: string | undefined, clip: typeof one, project: { projectId: string }, name: string) => {
      const jobs = await prisma.videoJob.findMany({ where: { userId: user.id } });
      assert.deepEqual(jobs.map((job) => [job.id, job.projectId]), [[jobId, project.projectId]], `${name}: one job, for its own project`);
      const row = await prisma.editorProject.findUniqueOrThrow({ where: { id: project.projectId } });
      const draft = JSON.parse(row.draftJson ?? "null") as Draft;
      assert.equal(JSON.parse(jobs[0].inputJson).script, clip.script, name);
      assert.deepEqual(
        [draft.script, draft.headlineHook?.headline, draft.createTile, row.appliedStyleSlug],
        [clip.script, clip.script.split("\n")[0], clip.tileId, styleOf[clip.tileId]],
        `${name}: the words and the look of the request that started`,
      );
    };
    for (const kind of ["paid", "trial"] as const) {
      for (const winner of [0, 1]) {
        const name = `${kind}, job ${winner + 1} first`;
        const user = await makeAccount(kind);
        const attemptId = randomUUID();
        const clips = [one, two];
        const projects = [await prepared(user, requestOf(one.tileId, { ...one, attemptId })), await prepared(user, requestOf(two.tileId, { ...two, attemptId }))];
        const bodies = projects.map((project) => jobBody(user, attemptId, project, 1, kind === "paid"));
        const started = await postJob(user, bodies[winner]);
        assert.equal(started.status, 200, `${name}: ${JSON.stringify(started.body)}`);
        assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).minutesUsed, 1, `${name}: charged`);
        const before = await everything();
        const late = await postJob(user, bodies[1 - winner]);
        assert.deepEqual([late.status, late.body.error], [409, "idempotency_conflict"], name);
        assert.equal(await everything(), before, `${name}: the other one makes, changes and charges nothing`);
        await isWhole(user, started.body.jobId, clips[winner], projects[winner], name);
        assert.deepEqual(
          (await postPrepare(user, { attemptId, lookupOnly: true })).body,
          { projectId: projects[winner].projectId, jobId: started.body.jobId, ...await numbersOf(user) },
          `${name}: the page finds the clip that started, with its own project`,
        );
      }
    }

    // Changed before anything was sent, so the page filled the first project again; then sent without an answer,
    // and changed back. The first request must not take that project from the job that is on its way.
    const user = await makeAccount("paid");
    const attemptId = randomUUID();
    const first = await prepared(user, requestOf(one.tileId, { ...one, attemptId }));
    const second = await prepared(user, requestOf(two.tileId, { ...two, attemptId, projectId: first.projectId }));
    assert.equal(second.projectId, first.projectId);
    const back = await prepared(user, requestOf(one.tileId, { ...one, attemptId }));
    assert.notEqual(back.projectId, second.projectId, "that project holds another clip now");
    assert.equal((await prepared(user, requestOf(one.tileId, { ...one, attemptId }))).projectId, back.projectId, "always the same next one");
    const started = await postJob(user, jobBody(user, attemptId, second, 1, true));
    assert.equal(started.status, 200);
    await isWhole(user, started.body.jobId, two, second, "changed back");
    say("PASS a job request that comes late: one clip, one charge, and its project has its own words and look");
  }

  // -- 8c. Looking when a month is over: still nothing is written ----------------------------------
  {
    const user = await makeAccount("grant", { credits: 7, user: { minutesUsed: 80, usagePeriodStartedAt: new Date(Date.now() - 31 * 86_400_000) } });
    const { id: couponRedemptionId } = await prisma.couponRedemption.findFirstOrThrow({ where: { userId: user.id } });
    await prisma.promotionalCreditGrant.create({
      data: { userId: user.id, couponRedemptionId, initialAmount: 30, remainingAmount: 30, expiresAt: new Date(Date.now() - 1_000) },
    });
    const before = await everything();
    const { body } = await postPrepare(user, { attemptId: randomUUID(), lookupOnly: true });
    assert.equal(await everything(), before, "not the new month, not the gift that ran out");
    assert.deepEqual([body.minutes, body.credits], [{ limit: 80, left: 80 }, { left: 7, reserved: 0 }]);
    assert.deepEqual({ minutes: body.minutes, credits: body.credits, aiImages: body.aiImages }, await numbersOf(user), "and it is what the page then shows");
    await prisma.promotionalCreditGrant.updateMany({ where: { userId: user.id }, data: { remainingAmount: 11, expiresAt: new Date(Date.now() + 86_400_000) } });
    assert.deepEqual((await postPrepare(user, { attemptId: randomUUID(), lookupOnly: true })).body.credits, { left: 18, reserved: 0 }, "a gift that is still good can be spent");
    say("PASS looking for a clip writes nothing, also when a month or a gift of credits is over");
  }

  // -- 8d. The press of the page itself, when the account has moved on since the page was opened ---
  {
    const { newAttempt, startClip, startedClip } = await import("../src/components/create/start-clip");
    type Page = { user: User; data: CreatePageData; attempt: Attempt };
    const openPage = async (user: User): Promise<Page> => ({ user, data: (await getPage(user)).body, attempt: newAttempt() });
    const clipOf = (script: string): ClipRequest => ({ tileId: "unboxing", script, scriptFromAi: false, voice: null, adjust: {} });
    const pressOn = (page: Page, request: ClipRequest, credits: number) => {
      state.actingUserId = page.user.id;
      return startClip({
        attempt: page.attempt, accountId: page.user.id, request, data: page.data, agreed: { minutes: 1, credits },
        keep: (attempt) => { page.attempt = attempt; },
        learn: (numbers) => { page.data = withNumbers(page.data, numbers); },
      });
    };
    const inAnotherTab = async (user: User, script: string) => {
      const result = await pressOn(await openPage(user), clipOf(script), 0);
      assert.equal(result.kind, "started", JSON.stringify(result));
    };
    const jobsOf = (user: User) => prisma.videoJob.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } });
    const creditsOf = async (user: User) => (await prisma.creditBalance.findUniqueOrThrow({ where: { userId: user.id } })).purchased;
    const asks = (result: Awaited<ReturnType<typeof pressOn>>, credits: number, name: string) => {
      assert.ok(result.kind === "costs_more", `${name}: ${JSON.stringify(result)}`);
      assert.equal(result.count.receipt.totalEstimatedCredits, credits, name);
    };
    const withMinutesLeft = (left: number) => makeAccount("paid", {
      credits: 50, user: { minutesUsed: 80 - left, usagePeriodStartedAt: new Date() },
    });

    // A clip of another tab takes the last minute.
    const one = await withMinutesLeft(1);
    const page = await openPage(one);
    assert.equal(createReceipt({ data: page.data, tile: page.data.tiles[0], script: "คลิปที่หนึ่ง", adjust: {} }).receipt.totalEstimatedCredits, 0);
    await inAnotherTab(one, "คลิปของอีกแท็บ");
    asks(await pressOn(page, clipOf("คลิปที่หนึ่ง"), 0), 2, "the last minute is gone");
    assert.deepEqual([(await jobsOf(one)).length, await creditsOf(one)], [1, 50], "nothing is started and nothing is paid without the question");
    assert.deepEqual([page.data.minutes.left, page.data.credits?.left, page.data.state], [0, 50, "ready"], "the page knows the numbers of now");
    const agreed = await pressOn(page, clipOf("คลิปที่หนึ่ง"), 2);
    assert.equal(agreed.kind, "started", JSON.stringify(agreed));
    assert.deepEqual([(await jobsOf(one)).length, await creditsOf(one)], [2, 48]);

    // Three clips are running. The person waits, as the page says, and meanwhile the last minute goes.
    const two = await withMinutesLeft(4);
    const waiting = await openPage(two);
    for (const script of ["หนึ่ง", "สอง", "สาม"]) await inAnotherTab(two, script);
    const full = await pressOn(waiting, clipOf("คลิปที่รอ"), 0);
    assert.ok(full.kind === "refused" && full.refusal.error === "too_many_jobs", JSON.stringify(full));
    const { sent } = waiting.attempt;
    assert.ok(sent && sent.credits === 0, "what was agreed to is kept with the request");
    await prisma.videoJob.updateMany({ where: { userId: two.id }, data: { status: "done" } });
    await inAnotherTab(two, "สี่");
    asks(await pressOn(waiting, clipOf("คลิปที่รอ"), sent.credits), 2, "the same request again");
    assert.deepEqual([(await jobsOf(two)).length, await creditsOf(two)], [4, 50]);
    const resent = await pressOn(waiting, clipOf("คลิปที่รอ"), 2);
    assert.ok(resent.kind === "started", JSON.stringify(resent));
    const job = (await jobsOf(two)).at(-1)!;
    assert.deepEqual([job.id, job.projectId, job.idempotencyKey], [resent.jobId, sent.projectId, createJobKey(waiting.attempt.id)], "the same body with the same key");
    assert.deepEqual([(await jobsOf(two)).length, await creditsOf(two)], [5, 48]);

    // Agreed to once: the same request is not asked about again.
    const three = await withMinutesLeft(3);
    for (const script of ["หนึ่ง", "สอง", "สาม"]) await inAnotherTab(three, script);
    const paying = await openPage(three);
    assert.equal((await pressOn(paying, clipOf("จ่ายด้วยเครดิต"), 2)).kind, "refused");
    assert.equal(paying.attempt.sent?.credits, 2);
    await prisma.videoJob.updateMany({ where: { userId: three.id }, data: { status: "done" } });
    assert.equal((await pressOn(paying, clipOf("จ่ายด้วยเครดิต"), paying.attempt.sent!.credits)).kind, "started");
    assert.equal(await creditsOf(three), 48);

    // Request 1 was refused for now, request 2 did start and its answer was lost: the page finds project 2.
    const four = await withMinutesLeft(40);
    for (const script of ["หนึ่ง", "สอง", "สาม"]) await inAnotherTab(four, script);
    const lost = await openPage(four);
    assert.equal((await pressOn(lost, clipOf("คำแรก"), 0)).kind, "refused");
    const firstProject = lost.attempt.sent!.projectId;
    await prisma.videoJob.updateMany({ where: { userId: four.id }, data: { status: "done" } });
    state.loseJobAnswer = true;
    assert.equal((await pressOn(lost, clipOf("คำที่สอง"), 0)).kind, "refused");
    const clip = await startedClip(lost.attempt);
    const started = (await jobsOf(four)).at(-1)!;
    assert.notEqual(started.projectId, firstProject);
    assert.ok(clip?.kind === "started", JSON.stringify(clip));
    assert.deepEqual([clip.jobId, clip.projectId, clip.request], [started.id, started.projectId, JSON.stringify(clipOf("คำที่สอง"))]);
    say("PASS every press counts with the numbers of now: no credits without the question, and not asked twice");
  }

  // -- 8e. Left during a press, come back, pressed again: the page after it has the key from the press on ---
  {
    const { newAttempt, startClip } = await import("../src/components/create/start-clip");
    const words = (script: string): ClipRequest => ({ tileId: "unboxing", script, scriptFromAi: false, voice: null, adjust: {} });
    const mine = words("คำของฉัน\nประโยคที่สอง");
    for (const [path, where] of [["/api/create-page/prepare", "before its project is made"], ["/api/videos/jobs", "before its job is asked for"], [null, "before its answer is read"]] as const) {
      for (const next of [mine, words("เรื่องถัดไป\nประโยคที่สอง")]) {
        const name = `${where}, ${next === mine ? "the same" : "other"} words`;
        const user = await makeAccount("paid");
        const { body: data } = await getPage(user);
        let stored: string | null = null;
        const pressOn = (attempt: Attempt, request: ClipRequest, keep: (now: Attempt) => void) => {
          state.actingUserId = user.id;
          return startClip({ attempt, accountId: user.id, request, data, agreed: { minutes: 1, credits: 0 }, keep, learn: () => {} });
        };
        let second: Awaited<ReturnType<typeof pressOn>> | null = null;
        const pressAgain = async () => {
          assert.ok(stored, `${name}: the attempt is kept from the press on`);
          const attempt = JSON.parse(stored) as Attempt;
          assert.equal(attempt.unanswered, true, name);
          second = await pressOn(attempt, next, () => {});
        };
        state.before = path && { path, run: pressAgain };
        const first = await pressOn(newAttempt(), mine, (now) => { stored ??= JSON.stringify(now); });
        if (!path) await pressAgain();
        const jobs = await prisma.videoJob.findMany({ where: { userId: user.id } });
        assert.equal(jobs.length, 1, `${name}: one clip`);
        const winner = path ? next : mine;
        const project = await prisma.editorProject.findUniqueOrThrow({ where: { id: jobs[0].projectId! } });
        assert.deepEqual(
          [JSON.parse(jobs[0].inputJson).script, (JSON.parse(project.draftJson ?? "null") as Draft).script], [winner.script, winner.script], name,
        );
        for (const result of [first, second as typeof first | null]) {
          assert.ok(result?.kind === "started", `${name}: ${JSON.stringify(result)}`);
          assert.deepEqual([result.jobId, result.projectId], [jobs[0].id, jobs[0].projectId], `${name}: both pages open it`);
        }
        assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).minutesUsed, 1, `${name}: paid once`);
      }
    }
    say("PASS left during a press and pressed again: one key, one clip, paid once");
  }

  // -- 9. The count of applied styles --------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const session = randomUUID();
    const events = () => prisma.telemetryEvent.findMany({ where: { userId: user.id } });
    const request = requestOf("unboxing", { telemetrySession: session });
    const { projectId } = await prepared(user, request);
    const [event, ...more] = await events();
    assert.deepEqual(
      [more.length, event.name, event.source, event.sessionId, event.status, event.dedupeKey, JSON.parse(event.properties ?? "{}")],
      [0, "style_applied", "server", session, "done", `style_apply:${projectId}`, { slug: "clip-tiktok-affiliate-unboxing" }],
      "as the public apply button writes it",
    );
    await prepared(user, request);
    await prepared(user, requestOf("news", { projectId, telemetrySession: session }));
    assert.equal((await events()).length, 1, "filling the project again writes nothing new");
    for (const telemetrySession of [undefined, null, 7, "", "not a session", `${session}; drop`, ["x"]]) {
      await prepared(user, requestOf("news", { telemetrySession }));
    }
    assert.equal((await events()).length, 1, "without a well-formed session nothing is written");
    const quiet = await prepared(user, requestOf("news"));
    await prepared(user, requestOf("news", { projectId: quiet.projectId, telemetrySession: session }));
    assert.equal((await events()).length, 1, "and not later, when that project is filled again");

    // How long a session may be, for both doors to this event: here and the public apply button.
    const { POST: applyStyle } = await import("../src/app/api/style-community/apply/route");
    const doors: [string, (telemetrySession: string) => Promise<number>][] = [
      ["prepare", async (telemetrySession) => (await postPrepare(user, requestOf("news", { telemetrySession }))).status],
      ["the apply button", async (telemetrySession) => {
        state.actingUserId = user.id;
        return (await applyStyle(new Request("http://localhost/api/style-community/apply", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug: "clip-news-fast", telemetrySession }),
        }))).status;
      }],
    ];
    for (const [door, send] of doors) {
      const sessionOf = (length: number) => `sess_${"a".repeat(length - 7)}_b`;
      const before = (await events()).length;
      assert.equal(await send(sessionOf(120)), 200, door);
      assert.equal((await events()).length, before + 1, `${door}: 120 characters are counted`);
      for (const length of [121, 100_000]) {
        assert.equal(await send(sessionOf(length)), 200, `${door}: the person is not stopped`);
        assert.equal((await events()).length, before + 1, `${door}: a session of ${length} characters is not stored`);
      }
    }
    say("PASS style_applied: once per project, only for a new one, and never with an endless session");
  }

  // -- 10. For the old editor: with or without words, and for an own clip --------------------------
  {
    const user = await makeAccount("paid");
    const empty = await prepared(user, requestOf("unboxing", { script: "", target: "editor" }));
    assert.deepEqual([empty.draft.script, empty.draft.mode], ["", "script"], "the sample script of the style does not come in");
    assert.deepEqual([empty.draft.headlineHook?.headline, empty.draft.headlineHook?.headlineFromScript], ["", true], "and the headline is not from it");
    assert.equal(empty.draft.headlineHook?.durationMs, 3_000, "an empty script keeps the clip style's opening beat");
    assert.ok(empty.draft.projectTitle && empty.draft.projectTitle !== SECRET, "without words it keeps the name of the style");
    const upload = await prepared(user, requestOf("ayutthaya", { script: SECRET, target: "upload" }));
    assert.deepEqual([upload.draft.projectTitle, upload.draft.headlineHook?.durationMs], [EDITOR_DEFAULT_DRAFT.projectTitle, 3_000], "the upload keeps the style timing without copying the sample's name");
    assert.deepEqual([upload.draft.mode, upload.draft.script, upload.draft.targetClipCount, upload.draft.createTile], ["upload", SECRET, 0, "ayutthaya"], "an own clip has no number to count yet");
    const emptyUpload = await prepared(user, requestOf("doodle", { script: "", target: "upload", adjust: { pictures: "stock", pictureCount: 6 } }));
    assert.deepEqual([emptyUpload.draft.mode, emptyUpload.draft.script, emptyUpload.draft.targetClipCount], ["upload", "", 6]);

    const trial = await makeAccount("trial");
    const before = await everything();
    const { status, body } = await postPrepare(trial, requestOf("unboxing", { target: "upload" }));
    assert.deepEqual([status, body.error, body.message], [400, "first_clip_script_required", "คลิปแรกเริ่มจากสคริปต์ก่อน คลิปต่อไปใช้คลิปของคุณได้"]);
    assert.equal(await everything(), before);
    say("PASS for the old editor: an empty script stays empty, an own clip opens in upload mode");
  }

  // -- 11. "แบบล่าสุดของฉัน" ------------------------------------------------------------------------
  {
    const finished = async (user: User, draft: Record<string, unknown>, more: Record<string, unknown> = {}) => prisma.editorProject.create({
      data: { userId: user.id, title: "คลิปเดิม", status: "post", draftJson: JSON.stringify({ ...EDITOR_DEFAULT_DRAFT, script: SECRET, ...draft }), ...more } as never,
    });
    const last = (more: Record<string, unknown> = {}) => requestOf("last", { script: "คลิปใหม่ของฉัน\nบรรทัดสอง", ...more });

    const nobody = await makeAccount("paid");
    const missing = await postPrepare(nobody, last());
    assert.deepEqual([missing.status, missing.body.error], [404, "last_clip_missing"]);
    await finished(await makeAccount("paid"), {});
    assert.equal((await postPrepare(nobody, last())).status, 404, "a clip of someone else is not used");

    // Its style is still open: the style again, with the person's own choices over it.
    const user = await makeAccount("paid");
    const applied = await prepared(user, requestOf("unboxing"));
    await prisma.userMusic.create({ data: { userId: user.id, title: "own", filename: "own-last.mp3" } });
    const source = {
      ...applied.draft, script: SECRET, geminiVoiceName: "Leda", ttsSpeed: 0.9, brollTransition: "cut", targetClipCount: 6, mixPreset: "full",
      autoMixProviders: ["video", "kie-ai"], musicTrack: "own-last.mp3", musicTrackKind: "user", bgmVolume: 0.3, brandSubtitleDefault: SUBTITLE,
      headlineHook: { ...applied.draft.headlineHook, headline: "พาดหัวเดิม", subheadline: "รองเดิม", preset: "banner", fontSize: 88 },
    };
    await prisma.editorProject.update({ where: { id: applied.projectId }, data: { status: "post", draftJson: JSON.stringify(source) } });
    const { page, project, input, shown } = await press(user, "last", LONG_SCRIPT);
    assert.equal(page.selectedId, "last");
    const { draft } = project;
    assert.deepEqual(
      [draft.geminiVoiceName, draft.ttsSpeed, draft.brollTransition, draft.targetClipCount, draft.brollSource, draft.mixPreset, draft.autoMixProviders, draft.bgmVolume],
      ["Leda", 0.9, "cut", 6, "automix", "full", ["video", "kie-ai"], 0.3],
    );
    assert.deepEqual([draft.musicTrack, draft.musicTrackKind, input.bgmFile], ["own-last.mp3", "user", "/api/music/own-last.mp3"]);
    assert.deepEqual((draft.brandSubtitleDefault as typeof SUBTITLE).accentColor, "#12AB34");
    assert.deepEqual(looksOf(draft), [1, 1], "captions saved before looks were numbered are drawn as then, and the title with them");
    assert.deepEqual(
      [draft.headlineHook?.headline, draft.headlineHook?.preset, (draft.headlineHook as { fontSize?: number })?.fontSize, "subheadline" in (draft.headlineHook ?? {})],
      [scriptHeadline(LONG_SCRIPT).headline, "banner", 88, false],
      "the look of its headline with the new words",
    );
    assert.deepEqual([draft.createTile, draft.script], ["last", LONG_SCRIPT]);
    await prisma.editorProject.update({
      where: { id: applied.projectId }, data: { draftJson: JSON.stringify({ ...source, brandSubtitleDefault: { ...SUBTITLE, look: 2, numberPoints: false } }) },
    });
    const { draft: current } = await prepared(user, last());
    assert.deepEqual([looksOf(current), (current.brandSubtitleDefault as { numberPoints?: boolean }).numberPoints], [[2, 2], false], "as chosen today, with its numbers off");
    const typed = {
      ...source.headlineHook, look: 2, leadText: "", typed: true, durationMs: 3_000, timeChosen: true, leaveAtMs: 2_000, shade: true, paperInk: "#7A3E00", accent: "#F59E0B",
    };
    await prisma.editorProject.update({
      where: { id: applied.projectId }, data: { draftJson: JSON.stringify({ ...source, brandSubtitleDefault: { ...SUBTITLE, look: 2 }, headlineHook: typed }) },
    });
    const automatic = (await prepared(user, last())).draft.headlineHook as Partial<HeadlineHookConfig>;
    assert.deepEqual(
      [automatic.preset, automatic.durationMs, automatic.timeChosen, automatic.typed, automatic.leaveAtMs, automatic.shade, automatic.paperInk, automatic.accent],
      ["banner", 3_000, true, undefined, undefined, undefined, undefined, undefined],
      "the style and the time somebody chose; the new words are automatic and get their own place and ink",
    );
    await prisma.editorProject.update({ where: { id: applied.projectId }, data: { draftJson: JSON.stringify(source) } });
    assert.equal(input.maxAiImages, shown.aiImages);
    const row = await prisma.editorProject.findUniqueOrThrow({ where: { id: project.projectId } });
    assert.equal(row.appliedStyleSlug, "clip-tiktok-affiliate-unboxing", "the style is on the new project too");
    assert.ok(!JSON.stringify(row).includes(SECRET), "no word of the old clip");
    assert.equal(await prisma.telemetryEvent.count({ where: { userId: user.id } }), 0);
    await prepared(user, last({ telemetrySession: randomUUID() }));
    assert.equal(await prisma.telemetryEvent.count({ where: { userId: user.id } }), 0, "the last look is not counted as a style");
    // What the person changes now goes over the last clip.
    const { draft: adjusted } = await prepared(user, last({
      voice: "account", adjust: { pictures: "stock", pictureCount: 4, music: null, voiceSpeed: 1.1, transition: "dissolve" },
    }));
    assert.deepEqual(
      [adjusted.geminiVoiceName, adjusted.brollSource, adjusted.targetClipCount, adjusted.musicTrack, adjusted.ttsSpeed, adjusted.brollTransition],
      ["Aoede", "stock", 4, null, 1.1, "dissolve"],
    );

    // Subtitles: edits that were not exported yet, else those of the export.
    const exporter = await makeAccount("paid");
    const exported = await finished(exporter, { brandSubtitleDefault: SUBTITLE }, { status: "exported" });
    const exportJob = await prisma.videoJob.create({
      data: {
        userId: exporter.id, projectId: exported.id, type: "export", status: "done", inputJson: "{}",
        outputJson: JSON.stringify({ editSnapshot: { subtitleConfig: { ...SUBTITLE, fontSize: 64 }, cardLen: "3" } }),
      },
    });
    await prisma.editorProject.update({ where: { id: exported.id }, data: { activeExportJobId: exportJob.id } });
    const size = async () => ((await prepared(exporter, last())).draft.brandSubtitleDefault as { fontSize?: number })?.fontSize;
    assert.equal(await size(), 64, "as exported");
    await prisma.videoJob.update({ where: { id: exportJob.id }, data: { userId: nobody.id } });
    assert.equal(await size(), 51, "an export of someone else is not read");
    const pending = {
      version: 1, rootJobId: "root", baseJobId: "base", captions: [{ text: "ก", startMs: 0, endMs: 900 }], originalCaptions: [{ text: "ก", startMs: 0, endMs: 900 }],
      cardLen: "3", subtitleConfig: { ...SUBTITLE, fontSize: 70 }, captionOverrides: {}, tailHoldMs: 0, windowEdits: [], webOnly: true,
    };
    const { parsePendingEditDraft } = await import("../src/lib/mcp/pending-edit-draft");
    assert.ok(parsePendingEditDraft(JSON.stringify(pending)), "a real edit");
    await prisma.editorProject.update({ where: { id: exported.id }, data: { pendingEditJson: JSON.stringify(pending) } });
    assert.equal(await size(), 70, "as edited after that");

    // A style outside the fixed list stays shut for a trial, also behind the last look.
    const trial = await makeAccount("trial", { imagesLeft: 8, credits: 0 });
    for (const [slug, opens] of [["clip-thai-history", false], ["clip-comic-story", true]] as const) {
      await finished(trial, { brollSource: "kie-image", mixPreset: "full_ai" }, { appliedStyleSlug: slug, appliedStyleSnapshotJson: "{}" });
      const { row: made } = await (async () => {
        const result = await press(trial, "last", LONG_SCRIPT);
        assert.equal(result.input.targetClipCount, result.shown.aiImages);
        assert.ok(result.shown.aiImages > 0 && result.shown.aiImages <= 8);
        return { row: await prisma.editorProject.findUniqueOrThrow({ where: { id: result.project.projectId } }) };
      })();
      assert.equal(made.appliedStyleSlug, opens ? slug : null, slug);
    }
    const paidWithSame = await makeAccount("paid");
    await finished(paidWithSame, {}, { appliedStyleSlug: "clip-thai-history", appliedStyleSnapshotJson: "{}" });
    const open = await prepared(paidWithSame, last());
    assert.equal((await prisma.editorProject.findUniqueOrThrow({ where: { id: open.projectId } })).appliedStyleSlug, "clip-thai-history", "a paid account may use it");
    // A style with a presenter is not opened again: Create makes no such clip.
    await finished(paidWithSame, {}, { appliedStyleSlug: "clip-avatar-expert-bento", appliedStyleSnapshotJson: "{}" });
    const plain = await prepared(paidWithSame, last());
    assert.deepEqual([plain.draft.useAvatar, plain.draft.mode], [false, "script"]);

    // AI pictures are gone: stock footage, and it is said. Not when the person chose pictures themselves.
    const notice = ["แบบเดิมใช้ภาพ AI ตอนนี้ใช้ภาพสต็อกแทน"];
    for (const [kind, options, brollSource] of [["free", {}, "kie-image"], ["trial", { imagesLeft: 2 }, "automix"]] as const) {
      const without = await makeAccount(kind, { ...options, credits: 0 });
      await finished(without, { brollSource, mixPreset: "recommended" });
      const result = await press(without, "last", LONG_SCRIPT);
      assert.deepEqual([result.project.notices, result.project.draft.brollSource, result.shown.aiImages], [notice, "stock", 0], kind);
      const { notices } = await prepared(without, last({ adjust: { pictures: "stock" } }));
      assert.deepEqual(notices, []);
      const refusedAi = await postPrepare(without, last({ adjust: { pictures: "ai" } }));
      assert.equal(refusedAi.status, 403);
    }
    const drawn = await makeAccount("free");
    await finished(drawn, { motionThemeId: "doodle-explainer", brollSource: "kie-image", targetClipCount: 5 });
    const drawnAgain = await press(drawn, "last", LONG_SCRIPT);
    assert.deepEqual([drawnAgain.project.notices, drawnAgain.project.draft.motionThemeId, drawnAgain.input.motionThemeId, drawnAgain.shown.aiImages], [[], "doodle-explainer", "doodle-explainer", 0]);

    // The logo of that clip is not copied. That is said, unless the brand's own logo comes with the style.
    const noLogo = "โลโก้เดิมไม่ได้ถูกคัดลอก กรุณาเลือกโลโก้ที่ใช้งานได้ในบัญชีนี้";
    const logoOverlay = { assetId: "old-logo", enabled: true, position: "top-right", sizePct: 18, opacity: 0.9 };
    const withStyle = { appliedStyleSlug: "clip-tiktok-affiliate-unboxing", appliedStyleSnapshotJson: "{}" };
    const marked = await makeAccount("paid");
    const logoOf = async (more: Record<string, unknown> = {}) => {
      const { draft: made, notices } = await prepared(marked, last(more));
      return [(made.logoOverlay as { assetId?: string } | undefined)?.assetId, notices];
    };
    await finished(marked, {});
    assert.deepEqual(await logoOf(), [undefined, []], "it had no logo");
    await finished(marked, { logoOverlay });
    assert.deepEqual(await logoOf(), [undefined, [noLogo]], "without a style");
    await finished(marked, { logoOverlay }, withStyle);
    assert.deepEqual(await logoOf(), [undefined, [noLogo]], "the style is applied again, the brand has no logo");
    writeFileSync(join(process.env.BRAND_ASSET_ROOT!, "brand-logo.webp"), "logo");
    await prisma.brandAsset.create({
      data: { id: "brand-logo", userId: marked.id, storageKey: "brand-logo.webp", originalName: "logo.png", mimeType: "image/webp", sizeBytes: 12, width: 120, height: 80 },
    });
    await prisma.brandPreference.create({ data: { userId: marked.id, defaultAssetId: "brand-logo" } });
    assert.deepEqual(await logoOf(), ["brand-logo", []], "the logo of the brand comes with the style");
    const both = await makeAccount("free", { credits: 0 });
    await finished(both, { logoOverlay, brollSource: "kie-image" });
    assert.deepEqual((await prepared(both, last())).notices.sort(), [notice[0], noLogo].sort());
    assert.deepEqual((await prepared(both, last({ adjust: { pictures: "stock" } }))).notices, [noLogo], "chosen pictures take back only what was said about pictures");

    // The number of AI pictures belongs to the script it was counted for, and a trial cuts it to what is left.
    // The next clip counts again: on stock footage, after an upgrade, and also from the clip on stock.
    const grower = await makeAccount("trial", { imagesLeft: 8, credits: 0 });
    const finish = async (projectId: string) => {
      await prisma.editorProject.update({ where: { id: projectId }, data: { status: "post" } });
      await prisma.videoJob.updateMany({ where: { projectId }, data: { status: "done" } });
    };
    const cut = await press(grower, "ayutthaya", LONG_SCRIPT);
    assert.deepEqual([cut.project.draft.targetClipCount, cut.input.targetClipCount], [8, 8], "cut by the trial");
    await finish(cut.project.projectId);
    await prisma.conversionTrialAiImageAllowance.updateMany({ where: { userId: grower.id }, data: { usedImages: 8 } });
    const onStock = await press(grower, "last", LONG_SCRIPT);
    assert.deepEqual(
      [onStock.page.selectedId, onStock.tile.pictures.source, onStock.tile.pictureCount, onStock.project.draft.targetClipCount],
      ["last", "stock", null, 0],
      "none left: stock footage, by the voice",
    );
    const day = 86_400_000;
    const upgraded = await prisma.user.update({
      where: { id: grower.id },
      data: {
        stripeSubscriptionId: `sub_${grower.id}`, subStatus: "active", planExpiresAt: new Date(Date.now() + 30 * day), trialEndedAt: new Date(), minutesLimit: 80,
        payments: { create: { stripeSessionId: `cs_${grower.id}`, plan: "PRO", amount: 59_900, status: "PAID", periodDays: 30, paidAt: new Date() } },
      },
    });
    await prisma.creditBalance.update({ where: { userId: grower.id }, data: { purchased: 200 } });
    const paidFromStart = await press(await makeAccount("paid", { credits: 200 }), "ayutthaya", LONG_SCRIPT);
    const afterUpgrade = await press(upgraded, "last", LONG_SCRIPT);
    assert.deepEqual([afterUpgrade.page.aiImages, afterUpgrade.tile.pictures.source, afterUpgrade.tile.pictureCount], [{ paidBy: "credits" }, "kie-image", null]);
    assert.ok(paidFromStart.shown.aiImages > 8);
    assert.deepEqual(
      [afterUpgrade.shown.aiImages, afterUpgrade.input.targetClipCount],
      [paidFromStart.shown.aiImages, paidFromStart.shown.aiImages],
      "as many as the example gives an account that always paid",
    );
    await finish(onStock.project.projectId);
    const { tiles: [fromStock] } = (await getPage(upgraded)).body;
    assert.deepEqual([fromStock.id, fromStock.pictures.source, fromStock.pictureCount], ["last", "stock", null], "the 8 is not in the clip on stock either");

    // The same by way of the old button "สร้างคลิปตอนต่อไป": its clip is on stock footage and has no mark of Create.
    const { POST: followUp } = await import("../src/app/api/editor-projects/[id]/follow-up/route");
    for (const imagesLeft of [8, 3]) {
      const owner = await makeAccount("trial", { imagesLeft, credits: 0 });
      const fromCreate = await press(owner, "ayutthaya", LONG_SCRIPT);
      assert.equal(fromCreate.project.draft.targetClipCount, imagesLeft, "cut by the trial");
      await finish(fromCreate.project.projectId);
      const oldButton = async (sourceId: string) => {
        const { id } = await prisma.videoJob.create({ data: { userId: owner.id, projectId: sourceId, type: "export", status: "done", inputJson: "{}", outputJson: "{}" } });
        await prisma.editorProject.update({ where: { id: sourceId }, data: { status: "exported", activeExportJobId: id } });
        state.actingUserId = owner.id;
        const response = await followUp(new Request("http://localhost"), { params: Promise.resolve({ id: sourceId }) });
        assert.equal(response.status, 201);
        const { projectId } = await response.json() as { projectId: string };
        return { projectId, draft: await storedDraft(projectId) };
      };
      const next = await oldButton(fromCreate.project.projectId);
      assert.deepEqual([next.draft.brollSource, next.draft.targetClipCount, next.draft.createTile], ["stock", 0, undefined], `${imagesLeft} left: the old button takes no number over`);
      await finish(next.projectId);
      const again = await press(owner, "last", LONG_SCRIPT);
      assert.deepEqual([again.tile.pictures.source, again.tile.pictureCount, again.project.draft.targetClipCount], ["stock", null, 0], `${imagesLeft} left: nor does the last look after it`);
      // A clip that Create did not make keeps its number, as today.
      const { createTile, ...without } = fromCreate.project.draft;
      assert.equal(createTile, "ayutthaya");
      const byHand = await oldButton((await finished(owner, without)).id);
      assert.equal(byHand.draft.targetClipCount, imagesLeft, "chosen in the editor");
    }

    // Hero Voice is kept while the account may use it, else the normal voice of the account.
    const heroVoice = await makeAccount("team", { user: { ttsProvider: "gemini", geminiVoiceName: "Puck" } });
    await finished(heroVoice, { voiceEngine: "omnivoice", omniVoiceId: "voice_07" });
    const fallback = await prepared(heroVoice, last());
    assert.deepEqual([fallback.draft.voiceEngine, fallback.draft.geminiVoiceName], ["gemini", "Puck"]);
    Object.assign(process.env, { OMNIVOICE_ENABLED: "1", OMNIVOICE_ALLOWED_USER_IDS: heroVoice.id });
    const kept = await prepared(heroVoice, last());
    assert.deepEqual([kept.draft.voiceEngine, kept.draft.omniVoiceId], ["omnivoice", "voice_07"]);
    delete process.env.OMNIVOICE_ENABLED;

    // Its music: "none" stays none, a change made after the clip counts, a deleted track is replaced by mood.
    const listener = await makeAccount("paid");
    const musicOf = async (more: Record<string, unknown>) => {
      await finished(listener, more);
      const { draft: made } = await prepared(listener, last());
      return [made.musicTrack, made.musicTrackKind];
    };
    assert.deepEqual(await musicOf({ musicTrack: null }), [null, "system"]);
    assert.deepEqual(await musicOf({ musicTrack: "calm.mp3" }), ["calm.mp3", "system"]);
    assert.deepEqual(await musicOf({ musicTrack: "calm.mp3", backgroundMusic: { track: "/music/epic.mp3", volume: 0.2 } }), ["epic.mp3", "system"]);
    assert.deepEqual(await musicOf({ musicTrack: "calm.mp3", backgroundMusic: { track: null, volume: 0.2 } }), [null, "system"]);
    assert.deepEqual(await musicOf({ musicTrack: "own-last.mp3", musicTrackKind: "user", musicMoodDefault: "upbeat" }), ["upbeat.mp3", "system"], "a track of someone else");
    assert.deepEqual(await musicOf({ musicTrack: "gone.mp3" }), ["", "system"], "nothing is known about it");

    // A headline that was switched off stays off.
    const quiet = await makeAccount("paid");
    await finished(quiet, { headlineHook: { enabled: false, headline: "พาดหัวเดิม", preset: "clean" } });
    const off = await prepared(quiet, last());
    assert.deepEqual([off.draft.headlineHook?.enabled, off.draft.headlineHook?.headline], [false, "คลิปใหม่ของฉัน"]);
    assert.equal(off.draft.projectTitle, "คลิปใหม่ของฉัน", "not the name of the last clip");
    // Its time: shorter on a short clip, never longer than the person had it.
    const timed = await makeAccount("paid");
    for (const [had, script, gets] of [[10_000, "คลิปใหม่ของฉัน", 3_000], [3_500, LONG_SCRIPT, 3_500], [15_000, LONG_SCRIPT, 15_000]] as const) {
      await finished(timed, { headlineHook: { enabled: true, headline: "พาดหัวเดิม", durationMs: had } }, { lastOpenedAt: new Date() });
      assert.equal((await prepared(timed, last({ script }))).draft.headlineHook?.durationMs, gets, `${had} ms before`);
    }
    const offEmpty = await prepared(quiet, last({ script: "", target: "editor" }));
    assert.deepEqual([offEmpty.draft.headlineHook?.enabled, offEmpty.draft.headlineHook?.headlineFromScript], [false, undefined]);
    say("PASS the last look: style, own choices, voice, music, subtitles, headline, and what is no longer there");
  }

  // -- 11b. Every choice of every row of the sheets, to a started clip ------------------------------
  {
    const { GEMINI_VOICES } = await import("../src/lib/gemini-voices");
    const { CREATE_PICTURE_CHOICES, CREATE_PICTURE_COUNTS, CREATE_TRANSITION_CHOICES } = await import("../src/lib/create-page");
    const script = CREATE_EXAMPLES.unboxing.script;
    const clip = async (kind: AccountKind, options: AccountOptions, adjust: CreateAdjust, more: Record<string, unknown> = {}) =>
      press(await makeAccount(kind, options), "unboxing", script, adjust, more);
    let clips = 0;
    const stockSource = { stock: "stock", mix: "auto-mix", ai: "kie-image" } as const;
    for (const [kind, options] of [["paid", {}], ["trial", { imagesLeft: 8, credits: 0 }]] as [AccountKind, AccountOptions][]) {
      const plain = await clip(kind, options, {});
      assert.deepEqual([plain.body.stockSource, plain.body.ttsSpeed ?? 1, plain.body.geminiVoiceName], ["auto-mix", plain.tile.voiceSpeed, "Aoede"], kind);
      for (const pictures of CREATE_PICTURE_CHOICES) {
        const { body, input, shown } = await clip(kind, options, { pictures });
        assert.equal(body.stockSource, stockSource[pictures], `${kind}: ${pictures}`);
        assert.equal((pictures === "ai" ? input.targetClipCount : pictures === "mix" ? input.maxAiImages : 0) ?? 0, shown.aiImages, `${kind}: ${pictures}, AI pictures`);
        clips += 1;
      }
      // With AI pictures only, a trial is offered no more than it has left.
      for (const pictureCount of CREATE_PICTURE_COUNTS.filter((count) => kind === "paid" || count <= 8)) {
        const { body, input, shown } = await clip(kind, options, { pictures: "ai", pictureCount });
        assert.deepEqual([body.targetClipCount, input.targetClipCount, shown.aiImages], [pictureCount, pictureCount, pictureCount], `${kind}: ${pictureCount} pictures`);
        const stock = await clip(kind, options, { pictures: "stock", pictureCount });
        assert.deepEqual([stock.body.targetClipCount, stock.input.targetClipCount], [pictureCount, pictureCount], `${kind}: ${pictureCount} stock pictures`);
        clips += 2;
      }
      for (const voiceSpeed of [0.9, 1, 1.1, 1.2]) {
        const { body, input } = await clip(kind, options, { voiceSpeed });
        assert.deepEqual([body.ttsSpeed ?? 1, input.ttsSpeed ?? 1], [voiceSpeed, voiceSpeed], `${kind}: speed ${voiceSpeed}`);
        clips += 1;
      }
      for (const transition of CREATE_TRANSITION_CHOICES) {
        const { body, input } = await clip(kind, options, { transition });
        assert.deepEqual([body.brollTransition, input.brollTransition], [transition, transition], `${kind}: ${transition}`);
        clips += 1;
      }
      const owner = await makeAccount(kind, options);
      const own = `mine-${kind}.mp3`;
      await prisma.userMusic.create({ data: { userId: owner.id, title: "mine", filename: own } });
      for (const [music, file] of [
        [null, undefined],
        [{ kind: "system", filename: "calm.mp3" }, "/music/calm.mp3"],
        [{ kind: "system", filename: "epic.mp3" }, "/music/epic.mp3"],
        [{ kind: "user", filename: own }, `/api/music/${own}`],
      ] as const) {
        const user = music?.kind === "user" ? owner : await makeAccount(kind, options);
        const { body, input } = await press(user, "unboxing", script, { music });
        assert.deepEqual([body.bgmFile, input.bgmFile], [file, file], `${kind}: music ${JSON.stringify(music)}`);
        clips += 1;
      }
    }
    for (const { id } of GEMINI_VOICES) {
      const { body, input } = await clip("paid", {}, {}, { voice: id });
      assert.deepEqual([body.geminiVoiceName, input.geminiVoiceName], [id, id], id);
      clips += 1;
    }
    const account = await clip("paid", {}, {}, { voice: "account" });
    assert.equal(account.body.geminiVoiceName, "Aoede", "the account's voice");
    say(`PASS every choice of every row of the sheets: ${clips + 3} clips started with that choice in the job`);
  }

  // -- 12. When something breaks -------------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const transaction = prisma.$transaction;
    Object.defineProperty(prisma, "$transaction", {
      configurable: true, value: async () => { throw Object.assign(new Error(`Invalid create(): draftJson: "${SECRET}"`), { code: "P2099" }); },
    });
    const { status, body } = await postPrepare(user, requestOf("news", { script: SECRET }));
    Object.defineProperty(prisma, "$transaction", { configurable: true, value: transaction });
    assert.deepEqual([status, body], [500, { error: "internal_error" }]);
    assert.ok(logged.some((line) => line.includes("[api/create-page/prepare] failed") && line.includes("P2099")), "the log says what kind of error it was");
    const texts = [SECRET, "ประโยคแรกของคลิปนี้", "ประโยคที่ 1 เล่าเรื่อง", "คลิปใหม่ของฉัน"];
    for (const text of texts) {
      assert.ok(!logged.some((line) => line.includes(text)), "no script text in the log");
      assert.equal(await prisma.telemetryEvent.count({ where: { properties: { contains: text } } }), 0, "nor in an event");
    }
    say("PASS an error says what kind it was, and no script text is in the log or in an event");
  }

  await harness.close();
}

main().catch((error) => { process.stderr.write(`${error?.stack ?? error}\n`); process.exitCode = 1; });
