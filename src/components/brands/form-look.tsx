"use client";

/** The first two sections of a brand: what it is called and looks like, and the pictures in its clips. */
import { useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import { useHexField } from "@/app/(dashboard)/brands/_components/BrandColorPaletteEditor";
import { useMotionPoster } from "@/app/(dashboard)/brands/_components/BrandVisualCards";
import {
  CURATED_BRAND_SWATCHES, MOTION_MASCOT_META, MOTION_THEME_DISPLAY_ORDER, MOTION_THEME_META, PALETTE_SLOT_LABELS,
} from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import { BRAND_MARK_POSITIONS } from "@/app/(dashboard)/brands/_components/use-brand-workspace";
import type { BrandPayload } from "@/app/(dashboard)/brands/_components/types";
import { normalizeHexColor } from "@/lib/hex-color";
import { stylePackSample } from "@/lib/style-pack-samples";
import { cn } from "@/lib/utils";
import type { FormProps } from "./brand-form";
import { LookTrial } from "./look-trial";
import { Choice, Field, Group, More, Pro, Range, Switch } from "./parts";

const ROLES = ["พื้นหลัง", "สีหลัก", "สีเน้น"];

function ColourSlot({ value, index, active, disabled, onFocus, onApply }: {
  value: string;
  index: number;
  active: boolean;
  disabled: boolean;
  onFocus: () => void;
  onApply: (hex: string) => void;
}) {
  const { draft, setDraft, showError, setShowError, normalized, apply } = useHexField(value, onApply);
  const id = `brand-colour-${index}`;
  const wrong = showError && !normalized;
  return (
    <div className={cn("bw-slot", active && "on")}>
      <button
        type="button" style={{ background: normalizeHexColor(value) ?? "#151515" }} disabled={disabled}
        aria-pressed={active} aria-label={`แก้${ROLES[index] ?? `สีที่ ${index + 1}`}`} onClick={onFocus}
      />
      <label htmlFor={id}>{ROLES[index] ?? `สีที่ ${index + 1}`}</label>
      <input
        id={id} value={draft} autoCapitalize="characters" autoComplete="off" spellCheck={false} disabled={disabled} placeholder="#0EA5E9"
        aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}-wrong` : undefined}
        onFocus={onFocus}
        onChange={(event) => { setDraft(event.target.value.toUpperCase()); setShowError(false); }}
        // A whole colour that was typed is kept, also without Enter.
        onBlur={() => { if (normalized && normalized !== normalizeHexColor(value)) apply(); else setShowError(Boolean(draft.trim()) && !normalized); }}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); apply(); } }}
      />
      {wrong && <p id={`${id}-wrong`} role="alert">ใส่รหัสสีแบบ #0EA5E9</p>}
    </div>
  );
}

export function NameSection({ kit, desk, disabled }: FormProps) {
  const { editable } = desk;
  const file = useRef<HTMLInputElement>(null);
  const [slot, setSlot] = useState(1);
  const palette = editable.visual.palette;
  const at = Math.min(slot, Math.max(0, palette.length - 1));
  const paint = (index: number, hex: string) => kit.updateVisual("palette", palette.map((item, place) => (place === index ? hex : item)));
  const mark = editable.brandMark;
  const logo = kit.library!.brandAssets.find((asset) => asset.id === mark.assetId) ?? null;
  return (
    <>
      <Field id="brand-name" label="ชื่อแบรนด์">
        <input
          id="brand-name" className="bw-tx big" value={editable.name} maxLength={80} disabled={disabled} autoComplete="off"
          placeholder="ชื่อร้านหรือชื่อช่อง" onChange={(event) => desk.setName(event.target.value)}
        />
      </Field>

      <Group label={<>โลโก้ {!kit.allowLogoExport && <Pro />}</>} className="bw-logo">
        <span className="bw-face">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={`/api/user/brand-assets/${logo.id}/image`} alt={`โลโก้ ${logo.name}`} /> : <KitIcon name="logo" />}
        </span>
        <button type="button" className="pk-b2" disabled={disabled || kit.busy === "brand-mark"} onClick={() => file.current?.click()}>
          {kit.busy === "brand-mark" ? "กำลังใส่โลโก้…" : logo ? "เปลี่ยนโลโก้" : "ใส่โลโก้"}
        </button>
        <input
          ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="ไฟล์โลโก้"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            if (picked) void kit.uploadBrandMark(picked);
            event.target.value = "";
          }}
        />
        {kit.library!.brandAssets.length > 0 && (
          <select
            id="brand-mark-asset" className="bw-tx" aria-label="เลือกโลโก้ที่เคยใส่ไว้" value={logo?.id ?? ""} disabled={disabled}
            onChange={(event) => desk.selectBrandMark(event.target.value || null)}
          >
            <option value="">ไม่ใส่โลโก้</option>
            {kit.library!.brandAssets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
          </select>
        )}
      </Group>
      {mark.assetId && (
        <Switch id="brand-mark-enabled" on={mark.enabled} disabled={disabled} label="แสดงโลโก้บนคลิป" onChange={(enabled) => desk.patchBrandMark({ enabled })} />
      )}

      <Group label="สีแบรนด์" note="ใช้เป็นโทนของภาพและกราฟิกในคลิป" className="bw-colours">
        <div className="bw-slots">
          {palette.slice(0, 3).map((hex, index) => (
            <ColourSlot
              key={index} value={hex} index={index} active={at === index} disabled={disabled}
              onFocus={() => setSlot(index)} onApply={(next) => paint(index, next)}
            />
          ))}
        </div>
        <p className="bw-nt">จิ้มเพื่อเปลี่ยน{PALETTE_SLOT_LABELS[at] ? ROLES[at] : `สีที่ ${at + 1}`}</p>
        <div className="bw-chips">
          {CURATED_BRAND_SWATCHES.map((hex) => (
            <Dot key={hex} hex={hex} on={normalizeHexColor(palette[at] ?? "") === hex} disabled={disabled} label={`เลือกสี ${hex}`} onPick={() => paint(at, hex)} />
          ))}
        </div>
      </Group>

      <More label="ตำแหน่งและขนาดโลโก้">
        {!mark.enabled && <p>ใส่โลโก้และเปิดให้แสดงก่อน แล้วค่อยปรับตรงนี้</p>}
        <Group label="วางไว้มุมไหน">
          {BRAND_MARK_POSITIONS.map(([position, label]) => (
            <Choice key={position} on={mark.position === position} disabled={disabled || !mark.enabled} label={label} onPick={() => desk.patchBrandMark({ position })} />
          ))}
        </Group>
        <Range id="brand-mark-size" label="ขนาดโลโก้" min={8} max={30} value={mark.sizePct} disabled={disabled || !mark.enabled} onChange={(sizePct) => desk.patchBrandMark({ sizePct })} />
        <Range
          id="brand-mark-opacity" label="ความชัดของโลโก้" min={25} max={100} value={Math.round(mark.opacity * 100)}
          disabled={disabled || !mark.enabled} onChange={(percent) => desk.patchBrandMark({ opacity: percent / 100 })}
        />
      </More>
    </>
  );
}

/** A colour to pick: a small square in a place large enough for a finger. */
export function Dot({ hex, on, disabled, label, onPick }: { hex: string; on: boolean; disabled: boolean; label: string; onPick: () => void }) {
  return (
    <button type="button" className="bw-dot" aria-pressed={on} aria-label={label} disabled={disabled} onClick={onPick}>
      <i style={{ background: hex }} />{on && <KitIcon name="ok" />}
    </button>
  );
}

function ThemePrint({ id, desk, disabled }: { id: (typeof MOTION_THEME_DISPLAY_ORDER)[number]; desk: FormProps["desk"]; disabled: boolean }) {
  const on = desk.activeMotionTheme === id;
  const { canvasRef, setHovered } = useMotionPoster({
    themeId: id, selected: on, palette: desk.editable.visual.palette, fontFamily: desk.subtitleConfig.fontFamily,
    accentColor: desk.subtitleConfig.accentColor, mascot: desk.activeMotionMascot,
  });
  const meta = MOTION_THEME_META[id];
  return (
    <button
      type="button" className="bw-pk" aria-pressed={on} disabled={disabled} onClick={() => desk.selectMotionTheme(id)}
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setHovered(true)} onBlur={() => setHovered(false)}
    >
      <span className="bw-pic wide"><canvas ref={canvasRef} width={216} height={288} aria-hidden="true" />{on && <KitIcon name="ok" />}</span>
      <b>{meta.shortLabel}</b><span>{meta.bestFor}</span>
    </button>
  );
}

function PackPrint({ pack, on, disabled, onPick }: {
  pack: { id: NonNullable<BrandPayload["visual"]["stylePackId"]>; thaiLabel: string; tagline: string; sampleImage: string };
  on: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const picture = stylePackSample(pack.id)?.imageUrl ?? pack.sampleImage;
  return (
    <button type="button" className="bw-pk" aria-pressed={on} disabled={disabled} onClick={onPick}>
      <span className="bw-pic wide">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {picture && !broken ? <img src={picture} alt="" loading="lazy" onError={() => setBroken(true)} /> : <KitIcon name="clips" className="none" />}
        {on && <KitIcon name="ok" />}
      </span>
      <b>{pack.thaiLabel}</b><span>{pack.tagline}</span>
    </button>
  );
}

export function PictureSection({ kit, desk, disabled }: FormProps) {
  const library = kit.library!;
  const { editable, effectiveSource, isMotionMode, visiblePacks, showAllPacks, setShowAllPacks } = desk;
  const visual = editable.visual;
  const stock = effectiveSource === "stock" || effectiveSource === "automix";
  const pro = !library.imageAccess.canUse && <Pro />;
  const trialFirst = effectiveSource === "kie-image" || Boolean(kit.sourceProjectId);
  return (
    <>
      <Group label="ในคลิปใช้ภาพแบบไหน" note="เป็นค่าเริ่มต้นของคลิปใหม่ เปลี่ยนทีละคลิปได้" className="bw-col">
        <Choice on={effectiveSource === "motion"} disabled={disabled} label="กราฟิกเคลื่อนไหว" note="ใช้สีแบรนด์ให้เอง ไม่ใช้เครดิต" onPick={() => desk.selectVisualMode("motion")} />
        <Choice on={stock} disabled={disabled} label="วิดีโอและภาพจากคลัง" note="เลือกชุดสไตล์ได้ ผสมภาพ AI ก็ได้" onPick={() => desk.selectVisualMode("stock")} />
        <Choice on={effectiveSource === "kie-image"} disabled={disabled} label={<>ภาพ AI ของแบรนด์ {pro}</>} note="ทำภาพใหม่ให้ทุกฉาก" onPick={() => desk.selectVisualMode("kie-image")} />
      </Group>
      {stock && (
        <Group label="ภาพจากคลัง">
          <Choice on={effectiveSource === "stock"} disabled={disabled} label="จากคลังอย่างเดียว ไม่ใช้เครดิต" onPick={() => desk.selectVisualMode("stock")} />
          <Choice on={effectiveSource === "automix"} disabled={disabled} label={<>ผสมภาพ AI {pro}</>} onPick={() => desk.selectVisualMode("automix")} />
        </Group>
      )}
      {isMotionMode ? (
        <>
          <Group label="แบบกราฟิก" note="ชี้หรือกดเพื่อดูภาพขยับ" className="bw-pks">
            {MOTION_THEME_DISPLAY_ORDER.map((id) => <ThemePrint key={id} id={id} desk={desk} disabled={disabled} />)}
          </Group>
          <Group label="ตัวละครประจำช่อง">
            {MOTION_MASCOT_META.map((mascot) => (
              <Choice key={mascot.id} on={desk.activeMotionMascot === mascot.id} disabled={disabled} label={mascot.label} onPick={() => desk.selectMotionMascot(mascot.id)} />
            ))}
          </Group>
        </>
      ) : (
        <>
          <Group
            label="ชุดสไตล์" note="ได้แนวภาพ สี ซับ และจังหวะตัดไปพร้อมกัน" className="bw-pks"
            side={<button type="button" className="pk-lk" disabled={disabled} onClick={() => setShowAllPacks(!showAllPacks)}>{showAllPacks ? "ดูเฉพาะที่แนะนำ" : `ดูทั้งหมด ${library.stylePacks.length} ชุด`}</button>}
          >
            {visiblePacks.map((pack) => <PackPrint key={pack.id} pack={pack} on={desk.selectedPack?.id === pack.id} disabled={disabled} onPick={() => kit.selectStylePack(pack.id)} />)}
          </Group>
          <More label={`เลือกแนวภาพเอง ${library.visualFormats.length} แนว`}>
            <p>เปลี่ยนแค่แนวภาพ สี เสียง ซับ และจังหวะยังเป็นของชุดสไตล์เดิม</p>
            <div className="bw-pks" role="group" aria-label="แนวภาพ">
              {library.visualFormats.map((format) => {
                const on = visual.primaryVisualFormatId === format.id;
                return (
                  <button key={format.id} type="button" className="bw-pk" aria-pressed={on} disabled={disabled} onClick={() => kit.selectVisualFormat(format.id)}>
                    <span className="bw-pic wide">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {format.previewUrl ? <img src={format.previewUrl} alt="" loading="lazy" /> : <KitIcon name="clips" className="none" />}
                      {on && <KitIcon name="ok" />}
                    </span>
                    <b>{format.label}</b><span>{format.description}</span>
                  </button>
                );
              })}
            </div>
          </More>
        </>
      )}
      {trialFirst && <LookTrial kit={kit} disabled={disabled} />}
      <More label="อารมณ์ภาพ และให้ AI ช่วยแนะนำ">
        <Field id="brand-visual-personality" label="บุคลิกของภาพ">
          <input id="brand-visual-personality" className="bw-tx" value={visual.personality} maxLength={500} disabled={disabled} placeholder="เช่น คมชัด สว่าง เงานุ่ม" onChange={(event) => kit.updateVisual("personality", event.target.value)} />
        </Field>
        <Field id="brand-treatment-policy" label="แนวเล่าเรื่องของแต่ละคลิป">
          <select id="brand-treatment-policy" className="bw-tx" value={visual.treatmentPolicy} disabled={disabled} onChange={(event) => desk.selectTreatmentPolicy(event.target.value)}>
            <option value="adaptive">ให้ AI เลือกตามเนื้อหา</option>
            <option value="locked">ใช้แนวเดิมทุกคลิป</option>
          </select>
        </Field>
        {visual.treatmentPolicy === "locked" && (
          <Field id="brand-locked-treatment" label="แนวที่ใช้ทุกคลิป">
            <select
              id="brand-locked-treatment" className="bw-tx" value={visual.lockedTreatmentPresetId ?? ""} disabled={disabled}
              onChange={(event) => kit.updateVisual("lockedTreatmentPresetId", event.target.value as BrandPayload["visual"]["lockedTreatmentPresetId"])}
            >
              {!visual.lockedTreatmentPresetId && <option value="" disabled>เลือกแนวเล่าเรื่อง</option>}
              {library.treatmentPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
            </select>
          </Field>
        )}
        <Field id="brand-visual-notes" label="อยากให้ภาพเป็นอย่างไรอีก">
          <textarea id="brand-visual-notes" className="bw-tx" rows={3} value={visual.visualNotes} maxLength={800} disabled={disabled} placeholder="เช่น ถ่ายใกล้ ไม่เอาพื้นหลังรก" onChange={(event) => kit.updateVisual("visualNotes", event.target.value)} />
        </Field>
        <p>AI ดูจากเรื่องที่ทำและคนที่อยากให้ดู แล้วเสนอสีกับแนวภาพให้ดูก่อน ค่าเดิมไม่เปลี่ยนจนกว่าคุณจะกดใช้</p>
        <button type="button" className="pk-b2" disabled={desk.helperDisabled} onClick={kit.askVisualHelper}>{kit.busy === "helper" ? "กำลังคิดให้…" : "ให้ AI แนะนำแนวภาพ"}</button>
        {(!editable.niche.trim() || !editable.audience.trim()) && <p className="bw-hint">กรอกเรื่องที่ทำและคนที่อยากให้ดูในหัวข้อ “แนวบทพูด” ก่อน</p>}
        {kit.proposal && (
          <div className="bw-offer">
            <p><b>AI แนะนำ: {desk.proposedFormatLabel}</b></p>
            <span className="bw-dots">{kit.proposal.palette.map((hex, index) => <i key={index} style={{ background: hex }} />)}</span>
            {kit.proposal.rationale && <p>{kit.proposal.rationale}</p>}
            <button type="button" className="pk-b2" disabled={disabled} onClick={() => kit.applyProposal(kit.proposal!)}>ใช้คำแนะนำนี้</button>
          </div>
        )}
      </More>
      {!trialFirst && <LookTrial kit={kit} disabled={disabled} />}
    </>
  );
}
