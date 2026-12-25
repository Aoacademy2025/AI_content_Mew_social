import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// Task B4 (fix round 1): the app shell needs three families everywhere
// (Bai Jamjuree, Kanit, IBM Plex Sans Thai — globals.css + dashboard-group
// headings + sale/auth body text), so those live in one minimal root-layout
// link (AppShellFonts). The other ~15 subtitle-only families (Sarabun,
// Prompt, Mitr, Noto Sans Thai, K2D, Krub, Pridi, Chonburi, Itim, and the
// burn-only decorative set) load only on routes that actually draw them
// (SubtitleFonts). Contract: docs/plans/reports/2026-09-12-A3-code-audit.md
// §A3.4. Render output uses a separate, self-contained Remotion bundle.

function read(path: string): string {
  assert.ok(existsSync(path), `expected file to exist: ${path}`);
  return readFileSync(path, "utf8");
}

const SUBTITLE_ONLY_FAMILIES = [
  "Mitr",
  "Sarabun",
  "Prompt",
  "Noto\\+Sans\\+Thai",
  "Chakra\\+Petch",
  "Chonburi",
  "Fahkwang",
  "K2D",
  "Charm",
  "Krub",
  "Pridi",
  "Itim",
  "Sriracha",
  "Bangers",
  "Bebas\\+Neue",
  "Oswald",
  "Anton",
  "Righteous",
  "Playfair\\+Display",
  "Pacifico",
  "Lobster",
];
const APP_SHELL_FAMILIES = ["Bai\\+Jamjuree", "Kanit", "IBM\\+Plex\\+Sans\\+Thai"];

// ── 1. Root layout carries AppShellFonts, not the 24-family sheet ─────────
const rootLayout = read("src/app/layout.tsx");
assert.match(
  rootLayout,
  /<AppShellFonts\s*\/?>/,
  "src/app/layout.tsx must render <AppShellFonts /> for the app-shell families",
);
assert.doesNotMatch(
  rootLayout,
  /<SubtitleFonts\s*\/?>/,
  "src/app/layout.tsx must not render the full subtitle sheet — only AppShellFonts",
);
assert.match(rootLayout, /Inter/, "src/app/layout.tsx must still self-host Inter via next/font");

// ── 2. subtitle-fonts.tsx exports both, each with the right family set ────
const subtitleFontsPath = "src/components/subtitle-fonts.tsx";
const subtitleFontsSource = read(subtitleFontsPath);

assert.match(subtitleFontsSource, /export function SubtitleFonts/, "SubtitleFonts must still be exported");
assert.match(subtitleFontsSource, /export function AppShellFonts/, "AppShellFonts must be exported");

// Split the module so a family-name check against one component's URL
// doesn't accidentally match the other's. The split point is the second
// URL constant's declaration (not the function), since the constant is
// declared above its component function.
const appShellUrlStart = subtitleFontsSource.indexOf("const APP_SHELL_FONTS_URL");
assert.ok(appShellUrlStart > 0, "expected an APP_SHELL_FONTS_URL constant in subtitle-fonts.tsx");
const subtitleFontsUrlAndBody = subtitleFontsSource.slice(0, appShellUrlStart);
const appShellFontsBody = subtitleFontsSource.slice(appShellUrlStart);

for (const family of SUBTITLE_ONLY_FAMILIES) {
  assert.match(
    subtitleFontsUrlAndBody,
    new RegExp(`family=${family}`),
    `SubtitleFonts' GOOGLE_FONTS_URL must keep the byte-identical family list (missing ${family})`,
  );
}
for (const family of APP_SHELL_FAMILIES) {
  assert.match(
    subtitleFontsUrlAndBody,
    new RegExp(`family=${family}`),
    `GOOGLE_FONTS_URL is a byte-identical historical constant and must still include ${family} too`,
  );
}
assert.match(
  subtitleFontsUrlAndBody,
  /rel="preconnect"[\s\S]*fonts\.googleapis\.com/,
  "SubtitleFonts must render the fonts.googleapis.com preconnect",
);
assert.match(
  subtitleFontsUrlAndBody,
  /rel="preconnect"[\s\S]*fonts\.gstatic\.com/,
  "SubtitleFonts must render the fonts.gstatic.com preconnect",
);

// AppShellFonts: exactly the 3 app-shell families, none of the subtitle-only ones
for (const family of APP_SHELL_FAMILIES) {
  assert.match(appShellFontsBody, new RegExp(`family=${family}`), `AppShellFonts must include ${family}`);
}
for (const family of SUBTITLE_ONLY_FAMILIES) {
  assert.doesNotMatch(
    appShellFontsBody,
    new RegExp(`family=${family}(?![a-zA-Z])`),
    `AppShellFonts must not pull in the subtitle-only family ${family} — that belongs in SubtitleFonts only`,
  );
}
assert.match(appShellFontsBody, /rel="preconnect"[\s\S]*fonts\.googleapis\.com/, "AppShellFonts must render the fonts.googleapis.com preconnect");
assert.match(appShellFontsBody, /rel="preconnect"[\s\S]*fonts\.gstatic\.com/, "AppShellFonts must render the fonts.gstatic.com preconnect");

// ── 2b. Weight gate (fix round 2): every weight a non-editor consumer
//        actually renders — including a lighter Tailwind class (font-normal/
//        font-medium/etc.) on a descendant that inherits an app-shell family
//        from an ancestor's inline style without overriding it — must be
//        present in AppShellFonts' per-family wght list, or the browser
//        synthesizes ("faux") that weight instead of loading the real cut.
//        This table is the file-by-file evidence; extend it whenever a new
//        inherited-family + explicit-weight case is found (see brief:
//        `grep -nE "font-thin|font-extralight|font-light|font-normal|
//        font-medium|fontWeight: *[1-5]00"` in every file that also sets
//        Kanit/Bai Jamjuree/IBM Plex Sans Thai as an ancestor's fontFamily).
type AppShellFamily = "Bai+Jamjuree" | "Kanit" | "IBM+Plex+Sans+Thai";
const APP_SHELL_WEIGHT_REQUIREMENTS: Array<{ family: AppShellFamily; weight: string; evidence: string }> = [
  { family: "Kanit", weight: "400", evidence: "revenue-growth-dashboard.tsx:364,401 + clips/classic-videos.tsx:461-463 + pricing-client.tsx:343-348 — font-normal span nested (no fontFamily override) inside a Kanit-styled ancestor" },
  { family: "Kanit", weight: "600", evidence: "top-nav.tsx logo badge + pricing-client.tsx HEAD labels — font-semibold" },
  { family: "Kanit", weight: "700", evidence: "dashboard/videos/settings/pricing/admin/admin-users/admin-coupons page headings — font-bold" },
  { family: "Bai+Jamjuree", weight: "500", evidence: "page.tsx:187-188 — font-medium \"CREATOR STUDIO\" span nested (no fontFamily override) inside the Bai-Jamjuree-styled logo span" },
  { family: "Bai+Jamjuree", weight: "600", evidence: "globals.css:974 .sale-v2-eyebrow, first-clip-hero.tsx, sale-page/auth-shell/pricing-toggle/youtube-lite headings — font-semibold" },
  { family: "Bai+Jamjuree", weight: "700", evidence: "sale-page/auth-shell headings (font-bold), docs h1 (font-bold)" },
  { family: "IBM+Plex+Sans+Thai", weight: "400", evidence: "sale-page/auth-shell default body fontFamily (no weight class = browser normal)" },
  { family: "IBM+Plex+Sans+Thai", weight: "500", evidence: "sale-page/auth-shell body text + Clerk formFieldLabel/socialButtonsBlockButtonText — font-medium" },
  { family: "IBM+Plex+Sans+Thai", weight: "600", evidence: "sale-page/auth-shell body text + Clerk formButtonPrimary — font-semibold" },
  { family: "IBM+Plex+Sans+Thai", weight: "700", evidence: "Clerk headerTitle — font-bold, inherits the shell's IBM Plex Sans Thai body font (not the Bai Jamjuree HEAD style)" },
];

function weightsForFamily(url: string, family: string): string[] {
  const match = url.match(new RegExp(`family=${family.replace(/\+/g, "\\+")}(?::wght@([0-9;]+))?(?:&|$)`));
  assert.ok(match, `AppShellFonts URL must contain a family=${family} segment`);
  return match![1] ? match![1].split(";") : [];
}

for (const family of APP_SHELL_FAMILIES.map((f) => f.replace(/\\\+/g, "+")) as AppShellFamily[]) {
  const loadedWeights = weightsForFamily(appShellFontsBody, family);
  const required = APP_SHELL_WEIGHT_REQUIREMENTS.filter((r) => r.family === family);
  for (const { weight, evidence } of required) {
    assert.ok(
      loadedWeights.includes(weight),
      `AppShellFonts must load ${family.replace(/\+/g, " ")} weight ${weight} (evidence: ${evidence}) — loaded weights are [${loadedWeights.join(";")}]`,
    );
  }
}

// ── 3. Every A3 §A3.4 file that renders a SUBTITLE-ONLY family sits under
//       route coverage (Bai Jamjuree/Kanit/IBM Plex Sans Thai consumers are
//       covered globally by the root's AppShellFonts and need no per-route
//       layout) ────────────────────────────────────────────────────────────
const SUBTITLE_ONLY_CONSUMER_COVERAGE: Array<[string, string]> = [
  ["src/app/(dashboard)/video-editor/page.tsx", "src/app/(dashboard)/video-editor/layout.tsx"],
  ["src/app/(dashboard)/video-editor/_v2/subtitle-style.ts", "src/app/(dashboard)/video-editor/layout.tsx"],
  ["src/app/(dashboard)/video-creator/page.tsx", "src/app/(dashboard)/video-creator/layout.tsx"],
  ["src/app/(dashboard)/ai-studio/story-film/page.tsx", "src/app/(dashboard)/ai-studio/story-film/layout.tsx"],
  ["src/app/(dashboard)/ai-studio/story-film/StoryFilmWorkbench.tsx", "src/app/(dashboard)/ai-studio/story-film/layout.tsx"],
  ["src/lib/style-pack-catalog.ts", "src/app/(dashboard)/brands/layout.tsx"],
  ["src/app/(dashboard)/brands/_components/StylePackPicker.tsx", "src/app/(dashboard)/brands/layout.tsx"],
];

const coversSubtitleFontsOrOwnLink = (source: string): boolean =>
  /<SubtitleFonts\s*\/?>/.test(source) || /fonts\.googleapis\.com\/css2/.test(source);

for (const [consumer, coverage] of SUBTITLE_ONLY_CONSUMER_COVERAGE) {
  read(consumer); // consumer file must still exist (A3.4 evidence didn't move)
  const coverageSource = read(coverage);
  assert.ok(
    coversSubtitleFontsOrOwnLink(coverageSource),
    `${coverage} must render <SubtitleFonts /> (or its own Google Fonts link) to cover ${consumer}`,
  );
}

// dashboard/page.tsx and first-clip-hero.tsx only use Kanit/Bai Jamjuree
// (app-shell families) — no per-route layout should exist for them anymore.
assert.ok(
  !existsSync("src/app/(dashboard)/dashboard/layout.tsx"),
  "dashboard/layout.tsx should not exist — /dashboard only needs the app-shell families the root layout now provides",
);

// Renderers must work without the app shell, system Thai fonts or a CDN.
for (const file of [
  "captionStyles.ts", "SubtitleOverlayComposition.tsx", "AvatarComposition.tsx",
  "ShortVideoComposition.tsx", "VideoComposition.tsx", "index.tsx", "webfont-gate.ts",
]) {
  const source = read("src/remotion/" + file);
  assert.doesNotMatch(source, /fonts\.(googleapis|gstatic)\.com|app\/layout/, file);
}
assert.match(read("src/remotion/index.tsx"), /import "\.\/render-fonts\.css"/);
const css = read("src/remotion/render-fonts.css");
assert.doesNotMatch(css, /https?:|@import|local\(/);
for (const [, file] of css.matchAll(/url\("\.\/(fonts\/[^"]+\.woff2)"\)/g)) {
  assert.equal(readFileSync("src/remotion/" + file).subarray(0, 4).toString(), "wOF2", file);
  assert.ok(existsSync("src/remotion/" + file.split("/").slice(0, 2).join("/") + "/LICENSE"));
}
const weights: Record<string, string> = {
  mitr: "4567", kanit: "456789", sarabun: "45678", prompt: "456789", "noto-sans-thai": "456789",
  "ibm-plex-sans-thai": "4567", "chakra-petch": "4567", chonburi: "4", fahkwang: "4567",
  k2d: "45678", charm: "47", "bai-jamjuree": "467", krub: "467", pridi: "467", itim: "4", sriracha: "4",
  oswald: "4567", anton: "4", "bebas-neue": "4", "jetbrains-mono": "57",
};
for (const [family, cuts] of Object.entries(weights)) {
  const latinOnly = ["oswald", "anton", "bebas-neue", "jetbrains-mono"].includes(family);
  for (const cut of cuts) for (const subset of latinOnly ? ["latin"] : ["thai", "latin"]) {
    const file = family + "-" + subset + "-" + cut + "00-normal.woff2";
    assert.ok(css.includes('/' + file + '"'), file);
  }
}
console.log("PASS app shell, subtitle routes and local Remotion font coverage");
