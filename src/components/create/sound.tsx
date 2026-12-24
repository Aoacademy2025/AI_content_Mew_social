"use client";

/** One sound at a time on this page: a voice sample or a track of the music library. */
import { useSyncExternalStore } from "react";
import { KitIcon } from "./kit";

let sound: { audio: HTMLAudioElement; url: string } | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** `only`: stop it only if it is this one. */
export function stopSound(only?: string) {
  if (!sound || (only && sound.url !== only)) return;
  sound.audio.pause();
  sound = null;
  changed();
}

function toggle(url: string) {
  const playing = sound?.url === url;
  stopSound();
  if (playing) return;
  const audio = new Audio(url);
  const now = { audio, url };
  sound = now;
  const over = () => { if (sound === now) stopSound(); };
  audio.onended = over;
  audio.onerror = over;
  void audio.play().catch(over);
  changed();
}

export function SoundButton({ url, label, className }: { url: string; label: string; className: string }) {
  const playing = useSyncExternalStore(subscribe, () => sound?.url === url, () => false);
  return (
    <button type="button" className={className} aria-pressed={playing} aria-label={label} onClick={() => toggle(url)}>
      <KitIcon name={playing ? "stop" : "play"} />
    </button>
  );
}
