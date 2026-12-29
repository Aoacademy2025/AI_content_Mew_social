/**
 * What the browser checks of the signed-in pages share: one bundle of the real components with the outside world
 * stubbed, the real styles, and the server's HTML of a path to hydrate from.
 */
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import postcss from "postcss";
import type { Page } from "puppeteer";
import tailwindcss from "@tailwindcss/postcss";

/** Who Clerk says is signed in. Never the id of the database (`/api/user/me`): on the live site the two are different. */
export const CLERK_ID = "clerk-1";

const STUBS: Record<string, string> = {
  "next/link": `import React from "react"; export default React.forwardRef(function Link({prefetch,...p},ref){return <a ref={ref} {...p} onClick={(e)=>{p.onClick?.(e);if(!e.defaultPrevented&&p.target!=="_blank"){e.preventDefault();window.__go(p.href)}}}/>})`,
  "next/navigation": `import {useSyncExternalStore} from "react"; const ls=new Set(); if(typeof window!=="undefined")window.__go=(href)=>{history.pushState(null,"",href);ls.forEach(l=>l())}; export const usePathname=()=>useSyncExternalStore(l=>{ls.add(l);return()=>ls.delete(l)},()=>location.pathname,()=>window.location.pathname); const router={push:(h)=>window.__go(h),replace:(h)=>{history.replaceState(null,"",h);ls.forEach(l=>l())},prefetch(){}}; export const useRouter=()=>router; export const useSearchParams=()=>new URLSearchParams();`,
  "next/font/google": `const face=(name)=>()=>({variable:"face-"+name}); export const Anuphan=face("anuphan"); export const Mitr=face("mitr"); export const Kanit=face("kanit");`,
  // Who is signed in can change while the page stays: `window.__signIn(id)`, null for nobody.
  "@clerk/nextjs": `import {useSyncExternalStore} from "react"; export const SignInButton=({children})=>children, SignUpButton=SignInButton; let user="${CLERK_ID}"; const ls=new Set(); if(typeof window!=="undefined")window.__signIn=(id)=>{user=id;ls.forEach(l=>l())}; export const useAuth=()=>({userId:useSyncExternalStore(l=>{ls.add(l);return()=>ls.delete(l)},()=>user,()=>undefined)}); export const getToken=async()=>window.__token??null; export const useClerk=()=>({signOut(){window.__signedOut=true}})`,
  // Kept in the page for the check that looks at them, and sent as they always are (see `studio-events.mts`).
  "@/lib/client-telemetry": `import {trackEvent as real} from "./src/lib/client-telemetry"; export const trackEvent=(name,o)=>{(window.__events??=[]).push([name,o?.properties]);real(name,o)}; export const getTelemetrySessionId=()=>"session-1"`,
};

/** `entry` is a module (tsx) that makes a constant `tree`, the page as the server renders it. `more` are stubs for this check only. */
export async function bundleStudio(entry: string, more: Record<string, string> = {}): Promise<{ appJs: string; appCss: string }> {
  const stubs = { ...STUBS, ...more };
  const [bundle, css] = await Promise.all([
    build({
      stdin: {
        contents: `
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server.browser";
${entry}
window.__ssr = () => renderToString(tree);
if (document.getElementById("root").childElementCount) {
  hydrateRoot(document.getElementById("root"), tree, { onRecoverableError: (e) => (window.__hydration ??= []).push(String(e)) });
}`,
        resolveDir: process.cwd(),
        loader: "tsx",
      },
      bundle: true, write: false, outdir: "out", format: "iife", platform: "browser", jsx: "automatic",
      tsconfig: "tsconfig.json",
      define: { "process.env": "{}", "process.env.NODE_ENV": '"development"', "process.env.NEXT_PUBLIC_AI_TEMPLATE_STORE": '"1"' },
      plugins: [{ name: "stubs", setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => args.path in stubs ? { path: args.path, namespace: "stub" } : undefined);
        b.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({ loader: "tsx", resolveDir: process.cwd(), contents: stubs[args.path] }));
      } }],
    }),
    postcss([tailwindcss()]).process(readFileSync("src/app/globals.css", "utf8"), { from: "src/app/globals.css" }),
  ]);
  const output = (ext: string) => bundle.outputFiles.find((file) => file.path.endsWith(ext))?.text ?? "";
  return {
    appJs: output(".js"),
    appCss: `${css.css}\n${output(".css")}
.face-anuphan{--font-anuphan:"Anuphan"}.face-mitr{--font-pk-title:"Mitr"}.face-kanit{--font-pk-cut:"Kanit"}`,
  };
}

export function studioHtml(ssr: string): string {
  return `<!doctype html><html lang="th" class="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anuphan:wght@400;500;600;700&family=Kanit:wght@600;700;800&family=Mitr:wght@700&display=swap"><link rel="stylesheet" href="/app.css"><body><div id="root">${ssr}</div><script src="/app.js"></script></body></html>`;
}

/** The server's HTML of each path, rendered on an empty page as if it were at that path. */
export async function serverHtml(blank: Page, paths: readonly string[]): Promise<Record<string, string>> {
  return Object.fromEntries(await blank.evaluate((all) => all.map((path) => {
    history.replaceState(null, "", path);
    return [path, (window as unknown as { __ssr: () => string }).__ssr()];
  }), [...paths]));
}

/** What React had to repair while it took over the server's HTML. Must be empty. */
export function hydrationProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __hydration?: string[] }).__hydration ?? []);
}
