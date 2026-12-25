"use client";

/** Brand and tone of a script in the new look: choosing one, making one, changing one, taking one away. */
import Link from "next/link";
import { useEffect, useRef } from "react";
import { isProfileVersioned, type useBrandProfiles } from "@/app/(dashboard)/hero-script/_components/BrandProfilePanel";
import { KitIcon } from "@/components/create/kit";
import { HERO_SCRIPT_QUICK_PRESETS } from "@/lib/hero-script-presets";
import { CTA_STYLES } from "@/lib/viral-frameworks";
import { Area, Paper } from "./parts";

export type Brands = ReturnType<typeof useBrandProfiles>;
export type Said = { text: string; bad: boolean } | null;

/** Chooses for the next script; a choice closes the sheet. */
export function ChooseBrand({ brands, failed, profileId, preset, onChoose }: {
  brands: Brands;
  /** The list did not come. */
  failed: boolean;
  profileId: string | null;
  preset: string | null;
  onChoose: (profileId: string | null, preset: string | null) => void;
}) {
  const { profiles, loading, fetchProfiles, matchingProfiles, profileQuery, setProfileQuery, setPickerOpen, openEditDialog, setDeleteId } = brands;
  const close = () => setPickerOpen(false);
  const choose = (id: string | null, tone: string | null) => {
    onChoose(id, tone);
    close();
  };
  return (
    <Paper title="แบรนด์และโทน" onClose={close}>
      <div className="hs-pick" role="group" aria-label="โทนสำเร็จรูป">
        <button type="button" data-first aria-pressed={!profileId && !preset} onClick={() => choose(null, null)}>
          <b>ทั่วไป</b><span>ไม่ผูกกับแบรนด์หรือโทนไหน</span>
        </button>
        {HERO_SCRIPT_QUICK_PRESETS.map((one) => (
          <button key={one.key} type="button" aria-pressed={!profileId && preset === one.key} onClick={() => choose(null, one.key)}>
            <b>{one.label}</b><span>{one.tagline}</span>
          </button>
        ))}
      </div>
      <h3 className="hs-sh-h">แบรนด์ของฉัน</h3>
      {profiles.length > 4 && (
        <label className="hs-find">
          <KitIcon name="search" />
          <input type="search" value={profileQuery} onChange={(event) => setProfileQuery(event.target.value)} placeholder="ค้นหาแบรนด์" aria-label="ค้นหาแบรนด์" />
        </label>
      )}
      {loading && profiles.length === 0 && <p>กำลังโหลด</p>}
      {!loading && failed && (
        <p>โหลดแบรนด์ไม่สำเร็จ <button type="button" className="pk-lk" onClick={() => { void fetchProfiles(); }}>ลองอีกครั้ง</button></p>
      )}
      {!loading && !failed && matchingProfiles.length === 0 && (
        <p>{profiles.length === 0 ? "ยังไม่มีแบรนด์ สร้างไว้แล้วครั้งหน้าไม่ต้องบอกซ้ำว่าช่องพูดเรื่องอะไร พูดกับใคร" : "ไม่พบแบรนด์ที่ค้นหา"}</p>
      )}
      <ul className="hs-pick hs-brands">
        {matchingProfiles.map((profile) => (
          <li key={profile.id}>
            <button type="button" aria-pressed={profile.id === profileId} onClick={() => choose(profile.id, null)}>
              <b>{profile.name}</b><span>{profile.niche}</span>
            </button>
            {isProfileVersioned(profile)
              ? <Link className="pk-lk" href={`/brands?brand=${encodeURIComponent(profile.id)}`} aria-label={`แก้ ${profile.name} ในหน้าแบรนด์`}>แก้</Link>
              : (
                <>
                  <button type="button" className="pk-lk" onClick={() => openEditDialog(profile)} aria-label={`แก้ ${profile.name}`}>แก้</button>
                  <button type="button" className="pk-lk" onClick={() => { close(); setDeleteId(profile.id); }} aria-label={`ลบ ${profile.name}`}>ลบ</button>
                </>
              )}
          </li>
        ))}
      </ul>
      {brands.atCap && !loading && !failed && <p>แผน {brands.planLabel} เก็บแบรนด์ได้ {brands.capLabel} แบรนด์</p>}
      <div className="cr-sh-links">
        {brands.atCap
          ? <Link className="pk-lk" href="/pricing">ดูแผนราคา</Link>
          : <button type="button" className="pk-lk" onClick={brands.openCreateDialog}>สร้างแบรนด์แบบย่อ</button>}
        <Link className="pk-lk" href="/brands">ไปหน้าแบรนด์</Link>
      </div>
    </Paper>
  );
}

const FIELDS = [
  { key: "name", label: "ชื่อแบรนด์", hint: "เช่น ช่องการเงิน" },
  { key: "niche", label: "ช่องพูดเรื่องอะไร", hint: "เช่น เล่ากลโกงและคดีดังเรื่องเงิน" },
  { key: "audience", label: "พูดกับใคร", hint: "เช่น มนุษย์เงินเดือน 25-35" },
  { key: "tone", label: "น้ำเสียง", hint: "เช่น เป็นกันเอง ขี้เล่น มีสาระ" },
] as const;

/** Makes a brand by hand or from an example, or changes one of the old kind. */
export function BrandForm({ brands, said, onTry }: { brands: Brands; said: Said; onTry: () => void }) {
  const {
    editingId, formTab, setFormTab, showManualForm, form, setForm, saving, sampleText, setSampleText, sampleUrl, setSampleUrl, analyzing,
    drilldownOpen, setDrilldownOpen, nicheLoading, nicheCards,
  } = brands;
  const inside = useRef<HTMLDivElement>(null);
  const page = drilldownOpen ? "topics" : showManualForm ? "form" : "example";
  const shown = useRef(page);
  useEffect(() => {
    if (shown.current === page) return;
    const from = shown.current;
    shown.current = page;
    // What was pressed is gone: go on at the top of what came. The two ways to fill in the form stay where they are.
    if (from === "topics" || page === "topics" || document.activeElement === document.body || !inside.current?.contains(document.activeElement)) {
      inside.current?.querySelector<HTMLElement>("[data-start]")?.focus();
    }
  }, [page]);
  const close = () => { brands.setDialogOpen(false); brands.setDrilldownOpen(false); brands.resetDialog(); onTry(); };
  const busy = saving || analyzing || nicheLoading;
  const act = (what: () => void) => () => { if (!busy) { onTry(); what(); } };
  const message = said && <p role={said.bad ? "alert" : "status"}>{said.text}</p>;

  return (
    <Paper title={page === "topics" ? "เลือกเรื่องที่แคบลง" : editingId ? "แก้แบรนด์" : "สร้างแบรนด์"} holds={busy} onClose={close}>
      <div ref={inside} className="hs-form">
        {page === "topics" && (
          <>
            <button type="button" className="pk-lk" data-start onClick={() => setDrilldownOpen(false)}>กลับไปกรอกต่อ</button>
            {nicheCards.length === 0 && <p>ยังคิดเรื่องที่แคบกว่านี้ไม่ออก ลองพิมพ์ให้ชัดขึ้น</p>}
            <div className="hs-pick">
              {nicheCards.map((card, index) => (
                <button key={index} type="button" onClick={() => brands.selectNicheCard(card)}>
                  <b>{card.niche}</b>
                  <span>{card.why}</span>
                  <span>พูดกับ {card.audience}</span>
                  <span>เช่น {card.sampleTopics.join(" / ")}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {page !== "topics" && !editingId && (
          <div className="hs-two" role="group" aria-label="วิธีสร้างแบรนด์">
            <button type="button" data-first aria-pressed={formTab === "manual"} onClick={() => setFormTab("manual")}>กรอกเอง</button>
            <button type="button" aria-pressed={formTab === "analyze"} onClick={() => setFormTab("analyze")}>อ่านจากตัวอย่าง</button>
          </div>
        )}
        {page === "example" && (
          <>
            <label className="hs-field">
              <span>ข้อความตัวอย่าง</span>
              <Area rows={4} value={sampleText} onChange={(event) => setSampleText(event.target.value)} placeholder="วางข้อความที่เคยเขียนลงช่อง" />
            </label>
            <label className="hs-field">
              <span>หรือลิงก์ของตัวอย่าง</span>
              <input type="text" inputMode="url" value={sampleUrl} onChange={(event) => setSampleUrl(event.target.value)} placeholder="https://" disabled={!!sampleText.trim()} />
            </label>
            {message}
            <div className="hs-end">
              <button type="button" className="pk-b2" aria-disabled={busy || undefined} onClick={act(() => { void brands.handleAnalyze(); })}>
                {analyzing ? "กำลังอ่าน" : "อ่านตัวอย่างนี้"}
              </button>
            </div>
          </>
        )}
        {page === "form" && (
          <>
            {FIELDS.map((field, index) => (
              <div key={field.key} className="hs-field">
                <label htmlFor={`hs-f-${field.key}`}>{field.label}</label>
                <input
                  id={`hs-f-${field.key}`}
                  type="text"
                  value={form[field.key]}
                  placeholder={field.hint}
                  onChange={(event) => setForm((before) => ({ ...before, [field.key]: event.target.value }))}
                  {...(index === 0 ? { "data-start": true, ...(editingId ? { "data-first": true } : {}) } : {})}
                />
                {field.key === "niche" && (
                  <button type="button" className="pk-lk" aria-disabled={busy || undefined} onClick={act(() => { void brands.handleDrilldown(form.niche); })}>
                    {nicheLoading ? "กำลังคิด" : "ช่วยคิดให้แคบลง"}
                  </button>
                )}
              </div>
            ))}
            <label className="hs-field">
              <span>บอกเพิ่มเรื่องวิธีเขียน</span>
              <Area rows={2} value={form.analysisNotes} onChange={(event) => setForm((before) => ({ ...before, analysisNotes: event.target.value }))} placeholder="เช่น ชอบเปิดด้วยคำถาม" />
            </label>
            <label className="hs-field">
              <span>คำที่ห้ามใช้ คั่นด้วยเครื่องหมาย ,</span>
              <Area rows={1} value={form.bannedWordsText} onChange={(event) => setForm((before) => ({ ...before, bannedWordsText: event.target.value }))} placeholder="เช่น โกหก, หลอกลวง" />
            </label>
            <div className="cr-sh-field">
              <label htmlFor="hs-f-cta">ปิดท้ายคลิป</label>
              <select id="hs-f-cta" value={form.ctaStyle} onChange={(event) => setForm((before) => ({ ...before, ctaStyle: event.target.value }))}>
                {CTA_STYLES.map((one) => <option key={one.key} value={one.key}>{one.label}</option>)}
              </select>
            </div>
            <p>{CTA_STYLES.find((one) => one.key === form.ctaStyle)?.description}</p>
            {message}
            <div className="hs-end">
              <button type="button" className="pk-b2" aria-disabled={busy || undefined} onClick={act(() => { void brands.handleSave(); })}>{saving ? "กำลังบันทึก" : "บันทึก"}</button>
              <button type="button" className="pk-lk" onClick={close}>ยกเลิก</button>
            </div>
          </>
        )}
      </div>
    </Paper>
  );
}

export function RemoveBrand({ brands }: { brands: Brands }) {
  const close = () => brands.setDeleteId(null);
  return (
    <Paper title="นำแบรนด์ออกไหม" holds={brands.deleting} onClose={close}>
      <p>งานที่เคยใช้แบรนด์นี้ยังอยู่ครบ แต่จะเลือกแบรนด์นี้กับงานใหม่ไม่ได้</p>
      <div className="hs-end">
        <button type="button" className="pk-b2" aria-disabled={brands.deleting || undefined} onClick={() => { if (!brands.deleting) void brands.confirmDelete(); }}>
          {brands.deleting ? "กำลังนำออก" : "นำออก"}
        </button>
        <button type="button" className="pk-lk" data-first onClick={close}>เก็บไว้</button>
      </div>
    </Paper>
  );
}
