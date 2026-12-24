/** Types of clip-poses.js. */
import type { PrinterPose } from "@/components/create/printer-man-draw";

/** All in units of the stage: its size, the print on it with its margin, where the printer stands and how large he is. */
export type ClipStageSize = {
  sw: number; sh: number;
  px: number; py: number; pw: number; ph: number; pad: number;
  x: number; y: number; s: number;
};
export type ClipStageName = "wide" | "phone" | "low";
export const CLIP_STAGES: Record<ClipStageName, ClipStageSize>;

export type ClipPoseName = "yay" | "got" | "roll" | "oops";
/** What he does at this moment. The same moment always looks the same. */
export function clipPose(pose: ClipPoseName, seconds: number, stage: ClipStageName): PrinterPose;
