"use client";

/** The other three sections of a brand: its voice and music, its subtitles, and how its scripts are written. */
import Link from "next/link";
import { KitIcon } from "@/components/create/kit";
import { VoicePreviewButton } from "@/app/(dashboard)/video-editor/_components/VoicePreviewButton";
import { V2_ACCENT_COLORS, V2_TEXT_COLORS } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { useBrandVoice } from "@/app/(dashboard)/brands/_components/BrandVoicePicker";
import {
  BRAND_SUBTITLE_FONTS, BRAND_SUBTITLE_QUICK_STYLES, HEADLINE_HOOK_PRESET_META, MUSIC_MOOD_LABELS, TTS_SPEED_OPTIONS,
} from "@/app/(dashboard)/brands/_components/brand-kit-constants";
import { BRAND_PROFILE_CAPS } from "@/lib/brand-profile-limits";
import { GEMINI_VOICE_STYLES } from "@/lib/gemini-voice-styles";
import { HEADLINE_HOOK_PRESETS } from "@/lib/headline-hook";
import { MUSIC_MOODS } from "@/lib/style-pack-catalog";
import { CTA_STYLES } from "@/lib/viral-frameworks";
import { CURRENT_LOOK } from "@/lib/look";
import { renderSubtitle } from "@/remotion/renderSubtitle";
import type { FormProps } from "./brand-form";
import { Dot } from "./form-look";
import { Choice, Field, Group, More, Pro, Switch } from "./parts";

export function SoundSection({ kit, desk, disabled }: FormProps) {
  const { editable } = desk;
  const value = editable.voice;
  const voice = useBrandVoice({ value, onChange: desk.setVoice });
  return (
    <>
      <Field id="brand-voice-provider" label="แหล่งเสียง">
        <select id="brand-voice-provider" className="bw-tx" value={value.provider} disabled={disabled} onChange={(event) => voice.chooseProvider(event.target.value)}>
          <option value="gemini">Gemini AI (ฟรี ใช้ได้ทันที)</option>
          <option value="omnivoice">Hero AI Voice</option>
          <option value="elevenlabs">{kit.allowElevenLabs ? "ElevenLabs" : "ElevenLabs (PRO)"}</option>
        </select>
      </Field>
      <Field id="brand-voice-id" label="เสียงพากย์">
        <div className="bw-voice">
          <select id="brand-voice-id" className="bw-tx" value={value.voiceId ?? ""} disabled={disabled} onChange={(event) => voice.chooseVoice(event.target.value)}>
            <option value="">เสียงตั้งต้นของบัญชี</option>
            {voice.missing && <option value={value.voiceId!}>เสียงที่บันทึกไว้</option>}
            {voice.voices.map((item) => <option key={item.voice_id} value={item.voice_id}>{item.name}</option>)}
          </select>
          {voice.canPreview && (
            <VoicePreviewButton
              provider={voice.ttsProvider} geminiVoiceName={voice.resolvedGeminiId} geminiVoiceStyle={value.geminiVoiceStyle ?? "neutral"}
              voiceId={value.voiceId ?? ""} omniVoiceId={value.voiceId ?? "voice_01"} omniPreviewUrl={voice.selected?.preview_url ?? undefined}
              onPlanError={voice.setPlanNotice} className="bw-hear"
            />
          )}
        </div>
      </Field>
      {voice.planNotice
        ? <p className="bw-hint" role="status">{voice.planNotice} <Link className="bw-in" href="/pricing?source=brand_voice">ดูแผนรายเดือน</Link></p>
        : !kit.allowElevenLabs && value.provider === "elevenlabs" && (
          <p className="bw-hint">เสียง ElevenLabs ใช้ได้กับแผน PRO ขึ้นไป <Link className="bw-in" href="/pricing?source=brand_voice">ดูแผนรายเดือน</Link></p>
        )}
      {value.provider === "gemini" && voice.fellBackFrom && <p className="bw-hint" role="status" data-testid="brand-voice-fallback">สลับเป็น “เสียง AI” ให้แล้ว {voice.fellBackFrom}</p>}
      {voice.failure && (
        <div className="bw-hint" role="status" data-testid="brand-voice-failure">
          <p>{voice.failure.message}</p>
          {voice.failure.action && <Link className="pk-lk" href={voice.failure.action.href}>{voice.failure.action.label}</Link>}
          {voice.failure.retryable && <button type="button" className="pk-lk" onClick={voice.retry}>ลองโหลดอีกครั้ง</button>}
        </div>
      )}
      <Group
        label="อารมณ์เพลง"
        side={desk.activeMusicMood && <button type="button" className="pk-lk" disabled={disabled} onClick={() => desk.updateVideoDefaults({ musicMood: null })}>ใช้ตามชุดสไตล์</button>}
      >
        {MUSIC_MOODS.map((mood) => (
          <Choice key={mood} on={desk.activeMusicMood === mood} disabled={disabled} label={MUSIC_MOOD_LABELS[mood]} onPick={() => desk.updateVideoDefaults({ musicMood: mood })} />
        ))}
      </Group>
      <More label="น้ำเสียง ความเร็ว และเสียงเปลี่ยนฉาก">
        {value.provider === "gemini" && (
          <Field id="brand-voice-style" label="น้ำเสียง" note="ปกติใช้เสียง Gemini รุ่นล่าสุด แบบอื่นใช้รุ่นก่อนหน้า">
            <select
              id="brand-voice-style" className="bw-tx" value={value.geminiVoiceStyle ?? "neutral"} disabled={disabled}
              onChange={(event) => desk.patchVoice({ geminiVoiceStyle: event.target.value as typeof value.geminiVoiceStyle })}
            >
              {GEMINI_VOICE_STYLES.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
            </select>
          </Field>
        )}
        <Group label="พูดเร็วแค่ไหน">
          {TTS_SPEED_OPTIONS.map((speed) => (
            <Choice key={speed.value} on={desk.activeTtsSpeed === speed.value} disabled={disabled} label={`${speed.note} ${speed.label}`} onPick={() => desk.patchVoice({ ttsSpeed: speed.value })} />
          ))}
        </Group>
        <Switch id="brand-sfx-mode" on={desk.activeSfxMode === "subtle"} disabled={disabled} label="เสียงตอนเปลี่ยนฉาก" note="เสียงเบาๆ ทุกครั้งที่ภาพเปลี่ยน" onChange={desk.setTransitionSound} />
      </More>
    </>
  );
}

export function SubtitleSection({ kit, desk, disabled }: FormProps) {
  const { editable, subtitleConfig } = desk;
  const presets = kit.library!.subtitlePresets;
  const has = (hex: string, colour: string) => colour.toUpperCase() === hex;
  return (
    <>
      <Group label="แบบซับ" className="bw-subs">
        {BRAND_SUBTITLE_QUICK_STYLES.map((style) => (
          <button key={style.key} type="button" className="bw-sub" aria-pressed={subtitleConfig.preset === style.preset} disabled={disabled} onClick={() => desk.selectQuickStyle(style)}>
            <span className="bw-sub-s" aria-hidden="true">
              {renderSubtitle("ตัวอย่างซับ", style.textColor, 19, false, style.preset, subtitleConfig.fontFamily, subtitleConfig.fontWeight, -1, 60, style.effect, style.accentColor, {
                shadow: style.shadow, outline: style.outline, outlineSize: subtitleConfig.outlineSize, lineBudgetSize: subtitleConfig.fontSize, look: CURRENT_LOOK,
              })}
            </span>
            <span>{style.label}</span>
          </button>
        ))}
      </Group>
      {presets.length > 0 && (
        <Field id="brand-subtitle-preset" label="หรือใช้แบบซับที่คุณบันทึกไว้">
          <select id="brand-subtitle-preset" className="bw-tx" value={editable.subtitle.presetId ?? ""} disabled={disabled} onChange={(event) => desk.selectSubtitlePreset(event.target.value)}>
            <option value="">ใช้แบบที่เลือกด้านบน</option>
            {presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select>
        </Field>
      )}
      <Group label="ตัวอักษร">
        {BRAND_SUBTITLE_FONTS.map((font) => (
          <Choice
            key={font.value} on={subtitleConfig.fontFamily === font.value} disabled={disabled} note={font.note}
            label={<span style={{ fontFamily: `'${font.value}', sans-serif` }}>{font.label}</span>}
            onPick={() => desk.updateSubtitleConfig({ fontFamily: font.value })}
          />
        ))}
      </Group>
      <Switch
        id="brand-headline-hook-enabled" on={desk.headlineEnabled} disabled={disabled} label="พาดหัว 3 วินาทีแรก" note="ขึ้นหัวข้อตัวใหญ่ตอนเปิดคลิป"
        onChange={(on) => desk.updateVideoDefaults({ headlineHookEnabled: on })}
      />
      {desk.headlineEnabled && (
        <Group label="แบบพาดหัว">
          {HEADLINE_HOOK_PRESETS.map((preset) => (
            <Choice
              key={preset} on={desk.headlinePreset === preset} disabled={disabled} label={HEADLINE_HOOK_PRESET_META[preset].label}
              onPick={() => desk.updateVideoDefaults({ headlineHookEnabled: true, headlineHookPreset: preset })}
            />
          ))}
        </Group>
      )}
      <More label="สีซับ คำเน้น และจังหวะตัดภาพ">
        <Group label="สีตัวหนังสือ" className="bw-chips">
          {V2_TEXT_COLORS.map((hex) => <Dot key={hex} hex={hex} on={has(hex, subtitleConfig.textColor)} disabled={disabled} label={`สีข้อความซับ ${hex}`} onPick={() => desk.updateSubtitleConfig({ textColor: hex })} />)}
        </Group>
        <Group label="สีคำเน้น" className="bw-chips">
          {V2_ACCENT_COLORS.map((hex) => <Dot key={hex} hex={hex} on={has(hex, subtitleConfig.accentColor)} disabled={disabled} label={`สีไฮไลต์ซับ ${hex}`} onPick={() => desk.updateSubtitleConfig({ accentColor: hex })} />)}
        </Group>
        <Switch id="brand-highlight-keywords" on={desk.highlightKeywords} disabled={disabled} label="เน้นคำสำคัญให้เอง" note="ใส่สีตัวเลขและคำเด่น 1 ถึง 2 คำ" onChange={desk.setHighlightKeywords} />
        <Switch id="brand-stat-cards" on={desk.statCards} disabled={disabled} label="การ์ดตัวเลข" note="ขึ้นการ์ดเมื่อบทพูดมีตัวเลขสำคัญ" onChange={desk.setStatCards} />
        <Switch id="brand-punch-zoom" on={desk.punchZoom} disabled={disabled} label="ซูมเข้าตอนประโยคสำคัญ" onChange={(on) => desk.updateVideoDefaults({ punchZoom: on })} />
        <Group label="เปลี่ยนภาพแบบไหน">
          <Choice on={desk.activeBrollTransition === "dissolve"} disabled={disabled} label="ค่อยๆ ละลาย" onPick={() => desk.updateVideoDefaults({ brollTransition: "dissolve" })} />
          <Choice on={desk.activeBrollTransition === "cut"} disabled={disabled} label="ตัดทันที" onPick={() => desk.updateVideoDefaults({ brollTransition: "cut" })} />
        </Group>
      </More>
    </>
  );
}

export function ScriptSection({ kit, desk, disabled }: FormProps) {
  const { editable, analyzing, analyzeInput, analyzeMessage, nicheIdeas, drillingNiches, nicheError } = desk;
  const { script } = editable;
  const helps = kit.heroScriptAllowed;
  return (
    <>
      <Field id="brand-niche" label="ทำเรื่องอะไร">
        <input id="brand-niche" className="bw-tx" value={editable.niche} maxLength={BRAND_PROFILE_CAPS.shortFieldChars} disabled={disabled} placeholder="เช่น ขนมทำเองที่บ้าน" onChange={(event) => desk.patchBrand({ niche: event.target.value })} />
      </Field>
      <Field id="brand-audience" label="อยากให้ใครดู">
        <input id="brand-audience" className="bw-tx" value={editable.audience} maxLength={BRAND_PROFILE_CAPS.audienceChars} disabled={disabled} placeholder="เช่น แม่บ้านที่อยากมีรายได้เสริม" onChange={(event) => desk.patchBrand({ audience: event.target.value })} />
      </Field>
      <Field id="brand-tone" label="พูดแบบไหน">
        <input id="brand-tone" className="bw-tx" value={script.tone} maxLength={BRAND_PROFILE_CAPS.shortFieldChars} disabled={disabled} placeholder="เช่น เป็นกันเอง ไม่ขายตรง" onChange={(event) => desk.patchScript({ tone: event.target.value })} />
      </Field>
      <Group label="ชวนคนดูทำอะไรตอนจบ" className="bw-col">
        {CTA_STYLES.map((cta) => <Choice key={cta.key} on={script.ctaStyle === cta.key} disabled={disabled} label={cta.label} note={cta.description} onPick={() => desk.patchScript({ ctaStyle: cta.key })} />)}
      </Group>
      <More label="ให้ AI อ่านงานเดิมแล้วกรอกให้">
        {helps ? (
          <>
            <Field id="brand-analyze" label="วางบทพูด โพสต์ หรือลิงก์ที่ชอบ">
              <textarea id="brand-analyze" className="bw-tx" rows={3} value={analyzeInput} disabled={disabled || analyzing} placeholder="ข้อความ 1 ถึง 2 ย่อหน้า หรือลิงก์ https://" onChange={(event) => desk.setAnalyzeInput(event.target.value)} />
            </Field>
            <button type="button" className="pk-b2" disabled={disabled || analyzing || analyzeInput.trim().length < 10} onClick={() => void desk.runScriptAnalyze()}>{analyzing ? "กำลังอ่าน…" : "อ่านแล้วกรอกให้"}</button>
            <p role="status" className={analyzeMessage?.tone === "error" ? "bw-bad" : undefined}>{analyzeMessage?.text}</p>
          </>
        ) : (
          <p><Pro /> ใช้ได้กับแผน PRO ขึ้นไป <Link className="bw-in" href="/pricing?source=brands_script_dna">ดูแผนรายเดือน</Link></p>
        )}
      </More>
      {helps && (
        <More label="หาเรื่องเฉพาะทางที่คู่แข่งน้อย">
          <p>AI แตกเรื่องของคุณเป็น 7 มุม แตะอันที่ชอบแล้วกรอกให้เลย</p>
          <button
            type="button" className="pk-b2" disabled={disabled || drillingNiches || !(editable.niche.trim() || kit.payload.niche.trim())}
            onClick={() => void desk.runNicheDrilldown()}
          >{drillingNiches ? "กำลังหา…" : "หา 7 มุม"}</button>
          {nicheError && <p role="alert" className="bw-bad">{nicheError}</p>}
          {nicheIdeas.length > 0 && (
            <div className="bw-col" role="group" aria-label="มุมที่หาได้">
              {nicheIdeas.map((idea) => (
                <Choice
                  key={idea.niche} on={editable.niche === idea.niche} disabled={disabled} label={idea.niche}
                  note={<>{idea.why}<br />ตัวอย่าง: {idea.sampleTopics[0]}</>}
                  onPick={() => desk.patchBrand({ niche: idea.niche, audience: idea.audience })}
                />
              ))}
            </div>
          )}
        </More>
      )}
      <More label={`คำที่ห้ามใช้ ${script.bannedWords.length} จาก ${BRAND_PROFILE_CAPS.bannedWords} คำ`}>
        <Field id="brand-banned-word-input" label="ไม่อยากให้มีคำว่า">
          <div className="bw-add">
            <input
              id="brand-banned-word-input" className="bw-tx" value={desk.bannedWordInput} disabled={disabled} autoComplete="off"
              onChange={(event) => desk.setBannedWordInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" || event.key === ",") { event.preventDefault(); desk.addBannedWord(desk.bannedWordInput); } }}
            />
            <button type="button" className="pk-b2" disabled={disabled || !desk.bannedWordInput.trim()} onClick={() => desk.addBannedWord(desk.bannedWordInput)}>เพิ่ม</button>
          </div>
        </Field>
        {script.bannedWords.length > 0 && (
          <ul className="bw-words">
            {script.bannedWords.map((word) => (
              <li key={word}>{word}<button type="button" disabled={disabled} aria-label={`ลบคำต้องห้าม ${word}`} onClick={() => { desk.removeBannedWord(word); document.getElementById("brand-banned-word-input")?.focus(); }}><KitIcon name="x" /></button></li>
            ))}
          </ul>
        )}
      </More>
      <More label="โน้ตเรื่องการเขียน">
        <Field id="brand-analysis-notes" label="เปิดเรื่องอย่างไร เรียกตัวเองว่าอะไร">
          <textarea id="brand-analysis-notes" className="bw-tx" rows={4} value={script.analysisNotes ?? ""} maxLength={BRAND_PROFILE_CAPS.longFieldChars} disabled={disabled} onChange={(event) => desk.patchScript({ analysisNotes: event.target.value || null })} />
        </Field>
      </More>
    </>
  );
}
