import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { getSubtitleMotion, subtitleMotionStyle } from "../src/lib/subtitle-motion";
import {
  computeBurnRenderPlan, computeOverlayFrameSchedule, evalSubtitleTransformAt, isSyntheticSubtitleEffect,
} from "../src/lib/render/burn-overlay-compositor";
import { renderSubtitle } from "../src/remotion/renderSubtitle";
import type { SubtitleStylePreset, SubtitleTextEffect } from "../src/remotion/types";

const text = "จุดเริ่มต้นที่ต่างกัน";
const effects = ["pop", "bounce", "quick", "slide", "fade", "flip", "highlight", "karaoke", "typewriter", "glow-pulse"] as const;
for (const textEffect of effects) {
  for (const fps of [24, 30, 60]) {
    const durationInFrames = 2 * fps;
    const dims = { fps, durationInFrames, width: 1080, height: 1920 };
    const keywordPopups = [{
      start: 0, end: durationInFrames, text, tag: "body" as const, size: 80, color: "#fff", isHighlight: false,
    }];
    const cfg = { videoUrl: "test.mp4", subtitleTextEffect: textEffect, keywordPopups, durationInFrames };
    const schedule = computeOverlayFrameSchedule(cfg, dims);
    const plan = computeBurnRenderPlan(cfg, dims);
    const synthetic = isSyntheticSubtitleEffect(textEffect);
    assert.equal(plan.stats.syntheticCardCount, synthetic ? 1 : 0);
    if (synthetic) assert.equal(plan.uniqueChromiumFrames.length, 1);

    for (let localFrame = 0; localFrame < durationInFrames; localFrame++) {
      const params = { textEffect, localFrame, captionDurFrames: durationInFrames, fps };
      const motion = getSubtitleMotion(params);
      const preview = subtitleMotionStyle(params, 0.25);
      assert.equal(preview.opacity, motion.opacity);
      assert.ok(motion.opacity > 0 && motion.opacity <= 1 && motion.scale >= 0.8 && motion.scale <= 1.06);
      assert.equal(getSubtitleMotion({ ...params, contiguousPrev: true, contiguousNext: true }).opacity, 1);
      assert.deepEqual(getSubtitleMotion({ ...params, localFrame: schedule.leaderFrames[localFrame] }), motion,
        `${textEffect} at ${fps}fps reuses only identical frames`);
      if (isSyntheticSubtitleEffect(textEffect)) {
        const tf = evalSubtitleTransformAt({ ...params, textEffect });
        assert.deepEqual(tf, { scale: motion.scale, translateY: motion.translateY, opacity: motion.opacity });
        assert.equal(preview.transform, `translateY(${tf.translateY / 4}px) scale(${tf.scale})`);
        const action = plan.actions[localFrame];
        if (action.kind === "synthetic_anim") {
          assert.ok(Math.abs(action.scale - tf.scale) <= 0.0001 && Math.abs(action.translateY - tf.translateY) <= 0.026);
          assert.ok(Math.abs(action.opacity - tf.opacity) <= 0.00051);
        } else {
          assert.equal(action.kind, "synthetic_resting");
          assert.ok(Math.abs(tf.scale - 1) < 0.002 && Math.abs(tf.translateY) < 0.15 && tf.opacity >= 0.999);
        }
      }
    }
    for (const captionDurFrames of [1, 2, 4, 8, 12]) {
      const mid = getSubtitleMotion({ textEffect, fps, localFrame: Math.floor(captionDurFrames / 2), captionDurFrames });
      assert.deepEqual(mid, { scale: 1, translateY: 0, opacity: 1, rotateX: 0 });
    }
  }
}

function markup(preset: SubtitleStylePreset, textEffect: SubtitleTextEffect = "pop", frame = 0, size = 80) {
  return renderToStaticMarkup(renderSubtitle(text, "#FFFFFF", size, false, preset, "Kanit", 900, frame, 60,
    textEffect, "#FFE500", { lineBudgetSize: 80 }));
}
for (const preset of ["glow", "neon-blue", "neon-green", "neon-red", "pastel", "bold-shadow", "retro", "beast", "hormozi"] as const) {
  const full = markup(preset);
  assert.match(full, /text-stroke:[0-9.]+em #[0-9a-f]+;paint-order:stroke fill/);
  assert.match(full, /font-weight:600/);
  assert.equal(full.replace("80px", "20px"), markup(preset, "pop", 0, 20));
}
for (const effect of ["highlight", "karaoke", "typewriter", "glow-pulse"] as const) {
  assert.match(markup("box-white", effect), /background:#FFFFFF/);
  assert.match(markup("karaoke-box", effect), /background:rgba/);
}
const tour = renderToStaticMarkup(renderSubtitle("เดินชมย่านเก่า", "#111827", 62, false, "box-white", "Kanit", 900, 10, 60, "quick", "#075985"));
assert.match(tour, /background:#FFFFFF/);
assert.match(tour, /border-radius:1em/);
assert.match(tour, /color:#111827/);
assert.match(tour, /font-family:Kanit/);
assert.match(markup("box-white", "highlight"), /border-radius:0.19em/, "keep existing white explanation cards");
assert.match(markup("box-rounded", "quick"), /border-radius:0.34em/, "keep other quick-cut styles");
for (const frame of [0, 30, 59]) {
  const highlighted = markup("stroke", "highlight", frame);
  assert.match(highlighted, /data-active-word="true"/);
  assert.doesNotMatch(highlighted, /padding|font-weight:700/);
}
assert.equal(markup("stroke", "typewriter", 45), markup("stroke", "typewriter", -1));
console.log("PASS subtitle edges, Thai marks, word emphasis, motion and frame reuse at 24/30/60 fps");
