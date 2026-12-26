"use client";

/** The right half: the person's own brand, pressed on every clip like a stamp. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import type { BrandProfile, LibraryResponse } from "@/app/(dashboard)/brands/_components/types";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { useClipsMayPlay } from "@/components/create/use-calm";
import { BRAND_PROFILE_CAPS } from "@/lib/brand-profile-limits";
import { StampCat } from "./art";
import {
  brandColour,
  brandInUse,
  brandLetter,
  brandLogo,
  brandPayload,
  brandSubtitle,
  brandVoice,
  isAutomaticBrand,
  onColour,
} from "./brand-view";
import { NextButton, StyleIcon } from "./parts";
import { useMyBrand } from "./use-my-brand";

const SAMPLE = "/style-pages/brand-sample";
/** The colour of a brand that has none yet: only on the sample. */
const FIRST_COLOUR = "#1E7A4C";

type Look = { colour: string; accent: string; letter: string; logo: string | null; boxed: boolean };

function Badge({ look, empty }: { look: Look; empty?: boolean }) {
  if (look.logo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <span className="st-lg pic"><img src={look.logo} alt="" /></span>;
  }
  return <span className={empty ? "st-lg q" : "st-lg"}>{look.letter}</span>;
}

/**
 * The same clip without and with the brand. The stamp comes down once when the pair is seen, and again under the
 * mouse or for another letter. Still with reduced motion.
 */
function Pair({ look, shown }: { look: Look; shown: boolean }) {
  const moves = useClipsMayPlay();
  const [act, setAct] = useState<"wait" | "press" | "rest">("wait");
  const plain = useRef<HTMLVideoElement>(null);
  const marked = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!moves || !shown) return;
    const frame = requestAnimationFrame(() => setAct("wait"));
    const timer = setTimeout(() => setAct("press"), 700);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [moves, shown]);

  const letter = useRef(look.letter);
  useEffect(() => {
    if (letter.current === look.letter) return;
    letter.current = look.letter;
    if (!look.letter || !moves || !shown) return;
    const frame = requestAnimationFrame(() => setAct("press"));
    return () => cancelAnimationFrame(frame);
  }, [look.letter, moves, shown]);

  useEffect(() => {
    if (act !== "press") return;
    const timer = setTimeout(() => setAct("rest"), 1_300);
    return () => clearTimeout(timer);
  }, [act]);

  useEffect(() => {
    const pair = [plain.current, marked.current];
    if (!moves || !shown || !pair[0]) return;
    let visible = false;
    const sync = () => {
      for (const video of pair) {
        if (!video) continue;
        if (visible && !document.hidden && !document.querySelector("dialog[open]")) void video.play().catch(() => {});
        else video.pause();
      }
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= .36;
      sync();
    }, { threshold: .36 });
    observer.observe(pair[0]);
    document.addEventListener("visibilitychange", sync);
    document.addEventListener("toggle", sync, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("toggle", sync, true);
      pair.forEach((video) => video?.pause());
    };
  }, [moves, shown]);

  /** Both show the same moment. */
  function together() {
    const [one, two] = [plain.current, marked.current];
    if (one && two && Math.abs(one.currentTime - two.currentTime) > .12) two.currentTime = one.currentTime;
  }
  const clip = moves
    ? { src: `${SAMPLE}.mp4`, poster: `${SAMPLE}.jpg`, muted: true, loop: true, playsInline: true, preload: "none" }
    : null;
  // eslint-disable-next-line @next/next/no-img-element
  const still = <img src={`${SAMPLE}.jpg`} alt="" />;

  return (
    <div
      className="st-pair"
      data-act={moves ? act : "rest"}
      onPointerEnter={(event) => { if (moves && event.pointerType === "mouse" && act === "rest") setAct("press"); }}
    >
      <div className="st-fig no">
        <span className="st-print">
          {clip ? <video ref={plain} {...clip} aria-hidden="true" onTimeUpdate={together} /> : still}
          <span className="st-cap" aria-hidden="true"><span>แพ็กดี ส่งไว</span></span>
        </span>
        <b>ไม่มีแบรนด์</b>
      </div>
      <div className="st-fig yes">
        <span className="st-print">
          {clip ? <video ref={marked} {...clip} aria-hidden="true" /> : still}
          <span className={look.boxed ? "st-cap box" : "st-cap key"} aria-hidden="true"><span>แพ็กดี <em>ส่งไว</em></span></span>
          <Badge look={look} empty={!look.letter && !look.logo} />
        </span>
        <b>มีแบรนด์</b>
      </div>
      <span className="st-cat"><StampCat /></span>
      <span className="st-tag st-sample">ตัวอย่าง</span>
    </div>
  );
}

function paint(look: Look): CSSProperties {
  return {
    "--b": look.colour, "--on": onColour(look.colour),
    "--sb": look.accent, "--son": onColour(look.accent),
  } as CSSProperties;
}

function countLine(library: LibraryResponse): string {
  const count = library.profiles.length;
  return library.cap === null || !Number.isFinite(library.cap) ? `มี ${count} แบรนด์` : `ใช้ไป ${count} จาก ${library.cap} แบรนด์`;
}

function Yours({ brand, library, phone, shown, saved }: {
  brand: BrandProfile;
  library: LibraryResponse;
  phone: boolean;
  shown: boolean;
  saved: string;
}) {
  const router = useRouter();
  const payload = brandPayload(brand);
  const own = brandColour(payload);
  const subtitle = brandSubtitle(payload, library.subtitlePresets);
  const colour = own ?? FIRST_COLOUR;
  const look: Look = {
    colour, accent: subtitle.accent ?? colour, letter: brandLetter(brand.name), logo: brandLogo(payload), boxed: subtitle.boxed,
  };
  const change = `/brands?brand=${encodeURIComponent(brand.id)}`;
  const [fresh, setFresh] = useState(Boolean(saved));
  const edit = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!saved) return;
    edit.current?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: true });
    const timer = setTimeout(() => setFresh(false), 3_600);
    return () => clearTimeout(timer);
  }, [saved]);

  return (
    <div style={paint(look)}>
      <Pair look={look} shown={shown} />
      <div className="st-card">
        {fresh && <span className="st-tag st-done">บันทึกแล้ว</span>}
        <div className="st-card-mark"><Badge look={look} /></div>
        <div className="st-card-tx">
          <h3>{brand.name}</h3>
          <ul>
            {own && <li><span className="st-sw" />สีหลัก {own.toUpperCase()}</li>}
            <li><KitIcon name="snd" />{brandVoice(payload)}</li>
            <li><KitIcon name="sub" />{subtitle.line}</li>
          </ul>
        </div>
      </div>
      <div className="st-foot" ref={edit}>
        {phone
          ? <GoButton icon="pen" onClick={() => router.push(change)}>แก้แบรนด์</GoButton>
          : <Link className="pk-b2" href={change}><KitIcon name="pen" />แก้แบรนด์</Link>}
        <Link className="st-word" href={library.canCreate ? "/brands?new=1" : "/pricing?source=brands_cap"}>
          <KitIcon name="plus" />{library.canCreate ? "เพิ่มแบรนด์" : "เพิ่มแบรนด์ได้เมื่ออัปเกรด"}
        </Link>
        {library.profiles.length > 1 && <Link className="st-word" href="/brands">ดูทุกแบรนด์</Link>}
        <span className="st-soft">{countLine(library)}</span>
      </div>
    </div>
  );
}

function First({ mine, phone, shown }: { mine: ReturnType<typeof useMyBrand>; phone: boolean; shown: boolean }) {
  const { pending, saving, problem } = mine;
  const [name, setName] = useState("");
  const [empty, setEmpty] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const look: Look = { colour: FIRST_COLOUR, accent: FIRST_COLOUR, letter: brandLetter(pending?.payload?.name ?? name), logo: null, boxed: true };

  function send(event: FormEvent) {
    event.preventDefault();
    if (!pending && !name.trim()) {
      setEmpty(true);
      field.current?.focus();
      return;
    }
    void mine.save(name);
  }

  // A clip or an edited brand is still on its way on the brand page: only that page can finish it.
  if (pending && (pending.action !== "save" || pending.profileId && !pending.payload)) {
    return (
      <div style={paint(look)}>
        <Pair look={look} shown={shown} />
        <div className="st-first">
          <p>มีคำขอเดิมที่ยังไม่เสร็จ ทำต่อที่หน้าแบรนด์</p>
          <Link className="pk-b2" href="/brands">เปิดหน้าแบรนด์</Link>
        </div>
      </div>
    );
  }
  const word = saving ? "กำลังบันทึก" : pending ? "ติดตามคำขอเดิม" : "เริ่มแบรนด์";
  const wrong = empty ? "ใส่ชื่อแบรนด์ก่อน" : problem;
  return (
    <div style={paint(look)}>
      <Pair look={look} shown={shown} />
      <form className="st-first" onSubmit={send} noValidate>
        <label htmlFor="st-brand-name">ชื่อแบรนด์</label>
        <input
          ref={field}
          id="st-brand-name"
          className="st-in"
          type="text"
          autoComplete="off"
          placeholder="เช่น บ้านสวนส่งสุข"
          maxLength={BRAND_PROFILE_CAPS.shortFieldChars}
          value={pending?.payload?.name ?? name}
          readOnly={Boolean(pending)}
          aria-invalid={empty || undefined}
          aria-describedby="st-brand-wrong"
          onChange={(event) => { setName(event.target.value); setEmpty(false); mine.clearProblem(); }}
        />
        <p className="st-wrong" id="st-brand-wrong" role="alert">{wrong}</p>
        {phone
          ? <NextButton icon="brand" type="submit" disabled={saving}>{word}</NextButton>
          : <button className="pk-b2" type="submit" disabled={saving}><StyleIcon name="brand" />{word}</button>}
        <p className="st-soft">ใส่โลโก้ สี และเสียงได้ทีหลัง</p>
      </form>
    </div>
  );
}

function Waiting() {
  return (
    <div>
      <div className="st-pair" data-act="rest">
        <div className="st-fig no"><span className="st-print st-blank" /></div>
        <div className="st-fig yes"><span className="st-print st-blank" /></div>
      </div>
      <p className="st-soft st-under">กำลังเปิดแบรนด์ของคุณ</p>
    </div>
  );
}

/** `shown`: the half is on the screen, on a phone only when its tab is open. */
export function MyBrand({ phone, shown, onSaved }: { phone: boolean; shown: boolean; onSaved: (name: string) => void }) {
  const mine = useMyBrand();
  const { state, saved } = mine;
  useEffect(() => { if (saved) onSaved(saved); }, [saved, onSaved]);

  const inUse = state.phase === "ready" ? brandInUse(state.library.profiles) : null;
  const mustChoose = state.phase === "ready" && !inUse && state.library.profiles.length > 0;
  return (
    <>
      <h2 className="pk-tt red sm st-brand-title" aria-label="แบรนด์ของฉัน"><Lettering rows={["แบรนด์ของฉัน"]} /></h2>
      <p className="st-say">ตั้งครั้งเดียว ทุกคลิปใช้เลย</p>
      {state.phase === "loading" && <Waiting />}
      {state.phase === "failed" && (
        <div className="st-first">
          <p role="alert">{state.text}</p>
          <button type="button" className="pk-b2" onClick={mine.retry}><KitIcon name="again" />ลองอีกครั้ง</button>
        </div>
      )}
      {state.phase === "closed" && <p className="st-first">บัญชีนี้ยังเปิดใช้แบรนด์ไม่ได้</p>}
      {state.phase === "ready" && (state.library.availabilitySelectionRequired || mustChoose) && (
        <div className="st-first">
          <p>แพ็กเกจนี้ใช้ได้ {state.library.cap ?? 1} แบรนด์ เลือกแบรนด์ที่จะใช้ก่อน</p>
          <Link className="pk-b2" href="/brands">เลือกแบรนด์</Link>
        </div>
      )}
      {state.phase === "ready" && !state.library.availabilitySelectionRequired && !mustChoose && (
        inUse && !isAutomaticBrand(inUse)
          ? <Yours key={inUse.id} brand={inUse} library={state.library} phone={phone} shown={shown} saved={saved} />
          : <First mine={mine} phone={phone} shown={shown} />
      )}
    </>
  );
}
