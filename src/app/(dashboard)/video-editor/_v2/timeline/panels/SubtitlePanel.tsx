"use client";

/**
 * Panel ซับ (Task 5):
 * - Three subtabs matching the approved design: แบบซับ / หน้าตา / จังหวะคำ
 * - Scope ("ใช้กับ": ทุกแผ่น / เฉพาะซับ N) — single caption cards only override colours; weight, size, height are for all
 * - Real subtitle previews drawn by `renderSubEl`
 * - Under `MoreSettings` ("ปรับเพิ่ม"): saved looks, "แบบของคลิปนี้", quick styles, remaining presets (editable + built-in),
 *   full text effects list, font, exact size 30–160, exact height 10–95%, outline + thickness, shadow,
 *   keyword highlight, point numbers, stat cards
 */
import { useMemo, useState } from "react";
import type { SubtitleFontWeight } from "@/lib/subtitle-font-weight";
import type { SubTextEffect } from "../../../_components/types";
import {
  BUILT_IN_EFFECT_PRESETS_DATA,
  EDITABLE_EFFECT_PRESETS_DATA,
  EFFECTS_DATA,
  FONTS_LIST,
  LOCKED_ACCENT_PRESETS,
  LOCKED_COLOR_PRESETS,
  LOCKED_EFFECT_PRESETS,
  PRESETS_DATA,
  V2_CARD_LEN_OPTIONS,
  V2_QUICK_STYLES,
  resolveV2FontWeight,
  subtitleFontOption,
  type V2CardLen,
} from "../../subtitle-style";
import { MoreSettings } from "../MoreSettings";
import type { PanelProps } from "../types";
import {
  DragSlider,
  MiniClipSample,
  PanelSwitch,
  SavedLooksSection,
  SubtitleBandSample,
  sampleCaptionText,
  sampleSentenceText,
  useClipSampleBackdrop,
} from "./panel-shared";
import "./looks.css";

type SubTab = 0 | 1 | 2;

const MAIN_PRESET_COUNT = 8;
const MAIN_EFFECT_IDS: readonly SubTextEffect[] = ["pop", "bounce", "fade", "karaoke", "slide"];

const EFFECT_ARROW: Partial<Record<SubTextEffect, string>> = {
  pop: "M4 4h7L8.500 6.500l3 3-2 2-3-3L4 11zM20 20h-7l2.500-2.500-3-3 2-2 3 3L20 13z",
  bounce: "M4 4h7L8.500 6.500l3 3-2 2-3-3L4 11zM20 20h-7l2.500-2.500-3-3 2-2 3 3L20 13z",
  karaoke: "M21 12L13 4.500V9H3v6h10v4.500z",
  highlight: "M21 12L13 4.500V9H3v6h10v4.500z",
  typewriter: "M2 9.500h3.500v5H2zM7.500 9.500H11v5H7.500zM14 3h5v2.500h-1.300v13H19V21h-5v-2.500h1.300v-13H14z",
  slide: "M12 3L4.500 11H9V21h6V11h4.500z",
};

const TEXT_SWATCHES: readonly { hex: string; label: string }[] = [
  { hex: "#FFFFFF", label: "ขาว" },
  { hex: "#FFE500", label: "เหลือง" },
  { hex: "#FF8A3C", label: "ส้ม" },
  { hex: "#FF3D1F", label: "แดง" },
  { hex: "#38BDF8", label: "ฟ้า" },
  { hex: "#000000", label: "ดำ" },
];

const ACCENT_SWATCHES: readonly { hex: string; label: string }[] = [
  { hex: "#FFE500", label: "เหลือง" },
  { hex: "#F87171", label: "แดงอ่อน" },
  { hex: "#34D399", label: "เขียว" },
  { hex: "#38BDF8", label: "ฟ้า" },
  { hex: "#FF3D1F", label: "แดง" },
  { hex: "#FFFFFF", label: "ขาว" },
];

const QUICK_SIZES: readonly { label: string; size: number; matches: (px: number) => boolean }[] = [
  { label: "เล็ก", size: 56, matches: (px) => px <= 66 },
  { label: "กลาง", size: 80, matches: (px) => px > 66 && px <= 94 },
  { label: "ใหญ่", size: 108, matches: (px) => px > 94 },
];

const POSITION_STOPS: readonly { label: string; pos: number; matches: (pos: number) => boolean }[] = [
  { label: "บน", pos: 20, matches: (pos) => pos <= 30 },
  { label: "กลาง", pos: 55, matches: (pos) => pos > 30 && pos <= 62 },
  { label: "ล่าง", pos: 82, matches: (pos) => pos > 62 },
];

const WEIGHTS: readonly { weight: SubtitleFontWeight; label: string }[] = [
  { weight: 400, label: "บาง" },
  { weight: 600, label: "ปกติ" },
  { weight: 900, label: "หนา" },
];

function previewWordsForCardLen(text: string, len: V2CardLen): string {
  if (len === "sentence") return text;
  const maxWords = Number.parseInt(len, 10);
  if (!Number.isFinite(maxWords) || maxWords <= 0) return text;
  try {
    const seg = new Intl.Segmenter("th", { granularity: "word" });
    const tokens = [...seg.segment(text)].map((part) => part.segment).filter((part) => part.trim().length > 0);
    if (tokens.length <= maxWords) return text;
    return tokens.slice(0, maxWords).join("");
  } catch {
    return text.split(/\s+/).slice(0, maxWords).join(" ") || text;
  }
}

export function SubtitlePanel({ model, phone }: PanelProps) {
  const { subtitle, rows, selection, drag, say } = model;
  const { look, scope, colors } = subtitle;
  const [subTab, setSubTab] = useState<SubTab>(0);

  const backdrop = useClipSampleBackdrop(model);
  const captionText = sampleCaptionText(model);
  const sentenceText = sampleSentenceText(model);

  const chosenCard = selection?.row === "captions"
    ? rows.captions.cards.find((card) => card.id === selection.id) ?? null
    : null;
  const chosenNumber = chosenCard?.number ?? null;

  const effectLocked = LOCKED_EFFECT_PRESETS.includes(look.preset);
  const textColorLocked = LOCKED_COLOR_PRESETS.includes(look.preset);
  const accentColorLocked = LOCKED_ACCENT_PRESETS.includes(look.preset);

  const mainPresets = useMemo(() => PRESETS_DATA.slice(0, MAIN_PRESET_COUNT), []);
  const mainPresetSet = useMemo(() => new Set(mainPresets.map((item) => item.value)), [mainPresets]);
  const extraEditablePresets = useMemo(
    () => EDITABLE_EFFECT_PRESETS_DATA.filter((item) => !mainPresetSet.has(item.value)),
    [mainPresetSet],
  );
  const extraBuiltInPresets = useMemo(
    () => BUILT_IN_EFFECT_PRESETS_DATA.filter((item) => !mainPresetSet.has(item.value)),
    [mainPresetSet],
  );
  const mainEffects = useMemo(
    () => MAIN_EFFECT_IDS.map((id) => EFFECTS_DATA.find((ef) => ef.value === id)!).filter(Boolean),
    [],
  );

  const currentWeight = resolveV2FontWeight(look);
  const hasCardColorOverride = scope.value === "one" && (
    colors.textColor.toLowerCase() !== look.textColor.toLowerCase()
    || colors.accentColor.toLowerCase() !== look.accentColor.toLowerCase()
  );

  const handleSelectEffect = (effect: SubTextEffect) => {
    if (effectLocked) {
      say("แบบซับนี้มีเอฟเฟกต์ในตัว เปลี่ยนไม่ได้");
      return;
    }
    subtitle.set({ effect });
  };

  const handleSelectColor = (which: "textColor" | "accentColor", hex: string) => {
    if (which === "textColor" && textColorLocked) {
      say("แบบซับนี้กำหนดสีตัวอักษรในตัว เปลี่ยนไม่ได้");
      return;
    }
    if (which === "accentColor" && accentColorLocked) {
      say("แบบซับนี้กำหนดสีคำเด่นในตัว เปลี่ยนไม่ได้");
      return;
    }
    subtitle.setColor(which, hex);
  };

  const renderEffectsRow = (list: typeof EFFECTS_DATA, gridClass: string) => (
    <div className={gridClass} role="group" aria-label="การขยับของคำ">
      {list.map((ef) => {
        const active = !effectLocked && look.effect === ef.value;
        return (
          <button
            key={ef.value}
            type="button"
            className="te-lk-tile"
            data-te-control={`sub-effect-${ef.value}`}
            aria-pressed={active}
            aria-disabled={effectLocked || undefined}
            aria-label={ef.label}
            title={ef.desc}
            onClick={() => handleSelectEffect(ef.value)}
          >
            <span className="te-lk-bx te-lk-bx-fx">
              <SubtitleBandSample
                backdrop={backdrop}
                look={{ ...look, effect: ef.value }}
                text={captionText}
                textColor={colors.textColor}
                accentColor={colors.accentColor}
                frame={15}
                zoom={1.08}
                iconPath={EFFECT_ARROW[ef.value]}
              />
            </span>
            <span className="te-lk-tile-lbl">
              {ef.label}
            </span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="te-lk" data-panel="subtitle" data-phone={phone ? "true" : undefined}>
      {/* Top row: 3 subtabs + scope ("ใช้กับ") */}
      <div className="te-lk-ph">
        <div className="te-lk-sg" role="group" aria-label="หมวดซับ">
          {(["แบบซับ", "หน้าตา", "จังหวะคำ"] as const).map((label, index) => (
            <button
              key={label}
              type="button"
              data-te-control={`sub-tab-${index}`}
              aria-pressed={subTab === index}
              onClick={() => setSubTab(index as SubTab)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="te-lk-sg" role="group" aria-label="ใช้กับ">
          <span className="te-lk-sg-label">ใช้กับ</span>
          <button
            type="button"
            data-te-control="sub-scope-all"
            aria-pressed={scope.value === "all"}
            onClick={() => scope.set("all")}
          >
            ทุกแผ่น
          </button>
          <button
            type="button"
            data-te-control="sub-scope-one"
            aria-pressed={scope.value === "one"}
            aria-disabled={!scope.one.available || undefined}
            onClick={() => {
              if (!scope.one.available) say(scope.one.reason);
              else scope.set("one");
            }}
          >
            {chosenNumber !== null ? `เฉพาะซับ ${chosenNumber}` : "เฉพาะแผ่นนี้"}
          </button>
          {hasCardColorOverride && (
            <button
              type="button"
              className="te-lk-btn"
              data-te-control="sub-scope-reset"
              style={{ marginLeft: 6 }}
              onClick={() => {
                subtitle.setColor("textColor", look.textColor);
                subtitle.setColor("accentColor", look.accentColor);
              }}
            >
              คืนค่าเดิม
            </button>
          )}
        </div>
      </div>

      {/* Subtab 0: แบบซับ */}
      {subTab === 0 && (
        <>
          <div className={phone ? "te-lk-grid2" : "te-lk-grid4"} role="group" aria-label="แบบซับ">
            {mainPresets.map((preset) => {
              const active = look.preset === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  className="te-lk-tile"
                  data-te-control={`sub-preset-${preset.value}`}
                  aria-pressed={active}
                  aria-label={preset.label}
                  title={preset.label}
                  onClick={() => subtitle.set({ preset: preset.value })}
                >
                  <span className="te-lk-bx te-lk-bx-band">
                    <SubtitleBandSample
                      backdrop={backdrop}
                      look={{ ...look, preset: preset.value }}
                      text={captionText}
                      textColor={colors.textColor}
                      accentColor={colors.accentColor}
                    />
                  </span>
                  <span className="te-lk-tile-lbl">
                    {preset.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="te-lk-stack-tight">
            <div className="te-lk-row-between">
              <h3>การขยับของคำ</h3>
              {effectLocked && <span className="te-lk-quiet">แบบซับนี้มีเอฟเฟกต์ในตัว</span>}
            </div>
            {renderEffectsRow(mainEffects, "te-lk-grid5")}
          </div>
        </>
      )}

      {/* Subtab 1: หน้าตา */}
      {subTab === 1 && (
        <>
          <div className="te-lk-appear">
            <div>
              <h3>ตำแหน่ง</h3>
              <div className="te-lk-pos-row" role="group" aria-label="ตำแหน่งซับ">
                {POSITION_STOPS.map((stop) => {
                  const active = stop.matches(look.verticalPos);
                  return (
                    <button
                      key={stop.label}
                      type="button"
                      className="te-lk-tile"
                      data-te-control={`sub-pos-${stop.pos}`}
                      aria-pressed={active}
                      aria-label={`ตำแหน่งซับ ${stop.label}`}
                      onClick={() => subtitle.set({ verticalPos: stop.pos })}
                    >
                      <span className="te-lk-bx te-lk-bx-portrait">
                        <MiniClipSample
                          backdrop={backdrop}
                          subtitleLook={{ ...look, verticalPos: stop.pos }}
                          subtitleText={captionText}
                          textColor={colors.textColor}
                          accentColor={colors.accentColor}
                          showHeadline={false}
                        />
                      </span>
                      <span className="te-lk-tile-lbl">{stop.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="te-lk-stack">
              <div className="te-lk-stack-tight">
                <h3>ขนาด</h3>
                <div className="te-lk-sg" role="group" aria-label="ขนาดซับ">
                  {QUICK_SIZES.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      data-te-control={`sub-size-${item.size}`}
                      aria-pressed={item.matches(look.fontSize)}
                      onClick={() => subtitle.set({ fontSize: item.size })}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="te-lk-stack-tight">
                <div className="te-lk-row-between">
                  <h3>สีตัวอักษร{scope.value === "one" && chosenNumber !== null ? ` · ซับ ${chosenNumber}` : ""}</h3>
                  {textColorLocked && <span className="te-lk-quiet">กำหนดตามแบบซับ</span>}
                </div>
                <div className="te-lk-colors" role="group" aria-label="สีตัวอักษร">
                  {TEXT_SWATCHES.map((swatch) => {
                    const active = colors.textColor.toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        className="te-lk-swatch"
                        data-te-control={`sub-text-color-${swatch.hex.slice(1).toLowerCase()}`}
                        aria-pressed={active}
                        aria-disabled={textColorLocked || undefined}
                        aria-label={`สีตัวอักษร ${swatch.label}`}
                        title={swatch.label}
                        style={{ "--swatch-bg": swatch.hex } as React.CSSProperties}
                        onClick={() => handleSelectColor("textColor", swatch.hex)}
                      />
                    );
                  })}
                  <label
                    className="te-lk-swatch-custom"
                    data-active={
                      !TEXT_SWATCHES.some((swatch) => swatch.hex.toLowerCase() === colors.textColor.toLowerCase())
                        ? "true"
                        : undefined
                    }
                    title="เลือกสีตัวอักษรเอง"
                  >
                    <input
                      type="color"
                      aria-label="เลือกสีตัวอักษรเอง"
                      data-te-control="sub-text-color-custom"
                      value={colors.textColor}
                      onClick={(event) => {
                        if (textColorLocked) {
                          event.preventDefault();
                          say("แบบซับนี้กำหนดสีตัวอักษรในตัว เปลี่ยนไม่ได้");
                        }
                      }}
                      onChange={(event) => handleSelectColor("textColor", event.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="te-lk-stack-tight">
                <div className="te-lk-row-between">
                  <h3>สีคำเด่น{scope.value === "one" && chosenNumber !== null ? ` · ซับ ${chosenNumber}` : ""}</h3>
                  {accentColorLocked && <span className="te-lk-quiet">กำหนดตามแบบซับ</span>}
                </div>
                <div className="te-lk-colors" role="group" aria-label="สีคำเด่น">
                  {ACCENT_SWATCHES.map((swatch) => {
                    const active = colors.accentColor.toLowerCase() === swatch.hex.toLowerCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        className="te-lk-swatch"
                        data-te-control={`sub-accent-color-${swatch.hex.slice(1).toLowerCase()}`}
                        aria-pressed={active}
                        aria-disabled={accentColorLocked || undefined}
                        aria-label={`สีคำเด่น ${swatch.label}`}
                        title={swatch.label}
                        style={{ "--swatch-bg": swatch.hex } as React.CSSProperties}
                        onClick={() => handleSelectColor("accentColor", swatch.hex)}
                      />
                    );
                  })}
                  <label
                    className="te-lk-swatch-custom"
                    data-active={
                      !ACCENT_SWATCHES.some((swatch) => swatch.hex.toLowerCase() === colors.accentColor.toLowerCase())
                        ? "true"
                        : undefined
                    }
                    title="เลือกสีคำเด่นเอง"
                  >
                    <input
                      type="color"
                      aria-label="เลือกสีคำเด่นเอง"
                      data-te-control="sub-accent-color-custom"
                      value={colors.accentColor}
                      onClick={(event) => {
                        if (accentColorLocked) {
                          event.preventDefault();
                          say("แบบซับนี้กำหนดสีคำเด่นในตัว เปลี่ยนไม่ได้");
                        }
                      }}
                      onChange={(event) => handleSelectColor("accentColor", event.target.value)}
                    />
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Weight: always applies to ALL cards */}
          <div className="te-lk-stack-tight">
            <div className="te-lk-row-between">
              <h3>ความหนา</h3>
              {scope.value === "one" && <span className="te-lk-quiet">ใช้กับทุกแผ่น</span>}
            </div>
            {phone ? (
              <div className="te-lk-weight-phone" role="group" aria-label="ความหนาซับ">
                {WEIGHTS.map(({ weight, label }) => (
                  <button
                    key={weight}
                    type="button"
                    data-te-control={`sub-weight-${weight}`}
                    aria-pressed={currentWeight === weight}
                    onClick={() => subtitle.set({ fontWeight: weight, bold: weight === 900 })}
                  >
                    <span style={{ fontWeight: weight, fontSize: 22, lineHeight: 1.2 }} aria-hidden="true">ก</span>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="te-lk-grid3" role="group" aria-label="ความหนาซับ">
                {WEIGHTS.map(({ weight, label }) => (
                  <button
                    key={weight}
                    type="button"
                    className="te-lk-tile"
                    data-te-control={`sub-weight-${weight}`}
                    aria-pressed={currentWeight === weight}
                    aria-label={`ความหนา ${label}`}
                    onClick={() => subtitle.set({ fontWeight: weight, bold: weight === 900 })}
                  >
                    <span className="te-lk-bx te-lk-bx-band">
                      <SubtitleBandSample
                        backdrop={backdrop}
                        look={{ ...look, fontWeight: weight, bold: weight === 900 }}
                        text={captionText}
                        textColor={colors.textColor}
                        accentColor={colors.accentColor}
                      />
                    </span>
                    <span className="te-lk-tile-lbl">{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* Subtab 2: จังหวะคำ */}
      {subTab === 2 && (
        <>
          <div className="te-lk-stack-tight">
            <h3>คำต่อแผ่น</h3>
            <div className="te-lk-grid3" role="group" aria-label="คำต่อแผ่น">
              {V2_CARD_LEN_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className="te-lk-tile"
                  data-te-control={`sub-cardlen-${opt.value}`}
                  aria-pressed={subtitle.cardLen === opt.value}
                  aria-label={opt.label}
                  onClick={() => subtitle.setCardLen(opt.value)}
                >
                  <span className="te-lk-bx te-lk-bx-band">
                    <SubtitleBandSample
                      backdrop={backdrop}
                      look={look}
                      text={previewWordsForCardLen(sentenceText, opt.value)}
                      textColor={colors.textColor}
                      accentColor={colors.accentColor}
                    />
                  </span>
                  <span className="te-lk-tile-lbl">{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="te-lk-stack-tight">
            <div className="te-lk-row-between">
              <h3>การขยับ</h3>
              {effectLocked && <span className="te-lk-quiet">แบบซับนี้มีเอฟเฟกต์ในตัว</span>}
            </div>
            {renderEffectsRow(mainEffects, "te-lk-grid5")}
          </div>
        </>
      )}

      {/* ปรับเพิ่ม */}
      <MoreSettings tab="subtitle">
        <div className="te-lk-more-body">
          {/* Saved looks of the account */}
          <SavedLooksSection kindLabel="ซับ" saved={subtitle.saved} say={say} />

          {/* Quick styles + แบบของคลิปนี้ */}
          <section className="te-lk-sec" aria-label="สไตล์แนะนำและแบบเดิมของคลิป">
            <div className="te-lk-row-between">
              <h3>สไตล์แนะนำ</h3>
              <button
                type="button"
                className="te-lk-btn"
                data-te-control="sub-made-look"
                onClick={() => subtitle.set(subtitle.madeLook)}
              >
                แบบของคลิปนี้
              </button>
            </div>
            <div className="te-lk-grid2">
              {V2_QUICK_STYLES.map((item) => {
                const active = look.preset === item.preset && look.effect === item.effect;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className="te-lk-btn"
                    data-te-control={`sub-quick-${item.key}`}
                    aria-pressed={active}
                    onClick={() => subtitle.set({ preset: item.preset, effect: item.effect })}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Remaining presets: editable & built-in */}
          {extraEditablePresets.length > 0 && (
            <section className="te-lk-sec" aria-label="แบบซับเพิ่มเติม ปรับเอฟเฟกต์ได้">
              <h3>แบบซับอื่น · ปรับเอฟเฟกต์ได้</h3>
              <div className={phone ? "te-lk-grid2" : "te-lk-grid3"}>
                {extraEditablePresets.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    className="te-lk-tile"
                    data-te-control={`sub-preset-${preset.value}`}
                    aria-pressed={look.preset === preset.value}
                    aria-label={preset.label}
                    title={preset.label}
                    onClick={() => subtitle.set({ preset: preset.value })}
                  >
                    <span className="te-lk-bx te-lk-bx-band">
                      <SubtitleBandSample
                        backdrop={backdrop}
                        look={{ ...look, preset: preset.value }}
                        text={captionText}
                        textColor={colors.textColor}
                        accentColor={colors.accentColor}
                      />
                    </span>
                    <span className="te-lk-tile-lbl">
                      {preset.label}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {extraBuiltInPresets.length > 0 && (
            <section className="te-lk-sec" aria-label="แบบซับเพิ่มเติม เอฟเฟกต์ในตัว">
              <h3>แบบซับอื่น · เอฟเฟกต์ในตัว</h3>
              <div className={phone ? "te-lk-grid2" : "te-lk-grid3"}>
                {extraBuiltInPresets.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    className="te-lk-tile"
                    data-te-control={`sub-preset-${preset.value}`}
                    aria-pressed={look.preset === preset.value}
                    aria-label={preset.label}
                    title={preset.label}
                    onClick={() => subtitle.set({ preset: preset.value })}
                  >
                    <span className="te-lk-bx te-lk-bx-band">
                      <SubtitleBandSample
                        backdrop={backdrop}
                        look={{ ...look, preset: preset.value }}
                        text={captionText}
                        textColor={colors.textColor}
                        accentColor={colors.accentColor}
                      />
                    </span>
                    <span className="te-lk-tile-lbl">
                      {preset.label}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Full list of text effects */}
          <section className="te-lk-sec" aria-label="การขยับทั้งหมด">
            <div className="te-lk-row-between">
              <h3>การขยับทั้งหมด</h3>
              {effectLocked && <span className="te-lk-quiet">แบบซับนี้มีเอฟเฟกต์ในตัว</span>}
            </div>
            <div className="te-lk-row">
              {EFFECTS_DATA.map((ef) => (
                <button
                  key={ef.value}
                  type="button"
                  className="te-lk-btn"
                  data-te-control={`sub-effect-all-${ef.value}`}
                  aria-pressed={!effectLocked && look.effect === ef.value}
                  aria-disabled={effectLocked || undefined}
                  onClick={() => handleSelectEffect(ef.value)}
                >
                  {ef.label}
                </button>
              ))}
            </div>
          </section>

          {/* Font, exact size 30–160, exact height 10–95% */}
          <section className="te-lk-sec" aria-label="ฟอนต์ ขนาด และความสูง">
            <label className="te-lk-stack-tight">
              <h3>ฟอนต์ซับ</h3>
              <select
                className="te-lk-select"
                aria-label="ฟอนต์ซับ"
                data-te-control="sub-font"
                value={subtitleFontOption(look.fontFamily)}
                onChange={(event) => subtitle.set({ fontFamily: event.target.value })}
              >
                {FONTS_LIST.map((fontOption) => (
                  <option key={fontOption.value} value={fontOption.value}>
                    {fontOption.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="te-lk-stack-tight">
              <div className="te-lk-row-between">
                <h3>ขนาดแบบละเอียด</h3>
                <span className="te-lk-val">{look.fontSize} px</span>
              </div>
              <DragSlider
                label="ขนาดซับแบบละเอียด"
                testId="sub-exact-size"
                min={30}
                max={160}
                step={1}
                value={look.fontSize}
                drag={drag}
                leftMark={<span className="te-lk-a1" aria-hidden="true">ก</span>}
                rightMark={<span className="te-lk-a2" aria-hidden="true">ก</span>}
                onChange={(fontSize) => subtitle.set({ fontSize })}
              />
            </div>

            <div className="te-lk-stack-tight">
              <div className="te-lk-row-between">
                <h3>ความสูงของซับ</h3>
                <span className="te-lk-val">{look.verticalPos}%</span>
              </div>
              <DragSlider
                label="ความสูงของซับ"
                testId="sub-exact-height"
                min={10}
                max={95}
                step={1}
                value={look.verticalPos}
                drag={drag}
                onChange={(verticalPos) => subtitle.set({ verticalPos })}
              />
            </div>
          </section>

          {/* Outline + thickness, Shadow */}
          <section className="te-lk-sec" aria-label="เงาและเส้นขอบ">
            <PanelSwitch
              label="เงา"
              checked={look.shadow}
              testId="sub-shadow"
              onToggle={(shadow) => subtitle.set({ shadow })}
            />
            <PanelSwitch
              label="เส้นขอบ"
              checked={look.outline}
              testId="sub-outline"
              onToggle={(outline) => subtitle.set({ outline })}
            />
            {look.outline && (
              <div className="te-lk-stack-tight">
                <div className="te-lk-row-between">
                  <h3>ความหนาเส้นขอบ</h3>
                  <span className="te-lk-val">{look.outlineSize} px</span>
                </div>
                <DragSlider
                  label="ความหนาเส้นขอบ"
                  testId="sub-outline-size"
                  min={1}
                  max={8}
                  step={1}
                  value={look.outlineSize}
                  drag={drag}
                  onChange={(outlineSize) => subtitle.set({ outlineSize })}
                />
              </div>
            )}
          </section>

          {/* Keyword highlight, point numbers, stat cards */}
          <section className="te-lk-sec" aria-label="ตัวช่วยซับ">
            <PanelSwitch
              label="ไฮไลต์คำสำคัญ"
              checked={Boolean(look.highlightKeywords)}
              testId="sub-highlight-keywords"
              onToggle={(highlightKeywords) => subtitle.set({ highlightKeywords })}
            />
            <PanelSwitch
              label="เลขลำดับบนซับ"
              checked={Boolean(look.numberPoints)}
              testId="sub-number-points"
              hint={subtitle.found.pointNumbers ? "พบเลขข้อในคลิปนี้" : "ยังไม่พบเลขข้อในคลิปนี้"}
              onToggle={(numberPoints) => subtitle.set({ numberPoints })}
            />
            <PanelSwitch
              label="การ์ดสถิติ"
              checked={Boolean(look.statCards)}
              testId="sub-stat-cards"
              hint={
                subtitle.found.statCards.words
                  ?? (subtitle.found.statCards.count > 0
                    ? `พบ ${subtitle.found.statCards.count} จุด`
                    : "ยังไม่พบตัวเลขในคลิปนี้")
              }
              onToggle={(statCards) => subtitle.set({ statCards })}
            />
          </section>
        </div>
      </MoreSettings>
    </div>
  );
}
