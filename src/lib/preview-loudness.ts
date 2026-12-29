/**
 * How loud a file is (integrated loudness, ITU-R BS.1770), measured in the browser. The film of a clip is near -14 LUFS and
 * its voice file is not, so a voice that plays beside the film has to be brought there first (ADR 0076).
 */

/** What every finished file is brought to (`LOUDNESS_TARGET_I` of `loudness-normalize.ts`). */
export const FILM_LUFS = -14;
/** A lower rate loses the high tones, up to 1.4 dB. A longer voice is read at it all the same: a third of the memory. */
const MEASURED_AT_HZ = 48_000;
const LONG_AT_HZ = 16_000;
const LONG_SECONDS = 180;
/** A longer voice would fill the memory of a phone. Without a number the film itself is played. */
const MOST_BYTES = 60_000_000;
const MOST_SECONDS = 900;

/** The two filters of the standard, for any rate. */
function weightedLike(rate: number) {
  const shelfAt = Math.tan(Math.PI * 1681.974450955533 / rate), shelfQ = 0.7071752369554196;
  const high = 10 ** (3.999843853973347 / 20), band = high ** 0.4996667741545416;
  const s0 = 1 + shelfAt / shelfQ + shelfAt * shelfAt;
  const passAt = Math.tan(Math.PI * 38.13547087602444 / rate), passQ = 0.5003270373238773;
  const p0 = 1 + passAt / passQ + passAt * passAt;
  return [
    [(high + band * shelfAt / shelfQ + shelfAt * shelfAt) / s0, 2 * (shelfAt * shelfAt - high) / s0, (high - band * shelfAt / shelfQ + shelfAt * shelfAt) / s0,
      2 * (shelfAt * shelfAt - 1) / s0, (1 - shelfAt / shelfQ + shelfAt * shelfAt) / s0],
    [1, -2, 1, 2 * (passAt * passAt - 1) / p0, (1 - passAt / passQ + passAt * passAt) / p0],
  ];
}

/** In LUFS. One channel counts twice: it comes out of both speakers. -Infinity: silent. */
export function integratedLoudness(channels: readonly Float32Array[], rate: number): number {
  const step = Math.round(rate / 10);
  const steps = Math.floor((channels[0]?.length ?? 0) / step);
  const power = new Float64Array(steps);
  for (const samples of channels) {
    const [shelf, pass] = weightedLike(rate);
    let [x1, x2, y1, y2, z1, z2] = [0, 0, 0, 0, 0, 0];
    for (let at = 0; at < steps; at += 1) {
      let sum = 0;
      for (let i = at * step; i < (at + 1) * step; i += 1) {
        const x = samples[i];
        const y = shelf[0] * x + shelf[1] * x1 + shelf[2] * x2 - shelf[3] * y1 - shelf[4] * y2;
        const z = y - 2 * y1 + y2 - pass[3] * z1 - pass[4] * z2;
        x2 = x1; x1 = x; y2 = y1; y1 = y; z2 = z1; z1 = z;
        sum += z * z;
      }
      power[at] += sum / step * (channels.length === 1 ? 2 : 1);
    }
  }
  const lufs = (mean: number) => -0.691 + 10 * Math.log10(mean);
  // Blocks of 0.4 s, one every 0.1 s.
  const blocks = Array.from({ length: Math.max(0, steps - 3) }, (_, at) => (power[at] + power[at + 1] + power[at + 2] + power[at + 3]) / 4);
  const mean = (list: number[]) => list.reduce((sum, value) => sum + value, 0) / list.length;
  const heard = blocks.filter((block) => lufs(block) > -70);
  if (!heard.length) return -Infinity;
  const gate = lufs(mean(heard)) - 10;
  return lufs(mean(heard.filter((block) => lufs(block) > gate)));
}

/** The file, or null when it is too big. The length a server names need not be true. */
async function bytesOf(answer: Response): Promise<Blob | null> {
  if (Number(answer.headers.get("content-length") ?? 0) > MOST_BYTES) return null;
  const reader = answer.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts);
    size += value.byteLength;
    if (size > MOST_BYTES) {
      void reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
}

/** In seconds, read before the whole sound is unpacked. NaN: it does not say. */
function lengthOf(file: Blob): Promise<number> {
  const address = URL.createObjectURL(file);
  const audio = new Audio();
  return new Promise<number>((resolve) => {
    audio.preload = "metadata";
    audio.onloadedmetadata = () => resolve(audio.duration);
    audio.onerror = () => resolve(NaN);
    setTimeout(resolve, 5_000, NaN);
    audio.src = address;
  }).finally(() => {
    audio.removeAttribute("src");
    URL.revokeObjectURL(address);
  });
}

/** Throws when it may go better another time. */
async function measure(src: string): Promise<number | null> {
  // From another place it may not go through Web Audio: it would come out silent. So it is not even asked for, and a
  // redirect to another place is an error of `fetch` itself.
  if (new URL(src, location.href).origin !== location.origin) return null;
  const answer = await fetch(src, { mode: "same-origin" });
  if (!answer.ok) {
    if (answer.status >= 500 || answer.status === 429 || answer.status === 408) throw new Error(`voice not read: ${answer.status}`);
    return null;
  }
  const file = await bytesOf(answer);
  const seconds = file ? await lengthOf(file) : NaN;
  if (!file || !(seconds <= MOST_SECONDS)) return null;
  const bytes = await file.arrayBuffer();
  const decode = (rate: number) => new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes.slice(0));
  const sound = await decode(seconds > LONG_SECONDS ? LONG_AT_HZ : MEASURED_AT_HZ).catch(() => decode(44_100)).catch(() => null);
  if (!sound) return null;
  const lufs = integratedLoudness(Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, at) => sound.getChannelData(at)), sound.sampleRate);
  return Number.isFinite(lufs) ? lufs : null;
}

const measured = new Map<string, Promise<number | null>>();

/** Null: it cannot be read here. Each file is measured once; one that could not be reached is asked for again next time. */
export function measuredLoudness(src: string): Promise<number | null> {
  const known = measured.get(src) ?? measure(src).catch(() => { measured.delete(src); return null; });
  measured.set(src, known);
  return known;
}

/** Brings a voice of this loudness, played at `made`, to the level of the film. */
export function gainToFilm(lufs: number, made: number): number {
  return Math.min(8, Math.max(0.1, 10 ** ((FILM_LUFS - lufs) / 20) / (made > 0 ? made : 1)));
}
