"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { KitIcon } from "@/components/create/kit";
import { TREATMENT_PRESETS, type TreatmentPresetId } from "@/lib/brand-treatment-catalog";
import { MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH } from "@/lib/brand-visual-system";
import { brollWindowSearchErrorNeedsApiKeys } from "@/lib/broll-window-search";
import { seedSearchKeyword } from "@/lib/broll-window-ux";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { MANAGED_STOCK_BROLL_HINT_HREF } from "@/lib/managed-stock";
import { pictureFileError, useBrollWindowTools, type SearchCandidate } from "../../use-broll-window-tools";
import { MoreSettings } from "../MoreSettings";
import { pointsAt, press, type PanelProps, type PictureInClip, type PictureTool, type TimelineCommand } from "../types";
import { MotionScenes } from "./MotionScenes";
import { Level, Toggle } from "./ToolControls";
import "./tools.css";

type Chosen = NonNullable<PictureTool["chosen"]>;
type Slot = Chosen["window"];
type Generation = Parameters<ReturnType<typeof useBrollWindowTools>["fetch"]>[1];
const seconds = (slot: Slot) => (slot.endMs - slot.startMs) / 1000;
const trialUsed = "ใช้สิทธิ์ทดลอง Hero AI Image ครบ 8 ภาพแล้ว อัปเกรดเพื่อสร้างต่อหรือเปลี่ยนไปใช้ Stock ฟรี";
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
type Work = {
  busy: string;
  notice: string;
  pending: Generation | null;
  picked?: { src: string; id: string };
};
function windowWork(root: Element | null, key: string) {
  let state: Work = { busy: "", notice: "", pending: root && readOrder(key) };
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

function sourceEdit({ src, picture, clipDuration, keyword }: PictureInClip, target: Slot) {
  return {
    src, enabled: true, stillImage: picture.still, ...(keyword && { keyword }),
    clipDuration: picture.still ? seconds(target) : clipDuration,
  };
}

function Several({ model, chosen }: PanelProps & { chosen: Chosen }) {
  const { picture, say } = model;
  const { windows, reuse } = picture;
  const here = reuse.list.find((one) => one.inUse);
  const [places, setPlaces] = useState<number[]>([]);
  const other = windows.filter((one) => one.index !== chosen.window.index && places.includes(one.index));
  if (windows.length < 2) return null;
  const swap = other.length === 1 ? reuse.list.find((one) => one.src === other[0].picture?.src) : null;
  const why = !here ? "ภาพนี้ยังใช้ซ้ำไม่ได้" : !other.length ? "เลือกภาพปลายทางก่อน" : null;
  function apply(exchange: boolean) {
    if (!here || why) return say(why ?? "ภาพนี้ยังใช้ซ้ำไม่ได้");
    const changes = other.map((slot) => ({ windowIndex: slot.index, change: sourceEdit(here, slot) }));
    if (exchange) {
      if (!swap) return say("เลือกภาพที่ใช้ซ้ำได้หนึ่งภาพ");
      changes.push({ windowIndex: chosen.window.index, change: sourceEdit(swap, chosen.window) });
    }
    if (picture.change(changes)) setPlaces([]);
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
  const key = "timeline-picture:" + JSON.stringify([accountId, projectId, index]);
  const tools = useBrollWindowTools({ brollRegionPreference, stockMood: stockMood ?? undefined });
  const input = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<"library" | "reuse" | "ai">("library");
  const [seed] = useState(() => (seedSearchKeyword(slot.keyword) || picture.motion.wordsOf(index)).trim().slice(0, 200));
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ words: seed });
  const [found, setFound] = useState<SearchCandidate[]>([]);
  const [searching, setSearching] = useState(!!seed);
  const [problem, setProblem] = useState("");
  const [keys, setKeys] = useState(false);
  const { attach, work, state: { busy, notice, pending, picked } } = useWindowWork(key);
  const setNotice = (notice: string) => work.update({ notice });
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<TreatmentPresetId | "">("");
  const [asking, setAsking] = useState(false);
  const wantsMotion = panel.wish?.tab === "picture" && panel.wish.part === "motion";
  const shown = mode === "reuse" && !reuse.list.length ? "library" : mode;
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
        setFound(data.candidates);
        if (!data.candidates.length) setProblem("ไม่เจอภาพที่ตรง ลองคำอื่น");
      } else {
        setProblem(status === 429 || data?.error === "managed_stock_rate_limited"
          ? "ค้นถี่ไปนิด รอสักครู่แล้วลองใหม่" : customerApiErrorMessage(data, noAnswer));
        setKeys(brollWindowSearchErrorNeedsApiKeys(data));
      }
    }).catch(() => { if (!signal.aborted) setProblem(noAnswer); })
      .finally(() => { if (!signal.aborted) setSearching(false); });
    return () => controller.abort();
  }, [query, tools]);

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
      const { data, ok, status } = await (upload ? tools.upload(source) : tools.select(source, query.words));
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
      else if (picture.choose(index, { kind: "stock", src, clipDuration, keyword: query.words })) work.update({ picked: { src, id: source.id } });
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
      requestId: crypto.randomUUID(), videoJobId, sceneIndex: index, durationSec: seconds(slot),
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
        if (picture.choose(index, { kind: "ai", src: data.src, imageJobId: data.imageJobId, clipDuration: data.clipDuration || seconds(slot) })) {
          finish();
          setMode("library");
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

  function lengthButton(command: TimelineCommand) {
    return <button type="button" className="te-action" aria-label={command.name} aria-disabled={!command.available}
      {...(!phone && pointsAt(model, command.id))} onClick={() => press(command, say)}>
      {command === chosen.shorter ? <span className="te-minus" /> : <KitIcon name="plus" />}
    </button>;
  }

  const tabs = <div className="te-tools-row te-options">
    <button type="button" aria-pressed={shown === "library"} onClick={() => setMode("library")}>จากคลัง</button>
    {!!reuse.list.length && <button type="button" aria-pressed={shown === "reuse"} onClick={() => setMode("reuse")}>ใช้ซ้ำจากคลิปนี้</button>}
  </div>;
  const original = first.state === "there" ? first.picture : slot.picture;
  return <section ref={attach} className="te-tools te-picture" data-phone={phone || undefined} aria-label="ภาพ">
    {phone && shown !== "ai" && <div className="te-tools-head">{tabs}</div>}
    {(!phone || shown === "ai") && <div className="te-tools-head">
      <h2>ภาพที่ {chosen.number}</h2>
      {!phone && <div className="te-length">ความยาว {lengthButton(chosen.shorter)}
        <b>{seconds(slot).toFixed(1)} วิ</b>{lengthButton(chosen.longer)}</div>}
    </div>}
    {shown === "ai" ? <div className="te-tools-row">
      <button className="te-action" type="button" aria-label="กลับไปคลังภาพ" onClick={() => { setMode("library"); setNotice(""); }}><KitIcon name="back" /></button>
      <input aria-label="เล่าภาพที่อยากได้" placeholder="เล่าภาพที่อยากได้" maxLength={MAX_HERO_BROLL_CUSTOM_PROMPT_LENGTH}
        value={pending?.prompt ?? prompt} readOnly={!!pending} onChange={(e) => setPrompt(e.target.value)} />
      <button type="button" className="te-action" aria-disabled={!!busy || (!pending && !!(aiBlock || stop))}
        onClick={() => {
          if (busy) return say(busy);
          if (pending) return void generate();
          if (aiBlock || stop) return say(aiBlock || stop!);
          setAsking(true);
        }}>{pending ? "ใส่ภาพนี้" : "สร้าง " + price}</button>
      {left && <span>{left}</span>}
      {(stop || aiBlock) && !pending && <p>{aiBlock || stop}</p>}
    </div> : <>
      <form className="te-tools-row te-search" onSubmit={(event) => {
        event.preventDefault();
        if (!search.trim()) return say("ใส่คำค้นก่อน");
        setMode("library");
        setNotice("");
        setSearching(true);
        setFound([]);
        setProblem("");
        setKeys(false);
        setQuery({ words: search.trim() });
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
    {busy && <p role="status">{busy}</p>}
    {notice && <p role="alert">{notice}</p>}
    {((stop && shown === "ai") || notice === ownPlan || notice.startsWith("เครดิตไม่พอ") || notice === trialUsed) &&
      <button className="te-action" type="button" onClick={() => model.links.go("/pricing")}>ดูแพ็กเกจ</button>}
    {pending && !busy && shown !== "ai" && <button type="button" className="te-action" onClick={() => setMode("ai")}>ภาพที่สั่งไว้รออยู่</button>}
    {shown === "library" && searching && <p role="status">กำลังค้นหา</p>}
    {shown === "library" && problem && <div className="te-tools-row" role="status">{problem}
      {keys && <button type="button" className="te-action" onClick={() => model.links.go(MANAGED_STOCK_BROLL_HINT_HREF)}>ตั้งค่าคลังภาพ</button>}
      {problem === noAnswer && <button type="button" onClick={() => setQuery({ ...query })}>ลองอีกครั้ง</button>}
    </div>}
    {shown === "library" && phone && !!found.length && <strong>พบ {found.length} ภาพ</strong>}
    <div className="te-pictures">
      {shown === "reuse" ? reuse.list.map(({ src, picture: pic, numbers, inUse }) => (
        <button type="button" key={src} aria-pressed={inUse} aria-disabled={!!busy} className="te-tile" data-reuse={src}
          onClick={() => busy ? say(busy) : reuse.use(index, src)}>
          <span className="te-art"><Thumb picture={pic} /></span>
          {numbers.length ? "ภาพ " + numbers.join(", ") : "เคยใช้"}
        </button>
      )) : <>
        {slot.picture && (slot.edit?.kind === "ai" || slot.edit?.kind === "upload") &&
          <span className="te-art te-current"><Thumb picture={slot.picture} /><b>ใช้อยู่</b></span>}
        {first.state !== "gone" && <button className="te-tile" type="button" aria-pressed={first.state === "shown"} aria-disabled={!!busy}
          onClick={() => busy ? say(busy) : picture.choose(index, { kind: "original" })}>
          <span className="te-art"><Thumb picture={original} /><b>ภาพเดิม</b></span>
        </button>}
        {found.map((one, i) => <button className="te-tile" type="button" key={one.id} aria-label={one.title || "ภาพจากคลัง " + (i + 1)}
          aria-pressed={picked?.id === one.id && picked.src === slot.picture?.src} aria-disabled={!!busy}
          onClick={() => void replace(one)}>
          <span className="te-art"><Thumb picture={{ src: one.thumb || one.videoUrl, still: !!one.thumb }} /></span>
        </button>)}
      </>}
    </div>
    {phone && <div className="te-tools-row">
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
          <select value={style} onChange={(e) => setStyle(e.target.value as TreatmentPresetId | "")}>
            <option value="">ตามคลิป</option>
            {TREATMENT_PRESETS.map(({ id, thaiLabel }) => <option key={id} value={id}>{thaiLabel}</option>)}
          </select>
        </label>
      </>}
      <Several model={model} phone={phone} chosen={chosen} />
      <MotionScenes model={model} chosen={chosen} key={JSON.stringify(picture.motion.now)} />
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
    <h2>ภาพ</h2>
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
