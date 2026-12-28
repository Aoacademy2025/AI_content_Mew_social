"use client";

/** The clips of the Create page: the row to choose from, the pile with the chosen one, and its print on the ground. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createHeadline, type CreateTileData } from "@/lib/create-page";
import { truncateAtWordBoundary } from "@/lib/headline-hook";
import { useMedia } from "./use-calm";

/** The seal on the chosen clip. */
function Seal() {
  return (
    <svg className="ok" viewBox="0 0 48 48" aria-hidden="true">
      <path className="ed" d="M24 1l6 6 9-2 1 9 7 6-5 7 2 9-9 1-4 8-8-4-9 4-3-9-9-2 3-8-5-8 8-5 1-9 9 2z" />
      <path className="ti" d="M12 24l6-6 5 6L34 12l6 6-17 18z" />
    </svg>
  );
}

/** The still of a clip. The person's own last clip may have none (any more): then the first line of its script. */
function Still({ tile, size, className }: { tile: CreateTileData; size: "small" | "big"; className: string }) {
  const picture = size === "big" ? tile.media.bigPicture : tile.media.smallPicture;
  const [broken, setBroken] = useState<string | null>(null);
  if (!picture || broken === picture) {
    return <span className={`${className} cr-words`}><span>{tile.firstLine || tile.name}</span></span>;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={picture} alt="" onError={() => setBroken(picture)} />;
}

// ── The row ────────────────────────────────────────────────────────────────

/** A name that would be cut waits until it fits: on a phone the row scrolls out of the window, on a small computer
 *  screen the next print can lie over it. */
function useWholeNames(chosenId: string | null) {
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const wall = row.current;
    if (!wall) return;
    const fit = () => {
      const phone = window.innerWidth <= 760;
      // A tall phone shows all prints at once: nothing cuts them on the left.
      const row = getComputedStyle(wall).overflowX === "visible" ? 0 : wall.getBoundingClientRect().left;
      for (const pick of wall.querySelectorAll<HTMLElement>(".cr-pick")) {
        const name = pick.querySelector<HTMLElement>(".n");
        if (!name) continue;
        // The chosen print lies on top of its neighbours, every other one under the next.
        const chosen = pick.hasAttribute("data-chosen");
        const before = pick.previousElementSibling;
        const after = pick.nextElementSibling;
        const start = phone ? row : before?.hasAttribute("data-chosen") ? before.getBoundingClientRect().right : 0;
        const end = phone ? window.innerWidth - 2 : after?.getBoundingClientRect().left ?? Infinity;
        const box = name.getBoundingClientRect();
        // The paper around the letters may be cut, the letters may not.
        const edge = phone ? 0 : parseFloat(getComputedStyle(name).paddingLeft);
        const cut = (chosen ? phone && box.right > end : box.left + edge < start || box.right - edge > end);
        name.style.visibility = cut ? "hidden" : "";
      }
    };
    fit();
    void document.fonts?.ready.then(fit);
    wall.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => {
      wall.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, [chosenId]);
  return row;
}

export function ClipRow({ tiles, chosenId, playing, onChoose }: {
  tiles: CreateTileData[];
  chosenId: string | null;
  /** The small clips run. */
  playing: boolean;
  onChoose: (id: CreateTileData["id"], from: HTMLElement) => void;
}) {
  const row = useWholeNames(chosenId);
  // Six fit beside each other on a computer. With the own last clip there are seven: the last example waits.
  const wide = useMedia("(min-width: 761px)");
  const spare = wide && tiles.length > 6 ? tiles.findLast((tile) => tile.kind === "example" && tile.id !== chosenId) : null;
  const shown = tiles.filter((tile) => tile !== spare);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + shown.length) % shown.length;
    const button = row.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next];
    if (!button) return;
    onChoose(shown[next].id, button);
    button.focus();
  };

  if (!tiles.length) {
    return (
      <div className="cr-wallw" aria-hidden="true">
        <div className="cr-wall">
          {Array.from({ length: 6 }, (_, index) => (
            <span key={index} className="cr-pick" data-chosen={index === 0 || undefined}><i className="pl" /><span className="v" /></span>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="cr-wallw">
      <div className="cr-wall" ref={row} role="radiogroup" aria-labelledby="create-step-1">
        {shown.map((tile, index) => {
          const chosen = tile.id === chosenId;
          return (
            <button
              key={tile.id}
              type="button"
              role="radio"
              className="cr-pick"
              data-catalog={tile.kind === "catalog" || undefined}
              title={tile.kind === "catalog" ? tile.name : undefined}
              data-tile={tile.id}
              data-chosen={chosen || undefined}
              aria-checked={chosen}
              aria-label={tile.locked ? `${tile.name} แผน Pro` : tile.name}
              tabIndex={chosen ? 0 : -1}
              onClick={(event) => onChoose(tile.id, event.currentTarget)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              <i className="pl" />
              <span className="v" aria-hidden="true">
                <Still tile={tile} size="small" className="im" />
                {playing && tile.media.smallClip && (
                  <video className="im" src={tile.media.smallClip} autoPlay muted loop playsInline />
                )}
              </span>
              {tile.locked && <span className="lk" aria-hidden="true">แผน Pro</span>}
              <span className="n" aria-hidden="true">
                {tile.kind === "catalog" && <Seal />}
                <span className="f">{tile.kind === "catalog" && wide ? tile.short : tile.name}</span>
                <span className="s">{tile.short}</span>
              </span>
              {tile.kind !== "catalog" && <Seal />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── The pile ───────────────────────────────────────────────────────────────

/** A short excerpt of the person's own first line, never printed into the clip. */
function CatalogHook({ script }: { script: string }) {
  const text = truncateAtWordBoundary(createHeadline(script), 20);
  const hook = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = hook.current;
    const sheet = node?.parentElement;
    const badge = sheet?.closest(".cr-stage")?.querySelector<HTMLElement>(".cr-pick[data-catalog][data-chosen]");
    const seal = badge?.querySelector(".ok");
    if (!node || !sheet || !badge || !seal) return;
    const fit = () => {
      // On narrow phones the check sits above the label, and the title may span multiple lines.
      const gap = window.innerWidth <= 760 ? badge.offsetHeight + (getComputedStyle(seal).position === "absolute" ? 28 : 4) : 0;
      node.style.setProperty("--badge", `${gap}px`);
      node.style.visibility = node.offsetHeight + gap + 12 > sheet.offsetHeight || node.scrollWidth > node.clientWidth ? "hidden" : "";
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(badge);
    observer.observe(node);
    observer.observe(sheet);
    return () => observer.disconnect();
  }, [text]);
  return text ? <span className="cr-hook" ref={hook}>{text}</span> : null;
}

function Sheet({ tile, place, script, mayPlay, onReady }: {
  tile: CreateTileData;
  script: string;
  /** 0 = on top, 1 and 2 = the two under it. */
  place: number;
  mayPlay: boolean;
  onReady: () => void;
}) {
  const onTop = place === 0;
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  // Only a clip that was chosen is loaded; it stays, so that going back to it is at once.
  const [opened, setOpened] = useState(onTop);
  if (onTop && !opened) setOpened(true);
  const clip = opened && mayPlay ? tile.media.bigClip : null;

  useEffect(() => {
    const player = video.current;
    if (onTop && !clip) onReady();
    if (!player) return;
    if (onTop) {
      player.currentTime = 0;
      void player.play().catch(() => {});
    } else {
      player.pause();
    }
  }, [onTop, clip, onReady]);

  return (
    <div className="cr-sheet" data-place={place} aria-hidden="true">
      {opened && <Still tile={tile} size="big" className="im" />}
      {onTop && tile.kind === "catalog" && tile.media.bigPicture && (!clip || !playing) && <CatalogHook script={script} />}
      {onTop && tile.kind === "catalog" && tile.name !== tile.short && tile.media.bigPicture && (!clip || !playing) && (
        <span className="cr-style-name">{tile.name}</span>
      )}
      {clip && (
        <video ref={video} className="im" src={clip} preload="auto" muted loop playsInline onLoadedData={onReady}
          onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => { setPlaying(false); onReady(); }} />
      )}
      <Still tile={tile} size="small" className="im cl" />
      {onTop && (
        <svg className="cr-rim" viewBox="0 0 90 160" preserveAspectRatio="none" focusable="false" aria-hidden="true">
          {["mint", "ink", "red"].map((colour) => (
            <path key={colour} className={colour} pathLength="100" d="M0 160V0H90V160Z" />
          ))}
        </svg>
      )}
    </div>
  );
}

/** The chosen clip on top of the two before it. `children` are stuck on it. */
export function ClipPile({ tiles, chosenId, script, mayPlay, onReady, children }: {
  tiles: CreateTileData[];
  script: string;
  chosenId: string | null;
  mayPlay: boolean;
  onReady: () => void;
  children?: ReactNode;
}) {
  const [pile, setPile] = useState<string[]>([]);
  if (chosenId && pile[0] !== chosenId) {
    const before = pile.length ? pile : tiles.map((tile) => tile.id as string);
    setPile([chosenId, ...before.filter((id) => id !== chosenId)].slice(0, 3));
  }
  return (
    <div className="cr-pile">
      {tiles.length
        ? tiles.filter((tile) => pile.includes(tile.id)).map((tile) => (
          <Sheet key={tile.id} tile={tile} place={pile.indexOf(tile.id)} script={script} mayPlay={mayPlay} onReady={onReady} />
        ))
        : [0, 1, 2].map((place) => <div key={place} className="cr-sheet" data-place={place} aria-hidden="true" />)}
      {children}
    </div>
  );
}

// ── The ground ─────────────────────────────────────────────────────────────

/** Where each clip sits in the ground (y, %) and how light it prints. */
const PRINT: Partial<Record<string, readonly [number, number]>> = {
  "chaophraya": [8, 1.15],
  "ayutthaya": [62, 1.25],
  "first-100k": [28, 1.25],
  "unboxing": [0, 1.05],
  "coffee-comic": [22, 1.3],
  "rainy-chat": [24, 1.3],
};
/** Printed while the page data is on its way. */
const FIRST_PRINT = "/create/unboxing/small.jpg";

type Print = { key: number; picture: string; clip: string | null; style: CSSProperties };

/**
 * The chosen clip, printed in deeper red dots on the red ground. Another clip prints itself in a ring that grows
 * out of `from`, the thing that was touched. `stamp` prints the same clip again.
 */
export function Ground({ tile, from, stamp, playing }: {
  tile: CreateTileData | null;
  from: { current: HTMLElement | null };
  stamp: number;
  playing: boolean;
}) {
  const press = useRef<HTMLDivElement>(null);
  const [prints, setPrints] = useState<Print[]>([]);
  const id = tile?.id ?? "unboxing";
  const picture = tile ? tile.media.smallPicture : FIRST_PRINT;
  const clip = tile?.media.smallClip ?? null;

  useEffect(() => {
    if (!picture) return;
    let alive = true;
    let tidy = 0;
    const image = new Image();
    image.src = picture;
    const show = () => {
      if (!alive) return;
      const [y, light] = PRINT[id] ?? [20, 1.25];
      const style: Record<string, string | number> = { "--gy": `${y}%`, "--gb": light };
      const ground = press.current?.getBoundingClientRect();
      const touched = from.current?.getBoundingClientRect();
      if (ground?.width && touched) {
        style["--ox"] = `${((touched.left + touched.width / 2 - ground.left) / ground.width * 100).toFixed(1)}%`;
        style["--oy"] = `${((touched.top + touched.height / 2 - ground.top) / ground.height * 100).toFixed(1)}%`;
      }
      const key = performance.now();
      setPrints((all) => [...all.slice(-1), { key, picture, clip, style: style as CSSProperties }]);
      // The old print stays until the ring has passed.
      tidy = window.setTimeout(() => setPrints((all) => all.filter((print) => print.key === key)), 1_300);
    };
    // Not there (any more): the ground keeps the print it has.
    image.decode().then(show, () => {});
    return () => {
      alive = false;
      window.clearTimeout(tidy);
    };
  }, [id, picture, clip, stamp, from]);

  const last = prints.at(-1);
  return (
    <div className="cr-prn" aria-hidden="true">
      <div className="cr-press" ref={press}>
        {prints.map((print) => (
          <div key={print.key} className="im" style={print.style}>
            {playing && print.clip
              ? <video src={print.clip} poster={print.picture} autoPlay muted loop playsInline />
              // eslint-disable-next-line @next/next/no-img-element
              : <img src={print.picture} alt="" />}
          </div>
        ))}
        {last && <i key={last.key} className="ring" style={last.style} />}
        <i className="calm" />
        <i className="scr" />
      </div>
    </div>
  );
}
