import { isActiveStylePackId, stylePack } from "./style-pack-catalog";
import { isCurrentLook, isFirstLookText, withLookText } from "./look";
import { narrativeMotionDirection } from "./motion-narrative";
import { normalizeMotionBrandCi, resolveMotionBrandCiFromPalette, type MotionBrandCi } from "./motion-broll-catalog";

type Direction = NonNullable<MotionBrandCi["direction"]>;
const palettes: Record<Direction, readonly string[]> = {
  night: ["#0B0F1A","#7C1D2B","#C9A24C"],
  wellness: ["#ECFDF5","#10B981","#1F2937"],
  illustrated: ["#FDF8EC","#EF4444","#FACC15"],
  archive: ["#291F17","#CA8E42","#FBE6B0"],
  editorial: ["#111827","#DC2626","#F8FAFC"],
  product: ["#18181B","#F43F5E","#FEF08A"],
};

/** The dark and the archive palettes as they were chosen before looks were numbered. */
function firstLookStory(id: string, text: string, themeId?: string): Direction | undefined {
  if (/thai-ghost|true-crime|myth-folklore|dark-story|^mystery$/.test(id)) return "night";
  if (/chronicle|diorama|thai-history|biography/.test(id) && !/health-simple|comic-story|doodle-explainer/.test(id)) return "archive";
  // The drawn theme was a choice; the words of the script came after it.
  if (!id && themeId !== "doodle-explainer" && /เรื่องผี(?!เสื้อ)|ผีสิง|บ้านร้าง|วิญญาณ|ลี้ลับ|สยองขวัญ|หลอน|ghost story|haunted/i.test(text)) return "night";
}

// Decide once from the whole project. A single caption or a source change
// must not switch genres. A story style wins over inferred narrative cues.
export function clipDirection(input: {
  styleSlug?: string | null;
  templateId?: unknown;
  palette?: readonly string[] | null;
  text?: string;
  fontFamily?: string;
  motionThemeId?: string;
  lockPalette?: boolean;
}): MotionBrandCi | undefined {
  const pack = isActiveStylePackId(input.templateId) ? stylePack(input.templateId) : null;
  const id = input.styleSlug || pack?.id || "";
  const text = input.text ?? "";
  let direction: Direction | undefined;
  const firstLook = isFirstLookText();
  const story = firstLook ? firstLookStory(id, text, input.motionThemeId) : narrativeMotionDirection(text, id || input.templateId);
  if (story) direction = story;
  else if (/health-simple/.test(id)) direction = "wellness";
  else if (/comic-story|doodle-explainer/.test(id)) direction = "illustrated";
  else if (/news-fast|news-60s|split-screen-news/.test(id)) direction = "editorial";
  else if (/shop-review|affiliate-unboxing|premium-product|product-beat|value-vs-price|pixza-bio-shop/.test(id)) direction = "product";
  else if (!id && input.motionThemeId === "doodle-explainer") direction = "illustrated";
  else if (!id) {
    if (/สุขภาพ|นอนหลับ|โภชนาการ|ออกกำลังกาย|wellness/i.test(text)) direction = "wellness";
    else if (/การ์ตูน|ภาพวาด|stick ?man|doodle/i.test(text)) direction = "illustrated";
  }
  // Only the selected published style opts into its dedicated arrangement.
  // A similar topic or a plain Bento insert should retain its own composition.
  const study = firstLook ? undefined : input.styleSlug === "clip-pixza-bio-shop-promo" ? "shop"
    : input.styleSlug === "clip-avatar-expert-bento" ? "expert" : undefined;
  if (!direction && study === "expert") return {
    ...resolveMotionBrandCiFromPalette({
      themeId: "apple-bento-glass", palette: input.palette, fontFamily: input.fontFamily,
    }),
    study,
  };
  if (!direction && id && !/avatar-expert-bento/.test(id) && (input.palette?.length || pack)) direction = "editorial";
  if (!direction) return;
  const base = palettes[direction];
  const chosen = input.palette?.length ? input.palette : pack?.palette ?? base;
  const colors = base.map((c, i) => /^#[a-f0-9]{6}$/iu.test(chosen[i] ?? "") ? chosen[i] : c);
  return normalizeMotionBrandCi({
    study, direction, narrative: !!story && !firstLook, followFootage: !input.lockPalette, backgroundColor: colors[0], primaryColor: colors[1], accentColor: colors[2],
    fontFamily: input.fontFamily || "Kanit",
  });
}

export function directionForInsert(config: unknown, templateId: unknown, text: string, subtitle: {fontFamily?: string}) {
  const preview = config as {look?: unknown; motionLook?: unknown; motionLookTemplateId?: unknown; templateId?: unknown} | undefined;
  const frozen = normalizeMotionBrandCi(preview?.motionLook);
  // Changing the template in the editor explicitly changes the direction.
  if ((frozen.direction || frozen.study) && (!templateId || templateId === preview?.motionLookTemplateId)) {
    // A clip from before looks were numbered keeps the direction it was made in.
    const story = !isCurrentLook(preview?.look) ? undefined : narrativeMotionDirection(text, templateId ?? preview?.motionLookTemplateId ?? preview?.templateId);
    return { ...frozen, ...(story && !frozen.narrative ? { direction: story, narrative: true as const } : {}),
      fontFamily: subtitle.fontFamily || frozen.fontFamily };
  }
  return withLookText(preview?.look, () => clipDirection({
    templateId: templateId ?? preview?.motionLookTemplateId ?? preview?.templateId, text, fontFamily: subtitle.fontFamily,
  }));
}

export function directMotionWindows(windows: Record<string, unknown>[] | undefined, look?: MotionBrandCi) {
  if (!look || !windows) return windows;
  return windows.map(row => {
    const motion = row.motionTemplate;
    if (!motion || typeof motion !== "object" || Array.isArray(motion)) return row;
    const card = motion as { copySource?: string; props?: { copySource?: string }; brandCi?: MotionBrandCi };
    if (card.brandCi?.direction || card.brandCi?.study || (card.copySource !== "script" && card.props?.copySource !== "script")) return row;
    // A picked insert belongs to its own renderer, even inside a Bento clip.
    return { ...row, motionTemplate: { ...motion, brandCi: look.study ? { ...look, study: undefined } : look } };
  });
}
