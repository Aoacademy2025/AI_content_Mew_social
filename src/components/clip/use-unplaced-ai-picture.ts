"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { aiOrders, aiOrderTarget, aiOrderVersion, changeAiOrder, clipOf, watchAiOrders } from "@/lib/ai-picture-orders";
import type { ClipSession } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";

/** The stored choice is a video. Download the original image, by its job, only when asked. */
async function downloadImage(imageJobId: string) {
  const response = await fetch("/api/videos/broll-window/generate?imageJobId=" + encodeURIComponent(imageJobId));
  if (!response.ok) throw new Error();
  const blob = await response.blob();
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[blob.type];
  if (!ext || !blob.size) throw new Error();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "ai-image." + ext;
  try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1_000); }
}

type Clip = Pick<ClipSession, "status" | "projectId" | "accountId" | "baseJobId" | "windows">;
export function useUnplacedAiPicture({ status, projectId, accountId, baseJobId, windows }: Clip) {
  const version = useSyncExternalStore(watchAiOrders, aiOrderVersion, () => 0);
  const clip = clipOf(accountId, projectId);
  const order = useMemo(() => {
    if (status !== "ready" || !baseJobId || !accountId) return null;
    const layout = { jobId: baseJobId, windows };
    return aiOrders(clip).find((one) => one.made && !one.dismissed && aiOrderTarget(one, layout) === null);
  }, [accountId, baseJobId, clip, status, version, windows]);
  const [failed, setFailed] = useState("");
  if (!order?.made) return null;
  const { requestId, made } = order;
  return {
    words: "ภาพ AI ที่สั่งไว้ไม่มีช่วงให้วางแล้ว" + (failed === requestId ? " บันทึกภาพไม่สำเร็จ ลองอีกครั้ง" : ""),
    save: () => {
      setFailed("");
      void downloadImage(made.imageJobId).catch(() => setFailed(requestId));
    },
    dismiss: () => changeAiOrder(clip, requestId, { dismissed: true }),
  };
}
