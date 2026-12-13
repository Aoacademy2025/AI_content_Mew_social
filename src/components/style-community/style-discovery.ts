import type { PublicStyleCommunitySummary as Item } from "@/lib/style-community-contract";

export const libraryTabs = [
  { value: "clip_style", label: "ทั้งคลิป" },
  { value: "motion_insert", label: "โมชัน" },
  { value: "overlay", label: "ส่วนเสริม" },
  { value: "all_new", label: "ทั้งหมด" },
] as const;
export type LibraryTab = (typeof libraryTabs)[number]["value"];

export function matchesLibraryTab(item: Item, tab: LibraryTab) {
  if (tab === "all_new") return true;
  if (tab === "clip_style") return item.kind === "clip_style";
  return (
    item.kind === "motion_insert" &&
    (tab === "motion_insert" ? item.subKind === "motion_broll" : item.subKind !== "motion_broll")
  );
}

export const startingLabels = {
  script: "เริ่มจากบท",
  avatar: "ใช้ Avatar",
  upload: "ใช้คลิปตัวเอง",
};

// These faceless recipes narrate a script but need the creator's own visuals.
const sourceClips = new Set([
  "clip-heritage-streetfood-story",
  "clip-pixza-bio-shop-promo",
  "clip-technician-3-tips-authority",
  "clip-tiktok-affiliate-unboxing",
  "clip-walking-neighborhood-tour",
]);

export function startingPoint(item: Item) {
  if (item.presentationMode === "avatar") return "avatar";
  if (item.presentationMode === "real_person" || sourceClips.has(item.slug)) return "upload";
  return "script";
}

export function discoverySections(items: Item[], popularSlugs: string[]) {
  const remaining = new Map(items.map((item) => [item.slug, item]));
  const sections: { title: string; items: Item[]; kind: "popular" | "featured" | "recent" | "other" }[] = [];
  function add(kind: (typeof sections)[number]["kind"], title: string, candidates: Item[], limit = 4) {
    const chosen = candidates.filter((item) => remaining.has(item.slug)).slice(0, limit);
    if (!chosen.length) return;
    sections.push({ kind, title, items: chosen });
    chosen.forEach((item) => remaining.delete(item.slug));
  }

  add(
    "popular",
    "ยอดนิยมใน 7 วัน",
    popularSlugs.flatMap((slug) => remaining.get(slug) ?? []),
  );
  // Show each available workflow once before filling the row in editorial order.
  const featured = [...remaining.values()].filter((item) => item.featured);
  const first = new Map<string, Item>();
  for (const item of featured) {
    const key = startingPoint(item);
    if (!first.has(key)) first.set(key, item);
  }
  const ranked = sections[0]?.items.length ?? 0;
  add(
    "featured",
    "ทีมงานแนะนำ",
    [...new Set([...first.values(), ...featured])],
    ranked && ranked < 4 ? 4 - ranked : 4,
  );
  add(
    "recent",
    "เพิ่มล่าสุด",
    items
      .filter((item) => item.publishedAt)
      .sort((a, b) => Date.parse(b.publishedAt!) - Date.parse(a.publishedAt!)),
  );
  if (remaining.size)
    sections.push({
      kind: "other",
      title: sections.length ? "เทมเพลตอื่น ๆ" : "เทมเพลตทั้งคลิป",
      items: [...remaining.values()],
    });
  return sections;
}
