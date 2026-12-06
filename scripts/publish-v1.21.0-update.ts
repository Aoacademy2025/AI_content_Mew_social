/**
 * Publish the user-facing v1.21.0 release announcement:
 * - Curated /styles Showcase (37 flagship styles with 37/37 unique previews + 6 team originals)
 * - Live 6-theme Motion B-Roll 60fps Showcase strip + MCP & B-roll source flexibility
 * - Smart Thai Keyword Highlight upgrade (skips connectors/particles + crisp hook color)
 * - New /docs/style-community guide + updated /docs/mcp-agent & /docs/subtitles
 *
 * Dry-run:
 *   npx tsx scripts/publish-v1.21.0-update.ts
 * Apply:
 *   RUN=1 npx tsx scripts/publish-v1.21.0-update.ts
 */
import { prisma } from "../src/lib/prisma";

const UPDATE_ID = "product-update-v1-21-0-curated-styles-team-showcase-motion-docs";
const VERSION = "v1.21.0";
const RUN = process.env.RUN === "1";
const UPDATE_EXISTING = process.env.UPDATE_EXISTING === "1";

const TITLE =
  "v1.21.0 — คลังสไตล์โฉมใหม่ 37 สไตล์ · Motion 60fps · งานจริงจากทีม · ซับคำสำคัญคมชัด";

const SUMMARY =
  "คัดเกรด /styles เหลือ 37 สไตล์เรือธงปกไม่ซ้ำใคร พร้อม 6 สไตล์ต้นฉบับทีมงาน แถบ Motion B-Roll สด 6 ธีม อัปเกรดไฮไลต์ซับไม่ติดคำเชื่อม และบทคู่มือใหม่ครบชุด";

const IMAGE_URL = "/docs/screenshots/style-community-hub.webp";

const BODY = `อัปเดตรอบนี้ยกเครื่องคุณภาพหน้ารวมสไตล์ (/styles) ความคมชัดของซับไตเติลไทย และเพิ่มคู่มือใช้งานครบทุกขั้นตอนให้พร้อมลงมือสร้างคลิปไวรัลทันทีครับ

🎬 คลังสไตล์โฉมใหม่ 37 สไตล์เรือธง + 6 สไตล์ต้นฉบับจากทีม (/styles)
• คัดเกรดเหลือ 37 สไตล์ตัวท็อป (24 สไตล์ทั้งคลิป + 13 โมชัน/อินเสิร์ต) พร้อมวิดีโอตัวอย่างและภาพปกจริงเฉพาะตัวไม่ซ้ำกันทุกใบ 100%
• เพิ่ม 6 สไตล์ต้นฉบับที่ทีมงานใช้ทำยอดขายจริง (โปรโมต Bio Link โทนครีม 3D · คนจริงเล่า Pain Point ร้านค้า · พาทัวร์ย่านดัง · จอคู่รีแอ็กอินไซต์ · สายช่างตอบ 3 เรื่องลูกค้าถามทุกวัน · ตำนานร้านเก่าแก่เยาวราช)
• เพิ่มแถบ «พรีวิว Motion B-Roll สด 6 ธีม (60fps)» ให้เห็นแอนิเมชันจริงตั้งแต่หน้าแรก ทั้งการ์ตูน Doodle, กระดานขั้นตอน, ตัวเลขเด้ง, กระดาษตัดแปะ, แชตเด้ง และการ์ดกระจก Bento

🎯 ซับคำสำคัญคมชัด ไม่ติดคำเชื่อม + คุมต้นทุน B-Roll ยืดหยุ่น
• อัปเกรด Smart Keyword Highlight ข้ามคำเชื่อมภาษาไทยอัตโนมัติ (เช่น และ / หรือ / ใน / เพื่อ) ให้สีเน้นคำลงเฉพาะตัวเลข สถิติ และคำสำคัญจริง พร้อมแก้สีการ์ดเปิดเรื่อง Hook ให้อ่านชัดทุกสไตล์
• เลือกใช้สไตล์ได้ทั้งบนหน้าเว็บและผ่าน AI Agent (MCP) โดยผสมใช้ฟุตเทจ Motion B-Roll (0 เครดิตเพิ่ม), Hero AI Image หรืออัปโหลดภาพและวิดีโอของคุณเองมาแทรกรายฉากได้ตามสะดวก

📘 อัปเดตคู่มือการใช้งานใหม่ (/docs/style-community)
• เพิ่มบทคู่มือ «คลังสไตล์ตัดต่อ & Motion B-Roll (/styles)» พร้อมภาพหน้าจอจริง วิธีผ่าโครงและแปลงบทด้วย AI ใน 1 บรรทัด รวมถึงอัปเดตบทสั่งงาน AI Agent (MCP) และแต่งซับไทยให้ครบชุดแล้ววันนี้`;

const publishedData = {
  version: VERSION,
  title: TITLE,
  summary: SUMMARY,
  body: BODY,
  category: "FEATURE",
  importance: "BANNER",
  state: "PUBLISHED",
  isPinned: true,
  targetPath: null,
  ctaLabel: "ดูคลังสไตล์โฉมใหม่",
  ctaHref: "/styles",
  imageUrl: IMAGE_URL,
} as const;

function matchesApprovedContent(update: {
  title: string;
  summary: string;
  body: string | null;
  category: string;
  importance: string;
  state: string;
  isPinned: boolean;
  targetPath: string | null;
  ctaLabel: string | null;
  ctaHref: string | null;
  imageUrl: string | null;
}) {
  return (
    update.title === TITLE &&
    update.summary === SUMMARY &&
    update.body === BODY &&
    update.category === publishedData.category &&
    update.importance === publishedData.importance &&
    update.state === publishedData.state &&
    update.isPinned === publishedData.isPinned &&
    update.targetPath === publishedData.targetPath &&
    update.ctaLabel === publishedData.ctaLabel &&
    update.ctaHref === publishedData.ctaHref &&
    update.imageUrl === publishedData.imageUrl
  );
}

async function main() {
  if (TITLE.length > 120) throw new Error(`title is ${TITLE.length} characters (max 120)`);
  if (SUMMARY.length > 280) throw new Error(`summary is ${SUMMARY.length} characters (max 280)`);
  if (BODY.length > 8_000) throw new Error(`body is ${BODY.length} characters (max 8000)`);

  const matches = await prisma.productUpdate.findMany({
    where: { version: VERSION },
    take: 2,
  });
  if (matches.length > 1) {
    throw new Error(`${VERSION} has duplicate ProductUpdate rows; resolve them before publishing`);
  }

  const existing = matches[0] ?? null;
  if (existing?.state === "PUBLISHED") {
    if (matchesApprovedContent(existing)) {
      console.log(`[publish] ${VERSION} is already published with latest content (id=${existing.id}) — skipping`);
      return;
    }
    if (!UPDATE_EXISTING) {
      throw new Error(`${VERSION} is already published with content that differs from the approved update (pass UPDATE_EXISTING=1 to update in place)`);
    }
  }

  console.log(`[publish] ${RUN ? "apply" : "dry-run"} ${VERSION}`);
  console.log(`title (${TITLE.length}/120 chars): ${TITLE}`);
  console.log(`summary (${SUMMARY.length}/280 chars): ${SUMMARY}`);
  console.log(`body (${BODY.length}/8000 chars)`);
  console.log(`imageUrl: ${IMAGE_URL}`);
  if (!RUN) return;

  const now = new Date();
  const data = {
    ...publishedData,
    publishedAt: existing?.publishedAt ?? now,
  };

  const published = await prisma.$transaction(async (tx) => {
    await tx.productUpdate.updateMany({
      where: { version: { not: VERSION }, isPinned: true },
      data: { isPinned: false },
    });

    return existing
      ? tx.productUpdate.update({ where: { id: existing.id }, data })
      : tx.productUpdate.upsert({
          where: { id: UPDATE_ID },
          create: { id: UPDATE_ID, ...data },
          update: data,
        });
  });

  console.log(`[publish] published ${published.version} (id=${published.id}) — pinned BANNER`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (error) => {
    console.error("[publish] failed:", error);
    await prisma.$disconnect();
    process.exit(1);
  });
