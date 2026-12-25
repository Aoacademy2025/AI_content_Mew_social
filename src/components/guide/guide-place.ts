"use client";

import { createContext, useContext } from "react";
import type { DocCategory } from "@/app/(docs)/docs/_content/registry";

/** Where the guide stands (`/docs`, or its preview address) and what is in it. */
export interface GuidePlace {
  base: string;
  contents: DocCategory[];
}

const Place = createContext<GuidePlace>({ base: "/docs", contents: [] });
export const GuidePlaceProvider = Place.Provider;
export const useGuidePlace = () => useContext(Place);

/** The address of a heading inside its chapter. */
export function anchorOf(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}
