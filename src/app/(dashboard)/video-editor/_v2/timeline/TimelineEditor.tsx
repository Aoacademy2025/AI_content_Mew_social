"use client";

/**
 * The frame of the detailed editor: widths, places, sizes the person can drag, and the keys of the page. It knows
 * nothing about the clip and imports no part: they come as `parts`.
 *
 * Computer (from 1024 px): top bar; caption list, clip, panel; middle bar; time line. Below 1280 px the caption list
 * stands behind its button. Below 1024 px `PhoneEditor` is the whole page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createFonts } from "@/components/create/create-font";
import { useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import { cn } from "@/lib/utils";
import { press, TIMELINE, type TimelineEditorModel, type TimelineEditorProps, type TimelineLayout, type TimelineRowId } from "./types";
import "./timeline.css";

/** From top to bottom, as in `TimelineRowId`. */
const ALL_ROWS: readonly TimelineRowId[] = ["pictures", "captions", "headline", "presenter", "voice", "music"];

/** The root of the page in every state: colours, letters and the place it fills. */
export function TimelineFrame({ state, children }: { state: string; children: ReactNode }) {
  return (
    <div className={cn("ve-no-padding pk te", anuphan.variable, createFonts)} data-timeline-editor={state}>
      {children}
    </div>
  );
}

// ── Sizes the person can drag ──────────────────────────────────────────────

type Sized = keyof TimelineLayout["sizes"];
type Sizes = Record<Sized, number | null>;

const SIZES_KEY = "studio-editor-sizes-v1";
const AS_DESIGNED: Sizes = { list: null, panel: null, timeline: null };
/** The most is less where the window has no room for it. The least is also what a side keeps while the other one is dragged. */
const LIMITS: Record<Sized, { min: number; max: number }> = {
  list: { min: 320, max: 640 },
  panel: { min: 460, max: 900 },
  timeline: { min: 180, max: 460 },
};
/** What the clip keeps, with its frame. */
const CLIP_PX = { width: 250, height: 240 };
/** Top bar and middle bar. */
const BARS_PX = 118;

/** What the window has room for. A side that was not dragged counts with its least. `list`: the least of the list, or its button. */
function sizesThatFit(wished: Sizes, room: { width: number; height: number; list: number }): TimelineLayout["sizes"] {
  const fit = (which: Sized, free: number) => {
    const { min } = LIMITS[which];
    const max = Math.max(min, Math.min(LIMITS[which].max, Math.floor(free)));
    const px = wished[which];
    return { px: px === null ? null : Math.max(min, Math.min(max, px)), min, max, set: () => {} };
  };
  const across = room.width - CLIP_PX.width;
  // The panel comes first: of the two it holds what is worked with. It leaves the list its least.
  const panel = fit("panel", across - room.list);
  const list = fit("list", across - (panel.px ?? LIMITS.panel.min));
  return { list, panel, timeline: fit("timeline", room.height - BARS_PX - CLIP_PX.height) };
}

function rememberedSizes(): Sizes {
  try {
    const saved = JSON.parse(localStorage.getItem(SIZES_KEY) ?? "null") as Partial<Record<Sized, unknown>> | null;
    const one = (which: Sized) => typeof saved?.[which] === "number" && Number.isFinite(saved[which]) ? saved[which] : null;
    return { list: one("list"), panel: one("panel"), timeline: one("timeline") };
  } catch {
    return AS_DESIGNED;
  }
}

function useLayout(wide: boolean) {
  const grid = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLElement>(null);
  const [wished, setWished] = useState(rememberedSizes);
  const [room, setRoom] = useState(() => ({ width: window.innerWidth, height: window.innerHeight, button: 0 }));
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => {
    const node = grid.current;
    if (!node) return;
    // Only where the list stands behind a button: a list is as wide as it is told.
    const behind = wide ? null : button.current;
    const observer = new ResizeObserver(() => setRoom({ width: node.clientWidth, height: node.clientHeight, button: behind?.offsetWidth ?? 0 }));
    observer.observe(node);
    if (behind) observer.observe(behind);
    return () => observer.disconnect();
  }, [wide]);
  const set = useCallback((which: Sized, px: number | null) => setWished((before) => {
    const { min, max } = LIMITS[which];
    const next = { ...before, [which]: px === null ? null : Math.round(Math.max(min, Math.min(max, px))) };
    try { localStorage.setItem(SIZES_KEY, JSON.stringify(next)); }
    catch { /* Dragging works without a memory too. */ }
    return next;
  }), []);
  const layout = useMemo((): TimelineLayout => {
    const { list, panel, timeline } = sizesThatFit(wished, { ...room, list: wide ? LIMITS.list.min : room.button });
    return {
      sizes: {
        list: { ...list, set: (px) => set("list", px) },
        panel: { ...panel, set: (px) => set("panel", px) },
        timeline: { ...timeline, set: (px) => set("timeline", px) },
      },
      list: wide ? null : { isOpen: listOpen, setOpen: setListOpen },
    };
  }, [wished, room, wide, listOpen, set]);
  return { grid, button, layout };
}

// ── Keys ───────────────────────────────────────────────────────────────────

const FIELDS = "textarea, input, select, [contenteditable='true']";
/** A box over the page has its own keys. */
const BOXES = "dialog, [role='dialog'], [role='alertdialog'], [role='menu']";
/** Pressed with space, moved with arrows, when somebody came to them with the keyboard. */
const PRESSED = "button, a[href], summary, [role='button'], [role='tab'], [role='switch'], [role='option']";

/**
 * The keys of today's editor: space, left and right arrow for 1 s, undo and redo. A part that uses a key itself (a card,
 * a border) calls `preventDefault`. One thing is better than there: space on a button that has the focus of the keyboard
 * presses the button. After a press with the mouse, space plays.
 */
function usePageKeys(model: TimelineEditorModel) {
  const now = useRef(model);
  useEffect(() => { now.current = model; }, [model]);
  useEffect(() => {
    /** What the keyboard brought the focus to. Asked when it comes: with the first key any focus looks like that. */
    let reached: EventTarget | null = null;
    const onFocus = ({ target }: FocusEvent) => { reached = target instanceof Element && target.matches(":focus-visible") ? target : null; };
    const onKey = (event: KeyboardEvent) => {
      const { target } = event;
      const at = target instanceof Element ? target : null;
      if (event.defaultPrevented || at?.closest(`audio, video, ${BOXES}`)) return;
      // A slider uses its own arrows, but has no editing history.
      const range = at?.matches("input[type=range]");
      if (!range && at?.closest(FIELDS)) return;
      const { history, say, transport } = now.current;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === "z" || key === "y")) {
        event.preventDefault();
        press(key === "y" || event.shiftKey ? history.redo : history.undo, say);
        return;
      }
      if (range || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " ") {
        if (at?.closest("[data-te-presenter-tool]")) return;
        if (at && at === reached && at.closest(PRESSED)) return;
        event.preventDefault();
        transport.toggle();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const step = event.key === "ArrowLeft" ? -TIMELINE.keyLongStepMs : TIMELINE.keyLongStepMs;
        transport.seek(Math.max(0, Math.min(transport.durationMs, transport.clock.now() + step)));
      }
    };
    window.addEventListener("focusin", onFocus);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("focusin", onFocus);
      window.removeEventListener("keydown", onKey);
    };
  }, []);
}

// ── The page ───────────────────────────────────────────────────────────────

function Computer({ model, session, parts }: TimelineEditorProps) {
  const wide = useMedia(`(min-width: ${TIMELINE.wideFromPx}px)`);
  const { grid, button, layout } = useLayout(wide);
  const { list, panel, timeline } = layout.sizes;
  const { TopBar, MoreMenu, Notices, CaptionList, ClipStage, MiddleBar, PanelRail, Timeline, ExportBox } = parts;
  const Panel = parts.panels[model.panel.tab];
  const now = useRef(model);
  useEffect(() => { now.current = model; }, [model]);
  // The window becomes narrow or the page goes: a button that is taken away under the pointer does not say that it was left.
  useEffect(() => () => now.current.commandPreview.point(null), []);
  // `session` is another one with every tick of the time and only the clip needs it. The rest is not gone through again.
  const top = useMemo(() => (
    <>
      <header className="te-top"><TopBar model={model} menu={<MoreMenu model={model} phone={false} />} /></header>
      <Notices model={model} phone={false} />
      <section ref={button} className="te-list" aria-label="ซับทั้งหมด"><CaptionList model={model} layout={layout} /></section>
    </>
  ), [TopBar, MoreMenu, Notices, CaptionList, model, layout, button]);
  const rest = useMemo(() => (
    <>
      <section className="te-side" aria-label="ปรับแต่ง">
        <PanelRail model={model} layout={layout}><Panel key={model.panel.tab} model={model} phone={false} /></PanelRail>
      </section>
      <div className="te-bar"><MiddleBar model={model} layout={layout} /></div>
      <section className="te-line" aria-label="เส้นเวลา"><Timeline model={model} phone={false} rows={ALL_ROWS} /></section>
      <ExportBox model={model} phone={false} />
    </>
  ), [PanelRail, Panel, MiddleBar, Timeline, ExportBox, model, layout]);
  const sizes: Record<string, string> = {};
  // One side was dragged: the other one has the rest, and gives way down to its least. The clip never does.
  const theRest = ({ min, max }: typeof list) => `minmax(${min}px, ${max}px)`;
  const resized = (wide && list.px !== null) || panel.px !== null;
  if (resized) {
    sizes["--te-list"] = list.px === null ? theRest(list) : `${list.px}px`;
    sizes["--te-side"] = panel.px === null ? theRest(panel) : `${panel.px}px`;
  }
  if (timeline.px !== null) sizes["--te-line-h"] = `${timeline.px}px`;
  return (
    <div ref={grid} className="te-grid" data-wide={wide || undefined} style={sizes as CSSProperties}>
      {top}
      <section className="te-clip" aria-label="คลิป" style={resized ? { minWidth: CLIP_PX.width } : undefined}>
        <ClipStage model={model} session={session} phone={false} />
      </section>
      {rest}
    </div>
  );
}

export function TimelineEditor(props: TimelineEditorProps) {
  const computer = useMedia(`(min-width: ${TIMELINE.computerFromPx}px)`);
  usePageKeys(props.model);
  const { PhoneEditor } = props.parts;
  return (
    <TimelineFrame state={computer ? "computer" : "phone"}>
      {computer
        ? <Computer {...props} />
        : <div className="te-phone"><PhoneEditor {...props} /></div>}
    </TimelineFrame>
  );
}
