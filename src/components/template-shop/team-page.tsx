"use client";

/** The templates before they are sold, for the product team only. */
import { KitIcon } from "@/components/create/kit";
import { PaperTabs } from "@/components/style-community/paper-tabs";
import type { TeamItems } from "./items";
import { BoxArt, Page, Title } from "./parts";
import { Print } from "./print";

export default function TeamPage({ items }: { items: TeamItems }) {
  return (
    <Page name="team">
      <div className="tp-page">
        <div className="tp-tabs"><PaperTabs here="templates" /></div>
        <section className="tp-side">
          <Title rows={["เทมเพลต"]} />
          <p className="tp-say"><b>เฉพาะทีมมิว</b>ดูตัวอย่างแล้วดาวน์โหลด ZIP ได้โดยไม่หักเครดิต ชุดทดสอบนี้ยังไม่เปิดขาย กรุณาเก็บไฟล์ไว้ภายในทีม</p>
          <p className="tp-say">แตกไฟล์ในโฟลเดอร์ใหม่ เปิด README.md แล้วทำตามขั้นตอนสำหรับ Claude Code หรือ Codex บน Mac หรือ Windows</p>
        </section>
        <section className="tp-wall" aria-label="ชุดทดสอบ">
          {!items.length && <div className="tp-none"><BoxArt /><div role="status"><h2>ยังไม่มีชุดทดสอบพร้อมให้ดาวน์โหลด</h2></div></div>}
          <div className="tp-grid tp-team">
            {items.map(({ id, template, version, zipBytes }, index) => (
              <article key={id} className="tp-item">
                <Print src={`/api/templates/${encodeURIComponent(id)}/preview`} title={template.title} place={index} />
                <h2>{template.title}</h2>
                <p className="tp-label">{String(template.launchNumber).padStart(2, "0")} · {template.category} · v{version}</p>
                <a className="pk-b2" href={`/api/templates/${encodeURIComponent(id)}/download`} download aria-label={`ดาวน์โหลด ZIP ${template.title}`}>
                  <KitIcon name="down" />ZIP {(zipBytes / 1048576).toFixed(1)} MB
                </a>
                <details>
                  <summary>สิ่งที่ต้องเตรียม</summary>
                  <p>{template.requirements}</p>
                  <p>{template.tools}</p>
                </details>
              </article>
            ))}
          </div>
        </section>
      </div>
    </Page>
  );
}
