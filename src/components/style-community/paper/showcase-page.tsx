"use client";

/** Clips made with HERO AI: watch one with sound, then use its style. */
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { KitIcon, Lettering } from "@/components/create/kit";
import { PaperTabs } from "../paper-tabs";
import { LibraryStage } from "../library-stage";
import { resourceBadgeLabel } from "../style-community-labels";
import type { StyleShowcase } from "../StyleShowcase";
import { useStyleShowcase } from "../use-style-showcase";
import { ExampleVideo } from "./example-video";
import { isLocked, LockedSheet, NextButton, planLine, StylePaper } from "./parts";
import { Trailer } from "./sample";
import { PARTS } from "./words";

type Props = Parameters<typeof StyleShowcase>[0];

export default function ShowcasePage({ items, viewer, initialId }: Props) {
  const { entries, index, stage, choose, applyingSlug, lockedItem, setLockedItem, handleQuickApply } = useStyleShowcase(items, viewer, initialId, true);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const now = entries[index];
  return (
    <StylePaper>
      <div className="st-single st-show">
        <div className="lib-mast">
          <h1 className="pk-tt red sm" aria-label="ผลงานตัวอย่าง"><Lettering rows={["ผลงานตัวอย่าง"]} /></h1>
          <PaperTabs here="styles" />
        </div>
        <div className="st-back"><Link className="st-word" href="/styles"><KitIcon name="back" />สไตล์ทั้งหมด</Link></div>
        {!now ? <p>ยังไม่มีคลิปให้ดู เลือกจากสไตล์ทั้งหมดได้เลย</p> : (
          <>
            <div className="st-clip" ref={stage}>
              <LibraryStage><div className="st-print st-big">
                <ExampleVideo key={now.example.id} example={now.example} slug={now.item.slug} surface="showcase" />
              </div></LibraryStage>
              <div className="st-turn">
                <button type="button" className="st-round" aria-label="คลิปก่อนหน้า" onClick={() => choose(index - 1)}><KitIcon name="back" /></button>
                <span>{index + 1} / {entries.length}</span>
                <button type="button" className="st-round on" aria-label="คลิปถัดไป" onClick={() => choose(index + 1)}><KitIcon name="back" /></button>
              </div>
            </div>
            <div className="st-about">
              <div aria-live="polite">
                <h2>{now.example.title}</h2>
                <p className="st-lead">{now.example.note}</p>
              </div>
              <p>
                สไตล์ <Link className="pk-lk" href={`/styles/${now.item.slug}?example=${now.example.id}`}>{now.item.thaiTitle}</Link>
              </p>
              <p className="st-soft">{PARTS[now.item.subKind]} · {planLine(now.item)} · {resourceBadgeLabel(now.item.resourceBadge)} · เสียง Gemini</p>
              <div className="st-use">
                <NextButton disabled={Boolean(applyingSlug)} onClick={(event) => { setOpener(event.currentTarget); void handleQuickApply(now.item); }}>
                  {applyingSlug ? "กำลังเปิด" : isLocked(now.item) ? "ปลดล็อก Pro" : "ใช้สไตล์นี้"}
                </NextButton>
                <p className="st-soft">ได้แบบการตัดต่อไปใช้กับบทของคุณ ภาพและเสียงในตัวอย่างไม่ติดไปด้วย</p>
              </div>
              <h2 className="st-more">เลือกดูคลิป</h2>
              <div className="st-smps">
                {entries.map(({ example }, at) => (
                  <button key={example.id} type="button" className="st-smp" data-preview-card aria-pressed={index === at} style={{ "--r": `${[-.9, .8, -.6][at % 3]}deg` } as CSSProperties} onClick={() => choose(at)}>
                    <span className="st-print">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/style-examples/${example.id}.jpg`} alt="" loading="lazy" />
                      {index !== at && <Trailer src={`/style-examples/${example.id}.mp4`} />}
                      <span className="st-ck"><KitIcon name="ok" /></span>
                    </span>
                    <b>{example.title}</b>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      {lockedItem && <LockedSheet item={lockedItem} opener={opener} onClose={() => setLockedItem(null)} />}
    </StylePaper>
  );
}
