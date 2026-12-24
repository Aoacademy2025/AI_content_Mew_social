/**
 * What must be right on the edit page (`edit-page.tsx`), measured with the harness: for `verify-clip-edit-browser.mts`
 * (made-up parts, every state) and `verify-clip-edit-flow.mts` (the real parts on the real routes).
 */
import type { Page } from "puppeteer";
import { contrast, firstScreen, focusOrder, land, lettering, sidewaysScroll, targets } from "./clip-browser-harness.mts";

/** On a phone this page lies over the menu: its first screen is the whole window. */
export const overTheMenu = (page: Page) => page.evaluate(() => {
  const { room } = window.__look;
  window.__look.room = () => getComputedStyle(document.querySelector("[data-clip-page]")!).position === "fixed" ? { top: 0, floor: window.innerHeight } : room();
});
export const seen = (page: Page, selector: string) => page.evaluate((what) => window.__look.within(what).length, selector);
/** Stands wholly inside the window, and nothing lies over its middle. */
export const inView = (page: Page, selector: string) => page.evaluate((what) => {
  const node = document.querySelector(what);
  if (!node) return `${what} is not there`;
  const box = node.getBoundingClientRect();
  const floor = Math.min(window.innerHeight, window.visualViewport!.height);
  if (box.top < -1 || box.bottom > floor + 1 || !box.height) return `${what} stands from ${Math.round(box.top)} to ${Math.round(box.bottom)} of ${floor}`;
  const over = window.__look.over(node);
  return over ? `${what} is covered by ${over}` : "";
}, selector);
/**
 * Lines behind the edge of a list or under "เสร็จแล้ว": the harness takes what is painted in their place for their words.
 * Their contrast is read in the states and sizes where they stand free.
 */
const AWAY = "[data-away]";
const markAway = (page: Page) => page.evaluate(() => {
  const under = document.querySelector(".ed-done")?.getBoundingClientRect().top ?? Infinity;
  for (const box of document.querySelectorAll(".ed-col, .ed-sheet, .ed-panel, .ed-tools")) {
    const { top, bottom } = box.getBoundingClientRect();
    const floor = box.matches(".ed-panel") ? Math.min(bottom, under) : bottom;
    for (const part of box.querySelectorAll("[data-row], button, p")) {
      const stands = part.getBoundingClientRect();
      if (stands.top < top - 1 || stands.bottom > floor + 1) part.setAttribute("data-away", "");
    }
  }
});
/**
 * On a phone "อีก n ประโยค" and the lines that are not whole go away and come back only when the list stands still. The
 * harness winds and looks at once. So everything else is measured without that word, and with every line.
 */
export async function withoutMore<Found>(page: Page, measures: () => Promise<Found>): Promise<Found> {
  const away = await page.addStyleTag({ content: ".ed-more { display: none !important } .ed-row[data-cut] { opacity: 1 !important; pointer-events: auto !important }" });
  await markAway(page);
  const found = await measures();
  await page.evaluate(() => { for (const part of document.querySelectorAll("[data-away]")) part.removeAttribute("data-away"); });
  await away.evaluate((style) => (style as HTMLElement).remove());
  return found;
}
/** `main`: the one main button is there, or it is not. `skip`: the words over the film are the clip's own. */
type Edit = { main: boolean; skip: string; mayScroll?: string };
/** What must be right in every state and size. */
export const places = async (page: Page, { main, skip, mayScroll }: Edit) => ({
  first: await firstScreen(page, main),
  sideways: await sidewaysScroll(page, mayScroll),
  targets: await targets(page, skip),
  lettering: await lettering(page, skip),
});
export const wrong = (found: Record<string, string[]>) => Object.fromEntries(Object.entries(found).filter(([, problems]) => problems.length));
/** All that `measure` of the harness looks at, and that word by itself. */
export async function whole(page: Page, edit: Edit) {
  const { skip } = edit;
  await land(page);
  const more: string[] = [];
  if (await seen(page, ".ed-more")) {
    more.push(...await contrast(page, ".ed-stage > :not(.ed-box), .ed-box > :not(.ed-more)"), await inView(page, ".ed-more"));
    const box = await (await page.$(".ed-more"))!.boundingBox();
    if (!box || box.height < 44 || box.width < 44) more.push(".ed-more is too small");
  }
  const found = await withoutMore(page, async () => ({
    more: more.filter(Boolean),
    ...await places(page, edit),
    contrast: await contrast(page, `${skip}, ${AWAY}`),
    focus: (await focusOrder(page, skip)).problems,
  }));
  return wrong(found);
}
