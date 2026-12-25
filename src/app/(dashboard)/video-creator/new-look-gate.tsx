"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useStudioLook } from "@/lib/use-studio-look";

/** The new look has one place to make a clip. `from` (start as that clip did) is the only thing Create reads from its address. */
function createAddress(search: string): string {
  const from = new URLSearchParams(search).get("from");
  return from ? `/dashboard?from=${encodeURIComponent(from)}` : "/dashboard";
}

/** The first editor for a person on the old look, Create for a person on the new one. */
export function NewLookGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const poster = useStudioLook() === "poster";
  useEffect(() => {
    if (poster) router.replace(createAddress(window.location.search));
  }, [poster, router]);
  return poster ? <div className="ve-no-padding pk pk-blank" /> : children;
}
