/**
 * HERO-206: AI Templates funnel telemetry + dashboard free-template card.
 * Pure-logic checks plus source wiring checks (no DB, no network).
 *
 *   npx tsx scripts/verify-hero-206-template-funnel.ts
 */
import { readFileSync } from "node:fs";
import {
  isCountableDownload,
  summarizeTemplateFunnel,
  TEMPLATE_FUNNEL_EVENTS as E,
  type TemplateFunnelRow,
} from "../src/lib/ai-template-funnel";

let failed = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === undefined ? "" : "  " + JSON.stringify(detail)}`);
  if (!ok) failed++;
}
const src = (p: string) => readFileSync(p, "utf8");
const row = (name: string, who: { u?: string; s?: string; role?: string }, status: string | null = null): TemplateFunnelRow =>
  ({ name, status, userId: who.u ?? null, sessionId: who.s ?? null, role: who.u ? (who.role ?? "USER") : null });

// ── 1. Funnel summary ─────────────────────────────────────────────
const rows: TemplateFunnelRow[] = [
  // anonymous visitor: list twice in one session + detail
  row(E.listView, { s: "anon1" }), row(E.listView, { s: "anon1" }), row(E.detailView, { s: "anon1" }),
  // customer A: full funnel, plus a failed retry download
  row(E.listView, { u: "a", s: "sa" }), row(E.detailView, { u: "a", s: "sa" }),
  row(E.unlockClick, { u: "a", s: "sa" }), row(E.unlock, { u: "a" }, "ok"),
  row(E.download, { u: "a" }, "ok"), row(E.download, { u: "a" }, "http_503"),
  // customer B: unlock refused (insufficient) — must NOT reach "unlock"
  row(E.listView, { u: "b" }), row(E.detailView, { u: "b" }), row(E.unlockClick, { u: "b" }),
  row(E.unlock, { u: "b" }, "insufficient"),
  // team account: excluded everywhere
  row(E.listView, { u: "t", role: "ADMIN" }), row(E.unlock, { u: "t", role: "ADMIN" }, "ok"),
  row(E.starterCard, { u: "t", role: "ADMIN" }, "shown"),
  // starter card
  row(E.starterCard, { u: "a" }, "shown"), row(E.starterCard, { u: "a" }, "shown"),
  row(E.starterCard, { u: "a" }, "claimed"), row(E.starterCard, { u: "b" }, "shown"),
  row(E.starterCard, { u: "b" }, "dismissed"),
  // no actor at all: ignored
  row(E.listView, {}),
];
const sum = summarizeTemplateFunnel(rows);
const step = (k: string) => sum.steps.find(s => s.key === k)!;
check("steps are ordered list→detail→click→unlock→download",
  sum.steps.map(s => s.key).join(",") === "list,detail,click,unlock,download", sum.steps.map(s => s.key));
check("list counts distinct actors, anon by session, ADMIN excluded", step("list").actors === 3, step("list"));
check("list signedIn counts only users", step("list").signedIn === 2, step("list"));
check("detail = 3", step("detail").actors === 3, step("detail"));
check("click = 2", step("click").actors === 2, step("click"));
check("unlock counts only status ok (B insufficient, ADMIN dropped)", step("unlock").actors === 1, step("unlock"));
check("download counts only ok, once per user", step("download").actors === 1, step("download"));
check("starter card shown/claimed/dismissed distinct, ADMIN excluded",
  sum.starterCard.shown === 2 && sum.starterCard.claimed === 1 && sum.starterCard.dismissed === 1, sum.starterCard);
check("starter card events stay out of the step counts",
  sum.steps.every(s => s.actors <= 3));
const empty = summarizeTemplateFunnel([]);
check("empty input → all zeros", empty.steps.every(s => s.actors === 0 && s.signedIn === 0)
  && empty.starterCard.shown === 0);

// ── 2. Download counting ──────────────────────────────────────────
check("GET without Range counts", isCountableDownload("GET", null));
check("GET first Range chunk counts", isCountableDownload("GET", "bytes=0-"));
check("GET later Range chunk skipped", !isCountableDownload("GET", "bytes=1048576-"));
check("HEAD skipped", !isCountableDownload("HEAD", null));

// ── 3. No PII in event properties ────────────────────────────────
const emitters = [
  "src/app/api/templates/[slug]/unlock/route.ts",
  "src/app/api/templates/[slug]/download/route.ts",
  "src/components/templates/TemplateDetails.tsx",
  "src/components/templates/use-unlock.ts",
  "src/components/templates/TemplateGallery.tsx",
  "src/components/dashboard/template-starter-card.tsx",
].map(src).join("\n");
check("funnel emitters never send email/name/balance", !/properties:[^\n]*(email|name:|balance)/i.test(emitters));

// ── 4. Wiring ─────────────────────────────────────────────────────
const unlock = src("src/app/api/templates/[slug]/unlock/route.ts");
check("unlock route records template_unlock with the outcome",
  /recordTemplateFunnelEvent\(session\.viewer\.id, TEMPLATE_FUNNEL_EVENTS\.unlock/.test(unlock)
  && /result\.body\.ok \? "ok" : result\.body\.error/.test(unlock));
const download = src("src/app/api/templates/[slug]/download/route.ts");
check("download route records template_download once per fetch",
  /isCountableDownload\(request\.method/.test(download) && /TEMPLATE_FUNNEL_EVENTS\.download/.test(download));
const server = src("src/lib/ai-template-funnel.server.ts");
check("server emitter swallows errors (telemetry never fails an unlock)", /catch \{/.test(server));
check("admin read joins user role for the ADMIN exclusion", /user: \{ select: \{ role: true \} \}/.test(server));
check("gallery emits list view", /TEMPLATE_FUNNEL_EVENTS\.listView/.test(src("src/components/templates/TemplateGallery.tsx")));
const details = src("src/components/templates/TemplateDetails.tsx");
check("detail page emits detail view + unlock clicks",
  /TEMPLATE_FUNNEL_EVENTS\.detailView/.test(details) && /click\("signin"\)/.test(details)
  && /click\("open"\)/.test(details) && /click\("topup"\)/.test(details));

const starter = src("src/app/api/templates/starter/route.ts");
check("starter route hides the card after any unlock",
  /aiTemplateUnlock\.findFirst\(\{ where: \{ userId: session\.viewer\.id \}/.test(starter) && /if \(owned\) return reply\(none\)/.test(starter));
check("starter route offers only free templates", /item\.price === 0/.test(starter));
check("starter route requires a signed-in session", /templateSession\(\)/.test(starter) && /status !== 200\) return reply\(none\)/.test(starter));
const card = src("src/components/dashboard/template-starter-card.tsx");
check("card claims through the existing unlock endpoint at price 0",
  /"\/api\/templates\/" \+ item\.slug \+ "\/unlock"/.test(card) && /expectedPrice: 0/.test(card));
check("card keeps a confirm step before claiming", /phase: "confirm"/.test(card) && /ยืนยันรับฟรี/.test(card));
check("card is dismissible and remembers it", /STARTER_CARD_DISMISS_KEY/.test(card) && /localStorage\.setItem/.test(card));
const dash = src("src/components/dashboard/classic-dashboard.tsx");
check("dashboard mounts the card for non-admin accounts", /!isAdmin && showLegacyBlocks && <TemplateStarterCard \/>/.test(dash));
const adminPage = src("src/app/(dashboard)/admin/templates/page.tsx");
check("admin templates page reads the funnel only after the admin check",
  /const funnel = initial \? await readTemplateFunnel\(\)/.test(adminPage));

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nAll HERO-206 checks passed");
