"use client";

import { lazy, Suspense } from "react";
import ClassicUpdates from "@/components/updates/classic-updates";
import { useStudioLook } from "@/lib/use-studio-look";

/** Loaded for the new look only: the old look downloads none of its code. */
const NewsPage = lazy(() => import("@/components/updates/updates-page"));

/** Today's list of updates, or the same list in the new look. */
export default function UpdatesPage() {
  if (useStudioLook() !== "poster") return <ClassicUpdates />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><NewsPage /></Suspense>;
}
