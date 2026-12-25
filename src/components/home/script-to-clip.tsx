"use client";

/** 1: the script goes into the clip and comes out as film. Paper, picture and subtitle always show the same sentence. */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from "react";
import { ROLL, ROLL_FLAT } from "./drawings";
import { STORIES, spokenAt, wholeLength, type Card } from "./home-words";
import { GoLink, HomeIcon, Inline, Title } from "./parts";
import { play, useClipsMove, useOnce, useSeen, useStopped } from "./use-home";

const RATE = .72;
/** What stands there before anything moves. */
const START = spokenAt(STORIES[0], STORIES[0].rest);

/** Numbers stand out, as in the clip. */
const words = (text: string) => text.split(/([\d,]*\d%?)/).map((part, i) => i % 2 ? <em key={i}>{part}</em> : part);

function Paper({ cards, spoken }: { cards: Card[]; spoken: number }) {
  return (
    <span>
      {cards.map((card, i) => {
        const [, before, middle, after] = /^(\s*)([^]*?)(\s*)$/.exec(card.raw) ?? ["", "", card.raw, ""];
        return <span key={i}>{before}<i className={i === spoken ? "hm-sp" : undefined}>{middle}</i>{after}</span>;
      })}
    </span>
  );
}

export function ScriptToClip() {
  const section = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState(0);
  const story = STORIES[chosen];
  const count = story.sentences.length;
  const [now, setNow] = useState(START);
  /** The paper runs from the last sentence on to the copies of the first ones behind it. */
  const [over, setOver] = useState(false);
  /** The same as `now` and `story`, for what runs between two drawings of the page. */
  const live = useRef({ story, ...now });
  /** Second the film has to start at once it is there. */
  const wanted = useRef(story.rest);
  const drag = useRef<null | "down" | "moved">(null);
  /** Who stands on a sentence with the keyboard reads it: the film waits. */
  const held = useRef(false);
  const wrap = useRef<ReturnType<typeof setTimeout>>(undefined);
  // It lies right below the first screen: its film is not fetched before somebody winds down to it.
  const near = useSeen(section, "-80px");
  const seen = useSeen(section);
  const stopped = useStopped();
  const moves = useClipsMove();
  const rolls = moves && !stopped;
  const [touched, setTouched] = useState(false);
  const film = useOnce(near && (moves || touched));

  /** `--p`: which sentence is in the clip. One sentence = one piece of paper = one frame of film. */
  const put = useCallback((p: number, smooth = true) => {
    const node = section.current;
    if (!node) return;
    node.classList.toggle("hm-jump", !smooth);
    node.style.setProperty("--p", String(p));
    if (!smooth) { void node.offsetWidth; node.classList.remove("hm-jump"); }
  }, []);

  /** `runOn`: from the last sentence to the first the paper goes forward, as the film does. A step back goes back. */
  const show = useCallback((t: number, runOn = true) => {
    const { story: one, sentence: was, card } = live.current;
    const next = spokenAt(one, t);
    if (next.sentence === was && next.card === card) return;
    live.current = { story: one, ...next };
    setNow(next);
    if (next.sentence === was || drag.current !== null) return;
    clearTimeout(wrap.current);
    const total = one.sentences.length;
    // It runs on to the copies, then jumps back unseen.
    if (runOn && next.sentence < was && next.sentence + total - was <= 2) {
      put(next.sentence + total);
      setOver(true);
      wrap.current = setTimeout(() => {
        setOver(false);
        if (drag.current === null) put(next.sentence, false);
      }, 560);
    } else {
      setOver(false);
      put(next.sentence);
    }
  }, [put]);

  const seek = useCallback((t: number, runOn = false) => {
    wanted.current = t;
    if (video.current && video.current.readyState > 0) video.current.currentTime = t;
    show(t, runOn);
  }, [show]);

  const say = useCallback((i: number) => {
    const { sentences } = live.current.story;
    seek(sentences[(i + sentences.length) % sentences.length].start + .02, i >= sentences.length);
    if (rolls && !held.current) play(video.current);
  }, [seek, rolls]);

  const choose = (i: number) => {
    setTouched(true);
    clearTimeout(wrap.current);
    const next = spokenAt(STORIES[i], 0);
    live.current = { story: STORIES[i], ...next };
    wanted.current = 0;
    setChosen(i);
    setNow(next);
    setOver(false);
    put(0, false);
    if (i === chosen) seek(0);
  };

  // The words follow the film.
  useEffect(() => {
    const node = video.current;
    if (!seen || !film || !node) return;
    if (rolls && !held.current) play(node);
    let frame = 0;
    const follow = () => {
      if (drag.current === null && node.readyState > 1 && !node.seeking) show(node.currentTime);
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => { cancelAnimationFrame(frame); node.pause(); };
  }, [seen, film, rolls, chosen, show]);
  useEffect(() => () => clearTimeout(wrap.current), []);

  // Pull the paper: the picture follows, and it always stops on a whole sentence.
  const pull = useRef({ x: 0, from: 0 });
  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (drag.current === null || !track.current) return;
      const way = event.clientX - pull.current.x;
      if (drag.current === "down") {
        if (Math.abs(way) < 7) return;
        drag.current = "moved";
        setTouched(true);
        video.current?.pause();
        clearTimeout(wrap.current);
        setOver(false);
      }
      const { sentences } = live.current.story;
      const cell = (track.current.firstElementChild as HTMLElement).offsetWidth;
      const p = Math.max(-.25, Math.min(sentences.length - .75, pull.current.from - way / cell));
      const i = Math.max(0, Math.min(sentences.length - 1, Math.round(p)));
      put(p, false);
      if (i !== live.current.sentence) seek(sentences[i].start + .02);
    };
    const up = () => {
      if (drag.current === null) return;
      const moved = drag.current === "moved";
      // The press that ends a pull is not a press on a sentence.
      setTimeout(() => {
        drag.current = null;
        if (!moved) return;
        put(live.current.sentence);
        if (rolls) play(video.current);
      }, moved ? 30 : 0);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [put, seek, rolls]);

  const press = (i: number) => {
    if (drag.current === "moved") return;
    drag.current = null;
    setTouched(true);
    say(i);
  };
  const hold = (on: boolean) => {
    if (held.current === on) return;
    held.current = on;
    if (on) video.current?.pause();
    else if (rolls && seen) play(video.current);
  };
  /** The Tab key stops once, at the sentence that is in the clip; the arrows go to the others and take the focus along. */
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    // On a phone the sentences stand below each other.
    const [next, before] = event.currentTarget.classList.contains("hm-paper") ? ["ArrowDown", "ArrowUp"] : ["ArrowRight", "ArrowLeft"];
    const step = event.key === next ? 1 : event.key === before ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    press(live.current.sentence + step);
    if ((event.target as Element).matches("[data-sentence]")) {
      event.currentTarget.querySelector<HTMLElement>(`[data-sentence="${live.current.sentence}"]:not([aria-hidden])`)?.focus({ preventScroll: true });
    }
  };
  const reading = {
    onFocus: (event: FocusEvent) => { if ((event.target as Element).matches("[data-sentence]:focus-visible")) hold(true); },
    onBlur: () => hold(false),
  };

  /** The sentences, and the first ones once more behind them, for the run from the last to the first. */
  const papers = (extra: number) => Array.from({ length: count + extra }, (_, i) => {
    const sentence = i % count;
    const again = i >= count;
    const here = i === now.sentence + (over ? count : 0);
    return (
      <button
        key={`${chosen}-${i}`} type="button" data-sentence={sentence} className={story.sentences[sentence].long ? "hm-lg" : undefined}
        aria-current={here || undefined} aria-hidden={again || undefined} tabIndex={again || sentence !== now.sentence ? -1 : undefined}
        onClick={() => press(i)}
      >
        <Paper cards={story.sentences[sentence].cards} spoken={here ? now.card : -1} />
      </button>
    );
  });

  return (
    <section
      ref={section} id="how" className="hm-ss hm-s1 hm-cream"
      style={{ "--p": START.sentence, "--n": count, "--strip": `url("${story.strip}")` } as CSSProperties}
    >
      <span id="demo" />
      <div className="hm-bg" />
      <div className="hm-bx">
        <Title className="red" text="จากสคริปต์เป็นคลิป" rows={["จากสคริปต์", { text: "เป็นคลิป", k: 1.36 }]} />
        <p className="hm-how">
          <span className="hm-d-only">ลากกระดาษ <span className="hm-in-w">แล้วดูภาพเปลี่ยนตาม</span></span>
          <span className="hm-m-only">กดประโยค <span className="hm-in-w">แล้วดูภาพเปลี่ยน</span></span>
        </p>
        <div
          className="hm-band" role="group" aria-label="สคริปต์วิ่งเข้าคลิป ลากหรือกดลูกศรเพื่อดูภาพเปลี่ยนตาม" onKeyDown={keys} {...reading}
          onPointerDown={(event) => { pull.current = { x: event.clientX, from: live.current.sentence }; drag.current = "down"; }}
        >
          <div className="hm-film" aria-hidden="true"><i /></div>
          <div className="hm-rib"><div className="hm-trk" ref={track}>{papers(2)}</div></div>
          <Inline className="hm-roll" box="0 0 112 318" svg={ROLL} />
          <button className="hm-nx" type="button" aria-label="ประโยคต่อไป" onClick={() => press(live.current.sentence + 1)}><HomeIcon name="next" /></button>
        </div>
        <div className="hm-stk">
          <figure className="hm-clip hm-big" aria-label={`คลิปที่ได้จากสคริปต์ ${story.name}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- already the right size */}
            <img src={story.poster} alt="" loading="lazy" decoding="async" />
            {film && (
              <video
                key={story.film} ref={video} src={story.film} muted playsInline preload="auto" aria-hidden="true" tabIndex={-1}
                onLoadedMetadata={({ currentTarget }) => {
                  currentTarget.playbackRate = currentTarget.defaultPlaybackRate = RATE;
                  currentTarget.currentTime = Math.min(wanted.current, wholeLength(story) - .05);
                }}
                onEnded={() => say(count)}
              />
            )}
            <figcaption className="hm-cap" aria-hidden="true"><span>{words(story.sentences[now.sentence].cards[now.card].text)}</span></figcaption>
          </figure>
          <div className="hm-pick" role="group" aria-label="เลือกเรื่อง">
            <p aria-hidden="true">เลือกเรื่อง</p>
            {STORIES.map((one, i) => <button key={one.name} type="button" aria-pressed={i === chosen} onClick={() => choose(i)}>{one.name}</button>)}
          </div>
        </div>
        <div className="hm-paper" role="group" aria-label="สคริปต์ กดประโยคหรือลูกศรขึ้นลงเพื่อดูภาพเปลี่ยน" onKeyDown={keys} {...reading}><div className="hm-lines">{papers(4)}</div></div>
        <Inline className="hm-rollm" box="0 0 370 42" svg={ROLL_FLAT} />
        <GoLink href="/register">ลองสคริปต์ของคุณ</GoLink>
      </div>
    </section>
  );
}
