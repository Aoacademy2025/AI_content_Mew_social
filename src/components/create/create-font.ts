import { Kanit, Mitr } from "next/font/google";

/** The headline and the main button of the new look. Not preloaded, as `poster-font.ts`: only these pages fetch them. */
const title = Mitr({ subsets: ["thai", "latin"], weight: "700", variable: "--font-pk-title", display: "swap", preload: false });
const cut = Kanit({ subsets: ["thai", "latin"], weight: "800", variable: "--font-pk-cut", display: "swap", preload: false });

export const createFonts = `${title.variable} ${cut.variable}`;
