import { isTemplateDetailPath, templateStoreEnabled } from "./ai-template-contract";

/** Only the exact destinations emitted by the public catalogs and pricing.
 * Next has already decoded redirect_url. Never decode it again or forward a raw URL. */
export function studioLoginReturn(raw: unknown, templates = templateStoreEnabled): string {
  if (typeof raw !== "string" || raw.length > 160) return "/dashboard";
  if (raw === "/pricing" || /^\/pricing\?period=(monthly|annual)(#plan-(pro|business))?$/.test(raw)) return raw;
  if (raw === "/styles" || raw === "/styles#style-requests") return raw;
  const style = /^\/styles\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\?autoApply=1)?$/.exec(raw);
  if (style && style[1].length >= 2 && style[1].length <= 96) return raw;
  if (templates && (raw === "/templates" || isTemplateDetailPath(raw))) return raw;
  return "/dashboard";
}
