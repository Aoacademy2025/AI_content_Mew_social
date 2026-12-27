"use client";

/** One style in full: the clip, what it does, how it is cut, and using it. */
import Link from "next/link";
import { useState } from "react";
import { featuredStylePreview, styleTypeSample } from "@/lib/style-showcase";
import { KitIcon, Lettering } from "@/components/create/kit";
import { PaperTabs } from "../paper-tabs";
import { LibraryStage } from "../library-stage";
import { resourceBadgeLabel } from "../style-community-labels";
import type { StyleCommunityDetailClient } from "../StyleCommunityDetailClient";
import { useStyleDetail } from "../use-style-detail";
import { ExampleVideo } from "./example-video";
import { LockedSheet, NextButton, planLine, Poster, StyleIcon, StylePaper } from "./parts";
import { Sample } from "./sample";
import { studyCopy } from "./study-copy";
import { PARTS, PRESENTERS, TECHNIQUES, TOPICS } from "./words";

type Props = Parameters<typeof StyleCommunityDetailClient>[0];

const PROJECT_STATUS: Record<string, string> = { draft: "ร่าง", rendering: "กำลังทำ", post: "กำลังแก้", exporting: "กำลังทำไฟล์", exported: "เสร็จแล้ว" };

function clock(at: number): string {
  const sec = Math.max(0, Math.round(at));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

export default function StylePage({ item, constituents, viewer, autoApply = false, initialExample }: Props) {
  const one = useStyleDetail({ item, viewer, autoApply, initialExample, look: "poster" });
  const { examples, applying } = one;
  const featured = featuredStylePreview(item);
  const study = studyCopy(item, featured.exampleId);
  const typeSample = styleTypeSample(item);
  const previews = [
    ...(featured.exampleId === "study" ? [{ id: "study", title: "ตัวอย่างสไตล์", media: featured.media }] : []),
    ...(typeSample ? [{ id: "typography", title: "พาดหัวและซับ", label: "ตัวอย่างพาดหัวและซับ ไม่มีเสียง", media: typeSample }] : []),
    ...(item.previewVideoUrl || item.previewPosterUrl ? [{
      id: "original", title: item.previewVideoUrl ? "ต้นฉบับ" : "ภาพต้นฉบับ", label: "ตัวอย่างต้นฉบับ", media: item,
    }] : []),
  ];
  const choices = [...examples, ...previews];
  const selected = choices.find((clip) => clip.id === one.selected)?.id ?? featured.exampleId;
  const example = examples.find((clip) => clip.id === selected);
  const preview = previews.find((clip) => clip.id === selected);
  const silent = selected === "typography";
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const script = item.starterScriptBlueprint;
  const [from, to] = item.fitTags.recommendedDurationSec;
  const facts: [string, string][] = [
    ["ชนิด", PARTS[item.subKind]],
    ["คนพูด", PRESENTERS[item.presentationMode]],
    ["ยาวราว", `${from} ถึง ${to} วินาที`],
    ["ภาพ", item.techniques.map((tag) => TECHNIQUES[tag]).join(", ")],
    ["เหมาะกับ", item.contentCategories.map((topic) => TOPICS[topic]).join(", ")],
    ["แพ็กเกจ", planLine(item)],
  ];

  return (
    <StylePaper>
      <div className="st-single">
        <div className="lib-mast">
          <span className="pk-tt red sm" aria-hidden="true"><Lettering rows={["ดูสไตล์"]} /></span>
          <PaperTabs here="styles" />
        </div>
        <div className="st-back">
          <Link className="st-word" href="/styles"><KitIcon name="back" />สไตล์ทั้งหมด</Link>
          <button type="button" className="st-word" aria-pressed={one.bookmarked} disabled={one.bookmarkBusy} onClick={() => void one.handleToggleBookmark()}>
            <StyleIcon name={one.bookmarked ? "saved" : "save"} />{one.bookmarked ? "บันทึกไว้แล้ว" : "บันทึกสไตล์นี้ไว้"}
          </button>
        </div>

        <div className="st-clip">
          <LibraryStage><div className="st-print st-big">
            {example || preview?.media.previewVideoUrl ? (
              <ExampleVideo
                key={`${item.slug}:${selected}`}
                example={example}
                slug={item.slug}
                surface="detail"
                preview={preview}
              />
            ) : <Poster item={item} />}
          </div></LibraryStage>
          {silent && <p className="st-soft">ตัวอย่างพาดหัวและซับ · ไม่มีเสียง</p>}
          {selected === "study" && study && <p className="st-soft">{study.caption}</p>}
          {choices.length > 1 && (
            <div className="st-grp" role="group" aria-label="เลือกตัวอย่างของสไตล์นี้">
              {choices.map((clip) => (
                <button key={clip.id} type="button" aria-pressed={selected === clip.id} onClick={() => one.setSelected(clip.id)}>
                  {clip.title}
                </button>
              ))}
            </div>
          )}
          {example && <p className="st-soft">เสียง Gemini · {example.note}</p>}
          {examples.length > 0 && <Link className="pk-lk" href={example ? `/styles/showcase?example=${example.id}` : "/styles/showcase"}>ดูคลิปอื่นที่สร้างด้วย HERO AI</Link>}
        </div>

        <div className="st-about">
          <h1>{item.thaiTitle}</h1>
          <p className="st-lead">{study?.source ?? item.tagline}</p>

          <div className="st-use">
            {!one.canApply ? (
              <>
                <p><b>สไตล์นี้ใช้ได้ในแพ็กเกจ Pro ขึ้นไป</b> ดูตัวอย่างและโครงคลิปได้ครบก่อน</p>
                <NextButton onClick={(event) => { setOpener(event.currentTarget); one.setLockedOpen(true); }}>ปลดล็อก Pro</NextButton>
                <Link className="pk-lk" href="/styles?accessTier=FREE">ดูสไตล์ที่ใช้ได้ฟรี</Link>
              </>
            ) : one.isClipStyle ? (
              <>
                <label className="st-check">
                  <input type="checkbox" checked={one.useBrandColorsOverride} onChange={(event) => one.setUseBrandColorsOverride(event.target.checked)} />
                  <span>ใช้สีแบรนด์ของฉันแทนสีต้นฉบับ<small>เปลี่ยนสีได้อีกตอนแก้คลิป</small></span>
                </label>
                <NextButton disabled={applying} onClick={() => void one.executeApply()}>{applying ? "กำลังเปิด" : "ใช้สไตล์นี้"}</NextButton>
              </>
            ) : (
              <>
                <NextButton disabled={applying} onClick={() => void one.executeApply()}>{applying ? "กำลังเปิด" : "เริ่มคลิปใหม่ด้วยชิ้นนี้"}</NextButton>
                {one.projectsLoading && <p className="st-soft">กำลังหาคลิปที่ทำค้างไว้</p>}
                {one.existingProjects.length > 0 && (
                  <div className="st-put">
                    <label>
                      <span>{study?.motion ? "หรือเลือกคลิปเดิม" : "หรือใส่ในคลิปที่ทำค้างไว้ บทเดิมอยู่ครบ"}</span>
                      <select className="st-in" value={one.selectedProjectId} onChange={(event) => one.setSelectedProjectId(event.target.value)}>
                        {one.existingProjects.map((project) => (
                          <option key={project.id} value={project.id}>{project.title} ({PROJECT_STATUS[project.status] ?? project.status})</option>
                        ))}
                      </select>
                    </label>
                    {one.isMotionBrollInsert && (
                      <label>
                        <span>{study?.motion ? "เลือกแทรก 1 ช่วงที่มีคำพูด" : "ใส่ตรงไหน"}</span>
                        <select className="st-in" value={one.targetWindowIndex} onChange={(event) => one.setTargetWindowIndex(Number(event.target.value))}>
                          {Array.from({ length: 8 }, (_, at) => <option key={at} value={at}>ภาพช่วงที่ {at + 1}</option>)}
                        </select>
                      </label>
                    )}
                    <button
                      type="button"
                      className="pk-b2"
                      disabled={applying || !one.selectedProjectId}
                      onClick={() => void one.executeApply({ projectId: one.selectedProjectId, windowIndex: one.targetWindowIndex })}
                    >
                      ใส่ในคลิปนี้
                    </button>
                  </div>
                )}
              </>
            )}
            <p className="st-soft">
              {resourceBadgeLabel(item.resourceBadge)}
              {item.usageCount > 0 && ` · ใช้แล้ว ${item.usageCount.toLocaleString("th-TH")} ครั้ง`}
            </p>
          </div>

          <dl className="st-facts">
            {facts.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
            {one.palette.length > 0 && (
              <div>
                <dt>สีต้นฉบับ</dt>
                <dd className="st-swatches">{one.palette.map((hex) => <span key={hex} title={hex} style={{ background: hex }}><span className="sr-only">{hex}</span></span>)}</dd>
              </div>
            )}
          </dl>

          {item.anatomy.length > 0 && (
            <section className="st-part">
              <h2>คลิปนี้เดินเรื่องยังไง</h2>
              <ol className="st-beats">
                {item.anatomy.map((beat, at) => (
                  <li key={`${beat.atSec}-${at}`}>
                    <span className="st-at">{clock(beat.atSec)}</span>
                    <div>
                      <h3>{beat.label}</h3>
                      <p>{beat.whyItWorks}</p>
                      {beat.linkedInsertSlug && <Link className="pk-lk" href={`/styles/${encodeURIComponent(beat.linkedInsertSlug)}`}>ใช้เฉพาะชิ้นนี้</Link>}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {script && (
            <section className="st-part">
              <div className="st-sec-head">
                <h2>บทตัวอย่าง</h2>
                <button type="button" className="pk-b2" onClick={one.copySampleScript}>คัดลอกบท</button>
              </div>
              <p>บทนี้ให้ดูจังหวะการเล่า เปลี่ยนชื่อ ข้อมูล และตัวเลขเป็นของคุณก่อนใช้</p>
              <p><b>{script.sampleTopic}:</b> {script.structureGuide}</p>
              {script.cueNotes.length > 0 && <ul className="st-cues">{script.cueNotes.map((note) => <li key={note}>{note}</li>)}</ul>}
              <pre className="st-script">{script.sampleScript}</pre>
              <p className="st-soft">กด “ใช้สไตล์นี้” แล้วพิมพ์หัวข้อของคุณบรรทัดเดียว AI เขียนบทใหม่ตามโครงนี้ให้</p>
            </section>
          )}
          <p className="st-soft st-version">{item.batchTitle} · เวอร์ชัน {item.version}</p>
        </div>

        {constituents.length > 0 && (
          <section className="st-part st-pieces">
            <h2>ใช้เฉพาะบางชิ้นก็ได้</h2>
            <p>ฉากโมชันและส่วนเสริมที่อยู่ในสไตล์นี้</p>
            <div className="st-smps">{constituents.map((part, at) => <Sample key={part.slug} item={part} at={at} />)}</div>
          </section>
        )}
      </div>
      {one.lockedOpen && <LockedSheet item={item} opener={opener} onClose={() => one.setLockedOpen(false)} />}
    </StylePaper>
  );
}
