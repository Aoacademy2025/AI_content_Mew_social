/**
 * Redesign step 5B, without a browser: what the brand half says of a brand, what the first brand sends, which tabs
 * a person sees, and that neither the old look nor the public pages download anything of the new styles pages.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import type { BrandProfile, LibraryResponse } from "../src/app/(dashboard)/brands/_components/types";
import { brandColour, brandInUse, brandLetter, brandLogo, brandPayload, brandSubtitle, brandVoice, firstBrandRequest, isAutomaticBrand, onColour } from "../src/components/style-community/paper/brand-view";
import { createBlankBrandProfileSeed } from "../src/lib/brand-profile-seed";
import { examples, examplesFor, featuredStylePreview, galleryFor, styleTypeSample } from "../src/lib/style-showcase";

// The tabs bring their stylesheet; node has no use for it.
createRequire(import.meta.url).extensions[".css"] = () => {};
const { paperTabs } = await import("../src/components/style-community/paper-tabs");

let done = 0;
async function check(name: string, run: () => void | Promise<void>) {
  await run();
  done += 1;
  console.log(`  ok   ${name}`);
}

const seed = (change: object = {}) => ({ ...createBlankBrandProfileSeed(), name: "บ้านสวนส่งสุข", ...change }) as never;
const brand = (id: string, change: Partial<BrandProfile> = {}, payload = seed()) => ({
  id, name: "บ้านสวนส่งสุข", niche: "ของฝาก", frozen: false, activeRevisionNumber: 1, draft: null,
  revisions: [{ version: 1, payload }], ...change,
}) as unknown as BrandProfile;
const defaults = {
  script: { styleId: null, tone: "", analysisNotes: null, sampleText: null }, voice: { provider: "gemini", voiceId: "Aoede" },
  subtitle: { presetId: null, config: {} }, brandMark: { assetId: null, enabled: false, position: "top-right", sizePct: 12, opacity: 1 },
};
const library = (profiles: BrandProfile[]) => ({ profiles, defaults, subtitlePresets: [] }) as unknown as LibraryResponse;

await check("the brand in use: highest revision that is not frozen, not the last used one", () => {
  const list = [brand("last-used", { activeRevisionNumber: 2 }), brand("default", { activeRevisionNumber: 5 }), brand("frozen", { activeRevisionNumber: 9, frozen: true })];
  assert.equal(brandInUse(list)?.id, "default");
  assert.equal(brandInUse([brand("frozen", { frozen: true })]), null);
  assert.equal(brandInUse([]), null);
});

await check("letters on every colour of a brand can be read (4.5 to 1)", () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((part) => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b;
  };
  for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
    const ground = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    const [dark, bright] = [light(ground), light(onColour(ground))].sort((x, y) => x - y);
    assert.ok((bright + .05) / (dark + .05) >= 4.5, `${onColour(ground)} on ${ground}`);
  }
});

await check("colour, letter, logo, voice and subtitle of a brand", () => {
  assert.equal(brandColour(seed({ visual: { palette: ["#112233", "#1E7A4C"] } })), "#1E7A4C");
  assert.equal(brandColour(seed({ visual: { palette: ["#112233", "url(x)"] } })), "#112233");
  assert.equal(brandColour(seed({ visual: { palette: ["red;x"] } })), null, "only a plain colour may reach a style attribute");
  assert.equal(brandColour(null), null);
  assert.deepEqual(["ร้านกาแฟ", "บ้าน", "เจ๊ดา", "hero", "☺"].map(brandLetter), ["ก", "บ", "จ", "H", ""]);
  assert.equal(brandLogo(seed({ brandMark: { enabled: true, assetId: "a/b" } })), "/api/user/brand-assets/a%2Fb/image");
  assert.equal(brandLogo(seed({ brandMark: { enabled: false, assetId: "a" } })), null);
  assert.equal(brandVoice(seed({ voice: { provider: "gemini", voiceId: "Aoede" } })), "Aoede เสียงผู้หญิง");
  assert.equal(brandVoice(seed({ voice: { provider: "elevenlabs", voiceId: "x" } })), "เสียงจาก ElevenLabs");
  assert.deepEqual(brandSubtitle(seed({ subtitle: { config: { preset: "box", accentColor: "#FFE27A" } } }), []), { boxed: true, accent: "#FFE27A", line: "ซับพื้นสี" });
  assert.equal(brandSubtitle(seed({ subtitle: { config: { accentColor: "red;x" } } }), []).accent, null);
});

await check("the first brand: a new one, or the automatic one gets the name, never both", () => {
  const fresh = firstBrandRequest(library([]), "  ครัวบ้านทุ่ง ", "r1");
  assert.deepEqual([fresh.action, fresh.requestId, fresh.payload?.name, fresh.profileId], ["save", "r1", "ครัวบ้านทุ่ง", undefined]);
  const automatic = brand("auto", { name: "คลิปแรก", niche: "คลิปสั้น", activeRevisionNumber: 3, revisions: [{ version: 3, payload: seed({ name: "คลิปแรก" }) }] } as never);
  assert.ok(isAutomaticBrand(automatic) && !isAutomaticBrand(brand("own")));
  const named = firstBrandRequest(library([automatic]), "ครัวบ้านทุ่ง", "r2");
  assert.deepEqual([named.profileId, named.expectedRevision, named.payload?.name], ["auto", 3, "ครัวบ้านทุ่ง"]);
  assert.deepEqual(named.payload?.voice, brandPayload(automatic)?.voice, "what is in the automatic brand stays");
  const frozen = firstBrandRequest(library([{ ...automatic, frozen: true }]), "ครัวบ้านทุ่ง", "r3");
  assert.equal(frozen.profileId, undefined, "a frozen brand cannot be saved");
});

await check("the paper tabs: each page once, the closed ones only for the team", () => {
  assert.deepEqual(paperTabs(true, true).map((tab) => tab.id), ["styles", "templates", "my-templates", "brands"]);
  assert.deepEqual(paperTabs(true, false).map((tab) => tab.id), ["styles", "templates", "brands"]);
  const everyone = paperTabs(false, false).map((tab) => tab.id);
  assert.ok(everyone.includes("styles") && everyone.includes("brands") && !everyone.includes("templates"), everyone.join());
  assert.deepEqual(paperTabs(true, true).map((tab) => tab.href), ["/styles", "/templates", "/my-templates", "/brands"]);
});

await check("style studies replace only the preview of a listed release and stay out of the classic gallery", () => {
  const original = { version: "v1.0.0", previewVideoUrl: "/original.mp4", previewPosterUrl: "/original.jpg" };
  const studies = ["clip-thai-ghost", "clip-avatar-expert-bento", "motion-chat-customer-social-proof", "insert-stat-card-pop"];
  for (const slug of studies) {
    const item = Object.freeze({ ...original, slug, recipe: { kind: "unchanged" }, access: { canApply: false } });
    const preview = featuredStylePreview(item);
    assert.equal(preview.exampleId, "study");
    assert.deepEqual(preview.media, { ...item, previewVideoUrl: `/style-studies/${slug}.mp4`, previewPosterUrl: `/style-studies/${slug}.jpg` });
    assert.deepEqual(examplesFor(slug), []);
    const later = { ...item, version: "v1.0.1" };
    assert.equal(featuredStylePreview(later).media, later);
    assert.equal(styleTypeSample(later), null);
  }
  assert.deepEqual(galleryFor(studies.map((slug) => ({ ...original, slug }))), []);
  for (const slug of ["clip-unknown", "constructor", "__proto__", "../clip-thai-ghost", "clip-thai-ghost/extra"]) {
    const item = { ...original, slug };
    assert.equal(featuredStylePreview(item).media, item);
  }
  assert.equal(examples.length, 17);
  assert.equal(featuredStylePreview({ ...original, slug: "clip-news-fast" }).exampleId, "new-route");
  const ghost = { ...original, slug: "clip-thai-ghost", previewVideoUrl: null };
  assert.equal(featuredStylePreview(ghost).exampleId, "study");
  assert.equal(styleTypeSample(ghost)?.previewVideoUrl, "/style-type/thai-ghost.mp4");
});

/** Everything that is loaded together with a file; what stands behind import() is left out. */
async function loadedWith(entry: string): Promise<string[]> {
  const { metafile } = await build({ entryPoints: [entry], bundle: true, write: false, metafile: true, packages: "external", format: "esm", platform: "browser", jsx: "automatic", logLevel: "silent", outdir: "out", alias: { "@": "./src" }, loader: { ".woff2": "empty" } });
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of metafile.inputs[file]?.imports ?? []) if (next.kind !== "dynamic-import" && !next.external) walk(next.path);
  };
  walk(entry);
  return [...seen];
}
const NEW = /style-community\/paper\/|style-community\/paper-tabs|components\/(create|layout\/poster)\//;

await check("the old look and the public pages load nothing of the new look", async () => {
  const [old, page] = await Promise.all([loadedWith("src/components/style-community/styles-switch.tsx"), loadedWith("src/components/style-community/paper/styles-page.tsx")]);
  assert.ok(old.length > 10, "the old pages are in the list");
  assert.deepEqual(old.filter((file) => NEW.test(file)), []);
  assert.ok(page.some((file) => file.endsWith("paper/styles.css")), "the walk does find the new files where they are used");
});

await check("signed out, the three addresses draw the old components", () => {
  const pages = { "page.tsx": ["StylesSwitch", "StyleCommunityHubClient"], "[slug]/page.tsx": ["StyleSwitch", "StyleCommunityDetailClient"], "showcase/page.tsx": ["ShowcaseSwitch", "StyleShowcase"] };
  for (const [file, [fresh, old]] of Object.entries(pages)) {
    const source = readFileSync(`src/app/(styles)/styles/${file}`, "utf8");
    assert.match(source, new RegExp(`\\.authenticated \\? ${fresh} : ${old};`), file);
  }
});

console.log(`${done} checks passed`);
