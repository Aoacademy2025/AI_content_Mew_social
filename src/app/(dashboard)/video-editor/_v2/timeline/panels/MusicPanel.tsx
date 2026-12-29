"use client";

import { useEffect, useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import { backgroundMusicTrackPath } from "@/lib/background-music";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { isMusicMood, MUSIC_MOOD_LABELS } from "@/lib/music-mood";
import { MoreSettings } from "../MoreSettings";
import { press, type PanelProps } from "../types";
import { Level, NoneIcon, Toggle } from "./ToolControls";
import "./tools.css";

type Track = { filename: string; title: string; mood?: string | null };
type Library = { tracks: Track[]; userTracks: Track[] };
const noLibrary = "โหลดเพลงไม่สำเร็จ";

// The library has no peaks. Draw a decorative rhythm beside each name, without
// downloading every song just to open the panel.
function Rhythm({ name }: { name: string }) {
  const seed = Array.from(name).reduce((n, c) => n + c.charCodeAt(0), 0);
  return (
    <svg className="te-rhythm" aria-hidden="true" viewBox="0 0 240 28" preserveAspectRatio="none">
      {Array.from({ length: 48 }, (_, i) => {
        const h = Math.round(3 + Math.abs(Math.sin(i + seed) * Math.cos(i * .11 + seed)) * 23);
        return <rect key={i} x={i * 5} y={14 - h / 2} width="2.7" height={h} />;
      })}
    </svg>
  );
}

export function MusicPanel({ model, phone }: PanelProps) {
  const { music, transport, panel, say } = model;
  const { right, isOn, value, level, ownFile, backToFirst, voiceVolume } = music;
  const [library, setLibrary] = useState<Library>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState("");
  const [query, setQuery] = useState("");
  const audio = useRef<HTMLAudioElement | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const none = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const own = !right.available ? right : ownFile;

  useEffect(() => {
    if (panel.wish?.tab === "music") {
      none.current?.focus();
      panel.done();
    }
  }, [panel]);

  useEffect(() => {
    if (!right.available) return;
    const controller = new AbortController();
    fetch("/api/music", { signal: controller.signal }).then(async (response) => {
      const data = await response.json();
      if (!response.ok || !Array.isArray(data?.tracks) || !Array.isArray(data?.userTracks)) throw new Error(noLibrary);
      if (!controller.signal.aborted) setLibrary(data);
    }).catch(() => { if (!controller.signal.aborted) setError(noLibrary); });
    return () => controller.abort();
  }, [retry, right.available]);

  useEffect(() => {
    const selected = list.current?.querySelector<HTMLElement>("[data-current]");
    if (selected && list.current) list.current.scrollTop = selected.offsetTop - list.current.clientHeight / 2;
  }, [library, value.track]);

  function stop() {
    const song = audio.current;
    audio.current = null;
    song?.pause();
    setListening("");
  }
  useEffect(() => { if (transport.playing) audio.current?.pause(); }, [transport.playing]);
  useEffect(() => () => { audio.current?.pause(); audio.current = null; }, []);

  function listen(filename: string) {
    stop();
    if (filename === listening) return;
    transport.pause();
    const song = new Audio("/api/music/" + encodeURIComponent(filename));
    audio.current = song;
    setListening(filename);
    song.volume = .5;
    song.onpause = song.onended = () => { if (audio.current === song) stop(); };
    const failed = () => { if (audio.current === song) { stop(); say("เล่นเพลงตัวอย่างไม่สำเร็จ"); } };
    song.onerror = failed;
    void song.play().catch(failed);
  }

  function choose(track: string | null) {
    stop();
    if (!right.available) return say(right.reason);
    music.set({ track });
  }

  async function upload(selected: File) {
    if (!own.available) return say(own.reason);
    if (selected.size > 50 * 1024 * 1024) return say("ไฟล์เพลงใหญ่เกิน 50MB");
    const form = new FormData();
    form.append("file", selected);
    setBusy(true);
    try {
      const response = await fetch("/api/music/upload", { method: "POST", body: form });
      const data = await response.json();
      const track = data?.track?.filename && backgroundMusicTrackPath(data.track.filename, "user");
      if (!response.ok || !track) return say(customerApiErrorMessage(data, "อัปโหลดเพลงไม่สำเร็จ"));
      setLibrary((before) => ({ tracks: before?.tracks ?? [], userTracks: [data.track, ...before?.userTracks ?? []] }));
      setQuery("");
      choose(track);
    } catch { say("อัปโหลดเพลงไม่สำเร็จ"); }
    finally { setBusy(false); }
  }

  const tracks = library ? [
    ...library.userTracks.map((song) => ({ ...song, path: backgroundMusicTrackPath(song.filename, "user"), own: true })),
    ...library.tracks.map((song) => ({ ...song, path: backgroundMusicTrackPath(song.filename, "system"), own: false })),
  ].filter(({ path }) => !!path) : [];
  const filtered = tracks.filter(({ title }) => title.toLowerCase().includes(query.trim().toLowerCase()));
  const current = isOn && !tracks.some(({ path }) => path === value.track);
  return (
    <section className="te-tools te-music" data-phone={phone || undefined} aria-label="เพลง">
      <div className="te-tools-head">
        <h2>เพลง</h2>
        {right.available && <button type="button" disabled={busy || (!library && !error)} className="te-action" aria-disabled={!own.available}
          onClick={() => own.available ? file.current?.click() : say(own.reason)}>
          <KitIcon name="up" />{busy ? "กำลังอัปโหลด" : "เพิ่มเพลง"}
        </button>}
      </div>
      <input hidden type="file" ref={file} accept=".mp3,.wav,.ogg,.aac,.m4a" aria-label="ไฟล์เพลง"
        onChange={(event) => {
          const selected = event.target.files?.[0];
          event.target.value = "";
          if (selected) void upload(selected);
        }} />
      {!right.available && <p role="status">{right.reason}</p>}
      {right.available && !library && !error && <p role="status">กำลังโหลดเพลง</p>}
      {error && <div className="te-tools-row" role="alert">{error}
        <button type="button" className="te-action" onClick={() => { setError(""); setRetry(retry + 1); }}>ลองอีกครั้ง</button>
      </div>}
      {tracks.length > 5 && <input type="search" placeholder="ค้นหาเพลง" aria-label="ค้นหาเพลง" value={query}
        onChange={(event) => { stop(); setQuery(event.target.value); }} />}
      <div className="te-songs" ref={list}>
        <div className="te-song" data-current={!isOn || undefined}>
          <button type="button" ref={none} aria-pressed={!isOn} aria-disabled={!right.available} onClick={() => choose(null)}>
            <NoneIcon />ไม่ใส่เพลง
          </button>
        </div>
        {current && <div className="te-song" data-current><strong>{model.rows.music.cards[0]?.title || "เพลงของคลิปนี้"}</strong></div>}
        {filtered.map(({ path, filename, title, mood, own: mine }) => {
          const active = isOn && path === value.track;
          const hears = listening === filename;
          const can = mine ? own : right;
          return (
            <div key={path} className="te-song" data-current={active || undefined}>
              <button type="button" aria-label={(hears ? "หยุดฟัง " : "ลองฟัง ") + title} onClick={() => listen(filename)}>
                <KitIcon name={hears ? "stop" : "play"} />
              </button>
              <button type="button" className="te-pick-song" aria-label={title} aria-pressed={active} aria-disabled={!can.available}
                onClick={() => can.available ? choose(path) : say(can.reason)}>
                <b data-te-dots title={title}>{title}</b>
                <Rhythm name={filename} />
                <span>{mine ? "ของฉัน" : isMusicMood(mood) ? MUSIC_MOOD_LABELS[mood].split(" / ")[0] : ""}</span>
              </button>
            </div>
          );
        })}
        {library && !filtered.length && <p>{query ? "ไม่พบเพลง" : "ยังไม่มีเพลงในคลัง"}</p>}
      </div>
      {isOn && <Level model={model} label="ความดังเพลง" value={Math.round(value.volume * 100)} right={level}
        set={(percent) => music.set({ volume: percent / 100 })} />}
      {voiceVolume && <div className="te-voice">
        <Level model={model} label={phone ? "เสียงพูดดัง" : "ความดังเสียงพูด"} value={voiceVolume.value} max={2} step={.01}
          unit="" set={voiceVolume.set} right={voiceVolume} />
        <button type="button" className="te-action" aria-disabled={!voiceVolume.available || voiceVolume.value === 1}
          onClick={() => {
            if (!voiceVolume.available) return say(voiceVolume.reason);
            if (voiceVolume.value === 1) return say("เสียงพูดอยู่ที่ค่าเดิมแล้ว");
            voiceVolume.set(1);
          }}>กลับค่าเดิม</button>
        {voiceVolume.value > 1 && <p>ถ้าเสียงเดิมดังอยู่แล้ว อาจดังขึ้นได้อีกนิดเดียว</p>}
      </div>}
      <MoreSettings tab="music">
        <Toggle model={model} label="เบาเพลงตอนพูด" control={{ ...level, on: value.ducking, set: (ducking) => music.set({ ducking }) }} />
        {backToFirst && <button type="button" className="te-action" aria-disabled={!backToFirst.available}
          onClick={() => { stop(); press(backToFirst, say); }}><KitIcon name="again" />กลับไปใช้เพลงแรก</button>}
        <Toggle model={model} label="เสียงเปลี่ยนฉาก" control={music.sceneSound} />
      </MoreSettings>
    </section>
  );
}
