"use client";

import { lazy, Suspense } from "react";
import ClassicSettings from "@/components/settings/classic-settings";
import { useStudioLook } from "@/lib/use-studio-look";

/** Loaded for the new look only: the old look downloads none of its code. */
const NewSettings = lazy(() => import("@/components/settings/settings-page"));

/** Today's settings, or the cream page for a person on the new look. */
export default function SettingsPage() {
  if (useStudioLook() !== "poster") return <ClassicSettings />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><NewSettings /></Suspense>;
}
