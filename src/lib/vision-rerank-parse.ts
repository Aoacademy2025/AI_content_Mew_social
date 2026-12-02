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
          if (!/^S\d+$/i.test(k) || typeof v !== "string") continue;
          const pick = v.trim().toUpperCase();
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

  const pairRe = /"?(S\d+)"?\s*:\s*"\s*([A-Za-z]|NONE)\s*"/gi;
  let match: RegExpExecArray | null;
  while ((match = pairRe.exec(objText)) !== null) {
    out[match[1].toUpperCase()] = match[2].trim().toUpperCase();
  }
  return out;
}
