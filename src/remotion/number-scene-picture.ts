import type { NumberScene, VersusScene } from "../lib/motion-number-scene";
import { motionSubject } from "./MotionAction";
import { pictureWords } from "./picture-words";

export type VersusSubject = NonNullable<ReturnType<typeof motionSubject>>;

/** Names such as "แบบปรับสูง" point back to the thing the other side already named. */
const POINTS_BACK = /^(?:แบบ|รุ่น|อัน|ตัว(?:เล็ก|ใหญ่|ที่|นี้)|สี|ไซซ์|ไซส์|ขนาด|ชนิด)/u;

/** The two things a comparison can draw, or none when either side has no drawing. */
export function versusSubjects(scene: VersusScene): VersusSubject[] {
  const find = (text: string) => /ขาตั้ง/u.test(text) ? "stand" as const : motionSubject("product", text);
  const own = [scene.left, scene.right].map(side => find(side.text)), shared = find(scene.title);
  const left = own[0] ?? shared ?? (POINTS_BACK.test(scene.left.name) ? own[1] : undefined);
  const right = own[1] ?? shared ?? (POINTS_BACK.test(scene.right.name) ? own[0] : undefined);
  return left && right ? [left, right] : [];
}

/** Only a card with a drawing of its own can hold its words back while the clip's headline is up. */
export function pictureStandsAlone(scene: NumberScene): boolean {
  if (scene.kind === "versus") return versusSubjects(scene).length > 0;
  return scene.kind === "saving" || scene.kind === "value" && (!!scene.share || scene.art !== "wave");
}

/** What a card needs after the headline: its words come in, then the finished picture is read. */
const AFTER_HEADLINE_MS = 1_600;

/**
 * Until when a card keeps its words and its full size back, in ms of the card: the moment the
 * clip's headline is completely gone. 0 when it does not wait: there is no headline, no drawing to
 * look at meanwhile, or too little time after the headline. It then stays below it from the start.
 */
export function headlineHoldMs(scene: NumberScene, titleUntilMs: number | undefined, durationMs: number): number {
  return titleUntilMs && titleUntilMs > 0 && titleUntilMs <= durationMs - AFTER_HEADLINE_MS && pictureStandsAlone(scene)
    ? titleUntilMs : 0;
}

/**
 * When the heading of a card comes in while the clip's headline stands in its place: once that is
 * gone. Undefined when there would be no time left to read it, and it is left out.
 */
export function headingAfterMs(titleUntilMs: number | undefined, durationMs: number): number | undefined {
  return titleUntilMs && titleUntilMs > 0 && titleUntilMs <= durationMs - AFTER_HEADLINE_MS ? titleUntilMs : undefined;
}

/** Where a side says it is used. It is scenery behind the product, never a claim about it. */
export type VersusPlace = "desk" | "bag";
export function versusPlace(text: string): VersusPlace | undefined {
  const said = pictureWords(text).split(/ไม่|อย่า(?!ง)|ห้าม|แทนที่จะ|ยกเว้น|ไร้/u)[0];
  if (/โต๊ะ(?!จีน|แชร์|บอล|พูล|จอง)|ออฟฟิศ|สำนักงาน|ห้องทำงาน|\b(?:desk|office)\b/iu.test(said)) return "desk";
  if (/กระเป๋า(?!เงิน|สตางค์|ตัง|หนัก|รถ)|(?:สะพาย|ใส่|ใน)เป้|พก(?=พา|ง่าย|สะดวก|ติด|ไป|ใส่|ได้|\s|$)|เดินทาง|\b(?:bag|travel)\b/iu.test(said)) return "bag";
}
