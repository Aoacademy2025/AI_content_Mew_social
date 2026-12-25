"use client";

import dynamic from "next/dynamic";

/** Loaded for the new look only: the old pages download none of its code, styles or pictures. */
export const DoorPage = dynamic(() => import("./door-page").then((page) => page.DoorPage));
