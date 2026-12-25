"use client";

import { lazy, Suspense } from "react";
import ClassicVideos from "@/components/clips/classic-videos";
import { useStudioLook } from "@/lib/use-studio-look";

/** Loaded for the new look only: the old look downloads none of its code or pictures. */
const ClipsPage = lazy(() => import("@/components/clips/clips-page"));

/** Today's gallery, or คลิปของฉัน for a person on the new look. */
export default function VideosPage() {
  if (useStudioLook() !== "poster") return <ClassicVideos />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><ClipsPage /></Suspense>;
}
