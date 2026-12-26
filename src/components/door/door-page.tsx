"use client";

import "@/components/layout/poster/poster.css";
import "./stage.css";
import "./door.css";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ClerkFailed } from "@clerk/nextjs";
import { createFonts } from "@/components/create/create-font";
import { Lettering } from "@/components/create/kit";
import { anuphan } from "@/components/layout/poster/poster-font";
import { TERMS_URL } from "@/components/marketing/terms-url";
import { ClerkForm, type DoorMode } from "./clerk-form";
import { ClerkPreviewWords } from "./clerk-preview-words";
import { chosenClip, DOOR_WORDS, FIRST_CLIP } from "./door-words";
import type { FoundingSeats } from "./founding-seats";
import { Sitter } from "./sitter";
import { useDoorForm } from "./use-door-form";

const never = () => () => {};
const PREVIEW = { login: "/preview/login", register: "/preview/register" };

/** Only what CSS cannot reach. The rest of Clerk's form is dressed in `door.css`. */
const APPEARANCE = {
  variables: { colorPrimary: "#0b0b0b", colorBackground: "#fff8ee", colorText: "#0b0b0b", colorTextSecondary: "#0b0b0b", colorInputBackground: "#ffffff", colorInputText: "#0b0b0b", colorDanger: "#0b0b0b", borderRadius: "0", fontFamily: "inherit" },
  layout: { socialButtonsPlacement: "top" as const },
};

/** While Clerk's form is on its way, and when it cannot come. */
function Waiting() {
  return (
    <div className="dr-wait">
      <ClerkFailed>
        <div className="dr-failed" role="alert">
          <p><b>เปิดช่องเข้าสู่ระบบไม่ได้</b> ดูว่าอินเทอร์เน็ตยังต่ออยู่ แล้วลองอีกครั้ง</p>
          <button type="button" className="pk-b2" onClick={() => location.reload()}>ลองอีกครั้ง</button>
        </div>
      </ClerkFailed>
      <p className="dr-soon" role="status">รอแป๊บเดียว</p>
    </div>
  );
}

/** Signing in and signing up in the new look: one poster, the form of Clerk under it. */
export function DoorPage({ mode, seats, trial, preview = false, returnTo }: {
  mode: DoorMode;
  seats: FoundingSeats;
  trial: { days: number; minutes: number };
  preview?: boolean;
  returnTo?: string;
}) {
  const formRoot = useRef<HTMLDivElement>(null);
  const form = useDoorForm(formRoot);
  const [opened, setOpened] = useState(false);
  // The chosen example is only a client-side illustration.
  const clip = useSyncExternalStore(never, () => chosenClip(location.search), () => null);

  const mail = opened || form.typed || form.alert || !form.google;
  const askMail = form.step === "start" && !mail;
  const words = form.alert ? DOOR_WORDS.failed : mode === "login" ? DOOR_WORDS.login : clip ? DOOR_WORDS.chosen : DOOR_WORDS.register;

  const focusField = useRef(false);
  useEffect(() => {
    if (!focusField.current || !mail) return;
    focusField.current = false;
    formRoot.current?.querySelector<HTMLInputElement>(".cl-formFieldInput")?.focus();
  }, [mail]);

  return (
    <div className={`pk dr ${anuphan.variable} ${createFonts}`} data-step={form.step} data-mail={mail ? "open" : "closed"}>
      {preview && <ClerkPreviewWords />}
      <header className="dr-top">
        <Link href="/" className="dr-logo" aria-label="HERO AI Creator Studio หน้าแรก">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-row.svg" alt="" />
        </Link>
      </header>
      <main className="dr-main">
        <div className="dr-scene">
          <div className="dr-ground" aria-hidden="true"><i /></div>
          <h1 className="pk-tt dr-title" aria-label={words.map((row) => row.text).join(" ")}><Lettering rows={words} /></h1>
          <Sitter clip={clip ?? FIRST_CLIP} label={clip ? "คลิปที่คุณเลือก" : undefined} shrug={form.alert} />
        </div>
        <div className="dr-do">
          {form.step !== "later" && (
            <div className="dr-promise">
              {mode === "login" ? (
                <><h2>กลับมาทำคลิปกันต่อ</h2><p>เลือกวิธีเข้าสู่บัญชี HERO ของคุณ</p></>
              ) : (
                <><h2>ลองทำคลิปฟรี</h2><p>ทดลองใช้ {trial.days} วัน {trial.minutes} นาที ไม่ต้องใช้บัตร ครบ {trial.days} วันระบบจะเปลี่ยนเป็นแผนฟรีให้เอง</p></>
              )}
            </div>
          )}
          <div ref={formRoot} className="dr-form">
            <ClerkForm mode={mode} appearance={APPEARANCE} fallback={<Waiting />} at={preview ? PREVIEW : undefined} returnTo={returnTo} />
          </div>
          {askMail && (
            <button type="button" className="pk-b2 dr-mail" onClick={() => { focusField.current = true; setOpened(true); }}>ใช้อีเมล</button>
          )}
          {(mode === "register" || seats?.active) && <div className="dr-fine">
            {mode === "register" && (
              <p>
                ไม่มีการตัดเงิน{" "}
                <span className="dr-keep">การสมัครถือว่ายอมรับ <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">ข้อกำหนดการใช้บริการ</a></span>
              </p>
            )}
            {seats?.active && <p>ราคาผู้ก่อตั้ง (จ่ายรายปี) เหลือ <b>{seats.remaining}</b> จาก {seats.total} ที่</p>}
          </div>}
        </div>
      </main>
    </div>
  );
}
