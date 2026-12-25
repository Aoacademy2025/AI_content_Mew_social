import { templateStoreEnabled } from "@/lib/ai-template-contract";

/** What the menu needs to know about a person. Same rules as the old sidebar. */
export type MenuAccess = {
  isAdmin: boolean;
  internalAiTester: boolean;
  templateTeam: boolean;
  heroScriptAllowed: boolean;
  heroScriptPreview: boolean;
};

export type SectionId = "make" | "clips" | "brand" | "plug";

export type MenuPage = {
  title: string;
  href: string;
  tag?: string;
};

type MenuSection = {
  id: SectionId;
  title: string;
  /** Pages of this section. The first one opens when the section is pressed. */
  pages: MenuPage[];
  /** Older addresses that still open and belong here, without their own entry. */
  alsoHere?: string[];
  /** Older addresses again: the entry of the row that stands closest to each. The row marks it. */
  closeTo?: Record<string, string>;
};

export const MENU_SECTIONS: MenuSection[] = [
  {
    id: "make",
    title: "สร้าง",
    pages: [
      { title: "สร้างคลิป", href: "/dashboard" },
      { title: "ตัดต่อแบบละเอียด", href: "/video-editor" },
      { title: "เขียนสคริปต์", href: "/hero-script" },
    ],
    alsoHere: ["/video-creator", "/content", "/making"],
    closeTo: { "/content": "/hero-script" },
  },
  { id: "clips", title: "คลิปของฉัน", pages: [{ title: "คลิปของฉัน", href: "/videos" }], alsoHere: ["/clip"] },
  {
    id: "brand",
    title: "สไตล์และแบรนด์",
    pages: [
      { title: "คลังสไตล์", href: "/styles" },
      { title: "เทมเพลต", href: "/templates" },
      { title: "เทมเพลตของฉัน", href: "/my-templates" },
      { title: "แบรนด์ของฉัน", href: "/brands" },
    ],
    alsoHere: ["/style"],
    closeTo: { "/style": "/styles" },
  },
  { id: "plug", title: "เชื่อม AI", pages: [{ title: "เชื่อม AI", href: "/mcp" }] },
];

const PROFILE_PAGES: MenuPage[] = [
  { title: "แพ็กเกจและราคา", href: "/pricing" },
  { title: "ตั้งค่า", href: "/settings" },
  { title: "วิธีใช้งาน", href: "/docs" },
  { title: "อัปเดต", href: "/updates" },
];

export function isOnPage(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function sectionForPath(pathname: string): SectionId | null {
  const found = MENU_SECTIONS.find((section) =>
    [...section.pages.map((page) => page.href), ...(section.alsoHere ?? [])]
      .some((href) => isOnPage(pathname, href)));
  return found?.id ?? null;
}

/** How the row marks an entry: it is the present page, or an older page that belongs to it. */
export function markInRow(pathname: string, href: string): "page" | "true" | undefined {
  if (isOnPage(pathname, href)) return "page";
  const near = MENU_SECTIONS.flatMap((section) => Object.entries(section.closeTo ?? {})).find(([old]) => isOnPage(pathname, old));
  return near?.[1] === href ? "true" : undefined;
}

function canSee(href: string, access: MenuAccess, storeOpen: boolean): boolean {
  switch (href) {
    case "/hero-script": return access.heroScriptAllowed || access.heroScriptPreview;
    case "/templates": return storeOpen || access.templateTeam;
    case "/my-templates": return storeOpen;
    default: return true;
  }
}

export function pagesInSection(
  id: SectionId,
  access: MenuAccess,
  storeOpen: boolean = templateStoreEnabled,
): MenuPage[] {
  const section = MENU_SECTIONS.find((item) => item.id === id);
  return (section?.pages ?? [])
    .filter((page) => canSee(page.href, access, storeOpen))
    .map((page) => page.href === "/hero-script" && !access.heroScriptAllowed ? { ...page, tag: "PRO" } : page);
}

/** The pages of "สร้าง" beside Create itself. The redrawn pages have no row, so the profile menu carries them. */
export function toolPages(access: MenuAccess, storeOpen: boolean = templateStoreEnabled): MenuPage[] {
  return pagesInSection("make", access, storeOpen).slice(1);
}

export function profilePages(access: MenuAccess): MenuPage[] {
  return [
    ...PROFILE_PAGES,
    ...(access.internalAiTester ? [{ title: "AI Studio", href: "/ai-studio" }] : []),
    ...(access.isAdmin ? [{ title: "แอดมิน", href: "/admin" }] : []),
  ];
}
