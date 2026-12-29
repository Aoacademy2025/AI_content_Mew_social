/**
 * Where the red line is, and the one way to move it. The film follows: one jump at a time, and the next only when it has
 * arrived ("seeked"), because Chrome never arrives when it is sent elsewhere while it is still on its way.
 */
import type { TimelineClock } from "./types";

export type FilmClock = TimelineClock & {
  /** Stays inside the clip. */
  seek: (ms: number) => void;
  /** What the player says: where the film stands, and whether it runs. */
  follow: (given: { timeMs: number; playing: boolean }) => void;
  /** The clip got longer or shorter. */
  bound: () => void;
  /** Runs on without the film: the last picture that stays after the voice. `done`: at the end. */
  runOn: (done: () => void) => void;
  stop: () => void;
};

export function createFilmClock({ film, endMs, moved }: {
  film: () => HTMLVideoElement | null;
  endMs: () => number;
  /** The red line was sent elsewhere: the player is told, so that what lies over the film goes along. */
  moved: (ms: number) => void;
}): FilmClock {
  const listeners = new Set<() => void>();
  let ms = 0;
  /** Where the film is being sent. Null: it stands where the red line is. */
  let aim: number | null = null;
  let onItsWay: HTMLVideoElement | null = null;
  let frame = 0;
  /** It runs on without the film. */
  let alone = false;
  let told = -1;

  const stand = (next: number) => {
    const at = Math.round(Math.max(0, Math.min(endMs(), Number.isFinite(next) ? next : 0)));
    if (at === ms) return;
    ms = at;
    listeners.forEach((listener) => listener());
  };
  const wind = () => {
    const video = film();
    if (!video || aim === null || onItsWay === video) return;
    const to = Math.min(aim / 1_000, Number.isFinite(video.duration) ? video.duration : Infinity);
    let sent: number | null = null;
    if (!video.seeking) {
      if (Math.abs(video.currentTime - to) < .001) { aim = null; return; }
      sent = aim;
      video.currentTime = to;
      // Without a film in it, it keeps the time for when there is one.
      if (!video.seeking) { aim = null; return; }
    }
    onItsWay = video;
    const arrived = (event: Event) => {
      video.removeEventListener("seeked", arrived);
      video.removeEventListener("emptied", arrived);
      if (onItsWay === video) onItsWay = null;
      // A playing film is already past `to` when `seeked` fires; if the aim did not change, it has arrived.
      if (event.type === "seeked" && sent !== null && aim === sent) {
        aim = null;
        return;
      }
      wind();
    };
    video.addEventListener("seeked", arrived);
    video.addEventListener("emptied", arrived);
  };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; alone = false; };

  return {
    now: () => ms,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    seek: (next) => {
      stand(next);
      aim = ms;
      told = ms;
      moved(ms);
      wind();
    },
    follow: ({ timeMs, playing }) => {
      if (alone && !playing) return;
      if (playing) {
        if (alone) stop();
        if (frame) return;
        const step = () => {
          const video = film();
          if (video && aim === null && !video.seeking) stand(video.currentTime * 1_000);
          frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
        return;
      }
      stop();
      // A film that is still on its way says where it was.
      if (aim === null && timeMs !== told) { told = timeMs; stand(timeMs); }
    },
    bound: () => stand(ms),
    runOn: (done) => {
      stop();
      alone = true;
      let last = performance.now();
      const step = (at: number) => {
        stand(ms + at - last);
        last = at;
        if (ms >= endMs()) { stop(); done(); } else frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    },
    stop,
  };
}
