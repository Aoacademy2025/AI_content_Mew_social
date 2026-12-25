/** Fixed templates for `verify-template-pages-browser.mts`: read by the check and by the page it opens. */
import type { TemplateOffer } from "../src/lib/ai-template-contract";
import type { PublicTemplate } from "../src/lib/ai-templates.server";
import type { MineItems, TeamItems } from "../src/components/template-shop/items";

const LIST: [slug: string, title: string, category: string, price: number][] = [
  ["shop-news", "ข่าวเด่นร้านเล็ก", "ข่าว", 0],
  ["one-topic", "หัวข้อเดียวจบ", "เล่าเรื่อง", 0],
  ["price-list", "ป้ายราคาพูดได้", "ขายของ", 20],
  ["before-after", "ก่อนและหลัง เห็นผลชัดในสิบวินาที", "ขายของ", 20],
  ["paper-cut", "กระดาษตัดเล่าเรื่อง", "เล่าเรื่อง", 30],
  ["street-food", "เมนูริมทาง", "อาหาร", 30],
  ["long-topic", "บทความยาวเป็นคลิปสั้น", "เล่าเรื่อง", 50],
  ["map-trip", "แผนที่พาเที่ยว", "ท่องเที่ยว", 50],
  ["night-city", "เมืองกลางคืน", "ท่องเที่ยว", 100],
  ["big-launch", "เปิดตัวสินค้าใหม่", "ขายของ", 100],
];

export const ITEMS: PublicTemplate[] = LIST.map(([slug, title, category, price], index) => ({
  slug, title, category, price, launchNumber: index + 1, versionId: `${slug}-v2`, version: "1.2.0", zipBytes: 48_300_000 + index,
  description: "คลิปแนวตั้งที่ตัดต่อไว้ให้แล้ว เปลี่ยนบท รูป และสีเป็นของร้านคุณ\nเหมาะกับคลิป 20 ถึง 40 วินาที มีซับไทยตัวใหญ่อ่านง่าย",
  tools: "Claude Desktop หรือ Codex Desktop",
  requirements: "รูปสินค้าแนวตั้ง 3 ถึง 6 รูป\nบทพูดไม่เกิน 120 คำ",
  externalCosts: "ไม่มี ถ้าใช้เสียงและรูปของคุณเอง",
}));

/** What the server says to the person about each template. */
export const OFFERS: Record<string, TemplateOffer | null> = {
  "shop-news": { owned: false, balance: 12, creditsLive: true },
  "one-topic": { owned: true, balance: 12, creditsLive: true },
  "price-list": { owned: false, balance: 120, creditsLive: true },
  "before-after": { owned: false, balance: 5, creditsLive: true },
  "paper-cut": { owned: false, balance: 120, creditsLive: false },
  "street-food": null,
  "night-city": { owned: false, balance: 1200, creditsLive: true },
  "long-topic": { owned: false, balance: 120, creditsLive: true },
};

const release = (slug: string, number: number, notes: string | null) =>
  ({ id: `${slug}-v${number}`, version: `1.${number}.0`, zipBytes: 48_300_000 + number, releaseNotes: notes });
const own = (index: number, versions: ReturnType<typeof release>[], current: string | null, bought = versions.at(-1)?.id ?? "gone"): MineItems[number] => {
  const { slug, title, category, price } = ITEMS[index];
  return { price, createdAt: new Date(Date.UTC(2026, 11, 20 - index, 20)), versionId: bought, template: { slug, title, category, currentVersionId: current, versions } };
};
export const MINE: MineItems = [
  own(2, [release("price-list", 2, "ซับใหญ่ขึ้น อ่านง่ายบนมือถือ"), release("price-list", 1, null)], "price-list-v2"),
  own(0, [release("shop-news", 2, null)], "shop-news-v2"),
  // After a rollback the older release is the current one.
  own(4, [release("paper-cut", 3, null), release("paper-cut", 2, "กลับไปใช้รุ่นที่ทดสอบครบ")], "paper-cut-v2", "paper-cut-v3"),
  own(7, [], null),
];

export const TEAM: TeamItems = ITEMS.slice(0, 5).map((item) => ({
  id: item.versionId, version: item.version, zipBytes: item.zipBytes,
  template: { launchNumber: item.launchNumber, title: item.title, category: item.category, requirements: item.requirements, tools: item.tools },
})) as TeamItems;
