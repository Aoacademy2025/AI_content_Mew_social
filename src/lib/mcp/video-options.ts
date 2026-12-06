import { EXTERNAL_MEDIA_DISCLOSURE, currentQuotePricing } from "./video-quote";
import type { PipelineCaller } from "@/lib/mcp/pipeline-client";
import { GEMINI_VOICES, resolveGeminiVoiceId } from "@/lib/gemini-voices";
import { moodBuckets, moodMenu, type BgmTrack } from "@/lib/mcp/bgm-resolve";
import { HEYGEN_EXTERNAL_COST_DISCLOSURE, HEYGEN_ENGINE_LABELS, type HeyGenAvatarEngine } from "@/lib/heygen-avatar-engine";
import { DEFAULT_V2_SUB, V2_QUICK_STYLES } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import type { McpActiveBrandProfileSummary } from "@/lib/brand-profile-library.server";
import { isManagedStockConfiguredFromEnv } from "@/lib/managed-stock";
import { activeStylePacks } from "@/lib/style-pack-catalog";
import { MOTION_MASCOT_IDS, MOTION_TEMPLATES, MOTION_THEMES } from "@/lib/motion-broll-catalog";

export const MEDIA_SOURCE_QUESTION = "อยากใช้ภาพประกอบแบบไหน: สต็อก, Hero AI Image, AutoMix หรือให้ AI ที่คุณคุยอยู่สร้าง/หาภาพและวิดีโอแล้วนำเข้าให้?";
export const MEDIA_TOOL_UNAVAILABLE = "เครื่องมือที่เชื่อมต่ออยู่ยังสร้างหรือค้นหาสื่อนี้ไม่ได้ คุณส่งไฟล์/ลิงก์ให้ผม หรือเลือกแหล่งสื่ออื่นได้";

export const VIDEO_OPTIONS_FETCH_TIMEOUT_MS = 5_000;

class VideoOptionsTimeoutError extends Error {
  constructor() {
    super("timeout");
    this.name = "VideoOptionsTimeoutError";
  }
}

async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const work = Promise.resolve().then(() => fn(controller.signal));
  // Absorb late rejections after a timeout race so they never become unhandled rejections.
  work.catch(() => {});
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new VideoOptionsTimeoutError());
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function safe<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  timeoutNote?: string,
): Promise<T | { error: string; note?: string }> {
  try {
    return await withTimeout(fn, timeoutMs);
  } catch (e) {
    if (e instanceof VideoOptionsTimeoutError) {
      return timeoutNote ? { error: "timeout", note: timeoutNote } : { error: "timeout" };
    }
    return { error: e instanceof Error ? e.message : "failed" };
  }
}

const MCP_AVATAR_OPTION_LIMIT = 24;

type McpAvatarOption = {
  avatarId: string;
  name: string;
  preview: string | null;
  isPublic: boolean;
  saved: boolean;
  supportedEngines?: HeyGenAvatarEngine[];
};

function compactAvatarCatalog(
  avatars: Omit<McpAvatarOption, "saved">[],
  savedAvatarId: string | null,
  limit: number = MCP_AVATAR_OPTION_LIMIT,
) {
  const unique = [...new Map(
    avatars.filter((avatar) => !avatar.isPublic).map((avatar) => [avatar.avatarId, avatar]),
  ).values()];
  const saved = savedAvatarId ? unique.find((avatar) => avatar.avatarId === savedAvatarId) : undefined;
  const privateAvatars = unique.filter((avatar) => !avatar.isPublic && avatar.avatarId !== savedAvatarId);
  const options = [
    ...(saved ? [{ ...saved, saved: true }] : []),
    ...privateAvatars.map((avatar) => ({ ...avatar, saved: false })),
  ].slice(0, limit);

  return {
    options,
    meta: {
      totalAvailable: unique.length,
      returned: options.length,
      truncated: unique.length > options.length,
      selection: "saved avatar first, then the user's own avatars",
    },
  };
}

export async function getVideoOptions(
  caller: PipelineCaller,
  user: {
    heygenKey: string | null;
    elevenlabsKey: string | null;
    heygenAvatarId: string | null;
    geminiVoiceName: string | null;
    elevenlabsVoiceId: string | null;
  },
  // The caller's active brands (T4): the route looks these up (brand-profile-library.server
  // is a DB/server module this pure, caller+plain-fields function never imports) and passes
  // them through so get_video_options stays easy to unit test without a database.
  subtitleBrands: McpActiveBrandProfileSummary[] = [],
  opts?: { fetchTimeoutMs?: number },
) {
  const managedStock = isManagedStockConfiguredFromEnv();
  const fetchTimeoutMs =
    typeof opts?.fetchTimeoutMs === "number" && Number.isFinite(opts.fetchTimeoutMs) && opts.fetchTimeoutMs > 0
      ? opts.fetchTimeoutMs
      : VIDEO_OPTIONS_FETCH_TIMEOUT_MS;
  // Fetch the (slow, external) sources concurrently with a bounded per-call timeout
  // so a slow HeyGen/ElevenLabs response degrades gracefully instead of stalling the tool.
  const [music, avatars, elevenlabs] = await Promise.all([
    safe(
      async (signal) => {
        const r = await caller.get<{
          tracks: { id: string; title: string; filename: string }[];
          userTracks?: { id: string; title: string; filename: string }[];
        }>("/api/music", { retries: 0, signal });
        const allTracks: BgmTrack[] = [
          ...(r.tracks ?? []).map((t) => ({ title: t.title, bgmFile: `/music/${t.filename}` })),
          ...(r.userTracks ?? []).map((t) => ({ title: t.title, bgmFile: `/api/music/${t.filename}` })),
        ];
        // Present music as MOODS, not filenames — in chat the user can't see a dropdown.
        // Ask them a vibe, then pass it (mood word / title / path) as bgmFile; the server
        // resolves it (see bgm-resolve.ts). create_video_job also accepts a mood word directly.
        return {
          byMood: moodBuckets(allTracks),
          howToChoose: `ถาม user ว่าอยากได้เพลงแนวไหน (${moodMenu()}) แล้วส่งเป็น bgmFile ตอน create_video_job — ส่งชื่อแนว ("ชิล"/"ดราม่า"), ชื่อเพลง, หรือ path ก็ได้ ระบบ resolve ให้. ไม่อยากได้เพลงก็ไม่ต้องส่ง bgmFile`,
        };
      },
      fetchTimeoutMs,
      `โหลดรายการเพลงไม่ทันเวลา — ยังส่งชื่อแนวเพลง (${moodMenu()}) เป็น bgmFile ตอน create_video_job ได้ หรือไม่ต้องส่ง bgmFile หากไม่อยากได้เพลง`,
    ),
    user.heygenKey
      ? safe(
          async (signal) => {
            // MCP uses the same completed private-look catalog as editor v2. The
            // compaction below remains a fail-safe for duplicate or unusually large
            // private catalogs and rejects any accidental public row defensively.
            const r = await caller.get<{ avatars: { avatar_id: string; avatar_name: string; preview_image_url?: string; is_public?: boolean; supported_api_engines?: HeyGenAvatarEngine[] }[] }>("/api/heygen/my-avatars", { retries: 0, signal });
            return (r.avatars ?? []).map((a) => ({
              avatarId: a.avatar_id,
              name: a.avatar_name,
              preview: a.preview_image_url ?? null,
              isPublic: a.is_public === true,
              ...(a.supported_api_engines ? { supportedEngines: a.supported_api_engines } : {}),
            }));
          },
          fetchTimeoutMs,
          "ดึงรายชื่อ Avatar จาก HeyGen ไม่ทันเวลา — savedAvatarId ที่เซฟไว้ยังใช้งานได้ หรือเลือกสร้างคลิปแบบไม่ใช้ Avatar",
        )
      : Promise.resolve({ needsKey: true }),
    user.elevenlabsKey
      ? (async () => {
          try {
            return await withTimeout(async (signal) => {
              const r = await caller.get<{ voices: { voice_id: string; name: string }[] }>("/api/elevenlabs/voices", { retries: 0, signal });
              return (r.voices ?? []).map((v) => ({ voiceId: v.voice_id, name: v.name }));
            }, fetchTimeoutMs);
          } catch (e) {
            if (e instanceof VideoOptionsTimeoutError) {
              return {
                error: "timeout",
                note: "ดึงรายชื่อเสียง ElevenLabs ไม่ทันเวลา — voiceId ที่เซฟไว้/ผู้ใช้ใส่เองยังใช้สร้างเสียงได้",
              };
            }
            // A voices-list failure (e.g. a TTS-only ElevenLabs key returns 401 on /v1/voices)
            // does NOT mean the key is broken — TTS with the saved/given voiceId may still work.
            return { error: e instanceof Error ? e.message : "failed", note: "ดึงรายชื่อเสียง ElevenLabs ไม่ได้ (key อาจมีสิทธิ์แค่ TTS ไม่มีสิทธิ์ list) — voiceId ที่เซฟไว้/ผู้ใช้ใส่เองยังใช้สร้างเสียงได้" };
          }
        })()
      : Promise.resolve({ needsKey: true }),
  ]);

  const compactAvatars = Array.isArray(avatars)
    ? compactAvatarCatalog(avatars, user.heygenAvatarId)
    : null;

  const templates = activeStylePacks().map((pack) => ({
    id: pack.id,
    thaiLabel: pack.thaiLabel,
    tagline: pack.tagline,
    pacing: pack.pacing,
    musicMood: pack.musicMood,
    subtitlePreset: pack.subtitle.preset,
    headlineHookStyle: pack.headlineHookPreset,
    highlightKeywords: pack.highlightKeywords,
    statCards: pack.statCards,
    sfxMode: pack.sfxMode,
    punchZoom: pack.punchZoom,
    brollTransition: pack.brollTransition,
  }));

  return {
    music,
    avatars: compactAvatars?.options ?? avatars,
    avatarsMeta: compactAvatars?.meta ?? {
      totalAvailable: null,
      returned: 0,
      truncated: false,
      selection: "avatar catalog unavailable",
    },
    savedAvatarId: user.heygenAvatarId ?? null,
    avatarModes: ["none", "full", "bookend", "bookend-both"] as const,
    avatarEngines: Object.entries(HEYGEN_ENGINE_LABELS).map(([value, label]) => ({ value, label })),
    avatarBilling: {
      route: "BYOK",
      disclosure: `ใช้ HeyGen API key ของคุณ · ${HEYGEN_EXTERNAL_COST_DISCLOSURE}`,
    },
    voices: {
      gemini: GEMINI_VOICES,
      elevenlabs,
      savedGemini: resolveGeminiVoiceId(user.geminiVoiceName),
      savedElevenlabs: user.elevenlabsVoiceId ?? null,
    },
    templates,
    motionThemes: MOTION_THEMES.map((theme) => ({
      id: theme.id,
      thaiLabel: theme.thaiLabel,
      englishLabel: theme.englishLabel,
      description: theme.description,
    })),
    motionMascots: MOTION_MASCOT_IDS,
    motionTemplates: MOTION_TEMPLATES.map((tpl) => ({
      id: tpl.id,
      themeId: tpl.themeId,
      archetype: tpl.archetype,
      thaiLabel: tpl.thaiLabel,
      description: tpl.description,
    })),
    templatesHowToChoose:
      "มี 2 แนวทางหลัก: (1) สไตล์สำเร็จรูป 1 คลิก — เลือก templateId คู่กับ brollSource (\"stock\" | \"hero-ai-image\" | \"automix\") หรือเลือกธีมโมชัน motionThemeId (\"paper-cutout-doc\" | \"social-chat-sim\" | \"apple-bento-glass\" | \"doodle-explainer\" | \"cue-step-board\" | \"hyperframe-kinetic\") ตอน create_video_job หรือ prepare_video_job ระบบจะตั้งโทนภาพหรือสร้างฉากโมชันด้วยโค้ด + Brand CI ทั้งคลิปให้อัตโนมัติตั้งแต่รอบแรก (0 เครดิตภาพเมื่อใช้ motionThemeId) (2) สื่อเฉพาะทางของผู้ใช้ — เลือก brollSource: \"external\" ระบบจะพักงานแบบ hold เพื่อให้เติมภาพ/วิดีโอหรือฉาก Motion/HyperFrames เข้า windows[] ผ่าน batch_edit_video หรือ replace_broll_window ก่อน export_video",
    styleCommunity: {
      hubPath: "/styles",
      discoveryTools: ["search_styles", "get_style_detail"] as const,
      supportsAutoMatch: true,
      howToUse:
        "เรียก search_styles({ query }) เพื่อจับคู่สไตล์คลิป (styleSlug) หรือโมชัน & อินเสิร์ตแยกชิ้น (insertSlug) จากคลังสไตล์ตัดต่อ แล้วเรียก get_style_detail({ slug }) เพื่อดู Style Anatomy และโครงสคริปต์ตัวอย่างก่อนส่งเข้า create_video_job (หรือส่ง autoMatchStyle: true)",
    },
    subtitleModes: ["sentence", "1", "2", "3", "4"] as const,
    subtitlePositions: ["top", "middle", "bottom"] as const,
    // Resolution order: explicit args → templateId defaults → Brand Subtitle Style → default below.
    subtitle: {
      sizeRange: [30, 160] as const,
      default: DEFAULT_V2_SUB.fontSize,
      styles: V2_QUICK_STYLES.map((style) => ({ id: style.key, label: style.label, desc: style.desc })),
      howToChoose: "ไม่ต้องระบุ subtitleSize/subtitleStyle/subtitleColor/subtitleAccentColor ก็ได้ — ใช้ค่าจาก templateId (ถ้าเลือก) หรือสไตล์ของแบรนด์ (ถ้ามี) หรือค่าเริ่มต้น",
      brands: subtitleBrands,
    },
    broll: {
      default: "stock" as const,
      managedStock,
      howToChoose: MEDIA_SOURCE_QUESTION,
      next: "เลือกแหล่ง → เรียก create_video_job เพื่อเริ่มงานอัตโนมัติได้ทันทีโดยไม่ต้องยืนยันในเบราว์เซอร์ (หรือเรียก prepare_video_job เพื่อดูใบประเมินวงเงินก่อน → ผู้ใช้ตกลงในแชท → create_video_job({quoteId}) ได้ทันทีโดยไม่ต้องเปิด confirmationUrl)",
      pricing: currentQuotePricing(),
      renderDisclosure: "ทุกแหล่งยังใช้นาทีเรนเดอร์ตามแผนหรือ Hero credits ส่วนเกิน ดูวงเงินจริงในใบยืนยัน",
      unavailableTools: MEDIA_TOOL_UNAVAILABLE,
      options: [
        {
          value: "stock",
          title: "วิดีโอสต็อก",
          detail: managedStock
            ? "Pexels · Pixabay คัดตามโทน templateId ใช้คลังกลางของระบบได้ทันที ไม่ต้องมีคีย์สต็อก ไม่มีเครดิตสร้างภาพ; ยังใช้นาทีเรนเดอร์/เครดิตส่วนเกิน"
            : "Pexels · Pixabay คัดตามโทน templateId ไม่มีเครดิตสร้างภาพ; ยังใช้นาทีเรนเดอร์/เครดิตส่วนเกิน (ต้องมีคีย์สต็อก Pexels หรือ Pixabay)",
          needsStockKey: !managedStock,
        },
        {
          value: "hero-ai-image",
          title: "Hero AI Image",
          detail: "ภาพ AI ทุกช่วงตามสไตล์ภาพและชุดสีของ templateId ใช้ Hero credits หรือสิทธิ์ทดลองตามใบยืนยัน ไม่ต้องมีคีย์สต็อก",
          needsStockKey: false,
        },
        {
          value: "automix",
          title: "AutoMix",
          detail: managedStock
            ? "วิดีโอสต็อก + ภาพสต็อก + ภาพ AI ตามสไตล์ templateId และสัดส่วนแนะนำ ใช้คลังกลางของระบบได้ทันที ไม่ต้องมีคีย์สต็อก"
            : "วิดีโอสต็อก + ภาพสต็อก + ภาพ AI ตามสไตล์ templateId และสัดส่วนแนะนำ ต้องมีคีย์สต็อก",
          needsStockKey: !managedStock,
        },
        {
          value: "external",
          title: "สื่อจากเครื่องมือของคุณ/ไฟล์/ลิงก์",
          detail: `${EXTERNAL_MEDIA_DISCLOSURE} · พักงานแบบ hold เพื่อให้เติมสื่อเข้า windows[] ผ่าน batch_edit_video หรือ replace_broll_window`,
          needsStockKey: false,
        },
      ],
    },
  };
}
