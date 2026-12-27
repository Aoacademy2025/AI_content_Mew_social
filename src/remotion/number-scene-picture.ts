import type { NumberScene, VersusScene } from "../lib/motion-number-scene";
import { motionSubject } from "./MotionAction";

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
