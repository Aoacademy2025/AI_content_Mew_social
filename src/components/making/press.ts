/**
 * The printer of the waiting page: he rolls colour over the poster of the clip, dot by dot, finer with each pass.
 * Taken from the approved design (art/w-wait.js and art/w-press.js, set 1b). No React: it moves what the page drew.
 */
import { drawPrinterMan, type PrinterMan, type PrinterPose } from "@/components/create/printer-man-draw";
import type { CreateExampleTile } from "@/lib/create-page";

/** The picture he prints: that of an example, or the first words of the script on paper. */
export type PrintClip = { tile: CreateExampleTile | null; words: string };

export type PressScene = {
  /** work: he prints. rest: the picture waits, taped to the empty sheet. oops: something went wrong. done: it is printed. */
  mode: "work" | "rest" | "oops" | "done";
  /** 1 to 4: which inks are on the roller. */
  step: number;
  sweat: boolean;
  /** null = not known (yet): an empty sheet. */
  clip: PrintClip | null;
};

/** Places and sizes in units of the stage, for a computer and for a phone. */
export const PRESS_SIZES = {
  wide: { sw: 724, sh: 836, px: 10, py: 18, pw: 420, ph: 770, pad: 12, x: 392, y: 238, s: .96, hx: 462, hy: 640, len: 650, rest: -12, oops: -50, done: -48 },
  phone: { sw: 780, sh: 640, px: 52, py: 16, pw: 330, ph: 596, pad: 10, x: 404, y: 112, s: .88, hx: 462, hy: 470, len: 540, rest: 14, oops: -14, done: 0 },
};

type LookKind = "blank" | "wait" | "one" | "two" | "col" | "fine" | "clear";
type Look = { kind: LookKind; dot: number };
const LOOKS: Record<number, { kind: LookKind; from: number; to: number }> = {
  1: { kind: "one", from: 13, to: 10 }, 2: { kind: "two", from: 11, to: 9 }, 3: { kind: "col", from: 10, to: 8 }, 4: { kind: "fine", from: 7, to: 6 },
};
function lookOf(step: number, pass: number): Look {
  const look = LOOKS[step];
  return look ? { kind: look.kind, dot: look.to + (look.from - look.to) * Math.pow(.72, pass) } : { kind: "blank", dot: 14 };
}
/** Colour, shine and dots on the roller. The same order as the four dots on the poster. */
const INKS: Record<number, [string, string, string]> = {
  1: ["#00D5C8", "#b8fff8", "#0a7f78"], 2: ["#F5A65B", "#ffe0b8", "#c46f22"], 3: ["#FFB3A0", "#ffe6de", "#d9644a"], 4: ["#fff8ee", "#fff", "#e2cfb0"],
};
const PASS_SECONDS = 7;

/**
 * How each picture is printed. light: how much brighter it gets before the inks. face: x, y and the two radii in
 * percent; no dot ever lands on a face. photo: a real person keeps the colour of the skin under the second ink.
 * rest: where the roller stands in the still picture. fast: how quickly it passes the top (smaller = quicker).
 */
const PRINTS: Record<CreateExampleTile, { light: number; face?: [number, number, number, number]; photo?: boolean; rest?: number; fast?: number }> = {
  "unboxing": { light: 1.9, face: [51, 10, 25, 18], photo: true },
  "ayutthaya": { light: 1.35 },
  "first-100k": { light: 1.6 },
  "rainy-chat": { light: 2.1, face: [62, 41, 17, 11], rest: .61, fast: .45 },
  "chaophraya": { light: 1.6 },
  "coffee-comic": { light: 1.6, face: [68, 37, 17, 11], rest: .57, fast: .5 },
  "news": { light: 3.4, face: [67, 43, 15, 11], photo: true, rest: .62, fast: .45 },
  "doodle": { light: 1, face: [43, 31, 14, 8] },
  "compare": { light: 2.6 },
  "tips": { light: 1.6 },
};

function box(className: string, ...inside: HTMLElement[]): HTMLElement {
  const node = document.createElement("div");
  node.className = className;
  node.append(...inside);
  return node;
}

/** Dresses one layer of the print. Every step is the same picture, only its inks change. */
function dress(layer: HTMLElement, look: Look, clip: PrintClip | null, scale: number, onBroken: () => void) {
  layer.style.setProperty("--dot", `${Math.max(3, look.dot * scale).toFixed(2)}px`);
  const kind = clip || look.kind === "blank" ? look.kind : "blank";
  const dressed = `${kind}/${clip?.tile ?? clip?.words ?? ""}`;
  if (layer.dataset.dressed === dressed) return;
  layer.dataset.dressed = dressed;

  const print = clip?.tile ? PRINTS[clip.tile] : null;
  if (print?.face) {
    const [x, y, rx, ry] = print.face;
    layer.style.setProperty("--face", `radial-gradient(${rx}% ${ry}% at ${x}% ${y}%, #000 70%, #0000)`);
  } else layer.style.removeProperty("--face");

  const picture = (filter = ""): HTMLElement => {
    let node: HTMLElement;
    if (clip?.tile) {
      const image = document.createElement("img");
      image.alt = "";
      image.decoding = "sync";
      image.onerror = onBroken;
      image.src = `/create/${clip.tile}/small.jpg`;
      node = image;
    } else {
      const line = document.createElement("span");
      line.textContent = clip?.words ?? "";
      node = box("mk-words", line);
    }
    node.style.filter = filter;
    return node;
  };
  const printed = (filter: string, under: number) => {
    const pale = box("mk-ly", picture(filter));
    pale.style.opacity = String(under);
    return [pale, box("mk-ly mk-dw", picture(filter))];
  };
  const light = `brightness(${(1 + ((print?.light ?? 1) - 1) * .6).toFixed(2)})`;
  const full = `${print && print.light > 1.5 ? `${light} ` : ""}${clip?.tile ? "url(#mk-lift) saturate(1.3)" : ""}`.trim();
  const empty = box("mk-ly mk-mt");
  const layers: Record<LookKind, () => HTMLElement[]> = {
    blank: () => [empty],
    wait: () => [empty, box("mk-org", picture())],
    one: () => printed(`${light} url(#mk-one)`, .62),
    two: () => [...printed(`${light} url(#mk-two)`, .66), ...(print?.photo ? [box("mk-ly mk-fc", picture(full))] : [])],
    col: () => printed(full, .66),
    fine: () => printed(full, .86),
    clear: () => [picture()],
  };
  layer.replaceChildren(...layers[kind]());
}

export type PressParts = {
  wrap: HTMLElement;
  stage: HTMLElement;
  /** What lies under, the window that slides, and what is in it. */
  under: HTMLElement;
  window: HTMLElement;
  over: HTMLElement;
  man: SVGSVGElement;
  /** The plug that has come out; drawn by the page, put in its place here. */
  plug: SVGGElement | null;
  heading: HTMLElement;
  /** What happens now. On a phone he stands behind it, as behind a counter. */
  counter: HTMLElement | null;
};

export type Press = {
  show(scene: PressScene): void;
  /** Sizes or the parts of the page changed. */
  fit(parts?: Partial<PressParts>): void;
  stop(): void;
};

const TILT = -1.4;
const TILT_RAD = TILT * Math.PI / 180;

export function startPress(given: PressParts, options: { phone: boolean; still: boolean; id: string; onBroken: () => void }): Press {
  const { phone, still } = options;
  const g = PRESS_SIZES[phone ? "phone" : "wide"];
  const pictureHeight = (g.pw - 2 * g.pad) * 16 / 9;
  let parts = given;
  let scene: PressScene = { mode: "rest", step: 0, sweat: false, clip: null };
  let man!: PrinterMan;
  let built = false;
  let figureX = g.x;
  /** How far down the roller goes: on a phone the counter hides the foot of the poster. */
  let reach = 1;
  let frame = 0;
  let down = true;
  let pass = 0;
  let start = 0;
  let blinkAt = 2.4;
  let under: Look = lookOf(0, 0);
  let over: Look = under;

  /** A place on the tilted poster. */
  const onPoster = (x: number, y: number): [number, number] => {
    const [cx, cy] = [g.px + g.pw / 2, g.py + g.ph / 2];
    const [dx, dy] = [x - cx, y - cy];
    return [cx + dx * Math.cos(TILT_RAD) - dy * Math.sin(TILT_RAD), cy + dx * Math.sin(TILT_RAD) + dy * Math.cos(TILT_RAD)];
  };
  const dressBoth = () => {
    const scale = phone ? .62 : Math.max(.8, window.innerHeight / 900);
    dress(parts.under, under, scene.clip, scale, options.onBroken);
    dress(parts.over, over, scene.clip, scale, options.onBroken);
  };
  /** Only the window moves, and its inside moves back: the dots are painted once in each pass. */
  const slide = (v: number) => {
    const shown = Math.max(0, Math.min(1, v)) * 100;
    const at = (down ? shown - 100 : shown).toFixed(3);
    parts.window.style.transform = `translate3d(0, ${at}%, 0)`;
    parts.over.style.transform = `translate3d(0, ${-Number(at)}%, 0)`;
  };

  function build() {
    if (phone) fitPhone(parts);
    const box = parts.stage.getBoundingClientRect();
    const unit = box.width / g.sw || 1;
    const cut = phone && parts.counter ? (parts.counter.getBoundingClientRect().top - box.top) / unit : Infinity;
    reach = Math.min(1, (cut + 8 - g.py - g.pad) / pictureHeight);
    figureX = g.x + (scene.mode === "work" ? 0 : g[scene.mode]);
    man = drawPrinterMan(parts.man, { x: figureX, y: g.y, s: g.s, tube: g.pw - 2 * g.pad, id: options.id });
    man.ink(...(INKS[scene.step] ?? INKS[1]));
    built = true;
    if (parts.plug) {
      // Behind the poster; on a phone it peeks out from behind the headline.
      const head = parts.heading.getBoundingClientRect();
      parts.plug.setAttribute("transform", phone
        ? `translate(${(window.innerWidth * .755 - box.left) / unit} ${(head.top + head.height * .27 - box.top) / unit}) scale(${.36 / unit})`
        : "translate(596 112) scale(.9)");
    }
  }

  /** v: how far down the roller is, 0 to 1. */
  function printing(v: number, t: number) {
    const top = g.py + g.pad + 2;
    const y = top + pictureHeight * v;
    const [rx, ry] = onPoster(g.px + g.pw / 2, y);
    man.tube(rx, ry, TILT);
    const from: [number, number] = [rx + 48 * Math.sin(-TILT_RAD), ry + 48];
    const hand = [g.hx, g.hy + (y - (top + pictureHeight * .5)) * .36];
    const [dx, dy] = [hand[0] - from[0], hand[1] - from[1]];
    const far = Math.hypot(dx, dy);
    const [ux, uy] = [dx / far, dy / far];
    const turn = Math.atan2(uy, ux) * 180 / Math.PI;
    man.pole(from, [from[0] + ux * g.len, from[1] + uy * g.len]);
    const apart = 112 * g.s;
    const b = Math.sin(t * 2.6);
    man.paint({
      k1: 0, k2: 0, mug: 0, pole: 1, brow: 0, bt: 0, tube: 1, pen: 0, eye: "open", mouth: "big", sweat: scene.sweat,
      h1: ["grip", hand[0], hand[1], turn], h2: ["grip", hand[0] + ux * apart, hand[1] + uy * apart, turn], b1: [-10, 60], b2: [46, 44],
      hr: -9 + 13 * v, fx: -12, fy: -9 + 16 * v, lean: -3 + 5 * v, by: b * 2, tash: b * 2.4,
    });
  }
  /** One hand holds the sheet, a mug in the other. No roller yet. */
  function resting(t: number) {
    const b = Math.sin(t * 1.6);
    const mug: [number, number] = [figureX + (246 + b * 2) * g.s, g.y + (424 - b * 3) * g.s];
    man.paint({
      k1: 1, tube: 0, pole: 0, pen: 0, mug: [mug[0], mug[1], 4 - b * 2], eye: "happy", mouth: "small", hr: -4 + b * 1.5, fx: -5, fy: 2, by: b * 1.6, tash: b * 2,
      h1: ["hold", ...onPoster(g.px + g.pw, g.y + 196 * g.s), -3], b1: [-16, 118], h2: ["grip", mug[0] + 26 * g.s, mug[1] + 2 * g.s, -84], b2: [34, 70],
    });
  }
  function puzzled(t: number) {
    const b = Math.sin(t * 3.2);
    man.paint({
      k2: 1, tube: 0, pole: 0, eye: "open", mouth: "awk", sweat: 1, brow: 5, bt: 14, hr: 7, fx: -8, fy: 2, by: b,
      h1: ["grip", figureX + 64 * g.s, g.y + 566 * g.s, 0], b1: [-40, 0], h2: ["scratch", figureX + (322 + b * 5) * g.s, g.y + (118 + b * 3) * g.s, -24], b2: [56, 44],
    });
  }
  const proud = (): PrinterPose => ({
    k1: 1, k2: 1, tube: 0, pole: 0, eye: "happy", hr: 4,
    h1: ["open", figureX - 20 * g.s, g.y + 250 * g.s, -24], h2: ["open", figureX + 368 * g.s, g.y + 230 * g.s, 8, -1], b1: [-40, 60], b2: [40, 60],
  });

  /** Quick past the face at the top, slow over the rest. */
  const ease = (x: number) => {
    const y = Math.pow(x, (scene.clip?.tile && PRINTS[scene.clip.tile].fast) || .6);
    return y < .5 ? 2 * y * y : 1 - Math.pow(-2 * y + 2, 2) / 2;
  };
  function tick(ms: number) {
    const t = ms / 1000;
    frame = requestAnimationFrame(tick);
    if (scene.mode === "work") {
      // Without a picture he waits at the top.
      if (!scene.clip) start = t;
      let at = Math.max(0, (t - start) / PASS_SECONDS);
      if (at >= 1) {
        start = t;
        at = 0;
        down = !down;
        under = over;
        over = lookOf(scene.step, pass++);
        dressBoth();
      }
      const v = reach * (down ? ease(at) : ease(1 - at));
      printing(v, t);
      slide(v);
    } else if (scene.mode === "rest") resting(t);
    else if (scene.mode === "oops") puzzled(t);
    if (t > blinkAt) {
      man.blink(true);
      if (t > blinkAt + .13) {
        man.blink(false);
        blinkAt = t + 2 + Math.random() * 3;
      }
    }
  }
  /** One picture of the scene, for a person who wants no movement. */
  function stand() {
    if (scene.mode === "work") {
      const v = (scene.clip?.tile && PRINTS[scene.clip.tile].rest) || .46;
      printing(v, 0);
      slide(v);
    } else if (scene.mode === "rest") resting(0);
    else if (scene.mode === "oops") puzzled(0);
  }
  function run() {
    cancelAnimationFrame(frame);
    parts.stage.dataset.mode = scene.mode;
    down = true;
    if (scene.mode === "work") {
      pass = scene.sweat ? 3 : 0;
      under = pass ? lookOf(scene.step, pass - 1) : lookOf(scene.step - 1, 3);
      over = lookOf(scene.step, pass++);
      slide(0);
    } else {
      under = scene.mode === "rest" ? { kind: "wait", dot: 14 } : scene.mode === "done" ? { kind: "clear", dot: 5 } : lookOf(2, 3);
      over = under;
      slide(scene.mode === "oops" ? 0 : 1);
    }
    dressBoth();
    build();
    if (scene.mode === "done") man.paint(proud());
    if (still) return stand();
    start = performance.now() / 1000;
    frame = requestAnimationFrame(tick);
  }

  return {
    show(next) {
      const before = scene;
      scene = next;
      const same = before.mode === next.mode && before.clip?.tile === next.clip?.tile && before.clip?.words === next.clip?.words;
      if (!built || !same || still) return run();
      if (before.step !== next.step) {
        // The next pass brings the new ink; the roller goes on from where it is.
        pass = 0;
        man.ink(...(INKS[next.step] ?? INKS[1]));
      }
    },
    fit(changed) {
      parts = { ...parts, ...changed };
      if (!built) return;
      build();
      dressBoth();
      if (scene.mode === "done") man.paint(proud());
      if (still) stand();
    },
    stop() {
      cancelAnimationFrame(frame);
    },
  };
}

/**
 * On a phone the scene takes what the words leave of the first screen. A short phone shows two steps of the list;
 * the rest of it lies under the edge.
 */
function fitPhone({ wrap }: Pick<PressParts, "wrap">) {
  const height = (node: Element | null | undefined) => {
    if (!node) return 0;
    const { marginTop, marginBottom } = getComputedStyle(node);
    return node.getBoundingClientRect().height + parseFloat(marginTop) + parseFloat(marginBottom);
  };
  const short = window.innerHeight < 760;
  const list = [...wrap.querySelectorAll(".mk-steps > li:not(.now)")].filter((row) => (row as HTMLElement).offsetHeight > 0);
  const more = wrap.querySelector(".mk-more");
  const { paddingTop = "0", paddingBottom = "0" } = more ? getComputedStyle(more) : {};
  const last = height(wrap.querySelector(".mk-more-in")) + parseFloat(paddingTop) + parseFloat(paddingBottom);
  const below = short && list.length ? list.slice(2).reduce((sum, row) => sum + height(row), 0) + last : 0;
  const words = [".mk-head", ".mk-leave", ".mk-work"].reduce((sum, part) => sum + height(wrap.querySelector(part)), 0) + last;
  // 4: the air over the scene.
  wrap.style.setProperty("--words", `${Math.ceil(words - below) + 4}px`);
}
