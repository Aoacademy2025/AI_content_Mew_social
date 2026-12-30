/**
 * What a person does on the whole detailed editor, on a computer or a phone: presses, types, drags, by the mouse or a
 * finger, at the place where the thing is drawn. For `verify-timeline-inventory.mts` and `verify-timeline-flow.mts`.
 */
import assert from "node:assert/strict";
import type { ElementHandle, KeyInput, Page } from "puppeteer";
import { land } from "./clip-browser-harness.mts";

export const COMPUTER = [1440, 900] as const;
export const PHONE = [390, 844] as const;
export type Tool = "style" | "picture" | "subtitle" | "headline" | "logo" | "music";
const PATIENCE = 6_000;

/** One selector, or the words on it: its name first, then what it begins with. */
export function hands(page: Page) {
  const phone = page.viewport()!.width < 1024;
  async function find(what: string, place = 0): Promise<ElementHandle<HTMLElement>> {
    const found = await page.waitForFunction((wanted, at) => {
      const isSelector = /^[.[#]|^(input|select|textarea|video)\b/.test(wanted);
      const shown = [...document.querySelectorAll<HTMLElement>(isSelector ? wanted : "button, a, [role=switch], label, summary")]
        .filter((one) => one.checkVisibility({ visibilityProperty: true }) && !one.closest("[inert]"));
      if (isSelector) return shown[at];
      // Labels are drawn with word joiners between their letters.
      const words = (one: HTMLElement) => one.innerText.replace(/[\u2060\u200b]/g, "").replace(/\s+/g, " ").trim();
      const named = shown.filter((one) => one.getAttribute("aria-label") === wanted || words(one) === wanted);
      return (named.length ? named : shown.filter((one) => words(one).startsWith(wanted)))[at];
    }, { timeout: PATIENCE }, what, place).catch(() => { throw new Error(`nobody can see "${what}"${place ? ` (${place})` : ""}`); });
    return found.asElement() as ElementHandle<HTMLElement>;
  }
  const there = (what: string) => page.evaluate((wanted) => [...document.querySelectorAll(wanted)].some((one) => one.checkVisibility()), what);
  /** Presses it where it is drawn. What lies over it would get the press, as on a screen. */
  async function tap(what: string, place = 0) {
    const one = await find(what, place);
    assert.notEqual(await one.evaluate((it) => it.getAttribute("aria-disabled") ?? String((it as HTMLButtonElement).disabled ?? false)), "true", `"${what}" can be pressed`);
    await one.evaluate((it) => it.scrollIntoView({ block: "center", inline: "center" }));
    await land(page);
    const over = await one.evaluate((it) => {
      const { x, y, width, height } = it.getBoundingClientRect();
      const top = document.elementFromPoint(x + width / 2, y + height / 2);
      return top && (it.contains(top) || top.contains(it)) ? null : top?.outerHTML.slice(0, 160) ?? "nothing";
    });
    assert.equal(over, null, `nothing lies over "${what}"`);
    await one.click();
    // Some presses load another page: then nothing is left here to wait for.
    await land(page).catch((error: Error) => { if (!/context was destroyed|navigation/i.test(error.message)) throw error; });
  }
  async function type(what: string, words: string) {
    await (await find(what)).evaluate((it) => {
      it.scrollIntoView({ block: "center" });
      it.focus();
      // Headless Chromium on macOS does not select the field with Control+A.
      (it as HTMLInputElement | HTMLTextAreaElement).select();
    });
    await page.keyboard.type(words);
    await land(page);
  }
  /** Keys at a control: a slider goes to its end and back by steps, as with a keyboard. */
  async function keys(what: string | null, ...names: KeyInput[]) {
    if (what) await (await find(what)).focus();
    for (const name of names) await page.keyboard.press(name);
    await land(page);
  }
  const pick = async (what: string, value: string) => { await (await find(what)).select(value); await land(page); };
  /** From the middle of one thing, or so far down in it, by steps, with the button held. */
  async function drag(what: string, byX: number, byY: number, down = 0.5) {
    const one = await find(what);
    await one.evaluate((it) => it.scrollIntoView({ block: "nearest", inline: "nearest" }));
    await land(page);
    const { x, y, width, height } = (await one.boundingBox())!;
    const from = [x + width / 2, y + height * down] as const;
    await page.mouse.move(...from);
    await page.mouse.down();
    for (let step = 1; step <= 5; step += 1) await page.mouse.move(from[0] + byX * step / 5, from[1] + byY * step / 5);
    await page.mouse.up();
    await land(page);
  }
  async function file(what: string, ...paths: string[]) {
    await (await page.$(what) as ElementHandle<HTMLInputElement>).uploadFile(...paths);
    await land(page);
  }

  /** The field inside the label with these words, as a selector. */
  const field = (label: string) => page.evaluate((words) => {
    const of = [...document.querySelectorAll<HTMLElement>("label")].find((one) => one.checkVisibility() && one.innerText.trim().startsWith(words));
    const it = of?.querySelector("input, select, textarea");
    if (!it) throw new Error("no field " + words);
    it.setAttribute("data-hand", words);
    return `[data-hand="${words}"]`;
  }, label);

  const control = (id: string) => tap(`[data-te-control="${id}"]`);
  const command = (id: string) => tap(phone ? `[data-phone-command="${id}"]` : `[data-te-command="${id}"]`);
  const closeTool = async () => { if (phone && await there(".te-ph-panel-done")) await tap(".te-ph-panel-done"); };
  async function tool(name: Tool, more = false) {
    await closeTool();
    await tap(phone ? `[data-phone-tab=${name}]` : `[data-te-tab=${name}]`);
    if (more && !await page.evaluate(() => document.querySelector(".te-more-by")?.getAttribute("aria-expanded") === "true")) await tap(".te-more-by");
  }
  const seek = async (ms: number) => { await page.evaluate((to) => window.model.transport.seek(to), ms); await land(page); };
  /** A card of the timeline. On a phone the film is wound there first, as only a few seconds of it are drawn. */
  async function card(id: string) {
    await closeTool();
    const card = `.tr-card[data-card-id="${id}"]`;
    if (!await there(card)) await seek(await page.evaluate((wanted) => Object.values(window.model.rows).flatMap((row) => row?.cards ?? []).find((one) => one.id === wanted)!.startMs + 300, id));
    await tap(card);
  }
  async function menu(words: string) {
    await closeTool();
    await tap(".te-mo");
    await tap(words);
  }
  return { page, phone, find, there, tap, type, keys, pick, field, drag, file, control, command, closeTool, tool, card, menu, seek };
}
export type Hands = ReturnType<typeof hands>;
