"use client";

/**
 * Another picture for one row: found in the stock library, a file of the person, or a new one made by AI.
 *
 * An AI picture spends credits, so its order is written down before the server is asked (`ai-picture-orders.ts`). A second
 * press, a reload or a lost answer sends the same order again, and the server gives the picture it was paid for instead of
 * a second one. It ends when the server has the picture in the clip.
 *
 * What is under way belongs to its window and not to the picker or to a number: closed and opened again it is still there,
 * and it goes along when the windows get other numbers (`picture-home.ts`). When the clip cannot take a picture at that
 * moment, because others are being put in, it stays under way until it can. When its window is gone, nobody else gets it:
 * the page offers it (`useLostPictures`).
 */
import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  adoptOldAiOrders, aiOrderTarget, aiPictureFits, aiPicturePlaced, aiOrders, changeAiOrder, clipOf, endAiOrder, followAiOrders, forgetPlaced, openAiOrder, putAiOrder, requestOf,
  type AiPictureOrder,
} from "@/lib/ai-picture-orders";
import { createHomeKeeper, findHome, homeOf, type PictureHome, type PictureLayout } from "@/lib/picture-home";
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

// ── The page of a clip ─────────────────────────────────────────────────────

type StockFile = { src: string; clipDuration: number };
type Page = {
  projectId: string; accountId: string | null;
  layout: PictureLayout;
  pathname: string | null;
  /** False: not now. */
  take: (index: number, choice: PictureChoice) => boolean;
  tellLeft: (left: Left) => void;
  /** The files stock pictures became for a window: they are not fetched twice, and are marked again when the picker opens. */
  fetched: { home: PictureHome; id: string; file: StockFile }[];
};
const pages = new Map<string, Page>();
const isThere = (page: Page) => pages.get(page.projectId) === page && window.location.pathname === page.pathname;
const clipOfPage = ({ accountId, projectId }: Page) => clipOf(accountId, projectId);
const windowAt = ({ layout }: Page, index: number) => layout.windows.find((window) => window.index === index);

// ── What is under way, for every window ────────────────────────────────────

type Under = {
  /** One at a time: a second press does nothing more. */
  work: Work | null;
  /** It is there, and the clip could not take it yet. `work` stands until it has. */
  made: PictureChoice | null;
  /** `made` came when its window was gone. */
  lost?: true;
  trouble: Trouble | null;
  /** The server did not make the AI picture: there is not enough left. */
  stop: AiPictureStop | null;
};
type Going = Under & { id: number; page: Page; home: PictureHome };
const NOTHING: Under = { work: null, made: null, trouble: null, stop: null };
/** Another list with every change. */
let under: readonly Going[] = [];
let ids = 0;
const listeners = new Set<() => void>();
const NONE: readonly Going[] = [];

const tell = () => listeners.forEach((listener) => listener());
const placeOf = ({ page, home }: Pick<Going, "page" | "home">) => findHome(page.layout, home);
const goingAt = (page: Page | undefined, index: number) => page && under.find((one) => one.page === page && !one.lost && placeOf(one) === index);

/** Says what is under way for this one now. Nothing: it is over. */
function put(id: number, now: Partial<Under>) {
  const next = { ...NOTHING, ...now };
  under = under.flatMap((one) => (one.id !== id ? [one] : next.work || next.trouble || next.stop || next.lost ? [{ ...next, id, page: one.page, home: one.home }] : []));
  tell();
}
/** Of a window, instead of what it said before. */
function putAt(page: Page, index: number, now: Partial<Under>) {
  const window = windowAt(page, index);
  if (!window) return null;
  const id = goingAt(page, index)?.id ?? (ids += 1);
  if (!under.some((one) => one.id === id)) under = [...under, { ...NOTHING, id, page, home: homeOf(page.layout.jobId, window) }];
  put(id, now);
  return id;
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

function begin(page: Page, index: number, work: Work, job: (id: number) => Promise<Partial<Under>>) {
  if (goingAt(page, index)?.work) return;
  const id = putAt(page, index, { work });
  if (id !== null) void job(id).then((end) => put(id, end));
}
/** Where it belongs by now. Undefined: the page was left. */
const whereIs = (id: number) => {
  const going = under.find((one) => one.id === id);
  return going && isThere(going.page) ? placeOf(going) : undefined;
};
/** The picture is in the clip of this page. An order for the window is open all the same, and the row speaks of it no more. */
function isIn(page: Page, index: number, made: PictureChoice) {
  const clip = clipOfPage(page);
  if (made.kind === "ai") return aiPicturePlaced(made.imageJobId);
  for (const { requestId, home, aside } of aiOrders(clip)) if (!aside && findHome(page.layout, home) === index) changeAiOrder(clip, requestId, { aside: true });
}
function fitsRow(page: Page, made: PictureChoice, index: number) {
  if (made.kind !== "ai") return windowAt(page, index) !== undefined;
  const order = aiOrders(clipOfPage(page)).find((one) => one.made?.imageJobId === made.imageJobId);
  return !!order && aiPictureFits(order, page.layout, index);
}
/** Gives the picture that `work` brought to the page. What is under way after that. */
function hand(id: number, work: Work, made: PictureChoice): Partial<Under> {
  const index = whereIs(id);
  // The page is gone: an order stays open, and brings the same picture when somebody comes back for it.
  if (index === undefined) return NOTHING;
  const { page } = under.find((one) => one.id === id)!;
  if (index === null || !fitsRow(page, made, index)) return { made, lost: true };
  if (!page.take(index, made)) return { work, made };
  isIn(page, index, made);
  return NOTHING;
}
/** Pictures that wait for the clip are given once more. */
function giveAgain() {
  for (const { id, work, made } of under) {
    if (!work || !made) continue;
    const now = hand(id, work, made);
    if (!now.work) put(id, now);
  }
}
/** The same once more, wherever the window is by now. */
const once = (id: number, run: (index: number) => void) => () => {
  const index = whereIs(id);
  if (typeof index === "number") run(index);
};

const chooseStock = (page: Page, index: number, picture: StockPicture, keyword: string) => begin(page, index, { kind: "stock", id: picture.id }, async (id) => {
  const { status, body } = await ask("select", { videoUrl: picture.videoUrl, provider: picture.provider, keyword });
  if (status === 200 && typeof body?.src === "string") {
    const file = { src: body.src, clipDuration: seconds(body.clipDuration, 0) };
    const home = under.find((one) => one.id === id)?.home;
    if (home) page.fetched.push({ home, id: picture.id, file });
    return hand(id, { kind: "stock", id: picture.id }, { kind: "stock", keyword, ...file });
  }
  if (body?.error === "rate_limited") return { trouble: { words: CHANGED_OFTEN } };
  return { trouble: { words: customerApiErrorMessage(body, NO_ANSWER), again: once(id, (at) => chooseStock(page, at, picture, keyword)) } };
});

const sendFile = (page: Page, index: number, file: File) => begin(page, index, { kind: "file" }, async (id) => {
  const most = MOST_MB[file.name.split(".").pop()?.toLowerCase() as keyof typeof MOST_MB];
  if (!most) return { trouble: { words: NOT_A_PICTURE } };
  if (file.size > most * 1024 * 1024) return { trouble: { words: TOO_BIG } };
  const form = new FormData();
  form.append("file", file);
  const { status, body } = await ask("upload", form);
  if (status === 200 && typeof body?.src === "string") {
    return hand(id, { kind: "file" }, { kind: "upload", src: body.src, clipDuration: seconds(body.clipDuration, 0), stillImage: body.stillImage === true });
  }
  if (body?.error === "plan_required") return { trouble: FILE_IN_PLAN };
  if (status === 413) return { trouble: { words: TOO_BIG } };
  return { trouble: { words: customerApiErrorMessage(body, NO_ANSWER), again: once(id, (at) => sendFile(page, at, file)) } };
});

const newOrder = ({ layout }: Page, window: ClipWindow | PictureLayout["windows"][number]): AiPictureOrder => ({
  requestId: crypto.randomUUID(), videoJobId: layout.jobId, sceneIndex: window.baseIndex ?? window.index, durationSec: (window.endMs - window.startMs) / 1_000,
  at: Date.now(), home: homeOf(layout.jobId, window), origin: window.originalIndex ?? window.index,
});
/** Only after "สร้างเลย". An order that has no answer yet goes out again as it was, whatever has changed since. */
const makePicture = (page: Page, index: number, retry?: string) => begin(page, index, { kind: "ai" }, async (id) => {
  const clip = clipOfPage(page);
  const window = windowAt(page, index)!;
  const open = openAiOrder(clip, page.layout, index);
  // An offer or retry can outlive the row. Never turn it into a new order.
  if (retry && open?.requestId !== retry) return NOTHING;
  const order: AiPictureOrder = open ? { ...open, home: homeOf(page.layout.jobId, window), aside: false } : newOrder(page, window);
  putAiOrder(clip, order);
  const { requestId, durationSec } = order;
  const { status, body } = await ask("generate", requestOf(order));

  if (status === 200 && typeof body?.src === "string" && typeof body.imageJobId === "string") {
    const made = { src: body.src, imageJobId: body.imageJobId, clipDuration: seconds(body.clipDuration, durationSec) };
    changeAiOrder(clip, requestId, { made });
    if (isThere(page)) page.tellLeft({ balance: amount(body.balanceAfter), allowanceLeft: amount(body.allowanceRemaining) });
    return hand(id, { kind: "ai" }, { kind: "ai", ...made });
  }
  // Only a plain no of the studio ends an order. Signed out it does not look at the order at all, and an accident on its
  // side (it says no itself only with 503) may have come after the picture was paid for.
  if (typeof body?.error !== "string" || body.retrySameRequest === true || status === 401 || (status >= 500 && status !== 503)) {
    return { trouble: { words: customerApiErrorMessage(body, NO_ANSWER), again: once(id, (at) => makePicture(page, at, requestId)) } };
  }
  endAiOrder(clip, requestId);
  const words = customerApiErrorMessage(body, NO_ANSWER);
  if (body.error === "allowance_exhausted") return { stop: { kind: "allowance", words } };
  if (body.error === "insufficient_credits") return { stop: { kind: "credits", need: amount(body.need) ?? 0, balance: amount(body.balance) ?? 0 } };
  return { trouble: { words } };
});

// ── For the page ───────────────────────────────────────────────────────────

/** Where the clip is changed, after its session: whenever the page is drawn again, the windows may have other numbers, and
 *  the clip may be able to take what waits. */
export function useGivePictures(given: {
  accountId: string | null; projectId: string; baseJobId: string | null; windows: readonly ClipWindow[];
  /** False: not now. */
  setPicture: (index: number, choice: PictureChoice) => boolean;
  setAiPictureLeft: (left: Left) => void;
}) {
  const { projectId } = given;
  const [keeper] = useState(createHomeKeeper);
  const own = useRef<Page>({
    projectId, accountId: null, layout: { jobId: "", windows: [] }, pathname: null, take: () => false, tellLeft: () => {}, fetched: [],
  });
  const moved = useRef(false);
  // Before anything else of the page looks: nothing may be drawn from here.
  useInsertionEffect(() => {
    const page = own.current;
    const { accountId, baseJobId, windows, setPicture, setAiPictureLeft } = given;
    const isNew = page.accountId !== accountId || !page.layout.windows.length;
    Object.assign(page, { projectId, accountId, take: setPicture, tellLeft: setAiPictureLeft });
    if (baseJobId === null || !windows.length) return;
    const layout = { jobId: baseJobId, windows };
    // Nobody splits or joins a picture on this page: such a change always came from elsewhere.
    const step = keeper.follow(layout, false);
    page.layout = layout;
    const clip = clipOfPage(page);
    if (accountId && (isNew || step)) adoptOldAiOrders(accountId, projectId, layout);
    if (step) {
      under = under.map((one) => (one.page === page ? { ...one, home: step(one.home) } : one));
      page.fetched = page.fetched.map((one) => ({ ...one, home: step(one.home) }));
      followAiOrders(clip, step);
    }
    if (step || isNew) moved.current = true;
  });
  useInsertionEffect(() => {
    own.current.pathname = window.location.pathname;
    pages.set(projectId, own.current);
  }, [projectId]);
  useLayoutEffect(() => {
    if (moved.current) { moved.current = false; under = [...under]; tell(); }
  });
  useLayoutEffect(() => {
    const page = own.current;
    return () => {
      if (pages.get(page.projectId) === page) pages.delete(page.projectId);
      under = under.filter((one) => one.page !== page);
      forgetPlaced(clipOfPage(page));
      tell();
    };
  }, []);
  useEffect(giveAgain);
}

const useUnder = () => useSyncExternalStore(subscribe, () => under, () => NONE);

/** A picture that is on its way for a window. `waits`: it is there, and the clip has not taken it yet. */
export type PictureUnderWay = { kind: Work["kind"]; waits: boolean };

/** By `ClipWindow.index`. */
export function usePicturesUnderWay(projectId: string): ReadonlyMap<number, PictureUnderWay> {
  const all = useUnder();
  return useMemo(() => new Map(all.flatMap((one) => {
    const index = one.work && one.page === pages.get(projectId) ? placeOf(one) : null;
    return index === null ? [] : [[index, { kind: one.work!.kind, waits: one.made !== null }] as const];
  })), [all, projectId]);
}

/** By `ClipWindow.index`: an AI picture was ordered, nothing is under way for it now, and neither it nor another one was put in since. */
export function useOrderedPictures(accountId: string | null, projectId: string, windows: readonly ClipWindow[]): ReadonlySet<number> {
  const all = useUnder();
  return useMemo(() => {
    const page = pages.get(projectId);
    if (!accountId || !page) return new Set<number>();
    const offered = new Set(all.flatMap(({ lost, made }) => (lost && made?.kind === "ai" ? [made.imageJobId] : [])));
    return new Set(windows.flatMap(({ index }) => {
      if (all.some((one) => one.page === page && one.work && placeOf(one) === index)) return [];
      const order = openAiOrder(clipOf(accountId, projectId), page.layout, index);
      return order && !order.aside && !(order.made && offered.has(order.made.imageJobId)) ? [index] : [];
    }));
  }, [all, accountId, projectId, windows]);
}

/** Pictures that came when their window was gone. */
export function useLostPictures(projectId: string) {
  const all = useUnder();
  return all.filter(({ page, lost, made }) => {
    if (!lost || !made || page !== pages.get(projectId)) return false;
    if (made.kind !== "ai") return true;
    const order = aiOrders(clipOfPage(page)).find((one) => one.made?.imageJobId === made.imageJobId);
    return order && aiOrderTarget(order, page.layout) !== null;
  }).map(({ id, page, made }) => ({
    id,
    /** The picture may go into this window: an AI picture only into the one it was made for. */
    fits: (index: number) => fitsRow(page, made!, index),
    putInto: (index: number) => {
      if (!isThere(page) || !fitsRow(page, made!, index) || !page.take(index, made!)) return;
      isIn(page, index, made!);
      put(id, NOTHING);
    },
    /** An AI picture is paid for: its order stays, and the picker of its window has it. */
    drop: () => put(id, NOTHING),
  }));
}

// ── The search ─────────────────────────────────────────────────────────────

type Found = { words: string; pictures: StockPicture[] | null; trouble: Trouble | null };
const isPicture = (one: unknown): one is StockPicture => {
  const { id, provider, videoUrl } = (one ?? {}) as Partial<StockPicture>;
  return [id, provider, videoUrl].every((text) => typeof text === "string" && text !== "");
};
const searchWords = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MOST_LETTERS);

export function useRowPicture(props: PicturePickerProps) {
  const { accountId, projectId, row, window: span } = props;
  const { index } = span;
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; });
  const all = useUnder();
  const going = all.find((one) => one.page === pages.get(projectId) && !one.lost && placeOf(one) === index);
  const { work, trouble, stop } = going ?? NOTHING;
  const page = () => pages.get(projectId)!;
  const isOrdered = () => openAiOrder(clipOf(accountId, projectId), page().layout, index) !== null;

  useLayoutEffect(() => {
    const here = pages.get(projectId);
    if (!here) return;
    // An order without an answer: the page was loaded again, or left, before it came.
    const order = accountId && !goingAt(here, index) && openAiOrder(clipOf(accountId, projectId), here.layout, index);
    if (order) {
      const id = putAt(here, index, { trouble: ORDERED });
      if (id !== null) put(id, { trouble: { ...ORDERED, again: once(id, (at) => makePicture(here, at, order.requestId)) } });
    }
    return () => {
      const last = goingAt(here, index);
      if (last && !last.work) put(last.id, NOTHING);
    };
  }, [accountId, index, projectId]);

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

  const fileOf = (id: string) => {
    const here = pages.get(projectId);
    return here?.fetched.findLast((one) => one.id === id && findHome(here.layout, one.home) === index)?.file;
  };
  /** Nobody is asked for it: it is there. */
  const give = (kind: Work, choice: PictureChoice) => {
    if (work) return;
    const id = putAt(page(), index, { work: kind });
    if (id !== null) put(id, hand(id, kind, choice));
  };

  return {
    /** Null while they are looked for. A row without any words has nothing to look for. */
    pictures: found.words ? found.pictures : [],
    noPictures: found.trouble,
    find,
    work, trouble, stop,
    /** The stock picture that is in the row. */
    chosen: span.edit?.kind === "stock"
      ? found.pictures?.find(({ id }) => { const file = fileOf(id); return file && file.src === span.edit?.src; })?.id ?? null
      : null,
    choose: (picture: StockPicture) => {
      const file = fileOf(picture.id);
      if (!file) return chooseStock(page(), index, picture, found.words);
      give({ kind: "stock", id: picture.id }, { kind: "stock", keyword: found.words, ...file });
    },
    original: () => give({ kind: "stock", id: FIRST }, { kind: "original" }),
    ownFile: (file: File) => sendFile(page(), index, file),
    noOwnFile: () => { if (!work) putAt(page(), index, { trouble: FILE_IN_PLAN }); },
    /** The question was answered with "สร้างเลย", now or for the order that is still open. */
    make: () => makePicture(page(), index),
    /** An order is open: it has been asked for and agreed to already. */
    isOrdered,
    clear: () => { if (!work) putAt(page(), index, NOTHING); },
  };
}
