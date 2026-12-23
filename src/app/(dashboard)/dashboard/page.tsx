"use client";

import { lazy, Suspense } from "react";
import ClassicDashboard from "@/components/dashboard/classic-dashboard";
import { useStudioLook } from "@/lib/use-studio-look";

/** Loaded for the new look only: the old look downloads none of its code or pictures. */
const CreatePage = lazy(() => import("@/components/create/create-page"));

/** Today's dashboard, or Create for a person on the new look. */
export default function DashboardPage() {
  if (useStudioLook() !== "poster") return <ClassicDashboard />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><CreatePage /></Suspense>;
}
