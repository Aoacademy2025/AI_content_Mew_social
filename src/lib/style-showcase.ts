// Hand-picked HERO examples. The catalog remains the authority for publication,
// access and the recipe. Examples never supply a script or override a recipe.
export const examples = [
  {
    id: "group-chat",
    slug: "clip-comic-story",
    title: "แชตลับที่ส่งผิดห้อง",
    note: "เล่าเรื่องผ่านภาพคอมิกที่เตรียมไว้ ตัดจากหน้าจอไปหาสีหน้าตัวละคร",
  },
  {
    id: "mix-colors",
    slug: "clip-faceless-doodle-explainer",
    title: "ผสมสีทีละนิด",
    note: "ตัวอย่างฉาก Doodle แบบทีละขั้น เลือกสองสีแล้วดูสีใหม่บนจานสี",
  },
  {
    id: "secret-door",
    slug: "clip-3d-diorama-ancient-mystery",
    title: "ช่องลับใต้บันไดหิน",
    note: "เรื่องสมมติ ใช้ภาพเมืองจำลองและห้องลับที่เตรียมไว้",
  },
  {
    id: "before-leaving",
    slug: "clip-listicle-fast",
    title: "สามอย่างก่อนออกจากบ้าน",
    note: "ใช้ภาพประกอบที่เตรียมไว้ ไล่จากกุญแจไปสวิตช์ไฟและร่ม",
  },
  {
    id: "first-savings",
    slug: "clip-salaryman-wealth-formula",
    title: "เงินเก็บก้อนแรก",
    note: "ตัวเลขสมมติ ใช้ภาพเหรียญที่เตรียมไว้คู่กับการ์ดตัวเลข",
  },
  {
    id: "midnight-knock",
    slug: "clip-2d-myth-folklore-twist",
    title: "ใครเคาะประตูตอนกลางคืน",
    note: "เรื่องแต่ง ใช้ภาพบ้านเก่าและแสงเทียนที่เตรียมไว้",
  },
  {
    id: "desk-break",
    slug: "clip-health-simple",
    title: "พักสายตาระหว่างวัน",
    note: "ใช้ภาพประกอบที่เตรียมไว้ เล่าเรื่องจากโต๊ะทำงานไปยังหน้าต่าง",
  },
  {
    id: "meeting-notes",
    slug: "clip-ai-news-60s-radar",
    title: "จากเสียงประชุมสู่รายการงาน",
    note: "ใช้ภาพจำลองคลื่นเสียงและรายการงานที่เตรียมไว้",
  },
  {
    id: "two-models",
    slug: "clip-value-vs-price-battle",
    title: "ขาตั้งมือถือรุ่นไหนเหมาะกับคุณ",
    note: "ตัวอย่างสมมติ ใช้การ์ดโมชันเปรียบเทียบคุณสมบัติสองรุ่น",
  },
  {
    id: "clock-mystery",
    slug: "clip-true-crime",
    title: "ปริศนาเงาของนาฬิกา",
    note: "เรื่องสมมติ ใช้ภาพประกอบที่เตรียมไว้ให้สังเกตเงาสองทิศ",
  },
  {
    id: "new-route",
    slug: "clip-news-fast",
    title: "ข่าวจำลอง · เส้นทางใหม่",
    note: "จัดฉากโมชันเองแทนฟุตเทจสต็อก อธิบายเส้นทางสมมติไปสถานี",
  },
  {
    id: "rain-check",
    slug: "clip-listicle-fast",
    title: "เช็กก่อนออกเดินทาง",
    note: "จัดฉากโมชันเองแทนฟุตเทจสต็อก สรุปสภาพอากาศ รอบรถ และของที่ต้องพก",
  },
  {
    id: "paper-bridge",
    slug: "clip-faceless-doodle-explainer",
    title: "กระดาษแผ่นเดียวรับน้ำหนักได้อย่างไร",
    note: "ตัวอย่างฉาก Doodle เปรียบเทียบกระดาษแผ่นเรียบกับกระดาษพับลอน",
  },
  {
    id: "price-drop",
    slug: "motion-bento-affiliate-verdict",
    title: "เทียบราคาเดิมกับราคาลด",
    note: "ฉากแทรกแบบ Bento ใช้ราคาสมมติสองช่วง",
  },
  {
    id: "tea-time",
    slug: "insert-subtitle-karaoke-box",
    title: "แวะพักจิบชา",
    note: "ตัวอย่างซับไฮไลต์ตามเสียงบนภาพถ้วยชาที่เตรียมไว้",
  },
  {
    id: "task-progress",
    slug: "motion-bento-glass-metrics",
    title: "วันนี้ทำงานเสร็จไปเท่าไร",
    note: "ฉากแทรกแบบ Bento แสดงความคืบหน้าด้วยตัวเลขสมมติ",
  },
  {
    id: "reading-count",
    slug: "motion-hyperframe-kinetic-stat",
    title: "สัปดาห์นี้อ่านไปกี่หน้า",
    note: "ฉากแทรกที่เน้นตัวเลขพร้อมหน่วยตามคำพากย์",
  },
];

export type StyleExample = (typeof examples)[number];

const catalogVersion = "v1.0.0";

export function examplesFor(slug: string, version = catalogVersion) {
  return version === catalogVersion ? examples.filter((example) => example.slug === slug) : [];
}

// Local studies for this catalog release only. Keep them out of the narrated
// showcase and the classic UI, which both use examplesFor / galleryFor.
const studySlugs = new Set([
  "clip-thai-ghost",
  "clip-pixza-bio-shop-promo",
  "clip-creator-cutaway-painpoint",
  "clip-walking-neighborhood-tour",
  "clip-split-screen-news-take",
  "clip-technician-3-tips-authority",
  "clip-heritage-streetfood-story",
  "clip-avatar-expert-bento",
  "motion-doodle-hook-character",
  "motion-doodle-before-after-split",
  "motion-cue-step-checklist",
  "motion-paper-headline-highlighter",
  "motion-paper-evidence-dossier",
  "motion-chat-notification-stack",
  "insert-stat-card-pop",
  "insert-headline-viral-hook",
  "clip-3d-diorama-world-history",
  "clip-2d-chronicle-legend",
  "clip-2d-biography-turning-point",
  "clip-tiktok-affiliate-unboxing",
  "clip-podcast-dual-cutaway",
  "motion-chat-customer-social-proof",
]);

// Silent type samples show the applicable title and subtitle treatment.
const typeStudies = new Set([
  "clip-thai-history", "clip-finance-clear", "clip-news-fast", "clip-health-simple",
  "clip-comic-story", "clip-listicle-fast", "clip-true-crime",
  "clip-thai-ghost", "clip-life-drama", "clip-premium-product", "clip-shop-review",
  "clip-ai-tech-doc", "clip-self-growth", "clip-event-mission-vlog",
  "clip-proud-moment-highlight", "clip-product-beat-showcase",
]);

export function styleTypeSample(item: { slug: string; version: string }) {
  if (item.version !== catalogVersion || !typeStudies.has(item.slug)) return null;
  const path = `/style-type/${item.slug.slice("clip-".length)}`;
  return { previewVideoUrl: `${path}.mp4`, previewPosterUrl: `${path}.jpg` };
}

/** Keep the same cover and film from the library through to Create. Only use
 * reviewed media for the matching release. Never change a recipe or its access. */
export function featuredStylePreview<T extends {
  slug: string; version: string; previewVideoUrl: string | null; previewPosterUrl: string | null;
}>(item: T) {
  const original = { media: item, exampleId: "original", silent: false };
  if (item.version !== catalogVersion) return original;
  const example = examplesFor(item.slug, item.version)[0];
  if (!example && !studySlugs.has(item.slug)) {
    const sample = !item.previewVideoUrl && styleTypeSample(item);
    return sample ? { media: { ...item, ...sample }, exampleId: "typography", silent: true } : original;
  }
  const path = example ? `/style-examples/${example.id}` : `/style-studies/${item.slug}`;
  return {
    media: { ...item, previewVideoUrl: `${path}.mp4`, previewPosterUrl: `${path}.jpg` },
    exampleId: example?.id ?? "study",
    silent: false,
  };
}

export function galleryFor<T extends { slug: string; version: string }>(items: T[]) {
  return examples.flatMap((example) => {
    const item = items.find((i) => i.slug === example.slug && i.version === catalogVersion);
    return item ? [{ item, example }] : [];
  });
}

export const collections: Record<string, Record<string, string[]>> = {
  เลือกตามสไตล์: {
    Doodle: ["clip-faceless-doodle-explainer"],
    Bento: ["clip-avatar-expert-bento"],
    สารคดี: ["clip-2d-biography-turning-point", "clip-3d-diorama-world-history", "clip-true-crime"],
    "3D": ["clip-3d-diorama-ancient-mystery", "clip-3d-diorama-world-history", "clip-pixza-bio-shop-promo"],
    คอมิก: ["clip-comic-story"],
    "ภาพวาด 2D": [
      "clip-2d-biography-turning-point",
      "clip-2d-chronicle-legend",
      "clip-2d-myth-folklore-twist",
    ],
    ข่าว: ["clip-ai-news-60s-radar", "clip-news-fast", "clip-split-screen-news-take"],
    พอดแคสต์: ["clip-podcast-dual-cutaway"],
    เรื่องเล่าลึกลับ: ["clip-thai-ghost", "clip-true-crime", "clip-2d-myth-folklore-twist"],
  },
  เลือกตามธุรกิจ: {
    ร้านอาหาร: [
      "clip-heritage-streetfood-story",
      "clip-walking-neighborhood-tour",
      "clip-creator-cutaway-painpoint",
    ],
    "อสังหาฯ และพาทัวร์": ["clip-walking-neighborhood-tour", "clip-creator-cutaway-painpoint"],
    ขายสินค้า: ["clip-tiktok-affiliate-unboxing", "clip-value-vs-price-battle", "clip-pixza-bio-shop-promo"],
    ให้ความรู้: [
      "clip-faceless-doodle-explainer",
      "clip-avatar-expert-bento",
      "clip-listicle-fast",
      "clip-health-simple",
      "clip-ai-news-60s-radar",
      "clip-salaryman-wealth-formula",
    ],
    งานบริการ: [
      "clip-technician-3-tips-authority",
      "clip-creator-cutaway-painpoint",
      "clip-avatar-expert-bento",
    ],
  },
};

export function matchesCollection(slug: string, name: string) {
  return !name || Object.values(collections).some((group) => group[name]?.includes(slug));
}
