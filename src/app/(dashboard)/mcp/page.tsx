"use client";

import { lazy, Suspense } from "react";
import ClassicConnect from "@/components/connect/classic-connect";
import { useStudioLook } from "@/lib/use-studio-look";

/** Only a person on the new look downloads it. */
const ConnectPage = lazy(() => import("@/components/connect/connect-page"));

export default function McpPage() {
  if (useStudioLook() !== "poster") return <ClassicConnect />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><ConnectPage /></Suspense>;
}
