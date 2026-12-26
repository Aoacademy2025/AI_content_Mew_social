// The first minute of a new account.
//
// A new person's first page fires several signed-in requests at once, and Clerk's
// `user.created` webhook arrives in the same second. All of them may create the
// account. This proves, with the REAL `getCurrentUser()` and the REAL webhook
// handler against a throwaway SQLite DB, that none of them ever answers with the
// account as it looks before its trial.
//
// How: the first request ("lead") runs step by step. At one chosen step — before or
// after any of its database calls — a second request ("guest") of the same person
// runs from start to finish. Every step gets its own run and its own new account, so
// every way the two can cross is tried, and no timing decides the result.
//
// Only Clerk, the webhook signature and the request-scoped Next helpers are stubbed.
//
// Run: npm run verify:signup-trial-race
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import type { PrismaClient, User } from "@prisma/client";

const dir = mkdtempSync(join(tmpdir(), "signup-trial-race-"));
process.env.DATABASE_URL = `file:${join(dir, "test.db")}`;
process.env.CREDITS_LIVE = "0";
process.env.CLERK_WEBHOOK_SECRET = "test-only";
process.env.ADMIN_EMAILS = "boss@example.test";
delete process.env.MCP_SERVICE_SECRET;
delete process.env.HERO_VOICE_CANARY_EXECUTION_MODE;

type Subject = {
  getCurrentUser: () => Promise<User | null>;
  POST: (request: unknown) => Promise<Response>;
  hashTrialEmail: (email: string) => string;
};
type Person = { clerkId: string; email: string; ref?: string };
const shared = globalThis as unknown as { prisma: unknown; __signupPerson: Person };

async function loadSubject(): Promise<Subject> {
  const cacheDir = resolve("node_modules/.cache/verify-signup-trial-race");
  mkdirSync(cacheDir, { recursive: true });
  const outfile = join(cacheDir, `subject-${process.pid}.cjs`);
  await build({
    stdin: {
      contents: `
        export { getCurrentUser } from "@/lib/clerk-auth";
        export { POST } from "@/app/api/clerk-webhook/route";
        export { hashTrialEmail } from "@/lib/trial";
      `,
      resolveDir: process.cwd(),
      sourcefile: "verify-signup-trial-race-entry.ts",
      loader: "ts",
    },
    bundle: true,
    outfile,
    platform: "node",
    format: "cjs",
    packages: "external",
    logLevel: "error",
    plugins: [{
      name: "signup-trial-race",
      setup(builder) {
        builder.onResolve({ filter: /^@\// }, ({ path: specifier }) => {
          const base = resolve("src", specifier.slice(2));
          for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base]) {
            if (existsSync(candidate)) return { path: candidate };
          }
          throw new Error(`cannot resolve ${specifier}`);
        });
        builder.onResolve(
          { filter: /^(server-only|next\/headers|@clerk\/nextjs\/server|svix)$/ },
          ({ path: specifier }) => ({ path: specifier, namespace: "stub" }),
        );
        const stubs: Record<string, string> = {
          "server-only": "export {};",
          "next/headers": `
            export const cookies = async () => ({ get: (name) => name === "aff_ref" && globalThis.__signupPerson.ref
              ? { value: globalThis.__signupPerson.ref } : undefined });
            export const headers = async () => new Headers();`,
          "@clerk/nextjs/server": `
            export const auth = async () => ({ userId: globalThis.__signupPerson.clerkId });
            export const currentUser = async () => ({
              id: globalThis.__signupPerson.clerkId, firstName: "New", lastName: "Person", imageUrl: null,
              primaryEmailAddressId: "primary",
              emailAddresses: [{ id: "primary", emailAddress: globalThis.__signupPerson.email,
                verification: { status: "verified" } }],
            });`,
          svix: "export class Webhook { verify(body) { return JSON.parse(body); } }",
        };
        builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path: specifier }) => ({ contents: stubs[specifier] }));
      },
    }],
  });
  return createRequire(resolve("package.json"))(outfile) as Subject;
}

/** Runs one guest request when the lead reaches step `at`; counts the steps either way. */
const crossing = { at: -1, step: 0, busy: false, guest: async () => {} };

async function reachStep(): Promise<void> {
  if (crossing.busy || crossing.step++ !== crossing.at) return;
  crossing.busy = true;
  try { await crossing.guest(); } finally { crossing.busy = false; }
}

function stepped<T>(run: () => PromiseLike<T>): Promise<T> {
  return (async () => {
    await reachStep();
    try { return await run(); } finally { await reachStep(); }
  })();
}

/**
 * The same client, with a step before and after every database call. A call handed to a batch
 * `$transaction([...])` is never awaited by itself, so there the batch as a whole is one step:
 * exactly what another connection can see.
 */
function steppedClient(client: PrismaClient): unknown {
  const model = (delegate: object) => new Proxy(delegate, {
    get(target, key) {
      const method = Reflect.get(target, key);
      if (typeof method !== "function") return method;
      return (...args: unknown[]) => {
        const query = method.apply(target, args) as PromiseLike<unknown>;
        return new Proxy(query, {
          get(inner, innerKey) {
            const value = Reflect.get(inner, innerKey);
            const chain = () => stepped(() => inner);
            if (innerKey === "then") return (ok: never, no: never) => chain().then(ok, no);
            if (innerKey === "catch") return (no: never) => chain().catch(no);
            if (innerKey === "finally") return (done: never) => chain().finally(done);
            return typeof value === "function" ? value.bind(inner) : value;
          },
        });
      };
    },
  });
  return new Proxy(client, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (key === "$transaction") {
        return (...args: unknown[]) => stepped(() => (value as (...a: unknown[]) => Promise<unknown>).apply(target, args));
      }
      if (typeof key === "string" && !/^[$_]/.test(key) && value && typeof value === "object") return model(value);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function main() {
  execSync("npx prisma db push --skip-generate", { stdio: "ignore", env: process.env });
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
  shared.prisma = steppedClient(prisma);
  const subject = await loadSubject();

  const failures: string[] = [];
  let checks = 0;
  const check = (label: string, body: () => void) => {
    checks += 1;
    try { body(); } catch (error) { failures.push(`${label}: ${(error as Error).message.split("\n")[0]}`); }
  };

  let serial = 0;
  const newPerson = (over: Partial<Person> = {}): Person => {
    serial += 1;
    return { clerkId: `clerk_${serial}`, email: `new-${serial}@example.test`, ...over };
  };
  const webhook = async (person: Person): Promise<null> => {
    const response = await subject.POST(new Request("https://studio.test/api/clerk-webhook", {
      method: "POST",
      body: JSON.stringify({ type: "user.created", data: {
        id: person.clerkId, email_addresses: [{ id: "primary", email_address: person.email }],
        primary_email_address_id: "primary", first_name: "New", last_name: "Person", image_url: null,
        public_metadata: {},
      } }),
    }));
    assert.equal(response.status, 200, "the webhook is accepted");
    return null;
  };
  const page = async (): Promise<User | null> => subject.getCurrentUser();
  const requests = { page: () => page(), webhook: (person: Person) => webhook(person) };
  const DAY = 86_400_000;

  const assertOnTrial = (user: User | null) => {
    assert.ok(user, "the request is answered with an account");
    assert.equal(user.plan, "PRO", "the answer says PRO");
    assert.ok(user.trialStartedAt && user.trialEndsAt, "the answer carries the trial");
    assert.equal(user.trialEndsAt.getTime() - user.trialStartedAt.getTime(), 7 * DAY);
    assert.equal(user.planExpiresAt?.getTime(), user.trialEndsAt.getTime());
    assert.equal(user.usageLimit, 100, "the answer carries the PRO usage window");
  };

  /** Runs lead and guest across each other at every step the lead has. Returns how many there were. */
  async function crossEverywhere(input: {
    label: string;
    lead: keyof typeof requests;
    guest: keyof typeof requests;
    prepare?: (person: Person) => Promise<void>;
    person?: Partial<Person> | (() => Partial<Person>);
    answer: (user: User | null) => void;
    stored?: (user: User, person: Person) => Promise<void> | void;
  }): Promise<number> {
    for (let at = 0; ; at += 1) {
      const person = newPerson(typeof input.person === "function" ? input.person() : input.person);
      shared.__signupPerson = person;
      await input.prepare?.(person);
      let crossed = false;
      let guest: User | null = null;
      Object.assign(crossing, { at, step: 0, busy: false, guest: async () => {
        crossed = true;
        guest = await requests[input.guest](person);
      } });
      const label = `${input.label}, ${input.guest} inside ${input.lead} at step ${at}`;
      let lead: User | null = null;
      try {
        lead = await requests[input.lead](person);
      } catch (error) {
        failures.push(`${label}: a request failed: ${(error as Error).message.split("\n").pop()}`);
      }
      crossing.at = -1;
      if (!crossed) return at;
      if (input.guest === "page") check(`${label}, the guest`, () => input.answer(guest));
      if (input.lead === "page") check(`${label}, the lead`, () => input.answer(lead));
      const rows = await prisma.user.findMany({ where: { email: person.email } });
      check(`${label}, one account`, () => assert.equal(rows.length, 1));
      check(`${label}, linked`, () => assert.equal(rows[0]?.clerkId, person.clerkId));
      check(`${label}, what is stored`, () => input.answer(rows[0] ?? null));
      const used = await prisma.usedTrialEmail.count({ where: { emailHash: subject.hashTrialEmail(person.email) } });
      check(`${label}, the e-mail's one trial is used`, () => assert.equal(used, 1));
      if (rows[0] && input.stored) await input.stored(rows[0], person);
    }
  }

  // 1. A new person: whoever wins, everybody answers "PRO, trial".
  for (const lead of ["page", "webhook"] as const) {
    for (const guest of ["page", "webhook"] as const) {
      const steps = await crossEverywhere({ label: "new person", lead, guest, answer: assertOnTrial });
      check(`new person, ${guest} inside ${lead}`, () => assert.ok(steps >= 4, `only ${steps} steps were crossed`));
    }
  }

  // 2. An e-mail that had its trial (account deleted, signed up again): never a second one.
  for (const guest of ["page", "webhook"] as const) {
    await crossEverywhere({
      label: "used e-mail",
      lead: "page",
      guest,
      prepare: async (person) => {
        await prisma.usedTrialEmail.create({ data: { emailHash: subject.hashTrialEmail(person.email) } });
      },
      answer: (user) => {
        assert.ok(user);
        assert.equal(user.plan, "FREE", "no second trial");
        assert.equal(user.trialStartedAt, null);
        assert.equal(user.trialEndsAt, null);
        assert.equal(user.usageLimit, 2, "the FREE usage window");
      },
    });
  }

  // 3. A Bundle bought before the account existed is claimed by every answer.
  await crossEverywhere({
    label: "bundle buyer",
    lead: "page",
    guest: "page",
    prepare: async (person) => {
      await prisma.bundleEntitlement.create({ data: {
        email: person.email, grantId: `grant-${person.clerkId}`, status: "ACTIVE",
        accessEndsAt: new Date(Date.now() + 30 * DAY), billingPeriod: "monthly", amountThb: 1,
        lastEventId: `event-${person.clerkId}`, eventOccurredAt: new Date(),
      } });
    },
    answer: (user) => {
      assert.equal(user?.plan, "PRO");
      assert.ok(user?.trialStartedAt, "the trial is on the row");
      assert.equal(user?.bundleStatus, "ACTIVE", "the Bundle is claimed");
    },
  });

  // 4. The affiliate stamp of a first page load, and the admin rule, for every page that answers.
  await crossEverywhere({
    label: "affiliate", lead: "page", guest: "page", person: { ref: "partner1" },
    answer: (user) => { assertOnTrial(user); assert.equal(user?.affiliateRefCode, "partner1"); },
  });
  for (const guest of ["page", "webhook"] as const) {
    await crossEverywhere({
      label: "team member", lead: "page", guest,
      person: () => ({ email: `team-${serial}@aoacademy.co` }),
      answer: (user) => { assertOnTrial(user); assert.equal(user?.role, "ADMIN"); },
    });
  }

  // 5. The account and its trial are one step: when the trial cannot be written, no account
  //    without a trial stays behind, and the next request starts clean.
  await prisma.$executeRawUnsafe(
    "CREATE TRIGGER refuse_trial BEFORE INSERT ON UsedTrialEmail BEGIN SELECT RAISE(ABORT, 'refused'); END",
  );
  const unlucky = newPerson();
  shared.__signupPerson = unlucky;
  await page().catch(() => null);
  const leftover = await prisma.user.findUnique({ where: { email: unlucky.email } });
  check("trial cannot be written", () => assert.equal(leftover, null, "no half-made account is left"));
  await prisma.$executeRawUnsafe("DROP TRIGGER refuse_trial");
  const retried = await page();
  check("trial cannot be written, next request", () => assertOnTrial(retried));

  // 6. The crowd a first page really sends, all at once.
  for (let round = 0; round < 5; round += 1) {
    const person = newPerson();
    shared.__signupPerson = person;
    const answers = await Promise.all([page(), webhook(person), page(), page(), page(), webhook(person), page(), page()]);
    answers.forEach((user, index) => {
      if (index !== 1 && index !== 5) check(`crowd ${round}, request ${index}`, () => assertOnTrial(user));
    });
  }

  await prisma.$disconnect();
  if (failures.length) {
    console.error(failures.map((line) => `✗ ${line}`).join("\n"));
    console.error(`\nverify-signup-trial-race: ${failures.length} of ${checks} checks failed`);
    process.exit(1);
  }
  console.log(`verify-signup-trial-race: PASS (${checks} checks)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
