import type { DocMeta } from "./types";

/** The chapters a word is found in: title, summary or keywords, eight at most. */
export function findChapters(chapters: DocMeta[], q: string): DocMeta[] {
  const term = q.trim().toLowerCase();
  if (!term) return [];
  return chapters
    .filter((m) =>
      m.title.toLowerCase().includes(term) ||
      m.summary.toLowerCase().includes(term) ||
      m.keywords.some((k) => k.toLowerCase().includes(term)))
    .slice(0, 8);
}
