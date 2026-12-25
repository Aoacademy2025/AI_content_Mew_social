"use client";

import { lazy, Suspense, type ComponentProps } from "react";
import { useStudioLook } from "@/lib/use-studio-look";
import { QuoteConfirmation } from "./quote-confirmation";

/** Only a person on the new look downloads it. */
const QuotePage = lazy(() => import("@/components/connect/quote-page"));

export function QuoteGate(review: ComponentProps<typeof QuoteConfirmation>) {
  if (useStudioLook() !== "poster") return <QuoteConfirmation {...review} />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><QuotePage {...review} /></Suspense>;
}
