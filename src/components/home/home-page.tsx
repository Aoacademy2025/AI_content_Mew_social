"use client";

/** The new home page: a first screen and seven posters, one after the other. Shown by `STUDIO_NEW_HOME`. */
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { createFonts } from "@/components/create/create-font";
import { anuphan } from "@/components/layout/poster/poster-font";
import "@/components/layout/poster/poster.css";
import { Chat } from "./chat";
import { FirstScreen } from "./first-screen";
import { TRY, type HomeData } from "./home-words";
import { Foot, LastCall } from "./last-call";
import { Layers } from "./layers";
import { GoLink, cx } from "./parts";
import { Prices } from "./prices";
import { Questions } from "./questions";
import { ScriptToClip } from "./script-to-clip";
import { Works } from "./works";
import "./home.css";

/** On a phone: after the first screen, and only while no other main button is in sight. */
function PhoneBar({ stage }: { stage: React.RefObject<HTMLElement | null> }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const first = stage.current;
    const more = first?.nextElementSibling;
    if (!first || !more) return;
    let started = true;
    const buttons = new Set<Element>();
    const say = () => setOn(!started && buttons.size === 0);
    const start = new IntersectionObserver(([entry]) => { started = entry.isIntersecting; say(); }, { rootMargin: "-30% 0px 0px 0px" });
    const others = new IntersectionObserver((entries) => {
      for (const entry of entries) buttons[entry.isIntersecting ? "add" : "delete"](entry.target);
      say();
    });
    start.observe(first);
    for (const part of [first, more]) part.querySelectorAll("[data-main]").forEach((button) => others.observe(button));
    return () => { start.disconnect(); others.disconnect(); };
  }, [stage]);
  if (!on) return null;
  return <div className="hm-sbar"><p>ไม่ต้อง<br />ใช้บัตร</p><GoLink href="/register">{TRY}</GoLink></div>;
}

export default function HomePage({ prices, founding, proof, managed, trialMinutes, templates }: HomeData) {
  const stage = useRef<HTMLElement>(null);
  return (
    <div className={cx("pk hm", createFonts, anuphan.variable)}>
      <main>
        <FirstScreen ref={stage} trialMinutes={trialMinutes} />
        <div className="hm-more">
          <ScriptToClip />
          <Works />
          <Chat proof={proof.byChat} />
          <Layers />
          <Prices prices={prices} founding={founding} />
          <Questions managed={managed} trialMinutes={trialMinutes} />
          <LastCall proof={proof.made} />
        </div>
      </main>
      <Foot templates={templates} />
      <PhoneBar stage={stage} />
      <Script src="https://affiliate.heroaiengine.com/scripts/affiliate-tracking.js" strategy="afterInteractive" />
    </div>
  );
}
