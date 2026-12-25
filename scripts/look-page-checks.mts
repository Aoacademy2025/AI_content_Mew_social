/**
 * What the browser checks of the inner pages of the new look ask of every state: letters, targets, contrast,
 * nothing sideways, one main button. In: a page that shows the state. Out: a list of what is wrong, empty when all is well.
 */
import type { Page } from "puppeteer";

export function lookProblems(page: Page, root: string): Promise<string[]> {
  return page.evaluate((selector) => {
    const wrong: string[] = [];
    const say = (node: Element, what: string) => wrong.push(`${node.tagName.toLowerCase()}.${node.className} "${(node.textContent || node.getAttribute("aria-label") || "").trim().slice(0, 40)}": ${what}`);
    const box = document.querySelector(selector);
    if (!box) return [`no ${selector}`];
    if (document.documentElement.scrollWidth > innerWidth) wrong.push(`the page is ${document.documentElement.scrollWidth} wide on ${innerWidth}`);
    const numbers = (colour: string) => (colour.match(/[\d.]+/g) ?? []).map(Number);
    const light = ([r, g, b]: number[]) => {
      const [x, y, z] = [r, g, b].map((v) => v / 255).map((v) => (v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4));
      return .2126 * x + .7152 * y + .0722 * z;
    };
    /** The ground a word stands on: the nearest filled box, or the paper drawn behind one. */
    const ground = (from: Element): number[] => {
      for (let node: Element | null = from; node; node = node.parentElement) {
        for (const part of [null, "::before"] as const) {
          if (part && getComputedStyle(node, part).content === "none") continue;
          const colour = numbers(getComputedStyle(node, part).backgroundColor);
          if (part && getComputedStyle(node, part).position === "absolute" && parseInt(getComputedStyle(node, part).zIndex) >= 0) continue;
          if (colour.length && (colour[3] ?? 1) > .9) return colour;
        }
      }
      return [255, 255, 255];
    };
    const shown = (node: Element) => {
      const r = node.getBoundingClientRect();
      const s = getComputedStyle(node);
      return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.clipPath !== "inset(50%)" && !node.closest("[aria-hidden=true], .pk-tt");
    };
    const sizes = new Set<number>();
    for (const node of box.querySelectorAll<HTMLElement>("*")) {
      if (!shown(node)) continue;
      const style = getComputedStyle(node);
      const words = node.matches("input, textarea, select") || [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent?.trim());
      if (words) {
        const size = Math.round(parseFloat(style.fontSize) * 10) / 10;
        if (!node.closest(".pk-tag, .pk-go")) sizes.add(size);
        if (size < (node.closest(".pk-tag") ? 14 : 16)) say(node, `${size}px`);
        if (!node.closest(".pk-go, :disabled, [aria-disabled=true]")) {
          const [hi, lo] = [light(numbers(style.color)), light(ground(node))].sort((a, b) => b - a);
          const ratio = (hi + .05) / (lo + .05);
          if (ratio < 4.5) say(node, `contrast ${ratio.toFixed(2)} (${style.color} on ${ground(node)})`);
        }
        if (node.matches("h1, h2, h3") && parseFloat(style.lineHeight) / parseFloat(style.fontSize) < 1.34) say(node, `line-height ${style.lineHeight}`);
        if (style.color === "rgb(255, 61, 31)") say(node, "red text");
      }
      if (node.matches("button, a[href], select, textarea, input:not([type=radio], [type=checkbox])")) {
        const target = node.closest("label") ?? node;
        const r = target.getBoundingClientRect();
        if (r.width < 43.5 || r.height < 43.5) say(node, `target ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
        if (r.left < -.5 || r.right > innerWidth + .5) say(node, `cut off at ${r.left.toFixed(0)} to ${r.right.toFixed(0)}`);
        if (!(node.textContent?.trim() || node.getAttribute("aria-label") || node.getAttribute("aria-labelledby") || (node as HTMLInputElement).labels?.length)) say(node, "has no name");
      }
    }
    if (sizes.size > 5) wrong.push(`${sizes.size} text sizes: ${[...sizes].sort().join(", ")}`);
    if ([...box.querySelectorAll(".pk-go")].filter(shown).length > 1) wrong.push("more than one main button");
    return wrong;
  }, root);
}
