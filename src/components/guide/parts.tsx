"use client";

import { useState } from "react";
import { KitIcon, Lettering } from "@/components/create/kit";
import type { GuideKit } from "./guide-kit";
import { anchorOf } from "./guide-place";

/** The size of each picture, so the text under it does not jump while it loads. */
export const PICTURE_SIZES: Record<string, [number, number]> = {
  "/docs/screenshots/brand-kit-studio.webp": [1440, 1029],
  "/docs/screenshots/hero-script-workspace.webp": [1440, 912],
  "/docs/screenshots/mcp-agent-connect.webp": [1440, 1170],
  "/docs/screenshots/settings-credits-hub.webp": [1280, 1040],
  "/docs/screenshots/style-community-hub.webp": [1440, 960],
  "/docs/screenshots/subtitle-studio-timeline.webp": [1440, 924],
  "/docs/screenshots/video-editor-step1.webp": [1440, 866],
};

function CopyPrompt({ badge, title, prompt }: { badge: string; title: string; prompt: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // The text under the button can still be marked and copied by hand.
    }
  };
  return (
    <div className="gd-prompt">
      <p className="gd-name"><b>{title}</b> <em>{badge}</em></p>
      <p className="gd-words">{prompt}</p>
      <button type="button" className="pk-b2" onClick={copy} aria-label={`คัดลอกคำสั่ง ${title}`}>
        {copied && <KitIcon name="ok" />}<span aria-live="polite">{copied ? "คัดลอกแล้ว" : "คัดลอกคำสั่ง"}</span>
      </button>
    </div>
  );
}

/** What a chapter is made of in the new look. */
export const NEW_PARTS: GuideKit = {
  Section: ({ title, children }) => <section className="gd-part"><h2 id={anchorOf(title)}>{title}</h2>{children}</section>,
  DocScreenshot: ({ src, alt, caption, highlights }) => {
    const size = PICTURE_SIZES[src];
    return (
      <figure className="gd-shot">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} loading="lazy" width={size?.[0]} height={size?.[1]} />
        <figcaption>
          <p className="gd-name"><b>{alt}</b> <em>หน้าจอใช้งานจริง</em></p>
          {caption && <p>{caption}</p>}
          {!!highlights?.length && <ol>{highlights.map((item) => <li key={item}>{item}</li>)}</ol>}
        </figcaption>
      </figure>
    );
  },
  QuickGrid: ({ children }) => <div className="gd-grid">{children}</div>,
  FeatureCard: ({ badge, title, children }) => (
    <div className="gd-fact"><p className="gd-name"><b>{title}</b>{badge && <> <em>{badge}</em></>}</p><div>{children}</div></div>
  ),
  Step: ({ num, title, children }) => (
    <div className="gd-step"><span className="pk-tt sm gd-num"><span className="sr-only">{num}</span><Lettering rows={[String(num)]} /></span><h3>{title}</h3><div>{children}</div></div>
  ),
  PipelineRow: ({ num, name, desc }) => (
    <div className="gd-row"><i>{String(num).padStart(2, "0")}</i><p><b>{name}</b></p><p>{desc}</p></div>
  ),
  ApiRow: ({ name, required, desc, link, linkLabel }) => (
    <div className="gd-fact">
      <p className="gd-name"><b>{name}</b> <em>{required ? "จำเป็น" : "ตัวเลือก"}</em></p>
      <p>{desc}</p>
      {link && <a href={link} target="_blank" rel="noopener noreferrer">→ {linkLabel ?? link}</a>}
    </div>
  ),
  Callout: ({ kind = "info", children }) => <div className="gd-note" data-kind={kind}><div>{children}</div></div>,
  KeyLink: ({ children }) => <a href="/settings?tab=api-keys">{children}</a>,
  Tips: ({ children }) => <ul className="gd-tips">{children}</ul>,
  Tip: ({ children }) => <li><KitIcon name="ok" /><span>{children}</span></li>,
  CopyPromptCard: CopyPrompt,
};
