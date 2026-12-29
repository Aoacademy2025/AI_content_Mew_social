"use client";

import { useCallback, useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import { LOGO_POSITIONS, MAX_LOGO_OPACITY, MAX_LOGO_SIZE_PCT, MIN_LOGO_OPACITY, MIN_LOGO_SIZE_PCT, type LogoPosition } from "@/lib/logo-overlay";
import { MoreSettings } from "../MoreSettings";
import type { PanelProps, PartProps } from "../types";
import { Level, NoneIcon, Toggle } from "./ToolControls";
import "./tools.css";

const corners: LogoPosition[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
const labels: Record<LogoPosition, string> = {
  "top-left": "บนซ้าย", "top-right": "บนขวา", "bottom-left": "ล่างซ้าย", "bottom-right": "ล่างขวา",
  "top-center": "กลางบน", "middle-left": "กลางซ้าย", center: "ตรงกลาง", "middle-right": "กลางขวา", "bottom-center": "กลางล่าง",
};

function SavedLogos({ model }: PartProps) {
  const { saved } = model.logo;
  const [name, setName] = useState("");
  const [remove, setRemove] = useState<string>();
  const wait = saved.busy || saved.loading;
  return (
    <>
      <h3>ชุดที่บันทึกไว้</h3>
      {wait && <p role="status">{saved.loading ? "กำลังโหลด" : "กำลังบันทึก"}</p>}
      {saved.list.map((look) => (
        <div className="te-tools-row" key={look.id}>
          {remove === look.id ? <>
            <span>ลบ “{look.name}” หรือไม่</span>
            <button type="button" className="te-action" disabled={wait} onClick={async () => {
              await saved.remove(look);
              setRemove(undefined);
            }}>ยืนยันลบ</button>
            <button type="button" onClick={() => setRemove(undefined)}>ยกเลิก</button>
          </> : <>
            <button type="button" className="te-action" disabled={wait} onClick={() => saved.use(look)}>{look.name}</button>
            <button type="button" disabled={wait} aria-label={`ลบ ${look.name}`} onClick={() => setRemove(look.id)}>ลบ</button>
          </>}
        </div>
      ))}
      {model.logo.value && <form className="te-tools-row" onSubmit={async (event) => {
        event.preventDefault();
        if (!saved.save.available) return model.say(saved.save.reason);
        if (!name.trim()) return model.say("ใส่ชื่อชุดก่อน");
        if (await saved.save.run(name.trim())) setName("");
      }}>
        <input aria-label="ชื่อชุดโลโก้" maxLength={40} value={name} placeholder="ชื่อชุดโลโก้" onChange={(e) => setName(e.target.value)} />
        <button className="te-action" disabled={wait} aria-disabled={!saved.save.available}>บันทึกชุด</button>
      </form>}
    </>
  );
}

/** What stood on the clip before "ไม่ใส่". Of this project only: another one has its own logo. */
type LastLogo = { projectId: string; config: NonNullable<PanelProps["model"]["logo"]["value"]>; image?: string };
const lastLogos = new WeakMap<Element, LastLogo>();

export function LogoPanel({ model, phone }: PanelProps) {
  const { logo, say } = model;
  const { file, value, right } = logo;
  const input = useRef<HTMLInputElement>(null);
  const [askDefault, setAskDefault] = useState(false);
  const shot = model.picture.chosen?.window.picture ?? model.picture.windows.find((w) => w.picture)?.picture;
  const [held, setLast] = useState<LastLogo>();
  const last = held?.projectId === model.projectId ? held : undefined;
  const attach = useCallback((panel: HTMLElement | null) => {
    const root = panel?.closest("[data-timeline-editor]");
    if (root) setLast(lastLogos.get(root));
  }, []);
  const image = value ? file.asset?.imageUrl : last?.image;
  const busy = file.loading || file.saving;
  function mark() {
    // eslint-disable-next-line @next/next/no-img-element -- private, same-origin brand asset
    return image ? <img alt="" src={image} /> : <KitIcon name="logo" />;
  }
  const still = shot?.still
    // eslint-disable-next-line @next/next/no-img-element -- same file as the clip
    ? <img className="te-photo" alt="" src={shot.src} />
    : shot && <video className="te-photo" muted playsInline preload="metadata" src={shot.src + "#t=" + (shot.atSec ?? 0.1)} />;
  return (
    <section ref={attach} className="te-tools te-logo" data-phone={phone || undefined} aria-label="โลโก้">
      <div className="te-tools-head">
        <h2>โลโก้</h2>
        {right.state === "eligible" && value && <button type="button" className="te-action" disabled={busy}
          onClick={() => input.current?.click()}><KitIcon name="up" />เปลี่ยนไฟล์</button>}
      </div>
      {right.state === "locked" ? <>
        <p>ใช้โลโก้ได้ในแผน Pro</p>
        <button type="button" className="te-action" onClick={() => model.links.go("/pricing")}>ดูแพ็กเกจ</button>
      </> : right.state === "resolving" ? <>
        <p role="status">กำลังตรวจสอบสิทธิ์การใช้งาน</p>
        {right.retry && <button type="button" className="te-action" onClick={() => right.retry?.()}>ลองอีกครั้ง</button>}
      </> : <>
        <input type="file" hidden ref={input} accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="เลือกไฟล์โลโก้"
          onChange={async (event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (selected && await file.upload(selected)) setAskDefault(true);
          }} />
        <div className="te-logo-files">
          <button type="button" className="te-tile" aria-pressed={!value} disabled={busy} onClick={(event) => {
            if (!value) return;
            const remembered = { projectId: model.projectId, config: value, image };
            const root = event.currentTarget.closest("[data-timeline-editor]");
            if (root) lastLogos.set(root, remembered);
            setLast(remembered);
            logo.set(null);
          }}>
            <span className="te-art te-empty">{still}<NoneIcon /></span>ไม่ใส่
          </button>
          {(value || last) && <button type="button" className="te-tile" aria-pressed={!!value?.enabled} disabled={busy}
            onClick={() => logo.set(value ? { enabled: !value.enabled } : { ...last?.config, enabled: true })}>
            <span className="te-art">{mark()}</span>ไฟล์ของฉัน
          </button>}
          <button type="button" className="te-tile" disabled={busy} onClick={() => input.current?.click()}>
            <span className="te-art"><KitIcon name="up" /></span>เพิ่มไฟล์
          </button>
        </div>
        {busy && <p role="status">{file.loading ? "กำลังโหลดโลโก้" : "กำลังบันทึกโลโก้"}</p>}
        {file.error && <p role="alert">{file.error}</p>}
        {file.unsaved && <p>ยังไม่ได้บันทึกโลโก้</p>}
        {logo.retrySave && <button type="button" className="te-action" onClick={() => logo.retrySave?.()}>ลองอีกครั้ง</button>}
        {value && <>
          {askDefault && <div className="te-tools-row">
            <button type="button" className="te-action" onClick={() => setAskDefault(false)}>เฉพาะคลิปนี้</button>
            <button type="button" className="te-action" disabled={busy} onClick={async () => {
              if (await logo.saveAsDefault()) { setAskDefault(false); say("ตั้งเป็นโลโก้หลักแล้ว"); }
            }}>ตั้งเป็นโลโก้หลัก</button>
          </div>}
          <h3>มุม</h3>
          <div className="te-corners">
            {corners.map((position) => <button key={position} type="button" className="te-tile" aria-pressed={value.position === position}
              onClick={() => logo.set({ position })}>
              <span className="te-art">{still}<span className="te-mark" data-at={position}
                style={{ width: value.sizePct + "%", opacity: value.opacity }}>{mark()}</span></span>
              {labels[position]}
            </button>)}
          </div>
          <Level model={model} label="ขนาด" min={MIN_LOGO_SIZE_PCT} max={MAX_LOGO_SIZE_PCT} value={value.sizePct} set={(sizePct) => logo.set({ sizePct })} />
          <Toggle model={model} label="แสดงโลโก้" control={logo.shown} />
        </>}
        <MoreSettings tab="logo">
          {value && <>
            <h3>ตำแหน่งอื่น</h3>
            <div className="te-tools-row te-options">
              {LOGO_POSITIONS.filter((position) => !corners.includes(position)).map((position) => (
                <button type="button" key={position} aria-pressed={value.position === position}
                  onClick={() => logo.set({ position })}>{labels[position]}</button>
              ))}
            </div>
            <Level model={model} label="ความทึบ" min={MIN_LOGO_OPACITY * 100} max={MAX_LOGO_OPACITY * 100}
              value={Math.round(value.opacity * 100)} set={(percent) => logo.set({ opacity: percent / 100 })} />
          </>}
          <SavedLogos model={model} />
        </MoreSettings>
      </>}
    </section>
  );
}
