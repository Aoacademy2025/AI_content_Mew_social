"use client";

import "@/components/create/kit.css";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clipHref } from "@/components/clip/clip-href";
import { clipOpened } from "@/components/create/started-toast";
import { editorHref } from "@/components/making/editor-href";
import { trackEvent } from "@/lib/client-telemetry";
import { markProjectOpened, rememberClipOpened, rememberClipTold } from "@/lib/opened-clips";
import { endSlip, slipHangs, type Slip } from "@/lib/use-active-clips";

const WORDS = {
  ready: { says: "คลิปเสร็จแล้ว", button: "ดูคลิป" },
  failed: { says: "คลิปทำไม่สำเร็จ", button: "ดูว่าเกิดอะไร" },
  file_ready: { says: "ไฟล์พร้อมแล้ว", button: "ดาวน์โหลด" },
  file_failed: { says: "ทำไฟล์ไม่ได้", button: "ลองอีกครั้ง" },
} as const;
/** So long in view counts as told: it does not come back at the next visit. */
const TOLD_AFTER_MS = 2_000;
/** Longer titles are cut where they are read aloud. */
const MOST_SPOKEN = 80;
/** Read aloud once for a page load, also when a page hides the slip for a while. */
const announced = new Set<string>();

/** Whole characters: the marks above and below a Thai letter stay with it. */
function spokenTitle(title: string): string {
  const letters = Array.from(new Intl.Segmenter("th").segment(title), ({ segment }) => segment);
  return letters.length > MOST_SPOKEN ? letters.slice(0, MOST_SPOKEN).join("") : title;
}

/** A failed clip is told on its waiting page. Everything else is on the clip's own page, which hands a file over. */
function leadsTo({ kind, jobId, projectId }: Slip): string {
  if (kind === "failed") return `/making/${encodeURIComponent(jobId)}`;
  return projectId ? clipHref(projectId) : editorHref(null);
}

/** Hangs under "คลิปของฉัน": a clip or its file is ready, or failed. `slip` is null when there is no news. */
export function ClipSlip({ slip }: { slip: Slip | null }) {
  const [spoken, setSpoken] = useState({ jobId: "", words: "" });
  const jobId = slip?.jobId ?? null;
  const says = slip ? WORDS[slip.kind].says : "";
  const title = slip?.title ?? "";

  useEffect(() => {
    slipHangs(jobId);
    if (!jobId) return;
    // "It has started" is old news now.
    clipOpened(jobId);
    if (announced.has(jobId)) return;
    const timer = window.setTimeout(() => {
      announced.add(jobId);
      setSpoken({ jobId, words: [says, spokenTitle(title)].filter(Boolean).join(" ") });
    });
    return () => window.clearTimeout(timer);
  }, [jobId, says, title]);

  useEffect(() => {
    if (!jobId) return;
    let timer = 0;
    const look = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") timer = window.setTimeout(() => rememberClipTold(jobId), TOLD_AFTER_MS);
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [jobId]);

  return (
    <>
      {/* It stands there before its words come: only then they are read aloud. */}
      <p className="sr-only" role="status">{spoken.jobId === jobId ? spoken.words : ""}</p>
      {slip && <Paper key={slip.jobId} slip={slip} />}
    </>
  );
}

function Paper({ slip }: { slip: Slip }) {
  const { jobId, projectId, title, kind } = slip;
  const { says, button } = WORDS[kind];
  const paper = useRef<HTMLDivElement>(null);

  // On a computer it hangs under its word in the menu, and stays inside the window.
  useLayoutEffect(() => {
    const node = paper.current;
    const header = node?.closest("header");
    const item = header?.querySelector<HTMLElement>('.pk-nav a[href="/videos"]');
    if (!node || !header || !item) return;
    const place = () => {
      const [bar, word] = [header.getBoundingClientRect(), item.getBoundingClientRect()];
      const middle = word.left - bar.left + word.width / 2;
      const left = Math.max(12, Math.min(bar.width - node.offsetWidth - 16, middle - node.offsetWidth / 2));
      node.style.setProperty("--l", `${left}px`);
      node.style.setProperty("--n", `${middle - left}px`);
    };
    place();
    const sizes = new ResizeObserver(place);
    for (const one of [node, header, item]) sizes.observe(one);
    return () => sizes.disconnect();
  }, []);

  const press = () => {
    trackEvent("clip_slip_pressed", { properties: { kind } });
    if (kind === "ready") {
      rememberClipOpened(jobId);
      if (projectId) markProjectOpened(projectId);
    }
    endSlip(jobId);
  };
  const close = () => {
    // The button goes away with the slip: the focus goes on at the page the slip is about.
    if (paper.current?.contains(document.activeElement)) paper.current.closest("header")?.querySelector<HTMLElement>('.pk-nav a[href="/videos"]')?.focus();
    endSlip(jobId);
  };

  return (
    <div ref={paper} className="pk-slip" data-kind={kind}>
      <p><b>{says}</b>{title && <span>{title}</span>}</p>
      <Link className="pk-b2" href={leadsTo(slip)} onClick={press}>{button}</Link>
      <button type="button" className="pk-slip-x" aria-label="ปิดข้อความนี้" onClick={close}>
        <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true"><path fillRule="evenodd" d="M6.500 3.500L12 9l5.500-5.500 3 3L15 12l5.500 5.500-3 3L12 15l-5.500 5.500-3-3L9 12 3.500 6.500z" /></svg>
      </button>
    </div>
  );
}
