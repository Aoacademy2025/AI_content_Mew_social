/**
 * Parse a B-roll vision re-rank response (`{"S0":"B","S3":"A",...}`).
 *
 * Tolerates markdown code fences, prose wrappers, empty `MAX_TOKENS` output,
 * and mid-JSON truncation by trying `JSON.parse` on `{...}` first and falling
 * back to regex salvage of every completed `"S<digits>": "<A-Z|NONE>"` pair.
 */
export function parseVisionRerankResponse(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "string") return out;

  const braceStart = raw.indexOf("{");
  if (braceStart < 0) return out;

  const objText = raw.slice(braceStart);
  const braceEnd = objText.lastIndexOf("}");
  if (braceEnd > 0) {
    try {
      const parsed = JSON.parse(objText.slice(0, braceEnd + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (!/^S\d+$/i.test(k)) continue;
          const rawPick = typeof v === "string"
            ? v
            : (v && typeof v === "object" && typeof (v as { pick?: unknown }).pick === "string")
              ? (v as { pick: string }).pick
              : null;
          if (!rawPick) continue;
          const pick = rawPick.trim().toUpperCase();
          if (/^([A-Z]|NONE)$/.test(pick)) {
            out[k.toUpperCase()] = pick;
          }
        }
        return out;
      }
    } catch {
      // Truncated or malformed JSON with an inner/stray '}' -> salvage via regex below.
    }
  }

  const pairRe = /"?(S\d+)"?\s*:\s*(?:\{\s*"?pick"?\s*:\s*)?"\s*([A-Za-z]|NONE)\s*"/gi;
  let match: RegExpExecArray | null;
  while ((match = pairRe.exec(objText)) !== null) {
    out[match[1].toUpperCase()] = match[2].trim().toUpperCase();
  }
  return out;
}

/**
 * Extract optional horizontal subject focal points (`focusX` in [0.0..1.0])
 * returned alongside vision picks (`{"S0":{"pick":"B","focusX":0.35}}`).
 */
export function parseVisionFocusMap(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== "string") return out;
  const braceStart = raw.indexOf("{");
  if (braceStart < 0) return out;
  const objText = raw.slice(braceStart);
  const braceEnd = objText.lastIndexOf("}");
  if (braceEnd > 0) {
    try {
      const parsed = JSON.parse(objText.slice(0, braceEnd + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (!/^S\d+$/i.test(k) || !v || typeof v !== "object") continue;
          const fx = Number((v as { focusX?: unknown }).focusX);
          if (Number.isFinite(fx)) {
            out[k.toUpperCase()] = Math.max(0, Math.min(1, fx));
          }
        }
        return out;
      }
    } catch {
      // fall through to regex salvage
    }
  }
  const focusRe = /"?(S\d+)"?\s*:\s*\{[^}]*"?focusX"?\s*:\s*([0-9]*\.?[0-9]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = focusRe.exec(objText)) !== null) {
    const fx = Number(m[2]);
    if (Number.isFinite(fx)) out[m[1].toUpperCase()] = Math.max(0, Math.min(1, fx));
  }
  return out;
}
