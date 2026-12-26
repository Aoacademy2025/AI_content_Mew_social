/** A catalog tile identifies the chosen recipe and colour policy, never a grant to use it. */
export type CatalogTile = `${"catalog" | "brand"}:${string}`;

export function isCatalogTile(value: unknown): value is CatalogTile {
  if (typeof value !== "string" || value.length > 104) return false;
  const slug = /^(?:catalog|brand):([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(value)?.[1];
  return !!slug && slug.length >= 2 && slug.length <= 96;
}

export function catalogChoice(tile: CatalogTile) {
  return { slug: tile.slice(tile.indexOf(":") + 1), useBrandColorsOverride: tile.startsWith("brand:") };
}
