export type GrowthOpportunityLevel = "สูง" | "กลาง" | "ต่ำ";

export type RevenueGrowthOpportunity = {
  id: "broll-control" | "return-loop" | "face-lock" | "prepaid-renewal";
  rank: number;
  lane: "ทำก่อน" | "ปรับตอนนี้" | "ทดลองขาย";
  title: string;
  recommendation: string;
  evidence: string;
  revenueMove: string;
  metric: string;
  impact: GrowthOpportunityLevel;
  confidence: GrowthOpportunityLevel;
  effort: GrowthOpportunityLevel;
};

export type RevenueGrowthOpportunityPlan = {
  verdict: string;
  principle: string;
  opportunities: RevenueGrowthOpportunity[];
};

export type DynamicRevenueSignal = {
  id: string;
  severity: "urgent" | "opportunity" | "watch";
  lane: string;
  title: string;
  evidence: string;
  action: string;
  expectedImpactThb: string;
  href?: string;
  ctaLabel?: string;
};

/**
 * Dynamic, data-triggered revenue action engine. Unlike static roadmap cards, a signal
 * only appears when live operational numbers justify acting on it right now.
 */
export function buildDynamicRevenueSignals(input: {
  pastDueUsers: number;
  pastDueExpectedMonthlyThb: number;
  committedTrialUsers: number;
  committedTrialExpectedMonthlyThb: number;
  abandonedUsersWindow: number;
  repeatAbandonersWindow: number;
  businessAbandonersWindow: number;
  dormantPayers: number;
  activePayingCustomers: number;
  prepaidExpiring90dUsers: number;
  prepaidExpiring90dMrr: number;
  cancelingPayers: number;
  mrrAtRisk: number;
  brollFeatureRequests: number;
}): DynamicRevenueSignal[] {
  const signals: DynamicRevenueSignal[] = [];

  if (input.pastDueUsers > 0) {
    signals.push({
      id: "recover-past-due",
      severity: "urgent",
      lane: "กู้เงินด่วน",
      title: `บัตรตัดไม่ผ่าน ${input.pastDueUsers} บัญชี — เงินที่ลูกค้าตั้งใจจ่ายแล้ว`,
      evidence: `ติดสถานะ past_due ${input.pastDueUsers} คน (มูลค่าประมาณ ฿${Math.round(input.pastDueExpectedMonthlyThb).toLocaleString("th-TH")}/เดือน)`,
      action: "ตรวจสอบสถานะอีเมลเตือนอัปเดตบัตร หรือทักแจ้งลูกค้าโดยตรงก่อนระบบตัดสิทธิ์ถาวร",
      expectedImpactThb: `+฿${Math.round(input.pastDueExpectedMonthlyThb).toLocaleString("th-TH")}/เดือน`,
      href: "#recovery",
      ctaLabel: "ดูรายชื่อ past_due",
    });
  }

  if (input.dormantPayers > 0) {
    signals.push({
      id: "rescue-dormant-payers",
      severity: input.dormantPayers >= 3 ? "urgent" : "opportunity",
      lane: "กันยกเลิก (Retention)",
      title: `ดึงลูกค้าจ่ายที่เงียบ ${input.dormantPayers} คน กลับมาสร้างคลิปในสัปดาห์นี้`,
      evidence: `${input.dormantPayers} จาก ${input.activePayingCustomers} คนที่จ่ายอยู่ ยังไม่มีผลงานสำเร็จใน 30 วัน (กลุ่มเสี่ยงขอยกเลิกสูงสุด)`,
      action: "ส่ง Use case เริ่มไว 5 นาที หรือเช็กว่าติดปัญหาขั้นตอนไหนผ่านหน้าจัดการผู้ใช้",
      expectedImpactThb: `รักษา MAPC +${input.dormantPayers} คน`,
      href: "/admin/users",
      ctaLabel: "เปิดรายชื่อ Dormant Payers",
    });
  }

  if (input.abandonedUsersWindow > 0) {
    const estRecovered = Math.max(1, Math.round(input.abandonedUsersWindow * 0.15)) * 599;
    signals.push({
      id: "checkout-abandonment",
      severity: input.repeatAbandonersWindow >= 3 ? "opportunity" : "watch",
      lane: "ปิดการขายที่ค้าง",
      title: `คนเปิดหน้าจ่ายแล้วถอย ${input.abandonedUsersWindow} คน${input.repeatAbandonersWindow > 0 ? ` (กดซ้ำ ≥2 รอบ ${input.repeatAbandonersWindow} คน)` : ""}`,
      evidence: input.businessAbandonersWindow > 0
        ? `มีคนกดดูแผน BUSINESS แล้วไม่จ่าย ${input.businessAbandonersWindow} คน — สัญญาณว่าสนใจแต่ยังลังเลความคุ้มค่า`
        : "เปิด Stripe Checkout แล้วปล่อยหมดอายุโดยไม่ชำระเงิน",
      action: "ตรวจความชัดเจนหน้าชำระเงิน (บัตร vs PromptPay) และตามกลุ่มที่เปิดซ้ำหลายครั้ง",
      expectedImpactThb: `กู้ 15% ≈ +฿${estRecovered.toLocaleString("th-TH")}`,
      href: "#recovery",
      ctaLabel: "ดูสถิติ Abandonment",
    });
  }

  if (input.committedTrialUsers > 0) {
    signals.push({
      id: "committed-trials-watch",
      severity: "opportunity",
      lane: "รอรับเงินรอบแรก",
      title: `ดูแล ${input.committedTrialUsers} บัญชีที่ผูกบัตรไว้แล้วให้ได้คลิปแรกก่อนวันตัดบิล`,
      evidence: `รอตัดเงินอัตโนมัติรวม ≈ ฿${Math.round(input.committedTrialExpectedMonthlyThb).toLocaleString("th-TH")}/เดือน`,
      action: "ถ้าลูกค้ากลุ่มนี้ส่งออกคลิปแรกสำเร็จก่อนจบ Trial อัตราตัดบัตรผ่านและอยู่ต่อจะสูงสุด",
      expectedImpactThb: `คาด +฿${Math.round(input.committedTrialExpectedMonthlyThb).toLocaleString("th-TH")}/เดือน`,
      href: "#recovery",
      ctaLabel: "ดูช่วงวันตัดบิล",
    });
  }

  if (input.prepaidExpiring90dUsers > 0 || input.cancelingPayers > 0) {
    const stake = Math.round(input.prepaidExpiring90dMrr + input.mrrAtRisk);
    signals.push({
      id: "renewal-cliff",
      severity: "watch",
      lane: "ต่ออายุล่วงหน้า",
      title: `เตรียมแคมเปญต่ออายุลูกค้าที่กำลังจะหมดรอบ (${input.prepaidExpiring90dUsers + input.cancelingPayers} คน)`,
      evidence: `จ่ายครั้งเดียวใกล้หมดใน 90 วัน ${input.prepaidExpiring90dUsers} คน · กดยกเลิกรอหมดรอบ ${input.cancelingPayers} คน`,
      action: "ตรวจระบบแจ้งเตือน 30/14/3 วันก่อนหมดสิทธิ์ พร้อมข้อเสนอล็อกราคาเดิม",
      expectedImpactThb: `ปกป้องฐาน ฿${stake.toLocaleString("th-TH")}/เดือน`,
      href: "#waterfall",
      ctaLabel: "ดูฐานต่ออายุ",
    });
  }

  if (signals.length === 0) {
    signals.push({
      id: "top-of-funnel-growth",
      severity: "opportunity",
      lane: "ขยายปากทางเข้า",
      title: `เร่งยอดผู้สมัครใหม่และ Conversion เพื่อปิดช่องว่างสู่เป้า ฿100,000/เดือน`,
      evidence: `ไม่มีบิลค้างหรือลูกค้าเงียบผิดปกติ${input.brollFeatureRequests > 0 ? ` · มีคำขอฟีเจอร์ B-roll ${input.brollFeatureRequests} เคส` : ""}`,
      action: "โฟกัสคอนเทนต์โชว์ผลลัพธ์จริงพร้อมติด Affiliate / UTM เพื่อวัดแคมเปญที่พาลูกค้าจ่ายเข้ามา",
      expectedImpactThb: "ขยายฐานลูกค้าใหม่",
      href: "/admin/insights",
      ctaLabel: "ดู Cohort Funnel",
    });
  }

  return signals;
}

export function buildRevenueGrowthOpportunityPlan(input: {
  activeCreators: number;
  activePayingCustomers: number;
  videoCreators: number;
  imageCreators: number;
  prepaidMonthlyEquivalent: number;
  activeMonthlyValue: number;
  brollFeatureRequests: number;
  faceConsistencyRequests: number;
}): RevenueGrowthOpportunityPlan {
  const inactivePayers = Math.max(0, input.activePayingCustomers - input.activeCreators);
  const prepaidShare = input.activeMonthlyValue > 0
    ? Math.round((input.prepaidMonthlyEquivalent / input.activeMonthlyValue) * 100)
    : 0;
  const creatorBase = Math.max(1, input.activeCreators);
  const videoShare = Math.round((input.videoCreators / creatorBase) * 100);
  const imageShare = Math.round((input.imageCreators / creatorBase) * 100);
  const brollDemand = input.brollFeatureRequests > 0
    ? `พบ Feature request ${input.brollFeatureRequests} เคส`
    : "ยังไม่มีคำขอตรง ต้องทดสอบกับผู้ใช้ก่อน";
  const faceDemand = input.faceConsistencyRequests > 0
    ? `พบคำขอเรื่องความเหมือน ${input.faceConsistencyRequests} เคส`
    : "ยังไม่มีคำขอตรง จึงเป็นสมมติฐานที่ต้อง Pre-sell";

  return {
    verdict: input.brollFeatureRequests > 0
      ? "ทำ B-roll บน Timeline ก่อน แล้วเปิด Pre-sell ฟีเจอร์ Face Lock"
      : "แก้เส้นทางกลับมาสร้างก่อน แล้วทดสอบขาย B-roll และ Face Lock",
    principle: "งานแก้ Retention ช่วยรักษารายได้ แต่งานที่จะโตแบบก้าวกระโดดต้องเป็นความสามารถที่ขายเพิ่มหรือพาลูกค้าใหม่เข้ามาได้",
    opportunities: [
      {
        id: "broll-control",
        rank: 1,
        lane: "ทำก่อน",
        title: "B-roll ที่คุมได้บน Timeline",
        recommendation: "รวม Auto B-roll, ลากปรับช่วง, เปลี่ยนช็อต และสร้างใหม่เฉพาะจุดไว้ใน Flow เดียว",
        evidence: `${input.videoCreators}/${input.activeCreators} MAPC ทำวิดีโอ (${videoShare}%) · ${brollDemand}`,
        revenueMove: "ทำให้ผลลัพธ์ดูมืออาชีพเร็วขึ้น และใช้เป็นจุดขายของ PRO/BUSINESS",
        metric: "Video MAPC · Trial→Paid",
        impact: "สูง",
        confidence: input.brollFeatureRequests > 0 ? "สูง" : "กลาง",
        effort: "กลาง",
      },
      {
        id: "return-loop",
        rank: 2,
        lane: "ปรับตอนนี้",
        title: "กลับมาสร้างต่อใน 1 คลิก",
        recommendation: "เปิดงานล่าสุดพร้อม Next action และ Template ตาม Use case แทนการให้เริ่มใหม่ทุกครั้ง",
        evidence: `${inactivePayers}/${input.activePayingCustomers} ลูกค้าจ่ายจริงยังไม่สร้างงานสำเร็จใน 30 วัน`,
        revenueMove: "ลดการหายหลังจ่าย เพิ่มการใช้ซ้ำ และลดความเสี่ยงยกเลิก",
        metric: "MAPC · Repeat creation",
        impact: "สูง",
        confidence: "สูง",
        effort: "กลาง",
      },
      {
        id: "face-lock",
        rank: 3,
        lane: "ทดลองขาย",
        title: "Face Lock: คนเดิมทุกซีน",
        recommendation: "ให้ลูกค้าอัปโหลด Reference แล้วล็อกใบหน้า ตัวละคร และสไตล์ข้ามภาพกับ B-roll ทั้งโปรเจกต์",
        evidence: `${input.imageCreators}/${input.activeCreators} MAPC ใช้ภาพ (${imageShare}%) · ${faceDemand}`,
        revenueMove: "สร้างความต่างที่คู่แข่งเลียนแบบยาก และขายเป็นเครดิตเพิ่มหรือสิทธิ์ BUSINESS",
        metric: "Pre-sell · Credit revenue",
        impact: "สูง",
        confidence: input.faceConsistencyRequests > 0 ? "กลาง" : "ต่ำ",
        effort: "สูง",
      },
      {
        id: "prepaid-renewal",
        rank: 4,
        lane: "ปรับตอนนี้",
        title: "ต่ออายุจ่ายล่วงหน้าก่อนหมดสิทธิ์",
        recommendation: "เตือนก่อนหมดสิทธิ์ 30/14/3 วัน พร้อมลิงก์ต่ออายุในคลิกเดียวและข้อเสนอรายปี",
        evidence: `${prepaidShare}% ของฐานรายเดือนเป็นเงินจ่ายล่วงหน้าที่ไม่ต่ออายุเอง`,
        revenueMove: "ปิดรูรั่วรายได้ก่อนทุ่มงบหาลูกค้าใหม่",
        metric: "Renewal rate · Cash retained",
        impact: prepaidShare >= 25 ? "สูง" : "กลาง",
        confidence: "สูง",
        effort: "ต่ำ",
      },
    ],
  };
}
