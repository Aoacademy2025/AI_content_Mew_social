/**
 * Round 2 as a person sees and hears it before anything is put into the clip (`docs/plans/2026-12-29-timeline-editor.md`,
 * task 13): the real player of the detailed editor on a film whose every picture has a colour of its own, with a sound at
 * the loudness of a finished film beside a much quieter voice file. What is on screen is measured in a picture of the page,
 * what is heard at the way out of the browser's sound.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-round2-preview.mts
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import type { Page } from "puppeteer";
import sharp from "sharp";
import { movementAtFrame, movementClock, type BrollMovement } from "../src/lib/broll-window-style";
import { getFfmpegPath } from "../src/lib/ffmpeg-path";
import { integratedLoudness } from "../src/lib/preview-loudness";
import { shoot } from "./clip-browser-harness.mts";
import type { StudioClip } from "./clip-studio-server.ts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

declare global { interface Window { heard: { wave: () => number[]; contexts: number } } }

const ffmpeg = getFfmpegPath();
const { studio, harness, check, until, visit, saved, act, undo, choose, command } = await openTimelineStudio();
const make = (...given: string[]) => execFileSync(ffmpeg, ["-v", "error", "-y", ...given]);

// ── The film, its pictures and its sounds ──────────────────────────────────

const COLOURS = ["#c02020", "#20a020", "#2030c0", "#c0a020", "#a020a0", "#20a0a0"];
const NEW = "#f0f0f0";
mkdirSync("public/music", { recursive: true });
const still = (name: string, colour: string) => {
  make("-f", "lavfi", "-i", `color=${colour.replace("#", "0x")}:s=1080x1920:r=5:d=1`, "-pix_fmt", "yuv420p", "-preset", "ultrafast", `stocks/${name}`);
  cpSync(`stocks/${name}`, `public/stocks/${name}`);
  return `/api/stocks/${name}`;
};
const STILLS = COLOURS.map((colour, at) => still(`broll-ai-colour-${at}.mp4`, colour));
/** Pink noise, brought to a loudness: 16 bit, one channel, never packed smaller (that would make it quieter). */
const RATE = 48_000;
const noise = execFileSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", `anoisesrc=c=pink:r=${RATE}:a=0.3:d=18:seed=7`, "-f", "f32le", "-ac", "1", "-"], { maxBuffer: 64_000_000 });
const samples = new Float32Array(noise.buffer.slice(noise.byteOffset, noise.byteOffset + noise.length));
const loudness = integratedLoudness([samples], RATE);
const at = (lufs: number) => samples.map((value) => value * 10 ** ((lufs - loudness) / 20));
const sound = (name: string, values: Float32Array) => { writeFileSync("sound.raw", Buffer.from(values.buffer, values.byteOffset, values.byteLength)); make("-f", "f32le", "-ar", String(RATE), "-ac", "1", "-i", "sound.raw", "-f", "wav", name); };
const rms = (values: Float32Array) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
const FILM = at(-14);
sound("film.wav", FILM);
sound("public/voice.mp3", at(-26));
sound("public/music/calm.mp3", at(-20));
/** What another program says of these files, one channel out of both speakers: the page reads them with our own. */
const measuredByFfmpeg = (file: string) => Number(/I:\s+(-?[\d.]+) LUFS\s+Threshold/.exec(spawnSync(ffmpeg, ["-hide_banner", "-i", file, "-af", "ebur128=dualmono=true", "-f", "null", "-"], { encoding: "utf8" }).stderr.split("Summary:").at(-1)!)![1]);
for (const [file, lufs] of [["film.wav", -14], ["public/voice.mp3", -26], ["public/music/calm.mp3", -20]] as const) assert.ok(Math.abs(measuredByFfmpeg(file) - lufs) <= .3, `${file}: ${measuredByFfmpeg(file)}`);
make(...COLOURS.flatMap((colour) => ["-f", "lavfi", "-t", "3", "-i", `color=${colour.replace("#", "0x")}:s=270x480:r=30`]), "-i", "film.wav",
  "-filter_complex", "[0][1][2][3][4][5]concat=n=6:v=1:a=0[v]", "-map", "[v]", "-map", "6:a", "-pix_fmt", "yuv420p", "-g", "15", "-c:a", "aac", "-b:a", "192k", "film.mp4");

async function clipOf(options: Partial<Parameters<typeof studio.clip>[0]> = {}): Promise<StudioClip> {
  const clip = await studio.clip({ ...CLIP, config: { brollTransition: "cut" }, windows: STILLS.map((src) => ({ src, stillImage: true })), ...options });
  const { videoUrl } = JSON.parse(clip.root.outputJson!) as { videoUrl: string };
  cpSync("film.mp4", `public/renders/${videoUrl.split("/").at(-1)}`);
  return clip;
}
const open = async (clip: StudioClip) => {
  const opened = await visit(clip, { film: "desktop" });
  await until(opened.page, () => window.clip.player.videoRef.current!.readyState >= 2);
  return opened;
};

// ── What is on screen ──────────────────────────────────────────────────────

/** Which of the colours stands in the upper part of the clip at this time. */
async function colourAt(page: Page, ms: number): Promise<string> {
  await act(page, ({ transport }, to) => transport.seek(to), ms);
  await until(page, () => [...document.querySelectorAll<HTMLVideoElement>(".te-stage-screen video")].every((video) => !video.seeking && video.readyState >= 2));
  const { x, y, width, height } = (await (await page.$(".te-stage-screen"))!.boundingBox())!;
  let last = "";
  // A picture that comes in is there a few frames later.
  for (let look = 0; look < 12; look += 1) {
    const data = await sharp(await page.screenshot({ clip: { x: x + width / 3, y: y + height * .52, width: width / 3, height: height * .06 } })).resize(1, 1).removeAlpha().raw().toBuffer();
    // The staged layer has the export grade. The solid-colour reference film has none.
    const near = [...COLOURS, NEW].map((colour) => [colour, Math.max(...[1, 3, 5].map((from, channel) =>
      Math.abs(parseInt(colour.slice(from, from + 2), 16) - data[channel]!)))] as const).sort((left, right) => left[1] - right[1])[0]!;
    const found = near[1] < 42 ? near[0] : `none of them (${[...data]})`;
    if (found === last) return found;
    last = found;
  }
  return last;
}
const colours = async (page: Page, ...times: number[]) => { const found = []; for (const time of times) found.push(await colourAt(page, time)); return found; };
const [RED, GREEN, BLUE, YELLOW, PINK] = COLOURS;

check("a split, another picture in its half, a delete and an undo are on screen at once, at their own times and nowhere else", async () => {
  const clip = await clipOf();
  const { page, close } = await open(clip);
  assert.deepEqual(await colours(page, 1_500, 4_500, 7_500, 10_500, 13_500, 16_500), COLOURS, "the film itself");
  assert.equal(await page.$("[data-staged-broll-preview]"), null, "nothing lies over a clip nobody has changed");
  await choose(page, "pictures", 1);
  await act(page, ({ transport }) => transport.seek(4_500));
  await command(page, "picture-split");
  assert.deepEqual(await colours(page, 4_000, 5_000), [GREEN, GREEN], "a split alone looks as before");
  await act(page, ({ picture }, src) => picture.choose(6, { kind: "stock", src, keyword: "ขาว", clipDuration: 1 }), still(`stock-${clip.userId}-window-pexels-00000000000000aa.mp4`, NEW));
  assert.deepEqual(await colours(page, 4_400, 4_600, 5_900, 6_100), [GREEN, NEW, NEW, BLUE]);
  await choose(page, "pictures", 4);
  await command(page, "picture-delete");
  assert.deepEqual(await colours(page, 8_500, 9_500, 11_900, 12_100), [BLUE, BLUE, BLUE, PINK], "the picture before it plays on");
  await choose(page, "pictures", 0);
  await command(page, "picture-delete");
  assert.deepEqual(await colours(page, 200, 2_900, 4_600), [GREEN, GREEN, NEW], "the next one begins sooner");
  await shoot(page, "round2-preview");
  for (let step = 0; step < 4; step += 1) await undo(page);
  assert.deepEqual(await colours(page, 1_500, 5_000, 10_500), [RED, GREEN, YELLOW]);
  assert.equal(await page.$("[data-staged-broll-preview]"), null);
  await close();
});

check("a movement goes the way of the renderer, from the first to the last frame, and a split does not start it again", async () => {
  const clip = await clipOf();
  const { page, close } = await open(clip);
  await choose(page, "pictures", 1);
  const camera = async (ms: number) => {
    await act(page, ({ transport }, to) => transport.seek(to), ms);
    return page.evaluate(() => { const box = document.querySelector<HTMLElement>("[data-movement]"); return box && [box.dataset.movement, box.style.transform, box.style.transformOrigin]; });
  };
  const drawn = (movement: BrollMovement, ms: number, window = { start: 3, end: 6 }) => {
    const { scale, x, y } = movementAtFrame(movementClock({ movement, movementStart: 3, movementEnd: 6, ...window }, 30)!, Math.floor(ms * .03 + .001) - window.start * 30);
    const round = (value: number) => Number(value.toPrecision(5));
    return [movement, round(scale), round(100 * x), round(100 * y)];
  };
  const read = (found: Awaited<ReturnType<typeof camera>>) => found && [found[0], ...`${found[1]} ${found[2]}`.match(/-?[\d.]+(?:e-?\d+)?/g)!.slice(0, 3).map((value) => Number(Number(value).toPrecision(5)))];
  for (const movement of ["in", "out", "left", "right", "up", "still"] as const) {
    await until(page, () => window.model.picture.movement !== null);
    await act(page, ({ picture }, to) => picture.movement!.set(to), movement);
    for (const ms of [3_000, 4_500, 5_950]) assert.deepEqual(read(await camera(ms)), drawn(movement, ms), `${movement} at ${ms}`);
  }
  assert.equal(await camera(2_900), null, "only its own picture moves");
  assert.equal(await camera(6_050), null);
  await act(page, ({ picture }) => picture.movement!.set("in"));
  await camera(4_500);
  await command(page, "picture-split");
  for (const ms of [4_400, 4_600, 5_900]) assert.deepEqual(read(await camera(ms)), drawn("in", ms), `the camera goes on through the cut at ${ms}`);
  await close();
});

check("a late headline comes at its start and goes at its end; the subtitles wait only then; over the whole clip it stays to the held end", async () => {
  const clip = await clipOf();
  const { page, close } = await open(clip);
  await act(page, ({ subtitle, headline }) => { subtitle.set({ verticalPos: 20 }); headline.set({ headline: "แมวครองโลก", enabled: true, topPercent: 20, durationMs: 4_000, timeChosen: true, startMs: 5_000 }); });
  const at = async (ms: number) => {
    await act(page, ({ transport }, to) => transport.seek(to), ms);
    await until(page, () => !window.clip.player.videoRef.current!.seeking);
    await act(page, () => new Promise((done) => setTimeout(done, 60)));
    return page.evaluate(() => {
      const title = document.querySelector<HTMLElement>("[data-headline-hook-preview]");
      const words = document.querySelector<HTMLElement>(".te-stage-sub-drag")!;
      return [!!title && title.checkVisibility({ opacityProperty: true }), words.innerText.trim() !== ""];
    });
  };
  assert.deepEqual([await at(500), await at(4_700), await at(5_600), await at(8_500), await at(9_400)],
    [[false, true], [false, true], [true, false], [true, false], [false, true]], "[headline, subtitles]");
  await act(page, ({ headline, picture }) => { headline.wholeClip!.set(true); picture.setTailHoldMs(2_000); });
  assert.deepEqual([(await at(500))[0], (await at(16_000))[0], (await at(17_900))[0]], [true, true, true]);
  await act(page, ({ transport }) => transport.seek(19_500));
  assert.equal(await page.evaluate(() => !!document.querySelector<HTMLElement>("[data-headline-hook-preview]")?.checkVisibility({ opacityProperty: true })), true, "in the held end too");
  await close();
});

// ── What is heard ──────────────────────────────────────────────────────────

/** Everything that Web Audio gives to the speakers is measured on its way. */
const listening = () => {
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...given: unknown[]) => unknown;
  let ear: AnalyserNode | null = null;
  window.heard = {
    contexts: 0,
    /** Its energy now, from when to when in the clip. */
    wave: () => {
      const { currentTime } = window.clip.player.videoRef.current!;
      if (!ear) return [0, currentTime, currentTime];
      const wave = new Float32Array(ear.fftSize);
      ear.getFloatTimeDomainData(wave);
      return [wave.reduce((sum, value) => sum + value * value, 0) / wave.length, currentTime - wave.length / ear.context.sampleRate, currentTime];
    },
  };
  AudioNode.prototype.connect = function (this: AudioNode, ...given: unknown[]) {
    if (given[0] instanceof AudioDestinationNode && !(this.context instanceof OfflineAudioContext)) {
      window.heard.contexts += 1;
      ear = new AnalyserNode(this.context, { fftSize: 32_768 });
      connect.call(this, ear);
    }
    return connect.apply(this, given);
  } as never;
};
const listen = (page: Page) => page.evaluate(listening);
type Heard = { film: number; graph: number };
/** Plays two seconds from here and tells what the film gives by itself and what comes beside it, as levels of the film in the
 *  very same stretches of the clip: noise is not equally loud all the time. */
async function hear(page: Page, from = 1_000): Promise<Heard> {
  await act(page, ({ transport }, to) => { transport.pause(); transport.seek(to); }, from);
  await act(page, ({ transport }) => transport.toggle());
  await until(page, () => window.clip.player.playing);
  const found = await page.evaluate(async () => {
    const video = window.clip.player.videoRef.current!;
    const waves = [];
    // One second for the voice to take over, then stretches of 0.7 s that lie side by side.
    for (const wait of [1_700, 700, 700]) {
      await new Promise((done) => setTimeout(done, wait));
      waves.push(window.heard.wave());
    }
    return { film: video.muted ? 0 : video.volume, waves, playing: !video.paused };
  });
  await act(page, ({ transport }) => transport.pause());
  assert.ok(found.playing);
  const graph = found.waves.reduce((sum, [energy]) => sum + energy!, 0);
  const film = found.waves.reduce((sum, [, start, end]) => sum + (end! > start! ? rms(FILM.subarray(Math.round(start! * RATE), Math.round(end! * RATE))) ** 2 : 0), 0);
  return { film: found.film, graph: graph && Math.sqrt(graph / film) };
}
const dB = (ratio: number) => 20 * Math.log10(ratio);
const near = (found: number, wanted: number, tolerance: number, words: string) => assert.ok(Math.abs(dB(found / wanted)) <= tolerance, `${words}: ${dB(found).toFixed(1)} dB of the film, wanted ${dB(wanted).toFixed(1)}`);
const voice = (page: Page, level: number) => act(page, ({ music }, to) => music.voiceVolume!.set(to), level);

check("the voice: no jump at the first touch, louder is louder, quieter is quieter, mute is mute, and untouched the film plays as ever", async () => {
  const clip = await clipOf();
  const { page, close } = await open(clip);
  await listen(page);
  assert.deepEqual([await hear(page), await page.evaluate(() => window.heard.contexts)], [{ film: 1, graph: 0 }, 0], "the film alone, and nothing new is made");
  await voice(page, .99);
  await hear(page);
  const touched = await hear(page);
  assert.equal(touched.film, 0);
  near(touched.graph, 1, 1.2, "just touched");
  await voice(page, .5);
  const half = await hear(page);
  near(half.graph, .5, 1.2, "half");
  near(half.graph / touched.graph, .5 / .99, .6, "half of what it was");
  await voice(page, 1.5);
  const louder = await hear(page);
  assert.ok(dB(louder.graph / touched.graph) > 2, `louder: ${dB(louder.graph / touched.graph)}`);
  await voice(page, 0);
  const mute = await hear(page);
  assert.ok(mute.film === 0 && mute.graph < .001, `mute: ${JSON.stringify(mute)}`);
  await voice(page, 1);
  assert.equal((await hear(page)).film, 1, "back at the level it was made with the film plays again");
  await saved(page);
  await close();
});

check("the voice keeps its level through a song, no song, undo and a reload, and a song alone does not make it another", async () => {
  const clip = await clipOf();
  const { page, close, again } = await open(clip);
  await listen(page);
  await voice(page, 1.5);
  await hear(page);
  const chosen = (await hear(page)).graph;
  assert.ok(dB(chosen) > 2, `louder than the film: ${dB(chosen)}`);
  const same = async (words: string) => {
    const now = await hear(page);
    assert.equal(now.film, 0, words);
    near(now.graph, chosen, 1, words);
  };
  // Quiet enough beside the voice to change next to nothing.
  await act(page, ({ music }) => music.set({ track: "/music/calm.mp3", volume: .1, ducking: true }));
  await same("beside a song");
  await act(page, ({ music }) => music.set({ track: null }));
  await same("with no song again");
  await undo(page);
  await same("undone to the song");
  await undo(page);
  await same("undone to no song ever chosen");
  await act(page, ({ music }) => music.set({ track: null }));
  await saved(page);
  await page.evaluateOnNewDocument(listening);
  await again();
  await hear(page);
  await same("after a reload");
  // The voice as it was made, beside a song: touching its level is no jump.
  await voice(page, 1);
  await act(page, ({ music }) => music.set({ track: "/music/calm.mp3", volume: .1, ducking: true }));
  await hear(page);
  const alone = (await hear(page)).graph;
  near(alone, 1, 1.2, "a song beside the voice as it was made");
  await voice(page, .99);
  near((await hear(page)).graph, alone, .6, "just touched beside a song");
  await close();
});

check("a song beside a muted voice is not lowered as if somebody spoke", async () => {
  const clip = await clipOf();
  const { page, close } = await open(clip);
  await listen(page);
  await act(page, ({ music }) => music.set({ track: "/music/calm.mp3", volume: .5, ducking: true }));
  await voice(page, 0);
  await hear(page);
  const lowered = (await hear(page)).graph;
  await act(page, ({ music }) => music.set({ ducking: false }));
  const free = (await hear(page)).graph;
  near(lowered, free, .8, "with and without lowering");
  assert.ok(free > .05, "the song is there");
  await close();
});

check("without Web Audio it still plays: quieter is quieter, mute is mute, louder is at least the film", async () => {
  const clip = await clipOf();
  const { page, close } = await open(clip);
  await page.evaluate(() => {
    window.heard = { contexts: 0, wave: () => [0, 0, 0] };
    for (const name of ["AudioContext", "webkitAudioContext", "OfflineAudioContext"]) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
  await voice(page, .5);
  assert.equal((await hear(page)).film, .5);
  await voice(page, 1.5);
  assert.equal((await hear(page)).film, 1);
  await voice(page, 0);
  assert.equal((await hear(page)).film, 0);
  await close();
});

await harness.finish();
