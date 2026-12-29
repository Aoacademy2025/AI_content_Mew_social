/**
 * The new look (redesign step 2): who may see it, how the choice is remembered,
 * and that the four-item menu still reaches every page the old sidebar reached.
 * Run: npm run verify:studio-look
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  isCreamPage,
  isNewLookAvailable,
  isRedrawnPage,
  LOOK_AVAILABLE_KEY,
  LOOK_BEFORE_PAINT_SCRIPT,
  LOOK_PREFERENCE_KEY,
  lookForPath,
  NEW_EDITOR_KEY,
  readStudioLook,
  rememberLookAvailable,
  rememberLookPreference,
} from "../src/lib/studio-look";
import { newHomeState } from "../src/lib/new-home.server";
import { canSeeNewLook } from "../src/lib/studio-look.server";
import {
  markInRow,
  MENU_SECTIONS,
  pagesInSection,
  profilePages,
  sectionForPath,
  toolPages,
  type MenuAccess,
} from "../src/components/layout/poster/poster-menu";
import { allowanceText, planText } from "../src/components/layout/poster/poster-account";
import { trialState } from "../src/components/layout/trial-state";

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed += 1; console.log(`  ok  ${name}`); };

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

console.log("switch");
check("team keeps its scope and unknown modes stay off", () => {
  assert.equal(isNewLookAvailable("team", true), true);
  assert.equal(isNewLookAvailable(" team ", true), true);
  for (const value of [undefined, "", "off", "0", "1", "all", "public", "TEAM"]) {
    assert.equal(isNewLookAvailable(value, true), false, `value ${value}`);
  }
  assert.equal(isNewLookAvailable("team", false), false, "a customer never gets it from this switch");
});
check("the server answers per account and the browser never sees the switch itself", () => {
  const route = read("src/app/api/user/me/route.ts");
  assert.match(route, /newLookAvailable: canSeeNewLook\(authUser\)/);
  // The one place that reads the switch; `npm run verify:create-first-clip` asks the real route.
  const access = read("src/lib/studio-look.server.ts");
  assert.match(access, /process\.env\.STUDIO_NEW_LOOK\?\.trim\(\)/);
  assert.match(access, /isInternalAiTester\(user\) \|\| isNamedTestAccount\(user\.id\)/);
  for (const source of [route, access]) assert.doesNotMatch(source, /NEXT_PUBLIC_STUDIO_NEW_LOOK/);
});

console.log("named test accounts");
/** Runs with these server settings and puts the old ones back. */
function withServer(values: Record<string, string | undefined>, run: () => void) {
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  const set = (entries: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  set(values);
  try { run(); } finally { set(before); }
}
const person = (id: string, email = "someone@customer.example.test") => ({ id, email });
const server = (look: string | undefined, accounts: string | undefined) => ({
  STUDIO_NEW_LOOK: look,
  STUDIO_NEW_LOOK_ACCOUNTS: accounts,
  INTERNAL_AI_ALLOWED_DOMAINS: "team.example.test",
  INTERNAL_AI_ALLOWED_EMAILS: undefined,
});
check("STUDIO_NEW_LOOK_ACCOUNTS adds the listed accounts while the switch says team", () => {
  withServer(server("team", " account-1 , ,account-2,"), () => {
    assert.equal(canSeeNewLook(person("account-1")), true);
    assert.equal(canSeeNewLook(person("account-2")), true);
    assert.equal(canSeeNewLook(person("account-3")), false);
    assert.equal(canSeeNewLook(person("team-1", "someone@team.example.test")), true, "the team keeps it");
  });
});
check("unset adds nobody", () => {
  withServer(server("team", undefined), () => {
    assert.equal(canSeeNewLook(person("account-1")), false);
    assert.equal(canSeeNewLook(person("team-1", "someone@team.example.test")), true);
  });
});
check("only the whole account id counts, and empty entries count for nobody", () => {
  withServer(server("team", "account-1"), () => {
    for (const id of ["account", "account-10", "Account-1", " account-1", ""]) {
      assert.equal(canSeeNewLook(person(id)), false, `id "${id}"`);
    }
    assert.equal(canSeeNewLook(person("account-9", "account-1")), false, "the e-mail is not the account id");
  });
  for (const list of ["", " ", ",", " , "]) {
    withServer(server("team", list), () => {
      for (const id of ["", " ", "account-1"]) assert.equal(canSeeNewLook(person(id)), false, `list "${list}" id "${id}"`);
    });
  }
});
check("the off switch wins over the list", () => {
  for (const look of [undefined, "", "off", "TEAM", "all", "1"]) {
    withServer(server(look, "account-1"), () => {
      assert.equal(canSeeNewLook(person("account-1")), false, `STUDIO_NEW_LOOK=${look}`);
    });
  }
});

check("signup cutoff is inclusive and applies only to signups, with a separate full rollout", () => {
  const since = "2026-12-28T17:00:00Z";
  const user = { ...person("ordinary"), createdAt: new Date(since) };
  const earlier = { ...user, createdAt: new Date(Date.parse(since) - 1) };
  for (const mode of ["signups", "customers", "team", "off", "all", undefined]) {
    withServer({ ...server(mode, "tester"), STUDIO_NEW_LOOK_SINCE: since }, () => {
      assert.equal(canSeeNewLook(user), mode === "signups" || mode === "customers");
      assert.equal(canSeeNewLook(earlier), mode === "customers");
      assert.equal(canSeeNewLook(person("tester")), ["team", "signups", "customers"].includes(mode ?? ""));
    });
  }
});
check("invalid cohort settings cannot activate customers", () => {
  for (const since of [undefined, "", "2026-01-01", "2026-02-31T00:00:00Z", "not-a-date"]) {
    withServer({ ...server("signups", "tester"), STUDIO_NEW_LOOK_SINCE: since }, () => {
      assert.equal(canSeeNewLook({ ...person("customer"), createdAt: new Date("2027-01-01") }), false);
      assert.equal(canSeeNewLook(person("tester")), true);
    });
  }
  withServer({ ...server("signups", undefined), STUDIO_NEW_LOOK_SINCE: "2026-01-01T00:00:00.000Z" }, () => {
    assert.equal(canSeeNewLook(person("unknown")), false);
    assert.equal(canSeeNewLook({ ...person("customer"), createdAt: new Date("2026-01-02") }), true);
  });
});

console.log("redrawn pages");
check("Create and the waiting page get the frame without the row and the strips", () => {
  for (const pathname of ["/dashboard", "/making/job-1"]) assert.equal(isRedrawnPage(pathname), true, pathname);
  for (const pathname of ["/", "/making", "/making-of", "/dashboards", "/video-editor", "/video-creator", "/videoshop", "/stylesheet", "/ai-studio", "/docs", "/admin"]) {
    assert.equal(isRedrawnPage(pathname), false, pathname);
  }
});
check("the inner pages are redrawn: เชื่อม AI invites on red, the ones people work on stand on cream", () => {
  for (const pathname of [
    "/videos", "/styles", "/styles/some-style", "/templates", "/templates/x", "/my-templates", "/brands", "/settings", "/updates",
    "/hero-script", "/pricing", "/mcp/confirm/q1",
  ]) {
    assert.equal(isRedrawnPage(pathname), true, pathname);
    assert.equal(isCreamPage(pathname), true, pathname);
  }
  assert.equal(isRedrawnPage("/mcp"), true);
  assert.equal(isCreamPage("/mcp"), false);
  for (const pathname of ["/mcp/other", "/pricing-old", "/settingsx"]) assert.equal(isRedrawnPage(pathname), false, pathname);
});
check("the finished clip and its edit page are redrawn too, and only the edit page stands on cream", () => {
  for (const pathname of ["/clip/p1", "/clip/p1/edit"]) assert.equal(isRedrawnPage(pathname), true, pathname);
  for (const pathname of ["/clip", "/clips", "/clipboard"]) assert.equal(isRedrawnPage(pathname), false, pathname);
  assert.equal(isCreamPage("/clip/p1/edit"), true);
  for (const pathname of ["/clip/p1", "/clip/edit", "/clip/p1/editor", "/dashboard", "/making/edit"]) assert.equal(isCreamPage(pathname), false, pathname);
});

console.log("what the browser remembers");
check("unknown person, blocked storage and switched-off all give the old look", () => {
  assert.equal(readStudioLook(null), "classic");
  assert.equal(readStudioLook(memoryStorage()), "classic");
  assert.equal(readStudioLook(memoryStorage({ [LOOK_PREFERENCE_KEY]: "poster" })), "classic");
});
check("going back is remembered, also while the switch is off for a while", () => {
  const storage = memoryStorage();
  rememberLookAvailable(storage, true);
  assert.equal(readStudioLook(storage), "poster");
  rememberLookPreference(storage, "classic");
  assert.equal(readStudioLook(storage), "classic");
  rememberLookAvailable(storage, false);
  rememberLookAvailable(storage, true);
  assert.equal(readStudioLook(storage), "classic");
  rememberLookPreference(storage, "poster");
  assert.equal(readStudioLook(storage), "poster");
});
check("admin pages keep the old frame", () => {
  assert.equal(lookForPath("poster", "/admin"), "classic");
  assert.equal(lookForPath("poster", "/admin/revenue"), "classic");
  assert.equal(lookForPath("poster", "/administrator"), "poster");
  assert.equal(lookForPath("poster", "/dashboard"), "poster");
  assert.equal(lookForPath("classic", "/dashboard"), "classic");
});
check("the before-paint script agrees with readStudioLook + lookForPath", () => {
  for (const available of ["1", null]) {
    for (const preference of ["classic", null]) {
      for (const pathname of ["/dashboard", "/admin", "/admin/users", "/administrator"]) {
        const storage = memoryStorage();
        if (available) storage.setItem(LOOK_AVAILABLE_KEY, available);
        if (preference) storage.setItem(LOOK_PREFERENCE_KEY, preference);
        let marked = false;
        new Function("localStorage", "location", "document", LOOK_BEFORE_PAINT_SCRIPT)(
          storage, { pathname }, { documentElement: { setAttribute: () => { marked = true; } } },
        );
        assert.equal(marked, lookForPath(readStudioLook(storage), pathname) === "poster", `${available} ${preference} ${pathname}`);
      }
    }
  }
});

check("before the first paint: a redrawn page starts on its ground, and the editor is held while its address is asked about", () => {
  const marks = (address: string, kept: Record<string, string> = { [LOOK_AVAILABLE_KEY]: "1" }) => {
    const { pathname, search } = new URL(address, "https://studio.invalid");
    const written: Record<string, string> = {};
    new Function("localStorage", "location", "document", LOOK_BEFORE_PAINT_SCRIPT)(
      memoryStorage(kept), { pathname, search }, { documentElement: { setAttribute: (name: string, value: string) => { written[name] = value; } } },
    );
    return written;
  };
  assert.deepEqual(marks("/clip/p1"), { "data-look-pending": "poster redrawn" });
  assert.deepEqual(marks("/clip/p1/edit?t=2"), { "data-look-pending": "poster redrawn cream" });
  assert.deepEqual(marks("/mcp"), { "data-look-pending": "poster redrawn" });
  assert.deepEqual(marks("/videos?projectId=p1"), { "data-look-pending": "poster redrawn cream" });
  for (const address of ["/video-editor?projectId=p1", "/video-editor?ui=v2&projectId=p1&detail=0"]) {
    assert.deepEqual(marks(address), { "data-look-pending": "poster", "data-editor-held": "" }, address);
  }
  for (const address of ["/video-editor", "/video-editor?empty=1", "/video-editor?projectId=", "/ai-studio?projectId=p1"]) {
    assert.deepEqual(marks(address), { "data-look-pending": "poster" }, address);
  }
  assert.deepEqual(marks("/video-editor?projectId=p1", {}), {}, "the old look holds nothing");
  // The detailed editor: the server's HTML is the old one, and who may get the new one does not see it first.
  const DETAILED = "/video-editor?projectId=p1&detail=1";
  const held = (kept: Record<string, string>, address = DETAILED) => "data-editor-held" in marks(address, kept);
  const newLook = { [LOOK_AVAILABLE_KEY]: "1" };
  assert.equal(held({ ...newLook, [NEW_EDITOR_KEY]: "1" }), true);
  assert.equal(held(newLook), true, "nobody has been asked in this browser yet");
  assert.equal(held({ ...newLook, [NEW_EDITOR_KEY]: "0" }), false, "without the new editor nothing is hidden, as before");
  assert.equal(held({ ...newLook, [NEW_EDITOR_KEY]: "0" }, "/video-editor?projectId=p1"), true, "the address without detail=1 goes on as before");
  assert.equal(held({ [NEW_EDITOR_KEY]: "1" }), false, "the old look");
  assert.equal(held({ ...newLook, [LOOK_PREFERENCE_KEY]: "classic", [NEW_EDITOR_KEY]: "1" }), false, "the old look was chosen");
  assert.equal(held({ ...newLook, [NEW_EDITOR_KEY]: "1" }, "/video-editor?detail=1"), false, "no clip in the address");
  assert.deepEqual(marks("/clip/p1", { [LOOK_AVAILABLE_KEY]: "1", [LOOK_PREFERENCE_KEY]: "classic" }), {});
});

console.log("the public pages' switch");
check("STUDIO_NEW_HOME opens the new public pages on their own addresses, or for everyone, and nothing else does", () => {
  for (const value of [undefined, "", "off", "team", "1", "ON", "public"]) {
    withServer({ STUDIO_NEW_HOME: value }, () => assert.equal(newHomeState(), "off", `value ${value}`));
  }
  withServer({ STUDIO_NEW_HOME: " preview " }, () => assert.equal(newHomeState(), "preview"));
  withServer({ STUDIO_NEW_HOME: "on" }, () => assert.equal(newHomeState(), "on"));
});

console.log("the editor's address");
check("the editor page is drawn through its gate", () => {
  assert.match(read("src/app/(dashboard)/video-editor/page.tsx"), /<EditorGate editor=\{/);
});
check("the brand pages come back to the editor itself", () => {
  const brands = ["use-brand-library.ts", "BrandLibraryClient.tsx"].map((file) => read(`src/app/(dashboard)/brands/_components/${file}`)).join("\n");
  assert.ok(!brands.includes("/video-editor?projectId="), "every way back to a clip goes through the one function that says detail=1");
  assert.equal(brands.match(/backToClip\(/g)?.length, 5, "the five ways back");
});

console.log("menu");
const nobody: MenuAccess = {
  isAdmin: false, internalAiTester: false, templateTeam: false, heroScriptAllowed: false, heroScriptPreview: false,
};
const everything: MenuAccess = {
  isAdmin: true, internalAiTester: true, templateTeam: true, heroScriptAllowed: true, heroScriptPreview: true,
};
/** From any redrawn page: the four words of the bar, the profile menu, and the paper tabs of สไตล์และแบรนด์. */
const reachable = (access: MenuAccess, storeOpen: boolean) => new Set([
  ...MENU_SECTIONS.map((section) => section.pages[0]),
  ...pagesInSection("brand", access, storeOpen),
  ...toolPages(access, storeOpen),
  ...profilePages(access),
].map((page) => page.href));

check("four sections with the approved words", () => {
  assert.deepEqual(MENU_SECTIONS.map((section) => section.title), ["สร้าง", "คลิปของฉัน", "สไตล์และแบรนด์", "เชื่อม AI"]);
});
check("every page of the old sidebar is still reachable", () => {
  const sidebar = read("src/components/layout/sidebar.tsx");
  const start = sidebar.indexOf("const userNavItems: SidebarNavItem[] = [");
  const old = [...sidebar.slice(start, sidebar.indexOf("\n];", start)).matchAll(/href:\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(old.length >= 14, `expected the old menu's 14 entries, found ${old.length}`);
  const now = reachable(everything, true);
  assert.deepEqual(old.filter((href) => !now.has(href)), []);
});
check("every entry opens a page that exists", () => {
  const roots = ["src/app/(dashboard)", "src/app/(styles)", "src/app/(docs)"];
  for (const href of reachable(everything, true)) {
    const found = roots.some((root) => {
      try { return readdirSync(path.join(root, href)).includes("page.tsx"); } catch { return false; }
    });
    assert.ok(found, `${href} has no page`);
  }
});
check("access rules are the old sidebar's", () => {
  const plain = reachable(nobody, false);
  for (const href of ["/ai-studio", "/admin", "/hero-script", "/templates", "/my-templates"]) {
    assert.equal(plain.has(href), false, `${href} must stay hidden`);
  }
  for (const href of ["/dashboard", "/video-editor", "/videos", "/styles", "/brands", "/mcp", "/pricing", "/settings", "/docs", "/updates"]) {
    assert.equal(plain.has(href), true, `${href} must be there for everyone`);
  }
  assert.equal(reachable({ ...nobody, templateTeam: true }, false).has("/templates"), true);
  assert.equal(reachable({ ...nobody, templateTeam: true }, false).has("/my-templates"), false);
  assert.equal(reachable(nobody, true).has("/my-templates"), true);
  const script = (access: MenuAccess) => pagesInSection("make", access, true).find((page) => page.href === "/hero-script");
  assert.equal(script({ ...nobody, heroScriptPreview: true })?.tag, "PRO");
  assert.equal(script({ ...nobody, heroScriptAllowed: true })?.tag, undefined);
});
check("old and deep addresses light the right section", () => {
  const cases: Array<[string, string | null]> = [
    ["/dashboard", "make"], ["/video-editor", "make"], ["/hero-script", "make"], ["/video-creator", "make"], ["/content", "make"],
    ["/videos", "clips"],
    ["/styles", "brand"], ["/styles/some-style", "brand"], ["/style", "brand"], ["/templates/x", "brand"], ["/my-templates", "brand"], ["/brands", "brand"],
    ["/mcp", "plug"], ["/mcp/confirm/abc", "plug"],
    ["/pricing", null], ["/settings", null], ["/updates", null], ["/ai-studio", null], ["/stylesheet", null],
  ];
  for (const [pathname, section] of cases) assert.equal(sectionForPath(pathname), section, pathname);
});

check("the finished clip and its edit page belong to คลิปของฉัน", () => {
  for (const pathname of ["/clip/p1", "/clip/p1/edit"]) assert.equal(sectionForPath(pathname), "clips", pathname);
  assert.equal(sectionForPath("/clips"), null);
});
check("the waiting page belongs to สร้าง", () => {
  assert.equal(sectionForPath("/making/job-1"), "make");
  assert.equal(sectionForPath("/making-of"), null);
});
check("the row under the bar says where each word leads", () => {
  assert.deepEqual(
    pagesInSection("make", everything, true).map((page) => [page.href, page.title]),
    [["/dashboard", "สร้างคลิป"], ["/video-editor", "ตัดต่อแบบละเอียด"], ["/hero-script", "เขียนสคริปต์"]],
  );
});

check("an older page without its own entry marks the entry it stands closest to", () => {
  assert.equal(markInRow("/styles/some-style", "/styles"), "page");
  assert.equal(markInRow("/style", "/styles"), "true");
  assert.equal(markInRow("/content", "/hero-script"), "true");
  for (const [pathname, href] of [["/style", "/templates"], ["/content", "/dashboard"], ["/video-creator", "/dashboard"], ["/stylesheet", "/styles"]]) {
    assert.equal(markInRow(pathname, href), undefined, `${pathname} ${href}`);
  }
});
check("the profile menu carries the pages the row of สร้าง had, under the same rules", () => {
  assert.deepEqual(toolPages(nobody, true).map((page) => page.href), ["/video-editor"]);
  assert.deepEqual(toolPages(everything, true).map((page) => [page.href, page.tag]), [["/video-editor", undefined], ["/hero-script", undefined]]);
  assert.equal(toolPages({ ...nobody, heroScriptPreview: true }, true)[1].tag, "PRO");
});

console.log("account line");
check("what is left, in minutes or clips, never below zero", () => {
  assert.equal(allowanceText({ minuteQuota: true, minutesLimit: 15, minutesUsed: 2.4 }), "เหลือ 12 นาที");
  assert.equal(allowanceText({ minuteQuota: true, minutesLimit: 15, minutesUsed: 99 }), "เหลือ 0 นาที");
  assert.equal(allowanceText({ usageLimit: 2, usageCount: 1 }), "เหลือ 1 คลิป");
  assert.equal(allowanceText({ minuteQuota: true }), null, "no limit known: say nothing");
  assert.equal(allowanceText(null), null);
});
check("plan words", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  assert.equal(planText({ plan: "PRO", trialEndsAt: "2026-12-25T00:00:00Z" }, now), "ทดลองใช้ PRO เหลือ 2 วัน");
  assert.equal(planText({ plan: "PRO", trialEndsAt: "2026-12-23T01:00:00Z" }, now), "ทดลองใช้ PRO เหลือ 1 วัน", "a started day counts, as in the old strip");
  assert.equal(planText({ plan: "FREE", trialEndsAt: "2026-12-20T00:00:00Z" }, now), "แพ็กเกจฟรี");
  assert.equal(planText({ plan: "FREE", effectivePlan: "BUSINESS" }, now), "แพ็กเกจ BUSINESS");
});

check("the trial, for the old strip and the menu", () => {
  const now = Date.parse("2026-12-23T00:00:00Z");
  const started = "2026-12-10T00:00:00Z";
  assert.deepEqual(trialState({ plan: "PRO", trialStartedAt: started, trialEndsAt: "2026-12-25T00:00:01Z" }, now), { daysLeft: 3, ended: false });
  assert.deepEqual(trialState({ plan: "FREE", trialStartedAt: started, trialEndsAt: null }, now), { daysLeft: 0, ended: true });
  assert.deepEqual(trialState({ plan: "FREE", trialStartedAt: null, trialEndsAt: null }, now), { daysLeft: 0, ended: false }, "never had one");
  assert.deepEqual(trialState({ plan: "PRO", trialStartedAt: started, trialEndsAt: null }, now), { daysLeft: 0, ended: false }, "pays now");
  assert.deepEqual(trialState({ plan: "FREE", trialStartedAt: started, trialEndsAt: "2026-12-20T00:00:00Z" }, now), { daysLeft: 0, ended: false }, "the server has not turned it back yet");
});

console.log("brand rules");
const css = read("src/components/layout/poster/poster.css");
const token = (name: string) => {
  const value = css.match(new RegExp(`--pk-${name}:\\s*(#[0-9a-f]{6})`))?.[1];
  assert.ok(value, `token --pk-${name}`);
  return value;
};
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
check("letters stand at least 4.5:1 against their ground", () => {
  for (const [text, ground] of [["ink", "paper"], ["paper", "ink"], ["paper", "red-deep"], ["ink", "action"], ["ink", "paper-shade"]]) {
    const ratio = contrast(token(text), token(ground));
    assert.ok(ratio >= 4.5, `${text} on ${ground} is ${ratio.toFixed(2)}`);
  }
});
check("the menu words stand at least 4.5:1 on the red bar", () => {
  const ratio = contrast(token("ink"), token("red"));
  assert.ok(ratio >= 4.5, `ink on red is ${ratio.toFixed(2)}`);
});
check("no violet and no emoji in the new frame", () => {
  const dir = "src/components/layout/poster";
  for (const file of readdirSync(dir)) {
    const source = read(path.join(dir, file));
    assert.doesNotMatch(source, /(?:bg|text|border|ring|from|to|via)-(?:violet|purple|indigo|fuchsia)-|8b5cf6|6c4cf4/i, file);
    assert.doesNotMatch(source, /\p{Extended_Pictographic}/u, file);
  }
});

console.log(`verify-studio-look: PASS (${passed} checks)`);
