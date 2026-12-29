"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { BROLL_MOVEMENTS, movementPose } from "@/lib/broll-window-style";
import { KitIcon } from "@/components/create/kit";
import { TREATMENT_PRESETS, type TreatmentPresetId } from "@/lib/brand-treatment-catalog";
import { MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH } from "@/lib/brand-visual-system";
import { brollWindowSearchErrorNeedsApiKeys } from "@/lib/broll-window-search";
import { seedSearchKeyword } from "@/lib/broll-window-ux";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { MANAGED_STOCK_BROLL_HINT_HREF } from "@/lib/managed-stock";
import { pictureFileError, useBrollWindowTools, type SearchCandidate } from "../../use-broll-window-tools";
import { TeIcon } from "../icons";
import { MoreSettings } from "../MoreSettings";
import { pointsAt, press, type PanelProps, type PictureInClip, type PictureTool, type TimelineCommand } from "../types";
import { MotionScenes, sceneChange } from "./MotionScenes";
import { Level, Toggle } from "./ToolControls";
import "./tools.css";

type Chosen = NonNullable<PictureTool["chosen"]>;
type Slot = Chosen["window"];
type Change = Parameters<PictureTool["change"]>[0][number];
type Generation = Parameters<ReturnType<typeof useBrollWindowTools>["fetch"]>[1];
const seconds = (slot: Slot) => (slot.endMs - slot.startMs) / 1000;
const trialUsed = "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อหรือเปลี่ยนไปใช้ Stock ฟรี";
const noResults = "ไม่เจอภาพที่ตรง ลองคำอื่น";
const noAnswer = "เชื่อมต่อไม่สำเร็จ";
const ownPlan = "ใช้ไฟล์ของตัวเองได้ในแผน Pro";

// An uncertain answer must never mint another charge, including after a tab
// change or a reload. A pending order belongs to this account, project and slot.
const memory = new Map<string, string>();
const stores = [
  () => window.localStorage,
  () => window.sessionStorage,
  () => ({
    getItem: (key: string) => memory.get(key),
    setItem: (key: string, value: string) => memory.set(key, value),
    removeItem: (key: string) => memory.delete(key),
  }),
];

function readOrder(key: string): Generation | null {
  for (const store of stores) {
    try {
      const order = JSON.parse(store().getItem(key) ?? "null");
      if (order?.request?.requestId && Date.now() - order.at < 86_400_000) return order.request;
    } catch { /* Storage blocked or unreadable. */ }
  }
  return null;
}

function keepOrder(key: string, request: Generation | null) {
  for (const store of stores) {
    try {
      if (!request) store().removeItem(key);
      else {
        store().setItem(key, JSON.stringify({ request, at: Date.now() }));
        if (store().getItem(key)) break;
      }
    } catch { /* Try session storage, then memory. */ }
  }
}

// A panel is replaced on every switch. The editor owns each window's work,
// so a new editor never inherits a lock or a late reply from the old one.
type AiChoice = Extract<Parameters<PictureTool["choose"]>[1], { kind: "ai" }>;
type Work = {
  orders: { choice: AiChoice; words: string }[];
  busy: string;
  notice: string;
  pending: Generation | null;
  /** The person's own words and way of telling: they wait here while another tool is open. */
  prompt: string;
  style: TreatmentPresetId | "";
  picked?: { src: string; id: string };
};
function windowWork(root: Element | null, key: string) {
  let state: Work = { orders: [], busy: "", notice: "", pending: root && readOrder(key), prompt: "", style: "" };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    subscribe(tell: () => void) {
      listeners.add(tell);
      return () => { listeners.delete(tell); };
    },
    update(change: Partial<Work>) {
      state = { ...state, ...change };
      listeners.forEach((tell) => tell());
    },
    busyAt(other: string): string | undefined {
      return root ? editors.get(root)?.get(other)?.get().busy : undefined;
    },
    start(busy: string) {
      const pathname = window.location.pathname;
      this.update({ busy, notice: "" });
      return () => root?.isConnected && window.location.pathname === pathname;
    },
  };
}
const editors = new WeakMap<Element, Map<string, ReturnType<typeof windowWork>>>();

function useWindowWork(key: string) {
  const [work, setWork] = useState(() => windowWork(null, key));
  const attach = useCallback((panel: HTMLElement | null) => {
    const root = panel?.closest("[data-timeline-editor]");
    if (!root) return;
    const windows = editors.get(root) ?? new Map<string, ReturnType<typeof windowWork>>();
    editors.set(root, windows);
    const current = windows.get(key) ?? windowWork(root, key);
    windows.set(key, current);
    setWork(current);
  }, [key]);
  const state = useSyncExternalStore(work.subscribe, work.get, work.get);
  return { work, attach, state };
}

function Thumb({ picture }: { picture: Slot["picture"] }) {
  if (!picture) return <KitIcon name="clips" />;
  // eslint-disable-next-line @next/next/no-img-element -- stock thumbnails or the person's file
  if (picture.still) return <img className="te-photo" src={picture.src} loading="lazy" alt="" />;
  return <video className="te-photo" src={picture.src + "#t=" + (picture.atSec ?? .1)} muted playsInline preload="metadata" />;
}

const movementLabels = {
  still: "นิ่ง", in: "เข้าใกล้", out: "ถอยออก", left: "ไปซ้าย", right: "ไปขวา", up: "ขึ้นบน",
};
const movementSigns = {
  still: "M6 4h4v16H6zm8 0h4v16h-4z",
  in: "M3 7l4-4 4 4 2-2v8H5l2-2zM21 17l-4 4-3-3-2 2v-7h7l-2 2z",
  out: "M3 3h9L9 6l4 4-3 3-4-4-3 3zm18 18h-9l3-3-4-4 3-3 4 4 3-3z",
  left: "M2 12l10-9v6h10v6H12v6z", right: "M22 12L12 3v6H2v6h10v6z", up: "M12 2L3 12h6v10h6V12h6z",
};

function MovementChoices({ model, slot }: { model: PanelProps["model"]; slot: Slot }) {
  const { movement, settings } = model.picture;
  if (!movement) return null;
  return <div className="te-movements" role="group" aria-label="การขยับ">
    {BROLL_MOVEMENTS.map((path) => {
      const from = movementPose(path, 0);
      const to = movementPose(path, 1);
      const origin = ({ x, y }: typeof from) => `${100 * x}% ${100 * y}%`;
      const frame = ({ x, y, scale }: typeof from) => {
        const size = 100 / scale;
        return { width: size + "%", height: size + "%", left: (100 - size) * x + "%", top: (100 - size) * y + "%" };
      };
      return <button key={path} type="button" className="te-tile" data-path-choice={path}
        aria-pressed={movement.value === path} aria-disabled={!settings.available}
        onClick={() => settings.available ? movement.set(path) : model.say(settings.reason)}>
        <span className="te-art" style={{
          "--from-scale": from.scale, "--to-scale": to.scale, "--from-origin": origin(from), "--to-origin": origin(to),
        } as React.CSSProperties}>
          <Thumb picture={slot.picture} />
          {from.scale > 1 && path !== "still" && <i style={frame(from)} />}
          {path !== "still" && <i style={frame(to)} />}
        </span>
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={movementSigns[path]} /></svg>
        <b>{movementLabels[path]}</b>
      </button>;
    })}
  </div>;
}

function sourceEdit({ src, picture, clipDuration, keyword }: PictureInClip, target: Slot) {
  return {
    src, enabled: true, stillImage: picture.still, ...(keyword && { keyword }),
    clipDuration: picture.still ? seconds(target) : clipDuration,
  };
}

/** What a place shows, as a change of another place. A scene is drawn by code: it goes with its words. Null: only for that place. */
function carried(picture: PictureTool, from: Slot, to: Slot): Change | null {
  const motionTemplate = picture.motion.sceneOf(from.index);
  if (motionTemplate) return sceneChange(to.index, motionTemplate);
  const file = picture.reuse.list.find((one) => one.src === from.picture?.src);
  return file ? { windowIndex: to.index, change: sourceEdit(file, to) } : null;
}

function Several({ model, chosen, change }: PanelProps & { chosen: Chosen; change: PictureTool["change"] }) {
  const { picture, say } = model;
  const { windows } = picture;
  const here = chosen.window;
  const [places, setPlaces] = useState<number[]>([]);
  const other = windows.filter((one) => one.index !== chosen.window.index && places.includes(one.index));
  if (windows.length < 2) return null;
  const swap = other.length === 1 ? carried(picture, other[0], here) : null;
  const why = !carried(picture, here, here) ? "ภาพนี้ยังใช้ซ้ำไม่ได้" : !other.length ? "เลือกภาพปลายทางก่อน" : null;
  function apply(exchange: boolean) {
    if (why) return say(why);
    const changes = other.flatMap((slot) => carried(picture, here, slot) ?? []);
    if (exchange) {
      if (!swap) return say("เลือกภาพที่ใช้ซ้ำได้หนึ่งภาพ");
      changes.push(swap);
    }
    if (change(changes)) setPlaces([]);
  }
  return <>
    <h3>ใช้ภาพนี้หลายช่วง</h3>
    <div className="te-tools-row te-options">
      {windows.map(({ index }, i) => index !== chosen.window.index && <button type="button" key={index}
        aria-pressed={places.includes(index)} onClick={() => setPlaces(places.includes(index) ? places.filter((n) => n !== index) : [...places, index])}>
        ภาพ {i + 1}
      </button>)}
    </div>
    <div className="te-tools-row">
      <button className="te-action" type="button" aria-disabled={!!why} onClick={() => apply(false)}>ใช้กับภาพที่เลือก</button>
      <button className="te-action" type="button" aria-disabled={!!why || !swap} onClick={() => apply(true)}>สลับภาพ</button>
    </div>
  </>;
}

function Settings({ model, chosen }: { model: PanelProps["model"]; chosen: Chosen }) {
  const { picture, say } = model;
  const { settings, transitionDefault } = picture;
  const { index } = chosen.window;
  const current = chosen.settings;
  const run = (job: () => void) => press({ ...settings, run: job }, say);
  const transitions = [["dissolve", "ละลาย"], ["cut", "ตัดทันที"]] as const;
  return <>
    <Toggle model={model} label="แสดงภาพนี้" control={{ ...settings, on: current.enabled,
      set: (enabled) => picture.change([{ windowIndex: index, change: { enabled } }]) }} />
    <div className="te-tools-row te-options">
      {(["cover", "contain"] as const).map((fit) => <button type="button" key={fit} aria-disabled={!settings.available}
        aria-pressed={current.fit === fit} onClick={() => run(() => picture.change([{ windowIndex: index, change: { fit } }]))}>
        {fit === "cover" ? "เต็มจอ" : "เห็นทั้งภาพ"}
      </button>)}
    </div>
    <h3>จบภาพนี้</h3>
    <div className="te-tools-row te-options" role="group" aria-label="จบภาพนี้">
      {([["default", "ตามคลิป"], ...transitions] as const).map(([key, name]) =>
        <button type="button" key={key} aria-disabled={!settings.available}
          aria-pressed={(current.followsDefault ? "default" : current.transition) === key}
          onClick={() => run(() => picture.setTransition(index, key))}>{name}</button>)}
    </div>
    <h3>ค่าเริ่มต้นทั้งคลิป</h3>
    <div className="te-tools-row te-options" role="group" aria-label="ค่าเริ่มต้นทั้งคลิป">
      {transitions.map(([key, name]) => <button type="button" key={key} aria-disabled={!settings.available}
        aria-pressed={transitionDefault.value === key} onClick={() => run(() => transitionDefault.set(key))}>{name}</button>)}
    </div>
  </>;
}

function Confirmation({ words, back, agree }: { words: string; back: () => void; agree: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} aria-label="ยืนยันสร้างภาพ" onCancel={back}>
    <h2>{words}</h2>
    <div className="te-tools-row">
      <button type="button" onClick={back}>ไม่ใช้</button>
      <button className="te-action" type="button" onClick={agree}>สร้างเลย</button>
    </div>
  </dialog>;
}

function Choices({ model, phone, chosen }: PanelProps & { chosen: Chosen }) {
  const { picture, panel, say } = model;
  const { request, ai, reuse } = picture;
  const { videoJobId, projectId, accountId, brollRegionPreference, stockMood } = request;
  const slot = chosen.window;
  const { index, first } = slot;
  const keyFor = (place: number) => "timeline-picture:" + JSON.stringify([accountId, projectId, place]);
  const key = keyFor(index);
  const tools = useBrollWindowTools({ brollRegionPreference, stockMood: stockMood ?? undefined });
  const input = useRef<HTMLInputElement>(null);
  const description = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"library" | "reuse" | "ai" | "movement">("library");
  const [seed] = useState(() => (seedSearchKeyword(slot.keyword) || picture.motion.wordsOf(index)).trim().slice(0, 200));
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ words: seed });
  // An empty search can still show the last results, with their own keyword.
  const [results, setResults] = useState<{ words: string; items: SearchCandidate[] }>({ words: "", items: [] });
  const [expanded, setExpanded] = useState(false);
  const [searching, setSearching] = useState(!!seed);
  const [problem, setProblem] = useState("");
  const [keys, setKeys] = useState(false);
  const { attach, work, state: { busy, notice, pending, picked, orders, prompt, style } } = useWindowWork(key);
  const setNotice = (notice: string) => work.update({ notice });
  const setPrompt = (prompt: string) => work.update({ prompt });
  const [asking, setAsking] = useState(false);
  const wantsMotion = panel.wish?.tab === "picture" && panel.wish.part === "motion";
  const shown = (mode === "reuse" && !reuse.list.length) || (mode === "movement" && !picture.movement) ? "library" : mode;
  const aiBlock = !ai ? picture.aiReason ?? "คลิปนี้สร้างภาพด้วย AI ไม่ได้"
    : !slot.enabled ? "เปิดภาพนี้ก่อนสร้างภาพ AI" : slot.edit?.kind === "upload" ? "ไฟล์อัปโหลดยังเปลี่ยนเป็นภาพ AI ไม่ได้" : null;
  const trial = ai?.allowanceLeft;
  const price = trial != null ? "สิทธิ์ทดลอง 1 ภาพ" : ai ? ai.price + " เครดิต" : "";
  const left = trial != null ? "เหลือ " + trial + " ภาพ" : ai?.balance != null ? "เหลือ " + ai.balance + " เครดิต" : "";
  const stop = trial != null ? (trial <= 0 ? trialUsed : null)
    : ai && ai.balance !== null && ai.balance < ai.price ? `เครดิตไม่พอ ต้องใช้ ${ai.price} เหลือ ${ai.balance}` : null;

  const wantsChoices = panel.wish?.tab === "picture" && panel.wish.part === "choices";
  if (wantsChoices && shown !== "library") setMode("library");
  useEffect(() => {
    if (!wantsChoices) return;
    input.current?.focus();
    panel.done();
  }, [panel, wantsChoices]);

  useEffect(() => {
    if (!query.words) return;
    const controller = new AbortController();
    const { signal } = controller;
    tools.search(query.words, signal).then(({ data, status, ok }) => {
      if (signal.aborted) return;
      if (ok && Array.isArray(data?.candidates)) {
        setProblem(data.candidates.length ? "" : noResults);
        setKeys(false);
        if (data.candidates.length) setResults({ words: query.words, items: data.candidates });
      } else {
        setProblem(status === 429 || data?.error === "managed_stock_rate_limited"
          ? "ค้นถี่ไปนิด รอสักครู่แล้วลองใหม่" : customerApiErrorMessage(data, noAnswer));
        setKeys(brollWindowSearchErrorNeedsApiKeys(data));
      }
    }).catch(() => { if (!signal.aborted) setProblem(noAnswer); })
      .finally(() => { if (!signal.aborted) setSearching(false); });
    return () => controller.abort();
  }, [query, tools]);

  function searchFor(words: string) {
    if (!words) return say("ใส่คำค้นก่อน");
    setMode("library");
    setNotice("");
    setSearching(true);
    setExpanded(false);
    setProblem("");
    setKeys(false);
    setQuery({ words });
  }

  async function replace(source: SearchCandidate | File) {
    if (work.get().busy) return say(work.get().busy);
    const upload = source instanceof File;
    if (upload) {
      if (!picture.ownFile.available) return setNotice(ownPlan);
      const error = pictureFileError(source, true);
      if (error) return setNotice(error);
    }
    const isThere = work.start(upload ? "กำลังอัปโหลด" : "กำลังเปลี่ยนภาพ");
    try {
      const { data, ok, status } = await (upload ? tools.upload(source) : tools.select(source, results.words));
      if (!isThere()) return;
      if (!ok || !data?.src) {
        if (status === 413) return setNotice("รูปไม่เกิน 20 MB วิดีโอไม่เกิน 200 MB");
        if (data?.error === "plan_required") return setNotice(ownPlan);
        if (data?.error === "rate_limited" || status === 429) return setNotice("เปลี่ยนภาพครบจำนวนของชั่วโมงนี้แล้ว รอสักครู่แล้วลองใหม่");
        return setNotice(customerApiErrorMessage(data, noAnswer));
      }
      const src = data.src;
      const stillImage = data.stillImage === true;
      const clipDuration = stillImage || !(data.clipDuration > 0) ? seconds(slot) : data.clipDuration;
      if (upload) picture.choose(index, { kind: "upload", src, clipDuration, stillImage });
      else if (picture.choose(index, { kind: "stock", src, clipDuration, keyword: results.words })) work.update({ picked: { src, id: source.id } });
    } catch { if (isThere()) setNotice(noAnswer); }
    finally { work.update({ busy: "" }); }
  }

  async function generate() {
    setAsking(false);
    if (work.get().busy) return say(work.get().busy);
    const before = readOrder(key);
    if (!before && (aiBlock || stop)) return setNotice(aiBlock || stop || "");
    if (!before && pending) return work.update({ pending: null });
    const order = before ?? {
      requestId: crypto.randomUUID(), videoJobId, sceneIndex: slot.baseIndex ?? index, durationSec: seconds(slot),
      prompt, treatment: style || undefined,
    };
    const finish = () => { keepOrder(key, null); work.update({ pending: null }); };
    const isThere = work.start("กำลังสร้างภาพ");
    try {
      if (!before) keepOrder(key, order);
      work.update({ pending: order });
      const { data, ok, status } = await tools.fetch("/api/videos/broll-window/generate", order);
      if (!isThere()) return;
      if (ok && data?.src && data.imageJobId) {
        picture.setAiLeft({ balance: data.balanceAfter ?? null, allowanceLeft: data.allowanceRemaining ?? null });
        const choice: AiChoice = { kind: "ai", src: data.src, imageJobId: data.imageJobId, clipDuration: data.clipDuration || seconds(slot) };
        if (picture.choose(index, choice)) {
          work.update({ orders: [{ choice, words: order.prompt ?? "" }, ...orders.filter((item) => item.choice.imageJobId !== choice.imageJobId)] });
          finish();
          say("ใส่ภาพ AI แล้ว");
        }
        return;
      }
      if (typeof data?.error === "string" && !data.retrySameRequest && status !== 401 && (status < 500 || status === 503)) finish();
      if (data?.error === "insufficient_credits") return setNotice(`เครดิตไม่พอ ต้องใช้ ${data.need} เหลือ ${data.balance}`);
      setNotice(customerApiErrorMessage(data, data?.error === "allowance_exhausted" ? trialUsed : noAnswer));
    } catch { if (isThere()) setNotice(noAnswer); }
    finally { work.update({ busy: "" }); }
  }

  // A swap or a whole-clip scene change can also target a window whose
  // picker is closed. Keep the edit atomic while its earlier choice arrives.
  const changeSources: PictureTool["change"] = (changes) => {
    for (const { windowIndex } of changes) {
      const waiting = work.busyAt(keyFor(windowIndex));
      if (waiting) {
        say(waiting);
        return false;
      }
    }
    return picture.change(changes);
  };

  function lengthButton(command: TimelineCommand) {
    return <button type="button" className="te-action" aria-label={command.name} aria-disabled={!command.available}
      {...(!phone && pointsAt(model, command.id))} onClick={() => press(command, say)}>
      {command === chosen.shorter ? <span className="te-minus" /> : <KitIcon name="plus" />}
    </button>;
  }

  const tabs = <div className="te-tools-row te-options">
    <button type="button" aria-pressed={shown === "library"} onClick={() => setMode("library")}>จากคลัง</button>
    {!!reuse.list.length && <button type="button" aria-pressed={shown === "reuse"} onClick={() => setMode("reuse")}>{phone && picture.movement ? "ในคลิปนี้" : "ใช้ซ้ำจากคลิปนี้"}</button>}
    {picture.movement && <button type="button" data-movement-tab aria-pressed={shown === "movement"}
      onClick={() => setMode("movement")}>การขยับ</button>}
  </div>;
  const making = busy === "กำลังสร้างภาพ";
  const showOrders = shown === "ai" && (making || orders.length > 0);
  /** On a computer the ordered pictures take the place of the others, on a phone they stand above them. */
  const showLibrary = shown !== "movement" && (!showOrders || phone);
  const found = searching || (problem && problem !== noResults) ? [] : results.items;
  const showCurrent = slot.picture && (slot.edit?.kind === "ai" || slot.edit?.kind === "upload");
  const capacity = (phone ? 8 : 12) - Number(first.state !== "gone") - Number(!!showCurrent);
  const visible = expanded ? found : found.slice(0, capacity);
  const offerReuse = shown === "library" && problem === noResults && !found.length && reuse.list.length > 0;
  const back = <button className="te-action" type="button" aria-label="กลับไปคลังภาพ"
    onClick={() => { setMode("library"); setNotice(""); }}><KitIcon name="back" />{phone ? "คลังภาพ" : "กลับ"}</button>;
  const original = first.state === "there" ? first.picture : slot.picture;
  return <section ref={attach} className="te-tools te-picture" data-phone={phone || undefined} aria-label="ภาพ">
    <div className="te-tools-head">
      {phone ? shown === "ai" ? <div className="te-tools-row">{back}<h2>ภาพ AI</h2></div> : tabs : <>
        <h2>ภาพที่ {chosen.number}</h2>
        <div className="te-length">ความยาว {lengthButton(chosen.shorter)}
          <b>{seconds(slot).toFixed(1)} วิ</b>{lengthButton(chosen.longer)}</div>
      </>}
    </div>
    {shown === "ai" ? <div className="te-tools-row">
      {!phone && back}
      <div className="te-find">
        <span className="te-spark" />
        <input ref={description} aria-label="เล่าภาพที่อยากได้" placeholder="เล่าภาพที่อยากได้" maxLength={MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH}
          value={pending?.prompt ?? prompt} readOnly={!!pending} onChange={(e) => setPrompt(e.target.value)} />
      </div>
      <button type="button" className="te-action" aria-disabled={!!busy || (!pending && !!(aiBlock || stop))}
        onClick={() => {
          if (busy) return say(busy);
          if (pending) return void generate();
          if (aiBlock || stop) return say(aiBlock || stop!);
          setAsking(true);
        }}>{pending && !making ? "ใส่ภาพนี้" : "สร้าง " + price}</button>
      {!showOrders && !phone && left && <span className="te-left">{left}</span>}
      {(stop || aiBlock) && !pending && <p>{aiBlock || stop}</p>}
    </div> : phone && shown === "movement" ? null : <>
      <form className="te-tools-row te-search" onSubmit={(event) => {
        event.preventDefault();
        searchFor(search.trim());
      }}>
        <div className="te-find">
          <button aria-label="ค้นหา"><KitIcon name="search" /></button>
          <input ref={input} aria-label="ค้นหาภาพ" placeholder="ค้นหา" maxLength={200} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button type="button" className="te-action" aria-label="ใช้ไฟล์ของฉัน" aria-disabled={!picture.ownFile.available || !!busy}
          onClick={() => {
            if (busy) return say(busy);
            if (!picture.ownFile.available) { say(picture.ownFile.reason); setNotice(ownPlan); return; }
            file.current?.click();
          }}><KitIcon name="up" />{phone ? "ไฟล์ฉัน" : "ไฟล์ของฉัน"}</button>
        <input ref={file} hidden type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected) void replace(selected);
          }} />
        <button type="button" className="te-action" aria-label="ภาพ AI" aria-disabled={!!busy || (!!aiBlock && !pending)} onClick={() => {
          if (busy) return say(busy);
          if (aiBlock && !pending) { setNotice(aiBlock); say(aiBlock); return; }
          setNotice("");
          setMode("ai");
        }}><span className="te-spark" />ภาพ AI{!phone && !pending && price ? " " + price : ""}</button>
        {!phone && left && <span className="te-left">{left}</span>}
      </form>
      {!phone && tabs}
    </>}
    {asking && <Confirmation words={trial != null ? `ใช้ภาพ AI 1 ภาพ จากที่เหลือ ${trial} ภาพ` : "สร้างภาพใหม่ใช้ " + price}
      back={() => setAsking(false)} agree={() => void generate()} />}
    {busy && !(making && showOrders) && <p role="status">{busy}</p>}
    {notice && <p role="alert">{notice}</p>}
    {((stop && shown === "ai") || notice === ownPlan || notice.startsWith("เครดิตไม่พอ") || notice === trialUsed) &&
      <button className="te-action" type="button" onClick={() => model.links.go("/pricing")}>ดูแพ็กเกจ</button>}
    {pending && !busy && shown !== "ai" && <button type="button" className="te-action" onClick={() => setMode("ai")}>ภาพที่สั่งไว้รออยู่</button>}
    {shown === "library" && searching && <p role="status">กำลังค้นหา</p>}
    {shown === "library" && problem && <div className="te-tools-row" role="status">{problem}
      {keys && <button type="button" className="te-action" onClick={() => model.links.go(MANAGED_STOCK_BROLL_HINT_HREF)}>ตั้งค่าคลังภาพ</button>}
      {problem === noAnswer && <button type="button" onClick={() => searchFor(query.words)}>ลองอีกครั้ง</button>}
    </div>}
    {shown === "ai" && <>
      {showOrders && <>
        <div className="te-order-head"><h3>ภาพ AI ที่ขอไว้</h3><span className="te-left">{left}</span></div>
        <div className="te-pictures te-orders">
          {making && <div className="te-tile te-making" role="status"><span className="te-art" /><span>กำลังสร้าง</span></div>}
          {orders.map(({ choice, words }, i) => {
            const inUse = choice.src === slot.picture?.src;
            const action = inUse ? "ใช้อยู่" : "ใช้ภาพนี้";
            return <button key={choice.imageJobId} className="te-tile" type="button" aria-pressed={inUse}
              aria-label={action + " " + (words || "ภาพ AI " + (i + 1))} title={words} aria-disabled={!!busy}
              onClick={() => busy ? say(busy) : picture.choose(index, choice)}>
              <span className="te-art"><Thumb picture={{ src: choice.src, still: !/\.mp4($|[?#])/i.test(choice.src) }} />{!inUse && <b>ใหม่</b>}</span>
              <span>{action}</span>
            </button>;
          })}
        </div>
      </>}
      {!(phone && showOrders) && <div className="te-examples" data-under={showOrders || undefined}>
        <div className="te-order-head"><h3>ลองเล่าแบบนี้</h3>{phone && left && <span className="te-left">{left}</span>}</div>
        <div className="te-tools-row">
          {["ป่าสนกลางหมอก", "สวนดอกไม้ยามเช้า", "ถนนหลังฝนตก"].map((words) =>
            <button type="button" className="te-action" key={words} aria-disabled={!!pending} onClick={() => {
              if (pending) return say(busy || "ใส่ภาพที่สั่งไว้ก่อน");
              setPrompt(words);
              description.current?.focus();
            }}>{words}</button>)}
        </div>
      </div>}
      {showLibrary && <h3>{phone ? "ภาพจากคลัง" : "เปลี่ยนเป็นภาพจากคลัง"}</h3>}
    </>}
    {shown === "library" && problem === noResults && <>
      <div className="te-tools-row te-try">
        {["ป่า", "ดอกไม้", "ถนน"].map((word) =>
          <button type="button" className="te-action" key={word} onClick={() => {
            setSearch(word);
            searchFor(word);
          }}><KitIcon name="search" />{word}</button>)}
      </div>
      {ai && !pending && <div className="te-tools-row">
        <button className="te-action" type="button" aria-disabled={!!(busy || aiBlock || stop)}
          onClick={() => {
            if (busy || aiBlock || stop) return say(busy || aiBlock || stop!);
            setPrompt(query.words);
            setMode("ai");
            setAsking(true);
          }}><span className="te-spark" />สร้างภาพนี้ด้วย AI {price}</button>
      </div>}
      {found.length > 0 && <h3>ภาพอื่นจากคลัง</h3>}
      {offerReuse && <h3>ภาพอื่นในคลิป</h3>}
    </>}
    {shown === "library" && !problem && phone && !!found.length && <strong>พบ {found.length} ภาพ</strong>}
    {shown === "movement" && <MovementChoices model={model} slot={slot} />}
    {showLibrary && <div className="te-pictures">
      {shown === "reuse" || offerReuse ? reuse.list.map(({ src, picture: pic, numbers, inUse }) => (
        <button type="button" key={src} aria-pressed={inUse} aria-disabled={!!busy} className="te-tile" data-reuse={src}
          onClick={() => busy ? say(busy) : reuse.use(index, src)}>
          <span className="te-art"><Thumb picture={pic} /></span>
          {numbers.length ? "ภาพ " + numbers.join(", ") : "เคยใช้"}
        </button>
      )) : <>
        {showCurrent &&
          <span className="te-art te-current"><Thumb picture={slot.picture} /><b>ใช้อยู่</b></span>}
        {first.state !== "gone" && <button className="te-tile" type="button" aria-pressed={first.state === "shown"} aria-disabled={!!busy}
          onClick={() => busy ? say(busy) : picture.choose(index, { kind: "original" })}>
          <span className="te-art"><Thumb picture={original} /><b>ภาพเดิม</b></span>
        </button>}
        {visible.map((one, i) => <button className="te-tile" type="button" key={one.id} aria-label={one.title || "ภาพจากคลัง " + (i + 1)}
          aria-pressed={picked?.id === one.id && picked.src === slot.picture?.src} aria-disabled={!!busy}
          onClick={() => void replace(one)}>
          <span className="te-art"><Thumb picture={{ src: one.thumb || one.videoUrl, still: !!one.thumb }} /></span>
        </button>)}
      </>}
    </div>}
    {showLibrary && shown !== "reuse" && visible.length < found.length &&
      <button className="te-more-pictures" type="button" onClick={() => setExpanded(true)}>
        <TeIcon name="dn" />อีก {found.length - visible.length} ภาพ
      </button>}
    {phone && shown !== "movement" && <div className="te-tools-row">
      <strong>ภาพที่ {chosen.number}</strong><div className="te-length">ความยาว {lengthButton(chosen.shorter)}
        <b>{seconds(slot).toFixed(1)} วิ</b>{lengthButton(chosen.longer)}</div>
    </div>}
    <MoreSettings tab="picture" wanted={wantsMotion}>
      <Settings model={model} chosen={chosen} />
      <Level model={model} label="ค้างภาพท้ายคลิป" value={picture.tailHoldMs / 1000} unit=" วิ" max={3} step={.1}
        set={(n) => picture.setTailHoldMs(Math.round(n * 1000))} />
      {ai && <>
        <h3>ภาพ AI</h3>
        <label>คำอธิบายฉาก
          <textarea maxLength={MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </label>
        <label>สไตล์การเล่าเรื่อง
          <select value={style} onChange={(e) => work.update({ style: e.target.value as TreatmentPresetId | "" })}>
            <option value="">ตามคลิป</option>
            {TREATMENT_PRESETS.map(({ id, thaiLabel }) => <option key={id} value={id}>{thaiLabel}</option>)}
          </select>
        </label>
      </>}
      <Several model={model} phone={phone} chosen={chosen} change={changeSources} />
      <MotionScenes model={model} chosen={chosen} change={changeSources} busy={!!busy} />
    </MoreSettings>
  </section>;
}

export function PicturePanel(props: PanelProps) {
  const { model } = props;
  const { picture, panel } = model;
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (panel.wish?.tab !== "picture" || (picture.chosen && picture.right.available)) return;
    if (first.current && panel.wish.part === "motion") {
      first.current.focus();
      return;
    }
    first.current?.focus();
    panel.done();
  }, [panel, picture]);
  if (picture.chosen && picture.right.available) {
    return <Choices key={model.projectId + ":" + picture.chosen.window.index} {...props} chosen={picture.chosen} />;
  }
  return <section className="te-tools" data-phone={props.phone || undefined} aria-label="ภาพ">
    <div className="te-tools-head"><h2>ภาพ</h2></div>
    <p>{picture.right.reason ?? (picture.windows.length ? "เลือกภาพที่จะแก้" : "คลิปนี้ไม่มีภาพ")}</p>
    {picture.right.available && <div className="te-tools-row te-options">
      {model.rows.pictures.cards.map((card, i) => <button key={card.id} type="button" ref={i === 0 ? first : null}
        onClick={() => model.select({ row: "pictures", id: card.id })}>ภาพ {card.number}</button>)}
    </div>}
    <MoreSettings tab="picture">
      <Level model={model} label="ค้างภาพท้ายคลิป" value={picture.tailHoldMs / 1000} unit=" วิ" max={3} step={.1}
        set={(n) => picture.setTailHoldMs(Math.round(n * 1000))} />
    </MoreSettings>
  </section>;
}
