"use client";

/** One brand in full, as clips get it now, and the others as stamps to pick from. */
import Link from "next/link";
import { useState, type CSSProperties, type RefObject } from "react";
import { GoButton, KitIcon } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { MUSIC_MOOD_LABELS } from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import { describeBrand, useMcpSnippet } from "@/app/(dashboard)/brands/_components/BrandLibraryOverview";
import { useBrandStage } from "@/app/(dashboard)/brands/_components/BrandLiveStage";
import type { BrandProfile, LibraryResponse } from "@/app/(dashboard)/brands/_components/types";
import type { Kit } from "./brand-form";
import { LibraryStage } from "../style-community/library-stage";
import { Print } from "./parts";
import { StageTools } from "./stage-tools";

/** What every new brand starts with: it says nothing about this one. */
const SEEDED_NICHE = "วิดีโอสั้นให้ความรู้และเล่าเรื่อง";

/** The mark of a brand: its logo, or the first letter of its name on its own colour. */
function Mark({ profile, library }: { profile: BrandProfile; library: LibraryResponse }) {
  const { payload, palette } = describeBrand(profile, library);
  const [broken, setBroken] = useState(false);
  const logo = library.brandAssets.find((asset) => asset.id === payload?.brandMark.assetId);
  return (
    <span className="bw-mark" style={{ "--b": palette[1] ?? "#1E7A4C" } as CSSProperties} aria-hidden="true">
      {logo && !broken
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={`/api/user/brand-assets/${logo.id}/image`} alt="" onError={() => setBroken(true)} />
        : <i>{[...profile.name.trim()].find((letter) => /[\p{L}\p{N}]/u.test(letter) && !/[เแโใไ]/.test(letter)) ?? "•"}</i>}
    </span>
  );
}

function BrandCard({ kit, profile, held, heading }: { kit: Kit; profile: BrandProfile; held: boolean; heading: RefObject<HTMLHeadingElement | null> }) {
  const library = kit.library!;
  const { payload, palette, unavailable, voiceLabel, modeLabel } = describeBrand(profile, library);
  const stage = useBrandStage({ draft: payload ?? kit.payload, library, basePackLabel: null });
  const { copiedId, copyMcpSnippet } = useMcpSnippet();
  /** The button that asked to delete, while the question is open. */
  const [asks, setAsks] = useState<HTMLElement | null>(null);
  const waits = kit.recoverableDraft !== null;
  return (
    <>
      <aside className="bw-side" aria-label={`ตัวอย่างคลิปของ ${profile.name}`}>
        <LibraryStage><Print>{stage.renderStageFrame(false, true)}</Print></LibraryStage>
        <div className="bw-side-w"><p className="bw-cap">คลิปที่ใช้แบรนด์นี้</p><StageTools stage={stage} /></div>
      </aside>
      <section className="bw-about" aria-label={`แบรนด์ ${profile.name}`}>
        <div className="bw-card" style={{ "--b": palette[1] ?? "#1E7A4C" } as CSSProperties}>
          <Mark key={profile.id} profile={profile} library={library} />
          <div>
            <h2 ref={heading} tabIndex={-1}>{profile.name}</h2>
            {profile.niche && profile.niche !== SEEDED_NICHE && <p>{profile.niche}</p>}
            <p className="bw-nt">รุ่น {profile.activeRevisionNumber}{unavailable && " · ดูได้อย่างเดียว"}</p>
            <dl>
              <dt>สี</dt><dd className="bw-dots">{palette.slice(0, 3).map((hex, index) => <i key={index} title={hex} style={{ background: hex }} />)}</dd>
              <dt>ภาพ</dt><dd>{stage.isMotion ? modeLabel.replace("Motion · ", "กราฟิก ") : modeLabel}</dd>
              <dt>เสียง</dt><dd>{voiceLabel}</dd>
              <dt>ซับ</dt><dd>{stage.subtitleConfig.fontFamily} {stage.headlineEnabled ? "มีพาดหัว" : "ไม่มีพาดหัว"}</dd>
              <dt>เพลง</dt><dd>{stage.musicMood ? MUSIC_MOOD_LABELS[stage.musicMood] : "เลือกตามเนื้อหา"}</dd>
            </dl>
          </div>
        </div>
        <div className="bw-acts">
          <GoButton
            icon={kit.canCreateVideo ? undefined : "back"} className={kit.canCreateVideo ? undefined : "bw-on-way"}
            disabled={kit.canCreateVideo && (held || unavailable)} onClick={() => kit.useSavedBrand(profile)}
          >
            {kit.busy === "setup" ? "กำลังเปิดคลิป…" : kit.canCreateVideo ? "สร้างคลิปแบรนด์นี้" : "ดูแพ็กเกจเพื่อสร้างคลิป"}
          </GoButton>
          <button type="button" className="pk-b2" disabled={held} onClick={() => kit.openProfile(profile)}>
            {unavailable ? "ดูรายละเอียด" : <><KitIcon name="pen" />แก้แบรนด์</>}
          </button>
        </div>
        {waits && <p className="bw-hint">มีที่แก้ค้างไว้ในเครื่องนี้ กด “แก้แบรนด์” เพื่อทำต่อ</p>}
        <div className="bw-less">
          <Link className="pk-lk" href={`/hero-script?brandId=${encodeURIComponent(profile.id)}`}>เขียนบทด้วยแบรนด์นี้</Link>
          <button type="button" className="pk-lk" disabled={held} onClick={() => void copyMcpSnippet(profile)}>
            {copiedId === profile.id ? <><KitIcon name="ok" />คัดลอกแล้ว</> : "คัดลอกไปใช้กับผู้ช่วย AI"}
          </button>
          <button type="button" className="pk-lk" disabled={held} onClick={(event) => setAsks(event.currentTarget)}>ลบแบรนด์</button>
        </div>
        <p className="sr-only" role="status">{copiedId === profile.id && "คัดลอกข้อความสำหรับผู้ช่วย AI แล้ว"}</p>
      </section>
      {asks && (
        <Sheet title="ลบแบรนด์นี้ไหม" opener={asks} onClose={() => setAsks(null)}>
          <div className="bw-ask">
            <p><b>{profile.name}</b> จะหายไปจากหน้านี้ คลิปที่ทำไว้แล้วยังอยู่ครบ</p>
            <button type="button" data-first className="pk-b2" onClick={() => setAsks(null)}>เก็บไว้</button>
            <button type="button" className="pk-b2 bw-yes" disabled={held} onClick={() => { setAsks(null); void kit.archiveProfile(profile); }}>ลบเลย</button>
          </div>
        </Sheet>
      )}
    </>
  );
}

export function BrandView({ kit, held, heading }: { kit: Kit; held: boolean; heading: RefObject<HTMLHeadingElement | null> }) {
  const library = kit.library!;
  const { profiles, cap } = library;
  const shown = profiles.find((profile) => profile.id === kit.activeId) ?? profiles[0];
  const pick = (profile: BrandProfile) => {
    kit.openProfile(profile, true);
    kit.setEditorOpen(false);
  };
  return (
    <div className="bw-show">
      <BrandCard key={shown.id} kit={kit} profile={shown} held={held} heading={heading} />
      <section className="bw-all" aria-label="แบรนด์ทั้งหมด">
        <h2>{profiles.length} แบรนด์{cap !== null && ` จาก ${cap} ที่แผนนี้มีได้`}</h2>
        <div className="bw-stamps" role="group" aria-label="เลือกดูแบรนด์">
          {profiles.length > 1 && profiles.map((profile) => (
            <button key={profile.id} type="button" className="bw-stamp" aria-pressed={profile.id === shown.id} disabled={held} onClick={() => pick(profile)}>
              <Mark profile={profile} library={library} /><span>{profile.name}</span>
            </button>
          ))}
          <button type="button" className="pk-b2" disabled={held || !library.canCreate} onClick={() => kit.startNew()}><KitIcon name="plus" />เพิ่มแบรนด์</button>
        </div>
        {!library.canCreate && <p>ครบตามแผนแล้ว <Link className="bw-in" href="/pricing?source=brands_cap">ดูแผนที่มีได้มากกว่านี้</Link></p>}
      </section>
    </div>
  );
}
