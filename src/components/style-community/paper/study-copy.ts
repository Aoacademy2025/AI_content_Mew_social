import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";

function studySource(item: PublicStyleCommunitySummary): string {
  switch (item.subKind) {
    case "motion_broll": return "คลิปใหม่ใช้ธีมทั้งคลิป แทรกฉากนี้ช่วงแรก (ต้องมีคำพูด)";
    case "headline_hook": return "ใส่พาดหัวหรือใช้บรรทัดแรกของบท";
    case "stat_card": return "การ์ดจะแสดงเมื่อตรวจพบตัวเลขในบท";
    case "avatar": return "ใส่บทพูดและเลือกอวตารก่อนยืนยัน";
  }
  switch (item.slug) {
    case "clip-creator-cutaway-painpoint": return "ใช้คลิปคนพูดและภาพร้าน";
    case "clip-split-screen-news-take": return "ใช้คลิปคนพูดและคลิปอัดหน้าจอ";
    case "clip-podcast-dual-cutaway": return "ใช้คลิปสนทนาที่มีเสียงพูด";
    case "clip-pixza-bio-shop-promo": return "เตรียมภาพหน้าร้านและสินค้า";
    case "clip-tiktok-affiliate-unboxing": return "เตรียมคลิปสินค้าจริง";
    case "clip-walking-neighborhood-tour": return "เตรียมคลิปสถานที่จริง";
    case "clip-technician-3-tips-authority": return "เตรียมคลิปสาธิตงานช่าง";
    case "clip-heritage-streetfood-story": return "เตรียมคลิปร้านและอาหาร";
    default: return "เริ่มจากบทของคุณ";
  }
}

/** Follow the versioned preview selection so original films and narrated examples keep their own copy. */
export function studyCopy(item: PublicStyleCommunitySummary, exampleId: string) {
  if (exampleId !== "study") return null;
  const claim = item.slug === "motion-chat-customer-social-proof" ? "รีวิวสมมติ"
    : item.slug === "motion-chat-notification-stack" ? "ยอดและรีวิวสมมติ"
    : item.subKind === "stat_card" ? "ตัวเลขสมมติ" : null;
  return {
    caption: `ตัวอย่างเรนเดอร์จาก HERO · ${claim ?? "ข้อมูลสมมติ"} ผลขึ้นกับบทและสื่อของคุณ`,
    claim,
    source: studySource(item),
    motion: item.subKind === "motion_broll",
  };
}
