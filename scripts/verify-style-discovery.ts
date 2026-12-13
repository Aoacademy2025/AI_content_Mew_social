import assert from "node:assert/strict";
import type { PublicStyleCommunitySummary as Item } from "../src/lib/style-community-contract";
import {
  discoverySections,
  startingPoint,
  matchesLibraryTab,
} from "../src/components/style-community/style-discovery";

const clip = (slug: string, extra: Partial<Item> = {}) =>
  ({
    slug,
    kind: "clip_style",
    presentationMode: "faceless",
    publishedAt: null,
    ...extra,
  }) as Item;
const avatar = clip("clip-avatar-expert-bento", { presentationMode: "avatar", featured: true });
const uploaded = clip("clip-walking-neighborhood-tour", { featured: true });
const paper = clip("motion", { kind: "motion_insert", subKind: "motion_broll" });
const headline = clip("headline", { kind: "motion_insert", subKind: "headline_hook" });
const items = [
  clip("dated", { publishedAt: "2026-12-04T12:00:00Z" }),
  avatar,
  uploaded,
  clip("popular", { featured: true }),
  clip("another"),
  clip("latest", { publishedAt: "2026-12-12T12:00:00Z" }),
];
const all = [...items, paper, headline];
assert.deepEqual(
  all.filter((i) => matchesLibraryTab(i, "clip_style")),
  items,
);
assert.deepEqual(
  all.filter((i) => matchesLibraryTab(i, "motion_insert")),
  [paper],
);
assert.deepEqual(
  all.filter((i) => matchesLibraryTab(i, "overlay")),
  [headline],
);
assert.ok(all.every((i) => matchesLibraryTab(i, "all_new")));
assert.equal(startingPoint(avatar), "avatar");
for (const slug of ["clip-pixza-bio-shop-promo", uploaded.slug]) {
  assert.equal(startingPoint(clip(slug)), "upload");
}
assert.equal(startingPoint(clip("speech", { presentationMode: "real_person" })), "upload");
assert.equal(startingPoint(items[0]), "script");
const sections = discoverySections(items, ["unknown", "popular", "another"]);
assert.deepEqual(
  sections.map((s) => s.items.map((i) => i.slug)),
  [
    ["popular", "another"],
    [avatar.slug, uploaded.slug],
    ["latest", "dated"],
  ],
);
assert.equal(discoverySections(items, [])[0].title, "ทีมงานแนะนำ");
assert.ok(!discoverySections([clip("undated")], [])[0].title.includes("ล่าสุด"));
assert.deepEqual(discoverySections([], []), []);
const many = Array.from({ length: 24 }, (_, i) => clip(String(i), { featured: true }));
const flat = discoverySections(many, ["5", "6"]).flatMap((s) => s.items);
assert.equal(flat.length, 24);
assert.equal(new Set(flat).size, 24);
const mix = discoverySections([...many, avatar, uploaded], []);
assert.deepEqual(mix[0].items.map(startingPoint), ["script", "avatar", "upload", "script"]);
for (const n of [1, 2, 3]) {
  const picks = discoverySections(many, many.slice(0, n).map((item) => item.slug));
  assert.equal(picks[0].items.length, n);
  assert.equal(picks[1].items.length, 4 - n);
  assert.equal(new Set(picks.flatMap((section) => section.items)).size, many.length);
}
console.log("Style discovery checks passed");
