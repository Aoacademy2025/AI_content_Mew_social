"use client";

/** "แบรนด์ของฉัน" of the new look: one brand at a time, seen on a real clip. What it does lives in `use-brand-library.ts`. */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createFonts } from "@/components/create/create-font";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { useMedia } from "@/components/create/use-calm";
import { anuphan } from "@/components/layout/poster/poster-font";
import { browserStorage } from "@/app/(dashboard)/brands/_components/preview-recovery";
import { useBrandLibrary } from "@/app/(dashboard)/brands/_components/use-brand-library";
import { clearBrandSetupReceipt } from "@/lib/brand-setup-client-state";
import { cn } from "@/lib/utils";
import { BrandForm, type Kit } from "./brand-form";
import { BrandView } from "./brand-view";
import { PaperTabs } from "@/components/style-community/paper-tabs";
import "./brands.css";
import { FirstBrand } from "./first-brand";
import { Choice } from "./parts";

type Stand = "loading" | "failed" | "first" | "view" | "edit";

/** What must be known or answered before anything else on this page. */
function Matters({ kit, locked }: { kit: Kit; locked: boolean }) {
  const { library, busy, completedSetup, pendingSetup, pendingRecoveryOperation, recoverableDraft, returnProjectId, sourceProjectId } = kit;
  if (!library) return null;
  const { cap } = library;
  return (
    <div className="bw-matters">
      {returnProjectId && <Link className="pk-lk" href={kit.backToClip(returnProjectId)}><KitIcon name="back" />กลับคลิปเดิม คลิปนี้ยังใช้แบรนด์รุ่นเดิม</Link>}
      {library.availabilitySelectionRequired && cap !== null && (
        <section className="bw-matter" aria-labelledby="bw-keep">
          <h2 id="bw-keep">เลือก {cap} แบรนด์ที่จะใช้ต่อ</h2>
          <p>แผนตอนนี้มีได้น้อยกว่าที่คุณมีอยู่ คลิปเดิมไม่เปลี่ยน</p>
          <div className="bw-row" role="group" aria-label="แบรนด์ที่จะใช้ต่อ">
            {library.profiles.map((profile) => (
              <Choice key={profile.id} on={kit.availabilityChoice.includes(profile.id)} disabled={busy !== null} label={profile.name} onPick={() => kit.toggleAvailability(profile.id)} />
            ))}
          </div>
          <button type="button" className="pk-b2" disabled={busy !== null || kit.availabilityChoice.length !== cap} onClick={kit.confirmAvailability}>
            {busy === "availability" ? "กำลังบันทึก…" : "ใช้แบรนด์ที่เลือก"}
          </button>
        </section>
      )}
      {completedSetup && !pendingSetup && (
        <div className="bw-matter">
          <p>บันทึกแบรนด์แล้ว{completedSetup.projectId && " และมีคลิปที่สร้างไว้"}</p>
          <div className="bw-less">
            {completedSetup.projectId
              ? <Link className="pk-lk" href={kit.backToClip(completedSetup.projectId)}>ไปที่คลิปนั้น</Link>
              : <button type="button" className="pk-lk" onClick={() => void kit.load(completedSetup.profileId).catch(() => kit.setNotice({ tone: "error", text: "โหลดแบรนด์ไม่สำเร็จ ลองอีกครั้ง" }))}>โหลดแบรนด์อีกครั้ง</button>}
            <button
              type="button" className="pk-lk"
              onClick={() => {
                const storage = browserStorage();
                if (storage && kit.me?.id) clearBrandSetupReceipt(storage, kit.me.id);
                kit.setCompletedSetup(null);
              }}
            >ปิดข้อความ</button>
          </div>
        </div>
      )}
      {pendingSetup && (
        <div className="bw-matter">
          <p>ยังไม่รู้ว่าบันทึก{pendingSetup.payload?.name ? ` “${pendingSetup.payload.name}” ` : "ครั้งก่อน"}สำเร็จไหม ตรวจดูได้เลย จะไม่สร้างแบรนด์หรือคลิปซ้ำ</p>
          <button type="button" className="pk-b2" disabled={busy !== null} onClick={() => void kit.submitSetup(pendingSetup)}>{busy === "setup" ? "กำลังตรวจ…" : "ตรวจการบันทึกครั้งก่อน"}</button>
        </div>
      )}
      {pendingRecoveryOperation && (
        <div className="bw-matter">
          <p>มีภาพที่สั่งลองทำไว้และยังไม่รู้ผล</p>
          <button type="button" className="pk-b2" disabled={busy !== null} onClick={() => void kit.resumePendingBrandPreviewOperation(pendingRecoveryOperation)}>ดูผลภาพที่สั่งไว้</button>
        </div>
      )}
      {kit.editorOpen && recoverableDraft && (
        <div className="bw-matter">
          <p>มีที่แก้ค้างไว้ในเครื่องนี้และยังไม่ได้บันทึก</p>
          <div className="bw-less">
            <button
              type="button" className="pk-b2" disabled={locked}
              onClick={() => {
                kit.setDraft(recoverableDraft.payload);
                kit.setExpectedRevision(recoverableDraft.expectedRevision);
                kit.setRecoverableDraft(null);
              }}
            >ทำต่อจากที่ค้าง</button>
            <button type="button" className="pk-lk" disabled={locked} onClick={kit.clearLocalDraft}>ใช้แบบที่บันทึกแล้ว</button>
          </div>
        </div>
      )}
      {kit.editorOpen && sourceProjectId && (
        <p>กำลังเก็บสไตล์จากคลิปนี้เป็นแบรนด์ ภาพในคลิปไม่ถูกทำใหม่ <Link className="bw-in" href={kit.backToClip(sourceProjectId)}>กลับไปที่คลิป</Link></p>
      )}
      {kit.editorOpen && kit.activeProfile?.frozen && <p>แผนตอนนี้ดูแบรนด์นี้ได้อย่างเดียว</p>}
    </div>
  );
}

/** The one line that says how safe the work is. */
function savedWords({ dirty, localSaved, activeId, sourceProjectId }: Kit): string {
  if (dirty) return localSaved ? "เก็บไว้ในเครื่องแล้ว แต่ยังไม่ได้บันทึก" : "ยังไม่ได้บันทึก";
  return activeId && !sourceProjectId ? "บันทึกแล้ว" : "ยังไม่ได้บันทึก";
}

/** Always in reach under the form. */
function SaveBar({ kit, disabled, onBack }: { kit: Kit; disabled: boolean; onBack: () => void }) {
  const phone = useMedia("(max-width: 760px)");
  const { busy, sourceProjectId, pendingSetup } = kit;
  const off = disabled || kit.payload.name.trim().length === 0;
  const saving = busy === "setup" || busy === "publish";
  return (
    <div className="bw-bar">
      <p className="bw-safe"><b>{kit.payload.name}</b><span>{savedWords(kit)}</span></p>
      {kit.library!.profiles.length > 0 && (
        <button type="button" className="pk-lk" aria-label="กลับไปดูแบรนด์" disabled={busy !== null || !!pendingSetup} onClick={onBack}>กลับ</button>
      )}
      {!phone && <OtherSaves kit={kit} disabled={disabled} off={off} />}
      {sourceProjectId
        ? <GoButton icon="ok" disabled={off} onClick={() => void kit.publishOrCreate(true)}>{saving ? "กำลังบันทึก…" : phone ? "บันทึกใช้กับคลิป" : "บันทึกและใช้กับคลิปนี้"}</GoButton>
        : <GoButton icon="ok" disabled={off} onClick={() => void kit.publishOrCreate(false)}>{saving ? "กำลังบันทึก…" : "บันทึก"}</GoButton>}
    </div>
  );
}

function OtherSaves({ kit, disabled, off }: { kit: Kit; disabled: boolean; off: boolean }) {
  return (
    <>
      {kit.activeId && <button type="button" className="pk-lk" disabled={disabled} onClick={kit.saveDraftOnly}>{kit.busy === "save" ? "กำลังเก็บ…" : "เก็บเป็นร่าง"}</button>}
      {!kit.sourceProjectId && (
        <button type="button" className="pk-b2" disabled={off} onClick={() => void kit.publishOrCreate(true)}>{kit.canCreateVideo ? "บันทึกแล้วสร้างคลิป" : "บันทึกแล้วดูแพ็กเกจ"}</button>
      )}
    </>
  );
}

export default function BrandsPage() {
  const kit = useBrandLibrary();
  const { library, loading, busy, notice, pendingSetup, activeProfile, sourceProjectId } = kit;
  const phone = useMedia("(max-width: 760px)");
  /** Someone asked for the form of a new brand, here or with `?new=1`. */
  const [begun, setBegun] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("new") === "1");
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const view = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const locked = activeProfile?.frozen === true || busy !== null || pendingSetup !== null;
  const disabled = locked || kit.recoverableDraft !== null;
  const held = busy !== null || !!pendingSetup;
  const untouched = library?.profiles.length === 0 && !begun && !kit.dirty && !kit.recoverableDraft && !sourceProjectId && !kit.previewExpanded;
  const stand: Stand = loading ? "loading" : !library ? "failed" : untouched ? "first" : kit.editorOpen || library.profiles.length === 0 ? "edit" : "view";

  // The page changes under the button that was pressed: go on reading from its new headline.
  const before = useRef<Stand>("loading");
  useEffect(() => {
    const from = before.current;
    before.current = stand;
    if (from === stand || from === "loading" || from === "failed" || stand === "loading" || stand === "failed") return;
    (stand === "view" ? heading : title).current?.focus({ preventScroll: true });
    view.current?.scrollTo({ top: 0 });
  }, [stand]);

  /** Back to the brand as it is saved. What was kept in this browser is offered again when it is opened. */
  const close = () => {
    setOpener(document.activeElement as HTMLElement | null);
    kit.navigateFromDraft(() => {
      const profile = activeProfile ?? library?.profiles[0];
      if (profile) kit.openProfile(profile, true);
      kit.setEditorOpen(false);
      setBegun(false);
    });
  };

  const skip = kit.canCreateVideo && <p className="bw-skip"><Link className="pk-lk" href="/video-editor?empty=1">สร้างคลิปก่อน ยังไม่ใช้แบรนด์</Link></p>;
  return (
    <div className={cn("ve-no-padding pk bw", anuphan.variable, createFonts)} data-brands-page={stand}>
      <div ref={view} className="bw-view">
        <div className="bw-page">
          <header className="bw-top lib-mast">
            <h1 className="pk-tt red sm" aria-label="แบรนด์ของฉัน"><Lettering rows={["แบรนด์ของฉัน"]} /></h1>
            <PaperTabs here="brands" />
            {stand !== "failed" && <p>ตั้งครั้งเดียว ทุกคลิปใช้เลย</p>}
          </header>
          {stand === "loading" && (
            <div className="bw-show" aria-busy="true">
              <div className="bw-side"><div className="bw-print bw-wait" /></div>
              <p role="status">กำลังหยิบแบรนด์มาให้</p>
            </div>
          )}
          {stand === "failed" && (
            <div className="bw-fail">
              <h2>เปิดแบรนด์ไม่ได้</h2>
              <p role="alert">{notice?.text ?? "โหลดแบรนด์ไม่สำเร็จ"}</p>
              <p>แบรนด์ที่บันทึกไว้ยังอยู่ครบ</p>
              <GoButton icon="again" onClick={() => { kit.setLoading(true); void kit.load().catch(() => kit.setLoading(false)); }}>ลองอีกครั้ง</GoButton>
            </div>
          )}
          {library && !loading && <Matters kit={kit} locked={locked} />}
          {stand === "first" && (
            <FirstBrand
              kit={kit} held={held}
              onStart={(name) => {
                if (name) kit.setDraft((current) => ({ ...current, name }));
                kit.setEditorOpen(true);
                setBegun(true);
              }}
            >
              {skip}
            </FirstBrand>
          )}
          {stand === "view" && <BrandView kit={kit} held={held} heading={heading} />}
          {stand === "edit" && (
            <>
              <h2 ref={title} tabIndex={-1} className="bw-h2">{kit.activeId ? `แก้ ${activeProfile?.name ?? "แบรนด์"}` : "แบรนด์ใหม่"}</h2>
              <BrandForm key={kit.activeId ?? sourceProjectId ?? "new"} kit={kit} disabled={disabled} />
              {phone && <div className="bw-ends"><OtherSaves kit={kit} disabled={disabled} off={disabled || kit.payload.name.trim().length === 0} /></div>}
            </>
          )}
          {stand === "edit" && !sourceProjectId && skip}
        </div>
      </div>
      <div className="bw-foot">
        <div role="status" className="bw-slot-n">
          {notice && stand !== "failed" && (
            <p className={cn("bw-said", notice.tone === "error" && "bad")}>
              <KitIcon name={notice.tone === "error" ? "x" : "ok"} /><span>{notice.text}</span>
            </p>
          )}
        </div>
        {notice && stand !== "failed" && <button type="button" className="pk-lk bw-hush" onClick={() => kit.setNotice(null)}>ปิด</button>}
        {stand === "edit" && <SaveBar kit={kit} disabled={disabled} onBack={close} />}
      </div>
      {kit.pendingNavigation && (
        <Sheet title="ยังไม่ได้บันทึก" opener={opener} onClose={() => kit.setPendingNavigation(null)}>
          <div className="bw-ask">
            <p>เก็บที่แก้ไว้ในเครื่องนี้ก่อนได้ กลับมาแล้วทำต่อจากเดิม</p>
            {notice?.tone === "error" && <p role="alert" className="bw-bad">{notice.text}</p>}
            <button type="button" className="pk-b2" onClick={() => kit.setPendingNavigation(null)}>แก้ต่อ</button>
            <button type="button" data-first className="pk-b2 bw-yes" onClick={kit.keepDraftAndContinue}>เก็บไว้แล้วไปต่อ</button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
