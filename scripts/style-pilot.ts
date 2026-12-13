import { readFileSync } from "node:fs";
import type { MotionTemplateId } from "../src/lib/motion-broll-catalog";

// Each script tests a new subject. Use the same input for both revisions.
const cases: [string, MotionTemplateId[], string[]][] = [
  ["clip-faceless-doodle-explainer", ["doodle.hook-character","doodle.step-checklist"], [
    "ทำไมเงาถึงยาวขึ้น", "เตรียมดิน วางเมล็ด กลบดิน",
    "นาฬิกาทรายเดินยังไง", "พับครึ่ง รีดสัน กางออก",
    "มดเดินแถวเดียวกันได้ยังไง", "เลือกสี 2 สี ผสมทีละนิด สังเกตสีใหม่",
    "ทำไมกระดาษแผ่นเดียวถึงรับน้ำหนักได้เมื่อเราพับเป็นลอน", "เปิดแผนที่ หาทิศเหนือ ลากเส้นตามถนน",
    "เราวาดวงกลมด้วยเชือกได้ไหม", "ตั้งเวลา 5 นาที จดสิ่งที่เห็น เล่าให้เพื่อนฟัง",
  ]],
  ["clip-avatar-expert-bento", ["bento.glass-metrics","bento.feature-matrix"], [
    "เวลาเตรียมงานลดลง 20%", "บันทึกลงเครื่อง หรือซิงก์ข้ามอุปกรณ์",
    "หนึ่งรอบใช้เวลา 45 วินาที", "ห้องด้านหน้าเงียบ ห้องด้านหลังแสงดีกว่า",
    "มีผู้สมัครเพิ่มขึ้น 12% จากเดือนก่อน", "โต๊ะพับเก็บได้และปรับระดับความสูงสำหรับคนที่ยืนทำงานได้ด้วย",
    "แบตเตอรี่เหลือ 37%", "ช่องแรกเก็บใบเสร็จ ช่องถัดไปเก็บสัญญา",
    "งานพิมพ์เสร็จใน 8 นาที", "หน้าปกใช้กระดาษด้าน ส่วนเนื้อในใช้กระดาษบาง",
  ]],
  ["clip-2d-chronicle-legend", ["paper.chronicle-timeline"], [
    "เรือข้ามฟากเที่ยวแรกของหมู่บ้าน", "ก่อนมีสะพานผู้คนใช้แพไม้", "บันทึกฉบับนี้มี 3 หน้า",
    "จากทางเกวียนสู่ถนนสายแรก", "ภาพเก่าของตลาดริมน้ำ", "สมุดที่หายไปนาน 20 ปี",
    "เมื่อแม่น้ำเปลี่ยนทาง ชุมชนจึงย้ายเรือนตามแนวฝั่งใหม่", "เตาเผาเก่าเล่าเรื่องช่างปั้น",
    "ประตูเมืองเปิดตอนรุ่งเช้า", "สองฝั่งคลองเชื่อมถึงกันอีกครั้ง",
  ]],
  ["clip-tiktok-affiliate-unboxing", ["bento.pricing-verdict","hyperframe.kinetic-stat"], [
    "ราคาเดิม 590 บาท เหลือ 490 บาท", "ปากกาด้ามนี้หนัก 12 กรัม",
    "ในกล่องมีสายชาร์จแต่ไม่มีหัวปลั๊ก", "ขาตั้งปรับได้ 3 ระดับ",
    "ลองจับแก้วตอนมือเปียก", "ใส่น้ำได้ 450 มิลลิลิตร",
    "ซิปด้านข้างเปิดได้โดยไม่ต้องยกของทุกชิ้นออกจากกระเป๋า", "ชาร์จเต็มใน 2 ชั่วโมง",
    "ลองเปิดฝาด้วยมือเดียว", "ในกล่องมีแผ่นกรอง 2 ชิ้น",
  ]],
  ["clip-news-fast", ["paper.headline-highlighter","hyperframe.kinetic-stat"], [
    "เมืองเปิดทางเดินเลียบคลอง", "เพิ่มรถรอบเช้า 6 เที่ยว",
    "ตลาดเช้าย้ายไปหน้าสถานีชั่วคราว", "ปิดสะพาน 2 วัน",
    "ห้องสมุดเปิดพื้นที่อ่านหนังสือสำหรับผู้ที่ต้องการใช้สมาธิ", "เปิดลงทะเบียนอีก 30 นาที",
    "ฝนตกหนักในเขตเมือง", "เปิดจุดรับบริจาค 4 แห่ง",
    "รถไฟเที่ยวสุดท้ายเปลี่ยนชานชาลา", "เพิ่มพื้นที่สีเขียว 15%",
  ]],
];

export const fixtures = cases.flatMap(([slug, templates, scripts]) => scripts.map((script, i) => ({
  slug, id: slug + "-" + (i + 1), templateId: templates[i % templates.length], script,
})));

const limits = [25,20,15,15,15,10];
type Review = {id:string; points:number[]; critical:boolean};
export function gate(rows: Review[]) {
  if (!Array.isArray(rows) || rows.length !== fixtures.length || new Set(rows.map(r=>r?.id)).size !== rows.length) return "pending";
  const scores = new Map<string, number[]>();
  for (const {id, slug} of fixtures) {
    const row = rows.find(r => r.id === id);
    if (typeof row?.critical !== "boolean" || !Array.isArray(row.points) || row.points.length !== limits.length ||
        !limits.every((max,i) => Number.isFinite(row.points[i]) && row.points[i] >= 0 && row.points[i] <= max)) return "pending";
    if (row.critical) return "fail";
    const values = scores.get(slug) ?? [];
    values.push(row.points.reduce((sum,n)=>sum+n,0));
    scores.set(slug, values);
  }
  return [...scores.values()].every(values =>
    values.length === 10 && values.filter(n => n >= 85).length >= 9 &&
    values.reduce((sum,n)=>sum+n,0) / values.length >= 85) ? "pass" : "fail";
}

if (process.argv[1]?.endsWith("/style-pilot.ts")) {
  if (!process.argv[2]) {
    console.log(JSON.stringify(fixtures.map(f=>({...f,points:limits.map(()=>null),critical:null})), null, 2));
  } else {
    const result = gate(JSON.parse(readFileSync(process.argv[2],"utf8")));
    console.log(result);
    process.exitCode = result === "pass" ? 0 : result === "pending" ? 2 : 1;
  }
}
