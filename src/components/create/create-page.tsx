"use client";

/** The Create page of the new look (ADR 0072). The design is `create.html` of the approved set 1b. */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { anuphan } from "@/components/layout/poster/poster-font";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import {
  createLine,
  createReceipt,
  withNumbers,
  type CreatePageData,
  type CreateReceipt,
  type CreateRefusal,
  type CreateTileData,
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
import {
  fitInputs, forgetInputs, keepAttempt, keepInputs, NO_INPUTS, readAttempt, readInputs, requestOf, withTile, type CreateInputs,
} from "./remembered";
import { ANSWER_WAIT_MS, newAttempt, readAccount, startClip, startedClip, type Attempt, type StartResult } from "./start-clip";
import { Box, TILE_THINGS } from "./things";
import { useClipsMayPlay, useMedia, useQuiet } from "./use-calm";

/** A number stays on one line with its unit: "30 วัน", "และ 2 เครดิต". */
const whole = (text: string) => text.replace(/ (?=\d)|(?<=\d) /g, "\u00a0");
const drawnWord = { __html: HEADLINE_WORD };

async function readPageData(from: string | null): Promise<CreatePageData | null> {
  try {
    const response = await authenticatedFetch(`/api/create-page${from ? `?from=${encodeURIComponent(from)}` : ""}`, {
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
  if (chosen) return { engine: "gemini", id: chosen.id, label: `${chosen.id} ${chosen.gender === "Male" ? "เสียงผู้ชาย" : "เสียงผู้หญิง"}` };
  return (inputs.voice === "account" ? null : tile?.voice) ?? data?.voice ?? null;
}

/** The voice button plays the stored sample; only the Gemini voices have one. */
function ListenButton({ voice }: { voice: CreateVoice }) {
  const [playing, setPlaying] = useState(false);
  const sound = useRef<HTMLAudioElement | null>(null);
  const stop = useCallback(() => {
    sound.current?.pause();
    sound.current = null;
    setPlaying(false);
  }, []);
  useEffect(() => stop, [stop]);
  const listen = () => {
    if (playing) return stop();
    const audio = new Audio(`/create/voices/${voice.id}.mp3`);
    sound.current = audio;
    audio.onended = stop;
    setPlaying(true);
    void audio.play().catch(stop);
  };
  return (
    <button type="button" className="cr-hear" aria-pressed={playing} aria-label={`ฟังเสียง ${voice.id}`} onClick={listen}>
      <KitIcon name={playing ? "stop" : "play"} />
    </button>
  );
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

type Sheet = "script-help" | "own-clip" | "voice" | "more";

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
  const [, setSheet] = useState<Sheet | null>(null);
  const [first, setFirst] = useState(true);
  const [stamp, setStamp] = useState(0);
  const [bigReady, setBigReady] = useState(false);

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

  const mayPlay = useClipsMayPlay();
  const playing = useQuiet(bigReady) && mayPlay;
  const stage = usePointerDepth(mayPlay);
  const onBigReady = useCallback(() => setBigReady(true), []);

  const tile = data?.tiles.find((candidate) => candidate.id === inputs.tileId) ?? null;
  const voice = voiceOf(inputs, tile, data);
  const line = createLine({ data, tile, script: inputs.script, adjust: inputs.adjust, loadFailed, pressed, pressedEmpty, refusal });
  const state = data ? data.state : loadFailed ? "failed" : "loading";
  const grant = me?.expiringGrant && me.expiringGrant.daysLeft > 0 ? me.expiringGrant : null;

  // ── The clip that has started ────────────────────────────────────────────

  const open = useCallback((attemptId: string, clip: Extract<StartResult, { kind: "started" }>) => {
    if (owner.current) {
      if (clip.request) forgetInputs(owner.current, clip.request);
      keepAttempt(owner.current, attemptId, null, alive.current);
    }
    if (!alive.current) return;
    attempt.current = newAttempt();
    setPressed(true);
    clip.notices.forEach((notice) => toast(notice));
    router.push(afterStart(clip));
  }, [router]);

  // ── What the page needs ──────────────────────────────────────────────────

  /** `again`: the page is counted anew, so the account is asked for anew as well. */
  const load = useCallback(async (again: boolean) => {
    const from = new URLSearchParams(window.location.search).get("from");
    const [account, answer] = await Promise.all([readAccount(again), readPageData(from)]);
    if (!alive.current) return;
    if (account?.id) {
      // Someone else has signed in: this page is loaded again as theirs.
      if (owner.current && account.id !== owner.current) return window.location.reload();
      owner.current = account.id;
      setMe(account);
    }
    setData(answer);
    setLoadFailed(!answer);
    const firstTime = !opened.current;
    const back = firstTime ? answer?.resume : null;
    const kept = firstTime && account?.id ? readInputs(account.id) : null;
    let earlier = kept;
    if (back) {
      earlier = {
        ...NO_INPUTS,
        tileId: back.tileId,
        script: back.script,
        ownWords: back.script !== answer?.tiles.find((candidate) => candidate.id === back.tileId)?.script,
      };
    }
    if (firstTime && own.current) {
      earlier = { ...own.current, tileId: own.current.tileId ?? earlier?.tileId ?? null };
      if (account?.id) keepInputs(account.id, earlier);
    }
    if (!answer) {
      if (earlier) setInputs(earlier);
      return;
    }
    opened.current = true;
    if (!back) own.current ??= kept;
    setInputs((now) => fitInputs(earlier ?? now, answer));
    if (!firstTime) return;
    if (from) {
      // From now on what the person changes here wins, also after a reload.
      const address = new URL(window.location.href);
      address.searchParams.delete("from");
      window.history.replaceState(window.history.state, "", address);
    }
    trackEvent("create_page_viewed", {
      properties: {
        state: answer.state,
        tiles: answer.tiles.some((candidate) => candidate.locked) ? "without_ai_images" : "with_ai_images",
        lastClip: answer.tiles.some((candidate) => candidate.kind === "last"),
      },
    });
    const unanswered = !back && account?.id ? readAttempt(account.id) : null;
    attempt.current = unanswered ?? newAttempt(back?.projectId);
    if (unanswered) {
      const clip = await startedClip(unanswered);
      if (clip?.kind === "started" && attempt.current.id === unanswered.id) open(unanswered.id, clip);
    }
  }, [open]);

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
    if (next) change("tile", withTile(inputs, next));
  }

  function openSheet(sheet: Sheet) {
    engage(sheet);
    setSheet(sheet);
  }

  // The button takes the weight of the parcel that lands on it.
  const lands = Boolean(tile && TILE_THINGS[tile.id]?.[0] === Box);
  useEffect(() => {
    if (!lands || !mayPlay || window.innerWidth <= 760) return;
    const dip = goPlace.current?.animate([
      { translate: "0 0", rotate: "0deg" },
      { translate: "0 9px", rotate: "-1.3deg", offset: .22 },
      { translate: "0 -3px", rotate: ".4deg", offset: .55 },
      { translate: "0 0", rotate: "0deg" },
    ], { duration: 460, delay: first ? 890 : 490, easing: "ease-out" });
    return () => dip?.cancel();
    // `first` only changes together with the tile.
  }, [lands, mayPlay, first, tile?.id]);

  // ── The press ────────────────────────────────────────────────────────────

  async function start(next: CreateInputs, agreed: { minutes: number; credits: number }, count: CreateReceipt | null) {
    if (!data || !tile || !attempt.current || busy.current) return;
    busy.current = true;
    const { id } = attempt.current;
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
        tile: request.tileId,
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
        if (owner.current) keepAttempt(owner.current, id, now, alive.current);
      },
      learn: (numbers) => setData((now) => now && withNumbers(now, numbers)),
    });
    if (result.kind === "started") return open(id, result);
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
  function startOrAsk(next: CreateInputs) {
    if (!data || !tile) return;
    // The same request once more: what it may cost was agreed to before it was sent the first time.
    const { sent } = attempt.current ?? {};
    if (sent?.request === JSON.stringify(requestOf(next, tile.id))) return void start(next, { minutes: 0, credits: sent.credits }, null);
    const count = createReceipt({ data, tile, script: next.script, adjust: next.adjust });
    if (data.credits && count.receipt.totalEstimatedCredits > 0) return setQuestion(count);
    void start(next, { minutes: count.receipt.estMinutes, credits: count.receipt.totalEstimatedCredits }, count);
  }

  function press() {
    if (line.press === "create") return startOrAsk(inputs);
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
            <ClipPile tiles={data?.tiles ?? []} chosenId={tile?.id ?? null} mayPlay={mayPlay} onReady={onBigReady}>
              {data && <BrandSticker brand={data.brand} />}
            </ClipPile>
            {tile && TILE_THINGS[tile.id]?.map((Thing, index) => <Thing key={`${tile.id}-${index}`} className="cr-thing" />)}

            <div className="cr-slab pk-pp">
              <div className="cr-row">
                <label htmlFor="create-script">
                  <i className="cr-no" aria-hidden="true">2</i>
                  <span className="wide">สคริปต์ของคุณ{inputs.script && " แก้ได้เลย"}</span>
                  <span className="nar">{inputs.script ? "แก้สคริปต์ได้" : "สคริปต์"}</span>
                </label>
                <button type="button" className="cr-act" onClick={() => openSheet("script-help")}><KitIcon name="pen" /><span>ช่วยเขียนให้</span></button>
                <button type="button" className="cr-act" onClick={() => openSheet("own-clip")}><KitIcon name="up" /><span>มีคลิปอยู่แล้ว</span></button>
              </div>
              <div className="cr-write">
                <textarea
                  id="create-script"
                  ref={box}
                  value={inputs.script}
                  maxLength={20_000}
                  spellCheck={false}
                  readOnly={pressed || state === "loading"}
                  placeholder={state === "loading" ? "" : "วางสคริปต์ หรือเล่าเรื่องของคุณตรงนี้"}
                  onChange={(event) => change("typing", { script: event.target.value, ownWords: event.target.value !== tile?.script })}
                />
                {tile?.script && !inputs.script && (
                  <button
                    type="button"
                    className="pk-b2 cr-use"
                    onClick={() => {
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
                {voice?.engine === "gemini" && voice.id && <ListenButton key={`${voice.id}-${tile?.id}-${pressed}`} voice={voice} />}
                <p>{voice?.label}</p>
                <button type="button" className="cr-act cr-vo" aria-label="เปลี่ยนเสียง" onClick={() => openSheet("voice")}><span>เปลี่ยน<span className="wide">เสียง</span></span></button>
                <button type="button" className="cr-act cr-more" onClick={() => openSheet("more")}><span>ปรับเพิ่ม</span><KitIcon name="chev" className="ch" /></button>
              </div>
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
              <p className="cr-cost pk-pp" id="create-cost" aria-live="polite">
                <b aria-hidden={line.full ? true : undefined}>{whole(line.bold)}</b>
                {line.rest && <> <span>{whole(line.rest)}</span></>}
                {line.full && <span className="sr-only">{line.full}</span>}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* The sheets of task 8 go here, one for each value of `sheet`. */}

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
