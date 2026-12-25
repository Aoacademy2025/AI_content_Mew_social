"use client";

import type { ReactNode } from "react";
import { usePricing, type PricingProps } from "@/components/prices/use-pricing";
import { useStudioLook } from "@/lib/use-studio-look";
import { PricingClient } from "./pricing-client";

/** Today's prices, or the cinema for a person on the new look. `heading` is in the first HTML (LCP). */
export function PricingLook({ heading, ...props }: PricingProps & { heading: ReactNode }) {
  const poster = useStudioLook() === "poster";
  const pricing = usePricing(props, { toasts: !poster });
  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="relative z-10">
        {heading}
        <PricingClient pricing={pricing} />
      </div>
    </div>
  );
}
