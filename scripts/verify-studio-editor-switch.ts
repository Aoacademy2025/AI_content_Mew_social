/**
 * Who gets the new detailed editor (`STUDIO_NEW_EDITOR`): what the server answers for an account, that only an answer of
 * now counts, what the browser remembers of it, and that it counts only in the new look.
 * Run: node --conditions=react-server --import tsx scripts/verify-studio-editor-switch.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canUseNewEditor } from "../src/lib/studio-editor.server";
import { LOOK_AVAILABLE_KEY, LOOK_PREFERENCE_KEY } from "../src/lib/studio-look";
import { canSeeNewLook } from "../src/lib/studio-look.server";
import { askNewEditor, NEW_EDITOR_KEY, newEditorKnown, rememberNewEditor } from "../src/lib/use-studio-look";

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed += 1; console.log(`  ok  ${name}`); };
const checkLater = async (name: string, run: () => Promise<void>) => { await run(); passed += 1; console.log(`  ok  ${name}`); };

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
const TEAM = person("team-1", "colleague@team.example.test");
const NAMED = person("named-1");
const CUSTOMER = person("customer-1");
const server = (switchValue: string | undefined, accounts?: string) => ({
  STUDIO_NEW_EDITOR: switchValue,
  STUDIO_NEW_LOOK: "customers",
  STUDIO_NEW_LOOK_SINCE: undefined,
  STUDIO_NEW_LOOK_ACCOUNTS: accounts,
  INTERNAL_AI_ALLOWED_DOMAINS: "team.example.test",
  INTERNAL_AI_ALLOWED_EMAILS: undefined,
});

console.log("the server");
check("unset, empty or a word it does not know: nobody, the team included", () => {
  for (const value of [undefined, "", " ", "off", "0", "1", "true", "all", "signups", "TEAM", "Customers", "team,customers"]) {
    withServer(server(value, NAMED.id), () => {
      for (const one of [TEAM, NAMED, CUSTOMER]) assert.equal(canUseNewEditor(one), false, `${value} for ${one.id}`);
    });
  }
});
check("team: the team and the named accounts, and no customer", () => {
  for (const value of ["team", " team "]) {
    withServer(server(value, ` other-1 , ${NAMED.id},,`), () => {
      assert.equal(canUseNewEditor(TEAM), true);
      assert.equal(canUseNewEditor(NAMED), true);
      assert.equal(canUseNewEditor(CUSTOMER), false);
      assert.equal(canUseNewEditor(person("named")), false, "only the whole id counts");
      assert.equal(canUseNewEditor(person("")), false, "an empty entry is nobody");
    });
  }
});
check("team without named accounts", () => {
  withServer(server("team"), () => {
    assert.equal(canUseNewEditor(TEAM), true);
    assert.equal(canUseNewEditor(NAMED), false);
  });
});
check("customers: everyone", () => {
  withServer(server("customers"), () => {
    for (const one of [TEAM, NAMED, CUSTOMER]) assert.equal(canUseNewEditor(one), true);
  });
});
check("\"team\" means the same people here as for the new look", () => {
  for (const accounts of [undefined, "", ` ${NAMED.id} `, `x,${NAMED.id}`, "named-10"]) {
    withServer({ ...server("team", accounts), STUDIO_NEW_LOOK: "team" }, () => {
      for (const one of [TEAM, NAMED, CUSTOMER, person(""), person("named-10")]) {
        assert.equal(canUseNewEditor(one), canSeeNewLook(one), `${one.id} with ${accounts}`);
      }
    });
  }
});
check("the account's answer carries it, and the browser never sees the switch itself", () => {
  const route = read("src/app/api/user/me/route.ts");
  assert.match(route, /newEditorAvailable: canUseNewEditor\(authUser\)/);
  for (const file of ["src/app/api/user/me/route.ts", "src/lib/studio-editor.server.ts", "src/lib/use-studio-look.ts"]) {
    assert.doesNotMatch(read(file), /NEXT_PUBLIC_STUDIO_NEW_EDITOR/);
  }
  assert.match(read("src/lib/studio-editor.server.ts"), /^import "server-only";/m);
});

console.log("the browser");
/** A browser that remembers these things, until it is put back. `denied`: it lets nobody look. */
function stay(stored: Record<string, string> | "denied") {
  const data = new Map(Object.entries(stored === "denied" ? {} : stored));
  const localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  };
  const window = stored === "denied" ? { get localStorage() { throw new Error("denied"); } } : { localStorage };
  Object.defineProperty(globalThis, "window", { value: window, configurable: true });
  return Object.assign(() => { Reflect.deleteProperty(globalThis, "window"); }, { data });
}
function inBrowser(stored: Record<string, string> | "denied", run: (data: Map<string, string>) => void) {
  const putBack = stay(stored);
  try { run(putBack.data); } finally { putBack(); }
}
const NEW_LOOK = { [LOOK_AVAILABLE_KEY]: "1" };
check("never asked, yes and no are three things", () => {
  inBrowser(NEW_LOOK, () => assert.equal(newEditorKnown(), null));
  inBrowser({ ...NEW_LOOK, [NEW_EDITOR_KEY]: "1" }, () => assert.equal(newEditorKnown(), true));
  inBrowser({ ...NEW_LOOK, [NEW_EDITOR_KEY]: "0" }, () => assert.equal(newEditorKnown(), false));
  inBrowser({ ...NEW_LOOK, [NEW_EDITOR_KEY]: "something" }, () => assert.equal(newEditorKnown(), null));
  inBrowser({}, () => assert.equal(newEditorKnown(), null, "an empty browser has not chosen the old look"));
});
check("the old look has the old editor, whatever the switch says, and nothing is waited for", () => {
  for (const known of [{ [NEW_EDITOR_KEY]: "1" }, { [NEW_EDITOR_KEY]: "0" }]) {
    inBrowser(known, () => assert.equal(newEditorKnown(), false, "may not see the new look"));
  }
  for (const known of [{}, { [NEW_EDITOR_KEY]: "1" }, { [NEW_EDITOR_KEY]: "0" }] as Record<string, string>[]) {
    inBrowser({ ...NEW_LOOK, [LOOK_PREFERENCE_KEY]: "classic", ...known }, () => assert.equal(newEditorKnown(), false, "went back to the old look"));
  }
  inBrowser("denied", () => assert.equal(newEditorKnown(), false, "a browser that remembers nothing"));
});
check("an answer is remembered, and a later one takes its place", () => {
  inBrowser({ ...NEW_LOOK }, (data) => {
    rememberNewEditor(true);
    assert.equal(newEditorKnown(), true);
    rememberNewEditor(false);
    assert.equal(newEditorKnown(), false);
    assert.equal(data.get(LOOK_AVAILABLE_KEY), "1", "the look is left alone");
  });
  inBrowser("denied", () => rememberNewEditor(true));
});

console.log("the question");
/** What the browser says and remembers after the server has answered this. Null: it did not. */
async function asked(stored: Record<string, string> | "denied", me: Record<string, unknown> | null) {
  const { fetch } = globalThis;
  let questions = 0;
  globalThis.fetch = async () => {
    questions += 1;
    if (!me) throw new TypeError("no network");
    return Response.json(me);
  };
  const putBack = stay(stored);
  try {
    const says = await askNewEditor();
    assert.equal(questions, 1, "the server is asked each time");
    return { says, look: putBack.data.get(LOOK_AVAILABLE_KEY) ?? null, editor: putBack.data.get(NEW_EDITOR_KEY) ?? null };
  } finally {
    putBack();
    globalThis.fetch = fetch;
  }
}
const MAY = { newLookAvailable: true, newEditorAvailable: true };
const YES = { ...NEW_LOOK, [NEW_EDITOR_KEY]: "1" };
void (async () => {
  await checkLater("only a yes of now is a yes, whatever is remembered, and it is remembered", async () => {
    for (const stored of [{}, YES, { ...NEW_LOOK, [NEW_EDITOR_KEY]: "0" }]) {
      assert.deepEqual(await asked(stored, MAY), { says: true, look: "1", editor: "1" });
      assert.deepEqual(await asked(stored, { newLookAvailable: true }), { says: false, look: "1", editor: "0" });
      assert.deepEqual(await asked(stored, { newEditorAvailable: true }), { says: false, look: null, editor: "1" });
    }
  });
  await checkLater("no answer is a no, and nothing is forgotten", async () => {
    assert.deepEqual(await asked(YES, null), { says: false, look: "1", editor: "1" });
    assert.deepEqual(await asked({}, null), { says: false, look: null, editor: null });
  });
  await checkLater("a yes does not count in the old look", async () => {
    assert.equal((await asked({ ...YES, [LOOK_PREFERENCE_KEY]: "classic" }, MAY)).says, false);
    assert.equal((await asked("denied", MAY)).says, false);
  });

  console.log(`\n${passed} checks passed`);
})().catch((error) => { console.error(error); process.exit(1); });
