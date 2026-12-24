"use client";

/** ช่วยเขียนให้: one line about the story, a length, and the words go into the box. */
import { useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import type { CreatePageData } from "@/lib/create-page";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import { GoButton } from "./kit";

const LENGTHS = [30, 60] as const;
/** A written script takes much longer than the other answers of this page. */
const WRITE_WAIT_MS = 120_000;
const FAILED = "สร้างสคริปต์ไม่สำเร็จ กรุณาลองอีกครั้ง";

/** The hook, the story and the call to act, a line each, without the blank lines a model leaves. */
function joined(body: unknown): string {
  const { hookText, bodyText, ctaText } = (body ?? {}) as Record<string, unknown>;
  return [hookText, bodyText, ctaText]
    .flatMap((part) => (typeof part === "string" ? part.split("\n") : []))
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 20_000);
}

/**
 * What the person typed here and the request that is out stay with the page, so closing the sheet loses neither.
 * An answer that comes after the sheet was closed goes into the box only when the box still holds what it held at
 * the moment of asking. After leaving the page it goes nowhere.
 */
export function useScriptHelp({ open, script, held, onWords, onUsed, onLocked }: {
  /** The sheet of the helper is open. */
  open: boolean;
  /** The words in the box. */
  script: string;
  /** A press is under way or asked about: its words stay as they are. */
  held: boolean;
  onWords: (words: string) => void;
  onUsed: () => void;
  /** Used up, or not in the plan. */
  onLocked: () => void;
}) {
  const [topic, setTopic] = useState("");
  const [seconds, setSeconds] = useState<(typeof LENGTHS)[number]>(30);
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState<{ words: string } | "no_key" | null>(null);
  const busy = useRef(false);
  /** The page as it is when the answer comes, not as it was when it was asked; null once the page was left. */
  const now = useRef<{ open: boolean; script: string; held: boolean; onWords: (words: string) => void } | null>(null);
  useLayoutEffect(() => { now.current = { open, script, held, onWords }; });
  useLayoutEffect(() => () => { now.current = null; }, []);

  async function write() {
    if (busy.current) return;
    busy.current = true;
    const asked = now.current?.script;
    setWaiting(true);
    setFailed(null);
    let response: Response | null = null;
    let body: unknown = null;
    try {
      response = await authenticatedFetch("/api/scripts/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "quick", topic: topic.trim(), durationSec: seconds }),
        signal: AbortSignal.timeout(WRITE_WAIT_MS),
      });
      body = await response.json().catch(() => null);
    } catch {
      // Said below.
    }
    busy.current = false;
    setWaiting(false);
    if (!response) return setFailed({ words: "เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง" });
    if (response.status === 403) return onLocked();
    // This route says it in `code`, not in `error`.
    if ((body as { code?: unknown } | null)?.code === "KEY_REQUIRED") return setFailed("no_key");
    const words = response.ok ? joined(body) : "";
    if (!words) return setFailed({ words: response.ok ? FAILED : customerApiErrorMessage(body, FAILED) });
    onUsed();
    trackEvent("create_script_help_used", { properties: { length: seconds } });
    const page = now.current;
    if (page && (page.open || (!page.held && page.script === asked))) page.onWords(words);
  }

  return { topic, setTopic, seconds, setSeconds, waiting, failed, write };
}

export function ScriptHelp({ help, scriptHelp, onExample, onPlans }: {
  help: ReturnType<typeof useScriptHelp>;
  scriptHelp: CreatePageData["scriptHelp"];
  /** Puts the words of the chosen example back; null when it has none. */
  onExample: (() => void) | null;
  onPlans: () => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const { allowed, left, heroScript } = scriptHelp;
  const detailed = heroScript && <Link className="pk-lk" href="/hero-script">เขียนแบบละเอียด</Link>;

  if (!allowed || left === 0) {
    return (
      <>
        <p>ใช้ตัวช่วยเขียนได้ในแผน Pro</p>
        <GoButton icon="plus" onClick={onPlans}>ดูแพ็กเกจ</GoButton>
        <div className="cr-sh-links">
          {onExample && <button type="button" className="pk-lk" onClick={onExample}>ใช้สคริปต์ตัวอย่าง</button>}
          {detailed}
        </div>
      </>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!help.topic.trim()) return field.current?.focus();
        void help.write();
      }}
    >
      {left !== null && <p>เหลือ {left} จาก 3 ครั้ง</p>}
      <label className="cr-sh-field cr-sh-topic">
        <span className="cr-sh-label">อยากเล่าเรื่องอะไร</span>
        <input
          ref={field} type="text" name="topic" maxLength={300} autoComplete="off" data-first
          value={help.topic} readOnly={help.waiting} onChange={(event) => help.setTopic(event.target.value)}
        />
      </label>
      <fieldset className="cr-sh-pick" disabled={help.waiting}>
        {LENGTHS.map((length) => (
          <label key={length}>
            <input type="radio" name="seconds" value={length} checked={help.seconds === length} onChange={() => help.setSeconds(length)} />
            <span>{length} วินาที</span>
          </label>
        ))}
      </fieldset>
      <GoButton type="submit" aria-busy={help.waiting} aria-disabled={help.waiting || undefined}>
        {help.waiting ? "กำลังสร้างสคริปต์…" : "เขียนให้เลย"}
      </GoButton>
      <p role="alert">
        {help.failed === "no_key"
          ? <>ยังไม่ได้ตั้งค่า Gemini API key <Link className="pk-lk" href="/settings?tab=api-keys">ไปที่ Settings เพื่อเพิ่มคีย์</Link></>
          : help.failed?.words}
      </p>
      <div className="cr-sh-links">{detailed}</div>
    </form>
  );
}
