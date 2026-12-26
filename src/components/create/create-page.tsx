"use client";

/** The Create page of the new look (ADR 0072). The design is `create.html` of the approved set 1b. */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { anuphan } from "@/components/layout/poster/poster-font";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import { isCatalogTile } from "@/lib/create-catalog";
import {
  canUseAiImages,
  chosenPictures,
  createLine,
  createReceipt,
  withNumbers,
  type CreatePageData,
  type CreateReceipt,
  type CreateRefusal,
  type CreateTileData,
  type CreateAdjust,
  type CreateVoice,
} from "@/lib/create-page";
import { GEMINI_VOICES } from "@/lib/gemini-voices";
import { QUOTA_PRICING_HREF } from "@/lib/quota-error";
import type { MeData } from "@/lib/use-me";
import { cn } from "@/lib/utils";
import { afterStart } from "./after-start";
import { ClipPile, ClipRow, Ground } from "./clips";
import { createFonts } from "./create-font";
import "./create.css";
import { CreditQuestion } from "./credit-question";
import { GrantStrip } from "./grant-strip";
import { HEADLINE_WORD, HEADLINE_WORD_VIEW_BOX } from "./headline-word";
import { GoButton, KitIcon, Lettering } from "./kit";
import { MoreSheet, useMusic } from "./more-sheet";
import { EditorStatus, NO_HANDOFF, openEditor, type Handoff } from "./open-editor";
import {
  fitAdjust, fitInputs, forgetInputs, keepAttempt, keepInputs, keptWords, mostPictures, NO_INPUTS, readAttempt, readInputs, requestOf, withTile,
  type CreateInputs,
} from "./remembered";
import { ScriptHelp, useScriptHelp } from "./script-help";
import { Sheet } from "./sheet";
import { SoundButton, stopSound } from "./sound";
import { ANSWER_WAIT_MS, newAttempt, readAccount, startClip, startedClip, type Attempt, type StartResult } from "./start-clip";
import { clipOpened, tellStarted } from "./started-toast";
import { clipStarted } from "@/lib/use-active-clips";
import { TILE_THINGS } from "./things";
import { useClipsMayPlay, useMedia, useQuiet } from "./use-calm";
import { geminiLabel, voiceSample, VoiceSheet } from "./voice-sheet";

const SHEET_TITLES = { "script-help": "ช่วยเขียนให้", "own-clip": "มีคลิปอยู่แล้ว", voice: "เปลี่ยนเสียง", more: "ปรับเพิ่ม" } as const;

/** A number stays on one line with its unit: "30 วัน", "และ 2 เครดิต". */
const whole = (text: string) => text.replace(/ (?=\d)|(?<=\d) /g, "\u00a0");
const drawnWord = { __html: HEADLINE_WORD };

async function readPageData(from: string | null, style: string | null): Promise<CreatePageData | null> {
  try {
    const query = from ? `?from=${encodeURIComponent(from)}` : style ? `?style=${encodeURIComponent(style)}` : "";
    const response = await authenticatedFetch(`/api/create-page${query}`, {
      cache: "no-store", signal: AbortSignal.timeout(ANSWER_WAIT_MS),
    });
    if (!response.ok) return null;
    const data = await response.json() as CreatePageData;
    return data.tiles.length ? data : null;
  } catch {
    return null;
  }
}

function voiceOf(inputs: CreateInputs, tile: CreateTileData | null, data: CreatePageData | null): CreateVoice | null {
  const chosen = GEMINI_VOICES.find((voice) => voice.id === inputs.voice);
  if (chosen) return { engine: "gemini", id: chosen.id, label: geminiLabel(chosen) };
  return (inputs.voice === "account" ? null : tile?.voice) ?? data?.voice ?? null;
}

/** The voice button plays the stored sample; only the Gemini voices have one. */
function ListenButton({ id }: { id: string }) {
  const url = voiceSample(id);
  useEffect(() => () => stopSound(url), [url]);
  return <SoundButton className="cr-hear" url={url} label={`ฟังเสียง ${id}`} />;
}

function BrandSticker({ brand }: { brand: CreatePageData["brand"] }) {
  const [broken, setBroken] = useState(false);
  const logo = brand?.logoUrl && !broken ? brand.logoUrl : null;
  return (
    <Link className={cn("cr-brand", brand && "has")} href="/brands" aria-label={brand ? `แบรนด์ของฉัน ${brand.name}` : "เพิ่มแบรนด์ของฉัน"}>
      {(logo || !brand) && (
        <span className="lo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" onError={() => setBroken(true)} /> : <KitIcon name="plus" />}
        </span>
      )}
      <span className="nm"><span className="wide">{brand ? brand.name : "เพิ่มแบรนด์ของฉัน"}</span><span className="nar">แบรนด์</span></span>
    </Link>
  );
}

/** The things nearer to you move more when the pointer moves. */
function usePointerDepth(moves: boolean) {
  const stage = useRef<HTMLDivElement>(null);
  const hovers = useMedia("(hover: hover)");
  useEffect(() => {
    const node = stage.current;
    if (!moves || !hovers || !node) return;
    let x = 0, y = 0, toX = 0, toY = 0, frame = 0;
    const step = () => {
      x += (toX - x) * .09;
      y += (toY - y) * .09;
      node.style.setProperty("--mx", x.toFixed(3));
      node.style.setProperty("--my", y.toFixed(3));
      frame = Math.abs(toX - x) + Math.abs(toY - y) > .002 ? requestAnimationFrame(step) : 0;
    };
    const move = (event: PointerEvent) => {
      toX = event.clientX / window.innerWidth * 2 - 1;
      toY = event.clientY / window.innerHeight * 2 - 1;
      frame ||= requestAnimationFrame(step);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      cancelAnimationFrame(frame);
    };
  }, [moves, hovers]);
  return stage;
}

type SheetName = "script-help" | "own-clip" | "voice" | "more";
/** The words that "ช่วยเขียนให้" or the example took the place of. */
type Earlier = Pick<CreateInputs, "script" | "ownWords" | "scriptFromAi">;

export default function CreatePage() {
  const router = useRouter();
  const [me, setMe] = useState<MeData | null>(null);
  const [data, setData] = useState<CreatePageData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [inputs, setInputs] = useState<CreateInputs>(NO_INPUTS);
  const [pressed, setPressed] = useState(false);
  const [pressedEmpty, setPressedEmpty] = useState(false);
  const [refusal, setRefusal] = useState<CreateRefusal | null>(null);
  const [question, setQuestion] = useState<CreateReceipt | null>(null);
  const [sheet, setSheet] = useState<{ name: SheetName; opener: HTMLElement } | null>(null);
  const [handoff, setHandoff] = useState<Handoff>(NO_HANDOFF);
  const [undo, setUndo] = useState<Earlier | null>(null);
  const [tracks, readMusic] = useMusic();
  const [first, setFirst] = useState(true);
  const [stamp, setStamp] = useState(0);
  const [bigReady, setBigReady] = useState(false);

  /** Which of the pages that follow each other in this tab wrote the attempt that is kept. */
  const [pageId] = useState(() => crypto.randomUUID());
  const alive = useRef(false);
  const opened = useRef(false);
  const engaged = useRef(false);
  const attempt = useRef<Attempt | null>(null);
  /** Whose page this is, as soon as that is known. */
  const owner = useRef<string | null>(null);
  /** What the person chose and typed, also on an earlier visit; null while the page only shows what the server gave.
   *  A load does not put older inputs in its place, and it is what this browser keeps. */
  const own = useRef<CreateInputs | null>(null);
  /** Set at once by a press: a second one can come before the page is drawn again. */
  const busy = useRef(false);
  /** How often in a row the server counted other minutes than this page. */
  const countChanged = useRef(0);
  const touched = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const goPlace = useRef<HTMLDivElement>(null);
  /** Counts the ways to the old editor: an answer for one that was closed is left alone. */
  const handoffs = useRef(0);

  const mayPlay = useClipsMayPlay();
  const playing = useQuiet(bigReady) && mayPlay;
  const stage = usePointerDepth(mayPlay);
  const onBigReady = useCallback(() => setBigReady(true), []);

  const tile = data?.tiles.find((candidate) => candidate.id === inputs.tileId) ?? null;
  const voice = voiceOf(inputs, tile, data);
  const adjust = fitAdjust(inputs.adjust, tile, data);
  const fitted = (next: CreateInputs): CreateInputs => ({ ...next, adjust: fitAdjust(next.adjust, tile, data) });
  const line = createLine({ data, tile, script: inputs.script, adjust, loadFailed, pressed, pressedEmpty, refusal });
  const state = data ? data.state : loadFailed ? "failed" : "loading";
  const grant = me?.expiringGrant && me.expiringGrant.daysLeft > 0 ? me.expiringGrant : null;

  // ── The clip that has started ────────────────────────────────────────────

  const open = useCallback((clip: Extract<StartResult, { kind: "started" }>) => {
    if (owner.current) {
      if (clip.request) forgetInputs(owner.current, clip.request);
      keepAttempt(owner.current, null, { id: pageId, living: alive.current });
    }
    clipStarted();
    if (!alive.current) {
      const [account, spent] = [owner.current, attempt.current?.id];
      return tellStarted(clip, router, () => {
        // The page after this one may have kept the key: the next visit would open the clip that was just seen.
        if (account && readAttempt(account)?.id === spent) keepAttempt(account, null, { id: pageId, living: true });
      });
    }
    clipOpened(clip.jobId);
    attempt.current = newAttempt();
    setPressed(true);
    clip.notices.forEach((notice) => toast(notice));
    router.push(afterStart(clip));
  }, [router, pageId]);

  // ── What the page needs ──────────────────────────────────────────────────

  /** `again`: the page is counted anew, so the account is asked for anew as well. */
  const load = useCallback(async (again: boolean) => {
    const query = new URLSearchParams(window.location.search);
    const from = query.get("from");
    const style = query.get("style");
    const selected = isCatalogTile(style) ? style : null;
    const [account, initial] = await Promise.all([readAccount(again), readPageData(from, selected)]);
    if (!alive.current) return;
    if (account?.id) {
      // Someone else has signed in: this page is loaded again as theirs.
      if (owner.current && account.id !== owner.current) return window.location.reload();
      owner.current = account.id;
      setMe(account);
    }
    // Also when the account could not be read again: the page is still of the one it was opened for.
    const id = owner.current;
    const saved = id ? readInputs(id) : null;
    const remembered = own.current?.tileId ?? saved?.tileId;
    const answer = initial && !from && !selected && isCatalogTile(remembered)
      ? await readPageData(null, remembered) : initial;
    if (!alive.current) return;
    setData(answer);
    setLoadFailed(!answer);
    const firstTime = !opened.current;
    const back = firstTime ? answer?.resume : null;
    const kept = firstTime ? saved : null;
    let earlier = kept;
    if (answer?.catalogUnavailable) toast.error("ใช้สไตล์ที่เลือกไม่ได้แล้ว เลือกตัวอย่างอื่นได้เลย");
    if (firstTime && selected && answer?.selectedId === selected) {
      // Keep a person's own script, but not the previous example's words or picture settings.
      earlier = { ...(kept?.ownWords ? kept : NO_INPUTS), tileId: selected, adjust: {}, stockForTile: false };
    }
    if (back) {
      earlier = {
        ...NO_INPUTS,
        tileId: back.tileId,
        script: back.script,
        scriptFromAi: back.scriptFromAi,
        ownWords: back.script !== answer?.tiles.find((candidate) => candidate.id === back.tileId)?.script,
      };
    }
    if (firstTime && own.current) {
      earlier = { ...own.current, tileId: own.current.tileId ?? earlier?.tileId ?? null };
      if (id) keepInputs(id, earlier);
    }
    if (!answer) {
      if (earlier) setInputs(earlier);
      return;
    }
    opened.current = true;
    if (firstTime && (selected || isCatalogTile(back?.tileId) || answer.catalogUnavailable)) {
      own.current = fitInputs(earlier ?? NO_INPUTS, answer);
      if (id) keepInputs(id, own.current);
    } else if (!back) own.current ??= kept;
    setInputs((now) => fitInputs(earlier ?? now, answer));
    if (!firstTime) return;
    if (from || selected) {
      // From now on what the person changes here wins, also after a reload.
      const address = new URL(window.location.href);
      address.searchParams.delete("from");
      address.searchParams.delete("style");
      window.history.replaceState(window.history.state, "", address);
    }
    trackEvent("create_page_viewed", {
      properties: {
        state: answer.state,
        tiles: answer.tiles.some((candidate) => candidate.locked) ? "without_ai_images" : "with_ai_images",
        lastClip: answer.tiles.some((candidate) => candidate.kind === "last"),
      },
    });
    const unanswered = !back && id ? readAttempt(id) : null;
    attempt.current = unanswered ?? newAttempt(back?.projectId);
    if (id && unanswered) {
      // Kept as this page's own: the page that was left would take the key away when its clip starts, and after a
      // reload a press would pay again.
      keepAttempt(id, unanswered, { id: pageId, living: true });
      const clip = await startedClip(unanswered);
      if (clip?.kind === "started" && attempt.current.id === unanswered.id) open(clip);
    }
  }, [open, pageId]);

  useEffect(() => {
    alive.current = true;
    void load(false);
    return () => { alive.current = false; };
  }, [load]);

  // ── What the person changes ──────────────────────────────────────────────

  function engage(what: string) {
    if (engaged.current) return;
    engaged.current = true;
    trackEvent("editor_create_engaged", { properties: { what } });
  }

  function change(what: string, part: Partial<CreateInputs>): CreateInputs {
    engage(what);
    const next = { ...inputs, ...part };
    own.current = next;
    setInputs(next);
    setRefusal(null);
    setPressedEmpty(false);
    if (me?.id) keepInputs(me.id, next);
    return next;
  }

  function choose(id: CreateTileData["id"], from: HTMLElement) {
    if (pressed || id === inputs.tileId) return;
    touched.current = from;
    setFirst(false);
    const next = data?.tiles.find((candidate) => candidate.id === id);
    if (!next) return;
    // The way back is to the words of the example before; under another one they do not belong.
    setUndo(null);
    change("tile", withTile(inputs, next));
  }

  // ── The sheets ───────────────────────────────────────────────────────────

  function openSheet(name: SheetName, opener: HTMLElement) {
    engage(name);
    stopSound();
    setHandoff(NO_HANDOFF);
    setSheet({ name, opener });
    if (name === "more") {
      trackEvent("create_more_opened");
      void readMusic();
    }
    // The first clip of an account starts from a script: the sheet says so and nothing is sent.
    if (name === "own-clip" && data?.ownClipAllowed) void toEditor("upload");
  }

  function closeSheet() {
    handoffs.current += 1;
    setSheet(null);
  }

  async function toEditor(target: "editor" | "upload") {
    if (!tile || !attempt.current) return;
    handoffs.current += 1;
    const ticket = handoffs.current;
    setHandoff({ waiting: true, words: null });
    // An attempt without an answer may still start a clip: it keeps its key. Any other one goes to the editor,
    // and the next press is a new one, with no project.
    const mine = attempt.current.unanswered ? null : attempt.current;
    if (mine) attempt.current = newAttempt();
    const result = await openEditor({
      target,
      accountId: owner.current,
      attemptId: mine?.id ?? newAttempt().id,
      projectId: mine?.projectId ?? null,
      request: requestOf(fitted(inputs), tile.id),
    });
    if (!alive.current || ticket !== handoffs.current) return;
    if (result.kind === "other_account") return window.location.reload();
    if (result.kind === "refused") return setHandoff({ waiting: false, words: result.words });
    result.notices.forEach((notice) => toast(notice));
    router.push(result.href);
  }

  function changeRow<K extends keyof CreateAdjust>(row: K, value: CreateAdjust[K] | undefined) {
    trackEvent("create_more_changed", { properties: { row } });
    change("more", { adjust: { ...inputs.adjust, [row]: value }, ...(row === "pictures" ? { stockForTile: false } : {}) });
  }

  /** Other words go into the box; the ones that were there can be taken back once. */
  function replaceWords(words: Earlier) {
    const { script, ownWords, scriptFromAi } = inputs;
    if (script !== words.script) setUndo({ script, ownWords, scriptFromAi });
    change("script-help", words);
    // A late answer can come while another sheet is open: that one stays.
    if (sheet?.name === "script-help") closeSheet();
  }

  const help = useScriptHelp({
    open: sheet?.name === "script-help",
    script: inputs.script,
    held: pressed || question !== null,
    onWords: (script) => replaceWords({ script, ownWords: true, scriptFromAi: true }),
    onUsed: () => setData((now) => {
      if (!now || now.scriptHelp.left === null) return now;
      const left = Math.max(0, now.scriptHelp.left - 1);
      return { ...now, scriptHelp: { ...now.scriptHelp, left, allowed: left > 0 } };
    }),
    onLocked: () => setData((now) => now && { ...now, scriptHelp: { ...now.scriptHelp, allowed: false, left: 0 } }),
  });

  // ── The press ────────────────────────────────────────────────────────────

  async function start(chosen: CreateInputs, agreed: { minutes: number; credits: number }, count: CreateReceipt | null) {
    if (!data || !tile || !attempt.current || busy.current) return;
    busy.current = true;
    const next = fitted(chosen);
    const request = requestOf(next, tile.id);
    // As they are sent, so that the clip that starts takes them with it (see `forgetInputs`).
    if (me?.id && own.current) keepInputs(me.id, next);
    setQuestion(null);
    setRefusal(null);
    setPressed(true);
    touched.current = goPlace.current;
    setStamp((times) => times + 1);
    trackEvent("editor_create_pressed", {
      properties: {
        tile: isCatalogTile(request.tileId) ? "catalog" : request.tileId,
        aiImages: count ? count.aiImages > 0 : null,
        asksCredits: agreed.credits > 0 && data.credits !== null,
      },
    });
    const result = await startClip({
      attempt: attempt.current,
      accountId: owner.current,
      request,
      data,
      agreed,
      keep: (now) => {
        attempt.current = now;
        if (owner.current) keepAttempt(owner.current, now, { id: pageId, living: alive.current });
      },
      learn: (numbers) => setData((now) => now && withNumbers(now, numbers)),
    });
    if (result.kind === "started") return open(result);
    if (!alive.current) return;
    if (result.kind === "other_account") return window.location.reload();
    if (result.kind === "costs_more") {
      busy.current = false;
      setPressed(false);
      return setQuestion(result.count);
    }
    trackEvent("editor_create_refused", { properties: { reason: result.refusal.error ?? "no_answer" } });
    if (result.refusal.error === "render_receipt_changed") {
      // Load, count again, ask for one more press. The same answer again is a clip that does not start.
      countChanged.current += 1;
      await load(true);
      if (countChanged.current > 1) setRefusal({});
    } else {
      countChanged.current = 0;
      setRefusal(result.refusal);
    }
    busy.current = false;
    setPressed(false);
  }

  /** Straight on, or first the question when the clip spends credits. */
  function startOrAsk(chosen: CreateInputs) {
    if (!data || !tile) return;
    const next = fitted(chosen);
    // The same request once more: what it may cost was agreed to before it was sent the first time.
    const { sent } = attempt.current ?? {};
    if (sent?.request === JSON.stringify(requestOf(next, tile.id))) return void start(next, { minutes: 0, credits: sent.credits }, null);
    const count = createReceipt({ data, tile, script: next.script, adjust: next.adjust });
    if (data.credits && count.receipt.totalEstimatedCredits > 0) return setQuestion(count);
    void start(next, { minutes: count.receipt.estMinutes, credits: count.receipt.totalEstimatedCredits }, count);
  }

  function press() {
    if (line.press === "create") return startOrAsk(inputs);
    if (line.press === "write" || line.press === "plans") {
      const reason = line.press === "write" ? "no_script" : data?.state === "quota" ? "quota" : "tile_locked";
      trackEvent("editor_create_refused", { properties: { reason } });
    }
    if (line.press === "plans") return router.push(data?.state === "quota" ? QUOTA_PRICING_HREF : "/pricing");
    if (line.press === "write") {
      setPressedEmpty(true);
      return box.current?.focus();
    }
    if (line.press === "reload") {
      setLoadFailed(false);
      void load(true);
    }
  }

  return (
    <div className={cn("ve-no-padding pk cr", anuphan.variable, createFonts)} data-strip={grant ? true : undefined}>
      {grant && <GrantStrip grant={grant} />}
      <div className="cr-view">
        <div
          ref={stage}
          className={cn("cr-stage", first && "first", data && data.tiles.length > 6 && "seven")}
          data-state={state}
          data-press={line.press}
          data-pressed={pressed || undefined}
          aria-busy={state === "loading"}
        >
          <Ground tile={tile} from={touched} stamp={stamp} playing={playing} />
          <div className="cr-box">
            <h1 className="pk-tt cr-head" aria-label="ชอบคลิปไหน ทำแบบนั้นเลย"><Lettering rows={["ชอบไหน", "ทำแบบนั้นเลย"]} /></h1>
            <div className="cr-word" aria-hidden="true"><svg viewBox={HEADLINE_WORD_VIEW_BOX} dangerouslySetInnerHTML={drawnWord} /></div>

            <p className="cr-step" id="create-step-1">
              <b><i className="cr-no" aria-hidden="true">1</i><span className="wide">เลือกตัวอย่างที่ชอบ</span><span className="nar">เลือกคลิป</span></b>
              <span className="wide">คลิปของคุณจะออกมาแนวนี้</span><span className="nar">แนวที่ชอบ</span>
            </p>
            <ClipRow tiles={data?.tiles ?? []} chosenId={tile?.id ?? null} playing={playing} onChoose={choose} />
            <ClipPile tiles={data?.tiles ?? []} chosenId={tile?.id ?? null} script={inputs.script} mayPlay={mayPlay} onReady={onBigReady}>
              {data && <BrandSticker brand={data.brand} />}
            </ClipPile>
            {tile && TILE_THINGS[tile.id]?.map((Thing, index) => <Thing key={`${tile.id}-${index}`} className="cr-thing" />)}

            <div className="cr-slab pk-pp">
              <div className="cr-row">
                <label htmlFor="create-script">
                  <i className="cr-no" aria-hidden="true">2</i>
                  <span className="wide">สคริปต์ของคุณ{inputs.script && !undo && " แก้ได้เลย"}</span>
                  <span className="nar">{inputs.script ? "แก้สคริปต์ได้" : "สคริปต์"}</span>
                </label>
                <button type="button" className="cr-act cr-help" disabled={!tile || pressed} onClick={(event) => openSheet("script-help", event.currentTarget)}>
                  <KitIcon name="pen" /><span>ช่วยเขียนให้</span>
                </button>
                {undo ? (
                  <button
                    type="button"
                    className="cr-act cr-undo"
                    disabled={pressed}
                    onClick={() => {
                      change("typing", undo);
                      setUndo(null);
                      box.current?.focus();
                    }}
                  >
                    <span>เอาของเดิมกลับมา</span>
                  </button>
                ) : (
                  <button type="button" className="cr-act cr-own" disabled={!tile || pressed} onClick={(event) => openSheet("own-clip", event.currentTarget)}>
                    <KitIcon name="up" /><span>มีคลิปอยู่แล้ว</span>
                  </button>
                )}
              </div>
              <div className="cr-write">
                <textarea
                  id="create-script"
                  // On a narrow screen the way back takes the place of the label's words.
                  aria-label={undo ? "สคริปต์ของคุณ" : undefined}
                  ref={box}
                  value={inputs.script}
                  maxLength={20_000}
                  spellCheck={false}
                  readOnly={pressed || state === "loading"}
                  placeholder={state === "loading" ? "" : "วางสคริปต์ หรือเล่าเรื่องของคุณตรงนี้"}
                  onChange={(event) => {
                    const script = event.target.value;
                    const ownWords = script !== tile?.script;
                    setUndo(null);
                    change("typing", { script, ownWords, scriptFromAi: inputs.scriptFromAi && ownWords && keptWords(inputs.script, script) });
                  }}
                />
                {tile?.script && !inputs.script && (
                  <button
                    type="button"
                    className="pk-b2 cr-use"
                    onClick={() => {
                      setUndo(null);
                      change("typing", { script: tile.script, ownWords: false, scriptFromAi: false });
                      box.current?.focus();
                    }}
                  >
                    ลองใช้สคริปต์ของคลิปนี้
                  </button>
                )}
                {state === "loading" && <div className="cr-bars" aria-hidden="true"><i /><i /><i /></div>}
              </div>
              <div className="cr-row">
                {voice?.engine === "gemini" && voice.id && <ListenButton key={`${voice.id}-${tile?.id}-${pressed}`} id={voice.id} />}
                <p>{voice?.label}</p>
                <button type="button" className="cr-act cr-vo" aria-label="เปลี่ยนเสียง" disabled={!tile || pressed} onClick={(event) => openSheet("voice", event.currentTarget)}>
                  <span>เปลี่ยน<span className="wide">เสียง</span></span>
                </button>
                <button type="button" className="cr-act cr-more" disabled={!tile || pressed} onClick={(event) => openSheet("more", event.currentTarget)}>
                  <span>ปรับเพิ่ม</span><KitIcon name="chev" className="ch" />
                </button>
              </div>
              <div className="cr-launch">
                <i className="cr-no last" aria-hidden="true">3</i>
                <div className="cr-go" ref={goPlace}>
                  <GoButton
                    aria-describedby="create-cost"
                    // While the page loads the button only says that it does not work yet: a real `disabled` drops the focus.
                    disabled={line.press === "wait" && state !== "loading" && !pressed}
                    aria-disabled={pressed || state === "loading" || undefined}
                    data-pressed={pressed || undefined}
                    icon={line.press === "plans" ? "plus" : undefined}
                    onClick={press}
                  >
                    {line.button}
                  </GoButton>
                </div>
                <p className="cr-cost" id="create-cost" aria-live="polite">
                  <b aria-hidden={line.full ? true : undefined}>{whole(line.bold)}</b>
                  {line.rest && <> <span>{whole(line.rest)}</span></>}
                  {line.full && <span className="sr-only">{line.full}</span>}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {sheet && data && tile && (
        <Sheet
          key={sheet.name}
          title={SHEET_TITLES[sheet.name]}
          opener={sheet.opener}
          // Something is on its way: a second click beside the sheet must not drop it.
          holds={(sheet.name === "script-help" && help.waiting) || handoff.waiting}
          onClose={closeSheet}
        >
          {sheet.name === "more" && (
            <MoreSheet
              adjust={adjust}
              drawn={chosenPictures(tile, adjust).pictures.source === "drawn"}
              counted={tile.pictureCount !== null}
              ai={canUseAiImages(data.aiImages)}
              most={mostPictures(adjust, tile, data)}
              tracks={tracks}
              handoff={handoff}
              onChange={changeRow}
              onEditor={() => void toEditor("editor")}
            />
          )}
          {sheet.name === "voice" && <VoiceSheet voice={inputs.voice} tile={tile} data={data} onChoose={(chosen) => change("voice", { voice: chosen })} />}
          {sheet.name === "script-help" && (
            <ScriptHelp
              help={help}
              scriptHelp={data.scriptHelp}
              onExample={tile.script ? () => replaceWords({ script: tile.script, ownWords: false, scriptFromAi: false }) : null}
              onPlans={() => router.push("/pricing")}
            />
          )}
          {sheet.name === "own-clip" && (data.ownClipAllowed
            ? <EditorStatus handoff={handoff} />
            : <p>คลิปแรกเริ่มจากสคริปต์ก่อน คลิปต่อไปใช้คลิปของคุณได้</p>)}
        </Sheet>
      )}

      {question && data?.credits && tile && (
        <CreditQuestion
          count={question}
          balance={data.credits.left}
          onAgree={() => void start(inputs, { minutes: question.receipt.estMinutes, credits: question.receipt.totalEstimatedCredits }, question)}
          onStock={() => {
            setQuestion(null);
            startOrAsk(change("pictures", { adjust: { ...inputs.adjust, pictures: "stock" }, stockForTile: true }));
          }}
          onPlans={() => router.push("/pricing")}
          onBack={() => setQuestion(null)}
        />
      )}
    </div>
  );
}
