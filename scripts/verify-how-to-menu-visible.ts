/**
 * Ticket cmxe94vyv03n3lc4d0nsxsm90 — new accounts could not find วิธีใช้งาน (/docs).
 *
 *   npx tsx scripts/verify-how-to-menu-visible.ts [rootDir]
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.argv[2] ?? ".";
const editor = readFileSync(join(root, "src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx"), "utf8");
const sidebar = readFileSync(join(root, "src/components/layout/sidebar.tsx"), "utf8");

function block(source: string, start: string): string {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `missing ${start}`);
  return source.slice(from, source.indexOf("\n];", from));
}

// Editor: the help link is a visible button and is not hidden on the first-clip (new account) path.
const docsLinks = [...editor.matchAll(/<Link\b[^>]*href="\/docs"[^>]*>/g)].map((m) => m[0]);
assert.equal(docsLinks.length, 2, "desktop and mobile editor help links both exist");
for (const link of docsLinks) {
  assert.match(link, /target="_blank"/, "help opens in a new tab so the project stays put");
  assert.match(link, /rel="noopener noreferrer"/, "new-tab help isolates window.opener");
}
assert.doesNotMatch(editor, /\{!firstClipPath \? \(\s*<Link\s+href="\/docs"/, "desktop help is not hidden on the first-clip path");
assert.doesNotMatch(editor, /extraItems=\{firstClipPath \? undefined/, "mobile help is not hidden on the first-clip path");
assert.match(
  editor,
  /<Link\s+href="\/docs"[\s\S]{0,400}?className="inline-flex[^"]*border[^"]*"[\s\S]{0,200}?<BookOpen size=\{13\} \/>/,
  "desktop help is a bordered button with an icon, not grey text",
);

// Sidebar: right under Dashboard for customers, and present for admins too.
const user = block(sidebar, "const userNavItems: SidebarNavItem[] = [");
const items = [...user.matchAll(/href:\s*"([^"]+)"[^\n]*group:\s*"(\w+)"/g)].map((m) => `${m[1]}:${m[2]}`);
assert.deepEqual(items.slice(0, 2), ["/dashboard:create", "/docs:create"], `customer sidebar order: ${items.join(", ")}`);
assert.equal(items.filter((i) => i.startsWith("/docs:")).length, 1, "customer sidebar lists /docs once");
const admin = block(sidebar, "const adminStudioItems: SidebarNavItem[] = [");
assert.match(admin, /href:\s*"\/docs"/, "admin sidebar shows วิธีใช้งาน like customers see it");

console.log("how-to menu visible: all checks passed");
