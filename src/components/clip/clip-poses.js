/**
 * How the printer stands beside the finished clip: he holds the print and waves (`yay`), thumb up with the rolled print
 * under his arm (`got`), rolls it up while something is on its way (`roll`), scratches his head (`oops`).
 * Copied out of the approved design's script (art/w-done.js, set 1b), not written by hand: the only changes are that the
 * places come in as arguments and that everything he does not do is said in one go. Types are in clip-poses.d.ts.
 */

/** Places and sizes in units of the stage. `low`: a short phone while the headline stands over him. */
export const CLIP_STAGES = {
  wide: { sw: 752, sh: 836, px: 12, py: 16, pw: 420, ph: 800, pad: 12, x: 400, y: 276, s: .88 },
  phone: { sw: 780, sh: 752, px: 338, py: 12, pw: 424, ph: 738, pad: 10, x: 30, y: 286, s: .8 },
  low: { sw: 928, sh: 752, px: 488, py: 12, pw: 424, ph: 738, pad: 10, x: 52, y: 222, s: .98 },
};

/** The print leans by this much. */
const LEAN = -1.2 * Math.PI / 180;
const CALM = { k1: 0, k2: 0, j1: "", pole: 0, tube: 0, roll: 0, mug: 0, pen: 1, sweat: 0, brow: 0, bt: 0, fx: 0, fy: 0, mouth: "big" };

const POSES = {
  yay(t, { G, q, edge, phone }) {
    const w = Math.sin(t * 5.2), b = Math.abs(Math.sin(t * 2.6)), wink = t % 7 > 5.4;
    if (!phone) {
      const h = q(322 + w * 6, 82 - Math.abs(w) * 5);
      return { k1: 1, k2: 1, eye: wink ? "wink" : "happy", hr: -4 + w * 1.6, fx: -5, fy: 0, by: -b * 5, tash: w * 3, h1: ["hold", ...edge(476), -2], b1: [-14, 122], h2: ["open", h[0], h[1], 4 + w * 12, -1], b2: [50, 62] };
    }
    const h = q(33 - w * 6, 244 - Math.abs(w) * 5);
    return { k1: 1, k2: 1, eye: wink ? "wink" : "happy", hr: 4 + w * 1.6, fx: 5, fy: 0, by: -b * 5, tash: w * 3, h2: ["hold", ...edge(G.y + 196 * G.s, true), 2, -1], b2: [12, 122], h1: ["open", h[0], h[1], -14 + w * 13], b1: [-34, 62] };
  },
  roll(t, { G, q }) {
    const a = Math.sin(t * 3.4), r = -10 + a * 4, C2 = [200, 474 + a * 3], c = q(...C2), R = r * Math.PI / 180;
    const e = (k) => [c[0] + Math.cos(R) * k * G.s, c[1] + Math.sin(R) * k * G.s], l = e(-92), n = e(92);
    return { pen: 0, eye: "open", mouth: "small", hr: -5 + a * 2, fx: -3, fy: 9, by: a * 1.6, tash: a * 2, roll: [C2[0], C2[1], r], h1: ["grip", l[0], l[1], 80 + a * 22], h2: ["grip", n[0], n[1], 80 - a * 22], b1: [-60, 50], b2: [60, 50] };
  },
  got(t, { q, phone }) {
    const a = Math.sin(t * 2.4), b = Math.abs(Math.sin(t * 2.4)), h = phone ? q(372, 352 - b * 8) : q(338, 300 - b * 9);
    return { eye: "wink", mouth: "big", hr: -4 + a * 2, by: -b * 4, tash: a * 3, roll: [116, 470, -70], j1: "26 99", h1: ["grip", ...q(124, 484), 24], b1: [-64, 34], h2: ["up", h[0], h[1], 8 + a * 5], b2: [30, 86] };
  },
  oops(t, { q }) {
    const b = Math.sin(t * 3.2), h = q(322 + b * 5, 118 + b * 3), g = q(118, 520);
    return { k2: 1, eye: "open", mouth: "awk", sweat: 1, brow: 5, bt: 14, hr: 7, fx: -6, fy: 2, by: b, h1: ["grip", g[0], g[1], 62], b1: [-74, 30], h2: ["scratch", h[0], h[1], -24], b2: [60, 50] };
  },
};

export function clipPose(pose, seconds, stage) {
  const G = CLIP_STAGES[stage];
  const q = (x, y) => [G.x + x * G.s, G.y + y * G.s];
  /** The edge of the leaning print at a height. */
  const edge = (y, left) => [G.px + (left ? 0 : G.pw) - (y - G.py - G.ph / 2) * Math.sin(LEAN), y];
  return { ...CALM, ...POSES[pose](seconds, { G, q, edge, phone: stage !== "wide" }) };
}
