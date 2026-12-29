"use client";

import { useMemo } from "react";
import type { BrollRegionPreference } from "@/lib/broll-preferences";
import type { TreatmentPresetId } from "@/lib/brand-treatment-catalog";
import type { ProjectStylePack } from "./project-style-pack";

export type SearchCandidate = {
  id: string; provider: "pexels" | "pixabay"; thumb: string; videoUrl: string; duration: number; title: string;
};

type Search = { brollRegionPreference?: BrollRegionPreference; stockMood?: ProjectStylePack["stockMood"] };
type Generation = {
  requestId: string; videoJobId: string; sceneIndex: number; durationSec: number;
  treatment?: TreatmentPresetId; prompt?: string;
};

export function pictureFileError(file: File, compact = false) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const image = ["jpg", "jpeg", "png", "webp"].includes(ext);
  if (!image && !["mp4", "mov", "webm"].includes(ext)) return "รองรับเฉพาะรูป (jpg/png/webp) หรือวิดีโอ (mp4/mov/webm)";
  if (file.size <= (image ? 20 : 200) * 1024 * 1024) return null;
  if (compact) return "รูปไม่เกิน 20 MB วิดีโอไม่เกิน 200 MB";
  return image ? "รูปใหญ่เกิน 20 MB" : "วิดีโอใหญ่เกิน 200 MB";
}

// Keep HTTP errors distinct from a lost response. The caller owns the pending
// order and must know which replies allow it to retire the request id.
async function post(path: string, data: object, signal?: AbortSignal) {
  const body = data instanceof FormData ? { body: data }
    : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
  const response = await fetch(path, { method: "POST", ...body, signal });
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => null) };
}

export function useBrollWindowTools({ brollRegionPreference, stockMood }: Search) {
  return useMemo(() => ({
    search: (keyword: string, signal?: AbortSignal) => post("/api/videos/broll-window/search", {
      keyword, brollRegionPreference, ...(stockMood !== undefined && { stockMood }),
    }, signal),
    select: ({ videoUrl, provider }: SearchCandidate, keyword: string) =>
      post("/api/videos/broll-window/select", { videoUrl, provider, keyword }),
    upload(file: File) {
      const form = new FormData();
      form.append("file", file);
      return post("/api/videos/broll-window/upload", form);
    },
    fetch: (path: "/api/videos/broll-window/generate", { prompt, treatment, ...order }: Generation) =>
      post(path, { ...order, ...(treatment && { treatment }), ...(prompt?.trim() && { prompt: prompt.trim() }) }),
  }), [brollRegionPreference, stockMood]);
}
