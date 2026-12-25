"use client";

/**
 * "คลิปของฉัน" in the new look: the drying line of a print shop. Every clip is a print on the line. Two pegs hold it,
 * one peg when it goes tomorrow.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { createFonts } from "@/components/create/create-font";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { useClipsMayPlay, useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import { trackClipDownload } from "@/lib/clip-download-telemetry";
import { buildHeroSocialHandoffUrl, buildSocialPostCaptionPack, HERO_AI_SOCIAL_SCHEDULER_URL } from "@/lib/social-post-handoff";
import { useVideoPlaybackTelemetry } from "@/lib/use-video-playback-telemetry";
import { cn } from "@/lib/utils";
import { Art } from "./art";
import { canDelete, canRename, canSchedule, ClipPrint, isPhone, OwnIcon, playableClip, unbroken, type CardActions, type CardState } from "./clip-card";
import { fileName, goingSoon, KIND_LABEL, KINDS, shownCards, type ClipCard, type ClipFilter } from "./clip-list";
import "./clips.css";
import { useClipList } from "./use-clip-list";

/** More clips than this hang in one large grid. */
const LONG_LIST = 7;
const SEARCH_FROM = 13;
/** So many at first, and so many more with each press. */
const PAGE = 24;
const FALL_MS = 520;

const cardNode = (wall: HTMLElement | null, key: string) =>
  [...wall?.querySelectorAll<HTMLElement>("[data-key]") ?? []].find((node) => node.dataset.key === key);

function schedule(card: ClipCard) {
  const post = { videoUrl: card.file, title: card.title || card.name, headline: card.headline, script: card.script };
  const url = buildHeroSocialHandoffUrl(post);
  void navigator.clipboard?.writeText(buildSocialPostCaptionPack(post).captionText).catch(() => {});
  toast.success(url !== HERO_AI_SOCIAL_SCHEDULER_URL
    ? "ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"
    : "คัดลอกแคปชันแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์ Hero AI");
  window.open(url, "_blank", "noopener,noreferrer");
}

// ── The line ───────────────────────────────────────────────────────────────

function Rope({ from = "0px", nail }: { from?: string; nail?: boolean }) {
  return (
    <>
      <svg className="mc-rope" style={{ "--l": from } as CSSProperties} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0Q38 190 100 10" /></svg>
      {nail && <span className="mc-nail" />}
    </>
  );
}
function Row({ n, from, nail, children }: { n: number; from?: string | null; nail?: boolean; children: ReactNode }) {
  return <div className="mc-row" style={{ "--n": n } as CSSProperties}>{from !== null && <Rope from={from} nail={nail} />}{children}</div>;
}

/** Each print hangs where the line is at that place; the names and the tools of one row stand on one line. */
function hang(wall: HTMLElement) {
  for (const row of wall.querySelectorAll<HTMLElement>(".mc-row")) {
    const rope = row.querySelector<SVGElement>(":scope > .mc-rope") ?? row.closest(".mc-top")?.querySelector<SVGElement>(":scope > .mc-rope");
    if (!rope) continue;
    const line = rope.getBoundingClientRect();
    const items = [...row.querySelectorAll<HTMLElement>(":scope > .mc-it")];
    for (const item of items) {
      const width = item.querySelector<HTMLElement>(".mc-clip")?.offsetWidth ?? item.offsetWidth;
      const x = (item.getBoundingClientRect().left + width / 2 - line.left) / line.width;
      const t = (-.76 + Math.sqrt(.5776 + .96 * x)) / .48;
      const y = 2 * t * (1 - t) * 1.9 + t * t * .1;
      item.style.setProperty("--sag", `${Math.max(0, y * line.height).toFixed(1)}px`);
      item.style.setProperty("--ms", `${line.height.toFixed(1)}px`);
      item.style.setProperty("--al", "0px");
      item.style.setProperty("--ad", "0px");
    }
    const nameTop = (item: HTMLElement) => item.querySelector(".mc-nm")?.getBoundingClientRect().top ?? 0;
    const toolsTop = (item: HTMLElement) => item.querySelector(".mc-rail")?.getBoundingClientRect().top ?? 0;
    const lines: { y: number; items: HTMLElement[] }[] = [];
    for (const item of items) {
      if (item.classList.contains("big") || !item.querySelector(".mc-dt")) continue;
      const y = nameTop(item);
      const same = lines.find((one) => Math.abs(one.y - y) < 30);
      if (same) same.items.push(item);
      else lines.push({ y, items: [item] });
    }
    for (const { items: same } of lines) {
      for (const [name, top] of [["--al", nameTop], ["--ad", toolsTop]] as const) {
        const tops = same.map(top);
        const low = Math.max(...tops);
        same.forEach((item, index) => item.style.setProperty(name, `${(tops[index] ? low - tops[index] : 0).toFixed(1)}px`));
      }
    }
  }
}

// ── Parts ──────────────────────────────────────────────────────────────────

function Waiting({ phone }: { phone: boolean }) {
  const blank = (index: number, big = false) => (
    <div key={index} className={cn("mc-it blank", big && "big")} style={{ "--d": `${-index * .4}s` } as CSSProperties}>
      <div className="mc-hang"><Art name="peg" className="mc-peg p1" /><Art name="peg" className="mc-peg p2" /><div className="mc-clip" /></div>
      <div className="mc-inf"><i className="mc-bar" /></div>
    </div>
  );
  if (phone) return <><div className="mc-top"><Row n={1}>{blank(0, true)}</Row></div><Row n={2}>{blank(1)}{blank(2)}</Row></>;
  return (
    <div className="mc-top">
      <Rope nail />
      <Row n={1} from={null}>{blank(0, true)}</Row>
      <div className="mc-two"><Row n={3} from={null}>{[1, 2, 3].map((index) => blank(index))}</Row><Row n={3} from="-90px">{[4, 5, 6].map((index) => blank(index))}</Row></div>
    </div>
  );
}

function FreePaper({ children, cat }: { children: ReactNode; cat?: boolean }) {
  return (
    <div className="mc-sheet">
      <Art name="peg" className="mc-peg p1" /><Art name="peg" className="mc-peg p2" />
      {cat && <Art name="peek" className="mc-peek" />}
      <div className="mc-paper">{children}</div>
      {cat && <Art name="paws" className="mc-paws" />}
    </div>
  );
}

function NotLoaded({ onAgain }: { onAgain: () => void }) {
  return (
    <div className="mc-err" role="alert">
      <div className="mc-basket" aria-hidden="true">
        {["chaophraya", "unboxing"].map((tile, index) => (
          // eslint-disable-next-line @next/next/no-img-element -- a small picture of our own
          <div key={tile} className={`mc-clip c${index + 1}`}><img src={`/create/${tile}/small.jpg`} alt="" /></div>
        ))}
        <Art name="peek" className="mc-peek" /><Art name="basket" className="mc-front" /><Art name="paws" className="mc-paws" />
      </div>
      <div>
        <h2>โหลดรายการคลิปไม่ได้</h2>
        <p>คลิปของคุณไม่ได้หายไปไหน</p>
        <GoButton icon="again" onClick={onAgain}>ลองอีกครั้ง</GoButton>
      </div>
    </div>
  );
}

/** The clip in full, for one that has no page of its own. */
function Player({ card, opener, onClose }: { card: ClipCard; opener: HTMLElement | null; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const url = playableClip(card);
  useVideoPlaybackTelemetry(video, { enabled: Boolean(url), page: "gallery", videoUrl: url, videoId: card.videoId, sourceKind: "gallery_modal" });
  return (
    <Sheet title="ดูคลิป" opener={opener} onClose={onClose}>
      <div className="mc-player">
        <video ref={video} data-first src={url ?? undefined} poster={card.thumbnail ?? undefined} controls autoPlay playsInline />
        <p>{unbroken(card.name)}</p>
        {card.file && (
          <a className="pk-b2" href={card.file} download={fileName(card)} rel="noreferrer" onClick={() => trackClipDownload({ surface: isPhone() ? "gallery_mobile" : "gallery_desktop", kind: "clip", videoId: card.videoId ?? undefined })}>
            <KitIcon name="down" />ดาวน์โหลด
          </a>
        )}
      </div>
    </Sheet>
  );
}

type Menu = { card: ClipCard; opener: HTMLElement; left: number; top: number };
const MENU_WIDTH = 236;
const ITEM_HEIGHT = 46;

function MoreMenu({ menu: { card, left, top }, onPick, onClose }: { menu: Menu; onPick: (what: "rename" | "schedule" | "ask") => void; onClose: (back: boolean) => void }) {
  const node = useRef<HTMLDivElement>(null);
  useEffect(() => {
    node.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const beside = (event: PointerEvent) => { if (!node.current?.contains(event.target as Node)) onClose(false); };
    document.addEventListener("pointerdown", beside);
    return () => document.removeEventListener("pointerdown", beside);
  }, [onClose]);
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose(true);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const items = [...node.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? []];
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  };
  return (
    <>
      <div className="mc-shade" />
      <div ref={node} className="mc-menu" role="menu" aria-label={`เพิ่มเติม ${card.name}`} style={{ left, top }} onKeyDown={keys}>
        <p role="presentation">{unbroken(card.name)}</p>
        {canRename(card) && <button type="button" role="menuitem" onClick={() => onPick("rename")}><KitIcon name="pen" />เปลี่ยนชื่อ</button>}
        {canSchedule(card) && <button type="button" role="menuitem" onClick={() => onPick("schedule")}><KitIcon name="cal" />ตั้งเวลาโพสต์</button>}
        {canDelete(card) && <button type="button" role="menuitem" onClick={() => onPick("ask")}><OwnIcon name="bin" />ลบ</button>}
      </div>
    </>
  );
}

// ── The page ───────────────────────────────────────────────────────────────

export default function ClipsPage() {
  const router = useRouter();
  const { cards, failed, trialOver, load, rename, remove, forget, again } = useClipList();
  const phone = useMedia("(max-width: 760px)");
  const narrow = useMedia("(max-width: 1120px)");
  const mayPlay = useClipsMayPlay();
  const [filter, setFilter] = useState<ClipFilter>("all");
  const [search, setSearch] = useState("");
  const [oldestFirst, setOldestFirst] = useState(false);
  const [most, setMost] = useState(PAGE);
  const [states, setStates] = useState<Record<string, CardState>>({});
  const [menu, setMenu] = useState<Menu | null>(null);
  const [player, setPlayer] = useState<{ card: ClipCard; opener: HTMLElement } | null>(null);
  const [said, setSaid] = useState("");
  const [middle, setMiddle] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const wall = useRef<HTMLElement>(null);
  const list = cards ?? [];

  // The words about the last day are those of today, also on a page that stays open over midnight.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const setState = useCallback((card: ClipCard, state: CardState) => setStates((all) => ({ ...all, [card.key]: state })), []);
  /** Back to the button that opened the menu, after the field or the question that took its place is gone. */
  const backToMore = useCallback((key: string) => {
    requestAnimationFrame(() => cardNode(wall.current, key)?.querySelector<HTMLElement>("[data-more]")?.focus({ preventScroll: true }));
  }, []);

  const actions: CardActions = {
    play: (card, opener) => setPlayer({ card, opener }),
    more: (card, opener) => {
      const frame = root.current!.getBoundingClientRect();
      const at = opener.getBoundingClientRect();
      const height = 70 + ITEM_HEIGHT * [canRename(card), canSchedule(card), canDelete(card)].filter(Boolean).length;
      const left = at.left + MENU_WIDTH > window.innerWidth - 20 ? at.right - MENU_WIDTH : at.left;
      const under = at.bottom + 4;
      const top = under + height > window.innerHeight - 10 ? Math.max(10, at.top - height - 6) : under;
      setMenu({ card, opener, left: Math.max(12, left) - frame.left, top: top - frame.top });
    },
    rename: (card, name) => {
      setState(card, null);
      backToMore(card.key);
      if (!name.trim()) return;
      void rename(card, name).then((wrong) => { if (wrong) toast.error(wrong); });
    },
    leave: (card) => {
      setState(card, null);
      backToMore(card.key);
    },
    remove: (card) => {
      setState(card, "deleting");
      void remove(card).then((gone) => {
        if (!gone) {
          setState(card, "ask");
          return;
        }
        setState(card, "gone");
        setSaid(`ลบแล้ว ${card.name}`);
        window.setTimeout(() => {
          const prints = [...wall.current?.querySelectorAll<HTMLElement>("[data-key]") ?? []];
          const place = prints.findIndex((node) => node.dataset.key === card.key);
          const next = (prints[place + 1] ?? prints[place - 1])?.dataset.key;
          forget(card);
          setStates(({ [card.key]: _gone, ...others }) => others);
          if (next) backToMore(next);
        }, mayPlay ? FALL_MS : 0);
      });
    },
    again: (card) => {
      setState(card, "retrying");
      void again(card).then((way) => {
        if (way) router.push(way);
        else setSaid(`เริ่มทำใหม่แล้ว ${card.name}`);
        setState(card, null);
      });
    },
    took: (card) => setSaid(`เริ่มดาวน์โหลดแล้ว ${card.name}`),
  };
  const closeMenu = useCallback((back: boolean) => {
    if (back) menu?.opener.focus({ preventScroll: true });
    setMenu(null);
  }, [menu]);
  const pick = (what: "rename" | "schedule" | "ask") => {
    if (!menu) return;
    const { card, opener } = menu;
    setMenu(null);
    if (what !== "schedule") return setState(card, what);
    opener.focus({ preventScroll: true });
    schedule(card);
  };

  const searching = search.trim() !== "";
  // The last one of a kind is gone: the rest is shown, never an empty wall.
  const chosen = filter !== "all" && list.some((card) => card.kind === filter) ? filter : "all";
  const found = shownCards(list, chosen, search, oldestFirst);
  const shown = found.slice(0, most);
  const lead = searching || oldestFirst || !["all", "done", "making"].includes(chosen)
    ? null
    : shown.find((card) => card.kind === "done") ?? shown.find((card) => card.kind === "making") ?? null;
  const rest = shown.filter((card) => card !== lead);
  const long = list.length > LONG_LIST;
  const alone = list.length === 1;
  const soon = goingSoon(list, now);

  // On a phone the print nearest the middle of the screen moves.
  const findMiddle = useCallback(() => {
    const prints = [...wall.current?.querySelectorAll<HTMLElement>(".mc-it.done") ?? []];
    const centre = window.innerHeight / 2;
    let best: { key: string; off: number } | null = null;
    for (const print of prints) {
      const box = print.querySelector(".mc-clip")!.getBoundingClientRect();
      const off = Math.abs(box.top + box.height / 2 - centre);
      if (off < window.innerHeight * .55 && (!best || off < best.off - 24)) best = { key: print.dataset.key!, off };
    }
    setMiddle(best?.key ?? null);
  }, []);
  const shape = `${phone}|${narrow}|${cards === null}|${failed}|${shown.map((card) => `${card.key}${card.kind}${card.name}${states[card.key] ?? ""}`).join()}`;
  useEffect(() => {
    const node = view.current;
    if (!phone || !mayPlay || !node) return;
    let timer = window.setTimeout(findMiddle, 0);
    const moved = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(findMiddle, 120);
    };
    node.addEventListener("scroll", moved, { passive: true });
    return () => {
      window.clearTimeout(timer);
      node.removeEventListener("scroll", moved);
    };
  }, [phone, mayPlay, findMiddle, shape]);

  useLayoutEffect(() => {
    const node = wall.current;
    if (!node) return;
    let frame = 0;
    const soonHang = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => hang(node));
    };
    hang(node);
    const size = new ResizeObserver(soonHang);
    size.observe(node);
    // A line under a name comes later, with the answer about a clip.
    const words = new MutationObserver(soonHang);
    words.observe(node, { childList: true, characterData: true, subtree: true });
    let here = true;
    void document.fonts.ready.then(() => { if (here) soonHang(); });
    return () => {
      here = false;
      cancelAnimationFrame(frame);
      size.disconnect();
      words.disconnect();
    };
  }, [shape]);

  const place = new Map(shown.map((card, index) => [card.key, index]));
  const print = (card: ClipCard, big = false) => (
    <ClipPrint
      key={card.key} card={card} place={place.get(card.key) ?? 0} big={big} state={states[card.key] ?? null} now={now} actions={actions}
      plays={mayPlay && (phone ? middle === card.key : big)} hoverPlays={mayPlay && !phone}
    />
  );
  const rows = (some: ClipCard[], n: number) => Array.from({ length: Math.ceil(some.length / n) }, (_, row) => (
    <Row key={some[row * n].key} n={n} nail>{some.slice(row * n, (row + 1) * n).map((card) => print(card))}</Row>
  ));

  const wide = phone ? 2 : narrow ? 3 : 4;
  let prints: ReactNode;
  if (failed) prints = <NotLoaded onAgain={() => void load()} />;
  else if (!cards) prints = <Waiting phone={phone} />;
  else if (!list.length) prints = <Row n={1} nail><FreePaper cat>คลิปแรก<br />จะมาแขวนตรงนี้</FreePaper></Row>;
  else if (!found.length) prints = (
    <div className="mc-none"><b>ไม่พบคลิปชื่อนี้</b><button type="button" className="pk-lk" onClick={() => { setSearch(""); setFilter("all"); }}>ดูคลิปทั้งหมด</button></div>
  );
  else if (!lead) prints = rows(rest, wide);
  else if (phone || !rest.length) prints = (
    <>
      <div className="mc-top"><Row n={1} nail>{alone && !phone && <FreePaper>คลิปต่อไป<br />จะมาแขวนตรงนี้</FreePaper>}{print(lead, true)}</Row></div>
      {rows(rest, wide)}
    </>
  );
  else if (long) {
    const beside = narrow ? 1 : 2;
    prints = <><Row n={beside + 2} nail>{print(lead, true)}{rest.slice(0, beside).map((card) => print(card))}</Row>{rows(rest.slice(beside), wide)}</>;
  } else {
    const beside = narrow ? 2 : 3;
    prints = (
      <>
        <div className="mc-top">
          <Rope nail />
          <Row n={1} from={null}>{print(lead, true)}</Row>
          <div className="mc-two">
            <Row n={beside} from={null}>{rest.slice(0, beside).map((card) => print(card))}</Row>
            {rest.length > beside && <Row n={beside} from="-90px">{rest.slice(beside, beside * 2).map((card) => print(card))}</Row>}
          </div>
        </div>
        {rows(rest.slice(beside * 2), wide)}
      </>
    );
  }

  const listed = cards !== null && !failed && list.length > 0;
  const ended = trialOver && !failed;
  const counted = shownCards(list, "all", search);
  const choose = (next: ClipFilter) => {
    setFilter(next);
    setMost(PAGE);
    setSaid(`${next === "all" ? "ทั้งหมด" : KIND_LABEL[next]} ${shownCards(list, next, search).length} คลิป`);
    if (!phone) view.current?.scrollTo({ top: 0 });
  };
  const make = () => router.push("/dashboard");

  return (
    <div ref={root} className={cn("ve-no-padding pk mc", anuphan.variable, createFonts)} data-clips-page={failed ? "error" : !cards ? "loading" : list.length ? "list" : "empty"}>
      <div ref={view} className="mc-view">
        <div className="mc-page">
          <section className={cn("mc-side", long && "far")}>
            <h1 className="pk-tt red sm" aria-label="คลิปของฉัน"><Lettering rows={["คลิปของฉัน"]} /></h1>
            <div className={cn("mc-make", !listed && cards !== null && "quiet", failed && "quiet")}>
              {(listed || (!cards && !failed)) && <Art name="cat" className="mc-cat" />}
              {failed
                ? <button type="button" className="pk-b2" onClick={make}><KitIcon name="plus" />สร้างคลิปใหม่</button>
                : ended
                  ? <GoButton icon="back" className="mc-on-way" onClick={() => router.push("/pricing")}>ดูแพ็กเกจ</GoButton>
                  : <GoButton icon="plus" onClick={make}>สร้างคลิปใหม่</GoButton>}
            </div>
            {ended
              ? <p className="mc-say keep"><b>ช่วงทดลองจบแล้ว</b>{list.length > 0 && <>คลิปเดิมโหลดได้ถึงวันที่ใต้ชื่อ<br /></>}จะทำคลิปใหม่ เลือกแพ็กเกจก่อน</p>
              : !cards && !failed
                ? <p className="mc-say keep" role="status">กำลังหยิบคลิปมาให้</p>
                : listed && <p className="mc-say">โหลดเก็บไว้ได้เลย<br />คลิปอยู่ถึงวันที่ใต้ชื่อ</p>}
            {listed && list.length >= SEARCH_FROM && (
              <label className="mc-find">
                <KitIcon name="search" /><span className="sr-only">ค้นหาคลิป</span>
                <input type="search" placeholder="ค้นหาชื่อคลิป" autoComplete="off" value={search} onChange={(event) => { setSearch(event.target.value); setMost(PAGE); }} />
              </label>
            )}
            {listed && list.length > 1 && (
              <div className="mc-fil" role="group" aria-label="เลือกดูคลิป">
                {(["all", ...KINDS] as ClipFilter[]).map((kind) => {
                  const count = kind === "all" ? counted.length : counted.filter((card) => card.kind === kind).length;
                  if (kind !== "all" && kind !== chosen && !count) return null;
                  return (
                    <button key={kind} type="button" aria-pressed={kind === chosen} onClick={() => choose(kind)}>
                      {kind === "all" ? searching ? "ที่เจอ" : "ทั้งหมด" : KIND_LABEL[kind]}<b>{count}</b>
                    </button>
                  );
                })}
                {long && <button type="button" className="mc-sort" onClick={() => { setOldestFirst(!oldestFirst); setSaid(oldestFirst ? "เรียงจากใหม่ไปเก่า" : "เรียงจากเก่าไปใหม่"); }}>{oldestFirst ? "ดูใหม่สุดก่อน" : "ดูเก่าสุดก่อน"}</button>}
              </div>
            )}
            {listed && soon && !searching && (
              <p className="mc-soon">
                <span><b>{unbroken(soon.card.name)}</b> จะ{"\u2060"}ถูกลบ{"\u2060"}{soon.when === "today" ? "วันนี้" : "พรุ่งนี้"}{soon.more > 0 && ` และอีก ${soon.more} คลิป`}</span>
                <a className="mc-word mc-keep" href={soon.card.file!} download={fileName(soon.card)} rel="noreferrer" onClick={() => {
                  trackClipDownload({ surface: phone ? "gallery_mobile" : "gallery_desktop", kind: "clip", videoId: soon.card.videoId ?? undefined });
                  toast.success("เริ่มดาวน์โหลดแล้ว");
                }}><KitIcon name="down" />โหลดเก็บไว้</a>
              </p>
            )}
          </section>
          <section
            ref={wall} aria-label="คลิปทั้งหมด" aria-busy={!cards && !failed}
            className={cn("mc-wall", listed && long && "lots", listed && alone && (phone ? "lone" : "solo"), cards && !list.length && "new")}
          >
            {prints}
            {found.length > shown.length && <button type="button" className="pk-b2 mc-most" onClick={() => setMost(most + PAGE)}>ดูเพิ่ม<span>อีก {found.length - shown.length} คลิป</span></button>}
          </section>
        </div>
      </div>
      {menu && <MoreMenu menu={menu} onPick={pick} onClose={closeMenu} />}
      {player && <Player card={player.card} opener={player.opener} onClose={() => setPlayer(null)} />}
      <p className="sr-only" role="status">{said}</p>
    </div>
  );
}
