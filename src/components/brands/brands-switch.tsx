"use client";

import { lazy, Suspense } from "react";
import { BrandLibraryClient } from "@/app/(dashboard)/brands/_components/BrandLibraryClient";
import { BrandVisualLockedPreview, useLockedPreviewSeen, type LockedReason } from "@/app/(dashboard)/brands/_components/BrandVisualLockedPreview";
import { useStudioLook } from "@/lib/use-studio-look";

/** Loaded for the new look only: the old look downloads none of its code or pictures. */
const BrandsPage = lazy(() => import("./brands-page"));
const BrandsLocked = lazy(() => import("./brands-locked"));
const blank = <div className="ve-no-padding pk pk-blank" />;

/** Today's Brand Kit Studio, or แบรนด์ของฉัน for a person on the new look. */
export function Brands() {
  if (useStudioLook() !== "poster") return <BrandLibraryClient />;
  return <Suspense fallback={blank}><BrandsPage /></Suspense>;
}

/** The page while brands are closed for this account, in either look. That it was seen is counted once. */
export function BrandsClosed({ reason }: { reason: LockedReason }) {
  useLockedPreviewSeen(reason);
  if (useStudioLook() !== "poster") return <BrandVisualLockedPreview reason={reason} />;
  return <Suspense fallback={blank}><BrandsLocked reason={reason} /></Suspense>;
}
