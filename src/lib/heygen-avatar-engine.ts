export const HEYGEN_AVATAR_ENGINES = ["avatar_iii", "avatar_iv", "avatar_v"] as const;

export type HeyGenAvatarEngine = (typeof HEYGEN_AVATAR_ENGINES)[number];
export type HeyGenAvatarApiVersion = "v2" | "v3";

export const HEYGEN_ENGINE_LABELS: Record<HeyGenAvatarEngine, string> = {
  avatar_iii: "Avatar III (เดิม)",
  avatar_iv: "Avatar IV",
  avatar_v: "Avatar V",
};

export const HEYGEN_EXTERNAL_COST_DISCLOSURE =
  "HeyGen คิดค่าบริการแยกตามบัญชีและระยะเวลาที่สร้าง ไม่รวมอยู่ในเครดิต HERO กรุณาตรวจสอบอัตราในบัญชี HeyGen ก่อนยืนยัน";
export const HEYGEN_ENGINE_UNKNOWN_MESSAGE =
  "ยังตรวจสอบรุ่นที่ Avatar นี้รองรับไม่ได้ กรุณาลองใหม่";
export const HEYGEN_ENGINE_INCOMPATIBLE_MESSAGE =
  "Avatar นี้ไม่รองรับรุ่นที่เลือก กรุณาเลือกรุ่นที่รองรับหรือเปลี่ยน Avatar";

/**
 * HERO-204: specific `VideoJob.errorCode` values for avatar failures. The provider
 * taxonomy code stays `fatal` (refund + copy semantics unchanged); these reasons say
 * WHICH HeyGen step refused, so the daily audit and support can tell them apart.
 */
export const HEYGEN_ENGINE_LOOKUP_FAILED_REASON = "HEYGEN_ENGINE_LOOKUP_FAILED";
export const HEYGEN_LOOK_NOT_IN_CATALOG_REASON = "HEYGEN_LOOK_NOT_IN_CATALOG";
export const HEYGEN_ENGINE_NOT_ADVERTISED_REASON = "HEYGEN_ENGINE_NOT_ADVERTISED";
export const HEYGEN_ENGINE_INCOMPATIBLE_REASON = "HEYGEN_ENGINE_INCOMPATIBLE";
export const HEYGEN_GENERATION_FAILED_REASON = "HEYGEN_GENERATION_FAILED";

/** Why a look's engine support is `unknown`: missing from the private catalog, or listed without engines. */
export function heygenEngineUnknownReason(
  looks: readonly { avatar_id: string }[],
  avatarId: string,
): typeof HEYGEN_LOOK_NOT_IN_CATALOG_REASON | typeof HEYGEN_ENGINE_NOT_ADVERTISED_REASON {
  return looks.some((look) => look.avatar_id === avatarId)
    ? HEYGEN_ENGINE_NOT_ADVERTISED_REASON
    : HEYGEN_LOOK_NOT_IN_CATALOG_REASON;
}

/** HeyGen's own failure code, kept only when it is a short machine token (never free text). */
export function sanitizeHeyGenFailureCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(value) ? value : undefined;
}

/** `HEYGEN_GENERATION_FAILED` or `HEYGEN_GENERATION_FAILED:<provider failure code>`. */
export function heygenGenerationFailedReason(providerFailureCode?: string): string {
  const code = sanitizeHeyGenFailureCode(providerFailureCode);
  return code ? `${HEYGEN_GENERATION_FAILED_REASON}:${code}` : HEYGEN_GENERATION_FAILED_REASON;
}

export function isHeyGenAvatarEngine(value: unknown): value is HeyGenAvatarEngine {
  return typeof value === "string"
    && (HEYGEN_AVATAR_ENGINES as readonly string[]).includes(value);
}

/** Existing persisted work has no engine field and remains on the legacy III/v2 route. */
export function resolveHeyGenAvatarEngine(value: unknown): HeyGenAvatarEngine {
  return isHeyGenAvatarEngine(value) ? value : "avatar_iii";
}

export function heygenApiVersionForEngine(engine: HeyGenAvatarEngine): HeyGenAvatarApiVersion {
  return engine === "avatar_iii" ? "v2" : "v3";
}

export function heygenLookEngineCompatibility(
  looks: readonly { avatar_id: string; supported_api_engines?: readonly HeyGenAvatarEngine[] }[],
  avatarId: string,
  engine: HeyGenAvatarEngine,
): "compatible" | "unknown" | "incompatible" {
  const look = looks.find((candidate) => candidate.avatar_id === avatarId);
  if (!look || !look.supported_api_engines) return "unknown";
  return look.supported_api_engines.includes(engine) ? "compatible" : "incompatible";
}
