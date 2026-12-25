"use client";

import { KitIcon } from "@/components/create/kit";
import { useMedia } from "@/components/create/use-calm";
import type { useBrandStage } from "@/app/(dashboard)/brands/_components/BrandLiveStage";

/** The moving picture of a brand can be stopped, and has more scenes. */
export function StageTools({ stage }: { stage: ReturnType<typeof useBrandStage> }) {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  if (!stage.isMotion) return null;
  return (
    <div className="bw-tools">
      {!still && (
        <button type="button" className="pk-lk" onClick={() => stage.setPlaying(!stage.playing)}>
          <KitIcon name={stage.playing ? "stop" : "play"} />{stage.playing ? "หยุด" : "เล่น"}
        </button>
      )}
      {stage.themeTemplates.length > 1 && (
        <button type="button" className="pk-lk" aria-label={`ดูฉากถัดไป ฉาก ${stage.safeSceneIndex + 1} จาก ${stage.themeTemplates.length}`} onClick={stage.nextScene}>
          <KitIcon name="again" />ฉาก {stage.safeSceneIndex + 1}/{stage.themeTemplates.length}
        </button>
      )}
    </div>
  );
}
