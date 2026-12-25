import type { Metadata } from "next";

/** Change this when an icon file changes: browsers keep an old tab icon until its address is a new one. */
const ICON_VERSION = "20260706-h";
const NEW_ICON_VERSION = "20261226-a";

/**
 * The icon in the browser's tab. The old look.
 * `favicon.ico` stands in `public`: in `src/app` Next puts it before every icon named here, the new ones too.
 * The first line is the one Next wrote for it.
 */
export const OLD_ICONS: Metadata["icons"] = {
  icon: [
    { url: "/favicon.ico?2c851bc20043001b", type: "image/x-icon", sizes: "64x64" },
    { url: `/icon.svg?v=${ICON_VERSION}`, type: "image/svg+xml" },
    { url: `/favicon.ico?v=${ICON_VERSION}`, sizes: "any" },
  ],
  apple: [{ url: `/apple-icon.png?v=${ICON_VERSION}`, sizes: "180x180", type: "image/png" }],
};

/** The new look. The files stand in `public/brand`: an icon file in `src/app` would be shown to everyone at once. */
export const NEW_ICONS: Metadata["icons"] = {
  icon: [
    { url: `/brand/icon.svg?v=${NEW_ICON_VERSION}`, type: "image/svg+xml" },
    { url: `/brand/favicon.ico?v=${NEW_ICON_VERSION}`, sizes: "any" },
  ],
  apple: [{ url: `/brand/apple-icon.png?v=${NEW_ICON_VERSION}`, sizes: "180x180", type: "image/png" }],
};
