import { prisma } from "@/lib/prisma";

// Single source of truth for pricing-tier display content.
// Admin-editable via SiteConfig keys `plan_<tier>_<field>`; values below are fallbacks.
// Used by both /api/plans (in-app pricing page) and the marketing sale page.

export type TierData = {
  price: number;
  name: string;
  badge: string | null;
  tagline: string;
  features: string[];
};
export type PlanConfig = { free: TierData; pro: TierData; business: TierData };

export const PLAN_CONFIG_DEFAULTS: Record<string, string> = {
  free_price: "0",
  free_name: "Free",
  free_badge: "",
  free_tagline: "ทดลองฟรี ก่อนตัดสินใจ",
  free_features:
    "ทดลอง PRO ฟรี 7 วัน — ใช้ความสามารถครบแบบ Pro · 15 นาทีช่วงทดลอง|หลังทดลอง: 5 นาที/เดือน · คลิปสั้น 2 นาที · เก็บ 3 วัน|ระบบเตรียม AI ให้พร้อมใช้ — ไม่ต้องสมัครหรือใส่รหัสเชื่อมต่อ AI เอง|ใส่ซับไทยและเลือกภาพประกอบจากคลังให้อัตโนมัติ",

  pro_price: "599",
  pro_name: "Pro",
  pro_badge: "แนะนำ",
  pro_tagline: "คุ้มสุดสำหรับครีเอเตอร์ที่โพสต์ประจำ",
  pro_features:
    "ทุกอย่างใน Free — รวม AI พร้อมใช้ ซับไทย และภาพประกอบอัตโนมัติ|ช่วยคิดและเขียนสคริปต์ได้ไม่จำกัด · บันทึกข้อมูลแบรนด์ได้สูงสุด 5 แบรนด์|คุมภาพทุกฉากให้ตรงกับแบรนด์ของคุณ|สร้างและเลือกภาพประกอบให้อัตโนมัติ · ใช้ภาพจากคลัง ภาพถ่าย หรือภาพที่สร้างด้วย AI (ภาพ AI 2 เครดิต/ภาพ)|80 นาที/เดือน · สูงสุด 100 คลิป · ยาวสุด 6 นาที|ใช้พิธีกร AI หรือทำคลิปแบบไม่ต้องออกกล้อง|ใช้เสียงพากย์ AI ภาษาไทย หรือสร้างเสียงพากย์จากตัวอย่างเสียงของคุณ|ใส่ซับไทยตรงเสียง เน้นคำสำคัญ พร้อมภาพและเสียงประกอบตลอดคลิป|อัปโหลดคลิปที่ถ่ายเอง แล้วให้ระบบใส่ซับและแทรกภาพประกอบให้อัตโนมัติ|ปรับจังหวะบนหน้าตัดต่อ เลือกซับ 17 รูปแบบ และลบพื้นหลัง|สั่งสร้างงานผ่านผู้ช่วย AI ที่คุณใช้อยู่ เช่น Claude หรือ Codex|เติมเครดิตเมื่อใช้เกินโควต้า · เก็บวิดีโอ 7 วัน",

  business_price: "990",
  business_name: "Business",
  business_badge: "",
  business_tagline: "สำหรับทีม/เอเจนซีที่ผลิตเยอะ",
  business_features:
    "ทุกอย่างใน Pro — รวมการเขียนสคริปต์ คุมภาพตามแบรนด์ สร้างภาพ และเลือกภาพประกอบอัตโนมัติ|บันทึกข้อมูลแบรนด์ได้ไม่จำกัด สำหรับหลายแบรนด์หรือหลายลูกค้า|150 นาที/เดือน · สูงสุด 300 คลิป|คลิปยาวสุด 10 นาที|เก็บวิดีโอ 14 วัน|บริการช่วยเหลือแบบเร่งด่วน",
};

export const PLAN_CONFIG_DB_KEYS = [
  "plan_free_price",
  "plan_free_name",
  "plan_free_badge",
  "plan_free_tagline",
  "plan_free_features",
  "plan_pro_price",
  "plan_pro_name",
  "plan_pro_badge",
  "plan_pro_tagline",
  "plan_pro_features",
  "plan_business_price",
  "plan_business_name",
  "plan_business_badge",
  "plan_business_tagline",
  "plan_business_features",
] as const;

export const PLAN_CONFIG_TTL_MS = 30_000;

type TierKey = "free" | "pro" | "business";

type PlanConfigCacheEntry = {
  value: PlanConfig;
  expiresAt: number;
};

type PlanConfigCacheState = {
  cached: PlanConfigCacheEntry | null;
  inFlight: Promise<PlanConfig> | null;
  inFlightToken: object | null;
  epoch: number;
};

// Store cache + in-flight deduplicator on globalThis so RSC page bundles and
// API route bundles (e.g. PATCH /api/admin/settings) share one bounded slot.
const PLAN_CONFIG_CACHE_KEY = Symbol.for("heroai.planConfig.cache");

function getCacheState(): PlanConfigCacheState {
  const holder = globalThis as unknown as Record<symbol, PlanConfigCacheState | undefined>;
  return (holder[PLAN_CONFIG_CACHE_KEY] ??= {
    cached: null,
    inFlight: null,
    inFlightToken: null,
    epoch: 0,
  });
}

function cloneTierData(tierData: TierData): TierData {
  return {
    ...tierData,
    features: [...tierData.features],
  };
}

function clonePlanConfig(config: PlanConfig): PlanConfig {
  return {
    free: cloneTierData(config.free),
    pro: cloneTierData(config.pro),
    business: cloneTierData(config.business),
  };
}

function buildTierData(t: TierKey, byKey: ReadonlyMap<string, string>): TierData {
  const price = byKey.get(`plan_${t}_price`) ?? PLAN_CONFIG_DEFAULTS[`${t}_price`];
  const name = byKey.get(`plan_${t}_name`) ?? PLAN_CONFIG_DEFAULTS[`${t}_name`];
  const badge = byKey.get(`plan_${t}_badge`) ?? PLAN_CONFIG_DEFAULTS[`${t}_badge`];
  const tagline = byKey.get(`plan_${t}_tagline`) ?? PLAN_CONFIG_DEFAULTS[`${t}_tagline`];
  const features = byKey.get(`plan_${t}_features`) ?? PLAN_CONFIG_DEFAULTS[`${t}_features`];

  return {
    price: parseInt(price, 10) || 0,
    name: name || PLAN_CONFIG_DEFAULTS[`${t}_name`],
    badge: badge.trim() || null,
    tagline,
    features: features.split("|").map((f) => f.trim()).filter(Boolean),
  };
}

function buildPlanConfig(byKey: ReadonlyMap<string, string>): PlanConfig {
  return {
    free: buildTierData("free", byKey),
    pro: buildTierData("pro", byKey),
    business: buildTierData("business", byKey),
  };
}

export function invalidatePlanConfigCache(): void {
  const state = getCacheState();
  state.epoch += 1;
  state.cached = null;
  state.inFlight = null;
  state.inFlightToken = null;
}

export type GetPlanConfigOptions = {
  /** Optional clock override (ms) for deterministic TTL verification. */
  now?: number;
};

export async function getPlanConfig(options?: GetPlanConfigOptions): Promise<PlanConfig> {
  const state = getCacheState();
  const checkNow = options?.now ?? Date.now();

  if (state.cached && checkNow < state.cached.expiresAt) {
    return clonePlanConfig(state.cached.value);
  }

  if (state.inFlight) {
    const shared = await state.inFlight;
    return clonePlanConfig(shared);
  }

  const fetchEpoch = state.epoch;
  const token = {};
  let settledSynchronously = false;

  const loadPromise = (async (): Promise<PlanConfig> => {
    try {
      const rows = await prisma.siteConfig.findMany({
        where: { key: { in: [...PLAN_CONFIG_DB_KEYS] } },
        select: { key: true, value: true },
      });
      const byKey = new Map<string, string>();
      for (const row of rows) {
        byKey.set(row.key, row.value);
      }
      const config = buildPlanConfig(byKey);
      if (state.epoch === fetchEpoch) {
        const settledNow = options?.now ?? Date.now();
        state.cached = {
          value: config,
          expiresAt: settledNow + PLAN_CONFIG_TTL_MS,
        };
      }
      return config;
    } catch {
      return buildPlanConfig(new Map());
    } finally {
      settledSynchronously = true;
      if (state.inFlightToken === token) {
        state.inFlight = null;
        state.inFlightToken = null;
      }
    }
  })();

  if (!settledSynchronously && state.epoch === fetchEpoch) {
    state.inFlight = loadPromise;
    state.inFlightToken = token;
  }

  const loaded = await loadPromise;
  return clonePlanConfig(loaded);
}
