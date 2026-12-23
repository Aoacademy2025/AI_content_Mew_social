import { Anuphan } from "next/font/google";

/** Reading face of the new look. Not preloaded: the file is fetched only when
 *  something on the page uses it, so the old look never downloads it. */
export const anuphan = Anuphan({
  subsets: ["thai", "latin"],
  variable: "--font-anuphan",
  display: "swap",
  preload: false,
});
