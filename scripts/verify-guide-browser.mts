/**
 * The guide (`/docs`) in the new look, in a real browser: the real frame, first page and chapters, put together as the
 * pages of the app do it. Nothing the old guide says or links to is lost, the search, the contents, the preview
 * address, and every page in every size.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Page } from "puppeteer";
import sharp from "sharp";
import { contrast, focusOrder, land, lettering, openHarness, PATIENCE_MS, shoot, sidewaysScroll, targets } from "./clip-browser-harness.mts";

const SIZES = [[1440, 900], [1366, 600], [820, 1100], [390, 844], [360, 640]] as const;

const { open, check, finish } = await openHarness({
  view: `
    import { usePathname } from "next/navigation";
    import { docs, docsByCategory } from "./src/app/(docs)/docs/_content/registry";
    import { OldDocsLayout } from "./src/app/(docs)/docs/_components/old-docs-layout";
    import { OldDocsHome } from "./src/app/(docs)/docs/_components/old-docs-home";
    import { GuideFrame } from "./src/components/guide/guide-frame";
    import { GuideHome } from "./src/components/guide/guide-home";
    import { GuideChapter } from "./src/components/guide/guide-chapter";
    import { PICTURE_SIZES } from "./src/components/guide/parts";
    window.__pictures = PICTURE_SIZES;
    window.__slugs = docs.map((doc) => doc.meta.slug);
    const given = window.__given.over.props;
    if (!sessionStorage.getItem("came")) { sessionStorage.setItem("came", "1"); history.replaceState(null, "", given.path); }
    const View = () => {
      const path = usePathname();
      const base = path.startsWith("/preview/") ? "/preview/docs" : "/docs";
      const at = docs.findIndex((doc) => path === base + "/" + doc.meta.slug);
      if (path !== base && at < 0) return <p>another page</p>;
      const Words = at < 0 ? null : docs[at].Component;
      if (given.old) return <OldDocsLayout>{Words ? <article><p>{docs[at].meta.category}</p><h1>{docs[at].meta.title}</h1><p>{docs[at].meta.summary}</p><Words /></article> : <OldDocsHome />}</OldDocsLayout>;
      return (
        <GuideFrame base={base} contents={docsByCategory}>
          {Words ? <GuideChapter key={path} meta={docs[at].meta} prev={docs[at - 1]?.meta ?? null} next={docs[at + 1]?.meta ?? null}><Words /></GuideChapter> : <GuideHome />}
        </GuideFrame>
      );
    };`,
});

type Shown = { words: Record<string, number>; headings: string[]; links: string[]; pictures: string[] };
const KEYS = { body: { managed: true } };
const visit = (path: string, options: { old?: boolean; size?: readonly [number, number]; managed?: boolean; moving?: boolean } = {}) => open("ready", {
  props: { path, old: options.old ?? false },
  size: options.size,
  moving: options.moving,
  answer: (request) => request.path === "/api/user/api-keys/status" ? (options.managed === false ? { body: {} } : KEYS) : null,
});
const at = (page: Page) => page.evaluate(() => location.pathname);
const arrive = (page: Page, path: string) => page.waitForFunction((to) => location.pathname === to, { timeout: PATIENCE_MS }, path);
const slugs = await (async () => {
  const opened = await visit("/docs");
  const found = await opened.page.evaluate(() => (window as unknown as { __slugs: string[] }).__slugs);
  await opened.close();
  return found;
})();
assert.equal(slugs.length, 12, "the chapters");

/** What a page says, without the bar, the contents and the way to the next chapter, which each look draws in its own way. */
const shown = (page: Page): Promise<Shown> => page.evaluate(() => {
  const root = document.querySelector("main")!;
  const mine = (node: Node) => !(node.nodeType === 1 ? node as Element : node.parentElement!).closest(".gd-side, .gd-turn, .gd-find, [aria-hidden=true], script, style");
  const words: Record<string, number> = {};
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const said = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    // A bare number is drawn by the list itself in the new look.
    if (said && !/^\d+$/.test(said) && mine(node)) words[said] = (words[said] ?? 0) + 1;
  }
  const all = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)].filter(mine);
  return {
    words,
    headings: all("h1, h2, h3").map((node) => `${node.tagName} ${(node.querySelector(".sr-only") ?? node).textContent!.replace(/\s+/g, " ").trim()}`),
    links: [...new Set(all("a[href]").map((node) => node.getAttribute("href")!))].sort(),
    pictures: all("img, video").map((node) => `${node.getAttribute("src") ?? node.getAttribute("poster")} ${node.getAttribute("alt") ?? ""}`),
  };
});

check("nothing the old guide says, shows or links to is lost", async () => {
  for (const managed of [true, false]) for (const path of ["/docs", ...slugs.map((slug) => `/docs/${slug}`)]) {
    const [before, after] = [await visit(path, { old: true, managed }), await visit(path, { managed })];
    const [old, now] = [await shown(before.page), await shown(after.page)];
    const lost = Object.entries(old.words).filter(([said, times]) => (now.words[said] ?? 0) < times).map(([said]) => said);
    assert.deepEqual(lost, [], `${path}: words that are gone`);
    assert.deepEqual(Object.keys(now.words).filter((said) => !(said in old.words)), [], `${path}: words that are new`);
    assert.deepEqual(now.headings, old.headings, `${path}: the headings`);
    assert.deepEqual(now.links, old.links, `${path}: the links`);
    assert.deepEqual(now.pictures.filter((one) => !one.includes("/create/")), old.pictures, `${path}: the pictures`);
    assert.deepEqual(after.requests, before.requests, `${path}: what is asked of the server`);
    if (path !== "/docs" && managed) assert.ok(Object.keys(old.words).length > 20, `${path}: the chapter was there to be compared`);
    await before.close();
    await after.close();
  }
});

check("the pictures have their real size, so nothing jumps while they load", async () => {
  const opened = await visit("/docs");
  const sizes = await opened.page.evaluate(() => (window as unknown as { __pictures: Record<string, [number, number]> }).__pictures);
  for (const [src, size] of Object.entries(sizes)) {
    const { width, height } = await sharp(readFileSync(`public${src}`)).metadata();
    assert.deepEqual(size, [width, height], src);
  }
  for (const slug of slugs) {
    await opened.page.evaluate((to) => (window as unknown as { __go: (to: string) => void }).__go(to), `/docs/${slug}`);
    await land(opened.page);
    assert.deepEqual(await opened.page.$$eval(".gd-shot img:not([width])", (all) => all.map((one) => one.getAttribute("src"))), [], `${slug}: pictures without a size`);
  }
  await opened.close();
});

check("first clip: Create, My clips and both screenshots follow the device", async () => {
  const { page, close } = await visit("/docs/getting-started");
  for (const href of ["/dashboard", "/videos", "/video-editor"]) {
    assert.ok(await page.$(`.gd-body a[href="${href}"]`), `a working route to ${href}`);
  }
  const copy = await page.$eval(".gd-body", (body) => body.textContent ?? "");
  for (const action of ["เปลี่ยนเสียง", "สร้างคลิป", "คลิปของฉัน", "แก้คลิป", "ดาวน์โหลดคลิป"]) assert.ok(copy.includes(action), action);
  for (const [width, height] of SIZES) {
    await page.setViewport({ width, height });
    await land(page);
    assert.deepEqual(await page.$$eval('.gd-body a[href="/dashboard"]', (links) => links.map((link) =>
      [link.textContent?.trim(), link.getBoundingClientRect().bottom <= innerHeight],
    )), [["ไปสร้างคลิป", true]], `one visible start link before scrolling at ${width}×${height}`);
    const example = await page.$eval(".gd-shot img", (image) => image.getBoundingClientRect().toJSON());
    const stepsBox = await page.$eval(".gd-steps", (steps) => steps.getBoundingClientRect().toJSON());
    if (width >= 820) assert.ok(example.left > stepsBox.right && example.top < stepsBox.top, "example beside steps");
    if (width === 390) assert.ok(example.top + 240 < height, "example visible below the phone CTA");
    const steps = await page.$$eval(".gd-steps li", (items) => items.map((item) => item.textContent));
    assert.equal(steps.length, 3);
    assert.match(steps[2]!, /นาที.*สร้างคลิป/);
    const sources = await page.$$eval(".gd-shot img", async (pictures) => Promise.all(pictures.map(async (picture) => {
      picture.loading = "eager";
      await picture.decode();
      return new URL(picture.currentSrc).pathname;
    })));
    assert.deepEqual(sources, ["create", "finished"].map((name) => `/docs/screenshots/studio-${name}${width <= 760 ? "-mobile" : ""}.webp`));
  }
  await close();
});

check("search: finds, opens with a press and with Enter, says when there is nothing, Esc closes", async () => {
  const opened = await visit("/docs");
  const { page } = opened;
  const field = ".gd-find input";
  const found = () => page.$$eval(".gd-found a b", (all) => all.map((one) => one.textContent));
  await page.type(field, "แก้ซับ");
  assert.ok((await found()).includes("แต่งซับไทย พาดหัว & ไทม์ไลน์"));
  await page.$eval(field, (node) => (node as HTMLInputElement).select());
  await page.type(field, "avatar");
  assert.ok((await found()).includes("เสียงพากย์ AI & พิธีกร AI (Avatar)"));
  await shoot(page, "guide-search");
  assert.deepEqual(await page.$$eval(".gd-found a", (all) => all.filter((one) => {
    const box = one.getBoundingClientRect();
    return ![.1, .3, .5, .7, .9].every((part) => one.contains(document.elementFromPoint(box.left + box.width * part, box.top + box.height / 2)));
  }).map((one) => one.textContent)), [], "nothing lies over the results");
  await page.keyboard.press("Escape");
  assert.equal(await page.$(".gd-found:not([hidden])"), null, "closed");
  assert.equal(await page.$eval(field, (node) => node === document.activeElement), true, "the focus stays in the field");
  await page.type(field, "zzz");
  assert.equal(await page.$eval(".gd-found", (node) => node.textContent), "ไม่พบหัวข้อที่ตรงกับ “avatarzzz”");
  await page.keyboard.press("Enter");
  assert.equal(await at(page), "/docs", "Enter without a result goes nowhere");
  await page.click("h1", { offset: { x: 4, y: 4 } });
  assert.equal(await page.$(".gd-found:not([hidden])"), null, "a press beside it closes it");
  await page.$eval(field, (node) => (node as HTMLInputElement).select());
  await page.type(field, "zip");
  await page.click(".gd-found a");
  await arrive(page, "/docs/ai-templates");
  await page.type(field, "MCP");
  const first = await page.$eval(".gd-found a", (node) => node.getAttribute("href")!);
  await page.keyboard.press("Enter");
  await arrive(page, first);
  await land(page);
  assert.equal(await page.$eval(field, (node) => (node as HTMLInputElement).value), "", "empty again");
  await opened.close();
});

check("contents: every chapter, the open one is marked and shows its headings", async () => {
  const opened = await visit("/docs/minutes-credits");
  const { page } = opened;
  assert.deepEqual(await page.$$eval(".gd-side .gd-toc > div > ul > li > a", (all) => all.map((one) => one.getAttribute("href"))), slugs.map((slug) => `/docs/${slug}`));
  assert.deepEqual(await page.$$eval(".gd-side [aria-current=page]", (all) => all.map((one) => one.getAttribute("href"))), ["/docs/minutes-credits"]);
  const headings = await page.$$eval(".gd-body h2", (all) => all.map((one) => one.textContent));
  assert.ok(headings.length > 1);
  assert.deepEqual(await page.$$eval(".gd-side .gd-toc ul ul a", (all) => all.map((one) => one.textContent)), headings);
  await page.click(".gd-side .gd-toc ul ul li:last-child a");
  await page.waitForFunction(() => { const { top } = [...document.querySelectorAll(".gd-body h2")].pop()!.getBoundingClientRect(); return top >= 0 && top < innerHeight; }, { timeout: PATIENCE_MS });
  for (const slug of slugs) {
    await page.evaluate((to) => (window as unknown as { __go: (to: string) => void }).__go(to), `/docs/${slug}`);
    await land(page);
    const ids = await page.$$eval(".gd-body h2", (all) => all.map((one) => one.id));
    assert.ok(ids.every(Boolean) && new Set(ids).size === ids.length, `${slug}: every heading has its own address`);
  }
  await opened.close();
});

check("contents on a phone: a sheet, chosen with the keyboard, the focus comes back", async () => {
  const opened = await visit("/docs/subtitles", { size: [390, 844] });
  const { page } = opened;
  await page.focus(".gd-tools > button");
  await page.keyboard.press("Enter");
  await page.waitForSelector("dialog[open]");
  await shoot(page, "guide-contents");
  assert.deepEqual(await targets(page), []);
  assert.deepEqual(await contrast(page), []);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("dialog"), { timeout: PATIENCE_MS });
  assert.equal(await page.$eval(".gd-tools > button", (node) => node === document.activeElement), true, "the focus is on the button again");
  await page.evaluate(() => scrollTo({ top: 1500, behavior: "instant" }));
  assert.ok(Math.abs(await page.$eval(".gd-tools", (node) => node.getBoundingClientRect().top)) < 1, "the button stays at hand further down");
  await page.click(".gd-tools > button");
  await page.click('dialog a[href="/docs/avatar"]');
  await arrive(page, "/docs/avatar");
  assert.equal(await page.$("dialog"), null);
  await opened.close();
});

check("on the preview address every link of the guide stays there, the others lead where they always did", async () => {
  const opened = await visit("/preview/docs");
  const { page } = opened;
  assert.deepEqual(await page.$$eval('a[href^="/docs"]', (all) => all.length), 0);
  await page.click(".gd-go");
  await arrive(page, "/preview/docs/getting-started");
  await page.evaluate(() => (window as unknown as { __go: (to: string) => void }).__go("/preview/docs/create-video"));
  await land(page);
  await page.click('.gd-body a[href="/docs/style-community"]');
  await arrive(page, "/preview/docs/style-community");
  await land(page);
  await page.click('.gd-body a[href="/styles"]');
  await arrive(page, "/styles");
  await opened.close();
});

check("a prompt is copied, and the button says so", async () => {
  const opened = await visit("/docs/ai-templates");
  const { page } = opened;
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { document.title = text; } } }); });
  await page.click(".gd-prompt button");
  await page.waitForFunction(() => document.querySelector(".gd-prompt button")!.textContent === "คัดลอกแล้ว", { timeout: PATIENCE_MS });
  assert.equal(await page.title(), await page.$eval(".gd-words", (node) => node.textContent));
  await page.waitForFunction(() => document.querySelector(".gd-prompt button")!.textContent === "คัดลอกคำสั่ง", { timeout: PATIENCE_MS });
  await opened.close();
});

/** Links in the middle of a sentence are as high as the line they stand in. */
const IN_A_LINE = ".gd-body :is(p, li, .gd-step, .gd-note, .gd-fact) a";
for (const path of ["/docs", ...slugs.map((slug) => `/docs/${slug}`)]) {
  check(`every size: ${path}`, async () => {
    const opened = await visit(path);
    const { page } = opened;
    const wrong: Record<string, string[]> = {};
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await land(page);
      if (process.env.CLIP_SHOTS) {
        const file = `${process.env.CLIP_SHOTS}/guide-${path.slice(6) || "home"}-${width}`;
        if (path === "/docs/getting-started") await page.screenshot({ path: `${file}-viewport.png` });
        await page.screenshot({ path: `${file}.png`, fullPage: true });
      }
      const found = {
        sideways: await sidewaysScroll(page, ".overflow-x-auto"),
        targets: await targets(page, IN_A_LINE),
        letters: await lettering(page),
        contrast: width === 1440 || width === 390 ? await contrast(page) : [],
      };
      for (const [what, problems] of Object.entries(found)) if (problems.length) wrong[`${what} at ${width}x${height}`] = problems;
    }
    assert.deepEqual(wrong, {}, path);
    assert.deepEqual((await focusOrder(page)).problems, [], `${path}: the way of the Tab key`);
    const violet = await page.$$eval(".gd *", (all) => all.filter((node) => !node.closest("svg")).flatMap((node) => {
      const style = getComputedStyle(node);
      return [style.color, style.backgroundColor, style.borderTopColor].filter((color) => /oklch\([^)]* (2[6-9]\d|30\d)/.test(color) || /rgba?\((1[0-4]\d|9\d|7\d), (6\d|7\d|8\d|9\d), (2[2-5]\d)/.test(color)).map((color) => `${node.className} ${color}`);
    }));
    assert.deepEqual(violet, [], `${path}: violet`);
    await opened.close();
  });
}

await finish();
