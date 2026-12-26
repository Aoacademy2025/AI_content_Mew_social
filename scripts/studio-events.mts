/**
 * What the pages of the new look count (redesign step 3), and that nothing else is in it: the browser checks give every
 * body that reached `/api/telemetry` to `eventReader`, and ask at their end. An event that is not in the list below, a
 * value that is not one of a few known ones, Thai words, an address, a file name or an id makes the check fail.
 */
import assert from "node:assert/strict";
import { CREATE_EXAMPLES } from "../src/lib/create-page";

/** Put in every text the page is given or a person types: it must not be found in any event. */
export const MARKER = "secretmarker";

type Rule = (value: unknown) => boolean;
const oneOf = (...allowed: unknown[]): Rule => (value) => allowed.includes(value);
const number: Rule = (value) => Number.isInteger(value) && Number(value) >= 0 && Number(value) < 100_000;
const orNull = (rule: Rule): Rule => (value) => value === null || rule(value);
const boolean = oneOf(true, false);
const plan = oneOf("FREE", "PRO", "BUSINESS");
/** The code of a refusal, as the server writes them. */
const code: Rule = (value) => typeof value === "string" && /^[A-Za-z][A-Za-z_]{2,39}$/.test(value);
const waiting = { state: oneOf("loading", "queue", "working", "long", "offline", "failed", "canceled", "done", "missing"), step: number };

/** The table of the plan, then the events of the frame around the pages, which are older. */
const EVENTS: Record<string, Record<string, Rule>> = {
  create_page_viewed: { state: oneOf("ready", "ended", "quota"), tiles: oneOf("with_ai_images", "without_ai_images"), lastClip: boolean },
  editor_create_engaged: { what: oneOf("tile", "typing", "pictures", "script-help", "own-clip", "voice", "more") },
  editor_create_pressed: { tile: oneOf(...Object.keys(CREATE_EXAMPLES), "last", "catalog"), aiImages: orNull(boolean), asksCredits: boolean },
  editor_create_refused: { reason: code },
  create_more_opened: {},
  create_more_changed: { row: oneOf("pictures", "pictureCount", "music", "voiceSpeed", "transition") },
  create_script_help_used: { length: number },
  making_viewed: waiting,
  making_canceled: waiting,
  making_retried: waiting,
  clip_slip_pressed: { kind: oneOf("ready", "failed") },
  grant_expiry_banner_viewed: { surface: oneOf("dashboard"), plan, daysLeft: number },
  grant_expiry_banner_clicked: { surface: oneOf("dashboard"), plan, daysLeft: number },
  paywall_shown: { surface: oneOf("first_clip_convert"), plan, daysLeft: orNull(number) },
};

type Sent = { name: string; path?: unknown; sessionId?: unknown; properties?: Record<string, unknown> | null } & Record<string, unknown>;

export function eventReader() {
  const bodies: string[] = [];
  const all = () => bodies.flatMap((raw) => {
    const body = JSON.parse(raw) as Sent | { events: Sent[] };
    return Array.isArray(body.events) ? body.events as Sent[] : [body as Sent];
  });
  return {
    /** Each body as the server gets it. */
    keep: (raw: string) => { bodies.push(raw); },
    all,
    /** `names`: these must be among them, so that a check that hears nothing does not pass. */
    check(names: string[]) {
      const wrong: string[] = [];
      for (const { name, path, sessionId, properties, ...more } of all()) {
        const say = (what: string) => wrong.push(`${name}: ${what}`);
        // Older than these pages. The first is sent by every page: its path is the address that answered 401. The second by the old dashboard.
        if (name === "auth_request_recovery" || name === "return_loop_viewed") continue;
        const rules = EVENTS[name];
        if (!rules) { say("is not in the list"); continue; }
        for (const [key, value] of Object.entries(properties ?? {})) if (!rules[key]?.(value)) say(`${key} = ${JSON.stringify(value)}`);
        for (const key of Object.keys(rules)) if (!(key in (properties ?? {}))) say(`${key} is missing`);
        if (typeof path !== "string" || !/^\/[a-z-]*$/.test(path)) say(`path = ${JSON.stringify(path)}`);
        if (sessionId !== null && !/^[0-9a-f-]{36}$/.test(String(sessionId))) say(`sessionId = ${JSON.stringify(sessionId)}`);
        for (const [key, value] of Object.entries(more)) {
          const usual = { category: "product", source: "client", step: properties?.surface }[key];
          if (usual === undefined || value !== usual) say(`${key} = ${JSON.stringify(value)}`);
        }
      }
      const found = new Set(all().map(({ name }) => name));
      for (const name of names) if (!found.has(name)) wrong.push(`${name}: was never sent`);
      // The same once more on the bare text, whatever field it is in.
      for (const raw of bodies) if (/[\u0E00-\u0E7F]|secretmarker|@|\.(mp[34]|jpe?g|png|webp|svg|mov)\b|(job|project|person|brand|clip)-\d/i.test(raw)) wrong.push(`somebody's words, a file or an id: ${raw}`);
      assert.deepEqual([...new Set(wrong)], [], "what is counted");
      console.log(`  ok  ${all().length} events reached the server, of ${found.size} kinds: no script, topic, title, file, address or id in them`);
    },
  };
}
