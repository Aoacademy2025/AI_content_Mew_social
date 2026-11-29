/**
 * Publish the user-facing v1.18.0 release announcement:
 * - Redesigned `/settings` & Hero Credits Hub (PromptPay QR + Card, ฿199/฿499/฿799 bonus ladder, exact receipt history)
 * - AI Story Director & Face-Safe Overlay Engine (headlines/pills/subtitles never cover faces or collide)
 * - Complete visual User Guide (`/docs`) rewrite with 10 chapters and real UI screenshots
 *
 * Dry-run:
 *   npx tsx scripts/publish-v1.18.0-update.ts
 * Apply:
 *   RUN=1 npx tsx scripts/publish-v1.18.0-update.ts
 */
import { prisma } from "../src/lib/prisma";

const UPDATE_ID = "product-update-v1-18-0-settings-credits-story-director-docs";
const VERSION = "v1.18.0";
const RUN = process.env.RUN === "1";

const TITLE =
  "v1.18.0 — เติมเครดิตสแกน PromptPay QR ไวขึ้น · AI Story Director หลบใบหน้าอัตโนมัติ · คู่มือใหม่พร้อมภาพจริง";

const SUMMARY =
  "ยกเครื่องหน้าตั้งค่าและกระเป๋าเครดิตใหม่ รองรับสแกน PromptPay QR/บัตร พร้อมแพ็กใหม่คุ้มกว่าเดิม (฿499 แถมฟรี +50 เครดิต, ฿799 โบนัส +20%) อัปเกรดระบบจัดวางซับไม่บังหน้า และอัปเดตคู่มือครบทุกฟีเจอร์";

const IMAGE_URL = "/docs/screenshots/settings-credits-hub.webp";

const BODY = `อัปเดตใหญ่รอบนี้ยกระดับทั้งความสะดวกในการเติมเครดิต ความเนี้ยบของงานตัดต่อวิดีโอ และคู่มือการใช้งานฉบับสมบูรณ์ เพื่อให้ครีเอเตอร์สร้างคลิปต่อเนื่องได้ลื่นไหลที่สุด

💳 หน้าตั้งค่าบัญชี & กระเป๋า Hero Credits โฉมใหม่ (/settings)
• รองรับทั้ง «สแกนจ่าย PromptPay QR ทุกธนาคาร» และ «บัตรเครดิต/เดบิต» (จ่ายรายครั้ง ไม่ผูกตัดอัตโนมัติ) พร้อมระบบเช็กและยืนยันยอดเข้ากระเป๋าอัตโนมัติทันทีหลังสแกน
• ปรับบันไดแพ็กเครดิตให้คุ้มขึ้นกว่าเดิม (เครดิตที่ซื้อไม่มีวันหมดอายุ):
  – Starter ฿199 → 200 เครดิต (ได้รูป AI 100 รูป / ~8–12 คลิป)
  – Popular ⭐ ฿499 → 550 เครดิต (โบนัส +10% · แถมฟรี +50 เครดิต เท่าโควต้า PRO 1 เดือนเต็ม! ได้รูป AI 275 รูป)
  – Pro Pack ฿799 → 960 เครดิต (โบนัส +20% · แถมฟรี +160 เครดิต ได้รูป AI 480 รูป)
• แสดงยอดคงเหลือแยก 3 กระเป๋าชัดเจน (โควต้าแถมเดือนนี้ · โปรโมชัน · เครดิตที่ซื้อสะสม) พร้อมแปลงเป็นจำนวนรูป AI / จำนวนคลิปที่สร้างต่อได้ทันที
• เพิ่มรายการเคลื่อนไหวเครดิตล่าสุด และปรับปรุงประวัติใบเสร็จให้แสดง «เติม Hero Credits (+เครดิตที่ได้รับจริง)» อย่างโปร่งใส พร้อมปุ่มลัดกดกลับไปหน้าทำงานเดิมได้ในคลิกเดียว

🎬 AI Story Director & ระบบจัดวางข้อความหลบใบหน้าอัตโนมัติ (Face-Safe Overlays)
• โหมด «โยนฟุตเทจให้ AI ตัด» ใน Video Editor วิเคราะห์ภาพและเสียงจริง คัดช็อตเด่นให้เข้าจังหวะบีตและอารมณ์เรื่องอัตโนมัติ
• อัปเกรดระบบจัดวางเลเยอร์ข้อความใหม่ทั้งหมด: พาดหัวเปิดคลิป ป้ายบอกบท และซับไตเติลไทยจะคำนวณหลบโซนใบหน้าคนพูดอัตโนมัติ และไม่วางข้อความซ้อนทับกันเอง

📘 คู่มือการใช้งานโฉมใหม่ (/docs) อัปเดตครบทุกฟีเจอร์พร้อมภาพหน้าจอจริง
• ปรับปรุงและเขียนใหม่ครบทั้ง 10 บท อ่านเข้าใจง่ายสำหรับมือใหม่ พร้อมภาพแคปหน้าจอจริงประกอบทุกขั้นตอน
• เพิ่มบทคู่มือใหม่สำหรับ «การตั้งค่า Brand Kit Studio (16 สไตล์วิดีโอ & Motion 6 ธีม)» และ «การเชื่อม AI Agent (MCP) สั่งทำคลิปผ่าน Claude / Cursor ในคลิกเดียว»
• สามารถเปิดอ่านคู่มือได้ที่เมนูคู่มือการใช้งาน (/docs) หรือกดปุ่มด้านล่างได้ทันที`;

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
  ctaLabel: "เปิดคู่มือโฉมใหม่",
  ctaHref: "/docs",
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
    if (!matchesApprovedContent(existing)) {
      throw new Error(`${VERSION} is already published with content that differs from the approved update`);
    }
    console.log(`[publish] ${VERSION} is already published (id=${existing.id}) — skipping`);
    return;
  }

  console.log(`[publish] ${RUN ? "apply" : "dry-run"} ${VERSION}`);
  console.log(`title (${TITLE.length} chars): ${TITLE}`);
  console.log(`summary (${SUMMARY.length} chars): ${SUMMARY}`);
  console.log(`imageUrl: ${IMAGE_URL}`);
  if (!RUN) return;

  const now = new Date();
  const data = {
    ...publishedData,
    publishedAt: now,
  };

  const published = await prisma.$transaction(async (tx) => {
    // Unpin older announcements so v1.18.0 becomes the single pinned banner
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
