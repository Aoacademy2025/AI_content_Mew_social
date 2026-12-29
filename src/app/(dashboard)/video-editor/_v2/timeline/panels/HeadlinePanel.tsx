"use client";

/**
 * Panel พาดหัว (Task 5):
 * - One line above the writing field of the headline
 * - Real headline looks only (the 6 system presets + style pack art direction when active) + "ไม่ใส่"
 * - Samples rendered by real `HeadlineHookView` (and `MiniClipSample` for placement)
 * - Time: "3 วิแรก", "5 วิแรก", and "ทั้งคลิป" for clips up to 20 s, else "20 วิแรก"
 * - Place: บน (top, 18), กลาง (top, 50), ล่าง (bottom, 18) — shows where it really is if clamped
 * - Handles `PanelWish` `{ tab: "headline", part: "words" }` by focusing the headline input and calling `panel.done()`
 * - Under `MoreSettings` ("ปรับเพิ่ม"): AI suggestions, "Auto" time, font, weight, both sizes, exact height, saved looks
 */
import { useEffect, useRef, useState } from "react";
import {
  HEADLINE_HOOK_ANCHORS,
  HEADLINE_HOOK_FONTS,
  HEADLINE_HOOK_PRESETS,
  MAX_HEADLINE_HOOK_CHARS,
  MAX_HEADLINE_HOOK_DURATION_MS,
  MAX_HEADLINE_HOOK_FONT_SIZE,
  MAX_HEADLINE_HOOK_SUBHEAD_CHARS,
  MAX_HEADLINE_HOOK_SUBHEAD_FONT_SIZE,
  MIN_HEADLINE_HOOK_DURATION_MS,
  MIN_HEADLINE_HOOK_FONT_SIZE,
  MIN_HEADLINE_HOOK_SUBHEAD_FONT_SIZE,
  clampHeadlineHookCenterPercent,
  directTemplateTitle,
  headlineHookEndMs,
  headlineHookFontSizes,
  headlineHookOffsetPercent,
  isTimedHeadline,
  isTitleDirection,
  resolvedTitleFont,
  type HeadlineHookAnchor,
  type HeadlineHookConfig,
  type HeadlineHookFontFamily,
  type HeadlineHookFontWeight,
  type HeadlineHookPreset,
} from "@/lib/headline-hook";
import { CURRENT_LOOK } from "@/lib/look";
import { stylePack } from "@/lib/style-pack-catalog";
import { MoreSettings } from "../MoreSettings";
import { press, type PanelProps } from "../types";
import {
  AutoGrowTextarea,
  DragSlider,
  HeadlineBandSample,
  MiniClipSample,
  SavedLooksSection,
  formatMinSec,
  sampleCaptionText,
  sampleHeadlineText,
  useClipSampleBackdrop,
} from "./panel-shared";
import "./looks.css";

const PRESET_THAI_NAME: Record<HeadlineHookPreset, string> = {
  viral: "ขอบหนา",
  news: "ข่าว",
  clean: "เรียบ",
  banner: "ป้ายฮุก",
  "stat-burst": "เน้นตัวเลข",
  "question-pill": "คำถาม",
};

const PLACE_PRESETS: readonly {
  key: "top" | "mid" | "bottom";
  label: string;
  anchor: HeadlineHookAnchor;
  offsetPercent: number;
  previewTopPercent: number;
}[] = [
  { key: "top", label: "บน", anchor: "top", offsetPercent: 18, previewTopPercent: 18 },
  { key: "mid", label: "กลาง", anchor: "top", offsetPercent: 50, previewTopPercent: 50 },
  { key: "bottom", label: "ล่าง", anchor: "bottom", offsetPercent: 18, previewTopPercent: 82 },
];

const HEADLINE_WEIGHTS: readonly { weight: HeadlineHookFontWeight; label: string }[] = [
  { weight: 400, label: "บาง" },
  { weight: 600, label: "กลาง" },
  { weight: 900, label: "หนา" },
];

export function HeadlinePanel({ model, phone }: PanelProps) {
  const { headline, subtitle, style, transport, picture, panel, drag, say } = model;
  const hook = headline.value;
  const [phoneSub, setPhoneSub] = useState<0 | 1>(0);
  const line1Ref = useRef<HTMLTextAreaElement | null>(null);

  const backdrop = useClipSampleBackdrop(model);
  const captionText = sampleCaptionText(model);
  const sampleText = sampleHeadlineText(model);

  // Fulfill PanelWish `{ tab: "headline", part: "words" }`
  const wishTurn = panel.wish?.tab === "headline" && panel.wish.part === "words" ? panel.wish.turn : null;
  if (wishTurn !== null && phone && phoneSub !== 0) setPhoneSub(0);
  useEffect(() => {
    if (wishTurn === null) return;
    const frame = requestAnimationFrame(() => {
      line1Ref.current?.focus();
      line1Ref.current?.select();
      panel.done();
    });
    return () => cancelAnimationFrame(frame);
  }, [wishTurn, panel]);

  const baseDurationMs = Math.max(1_000, transport.durationMs - picture.tailHoldMs);
  // One that starts later, or stays for the whole clip, is told by its card. `shownMs` is its length.
  const timed = isTimedHeadline(hook) ? model.rows.headline.cards[0] ?? null : null;
  const startMs = timed?.startMs ?? 0;
  const shownMs = timed ? timed.endMs - startMs : hook.enabled ? headlineHookEndMs(hook, baseDurationMs) : hook.durationMs;
  const maxDurationMs = Math.min(MAX_HEADLINE_HOOK_DURATION_MS, baseDurationMs);
  const minDurationMs = Math.min(MIN_HEADLINE_HOOK_DURATION_MS, maxDurationMs);

  const resolvedSizes = headlineHookFontSizes(hook.headline, hook.fontSize, hook.subheadlineFontSize);
  const selectedFont = resolvedTitleFont(hook);
  const selectedWeight: HeadlineHookFontWeight = hook.fontWeight ?? 900;
  const anchor: HeadlineHookAnchor = hook.anchor ?? "top";
  const offsetPercent = headlineHookOffsetPercent(hook);

  const directionId = isTitleDirection(style.activeId)
    ? style.activeId
    : isTitleDirection(hook.artDirection)
      ? hook.artDirection
      : null;
  const directionPack = directionId ? stylePack(directionId) : null;

  // Determine which of the 3 placement stops is active from the actual vertical center
  const requestedCenter = anchor === "bottom" ? 100 - offsetPercent : offsetPercent;
  const activePlaceKey: "top" | "mid" | "bottom" =
    requestedCenter <= 34 ? "top" : requestedCenter < 66 ? "mid" : "bottom";

  // Check if subtitle clamping shifted the headline noticeably from its requested vertical center
  const clampedShift = hook.enabled
    && headline.shownAtPercent !== null
    && Math.abs(headline.shownAtPercent - requestedCenter) >= 4;

  // Time buttons per plan: "3 วิแรก", "5 วิแรก", and "ทั้งคลิป" (<= 20s) else "20 วิแรก"
  const clipWithin20s = baseDurationMs <= MAX_HEADLINE_HOOK_DURATION_MS;
  const thirdTimeMs = clipWithin20s ? baseDurationMs : MAX_HEADLINE_HOOK_DURATION_MS;
  const thirdTimeLabel = clipWithin20s ? "ทั้งคลิป" : "20 วิแรก";
  const timeOptions = [
    { key: "3s", label: "3 วิแรก", ms: Math.min(3_000, baseDurationMs) },
    { key: "5s", label: "5 วิแรก", ms: Math.min(5_000, baseDurationMs) },
    { key: "long", label: thirdTimeLabel, ms: thirdTimeMs },
  ];
  const matchesTimeOption = (ms: number) => hook.enabled && !timed && Math.abs(shownMs - ms) < 150;
  const matchesAnyTimePreset = timeOptions.some((opt) => matchesTimeOption(opt.ms));

  const switchAnchor = (nextAnchor: HeadlineHookAnchor) => {
    if (nextAnchor === anchor) return;
    headline.set({ anchor: nextAnchor, offsetPercent: Math.round(100 - offsetPercent) });
  };

  const looksGrid = (
    <div className="te-lk-grid3" role="group" aria-label="แบบพาดหัว">
      {directionPack && (
        <button
          type="button"
          className="te-lk-tile"
          data-te-control={`head-direction-${directionPack.id}`}
          aria-pressed={hook.enabled && hook.artDirection === directionPack.id}
          aria-label={`ตามสไตล์ ${directionPack.thaiLabel}`}
          title={`ตามสไตล์ ${directionPack.thaiLabel}`}
          onClick={() =>
            headline.set({
              ...directTemplateTitle(hook, directionPack.id, directionPack.headlineHookPreset),
              preset: directionPack.headlineHookPreset,
              enabled: true,
              ...(hook.enabled ? {} : { asked: true }),
            })
          }
        >
          <span className="te-lk-bx te-lk-bx-head">
            <HeadlineBandSample
              backdrop={backdrop}
              hook={{
                ...hook,
                ...directTemplateTitle(hook, directionPack.id, directionPack.headlineHookPreset),
                enabled: true,
                preset: directionPack.headlineHookPreset,
                headline: sampleText.headline,
                subheadline: sampleText.subheadline,
                look: CURRENT_LOOK,
              }}
            />
          </span>
          <span className="te-lk-tile-lbl">
            ตามสไตล์
          </span>
        </button>
      )}

      {HEADLINE_HOOK_PRESETS.map((preset) => {
        const active = hook.enabled && !hook.artDirection && hook.preset === preset;
        const previewHook: HeadlineHookConfig = {
          ...hook,
          enabled: true,
          preset,
          artDirection: undefined,
          headline: sampleText.headline,
          subheadline: sampleText.subheadline,
          // The chosen one as it stands on the clip: a title from before looks were numbered keeps the one it had.
          look: active ? hook.look : CURRENT_LOOK,
        };
        return (
          <button
            key={preset}
            type="button"
            className="te-lk-tile"
            data-te-control={`head-preset-${preset}`}
            aria-pressed={active}
            aria-label={PRESET_THAI_NAME[preset]}
            title={PRESET_THAI_NAME[preset]}
            onClick={() =>
              headline.set({
                preset,
                enabled: true,
                ...(hook.enabled ? {} : { asked: true }),
              })
            }
          >
            <span className="te-lk-bx te-lk-bx-head">
              <HeadlineBandSample backdrop={backdrop} hook={previewHook} />
            </span>
            <span className="te-lk-tile-lbl">
              {PRESET_THAI_NAME[preset]}
            </span>
          </button>
        );
      })}

      <button
        type="button"
        className="te-lk-tile"
        data-te-control="head-off"
        aria-pressed={!hook.enabled}
        aria-label="ไม่ใส่พาดหัว"
        onClick={() => headline.set({ enabled: false })}
      >
        <span className="te-lk-bx te-lk-bx-head">
          <span className="te-lk-stage" data-te-sample="" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {backdrop && <img src={backdrop} alt="" className="te-lk-bg-img" />}
            <span className="te-lk-none-overlay">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M12 2.5a9.5 9.5 0 1 0 .01 19 9.5 9.5 0 1 0-.01-19zM12 5.3a6.7 6.7 0 0 1 5.3 10.8L7.9 6.7A6.7 6.7 0 0 1 12 5.3zM6 8.5l9.5 9.5A6.7 6.7 0 0 1 6 8.5z"
                />
              </svg>
            </span>
          </span>
        </span>
        <span className="te-lk-tile-lbl">ไม่ใส่</span>
      </button>
    </div>
  );

  const placementControls = (
    <div className="te-lk-stack">
      <div className="te-lk-stack-tight">
        <h3>ตำแหน่ง</h3>
        <div className="te-lk-pos-row" role="group" aria-label="ตำแหน่งพาดหัว">
          {PLACE_PRESETS.map((place) => (
            <button
              key={place.key}
              type="button"
              className="te-lk-tile"
              data-te-control={`head-place-${place.key}`}
              aria-pressed={activePlaceKey === place.key}
              aria-label={`ตำแหน่งพาดหัว ${place.label}`}
              onClick={() => headline.set({ anchor: place.anchor, offsetPercent: place.offsetPercent })}
            >
              <span className="te-lk-bx te-lk-bx-portrait">
                <MiniClipSample
                  backdrop={backdrop}
                  subtitleLook={subtitle.look}
                  subtitleText={captionText}
                  headline={{
                    ...hook,
                    enabled: true,
                    headline: sampleText.headline,
                    subheadline: sampleText.subheadline,
                    topPercent: clampHeadlineHookCenterPercent(
                      place.previewTopPercent,
                      place.anchor,
                      subtitle.look.verticalPos,
                    ),
                  }}
                />
              </span>
              <span className="te-lk-tile-lbl">{place.label}</span>
            </button>
          ))}
        </div>
        {clampedShift && headline.shownAtPercent !== null && (
          <p className="te-lk-quiet">ขยับหลบซับไปที่ {Math.round(headline.shownAtPercent)}%</p>
        )}
      </div>

      <div className="te-lk-stack-tight">
        <h3>ขนาด</h3>
        <DragSlider
          label="ขนาดพาดหัว"
          testId="head-size"
          min={MIN_HEADLINE_HOOK_FONT_SIZE}
          max={MAX_HEADLINE_HOOK_FONT_SIZE}
          step={2}
          value={resolvedSizes.headline}
          drag={drag}
          leftMark={<span className="te-lk-a1" aria-hidden="true">ก</span>}
          rightMark={<span className="te-lk-a2" aria-hidden="true">ก</span>}
          onChange={(fontSize) => headline.set({ fontSize })}
        />
      </div>

      <div className="te-lk-stack-tight te-lk-head-time">
        <h3>{matchesAnyTimePreset ? "แสดงช่วงไหน" : <><span className="te-lk-if-room">ตั้งเองแล้ว </span>กลับเป็น</>}</h3>
        <div className="te-lk-sg" role="group" aria-label="ช่วงเวลาแสดงพาดหัว">
          {timeOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              data-te-control={`head-time-${opt.key}`}
              aria-pressed={matchesTimeOption(opt.ms)}
              onClick={() => headline.set({ ...(timed ? { startMs: 0 } : {}), durationMs: opt.ms, timeChosen: true })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="te-lk" data-panel="headline" data-phone={phone ? "true" : undefined}>
      {/* Strictly one line above the writing field */}
      <div className="te-lk-ph">
        {phone && hook.enabled ? (
          <div className="te-lk-sg" role="group" aria-label="หมวดพาดหัว">
            <button
              type="button"
              data-te-control="head-phone-tab-0"
              aria-pressed={phoneSub === 0}
              onClick={() => setPhoneSub(0)}
            >
              แบบ
            </button>
            <button
              type="button"
              data-te-control="head-phone-tab-1"
              aria-pressed={phoneSub === 1}
              onClick={() => setPhoneSub(1)}
            >
              จัดวาง
            </button>
          </div>
        ) : (
          <div className="te-lk-ph-title">
            <h2>พาดหัว</h2>
            {hook.enabled && <small>{formatMinSec(startMs)}–{formatMinSec(startMs + shownMs)}</small>}
          </div>
        )}
      </div>

      {/* Writing fields stay mounted even when headline is blank or switched off so focus and words are never lost */}
      {(!phone || phoneSub === 0) && (
        <div className="te-lk-plate">
          <label className="te-lk-field">
            <span className="te-lk-field-lbl">บรรทัด 1</span>
            <AutoGrowTextarea
              ref={line1Ref}
              data-te-control="head-line1"
              value={hook.headline}
              maxLength={MAX_HEADLINE_HOOK_CHARS}
              placeholder="บรรทัดแรก"
              aria-label="บรรทัด 1 พาดหัว"
              onChange={(event) => {
                const next = event.target.value;
                if (!hook.enabled && next.trim()) {
                  headline.set({ headline: next, enabled: true });
                } else {
                  headline.set({ headline: next });
                }
              }}
            />
          </label>
          <label className="te-lk-field">
            <span className="te-lk-field-lbl">บรรทัด 2</span>
            <input
              type="text"
              data-te-control="head-line2"
              value={hook.subheadline ?? ""}
              maxLength={MAX_HEADLINE_HOOK_SUBHEAD_CHARS}
              placeholder="บรรทัดเน้น"
              aria-label="บรรทัด 2 พาดหัว"
              onChange={(event) => headline.set({ subheadline: event.target.value })}
            />
          </label>
        </div>
      )}

      {/* Main content */}
      {!hook.enabled ? (
        looksGrid
      ) : phone ? (
        phoneSub === 0 ? looksGrid : placementControls
      ) : (
        <div className="te-lk-head-body">
          {looksGrid}
          {placementControls}
        </div>
      )}

      {/* ปรับเพิ่ม */}
      <MoreSettings tab="headline">
        <div className="te-lk-more-body">
          {/* AI suggestions */}
          <section className="te-lk-sec" aria-label="AI ช่วยเขียนพาดหัว">
            <div className="te-lk-row-between">
              <h3>AI ช่วยเขียน</h3>
              <button
                type="button"
                className="te-lk-btn"
                data-te-control="head-ai-ask"
                aria-disabled={!headline.ideas.ask.available || headline.ideas.state === "loading" || undefined}
                onClick={() => {
                  if (headline.ideas.state === "loading") return;
                  press(headline.ideas.ask, say);
                }}
              >
                {headline.ideas.state === "loading"
                  ? "กำลังคิด…"
                  : headline.ideas.list.length > 0
                    ? "เขียนใหม่"
                    : "สร้างตัวเลือก"}
              </button>
            </div>
            {headline.ideas.state === "error" && headline.ideas.words && (
              <p className="te-lk-error" role="alert">
                {headline.ideas.words}
              </p>
            )}
            {headline.ideas.list.length > 0 && (
              <div className="te-lk-stack-tight">
                {headline.ideas.list.map((idea, index) => {
                  const selected = idea.headline === hook.headline
                    && (idea.subheadline ?? "") === (hook.subheadline ?? "");
                  return (
                    <button
                      key={`${index}-${idea.headline}`}
                      type="button"
                      className="te-lk-idea-btn"
                      data-te-control={`head-ai-idea-${index}`}
                      aria-pressed={selected}
                      onClick={() => headline.ideas.use(idea)}
                    >
                      <span style={{ fontWeight: 700 }}>{idea.headline}</span>
                      {idea.subheadline && <span className="te-lk-quiet">{idea.subheadline}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Auto time & exact duration */}
          <section className="te-lk-sec" aria-label="เวลาค้างพาดหัว">
            <div className="te-lk-row-between">
              <h3>เวลาค้าง</h3>
              <div className="te-lk-row">
                <span className="te-lk-val">{(shownMs / 1_000).toFixed(1)} วิ</span>
                <button
                  type="button"
                  className="te-lk-btn"
                  data-te-control="head-time-auto"
                  aria-pressed={headline.automaticTime.on}
                  onClick={() => headline.automaticTime.use()}
                >
                  Auto
                </button>
              </div>
            </div>
            <DragSlider
              label="เวลาค้างพาดหัว"
              testId="head-exact-duration"
              min={minDurationMs}
              max={maxDurationMs}
              step={500}
              value={Math.max(minDurationMs, Math.min(maxDurationMs, shownMs))}
              drag={drag}
              onChange={(durationMs) => headline.set({ durationMs, timeChosen: true })}
            />
          </section>

          {/* Font & weight */}
          <section className="te-lk-sec" aria-label="ฟอนต์และน้ำหนักพาดหัว">
            <label className="te-lk-stack-tight">
              <h3>ฟอนต์พาดหัว</h3>
              <select
                className="te-lk-select"
                aria-label="ฟอนต์พาดหัว"
                data-te-control="head-font"
                value={selectedFont}
                onChange={(event) => headline.set({ fontFamily: event.target.value as HeadlineHookFontFamily })}
              >
                {HEADLINE_HOOK_FONTS.map((fontOption) => (
                  <option key={fontOption.value} value={fontOption.value}>
                    {fontOption.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="te-lk-stack-tight">
              <h3>น้ำหนัก</h3>
              <div className="te-lk-sg" role="group" aria-label="น้ำหนักตัวอักษรพาดหัว">
                {HEADLINE_WEIGHTS.map(({ weight, label }) => (
                  <button
                    key={weight}
                    type="button"
                    data-te-control={`head-weight-${weight}`}
                    aria-pressed={selectedWeight === weight}
                    onClick={() => headline.set({ fontWeight: weight })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Both sizes (headline + subheadline) */}
          <section className="te-lk-sec" aria-label="ขนาดพาดหัวและบรรทัดเสริม">
            <div className="te-lk-stack-tight">
              <div className="te-lk-row-between">
                <h3>ขนาดบรรทัด 1</h3>
                <div className="te-lk-row">
                  <span className="te-lk-val">{resolvedSizes.headline} px</span>
                  <button
                    type="button"
                    className="te-lk-btn"
                    data-te-control="head-size-auto"
                    aria-pressed={hook.fontSize === undefined}
                    onClick={() => headline.set({ fontSize: undefined })}
                  >
                    Auto
                  </button>
                </div>
              </div>
              <DragSlider
                label="ขนาดบรรทัด 1 แบบละเอียด"
                testId="head-exact-size"
                min={MIN_HEADLINE_HOOK_FONT_SIZE}
                max={MAX_HEADLINE_HOOK_FONT_SIZE}
                step={2}
                value={resolvedSizes.headline}
                drag={drag}
                onChange={(fontSize) => headline.set({ fontSize })}
              />
            </div>

            <div className="te-lk-stack-tight">
              <div className="te-lk-row-between">
                <h3>ขนาดบรรทัด 2</h3>
                <div className="te-lk-row">
                  <span className="te-lk-val">{resolvedSizes.subheadline} px</span>
                  <button
                    type="button"
                    className="te-lk-btn"
                    data-te-control="head-subsize-auto"
                    aria-pressed={hook.subheadlineFontSize === undefined}
                    onClick={() => headline.set({ subheadlineFontSize: undefined })}
                  >
                    Auto
                  </button>
                </div>
              </div>
              <DragSlider
                label="ขนาดบรรทัด 2 แบบละเอียด"
                testId="head-exact-subsize"
                min={MIN_HEADLINE_HOOK_SUBHEAD_FONT_SIZE}
                max={MAX_HEADLINE_HOOK_SUBHEAD_FONT_SIZE}
                step={2}
                value={resolvedSizes.subheadline}
                drag={drag}
                onChange={(subheadlineFontSize) => headline.set({ subheadlineFontSize })}
              />
            </div>
          </section>

          {/* Exact height (anchor + offset %) */}
          <section className="te-lk-sec" aria-label="ความสูงพาดหัวแบบละเอียด">
            <div className="te-lk-row-between">
              <h3>ความสูงแบบละเอียด</h3>
              <span className="te-lk-val">
                {Math.round(offsetPercent)}% {anchor === "top" ? "จากบน" : "จากล่าง"}
              </span>
            </div>
            <div className="te-lk-sg" role="group" aria-label="อ้างอิงขอบ">
              {HEADLINE_HOOK_ANCHORS.map((item) => (
                <button
                  key={item}
                  type="button"
                  data-te-control={`head-anchor-${item}`}
                  aria-pressed={anchor === item}
                  onClick={() => switchAnchor(item)}
                >
                  {item === "top" ? "จากขอบบน" : "จากขอบล่าง"}
                </button>
              ))}
            </div>
            <DragSlider
              label="ระยะห่างจากขอบ (%)"
              testId="head-exact-offset"
              min={0}
              max={100}
              step={1}
              value={Math.round(offsetPercent)}
              drag={drag}
              onChange={(next) => headline.set({ anchor, offsetPercent: next })}
            />
          </section>

          {/* Saved headline looks */}
          <SavedLooksSection kindLabel="พาดหัว" saved={headline.saved} say={say} />
        </div>
      </MoreSettings>
    </div>
  );
}
