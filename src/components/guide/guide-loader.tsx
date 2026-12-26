"use client";

import dynamic from "next/dynamic";

/** Loaded for the new look only: the old guide downloads none of its code, styles or pictures. */
export const GuideFrame = dynamic(() => import("./guide-frame").then((page) => page.GuideFrame));
export const GuideHome = dynamic(() => import("./guide-home").then((page) => page.GuideHome));
export const GuideChapter = dynamic(() => import("./guide-chapter").then((page) => page.GuideChapter));
