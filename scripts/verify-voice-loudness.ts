// node --conditions=react-server --import tsx scripts/verify-voice-loudness.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { DEFAULT_V2_SUB } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { isVoiceVolume } from "../src/lib/background-music";
import { openStudio } from "./clip-studio-server";

const load = createRequire(resolve("scripts/verify-voice-loudness.ts"));
const hostile = [-1, 2.001, NaN, Infinity, false, "0", [], {}, "2,volume=9"];

async function server() {
  const studio = await openStudio(undefined, { charges: true });
  const api = load("../src/lib/mcp/edit-tools") as typeof import("../src/lib/mcp/edit-tools");
  const draft = load("../src/lib/mcp/pending-edit-draft") as typeof import("../src/lib/mcp/pending-edit-draft");
  const { buildBackgroundMusicAudioMix } = load("../src/lib/background-music.server") as typeof import("../src/lib/background-music.server");
  const track = "/music/calm.mp3";
  const music = { track, volume: 0.35, ducking: true };
  const fields = { captions: [{ text: "hello", startMs: 0, endMs: 5000, tag: "body" as const }],
    captionOverrides: {}, subtitleConfig: DEFAULT_V2_SUB, cardLen: "sentence", tailHoldMs: 0 };
  const config = { voiceVolume: 0.8, voiceFile: "/api/renders/voice.mp3", bgmFile: track };
  const preview = { config, voiceUrl: config.voiceFile, captions: fields.captions };
  const clip = await studio.clip({ lines: ["hello"], durationMs: 5000, config });
  const user = await studio.prisma.user.findUniqueOrThrow({ where: { id: clip.userId } });
  const jobId = clip.root.id;
  const state = () => api.getEditStateTool(user.id, jobId);
  const before = await state();
  assert("voiceVolume" in before && before.voiceVolume === 0.8);
  assert.deepEqual(before.allowed.voiceVolume, { min: 0, max: 2 });
  const source = await buildBackgroundMusicAudioMix(user.id, music, preview);
  assert(source.ok);
  assert.deepEqual(source.audioMix, { voiceFile: config.voiceFile, voiceVolume: 0.8, bgmFile: track,
    bgmVolume: 0.35, ducking: true, duckSegments: [{ startMs: 0, endMs: 5000 }] });
  const muted = await buildBackgroundMusicAudioMix(user.id, undefined, preview, 0);
  assert(muted.ok && !muted.audioMix.ducking && !muted.audioMix.duckSegments && muted.audioMix.bgmFile === track);
  const set = (args: object) => api.setBackgroundMusicTool(user.id, { jobId, ...args });
  const put = async (overlays: object, revision?: number) => clip.answer({ method: "PUT",
    path: `/api/editor-projects/${clip.id}/subtitle-draft`, query: "", body: { ...fields, freeOnly: true, overlays,
      baseJobId: jobId, expectedRevision: revision ?? (await clip.row()).pendingEditRevision } });
  for (const voiceVolume of hostile) {
    assert(!isVoiceVolume(voiceVolume));
    assert("code" in await set({ voiceVolume }));
    assert(!(await buildBackgroundMusicAudioMix(user.id, music, preview, voiceVolume)).ok);
    assert("code" in await api.batchEditVideoTool(user, { jobId, voiceVolume } as never));
    if (Number.isFinite(voiceVolume) || typeof voiceVolume !== "number") assert.equal((await put({ voiceVolume }))?.status, 400);
  }
  assert.equal((await clip.row()).pendingEditRevision, 0);
  // A web-only save keeps overlays on the project and words on the pending revision.
  const title = { enabled: true, headline: "TEST", startMs: 1000, durationMs: 3000, topPercent: 30, preset: "clean" };
  const patch = await clip.answer({ method: "PATCH", path: `/api/editor-projects/${clip.id}`, query: "",
    body: { draft: { voiceVolume: 0.65, headlineHook: title }, draftRevision: 1, expectedDraftRevision: 0 } });
  assert.equal(patch?.status, 200, JSON.stringify(patch));
  assert.equal((await put({}))?.status, 200);
  assert((await clip.draft())?.webOnly && (await clip.draft())?.voiceVolume === undefined);
  const web = await state();
  assert("voiceVolume" in web && web.voiceVolume === 0.65 && web.headlineHook?.startMs === 1000);
  assert("ok" in await set({ voiceVolume: 0 }));
  assert.equal((await clip.draft())?.backgroundMusic, undefined);
  const song = await studio.prisma.music.findFirstOrThrow();
  for (const change of [{ trackId: "none" }, { trackId: song.id }, { volume: 43 }, { ducking: true }]) {
    assert("ok" in await set(change));
    assert.equal((await clip.draft())?.voiceVolume, 0);
  }
  const rev = (await clip.row()).pendingEditRevision;
  assert.equal((await put({ headlineHook: { ...title, startMs: -1 } }))?.status, 400);
  assert.equal((await put({ voiceVolume: 0.25, headlineHook: { ...title, wholeClip: true } }))?.status, 200);
  assert.equal((await put({ voiceVolume: 1.3 }, rev))?.status, 409);
  const waiting = await clip.draft();
  assert(waiting && waiting.voiceVolume === 0.25 && waiting.headlineHook?.durationMs === 5000);
  assert.deepEqual(waiting.windowEdits, []);
  assert.equal(waiting.backgroundMusic?.volume, 0.43);
  assert.equal(draft.parsePendingEditDraft(JSON.stringify({ ...waiting, voiceVolume: "2" })), null);
  const view = await draft.pendingEditForWebResolved(user.id, await clip.row());
  assert.equal(view?.draft.voiceVolume, 0.25);
  assert("ok" in await api.discardEditsTool(user.id, jobId));
  assert.equal((await clip.draft())?.voiceVolume, 0.65);
  assert("ok" in await api.batchEditVideoTool(user, { jobId, voiceVolume: 2, headlineHookStartMs: 1500, disableBgm: true }));
  const sent = await api.exportVideoTool(user, jobId);
  assert("status" in sent, JSON.stringify(sent));
  await clip.goAnd(async () => {});
  const job = (await clip.jobs("export")).at(-1)!;
  assert.equal(job.status, "done", job.errorMessage ?? "");
  const input = JSON.parse(job.inputJson);
  assert(input.mcpMustBeFree && input.subtitleOverlayConfig.audioMix.voiceEdited);
  assert.equal(input.subtitleOverlayConfig.audioMix.voiceVolume, 2);
  assert.equal(input.subtitleOverlayConfig.headlineHook.startMs, 1500);
  assert.equal(JSON.parse((await clip.row()).draftJson!).voiceVolume, 2);
  assert.equal((await clip.jobs("create")).length, 1);
  const uploaded = await studio.clip({ lines: ["direct"], durationMs: 5000, uploaded: true });
  const direct = await api.getEditStateTool(uploaded.userId, uploaded.root.id);
  assert("voiceAvailable" in direct && !direct.voiceAvailable && !("voiceVolume" in direct.allowed));
  const refused = await api.setBackgroundMusicTool(uploaded.userId, { jobId: uploaded.root.id, voiceVolume: 0 });
  assert("code" in refused && refused.code === "invalid_input" && refused.message.includes("แยก"));
  const webRefusal = await uploaded.answer({ method: "PUT", path: `/api/editor-projects/${uploaded.id}/subtitle-draft`, query: "",
    body: { ...fields, baseJobId: uploaded.root.id, expectedRevision: 0, overlays: { voiceVolume: 2 } } });
  assert.equal(webRefusal?.status, 400);
  assert.match(JSON.stringify(webRefusal?.body), /voice_unavailable/);
  console.log("PASS voice capability, hostile input, web-only, CAS, overlay merge, discard and free MCP export");
}

async function audio() {
  const { withMovie, media, audioBytes } = await import("./timeline-render-fixture");
  function measure(file: string) {
    const bytes = media("-i", file, "-ss", "0.35", "-t", "0.5", "-ac", "2", "-ar", "48000", "-f", "f32le", "-");
    const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    let peak = 0, power = 0;
    for (const value of pcm) { peak = Math.max(peak, Math.abs(value)); power += value ** 2; }
    assert(peak < 0.99, `clipped ${peak}`);
    return Math.sqrt(power / pcm.length);
  }
  await withMovie(async ({ url, render }) => {
    const levels: number[] = [];
    let fastBytes: Buffer | undefined;
    for (const [fast, voiceVolume, loud] of [[true, 0], [true, 0.5], [true, 2], [false, 2], [true, 2, true]] as const) {
      const { video, companion } = await render({
        videoUrl: url + "/base.mp4", keywordPopups: [], durationInFrames: 36, dualTikTokExport: true,
        audioMix: { voiceFile: url + (loud ? "/loud.wav" : "/voice.wav"), voiceVolume, voiceEdited: true,
          bgmVolume: 0, ducking: false },
      }, fast);
      assert(companion);
      const ordinary = measure(video), tiktok = measure(companion);
      console.log({ fast, voiceVolume, loud, ordinary, tiktok });
      assert(Math.abs(ordinary - tiktok) < 0.012);
      if (voiceVolume === 0) assert(ordinary < 0.0001 && tiktok < 0.0001);
      if (loud) assert(ordinary > 0.4 && tiktok > 0.4);
      if (fast && !loud && voiceVolume === 2) fastBytes = audioBytes(video);
      if (!fast) assert(audioBytes(video).equals(fastBytes!));
      levels.push(ordinary);
    }
    assert(levels[1] > 0.015 && Math.abs(levels[2] / levels[1] - 4) < 0.1);
    // Equal-amplitude source tones. Muted speech leaves the music at its full
    // chosen gain, while the music-free file carries silence.
    const { video, companion } = await render({
      videoUrl: url + "/base.mp4", keywordPopups: [], durationInFrames: 60, dualTikTokExport: true,
      audioMix: { voiceFile: url + "/voice.wav", voiceVolume: 0, voiceEdited: true,
        bgmFile: url + "/music.wav", bgmVolume: 0.5, ducking: false },
    }, true);
    assert(companion && measure(companion) < 0.0001);
    assert(Math.abs(measure(video) - levels[1]) < 0.002);
  });
}

async function main() {
  if (process.argv.includes("--audio")) return audio();
  if (!process.argv.includes("--server")) execFileSync(process.execPath, ["--import", "tsx", process.argv[1], "--audio"], { stdio: "inherit" });
  await server();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
