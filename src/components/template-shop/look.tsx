"use client";

/**
 * Which look draws a template page. The old page comes in as it is (`classic`), also when the server draws it, and the
 * new one is loaded for the new look only.
 */
import { lazy, Suspense, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { useStudioLook } from "@/lib/use-studio-look";
import type { MineItems, TeamItems } from "./items";
import type { TemplateOffer } from "@/lib/ai-template-contract";
import type { PublicTemplate } from "@/lib/ai-templates.server";

const ShopPage = lazy(() => import("./shop-page"));
const DetailPage = lazy(() => import("./detail-page"));
const MinePage = lazy(() => import("./mine-page"));
const MineDenied = lazy(() => import("./mine-page").then((module) => ({ default: module.MineDenied })));
const TeamPage = lazy(() => import("./team-page"));

/**
 * True once this visit has been counted. A page that comes from the server starts as the old page for a moment, and the
 * old page counts the visit by itself: the new one must not count it a second time.
 */
export type Counted = RefObject<boolean>;

function Look({ classic, children }: { classic: ReactNode; children: (countedRef: Counted) => ReactNode }) {
  const poster = useStudioLook() === "poster";
  const countedRef = useRef(false);
  // After the effects of the old page inside, before those of the new one.
  useEffect(() => { if (!poster) countedRef.current = true; }, [poster]);
  if (!poster) return classic;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}>{children(countedRef)}</Suspense>;
}

export function ShopLook({ items, initialFree, classic }: { items: PublicTemplate[]; initialFree: boolean; classic: ReactNode }) {
  return <Look classic={classic}>{(countedRef) => <ShopPage items={items} initialFree={initialFree} countedRef={countedRef} />}</Look>;
}

export function DetailLook({ item, offer, classic }: { item: PublicTemplate; offer: TemplateOffer | null; classic: ReactNode }) {
  return <Look classic={classic}>{(countedRef) => <DetailPage item={item} offer={offer} countedRef={countedRef} />}</Look>;
}

/** `items` null: this account may not open the page. */
export function MineLook({ items, classic }: { items: MineItems | null; classic: ReactNode }) {
  return <Look classic={classic}>{() => items ? <MinePage items={items} /> : <MineDenied />}</Look>;
}

export function TeamLook({ items, classic }: { items: TeamItems; classic: ReactNode }) {
  return <Look classic={classic}>{() => <TeamPage items={items} />}</Look>;
}
