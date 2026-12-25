"use client";

/** The page of a person whose plan has no script writer, in the look they are on. */
import { lazy, Suspense } from "react";
import { HeroScriptLockedPreview } from "@/app/(dashboard)/hero-script/_components/HeroScriptLockedPreview";
import { useStudioLook } from "@/lib/use-studio-look";

/** Loaded for the new look only: the old look downloads none of its code. */
const PosterLocked = lazy(() => import("./locked-page"));

export function LockedSwitch(props: { entitlementSource: string; isTrial: boolean }) {
  if (useStudioLook() !== "poster") return <HeroScriptLockedPreview {...props} />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><PosterLocked {...props} /></Suspense>;
}
