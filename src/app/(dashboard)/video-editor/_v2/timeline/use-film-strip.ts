import { useEffect, useState } from "react";
import type { FilmStrip } from "./types";

type Frame = { strip: FilmStrip; paint: Set<(url: string) => void> };

/** One reader per timeline. Tiles subscribe only while visible. In particular, a new
 * request during a seek changes the queue, never the video's currentTime. */
function reader() {
  const wanted = new Map<string, Frame>();
  const frames = new Map<string, string>();
  let video: HTMLVideoElement | undefined;
  let source = "";
  let stop: (() => void) | undefined;
  let paused = true;
  let running = false;
  let generation = 0;

  function release() {
    stop?.();
    if (!video) return;
    video.removeAttribute("src");
    video.load();
    video = undefined;
    source = "";
  }

  function wait(media: HTMLVideoElement, name: "loadeddata" | "seeked", run: () => void) {
    return new Promise<boolean>((resolve) => {
      const done = (success: boolean) => {
        clearTimeout(timer);
        media.removeEventListener(name, ready);
        media.removeEventListener("error", failed);
        stop = undefined;
        resolve(success);
      };
      const ready = () => done(true), failed = () => done(false);
      const timer = setTimeout(failed, 8000);
      stop = failed;
      media.addEventListener(name, ready);
      media.addEventListener("error", failed);
      try { run(); } catch { failed(); }
    });
  }

  function capture(media: HTMLVideoElement) {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = Math.max(1, Math.min(256, Math.round(96 * media.videoHeight / media.videoWidth)));
    canvas.getContext("2d")!.drawImage(media, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", .76);
  }

  async function read({ src, startSec }: FilmStrip): Promise<string> {
    const media = video ??= document.createElement("video");
    if (source !== src) {
      source = src;
      media.muted = true;
      media.playsInline = true;
      media.crossOrigin = "anonymous";
      if (!await wait(media, "loadeddata", () => { media.src = src; })) return "";
    }
    if (paused || media !== video || !media.videoWidth) return "";
    // loadeddata alone can still give a black canvas in Chromium. Seek even
    // for the first cell and for the fallback, before reading any pixels.
    const time = Math.max(.001, Math.min(startSec, media.duration - .04));
    if (await wait(media, "seeked", () => { media.currentTime = time; })) {
      try { return capture(media); } catch { /* try the first frame below */ }
    }
    if (media !== video) return "";
    // Never start a second seek on a timed-out reader.
    release();
    if (paused || time === .001) return "";
    return frames.get(key({ src, startSec: 0 })) ?? read({ src, still: false, startSec: 0 });
  }

  const key = ({ src, startSec }: Pick<FilmStrip, "src" | "startSec">) => JSON.stringify([src, startSec]);
  async function drain() {
    if (running || paused) return;
    running = true;
    while (!paused && wanted.size) {
      const [id, { strip }] = wanted.entries().next().value!;
      const started = generation;
      let url = "";
      try { url = await read(strip); } catch { /* unreadable media keeps the row colour */ }
      if (started !== generation) break;
      if (!wanted.has(id)) continue;
      if (frames.size >= 120) frames.delete(frames.keys().next().value!);
      frames.set(id, url);
      wanted.get(id)!.paint.forEach(paint => paint(url));
      wanted.delete(id);
    }
    running = false;
    if (!paused && wanted.size) void drain();
  }
  return {
    play(playing: boolean) {
      paused = playing;
      if (playing) { generation++; release(); }
      else void drain();
    },
    watch(strip: FilmStrip, paint: (url: string) => void) {
      const id = key(strip);
      if (frames.has(id)) {
        paint(frames.get(id)!);
        return;
      }
      const frame = wanted.get(id) ?? { strip, paint: new Set() };
      frame.paint.add(paint);
      wanted.set(id, frame);
      void drain();
      return () => {
        frame.paint.delete(paint);
        if (!frame.paint.size && wanted.get(id) === frame) wanted.delete(id);
      };
    },
  };
}
export type StripReader = ReturnType<typeof reader>;

export function useFilmStrip(playing: boolean) {
  const [film] = useState(reader);
  useEffect(() => {
    film.play(playing);
    return () => film.play(true);
  }, [film, playing]);
  return film;
}
