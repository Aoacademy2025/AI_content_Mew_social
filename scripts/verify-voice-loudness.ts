// node --conditions=react-server --import tsx scripts/verify-voice-loudness.ts
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
  const { encodeEditorProjectDraft } = load("../src/lib/editor-projects") as typeof import("../src/lib/editor-projects");
  assert.throws(() => encodeEditorProjectDraft({ voiceVolume: Infinity }), /invalid_voice_volume/);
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
  assert.equal(before.voiceBaseVolume, 0.8);
  assert.deepEqual(before.allowed.voiceVolume, { min: 0, max: 2 });
  const source = await buildBackgroundMusicAudioMix(user.id, music, preview);
  assert(source.ok);
  assert.deepEqual(source.audioMix, { voiceFile: config.voiceFile, voiceVolume: 0.8, bgmFile: track,
    bgmVolume: 0.35, ducking: true, duckSegments: [{ startMs: 0, endMs: 5000 }] });
  assert.deepEqual(await buildBackgroundMusicAudioMix(user.id, music, preview, 0.8), source);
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
  assert.equal(input.subtitleOverlayConfig.audioMix.voiceBaseVolume, 0.8);
  assert.equal(input.subtitleOverlayConfig.headlineHook.startMs, 1500);
  assert.equal(JSON.parse((await clip.row()).draftJson!).voiceVolume, 2);
  assert.equal((await clip.jobs("create")).length, 1);

  clip.rest();
  const replacement = await studio.prisma.videoJob.create({
    data: { type: "create", userId: user.id, projectId: clip.id, status: "queued", inputJson: "{}" },
  });
  async function save(script: string, voiceVolume: unknown) {
    const revision = (await clip.row()).draftRevision;
    return clip.answer({ method: "PATCH", path: `/api/editor-projects/${clip.id}`, query: "",
      body: { draft: { script, voiceVolume }, draftRevision: revision + 1, expectedDraftRevision: revision } });
  }
  for (const status of ["queued", "failed", "absent"]) {
    if (status === "failed") await studio.prisma.videoJob.update({ where: { id: replacement.id }, data: { status } });
    await studio.prisma.editorProject.update({ where: { id: clip.id }, data: { activeJobId: status === "absent" ? null : replacement.id } });
    const script = "new text " + status;
    const saved = await save(script, 2);
    assert.equal(saved?.status, 200, JSON.stringify(saved));
    const changed = await save("refused", 1.5);
    assert.equal(changed?.status, 400);
    assert.match(JSON.stringify(changed?.body), /voice_unavailable/);
    for (const invalid of ["2", 2.5]) assert.equal((await save("invalid", invalid))?.status, 400);
    assert.deepEqual(JSON.parse((await clip.row()).draftJson!), { script, voiceVolume: 2 });
  }
  assert.equal((await save("clear", null))?.status, 200);
  assert.deepEqual(JSON.parse((await clip.row()).draftJson!), { script: "clear" });

  const reset = await studio.clip({ lines: ["hello"], durationMs: 5000, config: { voiceVolume: 0.8, sfxMode: "subtle" } });
  assert("ok" in await api.setBackgroundMusicTool(reset.userId, { jobId: reset.root.id, voiceVolume: 0.8 }));
  const resetDraft = (await reset.draft())!;
  const base = JSON.parse(reset.root.outputJson!);
  const unchanged = { ...resetDraft, voiceVolume: undefined };
  assert.deepEqual(draft.toBurnConfig(resetDraft, base), draft.toBurnConfig(unchanged, base));
  assert.deepEqual(draft.toEditorSnapshotDraft(resetDraft, base.preview), draft.toEditorSnapshotDraft(unchanged, base.preview));
  const resetUser = await studio.prisma.user.findUniqueOrThrow({ where: { id: reset.userId } });
  assert("status" in await api.exportVideoTool(resetUser, reset.root.id));
  const resetInput = JSON.parse((await reset.jobs("export"))[0]!.inputJson);
  assert.equal(resetInput.subtitleOverlayConfig.audioMix, undefined);

  const uploaded = await studio.clip({ lines: ["direct"], durationMs: 5000, uploaded: true, draft: { voiceVolume: 0.4 } });
  const direct = await api.getEditStateTool(uploaded.userId, uploaded.root.id);
  assert("voiceAvailable" in direct && !direct.voiceAvailable && !("voiceVolume" in direct.allowed));
  const refused = await api.setBackgroundMusicTool(uploaded.userId, { jobId: uploaded.root.id, voiceVolume: 0 });
  assert("code" in refused && refused.code === "invalid_input" && refused.message.includes("แยก"));
  const webRefusal = await uploaded.answer({ method: "PUT", path: `/api/editor-projects/${uploaded.id}/subtitle-draft`, query: "",
    body: { ...fields, baseJobId: uploaded.root.id, expectedRevision: 0, overlays: { voiceVolume: 2 } } });
  assert.equal(webRefusal?.status, 400);
  assert.match(JSON.stringify(webRefusal?.body), /voice_unavailable/);
  await studio.prisma.editorProject.update({ where: { id: uploaded.id }, data: { draftJson: "{" } });
  const requestExport = (idempotencyKey: string) => uploaded.answer({ method: "POST", path: "/api/videos/jobs", query: "",
    body: { mode: "export", sourceJobId: uploaded.root.id, idempotencyKey,
      subtitleOverlayConfig: { videoUrl: JSON.parse(uploaded.root.outputJson!).videoUrl, keywordPopups: [], durationInFrames: 150 },
      voiceVolume: 0.4 } });
  const broken = await requestExport("broken-voice-export");
  assert.equal(broken?.status, 400, JSON.stringify(broken));
  assert.match(JSON.stringify(broken?.body), /voice_unavailable/);
  await studio.prisma.editorProject.update({ where: { id: uploaded.id }, data: { draftJson: '{"voiceVolume":0.4}' } });
  const stale = await requestExport("stale-voice-export");
  assert(stale && stale.status < 300, JSON.stringify(stale));
  assert.equal(JSON.parse((await uploaded.jobs("export"))[0]!.inputJson).subtitleOverlayConfig.audioMix, undefined);
  console.log("PASS project saves during replacement, null reset, source gain reuse and obsolete project gain");
  console.log("PASS voice capability, hostile input, web-only, CAS, overlay merge, discard and free MCP export");
}

async function audio() {
  const { withMovie, media, audioBytes } = await import("./timeline-render-fixture");
  const { buildBackgroundMusicAudioMix } = await import("../src/lib/background-music.server");
  function measure(file: string) {
    const report = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af",
      "loudnorm=I=-14:TP=-1.5:print_format=json", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    assert.equal(report.status, 0, report.stderr.toString());
    const stats = JSON.parse(report.stderr.toString().match(/\{[^{}]+\}/g)!.at(-1)!);
    const db = (value: string) => value === "-inf" ? -Infinity : Number(value);
    return { level: db(stats.input_i), peak: db(stats.input_tp) };
  }
  function tone(file: string, hz: number) {
    const bytes = media("-i", file, "-ss", "0.4", "-t", "0.5", "-ac", "2", "-ar", "48000", "-f", "f32le", "-");
    const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
    let x = 0, y = 0;
    for (let i = 0; i < pcm.length / 2; i++) {
      const phase = i * 2 * Math.PI * hz / 48000;
      x += pcm[2 * i] * Math.cos(phase);
      y += pcm[2 * i] * Math.sin(phase);
    }
    return Math.hypot(x, y) * 4 / pcm.length;
  }
  await withMovie(async ({ url, dir, render }) => {
    const sources = [["quiet", -22, 15], ["normal", -17, 12], ["loud", -11, 6]] as const;
    for (const [name, target, minimumCrest] of sources) {
      const { level, peak } = measure(resolve(dir, name + ".wav"));
      console.log("SOURCE", name, level, peak, "crest", (peak - level).toFixed(2));
      assert(Math.abs(level - target) < 0.5 && peak - level >= minimumCrest, JSON.stringify({ name, level, peak }));
    }
    for (const [name] of sources) for (const music of [false, true]) {
      const voiceFile = url + "/" + name + ".wav";
      const bgmFile = "/music/calm.mp3";
      const preview = { config: { voiceFile, bgmFile, voiceVolume: 1 }, voiceUrl: voiceFile,
        captions: [{ text: "test", startMs: 0, endMs: 5000 }] };
      const rows = [];
      for (const level of [undefined, 0.5, 1, 1.05, 1.5, 2, 0]) {
        // Keep a fixed music choice (including an explicit "none") while editing only voice.
        const mix = await buildBackgroundMusicAudioMix("", { track: music ? bgmFile : null, volume: 0.4, ducking: false }, preview, level);
        assert(mix.ok);
        const audioMix = { ...mix.audioMix, ...(music ? { bgmFile: url + "/music.wav" } : {}) };
        const props = { videoUrl: url + "/base.mp4", keywordPopups: [], durationInFrames: 150, dualTikTokExport: true, audioMix };
        const { video, companion } = await render(props, true);
        assert(companion);
        const files = [video, companion];
        const readings = files.map(measure);
        for (const file of files) {
          const rate = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries",
            "stream=sample_rate", "-of", "csv=p=0", file], { encoding: "utf8" });
          assert.equal(rate.trim(), "48000");
        }
        console.log("LUFS", name, music ? "music" : "dry", level ?? "original", ...readings.flatMap(r => [r.level, r.peak]));
        const voice = tone(video, 440), bed = tone(video, 880);
        rows.push({ readings, files, audioMix, voice, bed });
        if (level === 2 && name === "normal" && music) {
          const fallback = await render(props, false);
          assert(fallback.companion);
          for (const [i, file] of [fallback.video, fallback.companion].entries()) {
            assert(audioBytes(file).equals(audioBytes(files[i])));
          }
        }
      }
      const [original, half, reset, small, medium, double, mute] = rows;
      assert.deepEqual(reset.audioMix, original.audioMix);
      for (let i = 0; i < 2; i++) {
        assert(audioBytes(reset.files[i]).equals(audioBytes(original.files[i])));
        const baseline = original.readings[i].level;
        assert(half.readings[i].level < baseline - 2, JSON.stringify({ name, music, i, baseline, half: half.readings[i] }));
        assert(Math.abs(baseline + 14) < 0.6);
        let last = -Infinity;
        for (const row of [small, medium, double]) {
          const level = row.readings[i].level;
          assert(level >= baseline - 0.6 && level >= last - 0.1, JSON.stringify({ name, music, i, level, baseline, last }));
          last = level;
        }
        for (const row of rows) assert(row.readings[i].peak <= -1, JSON.stringify({ name, music, i, reading: row.readings[i] }));
        if (i || !music) assert.equal(mute.readings[i].level, -Infinity);
      }
      assert(mute.voice < 0.0001);
      if (music) {
        assert(medium.voice / medium.bed > 1.4 * original.voice / original.bed);
        assert(Math.abs(20 * Math.log10(mute.bed / original.bed)) < 0.6);
      }
    }
    const hot = await render({ videoUrl: url + "/base.mp4", keywordPopups: [], durationInFrames: 60, dualTikTokExport: true,
      audioMix: { voiceFile: url + "/hot.wav", voiceVolume: 2, voiceEdited: true, voiceBaseVolume: 1, bgmVolume: 0, ducking: false } }, true);
    assert(hot.companion);
    for (const file of [hot.video, hot.companion]) {
      const { level, peak } = measure(file);
      console.log("Peak-limited", level, peak);
      // A 22 ms burst far above the rest of the sound. ffmpeg 6.1 leaves its peak at -1.7 dB, 4.4 of production at -2.6 dB.
      assert(peak <= -1 && peak > -3);
    }
  });
}

async function main() {
  if (process.argv.includes("--audio")) return audio();
  if (!process.argv.includes("--server")) execFileSync(process.execPath, ["--import", "tsx", process.argv[1], "--audio"], { stdio: "inherit" });
  await server();
}
main().catch(error => { console.error(error); process.exitCode = 1; });
