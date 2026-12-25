import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "scene-reroll-apply-"));
process.env.DATABASE_URL = `file:${join(directory, "test.db")}`;
execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });

async function main() {
  const {
    commitAppliedSceneRerollAssetsInTransaction,
    prepareAppliedSceneRerollAssets,
  } = await import("../src/lib/scene-reroll-apply.server");
  const { finishJobWithTransition } = await import("../src/lib/mcp/video-job");
  const { prisma } = await import("../src/lib/prisma");

  const deps = {
    findDerivativeBySrc: async (input: { src: string }) => {
      if (input.src === "/api/stocks/broll-ai-candidate.mp4") {
        return {
            id: "derivative-1",
            userId: "user-1",
            imageJobId: "cm1234567890scenejob",
            sourceVideoJobId: "video-source-1",
            sceneIndex: 2,
            src: "/api/stocks/broll-ai-candidate.mp4",
            status: "ready",
            appliedVideoJobId: null,
        };
      }
      if (input.src === "/api/stocks/broll-ai-already-applied.mp4") {
        return {
          id: "derivative-applied",
          userId: "user-1",
          imageJobId: "cm1234567890scenejob",
          sourceVideoJobId: "video-source-1",
          sceneIndex: 2,
          src: "/api/stocks/broll-ai-already-applied.mp4",
          status: "applied",
          appliedVideoJobId: "video-applied-1",
        };
      }
      return null;
    },
    findCandidate: async () => ({
      id: "cm1234567890scenejob",
      userId: "user-1",
      kind: "image",
      status: "completed",
      chargeState: "settled",
      productSurface: "scene_reroll",
      outputUrl: "/api/renders/scene-reroll.webp",
      inputJson: JSON.stringify({ videoJobId: "video-source-1", sceneIndex: 2 }),
    }),
    resolveVisualPrompt: async () => ({
      projectId: "project-1",
      visualBeatId: "beat-2",
      identityKey: "identity-v1",
    }),
  };

  const prepared = await prepareAppliedSceneRerollAssets({
    userId: "user-1",
    sourceVideoJobId: "video-source-1",
    edits: [{
      index: 2,
      src: "/api/stocks/broll-ai-candidate.mp4",
      replacementKind: "ai",
      imageJobId: "cm1234567890scenejob",
    }],
  }, deps);
  assert.deepEqual(prepared, [{
    derivativeId: "derivative-1",
    userId: "user-1",
    sourceVideoJobId: "video-source-1",
    sceneIndex: 2,
    src: "/api/stocks/broll-ai-candidate.mp4",
    beatId: "beat-2",
    outputUrl: "/api/renders/scene-reroll.webp",
    imageJobId: "cm1234567890scenejob",
    identityKey: "identity-v1",
  }]);

  assert.deepEqual(await prepareAppliedSceneRerollAssets({
    userId: "user-1",
    sourceVideoJobId: "video-source-1",
    edits: [{ index: 2, src: "/api/stocks/stock.mp4", replacementKind: "stock" }],
  }, deps), []);

  await assert.rejects(
    prepareAppliedSceneRerollAssets({
      userId: "user-1",
      sourceVideoJobId: "video-source-1",
      edits: [{
        index: 2,
        src: "/api/stocks/broll-ai-candidate.mp4",
        replacementKind: "ai",
      }],
    }, deps),
    /missing its exact image job binding/,
    "a server-owned paid derivative must never be silently applied without promotion metadata",
  );

  await assert.rejects(
    prepareAppliedSceneRerollAssets({
      userId: "user-1",
      sourceVideoJobId: "video-source-1",
      edits: [{
        index: 2,
        src: "/api/stocks/broll-ai-candidate.mp4",
        replacementKind: "stock",
      }],
    }, deps),
    /missing its exact image job binding/,
    "changing the client-declared kind cannot bypass paid derivative promotion",
  );

  assert.deepEqual(await prepareAppliedSceneRerollAssets({
    userId: "user-1",
    sourceVideoJobId: "video-after-apply",
    edits: [{
      index: 0,
      src: "/api/stocks/broll-ai-already-applied.mp4",
      replacementKind: "ai",
    }],
  }, deps), [], "an already-applied same-owner image can be moved without re-promoting it");
  await assert.rejects(
    prepareAppliedSceneRerollAssets({
      userId: "user-2",
      sourceVideoJobId: "video-after-apply",
      edits: [{
        index: 0,
        src: "/api/stocks/broll-ai-already-applied.mp4",
        replacementKind: "ai",
      }],
    }, deps),
    /does not belong to this user/,
    "an applied derivative remains owner-scoped when reused",
  );

  await assert.rejects(
    prepareAppliedSceneRerollAssets({
      userId: "user-1",
      sourceVideoJobId: "another-video",
      edits: [{
        index: 2,
        src: "/api/stocks/broll-ai-candidate.mp4",
        replacementKind: "ai",
        imageJobId: "cm1234567890scenejob",
      }],
    }, deps),
    /derivative does not belong to this video scene/,
  );
  await assert.rejects(
    prepareAppliedSceneRerollAssets({
      userId: "user-1",
      sourceVideoJobId: "video-source-1",
      edits: [{
        index: 2,
        src: "/api/stocks/another-internal-file.mp4",
        replacementKind: "ai",
        imageJobId: "cm1234567890scenejob",
      }],
    }, deps),
    /derivative does not belong to this video scene/,
    "Apply must bind the exact server-created derivative src to its image job",
  );

  const routeSource = readFileSync("src/app/api/videos/broll-window/generate/route.ts", "utf8");
  assert.ok(
    !routeSource.includes("recordVisualBeatAsset"),
    "generation may stage a paid candidate but must not promote it before Apply",
  );
  assert.match(
    routeSource,
    /sceneRerollDerivative\.create/,
    "the generate route durably binds each ready MP4 derivative to its image job and source scene",
  );
  const orchestratorSource = readFileSync("src/lib/mcp/orchestrator.ts", "utf8");
  const completedAt = orchestratorSource.indexOf("finishJobWithTransition(jobId");
  const promotedAt = orchestratorSource.indexOf("commitAppliedSceneRerollAssetsInTransaction(");
  assert.ok(
    completedAt >= 0
      && promotedAt > completedAt
      && orchestratorSource.slice(completedAt, promotedAt).includes("onTransition"),
    "Scene Reroll promotion and child completion share one durable transaction",
  );
  const inspectorSource = readFileSync(
    "src/app/(dashboard)/video-editor/_v2/BrollWindowInspector.tsx",
    "utf8",
  );
  assert.match(
    inspectorSource,
    /currentAsset\.imageJobId\s*\|\|\s*targetAsset\.imageJobId/u,
    "the editor must block moving a paid candidate until its deliberate Apply completes",
  );

  const owner = await prisma.user.create({
    data: { name: "Scene owner", email: "scene-reroll-apply@example.test" },
  });
  const cutawaySourceJob = await prisma.videoJob.create({
    data: {
      userId: owner.id,
      status: "done",
      inputJson: JSON.stringify({ mode: "upload" }),
    },
  });
  const seenCutawaySequences: number[] = [];
  const cutawayPrepared = await prepareAppliedSceneRerollAssets({
    userId: owner.id,
    sourceVideoJobId: cutawaySourceJob.id,
    edits: [{
      index: 13,
      src: "/api/stocks/cutaway-window-13.mp4",
      replacementKind: "ai",
      imageJobId: "cmcutaway13imagejobxx",
    }],
  }, {
    findDerivativeBySrc: async (input) => input.src === "/api/stocks/cutaway-window-13.mp4"
      ? {
          id: "cutaway-derivative-13",
          userId: owner.id,
          imageJobId: "cmcutaway13imagejobxx",
          sourceVideoJobId: cutawaySourceJob.id,
          sceneIndex: 13,
          src: "/api/stocks/cutaway-window-13.mp4",
          status: "ready",
          appliedVideoJobId: null,
        }
      : null,
    findCandidate: async () => ({
      id: "cmcutaway13imagejobxx",
      userId: owner.id,
      kind: "image",
      status: "completed",
      chargeState: "settled",
      productSurface: "scene_reroll",
      outputUrl: "/api/renders/cutaway-13.webp",
      inputJson: JSON.stringify({ videoJobId: cutawaySourceJob.id, sceneIndex: 13 }),
    }),
    resolveVisualPrompt: async (input) => {
      seenCutawaySequences.push(input.sceneIndex);
      return { visualBeatId: "beat-6", identityKey: "identity-v1" };
    },
  });
  assert.deepEqual(seenCutawaySequences, [6], "Apply maps cutaway window 13 to Visual Beat 6");
  assert.equal(cutawayPrepared[0]?.sceneIndex, 13, "Apply keeps the timeline window on the promotion");
  assert.equal(cutawayPrepared[0]?.beatId, "beat-6", "Apply promotes the remapped Visual Beat");
  const project = await prisma.editorProject.create({ data: { userId: owner.id, title: "Scene apply" } });
  const preflight = await prisma.contentPreflight.create({
    data: {
      userId: owner.id,
      projectId: project.id,
      narrativeSourceKind: "creator-script",
      sourceHash: "scene-reroll-apply-source",
      analyzerVersion: "brand-content-preflight-v3-treatment-plan",
      contentDomain: "creator education",
      suggestedVisualFormatId: "clear-infographic",
      suggestedTreatmentJson: "{}",
    },
  });
  const beat = await prisma.projectVisualBeat.create({
    data: {
      userId: owner.id,
      projectId: project.id,
      preflightId: preflight.id,
      beatKey: "window-2",
      sequence: 2,
      sourceExcerptHash: "scene-2",
      beatJson: "{}",
      generationIdentityKey: "identity-v1",
    },
  });
  const imageJob = await prisma.aiGenerationJob.create({
    data: {
      userId: owner.id,
      kind: "image",
      provider: "runpod",
      model: "z-image-turbo",
      status: "completed",
      chargeState: "settled",
      productSurface: "scene_reroll",
      outputUrl: "/api/renders/atomic-scene.webp",
      inputJson: JSON.stringify({ videoJobId: "source-job", sceneIndex: 2 }),
    },
  });
  const derivative = await prisma.sceneRerollDerivative.create({
    data: {
      userId: owner.id,
      imageJobId: imageJob.id,
      sourceVideoJobId: "source-job",
      sceneIndex: 2,
      src: "/api/stocks/atomic-scene.mp4",
    },
  });
  const child = await prisma.videoJob.create({
    data: { userId: owner.id, projectId: project.id, status: "processing", inputJson: "{}" },
  });
  await finishJobWithTransition(child.id, { videoUrl: "/api/renders/applied.mp4" }, {
    onTransition: ({ tx, job }) => commitAppliedSceneRerollAssetsInTransaction(tx, {
      appliedVideoJobId: job.id,
      sourceVideoJobId: "source-job",
      promotions: [{
        derivativeId: derivative.id,
        userId: owner.id,
        sourceVideoJobId: "source-job",
        sceneIndex: 2,
        src: derivative.src,
        beatId: beat.id,
        outputUrl: imageJob.outputUrl!,
        imageJobId: imageJob.id,
        identityKey: "identity-v1",
      }],
    }),
  });
  assert.equal((await prisma.videoJob.findUniqueOrThrow({ where: { id: child.id } })).status, "done");
  assert.equal(
    (await prisma.sceneRerollDerivative.findUniqueOrThrow({ where: { id: derivative.id } })).appliedVideoJobId,
    child.id,
  );
  assert.equal(
    (await prisma.projectVisualBeat.findUniqueOrThrow({ where: { id: beat.id } })).existingImageJobId,
    imageJob.id,
  );

  const staleDerivative = await prisma.sceneRerollDerivative.create({
    data: {
      userId: owner.id,
      imageJobId: imageJob.id,
      sourceVideoJobId: "source-job",
      sceneIndex: 2,
      src: "/api/stocks/stale-scene.mp4",
    },
  });
  const losingChild = await prisma.videoJob.create({
    data: { userId: owner.id, projectId: project.id, status: "processing", inputJson: "{}" },
  });
  await assert.rejects(
    finishJobWithTransition(losingChild.id, { videoUrl: "/api/renders/must-rollback.mp4" }, {
      onTransition: ({ tx, job }) => commitAppliedSceneRerollAssetsInTransaction(tx, {
        appliedVideoJobId: job.id,
        sourceVideoJobId: "source-job",
        promotions: [{
          derivativeId: staleDerivative.id,
          userId: owner.id,
          sourceVideoJobId: "source-job",
          sceneIndex: 2,
          src: staleDerivative.src,
          beatId: beat.id,
          outputUrl: imageJob.outputUrl!,
          imageJobId: imageJob.id,
          identityKey: "stale-identity",
        }],
      }),
    }),
    /identity changed/,
  );
  assert.equal(
    (await prisma.videoJob.findUniqueOrThrow({ where: { id: losingChild.id } })).status,
    "processing",
    "a failed promotion rolls back child completion",
  );
  assert.equal(
    (await prisma.sceneRerollDerivative.findUniqueOrThrow({ where: { id: staleDerivative.id } })).status,
    "ready",
    "a failed completion keeps its exact derivative recoverable",
  );

  // HERO-107 Case A: project-look / Styled Video Template source job has
  // projectVisualContextJson set but contentPreflightId: null (0 preflights/beats).
  // prepareAppliedSceneRerollAssets must allow beatId: null and still enforce
  // ownership, settled-candidate, and atomic derivative consumption.
  const projectLookProject = await prisma.editorProject.create({
    data: { userId: owner.id, title: "Project Look No Preflight" },
  });
  const projectLookContextJson = JSON.stringify({
    schemaVersion: 2,
    source: "project-look",
    visualFormatId: "cinematic-realism",
    recipeVersion: "cinematic-realism-v2",
    treatment: "สารคดีใช้งานจริง",
    treatmentPin: {
      presetId: "practical-documentary",
      version: "v1",
      source: "creator",
    },
    brandVisualLanguage: null,
  });
  const projectLookSourceJob = await prisma.videoJob.create({
    data: {
      userId: owner.id,
      projectId: projectLookProject.id,
      status: "done",
      contentPreflightId: null,
      projectVisualContextJson: projectLookContextJson,
      inputJson: JSON.stringify({ mode: "script" }),
    },
  });
  const projectLookImageJob = await prisma.aiGenerationJob.create({
    data: {
      userId: owner.id,
      kind: "image",
      provider: "runpod",
      model: "z-image-turbo",
      status: "completed",
      chargeState: "settled",
      productSurface: "scene_reroll",
      outputUrl: "/api/renders/project-look-scene-1.webp",
      inputJson: JSON.stringify({ videoJobId: projectLookSourceJob.id, sceneIndex: 1 }),
    },
  });
  const projectLookDerivative = await prisma.sceneRerollDerivative.create({
    data: {
      userId: owner.id,
      imageJobId: projectLookImageJob.id,
      sourceVideoJobId: projectLookSourceJob.id,
      sceneIndex: 1,
      src: "/api/stocks/project-look-scene-1.mp4",
    },
  });
  const projectLookPromotions = await prepareAppliedSceneRerollAssets({
    userId: owner.id,
    sourceVideoJobId: projectLookSourceJob.id,
    edits: [{
      index: 1,
      src: projectLookDerivative.src,
      replacementKind: "ai",
      imageJobId: projectLookImageJob.id,
    }],
  });
  assert.deepEqual(projectLookPromotions, [{
    derivativeId: projectLookDerivative.id,
    userId: owner.id,
    sourceVideoJobId: projectLookSourceJob.id,
    sceneIndex: 1,
    src: projectLookDerivative.src,
    beatId: null,
    outputUrl: projectLookImageJob.outputUrl!,
    imageJobId: projectLookImageJob.id,
    identityKey: null,
  }], "project-look job without ContentPreflight prepares cleanly with beatId: null");
  const projectLookChild = await prisma.videoJob.create({
    data: { userId: owner.id, projectId: projectLookProject.id, status: "processing", inputJson: "{}" },
  });
  await finishJobWithTransition(projectLookChild.id, { videoUrl: "/api/renders/project-look-applied.mp4" }, {
    onTransition: ({ tx, job }) => commitAppliedSceneRerollAssetsInTransaction(tx, {
      appliedVideoJobId: job.id,
      sourceVideoJobId: projectLookSourceJob.id,
      promotions: projectLookPromotions,
    }),
  });
  assert.equal(
    (await prisma.videoJob.findUniqueOrThrow({ where: { id: projectLookChild.id } })).status,
    "done",
  );
  const consumedProjectLookDerivative = await prisma.sceneRerollDerivative.findUniqueOrThrow({
    where: { id: projectLookDerivative.id },
  });
  assert.equal(consumedProjectLookDerivative.status, "applied");
  assert.equal(consumedProjectLookDerivative.appliedVideoJobId, projectLookChild.id);
  assert.ok(consumedProjectLookDerivative.appliedAt instanceof Date);

  // HERO-107 Case B: source job with contentPreflightId set (referencing a preflight)
  // but missing/unresolvable beat must still fail closed.
  const preflightMissingBeatSourceJob = await prisma.videoJob.create({
    data: {
      userId: owner.id,
      projectId: project.id,
      status: "done",
      contentPreflightId: preflight.id,
      projectVisualContextJson: projectLookContextJson,
      inputJson: JSON.stringify({ mode: "script" }),
    },
  });
  const missingBeatImageJob = await prisma.aiGenerationJob.create({
    data: {
      userId: owner.id,
      kind: "image",
      provider: "runpod",
      model: "z-image-turbo",
      status: "completed",
      chargeState: "settled",
      productSurface: "scene_reroll",
      outputUrl: "/api/renders/missing-beat-scene-5.webp",
      inputJson: JSON.stringify({ videoJobId: preflightMissingBeatSourceJob.id, sceneIndex: 5 }),
    },
  });
  const missingBeatDerivative = await prisma.sceneRerollDerivative.create({
    data: {
      userId: owner.id,
      imageJobId: missingBeatImageJob.id,
      sourceVideoJobId: preflightMissingBeatSourceJob.id,
      sceneIndex: 5,
      src: "/api/stocks/missing-beat-scene-5.mp4",
    },
  });
  await assert.rejects(
    prepareAppliedSceneRerollAssets({
      userId: owner.id,
      sourceVideoJobId: preflightMissingBeatSourceJob.id,
      edits: [{
        index: 5,
        src: missingBeatDerivative.src,
        replacementKind: "ai",
        imageJobId: missingBeatImageJob.id,
      }],
    }),
    /Applied Scene Reroll has no durable Visual Beat/,
    "source job bound to a ContentPreflight with a missing Visual Beat must fail closed",
  );
  assert.equal(
    (await prisma.sceneRerollDerivative.findUniqueOrThrow({ where: { id: missingBeatDerivative.id } })).status,
    "ready",
    "rejected preflight-bound reroll leaves the derivative unconsumed",
  );

  // An AI picture belongs to the project and the window, not to the one render it was ordered on.
  // Real pins and beats: nothing below is injected.
  const { brandVisualIdentityKey } = await import("../src/lib/brand-visual-system");
  const { createCatalogTreatmentPin, treatmentPresetThaiLabel } = await import("../src/lib/brand-treatment-catalog");
  const { parseProjectVisualContext } = await import("../src/lib/project-visual-context");
  const pin = createCatalogTreatmentPin("practical-documentary", "creator");
  const lookJson = JSON.stringify({
    schemaVersion: 2, source: "project-look", visualFormatId: "cinematic-realism", recipeVersion: "cinematic-realism-v2",
    treatment: treatmentPresetThaiLabel(pin), treatmentPin: pin, brandVisualLanguage: null,
  });
  const lookKey = brandVisualIdentityKey(parseProjectVisualContext(lookJson)!);
  let madeUp = 0;
  /** A clip as one creation makes it: its own analysis with a beat for window 1. */
  const creation = async (options: { projectId?: string; identityKey?: string | null } = {}) => {
    madeUp += 1;
    const projectId = options.projectId
      ?? (await prisma.editorProject.create({ data: { userId: owner.id, title: `Clip ${madeUp}` } })).id;
    const analysis = await prisma.contentPreflight.create({
      data: {
        userId: owner.id, projectId, narrativeSourceKind: "creator-script", sourceHash: `clip-${madeUp}`,
        analyzerVersion: "brand-content-preflight-v3-treatment-plan", contentDomain: "coffee",
        suggestedVisualFormatId: "cinematic-realism", suggestedTreatmentJson: "{}",
      },
    });
    const beats = await Promise.all([0, 1, 2].map((sequence) => prisma.projectVisualBeat.create({
      data: {
        userId: owner.id, projectId, preflightId: analysis.id, beatKey: `beat-${sequence}`, sequence, sourceExcerptHash: `clip-${madeUp}-${sequence}`,
        beatJson: JSON.stringify({ subject: "barista", action: "pouring coffee", setting: "cafe", emotion: "warm", emphasis: "steam" }),
        generationIdentityKey: options.identityKey === undefined ? lookKey : options.identityKey,
      },
    })));
    return { projectId, preflightId: analysis.id, beat: beats[1]! };
  };
  const renderOf = (clip: { projectId: string; preflightId: string }, data: { status?: string; userId?: string; type?: string } = {}) =>
    prisma.videoJob.create({
      data: {
        userId: owner.id, projectId: clip.projectId, contentPreflightId: clip.preflightId, projectVisualContextJson: lookJson,
        type: "create", status: "done", inputJson: JSON.stringify({ mode: "script" }), ...data,
      },
    });
  const pictureFor = async (
    sourceVideoJobId: string,
    options: { sceneIndex?: number; userId?: string; status?: string; chargeState?: string; candidateFor?: string } = {},
  ) => {
    madeUp += 1;
    const { sceneIndex = 1, userId = owner.id, status = "completed", chargeState = "settled" } = options;
    const job = await prisma.aiGenerationJob.create({
      data: {
        userId, kind: "image", provider: "runpod", model: "z-image-turbo", status, chargeState,
        productSurface: "scene_reroll", outputUrl: `/api/renders/earlier-${madeUp}.webp`,
        inputJson: JSON.stringify({ videoJobId: options.candidateFor ?? sourceVideoJobId, sceneIndex }),
      },
    });
    return prisma.sceneRerollDerivative.create({
      data: { userId, imageJobId: job.id, sourceVideoJobId, sceneIndex, src: `/api/stocks/earlier-${madeUp}.mp4` },
    });
  };
  type Picture = Awaited<ReturnType<typeof pictureFor>>;
  const putIn = (base: { id: string }, picture: Picture, index = 1) => prepareAppliedSceneRerollAssets({
    userId: owner.id,
    sourceVideoJobId: base.id,
    edits: [{ index, src: picture.src, replacementKind: "ai", imageJobId: picture.imageJobId }],
  });
  const finishOn = async (clip: { projectId: string }, base: { id: string }, promotions: Awaited<ReturnType<typeof putIn>>) => {
    const render = await prisma.videoJob.create({
      data: { userId: owner.id, projectId: clip.projectId, type: "broll-rerender", status: "processing", inputJson: "{}" },
    });
    const done = finishJobWithTransition(render.id, { videoUrl: `/api/renders/${render.id}.mp4` }, {
      onTransition: ({ tx, job }) => commitAppliedSceneRerollAssetsInTransaction(tx, {
        appliedVideoJobId: job.id, sourceVideoJobId: base.id, promotions,
      }),
    });
    return { render, done };
  };
  const stateOf = (picture: Picture) => prisma.sceneRerollDerivative.findUniqueOrThrow({ where: { id: picture.id } });
  const beatOf = (clip: { beat: { id: string } }) => prisma.projectVisualBeat.findUniqueOrThrow({ where: { id: clip.beat.id } });

  const ownClip = await creation();
  const firstRender = await renderOf(ownClip);
  const laterRender = await renderOf(ownClip, { type: "broll-rerender" });
  const earlier = await pictureFor(firstRender.id);
  const fromEarlier = await putIn(laterRender, earlier);
  assert.deepEqual(
    fromEarlier.map(({ derivativeId, sourceVideoJobId, sceneIndex, beatId, identityKey }) => ({ derivativeId, sourceVideoJobId, sceneIndex, beatId, identityKey })),
    [{ derivativeId: earlier.id, sourceVideoJobId: firstRender.id, sceneIndex: 1, beatId: ownClip.beat.id, identityKey: lookKey }],
    "a picture made for an earlier render of the same project is taken, with the beat and look it was made for",
  );
  const used = await finishOn(ownClip, laterRender, fromEarlier);
  await used.done;
  assert.deepEqual(
    [(await stateOf(earlier)).status, (await stateOf(earlier)).appliedVideoJobId, (await beatOf(ownClip)).existingImageJobId],
    ["applied", used.render.id, earlier.imageJobId],
    "it is used up by exactly that render, and the beat has it",
  );
  const twice = await finishOn(ownClip, laterRender, fromEarlier);
  await assert.rejects(twice.done, /changed before durable completion/, "a paid picture is still used only once");
  assert.equal((await prisma.videoJob.findUniqueOrThrow({ where: { id: twice.render.id } })).status, "processing");

  // What stays refused, whichever render the person stands on now.
  const otherClip = await creation();
  const otherRender = await renderOf(otherClip);
  const guest = await prisma.user.create({ data: { name: "Guest", email: "scene-guest@example.test" } });
  const refusals: Array<[string, () => Promise<Picture>, RegExp, number?]> = [
    ["another project's picture", () => pictureFor(otherRender.id), /does not belong to this video scene/],
    ["another window's picture", () => pictureFor(firstRender.id, { sceneIndex: 2 }), /does not belong to this video scene/],
    ["another person's picture", () => pictureFor(firstRender.id, { userId: guest.id }), /does not belong to this video scene/],
    ["a picture of another person's render", async () => pictureFor((await renderOf(ownClip, { userId: guest.id })).id), /does not belong to this video scene/],
    ["a picture of a render that is not finished", async () => pictureFor((await renderOf(ownClip, { status: "processing" })).id), /does not belong to this video scene/],
    ["a picture of a render that failed", async () => pictureFor((await renderOf(ownClip, { status: "failed" })).id), /does not belong to this video scene/],
    ["a picture of a render that is gone", () => pictureFor("no-such-render"), /does not belong to this video scene/],
    ["a picture whose order names another render", () => pictureFor(firstRender.id, { candidateFor: otherRender.id }), /does not belong to this video scene/],
    ["a picture that is not paid", () => pictureFor(firstRender.id, { chargeState: "reserved" }), /not completed and settled/],
    ["a picture that is not finished", () => pictureFor(firstRender.id, { status: "in_progress", chargeState: "reserved" }), /not completed and settled/],
    ["a picture that was refunded", () => pictureFor(firstRender.id, { status: "failed", chargeState: "refunded" }), /not completed and settled/],
  ];
  for (const [name, make, reason] of refusals) {
    const picture = await make();
    await assert.rejects(putIn(laterRender, picture), reason, `${name} stays refused`);
    assert.equal((await stateOf(picture)).status, "ready", `${name} is not used up`);
  }
  const loose = await prisma.videoJob.create({ data: { userId: owner.id, status: "done", inputJson: "{}" } });
  const looseLater = await prisma.videoJob.create({ data: { userId: owner.id, status: "done", inputJson: "{}" } });
  await assert.rejects(putIn(looseLater, await pictureFor(loose.id)), /does not belong to this video scene/,
    "two renders without a project are not one project");
  // The commit asks again, inside its transaction: what was prepared does not decide it.
  const moved = await pictureFor(firstRender.id);
  const preparedForOwn = await putIn(laterRender, moved);
  const elsewhere = await finishOn(otherClip, otherRender, preparedForOwn);
  await assert.rejects(elsewhere.done, /changed before durable completion/, "a render of another project cannot use the picture up");
  const unfinishedSince = await prisma.videoJob.update({ where: { id: firstRender.id }, data: { status: "failed" } });
  const lostSource = await finishOn(ownClip, laterRender, preparedForOwn);
  await assert.rejects(lostSource.done, /changed before durable completion/, "nor one whose source stopped being a finished render");
  await prisma.videoJob.update({ where: { id: unfinishedSince.id }, data: { status: "done" } });
  assert.equal((await stateOf(moved)).status, "ready", "the picture stays usable after both");
  await (await finishOn(ownClip, laterRender, preparedForOwn)).done;
  assert.equal((await stateOf(moved)).status, "applied");

  // The clip was made anew in the same project: the picture keeps the beat of its own creation.
  const anew = await creation({ projectId: ownClip.projectId });
  const anewRender = await renderOf(anew);
  const fromBefore = await putIn(anewRender, await pictureFor(firstRender.id));
  assert.equal(fromBefore[0]?.beatId, ownClip.beat.id, "never the beat of the clip that came after it");

  // The look was changed since: the picture is paid for and goes into the clip, the beat keeps its new look.
  const relooked = await creation({ identityKey: "bv1-another-look" });
  const relookedFirst = await renderOf(relooked);
  const relookedLater = await renderOf(relooked);
  for (const base of [relookedFirst, relookedLater]) {
    const picture = await pictureFor(relookedFirst.id);
    const promotions = await putIn(base, picture);
    assert.deepEqual([promotions[0]?.beatId, promotions[0]?.identityKey], [null, null], "a beat of another look is left alone");
    await (await finishOn(relooked, base, promotions)).done;
    assert.equal((await stateOf(picture)).status, "applied", "the clip gets its paid picture");
  }
  assert.deepEqual(
    [(await beatOf(relooked)).existingImageJobId, (await beatOf(relooked)).generationIdentityKey],
    [null, "bv1-another-look"],
  );

  console.log("verify-scene-reroll-apply: PASS deliberate Apply promotion, source binding, no eager route link");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
