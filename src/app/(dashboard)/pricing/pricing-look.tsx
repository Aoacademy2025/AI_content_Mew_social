"use client";

import { lazy, Suspense, type ReactNode } from "react";
import { usePricing, type PricingProps } from "@/components/prices/use-pricing";
import { useStudioLook } from "@/lib/use-studio-look";
import { PricingClient } from "./pricing-client";

/** Loaded for the new look only: the old look downloads none of its code or pictures. */
const PricingPoster = lazy(() => import("@/components/prices/pricing-page"));

/** Today's prices, or the cinema for a person on the new look. `heading` is in the first HTML (LCP). */
export function PricingLook({ heading, ...props }: PricingProps & { heading: ReactNode }) {
  const poster = useStudioLook() === "poster";
  const pricing = usePricing(props, { toasts: !poster });
  if (poster) return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><PricingPoster pricing={pricing} /></Suspense>;
  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="relative z-10">
        {heading}
        <PricingClient pricing={pricing} />
      </div>
    </div>
  );
}
