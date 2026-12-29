"use client";

/**
 * Another picture for one row: found in the stock library, a file of the person, or a new one made by AI.
 *
 * An AI picture spends credits, so its request has an id that is written down before the server is asked and stays until
 * there is an answer. A second press, a reload or a lost answer sends the same id again, and the server gives the
 * picture it was paid for instead of a second one. What is under way belongs to the row and not to the picker: closed and
 * opened again it is still there, and a picture that comes later goes into its row. When the clip cannot take it at that
 * moment, because others are being put in, it stays under way until it can. Only a picture that is in the clip ends its order.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type { AiPictureRight, ClipWindow, PictureChoice } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { seedSearchKeyword } from "@/lib/broll-window-ux";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import type { AiPictureStop } from "./ai-picture-question";
import type { PicturePickerProps } from "./clip-props";

export type StockPicture = { id: string; provider: string; thumb: string; videoUrl: string; title: string };
export type Trouble = {
  words: string;
  /** The same once more. */
  again?: () => void;
  /** What its button says, when it is not "ลองอีกครั้ง". */
  press?: string;
  /** A bigger plan has it. */
  plans?: true;
};
/** The first picture of the clip among the others. */
export const FIRST = "first";
export type Work = { kind: "stock"; id: string } | { kind: "file" } | { kind: "ai" };
type Left = Pick<AiPictureRight, "balance" | "allowanceLeft">;

const NO_ANSWER = "เชื่อมต่อไม่สำเร็จ";
/** The order is open, and nobody has lost a connection just now. */
const ORDERED = { words: "ภาพที่สั่งไว้รออยู่", press: "ใส่ภาพนี้" };
const NO_PICTURE = "ไม่เจอภาพที่ตรง ลองคำอื่น";
const SEARCHED_OFTEN = "ค้นถี่ไปนิด รอสักครู่แล้วลองใหม่";
const CHANGED_OFTEN = "เปลี่ยนภาพครบจำนวนของชั่วโมงนี้แล้ว รอสักครู่แล้วลองใหม่";
const TOO_BIG = "รูปไม่เกิน 20 MB วิดีโอไม่เกิน 200 MB";
const NOT_A_PICTURE = "รองรับเฉพาะรูป (jpg/png/webp) หรือวิดีโอ (mp4/mov/webm)";
const FILE_IN_PLAN: Trouble = { words: "ใช้ไฟล์ของตัวเองได้ในแผน Pro", plans: true };
/** What the upload route takes. */
const MOST_MB = { jpg: 20, jpeg: 20, png: 20, webp: 20, mp4: 200, mov: 200, webm: 200 } as const;
export const OWN_FILES = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm";
/** What the search route reads of the words. */
const MOST_LETTERS = 200;

// ── Asking the server ──────────────────────────────────────────────────────

/** `status` 0: nobody answered. `body` null: something in between answered, not the studio. */
type Answer = { status: number; body: Record<string, unknown> | null };

async function ask(what: "search" | "select" | "upload" | "generate", given: object | FormData, signal?: AbortSignal): Promise<Answer> {
  const sent = given instanceof FormData ? { body: given } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(given) };
  try {
    const answer = await fetch(`/api/videos/broll-window/${what}`, { method: "POST", signal, ...sent });
    const body: unknown = await answer.json().catch(() => null);
    return { status: answer.status, body: typeof body === "object" && body && !Array.isArray(body) ? body as Record<string, unknown> : null };
  } catch {
    return { status: 0, body: null };
  }
}
const seconds = (value: unknown, otherwise: number) => typeof value === "number" && value > 0 ? value : otherwise;
const amount = (value: unknown) => typeof value === "number" ? value : null;

// ── An AI picture that was ordered ─────────────────────────────────────────

/** `videoJobId` too: to the server the same id for another job is another order. */
type Order = {
  requestId: string; videoJobId: string; at: number;
  /** Another picture was chosen for the row since. The order can still be asked for, but the row does not speak of it. */
  aside?: boolean;
};
const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Later the server may not have the picture any more, and an order that can never end would block the row. */
const ORDER_LIVES_MS = 24 * 60 * 60_000;
const orderKey = (row: string) => `clip-ai-picture:${row}`;

/** For a browser that keeps nothing: at least until the page is loaded again. */
const kept = new Map<string, string>();
const PLACES = [
  { getItem: (key: string) => window.localStorage.getItem(key), setItem: (key: string, value: string) => window.localStorage.setItem(key, value), removeItem: (key: string) => window.localStorage.removeItem(key) },
  { getItem: (key: string) => window.sessionStorage.getItem(key), setItem: (key: string, value: string) => window.sessionStorage.setItem(key, value), removeItem: (key: string) => window.sessionStorage.removeItem(key) },
  { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) },
];

function endOrder(row: string) {
  for (const place of PLACES) {
    try { place.removeItem(orderKey(row)); } catch { /* this place keeps nothing */ }
  }
}

function openOrder(row: string): Order | null {
  for (const place of PLACES) {
    try {
      const order = JSON.parse(place.getItem(orderKey(row)) ?? "null") as Partial<Order> | null;
      if (order && ORDER_ID.test(order.requestId ?? "") && typeof order.videoJobId === "string" && Date.now() - Number(order.at) < ORDER_LIVES_MS) return order as Order;
    } catch { /* not readable: not an order */ }
  }
  return null;
}

/** Written down in the first place that takes it. */
function writeOrder(row: string, videoJobId: string): Order {
  endOrder(row);
  const order: Order = { requestId: crypto.randomUUID(), videoJobId, at: Date.now() };
  for (const place of PLACES) {
    try {
      place.setItem(orderKey(row), JSON.stringify(order));
      if (place.getItem(orderKey(row))) break;
    } catch { /* full, or not allowed: the next one */ }
  }
  return order;
}

function setAside(row: string, aside: boolean) {
  const order = openOrder(row);
  if (!order || Boolean(order.aside) === aside) return;
  for (const place of PLACES) {
    try {
      if (place.getItem(orderKey(row))) place.setItem(orderKey(row), JSON.stringify({ ...order, aside }));
    } catch { /* it stays as it was */ }
  }
}

// ── What is under way, for every row ───────────────────────────────────────

type Under = {
  /** One at a time: a second press does nothing more. */
  work: Work | null;
  /** It is there, and the clip could not take it yet. `work` stands until it has. */
  made: PictureChoice | null;
  trouble: Trouble | null;
  /** The server did not make the AI picture: there is not enough left. */
  stop: AiPictureStop | null;
};
/** The picker that is open for the row, or was the last one. */
type Taker = {
  /** The page of this clip is still open, with or without the picker. */
  isThere: () => boolean;
  /** False: not now. */
  take: (choice: PictureChoice) => boolean;
  tellLeft: (left: Left) => void;
};
const NOTHING: Under = { work: null, made: null, trouble: null, stop: null };
/** Another map with every change. */
let under: ReadonlyMap<string, Under> = new Map();
const takers = new Map<string, Taker>();
const listeners = new Set<() => void>();
/** The file a stock picture became for a row: it is not fetched twice, and is marked again when the picker opens. */
const fetched = new Map<string, { src: string; clipDuration: number }>();
const fetchedKey = (row: string, id: string) => `${row} ${id}`;
const clipKey = (accountId: string | null, projectId: string) => `${accountId ?? ""}:${projectId}:`;

function put(row: string, now: Partial<Under>) {
  const next = { ...NOTHING, ...now };
  const all = new Map(under);
  if (next.work || next.trouble || next.stop) all.set(row, next);
  else all.delete(row);
  under = all;
  listeners.forEach((tell) => tell());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

function begin(row: string, work: Work, job: () => Promise<Partial<Under>>) {
  if (under.get(row)?.work) return;
  put(row, { work });
  void job().then((end) => put(row, end));
}
/** Gives the picture that `work` brought to the page. What is under way after that. */
function hand(row: string, work: Work, made: PictureChoice): Partial<Under> {
  const taker = takers.get(row);
  if (!taker?.isThere()) {
    // The page is gone: an order stays open, and brings the same picture when somebody comes back for it.
    takers.delete(row);
    return NOTHING;
  }
  if (!taker.take(made)) return { work, made };
  if (made.kind === "ai") endOrder(row);
  else setAside(row, true);
  return NOTHING;
}
/** Pictures that wait for the clip are given once more. */
function giveAgain() {
  for (const [row, { work, made }] of under) {
    if (!work || !made) continue;
    const now = hand(row, work, made);
    if (!now.made) put(row, now);
  }
}

const chooseStock = (row: string, picture: StockPicture, keyword: string) => begin(row, { kind: "stock", id: picture.id }, async () => {
  const { status, body } = await ask("select", { videoUrl: picture.videoUrl, provider: picture.provider, keyword });
  if (status === 200 && typeof body?.src === "string") {
    const file = { src: body.src, clipDuration: seconds(body.clipDuration, 0) };
    fetched.set(fetchedKey(row, picture.id), file);
    return hand(row, { kind: "stock", id: picture.id }, { kind: "stock", keyword, ...file });
  }
  if (body?.error === "rate_limited") return { trouble: { words: CHANGED_OFTEN } };
  return { trouble: { words: customerApiErrorMessage(body, NO_ANSWER), again: () => chooseStock(row, picture, keyword) } };
});

const sendFile = (row: string, file: File) => begin(row, { kind: "file" }, async () => {
  const most = MOST_MB[file.name.split(".").pop()?.toLowerCase() as keyof typeof MOST_MB];
  if (!most) return { trouble: { words: NOT_A_PICTURE } };
  if (file.size > most * 1024 * 1024) return { trouble: { words: TOO_BIG } };
  const form = new FormData();
  form.append("file", file);
  const { status, body } = await ask("upload", form);
  if (status === 200 && typeof body?.src === "string") {
    return hand(row, { kind: "file" }, { kind: "upload", src: body.src, clipDuration: seconds(body.clipDuration, 0), stillImage: body.stillImage === true });
  }
  if (body?.error === "plan_required") return { trouble: FILE_IN_PLAN };
  if (status === 413) return { trouble: { words: TOO_BIG } };
  return { trouble: { words: customerApiErrorMessage(body, NO_ANSWER), again: () => sendFile(row, file) } };
});

type Wanted = { baseJobId: string; windowIndex: number; durationSec: number };
/** Only after "สร้างเลย". An order that has no answer yet goes out again as it was, whatever has changed since. */
const makePicture = (row: string, wanted: Wanted) => begin(row, { kind: "ai" }, async () => {
  const { requestId, videoJobId } = openOrder(row) ?? writeOrder(row, wanted.baseJobId);
  setAside(row, false);
  const { status, body } = await ask("generate", { requestId, videoJobId, sceneIndex: wanted.windowIndex, durationSec: wanted.durationSec });

  if (status === 200 && typeof body?.src === "string" && typeof body.imageJobId === "string") {
    const { src, imageJobId } = body;
    const taker = takers.get(row);
    if (taker?.isThere()) taker.tellLeft({ balance: amount(body.balanceAfter), allowanceLeft: amount(body.allowanceRemaining) });
    return hand(row, { kind: "ai" }, { kind: "ai", src, imageJobId, clipDuration: seconds(body.clipDuration, wanted.durationSec) });
  }
  // Only a plain no of the studio ends an order. Signed out it does not look at the order at all, and an accident on its
  // side (it says no itself only with 503) may have come after the picture was paid for.
  if (typeof body?.error !== "string" || body.retrySameRequest === true || status === 401 || (status >= 500 && status !== 503)) {
    return { trouble: { words: customerApiErrorMessage(body, NO_ANSWER), again: () => makePicture(row, wanted) } };
  }
  endOrder(row);
  const words = customerApiErrorMessage(body, NO_ANSWER);
  if (body.error === "allowance_exhausted") return { stop: { kind: "allowance", words } };
  if (body.error === "insufficient_credits") return { stop: { kind: "credits", need: amount(body.need) ?? 0, balance: amount(body.balance) ?? 0 } };
  return { trouble: { words } };
});

// ── For the page ───────────────────────────────────────────────────────────

/** Where the clip is changed, after its session: whenever the page is drawn again, the clip may be able to take what waits. */
export function useGivePictures() {
  useEffect(giveAgain);
}

/** A picture that is on its way for a window. `waits`: it is there, and the clip has not taken it yet. */
export type PictureUnderWay = { kind: Work["kind"]; waits: boolean };

/** By `ClipWindow.index`. */
export function usePicturesUnderWay(accountId: string | null, projectId: string): ReadonlyMap<number, PictureUnderWay> {
  const all = useSyncExternalStore(subscribe, () => under, () => under);
  return useMemo(() => {
    const clip = clipKey(accountId, projectId);
    return new Map([...all].flatMap(([row, { work, made }]) =>
      work && row.startsWith(clip) ? [[Number(row.slice(clip.length)), { kind: work.kind, waits: made !== null }] as const] : []));
  }, [all, accountId, projectId]);
}

/** By `ClipWindow.index`: an AI picture was ordered, nothing is under way for it now, and neither it nor another one was put in since. */
export function useOrderedPictures(accountId: string | null, projectId: string, windows: readonly ClipWindow[]): ReadonlySet<number> {
  const all = useSyncExternalStore(subscribe, () => under, () => under);
  return useMemo(() => {
    const clip = clipKey(accountId, projectId);
    const isOrdered = ({ index }: ClipWindow) => {
      const order = all.get(`${clip}${index}`)?.work ? null : openOrder(`${clip}${index}`);
      return order !== null && !order.aside;
    };
    return new Set(accountId ? windows.filter(isOrdered).map(({ index }) => index) : []);
  }, [all, accountId, projectId, windows]);
}

// ── The search ─────────────────────────────────────────────────────────────

type Found = { words: string; pictures: StockPicture[] | null; trouble: Trouble | null };
const isPicture = (one: unknown): one is StockPicture => {
  const { id, provider, videoUrl } = (one ?? {}) as Partial<StockPicture>;
  return [id, provider, videoUrl].every((text) => typeof text === "string" && text !== "");
};
const searchWords = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MOST_LETTERS);

/** `panel`: the picker on the page. */
export function useRowPicture(props: PicturePickerProps, panel: RefObject<HTMLElement | null>) {
  const { accountId, projectId, baseJobId, row, window: span } = props;
  const key = `${clipKey(accountId, projectId)}${span.index}`;
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const { work, trouble, stop } = useSyncExternalStore(subscribe, () => under.get(key) ?? NOTHING);

  const wanted: Wanted = { baseJobId, windowIndex: span.baseIndex ?? span.index, durationSec: (span.endMs - span.startMs) / 1_000 };
  const order = useRef(wanted);
  useLayoutEffect(() => { order.current = wanted; });

  useLayoutEffect(() => {
    const page = panel.current?.closest("[data-clip-page]") ?? panel.current;
    const { pathname } = window.location;
    takers.set(key, {
      isThere: () => page?.isConnected === true && window.location.pathname === pathname,
      take: (choice) => latest.current.onChange(choice),
      tellLeft: (left) => latest.current.onAiPictureLeft(left),
    });
    // An order without an answer: the page was loaded again, or left, before it came.
    if (accountId && !under.has(key) && openOrder(key)) put(key, { trouble: { ...ORDERED, again: () => makePicture(key, order.current) } });
    return () => {
      if (under.get(key)?.work) return;
      takers.delete(key);
      put(key, NOTHING);
    };
  }, [accountId, key, panel]);

  // ── Finding ──

  const [first] = useState(() => searchWords(seedSearchKeyword(row.keyword)) || searchWords(row.text));
  const [found, setFound] = useState<Found>({ words: first, pictures: null, trouble: null });
  const asked = useRef<AbortController | null>(null);
  const load = useCallback(async (words: string, again: () => void) => {
    asked.current?.abort();
    const turn = asked.current = new AbortController();
    const { brollRegionPreference, stockMood } = latest.current.search;
    const { status, body } = await ask("search", { keyword: words, brollRegionPreference, ...(stockMood ? { stockMood } : {}) }, turn.signal);
    if (turn.signal.aborted) return;
    if (status === 200 && Array.isArray(body?.candidates)) {
      const pictures = body.candidates.filter(isPicture);
      return setFound({ words, pictures, trouble: pictures.length ? null : { words: NO_PICTURE } });
    }
    const often = body?.error === "managed_stock_rate_limited";
    setFound({ words, pictures: [], trouble: { words: often ? SEARCHED_OFTEN : customerApiErrorMessage(body, NO_ANSWER), again } });
  }, []);
  const find = useCallback(function look(text: string) {
    const words = searchWords(text);
    if (!words) return;
    setFound({ words, pictures: null, trouble: null });
    void load(words, () => look(words));
  }, [load]);
  useEffect(() => {
    if (first) void load(first, () => find(first));
    return () => asked.current?.abort();
  }, [first, find, load]);

  return {
    /** Null while they are looked for. A row without any words has nothing to look for. */
    pictures: found.words ? found.pictures : [],
    noPictures: found.trouble,
    find,
    work, trouble, stop,
    /** The stock picture that is in the row. */
    chosen: span.edit?.kind === "stock"
      ? found.pictures?.find(({ id }) => { const file = fetched.get(fetchedKey(key, id)); return file && file.src === span.edit?.src; })?.id ?? null
      : null,
    choose: (picture: StockPicture) => {
      const file = fetched.get(fetchedKey(key, picture.id));
      if (!file) return chooseStock(key, picture, found.words);
      if (!work) put(key, hand(key, { kind: "stock", id: picture.id }, { kind: "stock", keyword: found.words, ...file }));
    },
    original: () => {
      if (!work) put(key, hand(key, { kind: "stock", id: FIRST }, { kind: "original" }));
    },
    ownFile: (file: File) => sendFile(key, file),
    noOwnFile: () => { if (!work) put(key, { trouble: FILE_IN_PLAN }); },
    /** The question was answered with "สร้างเลย", now or for the order that is still open. */
    make: () => makePicture(key, wanted),
    /** An order is open: it has been asked for and agreed to already. */
    isOrdered: () => openOrder(key) !== null,
    clear: () => { if (!work) put(key, NOTHING); },
  };
}
