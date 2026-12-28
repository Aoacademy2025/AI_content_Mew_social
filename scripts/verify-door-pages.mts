/**
 * The switch of the new public pages (`STUDIO_NEW_HOME`) on the sign-in, sign-up and guide pages, on the tab icon and
 * on the words of Clerk's form; and what Clerk is asked for. The real pages are rendered on a server; Clerk is a
 * stand-in that notes what it was given. No browser, no database.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { build } from "esbuild";
import { readDoorForm } from "../src/components/door/use-door-form";
import { chosenClip } from "../src/components/door/door-words";
import { studioLoginReturn } from "../src/lib/studio-login-return";

const STUBS: Record<string, string> = {
  "server-only": "",
  "@clerk/nextjs": `
    const noted = (name) => (props) => { globalThis.__asked.push([name, props]); return <div data-clerk={name} />; };
    export const SignIn = noted("SignIn"), SignUp = noted("SignUp"), ClerkProvider = noted("ClerkProvider");
    export const ClerkFailed = () => null, useClerk = () => ({});`,
  "@/lib/founding": `export const getFoundingCoupon = async () => globalThis.__coupon();`,
  "@/lib/prisma": `export const prisma = {};`,
  "next/font/google": `const face = (name) => () => ({ variable: "face-" + name, className: "face-" + name }); export const Anuphan = face("anuphan"), Mitr = face("mitr"), Kanit = face("kanit"), Inter = face("inter");`,
  "next/link": `export default ({ prefetch, ...rest }) => <a {...rest} />;`,
  "next/navigation": `export const notFound = () => { throw new Error("404"); }; export const redirect = (to) => { throw new Error("to " + to); }; export const usePathname = () => "/docs"; export const useRouter = () => ({});`,
  "next/dynamic": `export default (load) => { let Page; globalThis.__loads.push(async () => { Page = await load(); }); return (props) => <><i data-new-look="" /><Page {...props} /></>; };`,
  "@/components/providers": `export const Providers = () => null;`,
  "sonner": `export const Toaster = () => null, toast = {};`,
  "@/components/layout/route-progress": `export const RouteProgress = () => null;`,
  "@/components/telemetry/telemetry-provider": `export const TelemetryProvider = () => null;`,
  "@/components/telemetry/meta-pixel": `export const MetaPixel = () => null;`,
  "@/components/stale-bundle-guard": `export const StaleBundleGuard = () => null;`,
  "@/components/subtitle-fonts": `export const AppShellFonts = () => null;`,
};

type Asked = [string, Record<string, unknown>];
const world = globalThis as unknown as { __asked: Asked[]; __loads: (() => Promise<void>)[]; __coupon: () => unknown };
type Module = {
  render: (node: unknown) => Promise<string>;
  login: Page; register: Page; previewLogin: Page; previewRegister: Page;
  docs: Page; docsLayout: Page; chapter: Page; previewDocs: Page; previewDocsLayout: Page; previewChapter: Page;
  root: { metadata: { icons: { icon: { url: string }[]; apple: { url: string }[] } }; default: (props: object) => { props: Record<string, unknown> } };
};
type Meta = { title?: string; description?: string; robots?: unknown; icons?: unknown };
type Page = { default: (props: object) => unknown; metadata?: Meta; generateMetadata?: (props: object) => Meta | Promise<Meta> };

const folder = mkdtempSync(path.join(tmpdir(), "door-pages-"));
const file = path.join(folder, "pages.cjs");
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { prerenderToNodeStream } from "react-dom/static";
      export const render = async (node) => { const { prelude } = await prerenderToNodeStream(node); let html = ""; for await (const part of prelude) html += part; return html; };
      export * as login from "./src/app/(auth)/login/[[...rest]]/page";
      export * as register from "./src/app/(auth)/register/[[...rest]]/page";
      export * as previewLogin from "./src/app/preview/login/[[...rest]]/page";
      export * as previewRegister from "./src/app/preview/register/[[...rest]]/page";
      export * as docs from "./src/app/(docs)/docs/page";
      export * as docsLayout from "./src/app/(docs)/docs/layout";
      export * as chapter from "./src/app/(docs)/docs/[slug]/page";
      export * as previewDocs from "./src/app/preview/docs/page";
      export * as previewDocsLayout from "./src/app/preview/docs/layout";
      export * as previewChapter from "./src/app/preview/docs/[slug]/page";
      export * as root from "./src/app/layout";`,
    resolveDir: process.cwd(), loader: "tsx",
  },
  bundle: true, write: false, outfile: "pages.cjs", format: "cjs", platform: "node", jsx: "automatic", tsconfig: "tsconfig.json",
  loader: { ".css": "empty" }, logLevel: "error", define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "stubs", setup(b) {
    b.onResolve({ filter: /.*/ }, (args) => args.path in STUBS ? { path: args.path, namespace: "stub" } : undefined);
    b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ loader: "tsx", resolveDir: process.cwd(), contents: STUBS[args.path] }));
  } }],
});
writeFileSync(file, outputFiles[0].contents);
const require = createRequire(import.meta.url);

/** The pages as a server with this switch has them: the root layout reads it when the server starts. */
async function serverWith(state: string | undefined) {
  if (state === undefined) delete process.env.STUDIO_NEW_HOME; else process.env.STUDIO_NEW_HOME = state;
  delete require.cache[require.resolve(file)];
  world.__asked = [];
  world.__loads = [];
  world.__coupon = () => ({ maxUses: 100, usedCount: 63 });
  const pages = require(file) as Module;
  await Promise.all(world.__loads.map((load) => load()));
  const html = async (page: Page, props: object = {}) => {
    world.__asked = [];
    return pages.render(await page.default(props));
  };
  return { pages, html };
}
const isNew = (html: string) => html.includes("data-new-look");
const chapterProps = { params: Promise.resolve({ slug: "subtitles" }) };
const DOORS = [["login", "SignIn"], ["register", "SignUp"]] as const;
const preview = (mode: "login" | "register") => mode === "login" ? "previewLogin" as const : "previewRegister" as const;
const metaOf = async (page: Page, props: object = {}) => page.metadata ?? await page.generateMetadata?.(props) ?? {};

try {
  for (const raw of ["//evil.test", "/\\evil.test", "https://evil.test", "%2Fstyles", "/styles/%2e%2e",
    "/styles/item?autoApply=1&next=evil", "/templates/item#x", "/templates/../admin", "/pricing?payment=success",
    "/pricing?period=annual#plan-pro%0a", "/pricing?period=annual&next=//evil.test", ["/pricing", "/styles"], null]) {
    assert.equal(studioLoginReturn(raw, true), "/dashboard");
  }
  for (const to of ["/templates", "/templates/summer-2"]) {
    assert.equal(studioLoginReturn(to, false), "/dashboard");
    assert.equal(studioLoginReturn(to, true), to);
  }
  for (const state of [undefined, "", "yes", "preview", " preview "]) {
    const { pages, html } = await serverWith(state);
    const named = `STUDIO_NEW_HOME=${state}`;
    for (const [mode, form] of DOORS) {
      assert.ok(!isNew(await html(pages[mode])), `${named}: /${mode} is the old page`);
      assert.equal(world.__asked.length, 1);
      const [name, asked] = world.__asked[0];
      assert.equal(name, form, `${named}: /${mode} asks Clerk for ${form}`);
      assert.deepEqual(Object.keys(asked).filter((key) => asked[key] !== undefined).sort(), ["appearance", "forceRedirectUrl"], `${named}: /${mode} tells Clerk what it always told it`);
      assert.equal(asked.forceRedirectUrl, "/dashboard");
      assert.deepEqual(await metaOf(pages[mode]), {}, `${named}: /${mode} keeps its title`);
    }
    assert.ok(!isNew(await html(pages.docsLayout, { children: "" })) && !isNew(await html(pages.docs)) && !isNew(await html(pages.chapter, chapterProps)), `${named}: the guide is the old one`);
    assert.deepEqual([await metaOf(pages.docs), await metaOf(pages.chapter, chapterProps)], [{}, {}], `${named}: the guide keeps its titles`);
    const { icons } = pages.root.metadata;
    assert.ok(!existsSync("src/app/favicon.ico") && existsSync("public/favicon.ico"), "in src/app Next names this file before every other icon, in the new look too");
    assert.ok([...icons.icon, ...icons.apple].every(({ url }) => !url.startsWith("/brand/")), `${named}: the old icon`);
    assert.ok(!("localization" in pages.root.default({ children: null }).props), `${named}: Clerk speaks as today`);
  }

  for (const state of [undefined, "", "yes"]) {
    const { pages, html } = await serverWith(state);
    for (const page of [pages.previewLogin, pages.previewRegister, pages.previewDocs, pages.previewDocsLayout, pages.previewChapter]) {
      await assert.rejects(async () => html(page, { ...chapterProps, children: "" }), /404/, "off: a preview address does not exist");
    }
  }

  for (const state of ["preview", "on"]) {
    const { pages, html } = await serverWith(state);
    for (const [mode, form] of DOORS) {
      const shown = await html(pages[preview(mode)]);
      assert.ok(isNew(shown), `${state}: /preview/${mode} is the new page`);
      const [[name, asked]] = world.__asked;
      const { appearance, fallback, ...told } = asked;
      assert.ok(appearance && fallback);
      assert.equal(name, form);
      assert.deepEqual(told, mode === "login" ? { forceRedirectUrl: "/dashboard", signUpUrl: "/preview/register" } : { forceRedirectUrl: "/dashboard", signInUrl: "/preview/login" }, "the preview only keeps Clerk's own link on the preview");
    }
    assert.ok(isNew(await html(pages.previewDocs)) && isNew(await html(pages.previewDocsLayout, { children: "" })) && isNew(await html(pages.previewChapter, chapterProps)));
    for (const page of [pages.previewLogin, pages.previewRegister, pages.previewDocsLayout]) {
      const { robots, icons } = await metaOf(page);
      assert.deepEqual(robots, { index: false, follow: false }, "search engines leave the preview out");
      assert.match(JSON.stringify(icons), /\/brand\/icon\.svg/, "the preview has the new icon");
    }
    await assert.rejects(async () => html(pages.previewChapter, { params: Promise.resolve({ slug: "nothing" }) }), /404/);
  }

  {
    const { pages, html } = await serverWith("on");
    for (const [mode, form] of DOORS) {
      const shown = await html(pages[mode]);
      assert.ok(isNew(shown), `on: /${mode} is the new page`);
      const [[name, asked]] = world.__asked;
      const { appearance, fallback, ...told } = asked;
      assert.ok(appearance && fallback);
      assert.equal(name, form);
      assert.deepEqual(told, { forceRedirectUrl: "/dashboard" }, `on: /${mode} asks Clerk for the same as the old page`);
      for (const to of ["/pricing?period=monthly#plan-business", "/styles", "/styles/bold-1?autoApply=1", "/styles#style-requests"]) {
        await html(pages[mode], { searchParams: Promise.resolve({ redirect_url: to }) });
        const [, asked] = world.__asked[0];
        assert.equal(asked.forceRedirectUrl, to);
        assert.equal(mode === "login" ? asked.signUpUrl : asked.signInUrl,
          `/${mode === "login" ? "register" : "login"}?redirect_url=${encodeURIComponent(to)}`);
      }
      assert.ok((await metaOf(pages[mode])).title);
      assert.match(shown, /เหลือ <b>37<\/b> จาก <!-- -->100/, "the seats of the server");
      for (const coupon of [() => null, () => ({ maxUses: 100, usedCount: 100 }), () => ({ maxUses: 0, usedCount: 0 }), () => { throw new Error("no database"); }]) {
        world.__coupon = coupon;
        assert.doesNotMatch(await html(pages[mode]), /ราคาผู้ก่อตั้ง/, "no seats left or not known: no word about them");
      }
      world.__coupon = () => ({ maxUses: 100, usedCount: 63 });
    }
    assert.ok(isNew(await html(pages.docsLayout, { children: "" })) && isNew(await html(pages.docs)) && isNew(await html(pages.chapter, chapterProps)), "on: the new guide");
    const meta = await metaOf(pages.chapter, chapterProps);
    assert.ok(meta.title && meta.description);
    await assert.rejects(async () => html(pages.chapter, { params: Promise.resolve({ slug: "nothing" }) }), /404/);
    const { icons } = pages.root.metadata;
    for (const { url } of [...icons.icon, ...icons.apple]) {
      assert.match(url, /^\/brand\/.+\?v=\d{8}-[a-z]$/);
      assert.ok(existsSync(path.join("public", url.split("?")[0])), url);
    }
    const { localization } = pages.root.default({ children: null }).props as { localization: Record<string, unknown> };
    assert.equal(localization.formButtonPrimary, "ต่อไป", "on: Clerk speaks Thai");
    const plain = JSON.stringify(localization).replace(/\{\{[^}]+\}\}|th-TH|name@example\.com|Google/g, "");
    assert.deepEqual([...plain.matchAll(/:"([^"]*[A-Za-z][^"]*)"/g)].map((one) => one[1]), [], "no English left in them");
  }

  // The door reads Clerk's form, and what it does not know it leaves alone.
  const form = (parts: Record<string, unknown>) => ({
    querySelector: (selector: string) => parts[selector] ?? null,
    querySelectorAll: (selector: string) => parts[selector] ?? [],
  }) as unknown as ParentNode;
  assert.equal(readDoorForm(form({})).step, "none");
  assert.deepEqual(readDoorForm(form({ ".cl-cardBox": 1 })), { step: "later", google: false, typed: false, alert: false });
  const start = form({ ".cl-socialButtonsBlockButton": 1, ".cl-formFieldInput": [{ value: "" }, { value: "name@example.com" }] });
  assert.deepEqual(readDoorForm(form({ ".cl-cardBox": 1, ".cl-signIn-start, .cl-signUp-start": start, ".cl-alert": 1 })), { step: "start", google: true, typed: true, alert: true });

  assert.equal(chosenClip("?clip=rainy-chat"), "rainy-chat");
  for (const search of ["", "?clip=", "?clip=../x", "?clip=toString", "?clip=https://example.com"]) assert.equal(chosenClip(search), null, search);

  // Only the fields may wait behind "ใช้อีเมล": never a message, never the check against robots.
  const css = readFileSync("src/components/door/door.css", "utf8");
  const hidden = [...css.matchAll(/([^{}]+)\{[^}]*display: none[^}]*\}/g)].map((one) => one[1]).join("\n");
  assert.doesNotMatch(hidden, /cl-alert(?!Icon)|captcha|cl-formFieldErrorText|cl-footer/, "never hidden");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log("PASS: the switch on the sign-in, sign-up and guide pages, the icon, and what Clerk is asked for");
