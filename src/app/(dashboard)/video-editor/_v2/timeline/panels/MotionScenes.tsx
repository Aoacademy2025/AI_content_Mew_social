"use client";

import { useEffect, useRef, useState } from "react";
import { withLookText } from "@/lib/look";
import {
  buildMotionBrollUri, motionTemplatesForTheme, MOTION_THEMES, MOTION_MASCOT_IDS, planMotionSceneForWindow,
  type MotionTemplateConfig, type MotionThemeId, type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { timeMotionCard } from "@/lib/motion-insert-copy";
import { pickedMotionInsert } from "@/lib/picked-motion-insert";
import { paintMotionBrollCanvas } from "@/remotion/MotionBrollScene";
import type { PartProps, PictureTool } from "../types";

const fields = [
  ["headerText", "หัวเรื่อง", 64], ["badgeText", "ป้าย", 40], ["title", "ข้อความหลัก", 80],
  ["subtitle", "ข้อความรอง", 140], ["leftText", "ฝั่งซ้าย", 64], ["rightText", "ฝั่งขวา", 64],
] as const;
const mascots = ["ผ้าพันคอ", "แว่นตา", "หมวกแก๊ป", "หุ่น AI"];
const noWords = "ช่วงนี้ไม่มีคำพูด พิมพ์ข้อความในการ์ดหรือเลือกช่วงอื่น";

export function sceneChange(windowIndex: number, motionTemplate: MotionTemplateConfig) {
  const keyword = motionTemplate.templateId;
  return { windowIndex, change: {
    src: buildMotionBrollUri(keyword), kind: "motion" as const, keyword, enabled: true, stillImage: false, motionTemplate,
  } };
}

function Sample({ config, look }: { config: MotionTemplateConfig; look: unknown }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) paintMotionBrollCanvas(canvas.current, config, .72, { look });
  }, [config, look]);
  return <canvas ref={canvas} width={180} height={320} aria-hidden="true" />;
}

export function MotionScenes({ model, chosen, change, busy }: PartProps & {
  chosen: NonNullable<PictureTool["chosen"]>; change: PictureTool["change"]; busy: boolean;
}) {
  const { picture, words, say, panel } = model;
  const { motion, windows } = picture;
  const { now, brandCi, look } = motion;
  const themeField = useRef<HTMLSelectElement>(null);
  const wish = panel.wish?.tab === "picture" && panel.wish.part === "motion" ? panel.wish : null;
  const [theme, setTheme] = useState<MotionThemeId>(wish?.themeId ?? now?.themeId ?? "doodle-explainer");
  const [mascot, setMascot] = useState(now?.mascot ?? "stickman-scarf");
  const [draft, setDraft] = useState<MotionTemplateConfig | null>(now);
  // Follow a new scene (also undo/redo) without remounting the focused control.
  const [previous, setPrevious] = useState(now);
  if (previous !== now) {
    setPrevious(now);
    setDraft(now);
    setMascot(now?.mascot ?? "stickman-scarf");
    setTheme(wish?.themeId ?? now?.themeId ?? "doodle-explainer");
  }
  const templates = motionTemplatesForTheme(theme);
  const active = draft?.themeId === theme ? draft : null;
  const template = active?.templateId ?? templates[0].id;
  const span = chosen.window;
  const speech = [words.spoken, words.captions] as const;
  const common = { brandCi, mascot, themeId: theme, totalWindows: windows.length };

  if (wish && theme !== wish.themeId) setTheme(wish.themeId);
  useEffect(() => {
    if (!wish) return;
    themeField.current?.focus();
    panel.done();
  }, [wish, panel]);

  function plan(one: typeof span, index: number, templateId?: MotionTemplateId) {
    const captionText = motion.wordsOf(one.index);
    return withLookText(look, () => timeMotionCard(planMotionSceneForWindow({
      ...common, windowIndex: index, captionText, templateId,
    }), one, ...speech));
  }

  function auto(all: boolean) {
    const changes = windows.flatMap((one, index) => {
      if ((!all && one.index !== span.index) || !motion.wordsOf(one.index).trim()) return [];
      return [sceneChange(one.index, plan(one, index))];
    });
    if (!changes.length) return say(noWords);
    if (change(changes)) {
      const here = changes.find((one) => one.windowIndex === span.index);
      if (here) setDraft(here.change.motionTemplate);
    }
  }

  function pick(id: MotionTemplateId, edited = false) {
    const typed = edited && active ? Object.fromEntries(fields.map(([key]) => [key, active[key]])) : undefined;
    const config = withLookText(look, () => pickedMotionInsert({
      template: id, captionText: motion.wordsOf(span.index), index: chosen.number - 1,
      count: windows.length, brandCi, mascot, typed, span, speech,
    }));
    if (!config) {
      if (!edited) setDraft({ themeId: theme, templateId: id });
      return say(noWords);
    }
    if (change([sceneChange(span.index, config)])) setDraft(config);
  }

  return (
    <div className="te-motion">
      <h3>ฉากโมชัน</h3>
      <label>สไตล์ฉาก
        <select ref={themeField} value={theme} onChange={(e) => {
          setTheme(e.target.value as MotionThemeId);
          setDraft(null);
        }}>
          {MOTION_THEMES.map(({ id, thaiLabel }) => <option key={id} value={id}>{thaiLabel.split(" (")[0]}</option>)}
        </select>
      </label>
      <div className="te-tools-row te-options" role="group" aria-label="ตัวละคร">
        {MOTION_MASCOT_IDS.map((id, i) => (
          <button type="button" key={id} aria-pressed={mascot === id} onClick={() => setMascot(id)}>{mascots[i]}</button>
        ))}
      </div>
      <div className="te-tools-row">
        <button type="button" className="te-action" onClick={() => auto(false)}>จัดฉากนี้ให้</button>
        <button type="button" className="te-action" onClick={() => auto(true)}>จัดฉากทั้งคลิป</button>
      </div>
      <div className="te-scene-grid">
        {templates.map(({ id, thaiLabel }) => (
          <button key={id} type="button" className="te-tile" aria-disabled={busy} aria-pressed={active?.templateId === id} onClick={() => pick(id)}>
            <span className="te-art"><Sample config={plan(span, chosen.number - 1, id)} look={look} /></span>
            {thaiLabel.split(" (")[0]}
          </button>
        ))}
      </div>
      <div className="te-copy">
        {fields.map(([key, label, maxLength]) => <label key={key}>{label}
          <input value={active?.[key] ?? ""} maxLength={maxLength}
            onChange={(e) => setDraft({ ...active, themeId: theme, templateId: template, [key]: e.target.value })} />
        </label>)}
      </div>
      <button type="button" className="te-action" onClick={() => pick(template, true)}>
        ใช้ฉากนี้
      </button>
    </div>
  );
}
