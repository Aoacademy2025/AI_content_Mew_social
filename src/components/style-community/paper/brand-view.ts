/** What the brand half shows of a brand. Reads only; the brand page is where a brand is changed. */
import type { BrandPayload, BrandProfile, LibraryResponse } from "@/app/(dashboard)/brands/_components/types";
import { createBlankBrandProfileSeed } from "@/lib/brand-profile-seed";
import { createBrandSetupSeed, type BrandSetupRequest } from "@/lib/brand-setup";
import { GEMINI_VOICES } from "@/lib/gemini-voices";

/** The first clip of a newcomer makes a brand by itself. Create does not call it a brand of theirs, and neither do we. */
export function isAutomaticBrand(brand: Pick<BrandProfile, "name" | "niche">): boolean {
  return brand.name === "คลิปแรก" && brand.niche === "คลิปสั้น";
}

/** The brand new clips start with: the same order as the server, the answer itself is sorted by last use. */
export function brandInUse(profiles: readonly BrandProfile[]): BrandProfile | null {
  return profiles
    .filter((brand) => !brand.frozen)
    .reduce<BrandProfile | null>((best, brand) =>
      !best || brand.activeRevisionNumber > best.activeRevisionNumber ? brand : best, null);
}

export function brandPayload(brand: BrandProfile): BrandPayload | null {
  return brand.revisions.find((revision) => revision.version === brand.activeRevisionNumber)?.payload
    ?? brand.draft?.payload ?? null;
}

const HEX = /^#[0-9a-f]{6}$/i;

export function brandColour(payload: BrandPayload | null): string | null {
  const palette = payload?.visual?.palette ?? [];
  const main = palette[1] && HEX.test(palette[1]) ? palette[1] : palette[0];
  return main && HEX.test(main) ? main : null;
}

function lightness(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((part) => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b;
}

/** The letters that stand on a colour: cream or ink, and plain white or black where neither can be read well enough. */
export function onColour(hex: string): string {
  const ground = lightness(hex);
  const reads = (letters: string) => {
    const own = lightness(letters);
    return (Math.max(own, ground) + .05) / (Math.min(own, ground) + .05) >= 4.5;
  };
  return ["#fff8ee", "#0b0b0b", "#ffffff"].find(reads) ?? "#000000";
}

/** The letter of a brand without a logo: "ร้านกาแฟ" is known by "ก". */
export function brandLetter(name: string): string {
  return name.trim().replace(/^(ร้าน|บ้าน|ครัว)(?=.)/, "").match(/[ก-ฮA-Za-z0-9]/)?.[0].toUpperCase() ?? "";
}

export function brandLogo(payload: BrandPayload | null): string | null {
  const mark = payload?.brandMark;
  return mark?.enabled && mark.assetId ? `/api/user/brand-assets/${encodeURIComponent(mark.assetId)}/image` : null;
}

export function brandVoice(payload: BrandPayload | null): string {
  const voice = payload?.voice;
  if (voice?.provider === "elevenlabs") return "เสียงจาก ElevenLabs";
  if (voice?.provider === "omnivoice") return "Hero AI Voice";
  const known = GEMINI_VOICES.find((entry) => entry.id === voice?.voiceId);
  return known ? `${known.id} ${known.gender === "Female" ? "เสียงผู้หญิง" : "เสียงผู้ชาย"}` : "เสียงพากย์ AI";
}

const BOXED = new Set(["box", "box-rounded", "karaoke-box", "news"]);

export function brandSubtitle(payload: BrandPayload | null, presets: LibraryResponse["subtitlePresets"]) {
  const config = payload?.subtitle?.config ?? {};
  const boxed = typeof config.preset === "string" && BOXED.has(config.preset);
  const named = presets.find((preset) => preset.id === payload?.subtitle?.presetId)?.name;
  const accent = typeof config.accentColor === "string" && HEX.test(config.accentColor) ? config.accentColor : null;
  return { boxed, accent, line: named ? `ซับแบบ ${named}` : boxed ? "ซับพื้นสี" : "ซับเน้นคำสำคัญ" };
}

/** An empty field of an old brand gets the value a new brand starts with, as on the brand page. */
function complete(payload: BrandPayload): BrandPayload {
  const blank = createBlankBrandProfileSeed();
  const { visual } = payload;
  const locked = visual.treatmentPolicy === "locked";
  return {
    ...payload,
    niche: payload.niche.trim() ? payload.niche : blank.niche,
    audience: payload.audience.trim() ? payload.audience : blank.audience,
    script: { ...payload.script, tone: payload.script.tone.trim() ? payload.script.tone : blank.script.tone },
    visual: {
      ...visual,
      personality: visual.personality.trim() ? visual.personality : blank.visual.personality,
      defaultTreatment: visual.defaultTreatment?.trim() ? visual.defaultTreatment : blank.visual.defaultTreatment,
      treatmentPolicy: locked ? "locked" : "adaptive",
      lockedTreatmentPresetId: locked ? visual.lockedTreatmentPresetId ?? blank.visual.lockedTreatmentPresetId : null,
    },
  };
}

/** The request of a first brand. Who has only the automatic one gives that one a name: a free plan keeps one brand. */
export function firstBrandRequest(library: LibraryResponse, name: string, requestId: string): BrandSetupRequest {
  const automatic = library.profiles.find((brand) => !brand.frozen && isAutomaticBrand(brand));
  const kept = automatic ? automatic.draft?.payload ?? brandPayload(automatic) : null;
  const payload = kept ?? createBrandSetupSeed(library.defaults, library.profiles.map((brand) => brand.name));
  return {
    requestId,
    action: "save",
    ...(automatic && kept ? { profileId: automatic.id, expectedRevision: automatic.activeRevisionNumber } : {}),
    payload: complete({ ...payload, name: name.trim() }),
  };
}
