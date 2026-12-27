"use client";

/** Nobody has a brand yet: the same clip without and with one, and a single question. */
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { GoButton } from "@/components/create/kit";
import { useBrandStage } from "@/app/(dashboard)/brands/_components/BrandLiveStage";
import { BRAND_SUBTITLE_QUICK_STYLES } from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import type { BrandPayload } from "@/app/(dashboard)/brands/_components/types";
import { CURRENT_LOOK } from "@/lib/look";
import { StampCat } from "./art";
import type { Kit } from "./brand-form";
import { Print } from "./parts";

/** The first clip as it comes out with nothing chosen. */
function bare(brand: BrandPayload): BrandPayload {
  return {
    ...brand,
    brandMark: { ...brand.brandMark, enabled: false },
    subtitle: { presetId: null, config: { ...brand.subtitle.config, preset: "plain", effect: "quick", fontFamily: "Sarabun", fontWeight: 400, textColor: "#FFFFFF", shadow: false, outline: false } },
    videoDefaults: { ...brand.videoDefaults, headlineHookEnabled: false },
  };
}

/** The same clip with a subtitle and headline of its own: what a brand can do, from the ready-made subtitle styles. */
function dressed(brand: BrandPayload): BrandPayload {
  const { preset, effect, textColor, accentColor, shadow, outline } = BRAND_SUBTITLE_QUICK_STYLES[0];
  return {
    ...brand,
    subtitle: { presetId: null, config: { ...brand.subtitle.config, preset, effect, textColor, accentColor, shadow, outline, fontFamily: "Kanit", fontWeight: 800, look: CURRENT_LOOK } },
    videoDefaults: { ...brand.videoDefaults, headlineHookEnabled: true, headlineHookPreset: "viral" },
  };
}

export function FirstBrand({ kit, held, onStart, children }: { kit: Kit; held: boolean; onStart: (name: string) => void; children?: ReactNode }) {
  const library = kit.library!;
  const [name, setName] = useState("");
  const without = useMemo(() => bare(kit.payload), [kit.payload]);
  const withOne = useMemo(() => dressed(kit.payload), [kit.payload]);
  const before = useBrandStage({ draft: without, library, basePackLabel: null });
  const after = useBrandStage({ draft: withOne, library, basePackLabel: null });
  const letter = [...name.trim()].find((sign) => /[\p{L}\p{N}]/u.test(sign) && !/[เแโใไ]/.test(sign));
  return (
    <div className="bw-first">
      <div className="bw-pair" style={{ "--b": "#1E7A4C" } as CSSProperties}>
        <div><Print>{before.renderStageFrame(false, true)}</Print><p className="bw-cap">ไม่มีแบรนด์</p></div>
        <div className="bw-with">
          <Print>{after.renderStageFrame(false, true)}</Print>
          <span className="bw-seal" aria-hidden="true"><i>{letter ?? "แบรนด์"}</i></span>
          <p className="bw-cap">มีแบรนด์</p>
        </div>
        <StampCat className="bw-cat" />
      </div>
      <form onSubmit={(event) => { event.preventDefault(); if (!held) onStart(name.trim()); }}>
        <label htmlFor="brand-first-name">ชื่อแบรนด์</label>
        <input id="brand-first-name" className="bw-tx big" value={name} maxLength={80} autoComplete="off" placeholder="ชื่อร้านหรือชื่อช่อง" disabled={held} onChange={(event) => setName(event.target.value)} />
        <p>ต่อไปเลือกโลโก้ สี เสียง และแบบซับ ไม่ใช้เครดิต</p>
        <GoButton type="submit" icon="plus" disabled={held}>เริ่มแบรนด์</GoButton>
        {children}
      </form>
    </div>
  );
}
