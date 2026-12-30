"use client";

/**
 * Panel สไตล์ (Task 5):
 * - First 8 active style packs with real miniature clip previews (`HeadlineHookView` + `renderSubEl`)
 * - "ดูทั้งหมด" reveals the remaining active style packs
 * - "เปลี่ยนเพลงด้วย" toggle (respects `model.style.music` Able)
 * - Under `MoreSettings` ("ปรับเพิ่ม"): Motion B-Roll quick themes (`featuredMotionThemes()`)
 */
import { useMemo, useState } from "react";
import { directTemplateTitle, type HeadlineHookConfig } from "@/lib/headline-hook";
import { CURRENT_LOOK } from "@/lib/look";
import { featuredMotionThemes } from "@/lib/motion-broll-catalog";
import { activeStylePacks, stylePackSubtitlePreset } from "@/lib/style-pack-catalog";
import { MoreSettings } from "../MoreSettings";
import { press, type PanelProps } from "../types";
import {
  MiniClipSample,
  PanelSwitch,
  sampleCaptionText,
  sampleHeadlineText,
  useClipSampleBackdrop,
} from "./panel-shared";
import "./looks.css";

const INITIAL_PACK_COUNT = 8;

export function StylePanel({ model, phone }: PanelProps) {
  const { style, headline, subtitle, say } = model;
  const [changeMusic, setChangeMusic] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const packs = useMemo(() => activeStylePacks(), []);
  const motionThemes = useMemo(() => featuredMotionThemes(), []);
  const backdrop = useClipSampleBackdrop(model);
  const captionText = sampleCaptionText(model);
  const headText = sampleHeadlineText(model);

  const visiblePacks = showAll ? packs : packs.slice(0, INITIAL_PACK_COUNT);
  const effectiveWithMusic = changeMusic && style.music.available;
  const hasMore = packs.length > INITIAL_PACK_COUNT;

  return (
    <div className="te-lk" data-panel="style" data-phone={phone ? "true" : undefined}>
      <div className="te-lk-ph">
        <div className="te-lk-ph-title">
          <h2>สไตล์</h2>
          {!phone && (
            <span className="te-lk-chg">
              แบบซับ{headline.value.enabled ? " · แบบพาดหัว" : ""}
              {effectiveWithMusic ? " · เพลง" : ""}
            </span>
          )}
        </div>
        <PanelSwitch
          label="เปลี่ยนเพลงด้วย"
          checked={effectiveWithMusic}
          able={style.music}
          testId="style-change-music"
          onToggle={setChangeMusic}
          onBlocked={say}
        />
      </div>

      <div className="te-lk-grid4" role="group" aria-label="ชุดสไตล์">
        {visiblePacks.map((pack) => {
          const active = style.activeId === pack.id;
          const packSub = { ...subtitle.look, ...stylePackSubtitlePreset(pack) };
          const packHeadline: HeadlineHookConfig = {
            ...headline.value,
            ...directTemplateTitle(headline.value, pack.id, pack.headlineHookPreset),
            enabled: true,
            preset: pack.headlineHookPreset,
            headline: headText.headline,
            subheadline: headText.subheadline,
            look: CURRENT_LOOK,
          };
          return (
            <button
              key={pack.id}
              type="button"
              className="te-lk-tile"
              data-te-control={`style-pack-${pack.id}`}
              aria-pressed={active}
              aria-disabled={!style.use.available || undefined}
              aria-label={pack.thaiLabel}
              title={pack.thaiLabel}
              onClick={() => press(style.use, say, pack.id, { music: effectiveWithMusic })}
            >
              <span className="te-lk-bx te-lk-bx-portrait">
                <MiniClipSample
                  backdrop={backdrop}
                  subtitleLook={packSub}
                  subtitleText={captionText}
                  headline={packHeadline}
                  showHeadline={headline.value.enabled}
                  fallbackPalette={pack.palette}
                />
              </span>
              <span className="te-lk-tile-lbl">
                {pack.thaiLabel}
              </span>
            </button>
          );
        })}
      </div>

      {hasMore && (
        <div className="te-lk-row">
          <button
            type="button"
            className="te-lk-btn"
            data-te-control="style-show-all"
            aria-expanded={showAll}
            onClick={() => setShowAll((prev) => !prev)}
          >
            {showAll ? "ย่อลง" : "ดูทั้งหมด"}
          </button>
        </div>
      )}

      <MoreSettings tab="style">
        <div className="te-lk-more-body">
          <section className="te-lk-sec" aria-label="ฉากกราฟิกขยับได้">
            <div className="te-lk-row-between">
              <h3>ฉากกราฟิกขยับได้</h3>
              <span className="te-lk-quiet">เปิดในแท็บภาพ</span>
            </div>
            <div className="te-lk-motion-grid">
              {motionThemes.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  className="te-lk-motion-card"
                  data-te-control={`style-motion-${theme.id}`}
                  aria-disabled={!style.openMotion.available || undefined}
                  aria-label={`${theme.shortLabel} ${theme.tagline}`}
                  title={theme.thaiLabel}
                  onClick={() => press(style.openMotion, say, theme.id)}
                >
                  <span className="te-lk-motion-top">
                    <span className="te-lk-motion-name">
                      {theme.shortLabel}
                    </span>
                    <span className="te-lk-dots" aria-hidden="true">
                      {theme.palette.map((hex, index) => (
                        <i key={`${theme.id}-${index}`} style={{ background: hex }} />
                      ))}
                    </span>
                  </span>
                  <span className="te-lk-quiet" style={{ width: "100%" }}>
                    {theme.tagline}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </MoreSettings>
    </div>
  );
}
