"use client";

/**
 * The main button of the clip pages with what is said about the file, the strip while it is made, and the small links
 * after it. The words are those of the plan's table, line by line. What a press does is `use-clip-file.ts`.
 */
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, type CSSProperties } from "react";
import { GoButton, KitIcon, type KitIconName } from "@/components/create/kit";
import { clipDay, type ClipFile, type ClipFileState, type ClipFileStatusProps, type ClipFileSurface } from "./clip-props";
import "./clip-file-status.css";

type Said = { bold: string | null; rest: string | null };
type Main = { label: string; icon: KitIconName; press: () => void };

const FAILED: Said = { bold: "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", rest: "คลิปยังอยู่ครบ" };
const SAID: Partial<Record<ClipFileState, Said>> = {
  pictures: { bold: "กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที", rest: "เปิดหน้านี้ค้างไว้" },
  making: { bold: "ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง", rest: "ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก" },
  failed: FAILED,
  changed_elsewhere: { bold: "คลิปนี้ถูกแก้จากที่อื่น", rest: "โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง" },
  empty_row: { bold: "มีประโยคที่ยังว่างอยู่", rest: "ใส่ข้อความก่อนดาวน์โหลด" },
  too_many: { bold: "ทำพร้อมกันได้ 3 งาน", rest: "รอให้เสร็จสักงานก่อน" },
};

const isPhone = (surface: ClipFileSurface) => surface.endsWith("mobile");
const isEdit = (surface: ClipFileSurface) => surface.startsWith("edit");

/** `ready` says something only when it was given a sentence. */
function saidOf({ state, message }: ClipFile, surface: ClipFileSurface): Said | null {
  if (state === "started") {
    return { bold: "เริ่มดาวน์โหลดแล้ว", rest: isPhone(surface) ? "อยู่ในแอปไฟล์ โฟลเดอร์ดาวน์โหลด" : "เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด" };
  }
  if (state === "not_in_plan" || state === "refused") return message ? { bold: message, rest: null } : FAILED;
  if (state === "ready") return message ? { bold: message, rest: null } : null;
  return SAID[state] ?? null;
}

const ON_THE_WAY = "กำลังเตรียมไฟล์";

/** A narrow place breaks between phrases first, and never between a number and its unit. */
const phrases = (text: string) => text.replace(/(\d) /g, "$1\u00a0").split(" ").map((phrase, place) => (
  <Fragment key={place}>{place > 0 && " "}<i>{phrase}</i></Fragment>
));

/** The black strip. It gets its bar with the first number the job says. */
function Strip({ percent }: { percent: number | null }) {
  return (
    <div className="cf-band">
      <p><span>{ON_THE_WAY}</span>{percent !== null && <span className="cf-n">{percent}%</span>}</p>
      {percent !== null && (
        <div className="cf-line" role="progressbar" aria-label={ON_THE_WAY} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <b style={{ "--f": percent } as CSSProperties} />
        </div>
      )}
    </div>
  );
}

export function ClipFileStatus({ file, surface, keepUntil, offline, onFixRow, beside }: ClipFileStatusProps) {
  const router = useRouter();
  const { state } = file;
  const edit = isEdit(surface);
  const said = saidOf(file, surface);

  const main: Main | null = (() => {
    switch (state) {
      case "none": case "pictures": case "making": return null;
      case "started": return { label: "ทำคลิปถัดไป", icon: "plus", press: () => router.push("/dashboard") };
      case "not_in_plan": return { label: "ดูแพ็กเกจ", icon: "plus", press: () => router.push("/pricing") };
      case "empty_row": return { label: "แก้คลิป", icon: "pen", press: () => onFixRow(file.rowIndex ?? 0) };
      case "failed": case "refused": return { label: "ลองอีกครั้ง", icon: "again", press: file.press };
      default: return { label: "ดาวน์โหลดคลิป", icon: "down", press: file.press };
    }
  })();
  /** A row can be mended without the net, everything else leads to the server. */
  const quiet = offline && state !== "empty_row";

  // The button that was pressed is gone in the next state: whoever uses the keyboard goes on where they were.
  const root = useRef<HTMLDivElement>(null);
  const inside = useRef(false);
  useEffect(() => {
    if (!inside.current || (document.activeElement && document.activeElement !== document.body)) return;
    root.current?.querySelector<HTMLElement>(".cf-main .pk-go, [tabindex='-1']")?.focus({ preventScroll: true });
  }, [state]);

  if (state === "none") return null;

  // The heading of the finished-clip page says the first words of these two.
  const inHeading = !edit && (state === "started" || state === "failed");
  // Read out once by the line above it, so not a second time here.
  const words = said && (
    <p className="cf-say" aria-hidden="true">
      {said.bold && !inHeading && <b>{phrases(said.bold)}</b>}
      {said.rest && (inHeading ? <b>{phrases(said.rest)}</b> : <span>{phrases(said.rest)}</span>)}
    </p>
  );
  // What was loaded for the share sheet is here already. The others need the net.
  const [again, ...others] = ([
    ["ดาวน์โหลดอีกครั้ง", "down", quiet ? null : file.again],
    ["แชร์หรือเก็บลงรูปภาพ", "up", file.share],
    ["ตั้งเวลาโพสต์", "cal", quiet ? null : file.schedulePost],
    ["ไฟล์สำหรับใส่เสียงใน TikTok", "music", quiet ? null : file.tiktokSound],
  ] satisfies [string, KitIconName, (() => void) | null][]).map(([label, icon, press], place) => press && (
    <button key={label} type="button" className={place === 0 && !edit ? "pk-b2" : "pk-lk"} onClick={press}>
      <KitIcon name={icon} />{label}
    </button>
  ));
  const links = others.some(Boolean) && others;
  const button = main && (
    <div className="cf-main">
      <GoButton icon={main.icon} aria-disabled={quiet || undefined} onClick={quiet ? undefined : main.press}>
        {quiet ? "รอเน็ตกลับมา" : main.label}
      </GoButton>
    </div>
  );
  const strip = state === "making" && <Strip percent={file.percent} />;

  return (
    <div
      ref={root}
      className={edit ? "cf cf-edit" : "cf cf-done"}
      data-file-state={state}
      onFocus={() => { inside.current = true; }}
      // Focus that goes to another thing of the page has left. A button that is taken away hands it to nobody.
      onBlur={({ relatedTarget }) => { if (relatedTarget && !root.current?.contains(relatedTarget)) inside.current = false; }}
    >
      <p className="sr-only" role="status">{said && [state === "making" && ON_THE_WAY, said.bold, said.rest].filter(Boolean).join(" ")}</p>
      {edit ? (
        <>
          {(words || again || links) && (
            <div className="cf-slip pk-pp" tabIndex={main ? undefined : -1}>
              {words}
              {(again || links) && <div className="cf-after">{again}{links}</div>}
            </div>
          )}
          {strip}
          {button}
        </>
      ) : main ? (
        <>
          {words}
          {button}
          {/* Without a date only the last file is left, and the page itself says until when. */}
          {state === "ready" && keepUntil && (
            <p className="cf-keep">
              <KitIcon name="cal" />
              <span><b>เก็บไว้ให้ถึง {clipDay(keepUntil)}</b><span>โหลดเก็บไว้ในเครื่องได้เลย</span></span>
            </p>
          )}
          {(again || beside || links) && (
            <div className="cf-after">
              {(again || beside) && <div className="cf-two">{again}{beside}</div>}
              {links && <div className="cf-links">{links}</div>}
            </div>
          )}
        </>
      ) : (
        <div className="cf-sheet pk-pp" tabIndex={-1}>{strip}{words}</div>
      )}
    </div>
  );
}
