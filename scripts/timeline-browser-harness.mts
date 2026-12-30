/**
 * A browser for the detailed editor and each of its parts (`docs/plans/2026-12-29-timeline-editor.md`), on the live
 * samples of `fixtures/timeline-editor.ts`. The calling script names its own parts. They stand where they will stand in
 * the real page, in `TimelineEditor`; the places of the others stay empty:
 *
 *   const harness = await openTimelineHarness({ parts: `
 *     import { MiddleBar } from "./src/app/(dashboard)/video-editor/_v2/timeline/MiddleBar";
 *     const parts = { MiddleBar };` });                       // of a tool: { panels: { music: MusicPanel } }
 *   harness.check("a caption is chosen", async () => {
 *     const { page, calls, now, change, close } = await harness.open("chosenCaption", { size: [1440, 900] });
 *     await page.click(".mb-merge");
 *     assert.deepEqual(await calls("chosen.commands.caption-merge.run"), [["chosen.commands.caption-merge.run"]]);
 *     assert.equal((await now()).model.words.captions.length, 11);  // the sample has really merged them
 *     await everyWidth(page, "chosen-caption");               // seven widths: a picture of each, and everything is measured
 *     await close();                                          // fails when the browser reported an error
 *   });
 *   await harness.finish();
 *
 * - Below 1024 px a column stands in for the phone page: the parts that also live there (time line, clip, panel, box)
 *   get `phone: true` in it. `{ PhoneEditor }` puts the real one there.
 * - `view` instead of `parts` makes a `View` of its own, for a whole page or for something smaller than a part.
 * - A command under the pointer: `open("previewDelete")` shows it at once; `page.hover` on a button that reports with
 *   `pointsAt` brings it after `TIMELINE.previewAfterMs`; `calls("commandPreview.point")` has what the button told.
 * - Ruler and row names may be 14 px: mark them with `data-te-small`. Cards in a row may be narrow and as low as their
 *   row: `data-te-card`. The switch at the start of a row may be as low as its row: `data-te-switch`.
 * - Words that a box cuts off are a fault, also in a card (`cutOff`). Where they end in "…" on purpose, mark the box that
 *   draws the dots (`text-overflow: ellipsis`, `line-clamp`) with `data-te-dots`, and say the whole words another way.
 * - For the rest see `clip-browser-harness.mts`, on which this stands: `land`, `wind`, `shoot`, `focusOrder`, `contrast`.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-….mts, on Windows, macOS and Linux.
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run. Its check of itself: run this file.
 * The check of who gets which editor (`EditorEntry`): run this file with the word `entry`.
 */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import type { Video } from "@prisma/client";
import type { HTTPRequest, Page } from "puppeteer";
import type { TimelineEditorModel, TimelineLayout, TimelineLeaving } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { commandPointer, hasMusic, PICTURES_LATER, press, TIMELINE } from "../src/app/(dashboard)/video-editor/_v2/timeline/types";
import { LOOK_AVAILABLE_KEY } from "../src/lib/studio-look";
import { NEW_EDITOR_KEY } from "../src/lib/use-studio-look";
import { fingerprintVideoJobRequest } from "../src/lib/video-job-idempotency";
import {
  contrast, firstScreen, focusOrder, land, lettering, openHarness, shoot, sidewaysScroll, targets,
  type Answerer, type Request,
} from "./clip-browser-harness.mts";
import { openTimeline, TIMELINE_SAMPLES, type TimelineChange, type TimelineSampleName } from "./fixtures/timeline-editor";

/** The seven widths of the plan, each with the height that comes with it. */
export const TIMELINE_SIZES = [[1440, 900], [1280, 720], [1180, 820], [1024, 768], [768, 1024], [390, 844], [360, 640]] as const;

// ── What stands on the page ────────────────────────────────────────────────

const TIMELINE_FOLDER = "./src/app/(dashboard)/video-editor/_v2/timeline";

/** Stubs of everything that would ask Google for letters. */
export const NO_FONTS = {
  "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;",
  // A face the harness has loaded, under the names next/font gives. Without them every size in a `font` is lost.
  "./fonts": `for (const face of ["kanit", "noto-thai"]) document.documentElement.style.setProperty("--font-" + face, "Anuphan");
export const v2FontClass = "";`,
};

/** Every part has its place. What was not given leaves it empty, and lets through what stands in it. */
const pageOf = (parts: string) => `
import { TimelineEditor } from "${TIMELINE_FOLDER}/TimelineEditor";
${parts}
const none = () => null;
const { panels, ...given } = parts;
/** Stands in for the page of a phone: whatever was given that lives there too, one under the other. */
const Column = ({ model, session, parts: { MoreMenu, Notices, ClipStage, Timeline, panels, ExportBox } }) => {
  const Panel = panels[model.panel.tab];
  return (
    <div style={{ height: "100%", overflow: "hidden auto", display: "flex", flexDirection: "column" }}>
      <Notices model={model} phone />
      <MoreMenu model={model} phone />
      {given.ClipStage && <div style={{ flex: "none", height: 260, alignSelf: "center" }}><ClipStage model={model} session={session} phone /></div>}
      {given.Timeline && <div style={{ flex: "none", height: 300, background: "var(--pk-ink)", color: "var(--pk-paper)" }}><Timeline model={model} phone rows={["pictures", "captions"]} /></div>}
      {model.panel.isOpen && <Panel model={model} phone />}
      <ExportBox model={model} phone />
    </div>
  );
};
const all = {
  TopBar: ({ menu }) => menu, MoreMenu: none, Notices: none, CaptionList: none, ClipStage: none, MiddleBar: none, Timeline: none, ExportBox: none, PhoneEditor: Column,
  PanelRail: ({ children }) => <div style={{ height: "100%", overflow: "hidden auto", padding: "0 24px" }}>{children}</div>,
  ...given, panels: { style: none, picture: none, subtitle: none, headline: none, logo: none, music: none, ...panels },
};
const View = ({ model, session }) => <TimelineEditor model={model} session={session} parts={all} />;`;

/** Makes the sample live. It knows nothing about the page round it. */
const VIEW = `
import { useState, useSyncExternalStore } from "react";
import { useMedia } from "./src/components/create/use-calm";
import { openTimeline } from "./scripts/fixtures/timeline-editor";
import { View as Shown } from "the-view-of-the-check";
const listeners = new Set();
const listen = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const plain = (value) => {
  if (value instanceof File) return value.name;
  if (typeof value === "function") return "function";
  if (value?.nativeEvent || value instanceof Event) return "event";
  return value === undefined ? null : JSON.parse(JSON.stringify(value, (key, one) => one instanceof Node ? null : one));
};
function begin({ sample, change }) {
  const calls = [];
  const timeline = openTimeline(sample, () => listeners.forEach((listener) => listener()), (path, ...given) => calls.push([path, ...given.map(plain)]));
  timeline.change(change);
  window.__timeline = {
    calls, change: timeline.change,
    now: () => { const { model, session } = timeline.now(); return { model: plain(model), timeMs: model.transport.clock.now(), playing: session.player.playing }; },
  };
  return timeline;
}
const View = ({ props }) => {
  const [timeline] = useState(() => begin(props));
  // The session is another one with every change, and so says that something is different.
  useSyncExternalStore(listen, () => timeline.now().session);
  const phone = useMedia("(max-width: ${TIMELINE.computerFromPx - 1}px)");
  return <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}><Shown {...timeline.now()} phone={phone} props={props.props} /></div>;
};`;

declare global {
  interface Window {
    __timeline: { calls: unknown[][]; change: (next: TimelineChange) => void; now: () => unknown };
  }
}

export type TimelineHarnessOptions = {
  /** Modules replaced for this check only (see `bundleStudio`). */
  stubs?: Record<string, string>;
} & (
  /** Source (tsx, imports from the root of the repo) that makes `parts`: those of `TimelineParts` this check is about. */
  | { parts: string; view?: undefined }
  /** Source that makes `View`, which gets `{ model, session, phone, props }`. `TimelineFrame` gives it colours and letters. */
  | { view: string; parts?: undefined }
);
export type OpenTimelineOptions = TimelineChange & {
  size?: readonly [number, number];
  /** For a `View` only. Plain data. */
  props?: Record<string, unknown>;
  /** Movement runs. Without it the person wants none. */
  moving?: boolean;
  /** The caller's own server. What nobody answers is an error in the browser. */
  answer?: Answerer;
  /** Requests may fail: the browser's own lines about it are no fault. */
  netErrors?: boolean;
};
/** The model as it travels out of the browser: its functions are gone. */
type Plain<Value> = Value extends (...given: never[]) => unknown ? never
  : Value extends readonly (infer One)[] ? Plain<One>[]
    : Value extends object ? { [Name in keyof Value as Value[Name] extends (...given: never[]) => unknown ? never : Name]: Plain<Value[Name]> } : Value;
export type OpenTimeline = {
  page: Page;
  /** Everything `/api/` was asked, in order. */
  requests: Request[];
  change: (next: TimelineChange) => Promise<void>;
  /** The functions of the model that were called: `["words.setText", 2, "แมว"]`, `["chosen.commands.caption-split.run"]`. */
  calls: (path?: string) => Promise<unknown[][]>;
  now: () => Promise<{ model: Plain<TimelineEditorModel>; timeMs: number; playing: boolean }>;
  /** Fails when the browser reported an error. */
  close: () => Promise<void>;
};

export async function openTimelineHarness({ parts, view, stubs }: TimelineHarnessOptions) {
  const harness = await openHarness({
    view: VIEW,
    stubs: { ...NO_FONTS, ...stubs, "the-view-of-the-check": `${view ?? pageOf(parts!)}\nexport { View };` },
  });
  async function open(sample: TimelineSampleName, { size = TIMELINE_SIZES[0], moving, answer, netErrors, props = {}, ...change }: OpenTimelineOptions = {}): Promise<OpenTimeline> {
    const { page, requests, close } = await harness.open("ready", { size, moving, answer, netErrors, props: { sample, change, props } });
    return {
      page, requests, close,
      change: async (next) => { await page.evaluate((given) => window.__timeline.change(given), next); await land(page); },
      calls: (path) => page.evaluate((wanted) => window.__timeline.calls.filter(([called]) => !wanted || called === wanted), path),
      now: () => page.evaluate(() => window.__timeline.now()) as ReturnType<OpenTimeline["now"]>,
    };
  }
  return { open, check: harness.check, finish: harness.finish };
}

// ── Measuring ──────────────────────────────────────────────────────────────

const SMALL = "[data-te-small]";
const both = (...selectors: (string | undefined)[]) => selectors.filter(Boolean).join(", ");
/** As in `clip-browser-harness.mts`. */
const PRESSED = "button, a[href], input:not([type=hidden]), select, textarea, summary, [contenteditable=true], [tabindex='0'], "
  + ["button", "slider", "radio", "checkbox", "switch", "tab", "option", "menuitem"].map((role) => `[role=${role}]`).join(", ");

/**
 * Everything that can be pressed is 44 px high and wide on a phone and 40 px on a computer, can be brought into the
 * window, and nothing lies over it. A border that is dragged (`separator`) is measured by its own check.
 */
export async function pressable(page: Page, skip = ""): Promise<string[]> {
  const least = page.viewport()!.width >= TIMELINE.computerFromPx ? 40 : 44;
  const small = await page.evaluate(([pressed, not, px]) => {
    const { called, roots, shown } = window.__look;
    const all = roots().flatMap((root) => [...root.querySelectorAll(pressed as string)]).filter((node) => !(not && node.closest(not as string)) && !node.matches("[role=separator]"))
      // The label is pressed for a small or hidden field.
      .map((node) => node instanceof HTMLInputElement && /radio|checkbox|file|range|color/.test(node.type) && node.labels?.[0] || node);
    return [...new Set(all)].filter(shown).flatMap((node) => {
      const { width, height } = node.getBoundingClientRect();
      const fits = (side: number) => side >= (px as number) - .5;
      const isCard = node.matches("[data-te-card]");
      // On a computer a row is as low as the design says. On a phone every row is high enough.
      const lowRow = px === 40 && (isCard || node.matches("[data-te-switch]"));
      return (isCard || fits(width)) && (lowRow || fits(height)) ? [] : [`${called(node)} is ${Math.round(width)} x ${Math.round(height)}, not ${px}`];
    });
  }, [PRESSED, skip, least] as const);
  return [...small, ...(await targets(page, skip)).filter((problem) => !/ is \d+ x \d+$/.test(problem) && !/^"[^"]*" is covered by <[^>]*data-te-card/.test(problem))];
}

/** Letters of 16 px and more, of 14 px where `data-te-small` says so, and no word that breaks in its middle. */
export async function letters(page: Page, skip = ""): Promise<string[]> {
  const small = await page.evaluate(([marked, not]) => window.__look.texts(not).filter(({ parent }) => parent.closest(marked)).flatMap(({ parent, content }) => {
    const size = parseFloat(getComputedStyle(parent).fontSize);
    return size < 14 ? [`"${content}" is ${size}px`] : [];
  }), [SMALL, skip]);
  return [...new Set(small), ...await lettering(page, both(skip, SMALL))];
}

/**
 * Every letter can be seen, or scrolled to: no box round it cuts it off, at a side or in its height. A box that scrolls
 * helps only as far as it really can, on that side, and only when the boxes round it show the place a letter is scrolled
 * to. A strip that is pushed sideways (`mayScroll`) may leave its cards at the edges, but a card may not cut its own
 * words. Words that end in "…" on purpose are marked with `data-te-dots`, on the box that draws the dots. Without the dots
 * the mark counts nothing.
 */
export const cutOff = (page: Page, skip = "", mayScroll = "") => page.evaluate(([not, strips, dots]) => {
  const { roots, texts } = window.__look;
  const pen = document.createElement("canvas").getContext("2d")!;
  const letters = new Intl.Segmenter("th", { granularity: "grapheme" });
  const styles = new Map<Element, CSSStyleDeclaration>();
  const styleOf = (node: Element) => styles.get(node) ?? styles.set(node, getComputedStyle(node)).get(node)!;
  /** The next box that can cut it. What is laid over the page is not cut by the boxes it was written in. */
  const outside = (node: Element) => /absolute|fixed/.test(styleOf(node).position) ? (node as HTMLElement).offsetParent : node.parentElement;
  const inner = (box: Element) => {
    const { left, top, width, height } = box.getBoundingClientRect();
    const { offsetWidth, offsetHeight, clientLeft, clientTop, clientWidth, clientHeight } = box as HTMLElement;
    const [x, y] = [width / offsetWidth || 1, height / offsetHeight || 1];
    return { x, y, left: left + clientLeft * x, top: top + clientTop * y, right: left + (clientLeft + clientWidth) * x, bottom: top + (clientTop + clientHeight) * y };
  };
  const range = document.createRange();
  /** The letters as they are drawn: a line is higher than what stands in it. */
  const drawn = (text: Text, parent: Element) => {
    const { fontStyle, fontWeight, fontSize, fontFamily } = styleOf(parent);
    pen.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
    return [...letters.segment(text.data)].filter(({ segment }) => segment.trim()).flatMap(({ index, segment }) => {
      range.setStart(text, index);
      range.setEnd(text, index + segment.length);
      const { left, right, top, height, width } = range.getBoundingClientRect();
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down, actualBoundingBoxAscent, actualBoundingBoxDescent } = pen.measureText(segment);
      const size = height / (up + down);
      return width || height ? [{ left, right, top: top + (up - actualBoundingBoxAscent) * size, bottom: top + (up + actualBoundingBoxDescent) * size, across: STILL, down: STILL }] : [];
    });
  };
  /** How far scrolling can move a letter: from so much to the left (up) to so much to the right (down). */
  type Way = readonly [least: number, most: number];
  const STILL: Way = [0, 0];
  /** With what this box can scroll itself, at `at` of `whole`. `backwards`: it begins at its end, as right to left does. */
  const longer = ([least, most]: Way, overflow: string, at: number, whole: number, seen: number, scale: number, backwards = false): Way => {
    const rest = /auto|scroll/.test(overflow) ? Math.max(0, whole - seen) : 0;
    return [least + (backwards ? at : at - rest) * scale, most + (backwards ? at + rest : at) * scale];
  };
  /** From `start` to `end` between two edges, at the best place it can be moved to: what is over, and the way that is left. */
  const between = (start: number, end: number, low: number, high: number, [least, most]: Way) => {
    const way: Way = [Math.max(least, low - start), Math.min(most, high - end)];
    const middle = (way[0] + way[1]) / 2;
    return { before: low - start - most, after: end + least - high, way: way[0] > way[1] ? [middle, middle] as Way : way };
  };
  const wrong: string[] = [];
  for (const { text, parent, content } of texts(not)) {
    const strip = strips ? parent.closest(strips) : null;
    let across = true;
    let seen: ReturnType<typeof drawn> | null = null;
    for (let box: Element | null = parent; box && roots()[0].contains(box); box = outside(box)) {
      const { direction, display, overflowX, overflowY, textOverflow, webkitLineClamp } = styleOf(box);
      if (/^(inline|contents)$/.test(display)) continue;
      if (strip && box.contains(strip)) across = false;
      const [atSides, inHeight] = [across && overflowX !== "visible", overflowY !== "visible"];
      if (!atSides && !inHeight) continue;
      seen ??= drawn(text, parent);
      const edge = inner(box);
      if (box.matches(dots)) {
        // What the dots stand for is not looked for further out either.
        if (webkitLineClamp !== "none") seen = seen.filter(({ top }) => top < edge.bottom - 1);
        else if (textOverflow === "ellipsis") seen = seen.filter(({ left }) => left < edge.right - 1).map((one) => ({ ...one, right: Math.min(one.right, edge.right) }));
      }
      const { scrollLeft, scrollWidth, clientWidth, scrollTop, scrollHeight, clientHeight } = box;
      let [side, px] = ["", 0];
      const over = (name: string, by: number) => { if (by > px) [side, px] = [name, by]; };
      seen = seen.map((one) => {
        let { across: sideways, down } = one;
        if (atSides) {
          const at = between(one.left, one.right, edge.left, edge.right, longer(sideways, overflowX, scrollLeft, scrollWidth, clientWidth, edge.x, direction === "rtl"));
          over("left", at.before);
          over("right", at.after);
          sideways = at.way;
        }
        if (inHeight) {
          const at = between(one.top, one.bottom, edge.top, edge.bottom, longer(down, overflowY, scrollTop, scrollHeight, clientHeight, edge.y));
          over("top", at.before);
          over("bottom", at.after);
          down = at.way;
        }
        return { ...one, across: sideways, down };
      });
      if (px <= 1) continue;
      wrong.push(`"${content}" is cut off at its ${side}: ${Math.round(px)}px, by <${box.tagName.toLowerCase()} class="${box.getAttribute("class") ?? ""}">`);
      break;
    }
  }
  return [...new Set(wrong)];
}, [skip, mayScroll, "[data-te-dots]"] as const);

export type TimelineMeasures = {
  /** This state has its one main button, or none. Left out: not looked at (a part without one). */
  main?: boolean;
  /** Words and buttons that belong to the clip itself, not to the page. */
  skip?: string;
  /** Strips that are meant to be pushed sideways: the rows of the time line. */
  mayScroll?: string;
};

/** Everything that is wrong in the window as it is, by what was looked at. */
export async function measureTimeline(page: Page, { main, skip, mayScroll }: TimelineMeasures = {}): Promise<Record<string, string[]>> {
  await land(page);
  const found: Record<string, string[]> = {
    first: main === undefined ? [] : await firstScreen(page, main),
    sideways: await sidewaysScroll(page, mayScroll),
    targets: await pressable(page, skip),
    lettering: await letters(page, skip),
    cut: await cutOff(page, skip, mayScroll),
    contrast: await contrast(page, skip),
    focus: (await focusOrder(page, skip)).problems,
  };
  return Object.fromEntries(Object.entries(found).filter(([, problems]) => problems.length));
}

/** The state at all seven widths: nothing is wrong, and a picture of each. `sizes`: only these, for one state of many. */
export async function everyWidth(page: Page, name: string, measures: TimelineMeasures = {}, sizes: readonly (readonly [number, number])[] = TIMELINE_SIZES) {
  for (const [width, height] of sizes) {
    await page.setViewport({ width, height });
    await shoot(page, name);
    assert.deepEqual(await measureTimeline(page, measures), {}, `${name} at ${width}x${height}`);
  }
}

// ── The check of itself ────────────────────────────────────────────────────

/** Small parts that are right, and the same parts with one fault each: the right measure must find it. */
const SELF = `
import { useRef } from "react";
import { GoButton } from "./src/components/create/kit";
import { MoreSettings } from "${TIMELINE_FOLDER}/MoreSettings";
import { pointsAt, press, useTime } from "${TIMELINE_FOLDER}/types";
let fault = "";
window.__fault = (name) => { fault = name; window.__timeline.change({}); };
const cut = { narrow: { width: 24, overflow: "hidden", whiteSpace: "nowrap" }, flat: { height: 8, overflow: "hidden" } };
const plain = { display: "inline-grid", placeItems: "center", minWidth: 40, minHeight: 40, padding: "0 12px", background: "#fff", border: "2px solid" };
const Do = ({ model, command, mark = "command" }) => <button type="button" {...{ ["data-" + mark]: command.id }} {...pointsAt(model, command.id)} data-will={model.commandPreview.shown?.done && model.commandPreview.shown.id === command.id || undefined} aria-disabled={!command.available} style={{ ...plain, minHeight: fault === "low" ? 34 : fault === "phone" ? 41 : 44 }} onClick={() => press(command, model.say)}>{command.name}</button>;
const Said = ({ model }) => <p role="status" style={{ position: "absolute", top: 70, left: 24, background: "var(--pk-paper)" }}>{model.said?.words}</p>;
const Clock = ({ model }) => <b data-time>{Math.round(useTime(model.transport.clock) / 100)}</b>;
const Rows = ({ model, phone, rows }) => {
  const from = useRef(0);
  return (
    <div style={{ height: "100%", padding: "0 24px", overflow: "hidden auto" }}>
      <p data-te-small={fault === "unmarked" ? undefined : ""} style={{ fontSize: fault === "tiny" ? 13 : 14 }}>0:00</p>
      {rows.map((row) => model.rows[row] && (
        <div key={row} data-row={row} style={{ position: "relative", display: "flex", height: phone ? 48 : 30 }}>
          <button type="button" data-te-switch aria-label={"แสดง " + row} style={{ flex: "none", width: fault === "switch" ? 30 : 48 }} onClick={() => press({ ...model.rows[row].shown, run: () => model.rows[row].shown.set(!model.rows[row].shown.on) }, model.say)} disabled={!model.rows[row].shown}>
            <i style={{ display: "block", width: 8, height: 8, margin: "auto", background: model.rows[row].shown?.on ? "currentColor" : "none", border: "1px solid" }} /></button>
          <div role="listbox" aria-label={row} style={{ position: "relative", flex: 1 }}>
            {model.rows[row].cards.slice(0, 12).map((card, place, { length }) => (
              <div key={card.id} data-te-card role="option" aria-label={row + " " + place} aria-selected={model.selection?.id === card.id}
                tabIndex={(model.selection?.row === row && model.rows[row].cards.slice(0, 12).some(({ id }) => id === model.selection.id) ? model.selection.id === card.id : !place) ? 0 : -1}
                onClick={() => model.select({ row, id: card.id })}
                onPointerDown={(event) => { if (row !== "captions") return; from.current = event.clientX; event.currentTarget.setPointerCapture(event.pointerId); model.drag.start(); }}
                onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) model.drag.change({ row, cards: [{ index: card.index, startMs: card.startMs, endMs: card.endMs + (event.clientX - from.current) }] }); }}
                onPointerUp={() => { if (row === "captions") model.drag.commit(); }}
                style={{ position: "absolute", top: 2, bottom: 2, left: place * 100 / length + "%", width: 60 / length + "%", background: "#fff8ee" }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};
const parts = {
  TopBar: ({ model }) => (
    <div style={{ display: "flex", gap: 12, alignItems: "center", height: "100%", padding: "0 24px" }}>
      <button type="button" style={plain} onClick={model.links.back}>กลับ</button><h1 style={{ flex: 1, fontSize: 18 }}>{model.name}</h1>
      <p data-save>{model.commandPreview.shown?.done?.words ?? model.save.state}</p>
      <GoButton style={{ height: 44 }} onClick={model.exporting.open}>ส่งออก</GoButton>
    </div>),
  Notices: Said,
  CaptionList: ({ model, layout }) => <p style={{ padding: "8px 24px" }}>{layout.list ? <button type="button" style={plain} onClick={() => layout.list.setOpen(true)}>ซับทั้งหมด</button> : model.words.captions[0]?.text}</p>,
  ClipStage: ({ session }) => <video ref={session.player.videoRef} src={session.player.previewVideoUrl} muted playsInline style={{ height: "100%", aspectRatio: "9 / 16" }} />,
  MiddleBar: ({ model, layout }) => (window.__sizes = layout.sizes) && (
    <div style={{ display: "flex", gap: 12, alignItems: "center", height: "100%", padding: "0 24px" }}>
      {model.chosen?.commands.map((command) => <Do key={command.id} model={model} command={command} />)}
      <button type="button" data-play style={plain} onClick={model.transport.toggle}>เล่น</button><Clock model={model} />
      <button type="button" data-higher style={plain} onClick={() => layout.sizes.timeline.set(300)}>สูงขึ้น</button>
    </div>),
  Timeline: Rows,
  panels: {
    picture: ({ model }) => (
      <><div style={{ display: "flex", gap: 12 }}>{model.picture.chosen && [model.picture.chosen.shorter, model.picture.chosen.longer].map((command) => <Do key={command.id} model={model} command={command} mark="len" />)}</div>
        {model.picture.reuse.list.map(({ src, numbers, inUse }) => <button key={src} type="button" data-reuse={src} aria-pressed={inUse} style={plain} onClick={() => model.picture.reuse.use(model.picture.chosen.window.index, src)}>{"ภาพ " + numbers.join(", ")}</button>)}</>),
    music: ({ model }) => (
      <><p style={{ color: fault === "pale" ? "#a89f92" : undefined, ...cut[fault] }}>เพลงประกอบ</p>{fault === "wide" && <p style={{ marginLeft: 900 }}>กว้าง</p>}
        {fault === "notab" && <button type="button" tabIndex={-1} style={plain}>แก้</button>}
        {fault === "second" && <GoButton style={{ marginBottom: 40 }}>อีกปุ่ม</GoButton>}
        <MoreSettings tab="music" wanted={!!model.panel.wish}><button type="button" data-inside style={plain} onClick={model.panel.done}>เสียงดนตรี</button></MoreSettings></>),
  },
};`;

declare global {
  interface Window { __fault: (name: string) => void; __sizes: TimelineLayout["sizes"] }
}

/** What is true of every sample, whoever draws it. */
function checkSample(name: TimelineSampleName) {
  const { model, session } = openTimeline(name).now();
  const rows = Object.entries(model.rows).filter(([, row]) => row);
  assert.deepEqual(rows.filter(([, row]) => row!.cards.some((card, place, all) => card.endMs <= card.startMs || (place > 0 && card.startMs < all[place - 1].endMs))).map(([row]) => row), [], "cards stand one after the other");
  for (const [, row] of rows) assert.equal(new Set(row!.cards.map(({ id }) => id)).size, row!.cards.length, "each card has its own id");
  assert.deepEqual(rows.flatMap(([, row]) => row!.cards).filter(({ endMs }) => endMs > model.transport.durationMs), [], "no card is longer than the clip");
  if (model.selection) assert.ok(model.rows[model.selection.row]?.cards.some(({ id }) => id === model.selection!.id), "what is chosen is there");
  assert.equal(model.chosen === null, model.selection === null, "what is chosen has its commands");
  assert.equal(session.captions, model.words.captions, "the clip shows the same words");
  const [cards, making] = [model.rows.captions.cards, model.exporting.state];
  if (making.step === "empty-caption") assert.equal(cards.find(({ id }) => id === making.cardId)?.empty, true, "the caption that stops the file is empty");

  // Row, panel and file go by one rule.
  const { rows: { music: song }, music, exporting } = model;
  const isOn = hasMusic(session.music);
  assert.deepEqual([song.shown?.on ?? false, music.isOn, exporting.hasMusic, exporting.withoutMusicToo !== null], [isOn, isOn, isOn, isOn], "is there music");
  assert.equal(song.cards.length, song.shown ? 1 : 0, "a song to switch on or off has its card");
  assert.deepEqual([music.value, music.isFirst, music.backToFirst !== null], [session.music.value, !session.music.changed, session.music.baseHasMusic]);
  assert.ok(!music.level.available || music.value.track, "only a song of the library can be made louder");

  // "ใช้ซ้ำจากคลิปนี้"
  const { windows, chosen, reuse } = model.picture;
  assert.equal(new Set(reuse.list.map(({ src }) => src)).size, reuse.list.length, "each file is there once");
  for (const { src, picture, numbers, inUse } of reuse.list) {
    assert.equal(picture.src, src);
    assert.equal(picture.atSec, undefined, "a scene drawn by code is not offered");
    assert.deepEqual(numbers, windows.flatMap((window, place) => window.picture?.src === src && window.edit?.kind !== "ai" ? [place + 1] : []), "its places");
    assert.equal(inUse, numbers.includes(chosen?.number ?? 0), "in use at the chosen place");
  }
  if (chosen) for (const command of [chosen.shorter, chosen.longer]) assert.ok(model.chosen!.commands.includes(command), "the command of the middle bar");

  // What the command under the pointer would do
  const { shown } = model.commandPreview;
  if (shown) {
    const { name: called, available } = model.chosen!.commands.find(({ id }) => id === shown.id)!;
    assert.ok(available && (shown.done || shown.mark), "an available command that shows something");
    if (shown.mark) {
      const { row, startMs, endMs, strip } = shown.mark;
      assert.ok(startMs >= 0 && startMs < endMs && endMs <= model.transport.durationMs, "the mark is in the clip");
      assert.ok(row !== "pictures" || (strip && strip.startSec >= 0), "a stretch of pictures has its film");
    }
    if (shown.done) {
      assert.equal(shown.done.words, `ถ้ากด${called}`);
      for (const [row, now] of rows) {
        const cards = shown.done.rows[row as keyof typeof model.rows]!.cards as { id: string; number?: number }[];
        for (const { id, number } of cards) assert.equal(number, (now!.cards as { id: string; number?: number }[]).find((card) => card.id === id)?.number, "a card keeps its id and number");
      }
      const { selection } = shown.done;
      if (selection) assert.ok(shown.done.rows[selection.row]!.cards.some(({ id }) => id === selection.id), "what is chosen in the copy is there");
      assert.equal(shown.done.clip.shown.captions.length, shown.done.rows.captions.cards.length, "the clip shows the words of the copy");
    }
  }
  // Whatever is off says why.
  const seen = new Set<object>();
  const look = (value: unknown, path: string) => {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if ("available" in value && value.available === false) assert.ok("reason" in value && typeof value.reason === "string" && value.reason, `${path} says why it is off`);
    for (const [key, one] of Object.entries(value)) look(one, `${path}.${key}`);
  };
  look(model, "model");
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function checkItself() {
  const harness = await openTimelineHarness({ parts: SELF });
  const { check, open } = harness;
  const lines = { mayScroll: "[data-row]" };

  check(`${Object.keys(TIMELINE_SAMPLES).length} samples hold together`, async () => {
    for (const name of Object.keys(TIMELINE_SAMPLES) as TimelineSampleName[]) {
      try { checkSample(name); } catch (error) { throw new Error(`${name}: ${(error as Error).message}`); }
    }
  });
  check("music goes quiet and comes back as it was, by the switch of the row, the panel and the command", async () => {
    const quietly = {
      "the switch": ({ rows }: TimelineEditorModel) => rows.music.shown!.set(false),
      "the panel": ({ music }: TimelineEditorModel) => music.set({ track: null }),
      "the command": ({ chosen }: TimelineEditorModel) => press(chosen!.commands.find(({ id }) => id === "music-remove")!, assert.fail),
    };
    const other = { track: "/music/other.mp3", volume: .6, ducking: true };
    const changes = { "its first song": () => {}, "another song": ({ music }: TimelineEditorModel) => { music.set({ track: other.track }); music.set({ volume: other.volume }); } };
    for (const [how, quiet] of Object.entries(quietly)) for (const sample of ["normal", "musicOnlyInFilm", "noMusic"] as const) for (const [what, change] of Object.entries(changes)) {
      const timeline = openTimeline(sample);
      const now = () => timeline.now().model;
      change(now());
      const [{ music: before, rows }, { music: played }] = [now(), timeline.now().session];
      if (sample === "noMusic" && what === "its first song") {
        assert.deepEqual([before.isOn, before.backToFirst, rows.music, now().exporting.hasMusic], [false, null, { shown: null, cards: [] }, false]);
        continue;
      }
      const title = `${sample}, ${what}, ${how}`;
      if (what === "another song") assert.deepEqual(before.value, other, title);
      assert.equal(before.isOn, true, title);
      now().select({ row: "music", id: "music-0" });
      quiet(now());
      assert.deepEqual([now().music.isOn, now().rows.music.shown!.on, now().exporting.hasMusic, now().exporting.withoutMusicToo], [false, false, false, null], title);
      assert.deepEqual(now().rows.music.cards, rows.music.cards, `${title}: its card stays`);
      now().rows.music.shown!.set(true);
      assert.deepEqual([timeline.now().session.music, now().music.isFirst], [played, before.isFirst], title);
      now().history.undo.run();
      assert.equal(now().music.isOn, false, `${title}: one step`);
    }
  });
  check("a caption never becomes too short nor lies over another one, and what is chosen is there after undo", async () => {
    const timeline = openTimeline("normal");
    const now = () => timeline.now().model;
    const { captions } = now().words;
    /** How long each is seen: until the next one begins. */
    const lengths = () => now().words.captions.map(({ startMs, endMs }, at, all) => Math.min(endMs, all[at + 1]?.startMs ?? now().transport.durationMs) - startMs);
    // A clip may bring one that is shorter. It is left as it is.
    const least = lengths().map((ms) => Math.min(ms, TIMELINE.captionMinMs));
    const moves = [[2, 0, 0], [2, 99_999, 99_999], [2, captions[2].startMs, 99_999], [2, captions[2].endMs - 50, captions[2].endMs], [captions.length - 1, 99_999, 99_999]] as const;
    for (const [index, startMs, endMs] of moves) {
      now().drag.start();
      now().drag.change({ row: "captions", cards: [{ index, startMs, endMs }] });
      assert.ok(lengths().every((ms, at) => ms >= least[at]), `${index} to ${startMs}, ${endMs}: ${lengths()}`);
      now().drag.cancel();
      assert.equal(now().words.captions, captions);
    }

    // Colours of single cards stay with their cards.
    now().select({ row: "captions", id: now().rows.captions.cards[1].id });
    timeline.change({ clip: { overrides: { 0: { textColor: "#000000" }, 1: { textColor: "#111111" }, 2: { textColor: "#222222" } } } });
    now().chosen!.commands.find(({ id }) => id === "caption-delete")!.run();
    assert.deepEqual(now().words.overrides, { 0: { textColor: "#000000" }, 1: { textColor: "#222222" } });
    now().history.undo.run();

    // The last one goes, and a new one may stand in its place, but not in the last moment of the clip.
    const last = now().words.captions.at(-1)!;
    now().select({ row: "captions", id: now().rows.captions.cards.at(-1)!.id });
    now().chosen!.commands.find(({ id }) => id === "caption-delete")!.run();
    timeline.change({ timeMs: last.endMs - 200 });
    assert.equal(now().words.add.available, false);
    timeline.change({ timeMs: last.startMs + 10 });
    now().words.add.run();
    const added = now().selection!;
    assert.ok(added.id.startsWith("new-") && lengths().at(-1)! >= TIMELINE.captionMinMs);
    now().history.undo.run();
    assert.deepEqual([now().selection, now().chosen], [null, null], "the new one is gone");
    now().history.redo.run();
    assert.ok(now().rows.captions.cards.some(({ id }) => id === added.id));
    now().select({ row: "captions", id: "caption-1" });
    now().history.undo.run();
    assert.equal(now().selection!.id, "caption-1", "what is still there stays chosen");
  });
  for (const [half, sizes] of [["wide", TIMELINE_SIZES.slice(0, 4)], ["narrow", TIMELINE_SIZES.slice(4)]] as const) {
    check(`parts that are right: nothing is found at the ${half} widths`, async () => {
      const { page, close } = await open("chosenCaption", { size: sizes[0], desk: { tab: "music" } });
      await everyWidth(page, "self", { main: half === "wide", ...lines }, sizes);
      await close();
    });
  }

  const faults: Record<string, [measures: string, says: RegExp]> = {
    low: ["targets", /^"[^"]+" is \d+ x 34, not 40$/], switch: ["targets", /^"แสดง [a-z]+" is 30 x 30, not 40$/],
    unmarked: ["lettering", /^"0:00" is 14px$/], tiny: ["lettering", /^"0:00" is 13px$/],
    pale: ["contrast", /"เพลงประกอบ" has a contrast of 2\./], wide: ["sideways, cut", /^"กว้าง" leaves the window$/],
    notab: ["focus", /"แก้" is never reached with Tab/], second: ["first", /2 main buttons/],
    narrow: ["cut", /^"เพลงประกอบ" is cut off at its right: \d\dpx, by <p /], flat: ["cut", /^"เพลงประกอบ" is cut off at its bottom: \d+px, by <p /],
  };
  check(`each fault is found by its own measures and by no other: ${Object.keys(faults).join(", ")}`, async () => {
    const { page, close } = await open("chosenCaption", { desk: { tab: "music" } });
    for (const [name, [measures, says]] of Object.entries(faults)) {
      await page.evaluate((one) => window.__fault(one), name);
      const found = await measureTimeline(page, { main: true, ...lines });
      assert.equal(Object.keys(found).join(", "), measures, `${name}: ${JSON.stringify(found)}`);
      assert.match(Object.values(found)[0][0], says);
    }
    await close();
  });
  check("words that are cut off: what cuts, what scrolls, and dots that are meant", async () => {
    const { page, close } = await open("normal");
    const LONG = "แมวส้มนอนหลับอยู่ริมหน้าต่างทั้งวัน";
    const cases: [html: string, cutAt: string | null][] = [
      [`<div style="width:90px;overflow:hidden"><p style="white-space:nowrap">${LONG}</p></div>`, "right"],
      [`<div style="width:90px;overflow:clip"><p style="white-space:nowrap;direction:rtl">${LONG}</p></div>`, "left"],
      [`<div style="width:90px;height:40px;overflow:hidden"><p>${LONG}</p></div>`, "bottom"],
      [`<div style="height:30px;overflow:hidden"><p style="margin-top:-12px">${LONG}</p></div>`, "top"],
      // Every line fits, the letters stand higher than it.
      [`<p style="line-height:.5;overflow:hidden">ปี่ นี้ ญฐ</p>`, "top"],
      [`<p style="line-height:1.45;overflow:hidden">ปี่ นี้ ญฐ</p>`, null],
      [`<div style="width:90px;height:40px;overflow:auto"><p style="white-space:nowrap">${LONG}</p><p>${LONG}</p></div>`, null],
      // It could scroll and has nothing to: what cuts is the box round it.
      [`<div style="width:90px;overflow:hidden"><div style="width:max-content;overflow:auto"><p style="white-space:nowrap">${LONG}</p></div></div>`, "right"],
      [`<div style="height:12px;overflow:hidden"><div style="overflow:auto"><p>${LONG}</p></div></div>`, "bottom"],
      // It scrolls, but its own end lies outside the box round it.
      [`<div style="width:90px;overflow:hidden"><div style="width:180px;overflow:auto"><p style="white-space:nowrap">${LONG}</p></div></div>`, "right"],
      [`<div style="height:40px;overflow:hidden"><div style="width:90px;height:80px;overflow:auto"><p>${LONG}</p></div></div>`, "bottom"],
      // All of it lies outside. Its words can be pushed towards the place that is seen, but not out of their own box.
      [`<div style="width:90px;overflow:hidden"><div style="margin-left:100px;width:90px;overflow:auto"><div style="width:400px"><p style="width:80px">${LONG}</p></div></div></div>`, "right"],
      [`<div style="width:90px;height:60px;overflow:hidden"><div style="height:100%;overflow:auto"><p style="white-space:nowrap">${LONG}</p><p>${LONG}</p></div></div>`, null],
      // Down it scrolls. To the side it does not, and the box round it cuts there.
      [`<div style="width:90px;overflow:hidden"><div style="width:240px;height:30px;overflow:auto"><p>${LONG}</p><p>${LONG}</p></div></div>`, "right"],
      // Pushed out over the start, where nobody can scroll to.
      [`<div style="width:90px;overflow:auto"><p style="white-space:nowrap;margin-left:-40px">${LONG}</p></div>`, "left"],
      [`<div style="width:90px;overflow:auto;direction:rtl"><p style="white-space:nowrap">${LONG}</p></div>`, null],
      // Scrolls down only, and is cut at the side.
      [`<div style="width:90px;height:40px;overflow:hidden auto"><p style="white-space:nowrap">${LONG}</p></div>`, "right"],
      // Over the page, although it is written in a small box.
      [`<div style="width:20px;height:20px;overflow:hidden"><p style="position:absolute;white-space:nowrap">${LONG}</p></div>`, null],
      [`<div style="position:relative;width:20px;height:20px;overflow:hidden"><p style="position:absolute;white-space:nowrap">${LONG}</p></div>`, "right"],
      // The time line moves its row; the card moves with it.
      [`<div style="width:90px;overflow:hidden"><div data-row style="display:flex;translate:-60px"><div data-te-card style="flex:none">${LONG}</div></div></div>`, null],
      [`<div style="width:90px;overflow:hidden"><div data-row style="display:flex"><div data-te-card style="flex:none;width:60px;overflow:hidden;white-space:nowrap">${LONG}</div></div></div>`, "right"],
      [`<div data-te-dots style="width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${LONG}</div>`, null],
      [`<div style="width:90px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${LONG}</div>`, "right"],
      [`<div data-te-dots style="width:90px;overflow:hidden;white-space:nowrap">${LONG}</div>`, "right"],
      [`<div data-te-dots style="width:90px;height:9px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${LONG}</div>`, "bottom"],
      [`<div data-te-dots style="width:120px;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2">${LONG}</div>`, null],
    ];
    const found = await page.evaluate(() => { document.querySelector("#part")!.innerHTML = '<div class="pk te" id="case"></div>'; }).then(async () => {
      const all: (string | null)[] = [];
      for (const [html] of cases) {
        await page.evaluate((inside) => { document.querySelector("#case")!.innerHTML = inside; }, html);
        const [first = null, ...more] = await cutOff(page, "", "[data-row]");
        assert.deepEqual(more, []);
        all.push(first && /at its (\w+)/.exec(first)![1]);
      }
      return all;
    });
    assert.deepEqual(cases.map(([html], at) => [html, found[at]]), cases);
    await close();
  });
  check("41 px is enough on a computer and too little on a phone, where a row is no excuse either", async () => {
    const { page, close } = await open("chosenMusic", { size: [390, 844], desk: { tab: "music" } });
    await page.evaluate(() => { document.querySelector<HTMLElement>(".te-more-by")!.style.minHeight = "41px"; });
    await land(page);
    assert.deepEqual(await pressable(page), [`"ปรับเพิ่ม" is ${await page.$eval(".te-more-by", (by) => Math.round(by.getBoundingClientRect().width))} x 41, not 44`]);
    await page.evaluate(() => { document.querySelector<HTMLElement>("[data-row=captions]")!.style.height = "30px"; });
    await land(page);
    assert.ok((await pressable(page)).some((problem) => /^"captions \d+" is \d+ x 26, not 44$/.test(problem)));
    await close();
  });

  check("the sample lives: pressed, dragged, undone, and every call is told", async () => {
    const { page, calls, change, now, close } = await open("chosenCaption");
    const count = (await now()).model.words.captions.length;
    await page.click("[data-command=caption-merge]");
    assert.equal((await now()).model.words.captions.length, count - 1);
    assert.deepEqual(await calls("chosen.commands.caption-merge.run"), [["chosen.commands.caption-merge.run"]]);
    // Off limits: the reason is said, and nothing happens.
    await change({ timeMs: 0 });
    await page.click("[data-command=caption-split]");
    assert.equal((await now()).model.words.captions.length, count - 1);
    assert.equal(await page.$eval("[role=status]", (said) => said.textContent), "เลื่อนเส้นแดงมาที่ซับนี้ก่อน");

    const card = (await page.$("[data-row=captions] [data-te-card]"))!;
    const { x, y, width, height } = (await card.boundingBox())!;
    const { endMs } = (await now()).model.words.captions[0];
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 - 40, y + height / 2, { steps: 5 });
    await page.mouse.up();
    const dragged = (await now()).model.words.captions[0].endMs;
    assert.ok(dragged < endMs, `${dragged} is before ${endMs}`);
    assert.ok((await calls("drag.change")).length >= 2);

    // One step for the whole drag, one for the merge, and then there is nothing left.
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyZ");
    assert.equal((await now()).model.words.captions[0].endMs, endMs);
    await page.keyboard.press("KeyZ");
    assert.equal((await now()).model.words.captions.length, count);
    await page.keyboard.press("KeyZ");
    assert.equal((await now()).model.said!.words, "ยังไม่มีอะไรให้ย้อน");
    await page.keyboard.press("KeyY");
    await page.keyboard.up("Control");
    assert.equal((await now()).model.words.captions.length, count - 1);
    await close();
  });

  const LONG = TIMELINE.previewAfterMs + 60;
  check("a command that is pointed at: when its preview comes and goes", async () => {
    const seen: (string | null)[] = [];
    let may = true;
    const pointer = commandPointer({ may: (id) => may && id !== "caption-split", show: (id) => { if (id !== (seen.at(-1) ?? null)) seen.push(id); } });
    const since = () => seen.splice(0);
    const at = (clientX: number) => ({ clientX, clientY: 5 });
    pointer.point("caption-merge", at(0));
    await wait(TIMELINE.previewAfterMs / 3);
    pointer.point("caption-merge", at(3));
    assert.deepEqual(since(), [], "not at once");
    await wait(LONG);
    assert.deepEqual(seen, ["caption-merge"]);
    pointer.point(null, at(50));
    pointer.point("caption-delete", at(60));
    assert.deepEqual(seen, ["caption-merge", null, "caption-delete"], "the next one comes at once");
    pointer.point("caption-split", at(90));
    assert.deepEqual(seen.at(-1), null, "a command without one takes it away");
    await wait(LONG);
    pointer.point("caption-delete", at(60));
    pointer.point(null, at(61));
    await wait(LONG);
    assert.deepEqual(seen.at(-1), null, "gone again before its time");

    // Pressed: nothing until it was left and the pointer has moved.
    pointer.point("caption-delete", at(60));
    await wait(LONG);
    assert.equal(seen.at(-1), "caption-delete");
    pointer.end();
    assert.equal(seen.at(-1), null);
    for (const [id, x] of [["caption-delete", 90], ["caption-merge", 62], ["caption-delete", 62]] as const) pointer.point(id, at(x));
    await wait(LONG);
    assert.equal(seen.at(-1), null, "a button that comes to lie under it is not pointed at");
    pointer.point("caption-merge", at(70));
    await wait(LONG);
    assert.equal(seen.at(-1), "caption-merge");
    // With the keyboard there is no way to move.
    pointer.end();
    pointer.point(null);
    pointer.point("caption-merge");
    await wait(TIMELINE.previewAfterMs / 3);
    may = false;
    await wait(LONG);
    assert.equal(seen.at(-1), null, "playing began meanwhile");
  });

  check("a preview changes nothing: no step, no save, and rows, words and pictures stay the same objects", async () => {
    for (const [name, id] of [["chosenCaption", "caption-delete"], ["chosenCaption", "caption-merge"], ["chosenPicture", "picture-longer"], ["chosenMusic", "music-remove"]] as const) {
      const live = openTimeline(name);
      const [{ model: before, session }, stays] = [live.now(), ({ rows, words, picture, selection, save, history }: TimelineEditorModel) =>
        [rows, words, words.captions, picture.windows, picture.reuse.list, selection, save.state, history.undo.available] as const];
      before.commandPreview.point(id);
      await wait(LONG);
      const { model, session: then } = live.now();
      assert.equal(model.commandPreview.shown?.id, id);
      stays(before).forEach((one, place) => assert.ok(Object.is(one, stays(model)[place]), `${id}: ${place}`));
      assert.equal(then.captions, session.captions);
      const { done, mark } = model.commandPreview.shown;
      assert.equal(done === null, id === "picture-longer");
      // What was shown is what a press makes.
      model.chosen!.commands.find((command) => command.id === id)!.run();
      const { model: pressed } = live.now();
      assert.equal(pressed.commandPreview.shown, null);
      const spans = ({ rows }: Pick<TimelineEditorModel, "rows">) => Object.values(rows).map((row) => row?.cards.map((card: { id: string; startMs: number; endMs: number }) => [card.id, card.startMs, card.endMs]));
      if (done) assert.deepEqual(spans(done), spans(pressed), `${id}: as it was shown`);
      else assert.equal(pressed.rows.pictures.cards[1].endMs, mark!.endMs);
      pressed.history.undo.run();
      assert.deepEqual(spans(live.now().model), spans(before), `${id}: one step`);
    }
  });

  check("pointer and keyboard on a command, on a computer only", async () => {
    const { page, requests, calls, change, now, close } = await open("chosenCaption");
    const asked = requests.length;
    const shown = async () => (await now()).model.commandPreview.shown?.id ?? null;
    const comes = (words: string) => page.waitForFunction((wanted) => document.querySelector("[data-save]")!.textContent === wanted, { timeout: 5_000 }, words);
    const [merge, away] = ["[data-command=caption-merge]", "h1"];
    const count = (await now()).model.words.captions.length;
    await page.hover(merge);
    await comes("ถ้ากดรวมกับถัดไป");
    assert.deepEqual(await page.$$eval("[data-will]", (all) => all.map((one) => one.getAttribute("data-command"))), ["caption-merge"]);
    await page.hover(away);
    await comes("saved");
    // The red line does not stand on this caption: split is off limits and shows nothing.
    await page.hover("[data-command=caption-split]");
    await wait(LONG);
    assert.equal(await shown(), null);
    assert.equal((await now()).model.words.captions.length, count);

    await page.hover(merge);
    await comes("ถ้ากดรวมกับถัดไป");
    await page.click(merge);
    assert.equal((await now()).model.words.captions.length, count - 1);
    await wait(LONG);
    assert.equal(await shown(), null, "not again under a pointer that rests");
    await change({ desk: { save: "saved" } });
    await page.hover(away);
    await page.hover(merge);
    await comes("ถ้ากดรวมกับถัดไป");
    // Playing takes it away, and none comes meanwhile.
    await page.evaluate(() => document.querySelector<HTMLElement>("[data-play]")!.click());
    assert.equal(await shown(), null);
    await page.hover("[data-command=caption-delete]");
    await wait(LONG);
    assert.deepEqual([await shown(), (await now()).playing], [null, true]);
    await page.evaluate(() => document.querySelector<HTMLElement>("[data-play]")!.click());
    await page.hover(away);

    // With the keyboard. A click gives the focus too, and that one does not count.
    await page.focus("[data-higher]");
    await page.keyboard.down("Shift");
    for (let turn = 0; turn < 2; turn += 1) await page.keyboard.press("Tab");
    await page.keyboard.up("Shift");
    assert.equal(await page.evaluate(() => document.activeElement!.getAttribute("data-command")), "caption-delete");
    await comes("ถ้ากดลบ");
    await page.keyboard.press("Tab");
    await comes("saved");
    assert.equal(requests.length, asked, "nothing was asked");

    // Half a second more or less, from the panel: a mark and no words. On a phone nothing at all.
    await change({ desk: { selection: { row: "pictures", id: (await now()).model.rows.pictures.cards[1].id }, tab: "picture", toolOpen: true } });
    await page.hover("[data-len=picture-longer]");
    await page.waitForFunction(() => (window.__timeline.now() as { model: TimelineEditorModel }).model.commandPreview.shown?.mark?.words === "+", { timeout: 5_000 });
    assert.deepEqual([await page.$eval("[data-save]", (save) => save.textContent), await page.$("[data-will]")], ["saved", null]);
    await page.mouse.move(0, 0);
    await page.setViewport({ width: 390, height: 844 });
    await page.waitForFunction(() => !document.querySelector("[data-save]"));
    const before = (await calls("commandPreview.point")).filter(([, id]) => id).length;
    await page.hover("[data-len=picture-longer]");
    await wait(LONG);
    assert.deepEqual([await shown(), (await calls("commandPreview.point")).filter(([, id]) => id).length], [null, before]);
    await close();
  });

  check("the window becomes narrow under the pointer: the preview goes, and none comes after it", async () => {
    const { page, calls, now, close } = await open("chosenCaption");
    const shown = async () => (await now()).model.commandPreview.shown?.id ?? null;
    const asPhone = async () => { await page.setViewport({ width: 390, height: 844 }); await page.waitForFunction(() => !document.querySelector("[data-save]")); };
    const asComputer = async () => { await page.setViewport({ width: 1440, height: 900 }); await page.waitForSelector("[data-save]"); };
    const merge = "[data-command=caption-merge]";
    await page.hover(merge);
    await page.waitForFunction(() => document.querySelector("[data-save]")!.textContent === "ถ้ากดรวมกับถัดไป", { timeout: 5_000 });
    await asPhone();
    assert.equal(await shown(), null);
    await asComputer();
    await wait(LONG);
    assert.equal(await shown(), null, "wide again");

    // While its time still runs. It is made longer here, or the window would not be narrow before it is over.
    await page.hover("h1");
    await page.evaluate((after) => {
      const own = window.setTimeout.bind(window);
      window.setTimeout = ((run: () => void, ms: number) => own(run, ms === after ? 1_500 : ms)) as typeof window.setTimeout;
    }, TIMELINE.previewAfterMs);
    const told = async () => (await calls("commandPreview.point")).map(([, id]) => id).at(-1);
    await page.hover(merge);
    assert.deepEqual([await told(), await shown()], ["caption-merge", null]);
    await asPhone();
    assert.equal(await told(), null, "the frame says that nothing is pointed at");
    await wait(1_600);
    assert.equal(await shown(), null);
    await close();
  });

  check("a picture of this clip at another place too: one step, and its numbers follow", async () => {
    const live = openTimeline("pictureUsedTwice");
    const list = () => live.now().model.picture.reuse.list.map(({ numbers, inUse }) => [numbers.join(", "), inUse]);
    const [first, ...others] = live.now().model.picture.reuse.list;
    assert.deepEqual(list(), [["1", false], ["2, 5", true], ["3", false], ["4", false], ["6", false], ["", false]]);
    const { chosen } = live.now().model.picture;
    assert.equal(live.now().model.picture.reuse.use(chosen!.window.index, others[0].src), true);
    assert.equal(live.now().model.history.undo.available, false, "it has this one already");
    live.now().model.picture.reuse.use(chosen!.window.index, first.src);
    assert.deepEqual(list(), [["1, 5", true], ["2", false], ["3", false], ["4", false], ["6", false], ["", false]]);
    assert.equal(live.now().model.picture.windows[4].edit?.kind, undefined);
    // Its own first one again: nothing waits any more.
    live.now().model.picture.reuse.use(chosen!.window.index, others.at(-1)!.src);
    assert.equal(live.now().model.picture.windows[4].edit, null);
    live.now().model.history.undo.run();
    live.now().model.history.undo.run();
    assert.deepEqual(list()[1], ["2, 5", true]);
    assert.deepEqual(openTimeline("picturesNotReusable").now().model.picture.reuse.list, []);
  });
  check("while pictures are being put in, one that is chosen is shown at once, waits, and goes in once", async () => {
    const STOCK = { kind: "stock", src: "/found.mp4", keyword: "ฝน", clipDuration: 12.5 } as const;
    const ways: Record<string, (picture: TimelineEditorModel["picture"], at: number) => boolean> = {
      "ใช้ซ้ำจากคลิปนี้": ({ reuse, windows }, at) => reuse.use(at, windows[4].picture!.src),
      "a search": ({ choose }, at) => choose(at, STOCK),
      "a picture among other changes": ({ change, windows }, at) => change([{ windowIndex: at, change: { src: windows[4].picture!.src, clipDuration: 6.9 } }]),
    };
    for (const [how, use] of Object.entries(ways)) for (const place of [1, 2]) {
      const live = openTimeline("puttingPicturesIn");
      const now = () => live.now().model;
      const waiting = () => now().rows.pictures.cards.filter(({ waits }) => waits).map(({ number }) => number);
      const title = `${how}, picture ${place + 1}`;
      const before = now().picture.windows;
      assert.deepEqual([waiting(), live.now().session.puttingPicturesIn], [[3], true]);
      assert.equal(use(now().picture, before[place].index), true, title);
      const src = how === "a search" ? STOCK.src : before[4].picture!.src;
      assert.deepEqual([now().picture.windows[place].picture!.src, now().rows.pictures.cards[place].strip!.src, now().said], [src, src, null], `${title}: shown at once`);
      assert.deepEqual(waiting(), place === 1 ? [2, 3] : [3], title);
      now().history.undo.run();
      assert.deepEqual([now().picture.windows, now().history.undo.available], [before, false], `${title}: one step`);
      now().history.redo.run();

      // The first job is done. What it took is in the clip, and the new one still waits for the next.
      live.change({ picturesAreIn: true });
      assert.deepEqual([waiting(), live.now().session.puttingPicturesIn, now().picture.settings.available], [[place + 1], false, true], title);
      assert.equal(now().picture.windows[place].picture!.src, src, title);
      now().exporting.start.run();
      assert.deepEqual([now().exporting.state.step, live.now().session.puttingPicturesIn], ["pictures", true], title);
      live.change({ picturesAreIn: true });
      assert.deepEqual([waiting(), now().exporting.state.step, now().picture.windows[place].picture!.src], [[], "making", src], `${title}: once`);
      assert.equal(now().history.undo.available, false, "never past pictures that are in");
    }
    // Edges and settings are off limits, and only they.
    const live = openTimeline("puttingPicturesIn");
    const now = () => live.now().model;
    const { picture, rows, chosen, words } = now();
    const { index } = picture.windows[1];
    assert.deepEqual([picture.settings.reason, rows.pictures.cards[1].moves.end!.reason, picture.right.available], ["กำลังใส่ภาพใหม่ รอสักครู่", "กำลังใส่ภาพใหม่ รอสักครู่", true]);
    assert.deepEqual(chosen!.commands.map(({ id, available }) => [id, available]), [["picture-change", true], ["picture-shorter", false], ["picture-longer", false]]);
    for (const change of [{ fit: "contain" }, { enabled: false }] as const) assert.equal(picture.change([{ windowIndex: index, change }]), false);
    picture.setTransition(index, "dissolve");
    picture.transitionDefault.set("dissolve");
    assert.deepEqual([now().history.undo.available, now().said!.words], [false, "กำลังใส่ภาพใหม่ รอสักครู่"]);
    words.setText(1, "ฝนตก");
    assert.equal(now().history.undo.available, true);

    // The file was asked for, and then something was changed: none is made of it by itself.
    const made = openTimeline("normal");
    const { picture: { choose, windows }, exporting } = made.now().model;
    choose(windows[0].index, STOCK);
    exporting.start.run();
    assert.deepEqual([made.now().model.exporting.state, made.now().session.puttingPicturesIn], [{ step: "pictures" }, true]);
    made.now().model.history.undo.run();
    assert.equal(made.now().model.picture.windows[0].edit, null);
    made.change({ picturesAreIn: true });
    const { picture: { windows: [after] }, exporting: { state }, history } = made.now().model;
    assert.deepEqual(state, { step: "ask", note: "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย" });
    assert.deepEqual([after.picture, after.edit?.original], [windows[0].picture, true], "the film has the other one now, and this one waits");
    assert.deepEqual([history.undo.available, history.redo.available], [false, false]);
  });
  check("what is offered again: no AI picture that waits, the film's own length and word, and a first picture that nobody has", async () => {
    // An AI picture waits, and another one is chosen over it. It has never been in the clip.
    const over = openTimeline("picturesNotReusable");
    const { index } = over.now().model.picture.windows[1];
    const offered = (live: typeof over) => live.now().model.picture.reuse.list.map(({ src }) => src);
    over.now().model.picture.choose(index, { kind: "stock", src: "/found.mp4", keyword: "ฝน", clipDuration: 12.5 });
    assert.deepEqual(offered(over), ["/found.mp4"]);
    over.now().model.picture.choose(index, { kind: "original" });
    assert.deepEqual([over.now().model.picture.windows[1].edit, over.now().model.picture.windows[1].first], [null, { state: "shown" }], "the first one is the scene");
    assert.deepEqual(offered(over), ["/found.mp4"]);
    // In the clip it is a picture like any other.
    const live = openTimeline("normal");
    const now = () => live.now().model.picture;
    const [first, second, third] = now().windows;
    const ai = "/made-by-ai.jpg";
    now().choose(first.index, { kind: "ai", src: ai, clipDuration: 3, imageJobId: "sample-image" });
    assert.ok(!offered(live).includes(ai));
    live.now().model.exporting.start.run();
    now().choose(first.index, { kind: "stock", src: "/found.mp4", keyword: "ฝน", clipDuration: 12.5 });
    assert.ok(!offered(live).includes(ai), "it is on its way into the clip");
    live.change({ picturesAreIn: true });
    assert.ok(offered(live).includes(ai));

    now().choose(first.index, { kind: "original" });
    assert.equal(now().reuse.use(second.index, "/found.mp4"), true);
    assert.deepEqual([now().windows[1].keyword, now().windows[1].edit], ["ฝน", { src: "/found.mp4", keyword: "ฝน", clipDuration: 12.5, stillImage: false }]);
    now().reuse.use(third.index, first.picture!.src);
    assert.deepEqual([now().windows[2].keyword, now().windows[2].edit!.keyword], [first.keyword, first.keyword]);

    // The first picture is known to be there, with nothing to show of it.
    const bare = openTimeline("normal");
    bare.change({ clip: { windows: bare.now().model.picture.windows.map((window, place) => place ? window : { ...window, first: { state: "there", picture: null } }) } });
    const [one, two] = bare.now().model.picture.windows;
    assert.equal(bare.now().model.picture.reuse.use(one.index, two.picture!.src), true);
    assert.equal(bare.now().model.picture.windows[0].picture!.src, two.picture!.src);
  });
  check("the first picture that was put aside in the film comes back as the first one, not as another file", async () => {
    const live = openTimeline("normal");
    const now = () => live.now().model;
    const { index, picture: made } = now().picture.windows[0];
    now().picture.choose(index, { kind: "stock", src: "/found.mp4", keyword: "ฝน", clipDuration: 12.5 });
    now().exporting.start.run();
    live.change({ picturesAreIn: true });
    assert.equal(now().picture.reuse.use(index, made!.src), true);
    const [window] = now().picture.windows;
    assert.deepEqual([window.picture, window.edit!.original, window.first], [made, true, { state: "shown" }]);
  });
  check("undo of the last picture that waits takes the refusal away too", async () => {
    const live = openTimeline("picturesLater");
    const now = () => live.now().model;
    const later = now().exporting.state;
    for (const { index } of now().picture.windows.filter(({ edit }) => edit)) now().picture.choose(index, { kind: "original" });
    const { index } = now().picture.windows[0];
    now().picture.choose(index, { kind: "stock", src: "/found.mp4", keyword: "ฝน", clipDuration: 12.5 });
    now().exporting.start.run();
    assert.deepEqual(now().exporting.state, later);
    now().history.undo.run();
    assert.deepEqual([now().picture.windows.some(({ edit }) => edit), now().exporting.state, now().notices], [false, { step: "ask", note: null }, []]);
  });
  check("a drag that is given up under an undo keeps the undo, and the clip as it was before the step", async () => {
    const live = openTimeline("normal");
    const now = () => live.now().model;
    const { captions } = now().words;
    now().words.setText(0, "ก่อนลาก");
    now().drag.start();
    now().drag.change({ row: "captions", cards: [{ index: 1, startMs: captions[1].startMs, endMs: captions[1].endMs - 300 }] });
    now().history.undo.run();
    now().drag.cancel();
    assert.deepEqual([now().words.captions, now().history.undo.available], [captions, false]);
    now().history.redo.run();
    assert.deepEqual(now().words.captions, captions.map((caption, at) => at ? caption : { ...caption, text: "ก่อนลาก" }));
  });
  check("a caption's own colours are taken away, and a whole logo brings the logo back: a step each, and nothing when there is nothing to do", async () => {
    const live = openTimeline("chosenCaption");
    const now = () => live.now().model;
    now().subtitle.scope.set("one");
    now().subtitle.clearColor!();
    assert.equal(now().history.undo.available, false);
    const { overrides } = now().words;
    now().subtitle.setColor("textColor", "#ff0000");
    assert.notDeepEqual(now().words.overrides, overrides);
    now().subtitle.clearColor!();
    assert.deepEqual([now().words.overrides, now().subtitle.colors.textColor], [overrides, now().subtitle.look.textColor]);
    now().history.undo.run();
    now().history.undo.run();
    assert.equal(now().history.undo.available, false);

    now().logo.set(null);
    now().logo.set({ position: "top-left" });
    assert.deepEqual([now().logo.value, now().history.undo.available], [null, false]);
    const whole = { enabled: true, assetId: "sample-logo", position: "bottom-left", sizePct: 20, opacity: .8 } as const;
    now().logo.set(whole);
    assert.deepEqual(now().logo.value, whole);
    now().logo.set(null);
    now().history.undo.run();
    assert.deepEqual(now().logo.value, whole);
  });
  check("the hour's free turns are used up: no file, nothing is lost, and words, box and strip say it", async () => {
    const live = openTimeline("picturesLater");
    const now = () => live.now().model;
    const strip = () => now().notices.map(({ id, words }) => [id, words]);
    const { windows } = now().picture;
    assert.deepEqual([now().exporting.isOpen, strip()], [false, [["pictures-later", PICTURES_LATER]]]);
    now().exporting.open();
    assert.deepEqual([now().exporting.state, strip(), now().exporting.start.available], [{ step: "pictures-later", words: PICTURES_LATER }, [], true], "in the box while it is open");
    now().exporting.start.run();
    assert.deepEqual([now().exporting.state.step, live.now().session.puttingPicturesIn], ["pictures-later", false], "still too early");
    assert.deepEqual([now().picture.windows, now().rows.pictures.cards[2].waits, now().save.state, now().history.undo.available], [windows, true, "saved", false], "chosen and saved");
    now().exporting.close();
    now().notices[0].dismiss!();
    assert.deepEqual([strip(), now().exporting.state], [[], { step: "ask", note: null }]);
    // Pictures can be chosen all the same, and without any that wait the file is made.
    assert.equal(now().picture.reuse.use(windows[0].index, windows[1].picture!.src), true);
    now().history.undo.run();
    now().picture.choose(windows[2].index, { kind: "original" });
    now().exporting.start.run();
    assert.equal(now().exporting.state.step, "making");
  });

  check("the keys of the page: space plays or presses, arrows go a second, and a field keeps its own", async () => {
    const { page, change, now, close } = await open("normal");
    const at = async () => (await now()).timeMs;
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await at(), 1_000);
    assert.equal(await page.$eval("[data-time]", (time) => time.textContent), "10");
    await page.keyboard.press("Space");
    await page.waitForFunction(() => Number(document.querySelector("[data-time]")!.textContent) > 12);
    assert.equal((await now()).playing, true);
    // The focus came with the mouse: space still plays. With the keyboard it presses the button.
    await page.click("[data-higher]");
    await page.keyboard.press("Space");
    assert.equal((await now()).playing, false);
    await page.evaluate(() => { localStorage.removeItem("studio-editor-sizes-v1"); });
    await page.keyboard.press("Tab");
    await page.keyboard.down("Shift");
    await page.keyboard.press("Tab");
    await page.keyboard.up("Shift");
    await page.keyboard.press("Space");
    assert.equal((await now()).playing, false);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("studio-editor-sizes-v1") ?? "{}").timeline), 300);
    await change({ timeMs: 5_000 });
    await page.evaluate(() => { const field = document.createElement("input"); document.querySelector("#part")!.append(field); field.focus(); });
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Space");
    assert.deepEqual([await at(), (await now()).playing], [5_000, false]);
    await close();
  });

  check("the frame: which places stand at which width, and a dragged size is kept inside its limits", async () => {
    const { page, close } = await open("normal");
    const places = () => page.evaluate(() => {
      const box = (place: string) => document.querySelector(`.te-${place}`)?.getBoundingClientRect();
      const [list, clip, side, line] = ["list", "clip", "side", "line"].map(box);
      const { innerWidth, innerHeight } = window;
      return clip ? { list: Math.round(list!.width), clip: Math.round(clip.width), side: Math.round(side!.width), line: Math.round(line!.height), fills: Math.round(side!.right) === innerWidth && Math.round(line!.bottom) === innerHeight } : "phone";
    });
    for (const size of TIMELINE_SIZES) {
      await page.setViewport({ width: size[0], height: size[1] });
      await land(page);
      const seen = await places();
      if (size[0] < TIMELINE.computerFromPx) { assert.equal(seen, "phone", `${size}`); continue; }
      assert.ok(seen !== "phone" && seen.fills && seen.side >= 460 && seen.clip >= 150, `${size}: ${JSON.stringify(seen)}`);
      assert.equal(await page.$$eval(".te-list button", (all) => all.length), size[0] < TIMELINE.wideFromPx ? 1 : 0, "the list is behind its button");
      if (size[0] >= TIMELINE.wideFromPx) assert.ok(seen.list >= 320, `${size}: ${JSON.stringify(seen)}`);
    }
    await page.setViewport({ width: 1440, height: 900 });
    await page.waitForSelector("[data-higher]");
    await page.click("[data-higher]");
    await land(page);
    assert.deepEqual(await places().then((seen) => seen !== "phone" && seen.line), 300);
    await page.reload();
    await page.waitForSelector(".te-line");
    await land(page);
    assert.deepEqual(await places().then((seen) => seen !== "phone" && seen.line), 300, "remembered in this browser");
    await page.setViewport({ width: 1280, height: 560 });
    await land(page);
    assert.ok(await places().then((seen) => seen !== "phone" && seen.line < 300 && seen.line >= 180), "a low window takes some of it");
    await close();
  });

  for (const [width, height] of [...TIMELINE_SIZES.filter(([width]) => width >= TIMELINE.computerFromPx), [1920, 1080]] as const) {
    check(`one side alone as wide as it goes, at ${width}x${height}: the clip keeps its place, also after a reload`, async () => {
      const { page, close } = await open("normal", { size: [width, height] });
      const seen = () => page.evaluate(() => {
        const [list, clip, panel] = ["list", "clip", "side"].map((place) => Math.round(document.querySelector(`.te-${place}`)!.getBoundingClientRect().width));
        const { list: { max: ofList }, panel: { max: ofPanel } } = window.__sizes;
        return { clip, list, panel, most: { list: ofList, panel: ofPanel }, sum: list + clip + panel };
      });
      const designed = await seen();
      const sides = width >= TIMELINE.wideFromPx ? ["list", "panel"] as const : ["panel"] as const;
      // The list was dragged in a wider window, and is behind its button now.
      if (sides.length === 1) {
        await page.evaluate(() => window.__sizes.list.set(500));
        await land(page);
        assert.deepEqual(await seen(), designed);
      }
      for (const side of sides) {
        await page.evaluate((which) => window.__sizes[which].set(window.__sizes[which].max), side);
        for (const how of ["dragged", "after a reload"]) {
          await land(page);
          const now = await seen();
          const says = `${side} ${how}: ${JSON.stringify(now)}`;
          assert.ok(now.clip >= Math.min(designed.clip, 250) - 1, says);
          assert.ok(Math.abs(now[side] - now.most[side]) <= 1, `as wide as it says, ${says}`);
          assert.ok(now.panel >= 460 && (sides.length === 1 || now.list >= 320) && now.sum === width, says);
          if (how === "dragged") { await page.reload(); await page.waitForSelector(".te-clip"); }
        }
        await page.evaluate((which) => window.__sizes[which].set(null), side);
      }
      await close();
    });
  }
  check("ปรับเพิ่ม: closed at first, remembered for its tab, and opened by a wish that lives in it", async () => {
    const { page, change, now, close } = await open("chosenMusic");
    const isOpen = () => page.$eval(".te-more-by", (by) => [by.getAttribute("aria-expanded"), !!document.querySelector("[data-inside]")]);
    assert.deepEqual(await isOpen(), ["false", false]);
    await page.click(".te-more-by");
    assert.deepEqual(await isOpen(), ["true", true]);
    await page.reload();
    await page.waitForSelector(".te-more-by");
    assert.deepEqual(await isOpen(), ["true", true]);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("studio-editor-more-"))), ["studio-editor-more-music"]);
    await page.click(".te-more-by");
    assert.deepEqual(await isOpen(), ["false", false]);
    await change({ desk: { wish: { tab: "music", part: "songs", turn: 1 } } });
    assert.deepEqual(await isOpen(), ["true", true]);
    await page.click("[data-inside]");
    assert.equal((await now()).model.panel.wish, null);
    assert.deepEqual(await isOpen(), ["true", true], "it stays open when the wish is done");
    await close();
  });
  await harness.finish();
}

// ── The check of the entry ─────────────────────────────────────────────────

/**
 * The real page of `/video-editor` with its gate, the old shell and the new page. Both tell when they are mounted. A page
 * load is one: the server's HTML, which knows nothing of the browser, is taken over.
 */
const ENTRY = `
import { hydrateRoot as takeOver } from "react-dom/client";
import { renderToString as onTheServer } from "react-dom/server.browser";
import { usePathname } from "next/navigation";
import VideoEditorPage from "./src/app/(dashboard)/video-editor/page";
import { ClipGate } from "./src/components/clip/clip-gate";
import { DashboardLayout } from "./src/components/layout/dashboard-layout";
import { LOOK_BEFORE_PAINT_SCRIPT } from "./src/lib/studio-look";

const Address = () => {
  const pathname = usePathname();
  if (pathname === "/video-editor") return <VideoEditorPage />;
  const found = /^\\/clip\\/([^/]+)(\\/edit)?$/.exec(pathname);
  if (!found || found[1] === "sample-clip") return <main data-clip-page="away">another page</main>;
  return <ClipGate projectId={found[1]} page={found[2] ? "edit" : "finished"} />;
};
const isLoad = location.pathname === "/video-editor";
if (isLoad) {
  new Function(LOOK_BEFORE_PAINT_SCRIPT)();
  // A server has no storage at all, which is something else than an empty one.
  const storage = Object.getOwnPropertyDescriptor(window, "localStorage");
  Object.defineProperty(window, "localStorage", { configurable: true, value: null });
  const page = document.createElement("div");
  page.innerHTML = onTheServer(<DashboardLayout><Address /></DashboardLayout>);
  Object.defineProperty(window, "localStorage", storage);
  document.getElementById("root").hidden = true;
  document.body.append(page);
  window.__mounted = [];
  window.__redrawn = [];
  takeOver(page, <DashboardLayout><Address /></DashboardLayout>, { onRecoverableError: (error) => { window.__redrawn.push(String(error)); } });
}
const View = () => isLoad ? null : <Address />;`;

const MOUNTED = `import { useLayoutEffect } from "react";
const here = window.__here ??= [];
const useMounted = (name) => useLayoutEffect(() => {
  here.push(name);
  (window.__mounted ??= []).push(here.join(" and "));
  return () => { here.splice(here.indexOf(name), 1); };
}, [name]);`;
const ENTRY_STUBS = {
  ...NO_FONTS,
  "@/lib/studio-look": `export * from "./src/lib/studio-look";`,
  // Beside the real one: the page as it was before there was an entry, to compare with.
  "./_v2/timeline/EditorEntry": `import { EditorEntry as Real } from "${TIMELINE_FOLDER}/EditorEntry";
export const EditorEntry = ({ children }) => localStorage?.getItem("without-entry") ? children : <Real>{children}</Real>;`,
  "./_v2/EditorV2Shell": `${MOUNTED}
import { EditorV2Shell as Real } from "./src/app/(dashboard)/video-editor/_v2/EditorV2Shell";
export const EditorV2Shell = (props) => { useMounted("old"); return <Real {...props} />; };`,
  "./TimelineEditorPage": `${MOUNTED}
import { TimelineEditorPage as Real } from "${TIMELINE_FOLDER}/TimelineEditorPage";
export const TimelineEditorPage = (props) => { useMounted("new"); window.__leave = props.onLeave; return <Real {...props} />; };`,
};

declare global {
  interface Window {
    /** What stood there after each mount: "old", "new", or both, which must never be. */
    __mounted: string[];
    /** To another address without loading the page anew (`studio-browser-harness.mts`). */
    __go: (to: string) => void;
    /** Why React threw the server's HTML away. */
    __redrawn?: string[];
    __leave: (leaving: TimelineLeaving) => void;
  }
}

async function checkEntry() {
  const { openStudio } = await import("./clip-studio-server.ts");
  type Clip = Awaited<ReturnType<Awaited<ReturnType<typeof openStudio>>["clip"]>>;
  const opening = openHarness({ frame: true, view: ENTRY, stubs: ENTRY_STUBS });
  // The page alone, with the sample clip in the state the check says.
  const alone = openTimelineHarness({
    view: `import { TimelineEditorPage } from "${TIMELINE_FOLDER}/TimelineEditorPage";
const called = (...what) => { window.__timeline.calls.push(what); };
const ways = { baseJobId: "job-1", reload: () => called("reload"), saveNow: async () => { called("saveNow"); return true; }, project: {}, editor: {} };
const onLeave = (why) => called("onLeave", why);
const View = ({ model, session, props }) => {
  window.__given = { model, session: { ...session, ...ways, status: props.status } };
  return <TimelineEditorPage projectId="p" onLeave={onLeave} />;
};`,
    stubs: {
      "../use-clip-session": "export const useClipSession = () => window.__given.session;",
      "./use-timeline-editor": "export const useTimelineEditor = () => window.__given;",
    },
  });
  const studio = await openStudio(Promise.all([opening, alone]));
  const { check, open, finish } = await opening;
  const { open: openPage } = await alone;
  const LINES = ["แมวขี้เกียจ นอนทั้งวัน", "หมาขยัน เฝ้าบ้าน", "กาแฟแก้วแรก ตอนเช้า"];
  const newClip = (more = {}) => studio.clip({ lines: LINES, durationMs: 9_000, draft: { mode: "script", script: LINES.join(" ") }, ...more });

  type Visit = {
    /** What the account answers. "never": nothing comes. "fails": the server is down. Default: the new editor. */
    account?: boolean | "never" | "fails" | (() => Promise<boolean>);
    /** What this browser remembers of it. Null: it has not been told yet. */
    known?: "1" | "0" | null;
    /** Null: this browser does not know either whether the person has the new look. */
    look?: null;
    search?: string;
    /** Changes an answer of the studio. */
    changed?: (request: Request, body: Record<string, unknown>) => Record<string, unknown>;
    /** The first answer goes to it, before the studio's. */
    instead?: Answerer;
    before?: (page: Page) => Promise<unknown>;
  };
  /** A new page load at the editor's address, or, without `load`, a change of page inside the app. */
  const running = new WeakMap<Page, Set<HTTPRequest>>();
  /**
   * What the document on the screen still waits for. "?resume=" goes on to another address while its first document
   * loads, and the browser never says how the letters of that one ended: `page.waitForNetworkIdle` waits for them for ever.
   */
  function underWay(page: Page) {
    const live = new Set<HTTPRequest>();
    let next: HTTPRequest | null = null;
    page.on("request", (request) => live.add(request));
    page.on("requestfinished", (request) => live.delete(request));
    page.on("requestfailed", (request) => live.delete(request));
    page.on("response", (response) => {
      const request = response.request();
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) next = request;
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame() || !next) return;
      for (const request of live) if (request !== next) live.delete(request);
      next = null;
    });
    return live;
  }
  /** For 700 ms no more than `unanswered` requests were under way. */
  async function quiet(page: Page, unanswered: number) {
    const live = running.get(page)!;
    const end = Date.now() + 20_000;
    for (let since = Date.now(); Date.now() - since < 700; await wait(20)) {
      if (live.size > unanswered) since = Date.now();
      assert.ok(Date.now() < end, `still under way after 20 s: ${[...live].map((request) => request.url()).join(", ")}`);
    }
  }
  async function visit(clip: Clip, { account = true, known = "1", look, search = `?projectId=${clip.id}&detail=1`, changed, instead, before }: Visit = {}, load = true) {
    let settled = false;
    const opened = await open("ready", {
      netErrors: true,
      answer: async (request) => {
        const other = await instead?.(request);
        if (other) return other;
        const answer = await clip.answer(request);
        if (request.path === "/api/user/me" && answer) {
          if (account === "never" && settled) return "never";
          if (account === "fails" && settled) return { status: 500, body: { error: "down" } };
          const mayUse = typeof account === "function" ? settled && await account() : account === true;
          return { ...answer, body: { ...answer.body as object, newEditorAvailable: mayUse } };
        }
        return answer && changed ? { ...answer, body: changed(request, answer.body as Record<string, unknown>) } : answer;
      },
    });
    const { page, requests } = opened;
    running.set(page, underWay(page));
    await studio.serveMedia(page);
    await page.evaluate((key, value) => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }, NEW_EDITOR_KEY, known);
    // The harness gives every new document the new look, before this.
    if (look === null) await page.evaluateOnNewDocument((key) => localStorage.removeItem(key), LOOK_AVAILABLE_KEY);
    settled = true;
    await before?.(page);
    requests.length = 0;
    if (load) await page.goto(new URL(`/video-editor${search}`, page.url()).href, { waitUntil: "domcontentloaded" });
    else await page.evaluate((to) => { window.__mounted = []; window.__go(to); }, `/video-editor${search}`);
    return opened;
  }
  const mounted = (page: Page) => page.evaluate(() => window.__mounted);
  /** These stood there, one after the other and never two at once, and nothing more comes. */
  async function stood(page: Page, wanted: string[], unanswered = 0) {
    await page.waitForFunction((count) => window.__mounted?.length >= count, { timeout: 40_000 }, wanted.length).catch(() => {});
    assert.deepEqual(await mounted(page), wanted);
    if (wanted.at(-1) === "new") await page.waitForSelector("[data-timeline-editor]", { timeout: 20_000 });
    await quiet(page, unanswered);
    assert.deepEqual(await mounted(page), wanted);
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute("data-editor-held")), false, "the page is shown");
    // The shell for `detail=1` was always drawn anew, because of its sign in the top bar. Nothing else may be.
    const redrawn = await page.evaluate(() => window.__redrawn ?? []);
    assert.deepEqual(wanted[0] === "new" ? redrawn : redrawn.filter((why) => !why.includes("/brand/icon.svg")), []);
  }
  const address = (page: Page) => page.evaluate(() => location.pathname + location.search);
  const detail = (clip: Clip) => `/video-editor?projectId=${clip.id}&detail=1`;
  /** The job is not done before the check says so. */
  const making = () => {
    const work = { done: false };
    const changed = ({ path }: Request, body: Record<string, unknown>) =>
      /\/videos\/jobs\/[^/]+$/.test(path) && !work.done ? { ...body, status: "processing", progress: 40, output: undefined, mediaState: undefined } : body;
    return { work, changed };
  };
  /** The first `count` questions about this project get no answer. */
  const deaf = (clip: Clip, count = 1): Answerer => ({ method, path }) =>
    method === "GET" && path === `/api/editor-projects/${clip.id}` && count-- > 0 ? "never" : null;
  /** The shell has opened the clip itself. */
  const inShell = (page: Page) => page.waitForFunction(() => window.__mounted.at(-1) === "old" && document.querySelectorAll("video").length > 0, { timeout: 20_000 });
  const later = (ms: number, may: boolean) => async () => { await wait(ms); return may; };
  /** The questions about clips that were given up. */
  const givenUp = (page: Page, ended: string[]) => page.on("requestfailed", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/editor-projects/")) ended.push(pathname);
  });
  const expired = ({ path }: Request, body: Record<string, unknown>) =>
    /\/videos\/jobs\/[^/]+$/.test(path) && body.status === "done" ? { ...body, mediaState: { status: "expired", expiredAt: "2026-12-01T00:00:00.000Z", canRerender: true } } : body;

  for (const load of [true, false]) {
    check(`the address of a finished clip, by ${load ? "a page load" : "a change of page"}: the new page at once, and never the shell`, async () => {
      const clip = await newClip();
      const { page, requests, close } = await visit(clip, {}, load);
      await stood(page, ["new"]);
      assert.equal(await address(page), detail(clip));
      assert.deepEqual(requests.filter(({ method }) => method !== "GET").map(({ method, path }) => `${method} ${path}`), [], "nothing is written");
      await close();
    });
  }
  check("the button of the clip's edit page leads to it", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, { search: "?empty=1" }, false);
    await page.evaluate((to) => window.__go(to), `/clip/${clip.id}/edit`);
    const button = (await page.waitForSelector(".ed-a2 ::-p-text(ปรับแบบละเอียด)", { timeout: 40_000 }))!;
    await page.evaluate(() => { window.__mounted = []; });
    await button.click();
    await stood(page, ["new"]);
    assert.equal(await address(page), detail(clip));
    await close();
  });

  check("the first visit in a browser, and the account is slow to answer: nothing is shown until it has", async () => {
    const clip = await newClip();
    const slow = Promise.withResolvers<boolean>();
    const { page, close } = await visit(clip, { known: null, account: () => slow.promise });
    await page.waitForFunction(() => window.__mounted && document.documentElement.hasAttribute("data-editor-held"));
    assert.deepEqual(await mounted(page), []);
    slow.resolve(true);
    await stood(page, ["new"]);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), NEW_EDITOR_KEY), "1");
    await close();
  });
  check("the first visit, and the account never answers: the shell after three seconds, and it stays", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, { known: null, account: "never" });
    await stood(page, ["old"], 9);
    await close();
  });

  // What this browser remembers prepares the page. Only an answer of this visit opens it.
  for (const [says, account] of [["a slow no", later(1_200, false)], ["no answer", "never"], ["an error", "fails"]] as const) {
    check(`a remembered yes, and now ${says}: the shell opens the clip`, async () => {
      const clip = await newClip();
      const { page, close } = await visit(clip, { account });
      await inShell(page);
      await stood(page, ["old"], 9);
      await close();
    });
    check(`a remembered yes, and now ${says}: a clip that was just made stays with the shell`, async () => {
      const clip = await newClip();
      const { work, changed } = making();
      const { page, close } = await visit(clip, { search: `?projectId=${clip.id}`, changed, account });
      await stood(page, ["old"], 9);
      work.done = true;
      await inShell(page);
      await stood(page, ["old"], 9);
      assert.equal(await address(page), `/video-editor?projectId=${clip.id}`);
      await close();
    });
  }
  check("a browser that knows nothing of this person, and the account says yes: the new page", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, { known: null, look: null, account: later(650, true) });
    await stood(page, ["new"]);
    assert.deepEqual(await page.evaluate((...keys) => keys.map((key) => localStorage.getItem(key)), LOOK_AVAILABLE_KEY, NEW_EDITOR_KEY), ["1", "1"]);
    await close();
  });
  check("a browser that knows nothing of this person, and the account says no: the shell, and nothing was hidden", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, {
      known: null, look: null, account: later(650, false),
      before: (page) => page.evaluateOnNewDocument(() => new MutationObserver(() => {
        if (document.documentElement.hasAttribute("data-editor-held")) Object.assign(window, { __held: true });
      }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-editor-held"] })),
    });
    await inShell(page);
    await stood(page, ["old"]);
    assert.equal(await page.evaluate(() => "__held" in window), false);
    await close();
  });
  for (const known of [null, "1"] as const) {
    check(`both answers are slow${known ? ", and a yes is remembered" : ""}: the shell, also when the yes comes later, and what was asked for the page has ended`, async () => {
      const clip = await newClip();
      const ended: string[] = [];
      let asked = 0;
      const { page, close } = await visit(clip, {
        known, account: later(4_400, true), instead: deaf(clip),
        before: async (page) => {
          givenUp(page, ended);
          page.on("request", (request) => { asked ||= request.url().endsWith("/api/user/me") ? Date.now() : 0; });
        },
      });
      await page.waitForFunction(() => window.__mounted?.length > 0);
      const waited = Date.now() - asked;
      assert.ok(waited > 2_500 && waited < 4_300, `one deadline for both: ${waited} ms`);
      await inShell(page);
      await stood(page, ["old"], 1);
      await page.waitForFunction((key) => localStorage.getItem(key) === "1" && performance.now() > 6_000, {}, NEW_EDITOR_KEY);
      await stood(page, ["old"]);
      assert.deepEqual(ended, [`/api/editor-projects/${clip.id}`]);
      await close();
    });
  }
  check("a no counts at once: nobody waits for the clip, whose question has ended", async () => {
    const clip = await newClip();
    const ended: string[] = [];
    const { page, close } = await visit(clip, {
      known: null, account: later(200, false), instead: deaf(clip),
      before: async (page) => { givenUp(page, ended); },
    });
    await page.waitForFunction(() => window.__mounted?.length > 0);
    const waited = await page.evaluate(() => {
      const said = performance.getEntriesByType("resource").find(({ name }) => name.endsWith("/api/user/me")) as PerformanceResourceTiming;
      return performance.now() - said.responseEnd;
    });
    assert.ok(waited < 1_500, `${Math.round(waited)} ms after the no`);
    await inShell(page);
    await stood(page, ["old"]);
    assert.deepEqual(ended, [`/api/editor-projects/${clip.id}`]);
    await close();
  });
  check("a yes in time and a slow clip: the shell, which finds the clip itself and hands it over", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, { instead: deaf(clip) });
    await stood(page, ["old", "new"]);
    assert.equal(await address(page), detail(clip));
    await close();
  });

  check("a clip that was just made: the shell waits with it and hands it over", async () => {
    const clip = await newClip();
    const { work, changed } = making();
    const { page, close } = await visit(clip, { search: `?projectId=${clip.id}`, changed });
    await stood(page, ["old"]);
    work.done = true;
    await stood(page, ["old", "new"]);
    assert.equal(await address(page), detail(clip));
    await page.reload();
    await stood(page, ["new"]);
    await close();
  });
  check("…while nobody looks at the tab: its title says that the clip is ready, until somebody does", async () => {
    const clip = await newClip();
    const { work, changed } = making();
    const { page, close } = await visit(clip, {
      search: `?projectId=${clip.id}`, changed,
      before: (page) => page.evaluateOnNewDocument(() => {
        let seen = "hidden";
        Object.defineProperty(document, "visibilityState", { get: () => seen });
        Object.assign(window, { __look_here: () => { seen = "visible"; document.dispatchEvent(new Event("visibilitychange")); } });
        // Asked every half minute in a tab nobody looks at.
        const wait = window.setTimeout.bind(window);
        window.setTimeout = ((run: () => void, ms?: number, ...given: []) => wait(run, ms === 30_000 ? 1_500 : ms, ...given)) as typeof window.setTimeout;
      }),
    });
    await stood(page, ["old"]);
    const title = await page.title();
    work.done = true;
    await stood(page, ["old", "new"]);
    assert.match(await page.title(), /^✅ /);
    await page.evaluate(() => (window as unknown as { __look_here: () => void }).__look_here());
    assert.equal(await page.title(), title);
    await close();
  });
  // "?resume=" names a video. What this browser remembers may be another clip.
  const REMEMBERED = "editor-v2-project-id";
  const remember = (clip: Clip) => (page: Page) => page.evaluate((key, id) => localStorage.setItem(key, id), REMEMBERED, clip.id);
  /** What `GET /api/videos/[id]` answers of the video: its whole row. */
  const resumed = (projectId: string | null, of?: Clip): Answerer => (request) => request.path === "/api/videos/video-b"
    ? { body: { id: "video-b", projectId, status: "PENDING" } satisfies Partial<Video> }
    : of && [of.id, of.root.id].some((id) => request.path.includes(id)) ? of.answer(request) : null;
  for (const load of [true, false]) for (const isEmpty of [false, true]) {
    check(`?resume=, by ${load ? "a page load" : "a change of page"}, ${isEmpty ? "in an empty browser" : "with another clip remembered"}: the clip of that video`, async () => {
      const [other, clip] = [await newClip(), await newClip()];
      const { page, requests, close } = await visit(other, { search: "?resume=video-b", instead: resumed(clip.id, clip), before: isEmpty ? undefined : remember(other) }, load);
      await stood(page, ["new"]);
      assert.equal(await address(page), detail(clip));
      assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "nobody asked for the other one");
      await close();
    });
  }
  check("?resume= of a clip that is being made: the shell with that one, which hands it over", async () => {
    const [other, clip] = [await newClip(), await newClip()];
    const { work, changed } = making();
    const answers = resumed(clip.id, clip);
    const { page, close } = await visit(other, {
      search: "?resume=video-b", before: remember(other),
      instead: async (request) => {
        const answer = await answers(request);
        return answer && typeof answer === "object" ? { ...answer, body: changed(request, answer.body as Record<string, unknown>) } : answer;
      },
    });
    await stood(page, ["old"]);
    assert.equal(await address(page), detail(clip));
    work.done = true;
    await stood(page, ["old", "new"]);
    assert.equal(await address(page), detail(clip));
    await close();
  });
  for (const [why, answers] of [
    ["has no project", resumed(null)],
    ["is not there", ({ path }) => path === "/api/videos/video-b" ? { status: 404, body: { error: "Video not found" } } : null],
  ] as [string, Answerer][]) {
    for (const [mode, account, known] of [["switch open", true, "1"], ["switch closed", false, "0"]] as const) {
      check(`?resume= of a video that ${why} (${mode}): plain not found, never opens another clip, link back to clips`, async () => {
        const other = await newClip();
        const { page, requests, close } = await visit(other, {
          account, known, search: "?resume=video-b", instead: answers, before: remember(other),
        });
        await stood(page, ["old"]);
        await page.waitForSelector("[role=alertdialog] ::-p-text(ไม่พบคลิปนี้)", { timeout: 10_000 });
        assert.equal(await page.$$eval("video", (all) => all.length), 0, "no remembered video is opened");
        assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "nobody asked for the remembered clip");
        assert.equal(await page.evaluate((key) => localStorage.getItem(key), REMEMBERED), other.id, "stored clip unchanged");
        assert.equal(await address(page), "/video-editor?resume=video-b");
        assert.equal(await page.$("[role=alertdialog] button ::-p-text(ลองใหม่)"), null, "plain not found has no retry");
        const back = await page.waitForSelector('[role=alertdialog] a[href="/videos"]');
        await back!.click();
        await page.waitForFunction(() => location.pathname === "/videos", { timeout: 5_000 });
        await close();
      });
    }
  }
  for (const [mode, account, known] of [["switch closed", false, "0"], ["switch open", true, "1"]] as const) {
    check(`?resume= when the server is silent (${mode}): load-error, never opens another clip, retry opens it once the server answers`, async () => {
      const [other, clip] = [await newClip(), await newClip()];
      let silent = true;
      const answers = resumed(clip.id, clip);
      const { page, requests, close } = await visit(other, {
        account, known, search: "?resume=video-b", before: remember(other),
        instead: (request) => silent && request.path === "/api/videos/video-b" ? "never" : answers(request),
      });
      await page.waitForSelector("[role=alertdialog] ::-p-text(โหลดโปรเจกต์ไม่สำเร็จ)", { timeout: 20_000 });
      await stood(page, ["old"]);
      assert.equal(await page.$$eval("video", (all) => all.length), 0, "no remembered video is opened");
      assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "nobody asked for the remembered clip");
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), REMEMBERED), other.id, "stored clip unchanged");
      assert.equal(await address(page), "/video-editor?resume=video-b");
      assert.ok(await page.$('[role=alertdialog] a[href="/videos"]'), "can get back to clips even while down");
      const retry = await page.waitForSelector("[role=alertdialog] button ::-p-text(ลองใหม่)");
      silent = false;
      await retry!.click();
      if (account) {
        await stood(page, ["old", "new"]);
        assert.equal(await address(page), detail(clip));
      } else {
        await inShell(page);
        await stood(page, ["old"]);
        assert.equal(await address(page), `/video-editor?projectId=${clip.id}`);
      }
      assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "still never asked for the remembered clip");
      await close();
    });
  }
  for (const [lookLabel, pref] of [["new look", null], ["old look", "classic"]] as const) {
    for (const load of [true, false]) {
      check(`?resume= with switch closed, ${lookLabel}, by ${load ? "a page load" : "a change of page"}, with another clip remembered: opens the clip and names its project`, async () => {
        const [other, clip] = [await newClip(), await newClip()];
        const { page, requests, close } = await visit(other, {
          account: false, known: "0", search: "?resume=video-b", instead: resumed(clip.id, clip),
          before: (page) => page.evaluate((values) => { for (const [key, value] of values) if (value) localStorage.setItem(key, value); }, [
            ["studio-look-preference", pref], [REMEMBERED, other.id],
          ] as const),
        }, load);
        await inShell(page);
        await stood(page, ["old"]);
        assert.equal(await address(page), `/video-editor?projectId=${clip.id}`);
        assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "nobody asked for the remembered clip");
        requests.length = 0;
        await page.reload();
        if (pref === "classic") {
          await inShell(page);
          await stood(page, ["old"]);
          assert.equal(await address(page), `/video-editor?projectId=${clip.id}`);
        } else {
          await page.waitForFunction((id) => location.pathname === `/clip/${id}`, { timeout: 10_000 }, clip.id);
        }
        assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "reload still opens the same clip");
        await close();
      });
    }
  }
  check("?projectId= and ?resume= together: explicit projectId wins", async () => {
    const [other, clip] = [await newClip(), await newClip()];
    const { page, requests, close } = await visit(clip, {
      account: false, known: "0", search: `?projectId=${clip.id}&resume=video-b`, instead: resumed(other.id, other),
      before: (page) => page.evaluate((values) => { for (const [key, value] of values) localStorage.setItem(key, value); }, [
        ["studio-look-preference", "classic"], [REMEMBERED, other.id],
      ] as const),
    });
    await inShell(page);
    await stood(page, ["old"]);
    assert.deepEqual(requests.filter(({ path }) => path === "/api/videos/video-b"), [], "never resolves ?resume= when ?projectId= is present");
    await close();
  });

  // A clip leaves the shell only when what was changed there is on the server.
  for (const hangs of [false, true]) for (const hasRoom of [true, false]) {
    check(`a change that ${hangs ? "gets no answer" : "is refused"}, ${hasRoom ? "and" : "with no room"} in the browser's storage: the clip stays with the shell, and nothing is lost`, async () => {
      const clip = await newClip();
      const { work, changed } = making();
      let isDown = true;
      const { page, close } = await visit(clip, {
        search: `?projectId=${clip.id}`, changed,
        instead: ({ method, path }) => isDown && method === "PATCH" && path === `/api/editor-projects/${clip.id}` ? hangs ? "never" : { status: 500, body: { error: "down" } } : null,
        before: async (page) => {
          if (hasRoom) return;
          await page.evaluateOnNewDocument(() => {
            const write = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
              if (key.startsWith("editor-v2-recovery:")) throw new DOMException("full", "QuotaExceededError");
              write.call(this, key, value);
            };
          });
        },
      });
      await stood(page, ["old"]);
      const NAME = "[aria-label='ชื่อโปรเจกต์']";
      const named = () => page.$eval(NAME, (field) => (field as HTMLInputElement).value);
      await page.click(NAME, { count: 3 });
      await page.keyboard.type("แมวตัวใหม่");
      // Out of the field: left later, by a press on the shell's "again", it takes that button away before the press lands.
      await page.keyboard.press("Tab");
      work.done = true;
      await inShell(page);
      assert.deepEqual(await mounted(page), ["old"]);
      assert.equal(await named(), "แมวตัวใหม่");
      assert.equal(await page.evaluate((key) => localStorage.getItem(key) !== null, `editor-v2-recovery:${clip.id}`), hasRoom);
      if (!hangs) {
        // The shell says so itself. Its button writes, and the clip still stays: nothing goes on behind the person's back.
        const again = await page.waitForSelector("button ::-p-text(ลองใหม่)");
        isDown = false;
        await again!.click();
        await page.waitForSelector("::-p-text(บันทึกแล้ว)");
        assert.equal((await clip.row()).title, "แมวตัวใหม่");
      }
      await stood(page, ["old"], hangs ? 1 : 0);
      assert.equal(await address(page), `/video-editor?projectId=${clip.id}`);
      await close();
    });
  }
  check("a change that is written slowly: the clip is handed over after it, with the change", async () => {
    const clip = await newClip();
    const { work, changed } = making();
    const written = Promise.withResolvers<void>();
    const { page, close } = await visit(clip, {
      search: `?projectId=${clip.id}`, changed,
      instead: async ({ method, path }) => { if (method === "PATCH" && path === `/api/editor-projects/${clip.id}`) await written.promise; return null; },
    });
    await stood(page, ["old"]);
    await page.click("[aria-label='ชื่อโปรเจกต์']", { count: 3 });
    await page.keyboard.type("แมวตัวใหม่");
    work.done = true;
    await page.waitForSelector("main[aria-busy=true]");
    await wait(1_000);
    assert.deepEqual(await mounted(page), ["old"]);
    written.resolve();
    await stood(page, ["old", "new"]);
    assert.equal((await clip.row()).title, "แมวตัวใหม่");
    await close();
  });

  check("a clip whose files are gone: the page gives the shell back, which says so, and it is not handed over again", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, { changed: expired });
    await stood(page, ["new", "old"]);
    await page.waitForSelector("#preview-unavailable-title");
    await close();
  });

  check("a clip the page cannot go on with, but the shell can: the shell opens it itself and does not hand it back", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip);
    await stood(page, ["new"]);
    await page.evaluate((leaving) => window.__leave(leaving), { why: "gone", jobId: clip.root.id } as const);
    await page.waitForFunction(() => document.querySelectorAll("video").length > 0, { timeout: 20_000 });
    await stood(page, ["new", "old"]);
    await close();
  });

  for (const startAt of ["script", "receipt"] as const) {
    check(startAt === "script" ? "made again, from the script: the shell at its script, without the old clip" : "made again, from the price: the shell at the price, without the old clip, and the new one is handed over", async () => {
      const clip = await newClip();
      /** The clip that is made again, with a job of its own. The studio of this check cannot make one. */
      let again: { id: string; done: boolean } | null = null;
      const { page, close } = await visit(clip, {
        instead: async (request) => {
          if (request.method === "POST" && request.path === "/api/videos/jobs") {
            const { idempotencyKey } = request.body as Record<string, string>;
            const idempotencyFingerprint = await fingerprintVideoJobRequest("preview", request.body as Record<string, unknown>);
            again = { id: "made-again", done: false };
            return { status: 200, body: { jobId: again.id, idempotencyKey, idempotencyFingerprint } };
          }
          if (again && request.path === `/api/videos/jobs/${again.id}`) {
            const old = await clip.answer({ ...request, path: `/api/videos/jobs/${clip.root.id}` });
            const body = { ...old!.body as Record<string, unknown>, id: again.id };
            return { status: 200, body: again.done ? body : { ...body, status: "processing", progress: 40, output: undefined, mediaState: undefined } };
          }
          return null;
        },
        changed: ({ path }, body) => again && path === `/api/editor-projects/${clip.id}` && body.project
          ? { ...body, project: { ...body.project, activeJobId: again.id } } : body,
      });
      await stood(page, ["new"]);
      await page.evaluate((leaving) => window.__leave(leaving), { why: "again", jobId: clip.root.id, startAt } as const);
      await stood(page, ["new", "old"]);
      if (startAt === "script") {
        await page.waitForFunction((words) => [...document.querySelectorAll("textarea")].some(({ value }) => value.includes(words)), { timeout: 20_000 }, LINES[0]);
        assert.equal(await page.$$eval("[role=dialog]", (all) => all.length), 0);
      } else {
        const start = await page.waitForSelector("[role=dialog] ::-p-text(เริ่มเรนเดอร์)", { timeout: 20_000 });
        await start!.click();
        await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
        await stood(page, ["new", "old"]);
        assert.ok(again, "the new clip was ordered");
        (again as { done: boolean }).done = true;
        await stood(page, ["new", "old", "new"]);
      }
      await close();
    });
  }

  for (const [name, known, look, search] of [
    ["the switch is closed", "0", null], ["the old look, whatever the switch says", "1", "classic"], ["the switch is closed, at ?resume=", "0", null, "?resume=video-b"],
  ] as const) {
    check(`${name}: the shell as before, the same requests as without the entry, also when its clip is done`, async () => {
      const [other, clip] = [await newClip(), await newClip()];
      const asked: string[][] = [];
      for (const without of ["", "yes"]) {
        const { page, requests, close } = await visit(clip, {
          known, account: false, search, instead: search ? resumed(clip.id, clip) : undefined,
          before: (page) => page.evaluate((values) => { for (const [key, value] of values) if (value) localStorage.setItem(key, value); }, [
            ["studio-look-preference", look], ["without-entry", without], [REMEMBERED, search ? other.id : null],
          ] as const),
        });
        await stood(page, ["old"]);
        await page.waitForFunction(() => document.querySelectorAll("video").length > 0, { timeout: 20_000 });
        assert.deepEqual(await mounted(page), ["old"]);
        assert.equal(await address(page), `/video-editor?projectId=${clip.id}${search ? "" : "&detail=1"}`);
        if (search) assert.deepEqual(requests.filter(({ path }) => path.includes(other.id)), [], "never asks for the remembered clip");
        asked.push(requests.map(({ method, path }) => `${method} ${path}`).sort());
        await close();
      }
      assert.deepEqual(asked[0], asked[1]);
    });
  }
  check("the switch is closed and this browser has never asked: the shell, and from then on at once", async () => {
    const clip = await newClip();
    const { page, close } = await visit(clip, { known: null, account: false });
    await stood(page, ["old"]);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), NEW_EDITOR_KEY), "0");
    await close();
  });

  // ── The page before there is a clip in it ──
  const words: Answerer = ({ path }) => path === "/api/thai-loanwords" ? { body: { words: [] } } : null;
  check("the page while it opens, when it cannot, and when there is no such clip: at every width", async () => {
    const { page, close } = await openPage("normal", { answer: words, props: { status: "loading" } });
    await everyWidth(page, "opening");
    await close();
    for (const [status, does] of [["load_failed", ["reload"]], ["not_found", null]] as const) {
      const said = await openPage("normal", { answer: words, props: { status } });
      await everyWidth(said.page, status, { main: true });
      await said.page.click(".pk-go");
      if (does) assert.deepEqual(await said.calls(), [[...does]]);
      else assert.equal(await said.page.evaluate(() => location.pathname), "/videos");
      await said.close();
    }
  });
  for (const status of ["file_only", "gone"]) check(`the page gives the shell back once, after a last chance to save: ${status}`, async () => {
    const { calls, close } = await openPage("normal", { answer: words, props: { status } });
    assert.deepEqual(await calls(), [["saveNow"], ["onLeave", { why: status, jobId: "job-1" }]]);
    await close();
  });
  await finish();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await (process.argv.includes("entry") ? checkEntry() : checkItself());
