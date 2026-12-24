/**
 * What `GET /api/create-page` answers (redesign step 3, ADR 0072): the examples of each kind of account, the
 * state, the numbers for the cost line, the voice, the brand, and the project of `?from=`.
 * The real route on a throwaway database.
 * Run: npm run verify:create-page
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DAY_MS, startCreatePageHarness, TEAM_DOMAIN, type AccountKind, type AccountOptions } from "./create-page-harness";
import type { CreatePageData } from "../src/lib/create-page";

const SIX = ["unboxing", "ayutthaya", "first-100k", "rainy-chat", "chaophraya", "coffee-comic"];
const FOUR_AND_TWO_LOCKED = ["news", "doodle", "compare", "tips", "ayutthaya (locked)", "rainy-chat (locked)"];

async function main() {
  const harness = await startCreatePageHarness("create-page");
  const { prisma, state, makeAccount, getPage, postPrepare } = harness;
  const { createReceipt } = await import("../src/lib/create-page");
  const rows = (page: CreatePageData) => page.tiles.map((tile) => `${tile.id}${tile.locked ? " (locked)" : ""}`);
  async function pageOf(kind: AccountKind, options: AccountOptions = {}) {
    const user = await makeAccount(kind, options);
    const { status, body } = await getPage(user);
    assert.equal(status, 200, `${kind}: ${JSON.stringify(body)}`);
    return { user, page: body };
  }

  // -- 1. Who may ask ------------------------------------------------------------------------------
  {
    assert.equal((await getPage(null)).status, 401, "signed out");
    const suspended = await makeAccount("paid", { user: { suspended: true } });
    assert.equal((await getPage(suspended)).status, 403, "suspended");
    state.everyoneSeesNewLook = false;
    const customer = await makeAccount("paid");
    const refused = await getPage(customer);
    assert.deepEqual([refused.status, Object.keys(refused.body)], [404, ["error"]], "an account on the old look");
    assert.equal((await getPage(suspended)).status, 404, "a suspended account on the old look learns nothing");
    const team = await makeAccount("trial", { user: { email: `someone@${TEAM_DOMAIN}` } });
    assert.equal((await getPage(team)).status, 200, "the team sees the new look");
    process.env.STUDIO_NEW_LOOK = "off";
    assert.equal((await getPage(team)).status, 404, "not while it is switched off");
    process.env.STUDIO_NEW_LOOK = "team";
    state.everyoneSeesNewLook = true;
    console.log("PASS signed out 401, suspended 403, old look 404");
  }

  // -- 2. The tiles of each account ----------------------------------------------------------------
  {
    const table: [string, AccountKind, AccountOptions, string[], CreatePageData["aiImages"]][] = [
      ["paid", "paid", {}, SIX, { paidBy: "credits" }],
      ["paid without credits", "paid", { credits: 0 }, SIX, { paidBy: "credits" }],
      ["coupon grant", "grant", {}, SIX, { paidBy: "credits" }],
      ["team", "team", {}, SIX, { paidBy: "credits" }],
      ["trial, 8 left", "trial", { imagesLeft: 8 }, SIX, { paidBy: "trial", left: 8, limit: 8 }],
      ["trial, 3 left", "trial", { imagesLeft: 3 }, SIX, { paidBy: "trial", left: 3, limit: 8 }],
      ["trial, 2 left", "trial", { imagesLeft: 2 }, FOUR_AND_TWO_LOCKED, { paidBy: "trial", left: 0, limit: 8 }],
      ["trial, 0 left", "trial", { imagesLeft: 0 }, FOUR_AND_TWO_LOCKED, { paidBy: "trial", left: 0, limit: 8 }],
      ["free", "free", {}, FOUR_AND_TWO_LOCKED, { paidBy: "none" }],
      ["trial over", "ended", {}, FOUR_AND_TWO_LOCKED, { paidBy: "none" }],
      ["trial over, not swept yet", "ended, not swept yet", {}, FOUR_AND_TWO_LOCKED, { paidBy: "none" }],
    ];
    for (const [name, kind, options, expected, aiImages] of table) {
      const { page } = await pageOf(kind, options);
      assert.deepEqual(rows(page), expected, name);
      assert.deepEqual(page.aiImages, aiImages, name);
      assert.equal(page.selectedId, expected[0], `${name}: the first one is chosen`);
    }
    // A member of the team without a paid plan and without the image test list cannot make AI pictures in the
    // jobs route either, so it gets the examples that do work.
    const { page: plainTeam } = await pageOf("free", { user: { email: `plain@${TEAM_DOMAIN}` } });
    assert.deepEqual(rows(plainTeam), FOUR_AND_TWO_LOCKED, "team on Free, not in the image test list");
    process.env.BRAND_VISUAL_TEST_EMAILS = `tester@${TEAM_DOMAIN}`;
    const { page: imageTester } = await pageOf("free", { user: { email: `tester@${TEAM_DOMAIN}` } });
    assert.deepEqual([rows(imageTester), imageTester.aiImages], [SIX, { paidBy: "credits" }], "team on Free, in the image test list");
    delete process.env.BRAND_VISUAL_TEST_EMAILS;

    const { page: paid } = await pageOf("paid");
    const { page: free } = await pageOf("free");
    const pictures = Object.fromEntries([...paid.tiles, ...free.tiles].map((tile) => [tile.id, [tile.pictures.source, tile.pictureCount, tile.voiceSpeed]]));
    assert.deepEqual(pictures, {
      "unboxing": ["automix", null, 1.08], "ayutthaya": ["kie-image", null, 1], "first-100k": ["automix", null, 1], "rainy-chat": ["kie-image", null, 1],
      "chaophraya": ["kie-image", null, 0.94], "coffee-comic": ["kie-image", null, 1], "news": ["stock", null, 1.08], "doodle": ["drawn", null, 1],
      "compare": ["drawn", null, 1.08], "tips": ["stock", null, 1.08],
    }, "pictures and pace, read from the styles");
    for (const tile of [...paid.tiles, ...free.tiles]) {
      assert.equal(tile.kind, "example");
      assert.deepEqual(tile.media, {
        smallClip: `/create/${tile.id}/small.mp4`, bigClip: `/create/${tile.id}/big.mp4`,
        smallPicture: `/create/${tile.id}/small.jpg`, bigPicture: `/create/${tile.id}/big.jpg`,
      });
      assert.ok(tile.script.length > 10 && tile.name && tile.short);
    }
    console.log(`PASS the examples of ${table.length + 2} kinds of account`);
  }

  // -- 3. A style that is gone ---------------------------------------------------------------------
  {
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (...parts: unknown[]) => { warnings.push(parts.map(String).join(" ")); };
    const slug = "clip-tiktok-affiliate-unboxing";
    await prisma.styleCommunityItem.update({ where: { slug }, data: { status: "archived" } });
    const user = await makeAccount("paid");
    const hidden = await getPage(user);
    await getPage(user);
    await prisma.styleCommunityItem.update({ where: { slug }, data: { status: "published", recipeJson: "{}" } });
    const broken = await getPage(user);
    console.warn = warn;
    assert.deepEqual([hidden.status, rows(hidden.body), hidden.body.selectedId], [200, SIX.slice(1), "ayutthaya"], "unpublished");
    assert.deepEqual(rows(broken.body), SIX.slice(1), "unreadable");
    assert.equal(warnings.length, 1, "one warning, not one per visit");
    assert.ok(warnings[0].includes(slug) && !warnings[0].includes(user.id), "it names the style and no account");
    const { default: fixture } = await import("./fixtures/create-example-styles.json");
    const recipe = fixture.styles.find((style) => style.slug === slug)!.recipe;
    await prisma.styleCommunityItem.update({ where: { slug }, data: { recipeJson: JSON.stringify(recipe) } });
    assert.deepEqual(rows((await getPage(user)).body), SIX);
    console.log("PASS a missing style leaves its tile out, with one warning in the server log");
  }

  // -- 4. The state, with MINUTE_QUOTA on and off --------------------------------------------------
  {
    const used = (minutesUsed: number, usageCount = 0) => ({ minutesUsed, usageCount, usagePeriodStartedAt: new Date() });
    const cases: [string, AccountKind, AccountOptions, "on" | "off", CreatePageData["state"], unknown][] = [
      ["paid", "paid", {}, "on", "ready", [{ limit: 80, left: 80 }, null]],
      ["paid, all minutes used, credits left", "paid", { user: used(80) }, "on", "ready", [{ limit: 80, left: 0 }, null]],
      ["paid, all minutes used, one credit", "paid", { user: used(80), credits: 1 }, "on", "quota", [{ limit: 80, left: 0 }, null]],
      ["trial, half used", "trial", { user: used(7), credits: 0 }, "on", "ready", [{ limit: 15, left: 8 }, null]],
      ["trial, all used", "trial", { user: used(15), credits: 0 }, "on", "quota", [{ limit: 15, left: 0 }, null]],
      ["free", "free", { credits: 0 }, "on", "ready", [{ limit: 5, left: 5 }, null]],
      ["trial over", "ended", { credits: 0, user: used(2) }, "on", "ended", [{ limit: 5, left: 3 }, null]],
      ["trial over, all used", "ended", { credits: 0, user: used(5) }, "on", "quota", [{ limit: 5, left: 0 }, null]],
      ["free, more used than Free has", "free", { credits: 0, user: used(12) }, "on", "quota", [{ limit: 5, left: 0 }, null]],
      ["the same with credits", "free", { credits: 50, user: used(12) }, "on", "ready", [{ limit: 5, left: 0 }, null]],
      ["paid after a trial", "paid", { user: { trialEndedAt: new Date(Date.now() - DAY_MS) } }, "on", "ready", [{ limit: 80, left: 80 }, null]],
      ["grant after a trial", "grant", { user: { trialEndsAt: new Date(Date.now() - DAY_MS) } }, "on", "ready", [{ limit: 80, left: 80 }, null]],
      ["free, clips counted", "free", { credits: 0 }, "off", "ready", [{ limit: 5, left: 5 }, { limit: 2, left: 2 }]],
      ["free, no clips left", "free", { user: used(0, 2) }, "off", "quota", [{ limit: 5, left: 5 }, { limit: 2, left: 0 }]],
      ["trial over, one clip left", "ended", { credits: 0, user: used(1, 1) }, "off", "ended", [{ limit: 5, left: 4 }, { limit: 2, left: 1 }]],
      ["paid, clips counted", "paid", { user: used(0, 3) }, "off", "ready", [{ limit: 80, left: 80 }, { limit: 100, left: 97 }]],
    ];
    for (const [name, kind, options, minuteQuota, expected, numbers] of cases) {
      if (minuteQuota === "on") process.env.MINUTE_QUOTA = "1";
      else delete process.env.MINUTE_QUOTA;
      const { page } = await pageOf(kind, options);
      assert.deepEqual([page.state, [page.minutes, page.clips]], [expected, numbers], name);
      assert.equal(page.maxClipMinutes, kind === "free" || kind === "ended" ? 2 : 6, name);
    }
    process.env.MINUTE_QUOTA = "1";
    const { page: live } = await pageOf("paid", { credits: 55 });
    assert.deepEqual([live.credits, live.perImageCredits, live.minuteCreditRate], [{ left: 55, reserved: 0 }, 2, 2]);
    delete process.env.CREDITS_LIVE;
    const { page: notLive } = await pageOf("paid", { credits: 55, user: used(80) });
    assert.deepEqual([notLive.credits, notLive.state], [null, "quota"], "credits that are not live pay nothing");
    process.env.CREDITS_LIVE = "1";
    console.log(`PASS the state of ${cases.length + 2} accounts, with minutes counted and with clips counted`);
  }

  // -- 5. Voice, brand, writing help, own clip -----------------------------------------------------
  {
    const { page: plain } = await pageOf("paid");
    assert.deepEqual(plain.voice, { engine: "gemini", id: "Aoede", label: "Aoede เสียงผู้หญิง" });
    assert.equal(plain.brand, null);
    const { page: kore } = await pageOf("paid", { user: { ttsProvider: "gemini", geminiVoiceName: "Puck" } });
    assert.deepEqual(kore.voice, { engine: "gemini", id: "Puck", label: "Puck เสียงผู้ชาย" });
    const eleven = { ttsProvider: "elevenlabs", elevenlabsVoiceId: "own-voice", elevenlabsKey: "stored" };
    assert.deepEqual((await pageOf("paid", { user: eleven })).page.voice, { engine: "elevenlabs", id: "own-voice", label: "เสียง ElevenLabs ของฉัน" });
    assert.equal((await pageOf("free", { user: eleven })).page.voice.engine, "gemini", "ElevenLabs is not in Free");
    assert.equal((await pageOf("paid", { user: { ...eleven, elevenlabsKey: null } })).page.voice.engine, "gemini", "ElevenLabs without a key");
    assert.equal((await pageOf("paid", { user: { ...eleven, elevenlabsVoiceId: null } })).page.voice.engine, "gemini", "ElevenLabs without a voice");

    const { createBlankBrandProfileSeed } = await import("../src/lib/brand-profile-seed");
    const { brandProfilePayloadSchema, createBrandProfileFromPayload } = await import("../src/lib/brand-profile-library.server");
    const seed = createBlankBrandProfileSeed();
    const giveBrand = (userId: string, payload: object) => createBrandProfileFromPayload({
      userId, source: "manual", payload: brandProfilePayloadSchema.parse({ ...seed, name: "ร้านของฉัน", niche: "ของกิน", ...payload }),
    });
    const branded = await makeAccount("paid", { user: { geminiVoiceName: "Puck" } });
    await giveBrand(branded.id, { voice: { ...seed.voice, provider: "gemini", voiceId: "Kore", ttsSpeed: 1.1 } });
    const page = (await getPage(branded)).body;
    assert.deepEqual(page.voice, { engine: "gemini", id: "Kore", label: "เสียงแบรนด์ของฉัน" });
    assert.deepEqual(page.brand, { name: "ร้านของฉัน", logoUrl: null });
    assert.deepEqual(
      page.tiles.map((tile) => tile.voiceSpeed),
      [1.08, 1.1, 1.1, 1.1, 0.94, 1.1],
      "the pace of the example, else the speed of the brand voice",
    );
    const elevenBrand = await makeAccount("free");
    await giveBrand(elevenBrand.id, { voice: { ...seed.voice, provider: "elevenlabs", voiceId: "own-voice" } });
    assert.deepEqual((await getPage(elevenBrand)).body.voice, { engine: "gemini", id: "Aoede", label: "Aoede เสียงผู้หญิง" }, "a brand voice the account may not use");
    // The brand that a first clip makes by itself has no voice and is not the person's own.
    const { ensureFirstClipBrandRevision } = await import("../src/lib/first-clip-path.server");
    const automatic = await makeAccount("paid");
    await ensureFirstClipBrandRevision(automatic.id);
    const automaticPage = (await getPage(automatic)).body;
    assert.deepEqual([automaticPage.brand, automaticPage.voice.label], [null, "Aoede เสียงผู้หญิง"]);

    const help = async (kind: AccountKind, usage: Record<string, unknown>[] = []) => {
      const user = await makeAccount(kind);
      for (const [index, row] of usage.entries()) {
        await prisma.scriptGenerationUsage.create({ data: { userId: user.id, bucket: "trial", slot: index + 1, status: "succeeded", expiresAt: new Date(), ...row } as never });
      }
      return (await getPage(user)).body.scriptHelp;
    };
    assert.deepEqual(await help("paid"), { allowed: true, left: null, heroScript: true });
    assert.deepEqual(await help("trial"), { allowed: true, left: 3, heroScript: true });
    assert.deepEqual(await help("trial", [
      {}, { status: "failed" }, { status: "reserved", expiresAt: new Date(Date.now() - 1000) },
    ]), { allowed: true, left: 2, heroScript: true }, "failed and expired ones do not count");
    assert.deepEqual(await help("trial", [{}, {}, { status: "reserved", expiresAt: new Date(Date.now() + DAY_MS) }]), { allowed: false, left: 0, heroScript: true });
    assert.deepEqual(await help("free"), { allowed: false, left: null, heroScript: false });

    const finished = { videos: { create: { avatarModel: "none", voiceModel: "gemini", sceneCount: 1, status: "COMPLETED", videoUrl: "/renders/done.mp4" } } };
    assert.equal((await pageOf("trial")).page.ownClipAllowed, false, "a trial starts from a script");
    assert.equal((await pageOf("trial", { user: finished as never })).page.ownClipAllowed, true);
    assert.equal((await pageOf("paid")).page.ownClipAllowed, true);
    assert.equal((await pageOf("free")).page.ownClipAllowed, true);
    console.log("PASS voice, brand, writing help and own clip");
  }

  // -- 6. "แบบล่าสุดของฉัน" -------------------------------------------------------------------------
  {
    const project = (userId: string, title: string, minutesAgo: number, draft: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => (
      prisma.editorProject.create({
        data: {
          userId, title, status: "post", createdAt: new Date(Date.now() - minutesAgo * 60_000), draftJson: draft && JSON.stringify({ script: "บรรทัดแรก\nบรรทัดสอง", ...draft }), ...extra,
        } as never,
      })
    );
    const user = await makeAccount("paid");
    const stranger = await makeAccount("paid");
    await project(stranger.id, "of someone else", 1, { ttsSpeed: 0.9 });
    await project(user.id, "a draft", 2, {}, { status: "draft" });
    await project(user.id, "still running", 2, {}, { status: "rendering" });
    await project(user.id, "put away", 2, {}, { status: "archived" });
    assert.deepEqual(rows((await getPage(user)).body), SIX, "nothing finished yet");
    await project(user.id, "own clip", 3, { mode: "upload" }, { status: "exported" });
    await project(user.id, "presenter", 3, { useAvatar: true, avatarId: "someone" });
    await project(user.id, "own footage", 3, { storyBgVideos: [{ src: "/api/stocks/a.mp4", start: 0, end: 4 }] });
    await project(user.id, "unreadable", 3, null, { draftJson: "{" });
    assert.deepEqual(rows((await getPage(user)).body), SIX, "only clips with a presenter or own footage");
    await project(user.id, "older", 60, { ttsSpeed: 0.9 }, { status: "exported" });
    const last = await project(user.id, "the last one", 5, {
      ttsSpeed: 1.2, brollSource: "automix", mixPreset: "full", targetClipCount: 6, voiceEngine: "gemini", geminiVoiceName: "Leda",
    });
    const page = (await getPage(user)).body;
    assert.deepEqual(rows(page), ["last", ...SIX], "first, in front of the six");
    assert.equal(page.selectedId, "last");
    assert.deepEqual(page.tiles[0], {
      id: "last", kind: "last", name: "แบบล่าสุดของฉัน", short: "ล่าสุด", script: "", locked: false,
      pictures: { source: "automix", weights: { video: 1, photo: 1, ai: 2 } }, pictureCount: 6, voiceSpeed: 1.2,
      media: { smallClip: null, bigClip: null, smallPicture: null, bigPicture: null },
      voice: { engine: "gemini", id: "Leda", label: "Leda เสียงผู้หญิง" }, firstLine: "บรรทัดแรก",
    });
    await prisma.video.create({
      data: { userId: user.id, projectId: last.id, avatarModel: "none", voiceModel: "gemini", sceneCount: 1, thumbnail: "/generated/cover.jpg", status: "COMPLETED" },
    });
    await prisma.video.create({
      data: { userId: stranger.id, projectId: last.id, avatarModel: "none", voiceModel: "gemini", sceneCount: 1, thumbnail: "/generated/other.jpg", status: "COMPLETED" },
    });
    assert.deepEqual(
      (await getPage(user)).body.tiles[0].media,
      { smallClip: null, bigClip: null, smallPicture: "/generated/cover.jpg", bigPicture: "/generated/cover.jpg" },
      "its own cover",
    );

    const lastOf = async (kind: AccountKind, options: AccountOptions, draft: Record<string, unknown>) => {
      const owner = await makeAccount(kind, options);
      await project(owner.id, "last", 5, draft);
      const answer = (await getPage(owner)).body;
      assert.equal(answer.tiles.length, 7);
      const [tile] = answer.tiles;
      return [tile.pictures.source, tile.pictureCount, tile.voiceSpeed, tile.voice?.engine, tile.voice?.id];
    };
    assert.deepEqual(await lastOf("free", {}, { brollSource: "kie-image", targetClipCount: 7 }), ["stock", 7, 1, "gemini", "Aoede"], "AI pictures are gone");
    assert.deepEqual(await lastOf("trial", { imagesLeft: 2 }, { brollSource: "automix", mixPreset: "recommended" }), ["stock", null, 1, "gemini", "Aoede"], "too few left");
    assert.deepEqual(await lastOf("trial", { imagesLeft: 5 }, { brollSource: "kie-image", targetClipCount: 7 }), ["kie-image", 7, 1, "gemini", "Aoede"]);
    assert.deepEqual(await lastOf("paid", {}, { motionThemeId: "doodle-explainer", brollSource: "stock", targetClipCount: 5 }), ["drawn", 5, 1, "gemini", "Aoede"]);
    assert.deepEqual(await lastOf("paid", {}, { brollSource: "none", ttsSpeed: 3 }), ["stock", null, 1, "gemini", "Aoede"], "unknown values fall back");
    assert.deepEqual(await lastOf("paid", {}, { voiceEngine: "elevenlabs", voiceId: "gone" }), ["stock", null, 1, "gemini", "Aoede"], "a voice it may not use");
    assert.deepEqual(
      await lastOf("paid", { user: { elevenlabsKey: "stored" } }, { voiceEngine: "elevenlabs", voiceId: "mine" }),
      ["stock", null, 1, "elevenlabs", "mine"],
    );
    assert.deepEqual(await lastOf("paid", {}, { voiceEngine: "omnivoice", omniVoiceId: "voice_01" }), ["stock", null, 1, "gemini", "Aoede"], "Hero Voice is not open to it");
    // For AI pictures only, Create always writes a number itself, and a chosen one looks the same: neither is carried.
    const script = "ประโยคแรกของคลิปเดิม\nประโยคที่สองของคลิปเดิม";
    const { page: paid } = await pageOf("paid");
    const counted = createReceipt({ data: paid, tile: paid.tiles[1], script, adjust: {} }).targetClipCount;
    const made = { brollSource: "kie-image", createTile: "ayutthaya", script };
    assert.ok(counted > 0);
    assert.deepEqual((await lastOf("paid", {}, { ...made, targetClipCount: counted }))[1], null, "worked out by Create");
    assert.deepEqual((await lastOf("paid", {}, { ...made, targetClipCount: 8 }))[1], null, "cut to what a trial had left");
    assert.deepEqual((await lastOf("paid", {}, { ...made, targetClipCount: 12 }))[1], null, "chosen under ปรับเพิ่ม: by the voice again");
    assert.deepEqual((await lastOf("paid", {}, { ...made, brollSource: "stock", targetClipCount: 12 }))[1], 12, "chosen for stock footage");
    assert.deepEqual((await lastOf("paid", {}, { ...made, brollSource: "automix", mixPreset: "recommended", targetClipCount: 12 }))[1], 12, "chosen for the mix");
    assert.deepEqual((await lastOf("paid", {}, { ...made, createTile: undefined, targetClipCount: counted }))[1], counted, "chosen in the editor");
    console.log("PASS the person's own last clip: whose, which one, and what it carries");
  }

  // -- 7. ?from= -----------------------------------------------------------------------------------
  {
    const user = await makeAccount("paid");
    const stranger = await makeAccount("paid");
    const make = (userId: string, draft: object, status = "draft") => prisma.editorProject.create({ data: { userId, status, draftJson: JSON.stringify(draft) } });
    const own = await make(user.id, { createTile: "chaophraya", script: "คำของฉัน" });
    const page = (await getPage(user, own.id)).body;
    assert.deepEqual(page.resume, { projectId: own.id, script: "คำของฉัน", tileId: "chaophraya", scriptFromAi: false });
    const written = await make(user.id, { createTile: "chaophraya", script: "คำของตัวช่วย", narrativeSourceKind: "ai-script" });
    assert.equal((await getPage(user, written.id)).body.resume?.scriptFromAi, true, "written by the helper");
    assert.equal(page.selectedId, "chaophraya");
    const notInRow = await make(user.id, { createTile: "doodle", script: "คำของฉัน" });
    const other = (await getPage(user, notInRow.id)).body;
    assert.deepEqual([other.resume?.tileId, other.selectedId], ["doodle", "unboxing"], "a tile this account does not get");
    const free = await makeAccount("free");
    const locked = await make(free.id, { createTile: "ayutthaya", script: "คำของฉัน" });
    assert.equal((await getPage(free, locked.id)).body.selectedId, "news", "a locked tile is not chosen by itself");
    for (const [name, id] of [
      ["someone else's", (await make(stranger.id, { createTile: "news", script: "ความลับ" })).id],
      ["put away", (await make(user.id, { createTile: "news", script: "x" }, "archived")).id],
      ["unknown", "nothing"],
      ["empty", ""],
      ["very long", "x".repeat(5_000)],
    ]) {
      const { status, body } = await getPage(user, id);
      assert.deepEqual([status, body.resume, body.selectedId], [200, null, "unboxing"], name);
      assert.ok(!JSON.stringify(body).includes("ความลับ"), name);
    }

    // Any own clip can be made again, also one of the editor or of a chat. Then no tile is known: the usual first one.
    for (const [name, draft] of [
      ["not made by Create", { script: "คำของฉัน", narrativeSourceKind: "ai-script" }],
      ["an unknown tile", { createTile: "gone", script: "คำของฉัน", narrativeSourceKind: "ai-script" }],
    ] as const) {
      const { body } = await getPage(user, (await make(user.id, draft)).id);
      assert.deepEqual(body.resume, { projectId: null, script: "คำของฉัน", tileId: null, scriptFromAi: true }, name);
      assert.equal(body.selectedId, "unboxing", name);
    }

    // Without a script: the words of the clip, as the person last had them.
    const captions = (...texts: string[]) => texts.map((text, index) => ({ text, startMs: index * 1000, endMs: (index + 1) * 1000 }));
    const finish = async (projectId: string, type: string, output: object, status = "done") => (await prisma.videoJob.create({
      data: { userId: user.id, projectId, type, status, inputJson: "{}", outputJson: JSON.stringify({ version: 2, ...output }) },
    })).id;
    const upload = await make(user.id, { mode: "upload", script: "  " }, "post");
    const wordsOf = async () => (await getPage(user, upload.id)).body.resume;
    assert.deepEqual(await wordsOf(), { projectId: null, script: "", tileId: null, scriptFromAi: false }, "no words at all: an empty page");
    await prisma.editorProject.update({ where: { id: upload.id }, data: { activeJobId: await finish(upload.id, "create", { preview: { captions: captions("สวัสดี ", "ทุกคน", " ") } }) } });
    assert.equal((await wordsOf())?.script, "สวัสดี ทุกคน", "of the clip as it was made");
    await prisma.editorProject.update({ where: { id: upload.id }, data: { activeExportJobId: await finish(upload.id, "export", { editSnapshot: { captions: captions("สวัสดี", "เพื่อนๆ") } }) } });
    assert.equal((await wordsOf())?.script, "สวัสดี เพื่อนๆ", "of the last file");
    console.log("PASS ?from= gives back every own clip, and nothing of anybody else");

    // A finished clip is never the project of the next press.
    for (const [name, columns, job] of [
      ["ready to look at", { status: "post" }, "done"],
      ["with a file", { status: "exported" }, "done"],
      ["finished, but the project says draft", {}, "done"],
      ["with a video", { latestVideoId: "a-video" }, null],
    ] as const) {
      const finished = await make(user.id, { createTile: "chaophraya", script: "คำของคลิปเดิม" });
      if (job) await finish(finished.id, "create", { preview: { captions: captions("คำของคลิปเดิม") } }, job);
      const before = await prisma.editorProject.update({ where: { id: finished.id }, data: columns });
      const { resume } = (await getPage(user, finished.id)).body;
      assert.deepEqual(resume, { projectId: null, script: "คำของคลิปเดิม", tileId: "chaophraya", scriptFromAi: false }, name);
      const made = await postPrepare(user, {
        attemptId: randomUUID(), tileId: resume!.tileId, script: resume!.script, scriptFromAi: resume!.scriptFromAi, adjust: {}, target: "job",
        ...(resume!.projectId ? { projectId: resume!.projectId } : {}),
      });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      assert.ok(made.body.projectId && made.body.projectId !== finished.id, `${name}: a new project`);
      assert.deepEqual(await prisma.editorProject.findUniqueOrThrow({ where: { id: finished.id } }), before, `${name}: the finished one is as it was`);
    }
    for (const status of ["failed", "canceled", "processing"]) {
      const waiting = await make(user.id, { createTile: "chaophraya", script: "คำ" });
      await finish(waiting.id, "create", {}, status);
      assert.equal((await getPage(user, waiting.id)).body.resume?.projectId, waiting.id, `${status}: no clip came of it yet, so it can be filled again`);
    }
    console.log("PASS ?from= of a finished clip leads to a new project");
  }

  await harness.close();
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
