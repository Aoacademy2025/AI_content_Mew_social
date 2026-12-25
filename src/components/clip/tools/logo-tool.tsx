"use client";

/** โลโก้: choose a picture, the left or the right top corner, take it off. */
import { useId, useRef } from "react";
import Link from "next/link";
import { LOGO_PICKER_ACCEPT } from "@/app/(dashboard)/video-editor/_v2/useLogoOverlayEditor";
import { KitIcon } from "@/components/create/kit";
import type { ClipTool, LogoToolProps } from "../clip-props";
import { Seg } from "./seg";
import "./tools.css";

const SIDES = [["top-left", "ซ้าย"], ["top-right", "ขวา"]] as const;

function LogoPanel({ logo, file, allowed, onUpload, onChange }: LogoToolProps) {
  const field = useRef<HTMLInputElement>(null);
  const plans = useRef<HTMLAnchorElement>(null);
  const title = useId();
  const sideTitle = useId();
  // A logo that is on the clip already is only asked for again after an upload: nothing to wait for.
  const waiting = file.saving ? "กำลังอัปโหลด…" : file.loading && !file.asset ? "กำลังโหลดโลโก้…" : null;
  const takeOff = logo?.enabled && (
    <button
      type="button" className="pk-lk"
      onClick={() => {
        onChange(null);
        // This button goes with the logo: the focus stays in the panel.
        (field.current ?? plans.current)?.focus();
      }}
    >
      เอาโลโก้ออก
    </button>
  );
  if (!allowed) {
    return (
      <div className="tl tl-logo">
        <p>โลโก้ใช้ได้ในแผน Pro</p>
        <Link ref={plans} className="pk-lk" href="/pricing">ดูแพ็กเกจ</Link>
        {takeOff}
      </div>
    );
  }
  return (
    <div className="tl tl-logo">
      <h2 id={title}>โลโก้ของคุณ</h2>
      <label className="tl-file">
        <input
          ref={field} type="file" accept={LOGO_PICKER_ACCEPT} disabled={file.saving}
          onChange={({ target }) => {
            const picture = target.files?.[0];
            // The same picture can be chosen again, after a failure too.
            target.value = "";
            if (picture) void onUpload(picture);
          }}
        />
        <KitIcon name="up" />
        {/* In the place of the button's own words: a line of its own would move the sides away from under a press. */}
        {waiting ? <span role="status">{waiting}</span> : <span>เลือกรูปโลโก้</span>}
      </label>
      {file.error && <p role="alert">{file.error}</p>}
      {logo && (
        <>
          <h2 id={sideTitle}>วางไว้ด้านไหน</h2>
          <Seg
            labelledBy={sideTitle}
            chosen={logo.enabled ? SIDES.find(([position]) => position === logo.position)?.[0] ?? null : null}
            choices={SIDES.map(([value, words]) => ({ value, face: <span>{words}</span> }))}
            onChoose={(position) => onChange({ ...logo, enabled: true, position })}
          />
        </>
      )}
      {takeOff}
    </div>
  );
}

export const logoTool: ClipTool<LogoToolProps> = {
  Panel: LogoPanel,
  now: ({ logo }) => !logo?.enabled ? "ยังไม่ใส่" : logo.position === "top-left" ? "ด้านซ้าย" : logo.position === "top-right" ? "ด้านขวา" : "",
};
