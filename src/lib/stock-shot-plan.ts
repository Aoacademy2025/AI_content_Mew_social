// Only consider shots that are already available to this clip. The cue is
// secondary to relevance and never becomes a search query or a subtitle.
const shots = {
  place: { direction: "establish the setting in a wide shot", match: /\b(?:wide|cityscape|skyline|street|exterior|aerial|panorama)\b/i },
  product: { direction: "show the whole product or packaging", match: /\b(?:unboxing|package|packaging|product|box)\b/i },
  detail: { direction: "show a close detail of the evidence or material", match: /\b(?:close[- ]?up|macro|detail|texture|label|document|map)\b/i },
  action: { direction: "show the subject performing the action", match: /\b(?:hands|working|making|testing|using|interview|demonstration)\b/i },
  outcome: { direction: "show the result in its real setting", match: /\b(?:completed|finished|wearing|result|in use|community|today)\b/i },
};
type Shot = keyof typeof shots;
export type ShotPlan = (Shot | undefined)[];

export function shotPlan(style: unknown, subtitles: string[], eligible?: number[]): ShotPlan {
  const product = style === "clip-tiktok-affiliate-unboxing";
  if (!product && style !== "clip-news-fast" && style !== "clip-2d-chronicle-legend") return [];
  const indices = eligible ?? subtitles.map((_, i) => i);
  if (indices.length < 2) return [];
  const roles: ShotPlan = Array.from({ length: subtitles.length });
  indices.forEach((index, position) => {
    const text = subtitles[index] ?? "";
    if (position === 0) roles[index] = product ? "product" : "place";
    else if (position === indices.length - 1) roles[index] = "outcome";
    else if (/รายละเอียด|เนื้อผ้า|วัสดุ|พื้นผิว|ตะเข็บ|ฉลาก|จารึก|เอกสาร|ป้ายประกาศ|แผนที่/.test(text)) roles[index] = "detail";
    else if (/ลงพื้นที่|สาธิต|ทดลอง|ลองใช้|ลองใส่|เคลื่อน|กำลัง|สัมภาษณ์/.test(text)) roles[index] = "action";
    else if (position === 1) roles[index] = product ? "detail" : "action";
    else roles[index] = roles[indices[position - 1]] === "detail" ? "action" : "detail";
  });
  return roles;
}

export function shotHint(role?: Shot) {
  return role ? ` If equally relevant to subject and location, prefer to ${shots[role].direction}.` : "";
}

export function shotFit(role: Shot | undefined, title: string) {
  return role && shots[role].match.test(title) ? 1 : 0;
}
