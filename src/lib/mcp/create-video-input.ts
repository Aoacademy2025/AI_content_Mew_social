import { z } from "zod";
import { GEMINI_VOICES } from "@/lib/gemini-voices";
import { GEMINI_VOICE_STYLES } from "@/lib/gemini-voice-styles";
import { MCP_BROLL_SOURCES } from "@/lib/mcp/broll-source";
import { V2_QUICK_STYLES } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import {
  TARGET_DURATION_SEC_MAX,
  TARGET_DURATION_SEC_MIN,
  TTS_SPEED_MAX,
  TTS_SPEED_MIN,
} from "@/lib/tts-pace";
import {
  TIGHTEN_MAX_MAX_GAP_MS,
  TIGHTEN_MAX_SPEED,
  TIGHTEN_MIN_MAX_GAP_MS,
  TIGHTEN_MIN_SPEED,
} from "@/lib/presenter-tighten";
import {
  HEADLINE_HOOK_PRESETS,
  MAX_HEADLINE_HOOK_DURATION_MS,
  MIN_HEADLINE_HOOK_DURATION_MS,
} from "@/lib/headline-hook";
import { SFX_MODES } from "@/lib/transition-sfx";
import { MAX_STITCH_CLIPS, MIN_STITCH_CLIPS } from "@/lib/presenter-stitch";
import { ACTIVE_STYLE_PACK_IDS } from "@/lib/style-pack-catalog";
import { MOTION_MASCOT_IDS, MOTION_THEME_IDS } from "@/lib/motion-broll-catalog";

const GEMINI_VOICE_IDS = GEMINI_VOICES.map((voice) => voice.id) as [
  (typeof GEMINI_VOICES)[number]["id"],
  ...(typeof GEMINI_VOICES)[number]["id"][],
];

const GEMINI_VOICE_STYLE_IDS = GEMINI_VOICE_STYLES.map((style) => style.id) as [
  (typeof GEMINI_VOICE_STYLES)[number]["id"],
  ...(typeof GEMINI_VOICE_STYLES)[number]["id"][],
];

// Same catalog the web editor's quick-style buttons use (V2_QUICK_STYLES) — never a
// second hardcoded list (T4, Global Constraints "New MCP inputs").
const SUBTITLE_STYLE_IDS = V2_QUICK_STYLES.map((style) => style.key) as [
  (typeof V2_QUICK_STYLES)[number]["key"],
  ...(typeof V2_QUICK_STYLES)[number]["key"][],
];

const HEADLINE_HOOK_PRESET_IDS = [...HEADLINE_HOOK_PRESETS] as [
  (typeof HEADLINE_HOOK_PRESETS)[number],
  ...(typeof HEADLINE_HOOK_PRESETS)[number][],
];

const TEMPLATE_IDS = [...ACTIVE_STYLE_PACK_IDS] as [
  (typeof ACTIVE_STYLE_PACK_IDS)[number],
  ...(typeof ACTIVE_STYLE_PACK_IDS)[number][],
];

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;

/** Public create_video_job input contract shared by MCP registration and tests. */
export const createVideoJobInputShape = {
  // T14 (G2): optional in the schema only so a clip-only call can omit it; the server still
  // refuses a call with neither `script` nor a clip (`invalid_input`). Agent-neutral (G13): no
  // oneOf/anyOf — the either/or rules live in the descriptions and are validated server-side.
  script: z.string().min(1).max(20000).optional()
    .describe("สคริปต์ที่จะให้พากย์ — จำเป็นเสมอ ยกเว้นเมื่อส่งคลิปพิธีกร (clipUrl หรือ clipUploadId) ซึ่งใช้เสียงในคลิปเองทำซับ"),
  title: z.string().max(200).optional(),
  templateId: z.enum(TEMPLATE_IDS).optional()
    .describe("สไตล์เทมเพลตวิดีโอและภาพ B-roll สำเร็จรูป (ดูรายการจาก get_video_options.templates) — ตั้งค่าโทนและสไตล์ภาพ B-roll ทุกโหมด (โทนฟุตเทจและจังหวะตัดของ stock, รูปแบบศิลปะ แนวเล่าเรื่อง และชุดสีของ hero-ai-image / automix) พร้อมซับไตเติล พาดหัวฮุค ไฮไลต์คำ การ์ดสถิติ โทนเสียงพากย์ SFX ซูมจังหวะผู้พูด และเพลงประกอบให้อัตโนมัติ (อาร์กิวเมนต์อื่นที่ระบุมาจะทับค่าเริ่มต้นของเทมเพลตเสมอ)"),
  styleSlug: z.string().min(2).max(96).optional()
    .describe("รหัสสไตล์คลิป (clip_style) จาก search_styles — สวมสูตรตัดต่อทั้งคลิป (โทน B-roll, ซับ, พาดหัว, SFX, จังหวะ, เพลง) พร้อมคงเสียงพากย์และโลโก้จากแบรนด์ของคุณโดยอัตโนมัติ (อาร์กิวเมนต์อื่นที่ระบุมาจะทับค่าเริ่มต้นของสไตล์เสมอ)"),
  autoMatchStyle: z.boolean().optional()
    .describe("true = ให้ระบบ Smart Match เลือกสไตล์คลิป (clip_style) ที่เข้ากับ script / title / storyBrief และแผนของคุณโดยอัตโนมัติ (เมื่อไม่ได้ส่ง styleSlug) พร้อมแนะนำตัวเลือก PRO ใน warnings ถ้ามีตัวเลือกที่เข้ากว่า"),
  useBrandColorsOverride: z.boolean().optional()
    .describe("true = คงสูตรตัดต่อของ styleSlug / autoMatchStyle แต่ปรับชุดสีและสีเน้นซับให้ตรงกับสีแบรนด์ใน แบรนด์ของฉัน"),
  insertSlug: z.string().min(2).max(96).optional()
    .describe("รหัส motion_insert จาก search_styles เช่น การ์ดสถิติ พาดหัว หรือซับ หากเลือก motion_broll เดี่ยว ๆ กับสคริปต์ใหม่ จะใช้ธีมทั้งคลิปและวางการ์ดในช่วงแรก ระบุ insertWindowIndex เพื่อใส่เฉพาะช่วง"),
  insertWindowIndex: z.number().int().min(0).max(119).optional()
    .describe("ลำดับช่วง B-roll เริ่มที่ 0 สำหรับวาง motion_broll เฉพาะช่วงนั้น หากช่วงนั้นไม่มีคำพูดจะข้ามการ์ด"),
  motionThemeId: z.enum(MOTION_THEME_IDS).optional()
    .describe("ธีมฉาก Motion B-Roll / HyperFrames วาดด้วยโค้ดทั้งคลิป (doodle-explainer | cue-step-board | hyperframe-kinetic) — เมื่อระบุ ระบบจะสร้างฉากแอนิเมชันจากบทพูดและซิงค์สี/ฟอนต์ Brand CI อัตโนมัติตั้งแต่รอบแรกโดยไม่ใช้เครดิตสร้างภาพและไม่ต้องใช้คีย์สต็อก"),
  motionMascot: z.enum(MOTION_MASCOT_IDS).optional()
    .describe("รูปแบบตัวละครประจำช่องสำหรับฉาก Motion B-Roll: stickman-scarf (ผ้าพันคอสีแบรนด์ ค่าเริ่มต้น) | stickman-glasses (แว่นตากลม) | stickman-cap (หมวกแก๊ปสีแบรนด์) | ai-bot (หุ่นยนต์ AI หน้าจอดิจิทัล)"),
  voiceProvider: z.enum(["gemini", "elevenlabs"]).optional(),
  voiceId: z.string().optional(),
  geminiVoiceName: z.enum(GEMINI_VOICE_IDS).optional(),
  geminiVoiceStyle: z.enum(GEMINI_VOICE_STYLE_IDS).optional(),
  ttsSpeed: z.number().min(TTS_SPEED_MIN).max(TTS_SPEED_MAX).optional()
    .describe("ความเร็วเสียงพากย์ TTS (0.85–1.25; ค่าเริ่มต้น 1.0) — ใช้เฉพาะงานสร้างจาก script"),
  targetDurationSec: z.number().min(TARGET_DURATION_SEC_MIN).max(TARGET_DURATION_SEC_MAX).optional()
    .describe("เป้าหมายความยาวคลิปเป็นวินาที (5–600) — ระบบคำนวณความเร็ว TTS อัตโนมัติในช่วง 0.85x–1.20x เพื่อให้ใกล้เป้าหมายที่สุดโดยยังฟังเป็นธรรมชาติ"),
  avatarMode: z.enum(["none", "full", "bookend", "bookend-both"]).optional(),
  avatarId: z.string().optional(),
  avatarEngine: z.enum(["avatar_iii", "avatar_iv", "avatar_v"]).optional(),
  avatarIntroSecs: z.number().int().min(1).max(30).optional(),
  avatarTailSecs: z.number().int().min(1).max(30).optional(),
  avatarScale: z.number().min(0.1).max(2.5).optional(),
  avatarOffsetX: z.number().min(-2).max(2).optional(),
  avatarOffsetY: z.number().min(-2).max(2).optional(),
  bgmFile: z.string().optional(),
  bgmVolume: z.number().min(0).max(1).optional(),
  subtitleMode: z.enum(["sentence", "1", "2", "3", "4"]).optional(),
  subtitlePosition: z.enum(["top", "middle", "bottom"]).optional(),
  subtitleSize: z.number().int().min(30).max(160).optional(),
  subtitleStyle: z.enum(SUBTITLE_STYLE_IDS).optional()
    .describe("โทนซับ: viral (เด้งไวรัล) | shadow (เงาเข้ม) | outline (ขอบหนา) | clean (มินิมอล)"),
  subtitleColor: z.string().regex(HEX_COLOR).optional(),
  subtitleAccentColor: z.string().regex(HEX_COLOR).optional(),
  highlightKeywords: z.boolean().optional()
    .describe("true = ไฮไลต์คำสำคัญหรือตัวเลขเด่น 1–2 คำต่อการ์ดซับอัตโนมัติด้วยสีเน้น (accentColor)"),
  statCards: z.boolean().optional()
    .describe("true = แสดงการ์ดอินโฟกราฟิก/สถิติตัวเลขเด่น (เช่น 300%, 10x, ฿990) อัตโนมัติบนซีนที่มีข้อมูลตัวเลข"),
  allowMotionBeats: z.boolean().optional()
    .describe("ควบคุมการแทรกฉาก Motion B-Roll อัตโนมัติ (0 เครดิต) ในโหมด automix บนจังหวะตัวเลข/สถิติ/เปรียบเทียบ/เช็กลิสต์ (ส่ง false เพื่อปิด)"),
  sfxMode: z.enum(SFX_MODES).optional()
    .describe("เอฟเฟกต์เสียงเปลี่ยนฉาก: none (ปิด ค่าเริ่มต้น) | subtle (เสียง whoosh/pop เบา ๆ -18 dB ตอนตัดสลับภาพโดยไม่กลบเสียงพากย์)"),
  headlineHook: z.string().min(1).max(200).optional()
    .describe("ข้อความพาดหัวฮุค 3 วินาทีแรกด้านบนของคลิป (ไม่เกิน 64 ตัวอักษร 2 บรรทัด — ระบบตัดให้พอดีอัตโนมัติ)"),
  headlineHookSubtext: z.string().max(200).optional()
    .describe("ข้อความรองใต้พาดหัวฮุคเปิดคลิป (ไม่เกิน 90 ตัวอักษร 1 บรรทัด)"),
  headlineHookStyle: z.enum(HEADLINE_HOOK_PRESET_IDS).optional()
    .describe("สไตล์การ์ดพาดหัวเปิดคลิป: banner (แถบพาดหัวเต็มความกว้าง) | stat-burst (ป้ายสถิติ/ตัวเลขเด่น) | question-pill (แคปซูลคำถามชวนคิด) | viral | news | clean"),
  headlineHookDurationMs: z.number().int().min(MIN_HEADLINE_HOOK_DURATION_MS).max(MAX_HEADLINE_HOOK_DURATION_MS).optional()
    .describe("ระยะเวลาแสดงพาดหัวเปิดคลิป (3000–20000 ms; ค่าเริ่มต้น 3500 ms)"),
  visualHook: z.string().min(1).max(200).optional()
    .describe("ชื่อเรียกย่อของ headlineHook — ข้อความฮุคเปิดคลิป 3 วินาทีแรก"),
  visualHookStyle: z.enum(HEADLINE_HOOK_PRESET_IDS).optional()
    .describe("ชื่อเรียกย่อของ headlineHookStyle — สไตล์การ์ดฮุคเปิดคลิป (banner | stat-burst | question-pill | viral | news | clean)"),
  brandProfileId: z.string().max(64).optional()
    .describe("ใช้สไตล์ซับของแบรนด์นี้ — ถ้ามีแบรนด์ active แบรนด์เดียว ระบบเลือกให้อัตโนมัติโดยไม่ต้องระบุ"),
  brollSource: z.enum(MCP_BROLL_SOURCES).optional()
    .describe("stock = วิดีโอสต็อกฟรีตามโทนเทมเพลต (ค่าเริ่มต้น), hero-ai-image = สร้างภาพ AI ทุกช่วงตามสไตล์ภาพของเทมเพลต, automix = ผสมวิดีโอสต็อกและภาพ AI ตามสไตล์เทมเพลต, external = เว้นช่อง B-roll ไว้ให้นำเข้าภาพหรือวิดีโอของคุณเองผ่าน replace_broll_window (ไม่ใช้เครดิตสร้างภาพ Hero)"),
  // T6 (ADR 0064, G2): beta-gated server-side (feature_not_enabled otherwise). Omitted = the
  // existing behaviour, byte-identical.
  exportMode: z.enum(["auto", "hold"]).optional()
    .describe("hold = เรนเดอร์ตัวอย่างแล้วพักไว้ให้ตรวจ/แก้ด้วย get_edit_state + set_caption_text ก่อนสั่ง export_video; auto = ส่งออกอัตโนมัติ (ค่าเริ่มต้น)"),
  // T14 (ADR 0065, G2/G28): a presenter clip the customer already has (e.g. made in HeyGen).
  // Beta-gated server-side (feature_not_enabled otherwise). All three omitted = the existing
  // behaviour, byte-identical.
  clipUrl: z.string().max(4096).optional()
    .describe("ลิงก์ https สาธารณะของคลิปพิธีกรแนวตั้ง (mp4/mov/webm) — ระบบดาวน์โหลดเอง แล้วทำวิดีโอจากเสียงในคลิป (ไม่ต้องมี script). ส่ง clipUrl หรือ clipUploadId อย่างใดอย่างหนึ่งเท่านั้น ห้ามส่งทั้งคู่"),
  clipUploadId: z.string().max(64).optional()
    .describe("uploadId จาก create_upload_url(kind: \"presenter\") หลังจาก PUT ไฟล์คลิปพิธีกรแล้ว — ใช้เมื่อคลิปไม่มีลิงก์สาธารณะ. ส่ง clipUploadId หรือ clipUrl อย่างใดอย่างหนึ่งเท่านั้น ห้ามส่งทั้งคู่"),
  clipUrls: z.array(z.string().max(4096)).min(MIN_STITCH_CLIPS).max(MAX_STITCH_CLIPS).optional()
    .describe("รายการลิงก์ https สาธารณะของคลิปพิธีกรแนวตั้ง (1–10 คลิป) — ระบบนำมาต่อเรียงกัน ปรับความละเอียด 1080×1920 30fps และครอสเฟดเสียง 12 ms อัตโนมัติก่อนถอดซับ"),
  clipUploadIds: z.array(z.string().max(64)).min(MIN_STITCH_CLIPS).max(MAX_STITCH_CLIPS).optional()
    .describe("รายการ uploadId จาก create_upload_url(kind: \"presenter\") (1–10 คลิป) — ระบบนำมาต่อเรียงกันตามลำดับพร้อมครอสเฟดเสียง 12 ms อัตโนมัติก่อนถอดซับ"),
  cutawayLayout: z.enum(["auto", "fillYourself"]).optional()
    .describe("ใช้ได้เฉพาะเมื่อส่งคลิป: auto = ระบบสลับ B-roll เข้าบางช่วงให้ (ค่าเริ่มต้น); fillYourself = ทุกช่วงเป็นพิธีกร ไม่มี B-roll อัตโนมัติ แล้วค่อยใส่ B-roll เองทีละช่วงด้วย replace_broll_window"),
  presenterFit: z.enum(["crop", "contain"]).optional()
    .describe("การจัดวางคลิปพิธีกรลงเฟรมแนวตั้ง 9:16: crop = ครอปกลางเต็มจอ 9:16 (ค่าเริ่มต้น); contain = วางเต็มเฟรมพร้อมพื้นหลังเบลอ (เหมาะกับคลิปแนวนอน 16:9 หรือจัตุรัส)"),
  tighten: z.boolean().optional()
    .describe("ใช้เฉพาะเมื่อส่งคลิปพิธีกร (clipUrl / clipUploadId): true = ตัดช่องว่างเงียบ > 400 ms เหลือ 100 ms พร้อมครอสเฟดเสียง 12 ms และเร่งจังหวะ 1.10x อัตโนมัติก่อนถอดซับ"),
  tightenMaxGapMs: z.number().int().min(TIGHTEN_MIN_MAX_GAP_MS).max(TIGHTEN_MAX_MAX_GAP_MS).optional()
    .describe("ใช้คู่กับคลิปพิธีกร: ความยาวช่องว่างเงียบขั้นต่ำที่จะตัดออก (250–2000 ms; ค่าเริ่มต้น 400 ms)"),
  tightenSpeed: z.number().min(TIGHTEN_MIN_SPEED).max(TIGHTEN_MAX_SPEED).optional()
    .describe("ใช้คู่กับคลิปพิธีกร: ความเร็วคลิปหลังตัดช่องว่างเงียบ (1.0–1.25; ค่าเริ่มต้น 1.10)"),
  punchZoom: z.boolean().optional()
    .describe("true = ซูมสลับจังหวะ 1.00x ↔ 1.15x บนภาพพิธีกรอัตโนมัติตามรอยตัดหรือประโยค โดยไม่กระทบตำแหน่งซับไตเติล"),
  storyUploadIds: z.array(z.string().max(64)).min(1).max(20).optional()
    .describe("รายการ uploadId ของฟุตเทจจริง (วิดีโอ/รูปจาก create_upload_url kind video/image ที่อัปโหลดพร้อมแล้ว) ให้ AI Story Director ตัดสลับตามจังหวะบีต เปิดด้วยเสียงคลิปจริง สโลว์โมชันช็อตพีค และขึ้นป้ายเล่าเรื่องอัตโนมัติ (0 เครดิตภาพ AI)"),
  storyBrief: z.string().max(1000).optional()
    .describe("โจทย์สั้น ๆ 1–2 บรรทัดสำหรับโหมดผู้กำกับฟุตเทจ (ใช้คู่กับ storyUploadIds เมื่อต้องการให้ระบบร่างสคริปต์และวางป้ายภารกิจ/ไฮไลต์ให้อัตโนมัติ)"),
  storyVoiceMode: z.enum(["real-moments", "tts"]).optional()
    .describe("โหมดเสียงสำหรับ AI Story Director (ใช้คู่กับ storyUploadIds): real-moments = สไตล์ TikTok Vlog ใช้เสียงพูด/เชียร์จริงในคลิป + เพลง + ป้ายข้อความรีแอคชัน โดยไม่มีเสียง AI พากย์ทับ; tts = สร้างเสียงพากย์ AI บรรยายตามสคริปต์"),
  storyEdlJson: z.string().max(16000).optional()
    .describe("JSON string ของแผนคัดช็อต (VisionDirectorSelection: { headline, subheadline, shots: [{ clipIndex, inSec, outSec, role, keepClipAudio, slowMo, heroFreeze, captionText }], checklistItems, ... }) ที่ Agent ของคุณคัดเลือกเองจาก inspect_footage_pack — ใช้สมองโมเดลของคุณเอง 100% โดยไม่เสียเครดิตวิเคราะห์ AI ฝั่งเซิร์ฟเวอร์"),
  dualTikTokExport: z.boolean().optional()
    .describe("true = ส่งออกไฟล์คู่สำหรับ TikTok เพิ่มอีก 1 ลิงก์ (tiktokSoundVideoUrl: วิดีโอเดียวกันแต่ตัดเสียงเพลงออก เหลือเสียงพูด+เสียงคลิปจริง+SFX ที่ -14 LUFS เพื่อนำไปใส่เพลงกระแสใน TikTok โดยไม่ติดลิขสิทธิ์)"),
  quoteId: z.string().min(1).max(64).optional(),
  idempotencyKey: z.string().max(120).optional(),
} satisfies z.ZodRawShape;

export const createVideoJobInputSchema = z.object(createVideoJobInputShape);
export type CreateVideoJobInput = z.infer<typeof createVideoJobInputSchema>;

/** Preparation supports external before the execution/edit lane is enabled. */
export const prepareVideoJobInputShape = {
  resumeJobId: z.string().min(1).max(64).optional().describe("ขอใบยืนยันเพิ่มเติมใหม่สำหรับงาน confirmation_required ที่บันทึกไว้แล้ว"),
  ...createVideoJobInputShape,
  brollSource: z.enum(MCP_BROLL_SOURCES).optional()
    .describe("stock = วิดีโอสต็อกฟรีตามโทนเทมเพลต (ค่าเริ่มต้น), hero-ai-image = สร้างภาพ AI ทุกช่วงตามสไตล์ภาพของเทมเพลต, automix = ผสมวิดีโอสต็อกและภาพ AI ตามสไตล์เทมเพลต, external = นำเข้าสื่อจากเครื่องมือของคุณผ่าน replace_broll_window ไม่ใช้เครดิต Hero สร้างภาพ"),
} satisfies z.ZodRawShape;
export const prepareVideoJobInputSchema = z.object(prepareVideoJobInputShape);
export type PrepareVideoJobInput = z.infer<typeof prepareVideoJobInputSchema>;
