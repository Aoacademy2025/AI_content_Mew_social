"use client";

/** The door to the new home page. All that the old page carries of it is this file: the rest is fetched only when the new page is drawn. */
import dynamic from "next/dynamic";

export const HomeDoor = dynamic(() => import("./home-page"));
