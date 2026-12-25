/**
 * The new home page (`STUDIO_NEW_HOME`): the switch, the prices it hands to the page, its words and its files.
 * No database is read: the two questions to it are answered here.
 * Run: npm run verify:home
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { STORIES, questions, sentences, spokenAt, thaiPeriod, wholeLength } from "../src/components/home/home-words";
import { homeData } from "../src/components/home/home-data.server";
import { invalidatePlanConfigCache } from "../src/lib/plan-config";
import { prisma } from "../src/lib/prisma";
import { PROOF_NUMBERS } from "../src/lib/proof-numbers";

const read = (file: string) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const HOME = "src/components/home";
const sources = readdirSync(HOME).filter((file) => /\.tsx?$/.test(file) && file !== "drawings.ts");
const all = sources.map((file) => read(path.join(HOME, file))).join("\n");
let passed = 0;
async function check(name: string, run: () => void | Promise<void>) { await run(); passed += 1; console.log(`  ok  ${name}`); }

async function main() {
  await check("the old page stays on / until the switch says on", () => {
    const page = read("src/app/page.tsx");
    assert.match(page, /return newHomeState\(\) === "on" \? <NewHome \/> : OldHome\(\);/, "the old page is called, not nested, so that its HTML stays the same");
    assert.match(page, /^export const revalidate = 60;$/m);
    assert.match(page, /^export const metadata/m);
    assert.doesNotMatch(page, /components\/home\/(?!new-home\.server)/, "the page knows the new one only by its door");
    const door = read(`${HOME}/home-door.tsx`);
    assert.match(door, /dynamic\(\(\) => import\("\.\/home-page"\)\)/, "the new page's code and styles are fetched only when it is drawn");
    assert.equal(door.match(/^import /gm)?.length, 1, "and the door carries nothing else");
    assert.doesNotMatch(read(`${HOME}/new-home.server.tsx`), /home-page|\.css/);
  });

  await check("the preview is gone while the switch is off, and never for search engines", () => {
    const preview = read("src/app/preview/home/page.tsx");
    assert.match(preview, /robots: \{ index: false, follow: false \}/);
    assert.match(preview, /if \(newHomeState\(\) === "off"\) notFound\(\);\n  return <NewHome \/>;/);
  });

  await check("prices, seats and minutes are those of the plans and the campaign", async () => {
    let config: { key: string; value: string }[] = [];
    let coupon: unknown = null;
    const answers = prisma as unknown as Record<string, unknown>;
    answers.siteConfig = { findMany: async () => config };
    answers.coupon = { findUnique: async () => { if (coupon instanceof Error) throw coupon; return coupon; } };
    const ask = async (minutes: "1" | "0") => {
      invalidatePlanConfigCache();
      process.env.MINUTE_QUOTA = minutes;
      return homeData();
    };
    const seats = (usedCount: number) => ({ id: "c", isActive: true, type: "DISCOUNT", percentOff: 50, stripePromotionCodeId: "p", usedCount, maxUses: 100 });
    config = [{ key: "plan_pro_price", value: "599" }, { key: "plan_business_price", value: "990" }, { key: "plan_pro_name", value: "Pro" }];

    coupon = seats(28);
    let data = await ask("1");
    assert.deepEqual(data.founding, { remaining: 72, total: 100, percentOff: 50 });
    assert.deepEqual([data.prices.free.month, data.prices.pro.month, data.prices.business.month], ["฿0", "฿250", "฿413"]);
    assert.deepEqual([data.prices.free.byMonth, data.prices.pro.byMonth, data.prices.business.byMonth], [null, "฿599", "฿990"]);
    assert.deepEqual([data.prices.free.holds, data.prices.pro.holds, data.prices.business.holds], ["5 นาที ใน 30 วัน", "80 นาที ใน 30 วัน", "150 นาที ใน 30 วัน"]);
    assert.equal(data.prices.pro.name, "Pro");
    assert.equal(data.trialMinutes, 15);

    data = await ask("0");
    assert.match(data.prices.pro.holds, /^100 คลิป /, "without the minutes the page speaks of clips, as the plans do");
    assert.equal(data.trialMinutes, null);
    assert.doesNotMatch(questions({ managed: true, minutes: null }).first[0].a, /นาที/);

    // Nothing is left of the campaign when it is over, and the page stands when nobody answers.
    for (const over of [seats(100), seats(130), null, { ...seats(1), isActive: false }, new Error("no answer")]) {
      coupon = over;
      data = await ask("1");
      assert.equal(data.founding, null);
      assert.deepEqual([data.prices.pro.month, data.prices.business.month], ["฿499", "฿825"]);
    }
  });

  await check("counted facts come from one place, with their days", () => {
    assert.equal(thaiPeriod(PROOF_NUMBERS.clipsByChat).split(" ถึง ").length, 2);
    assert.equal(thaiPeriod({ from: "2026-10-14", to: "2026-12-22" }), "14 ต.ค. ถึง 22 ธ.ค. 2569");
    assert.equal(thaiPeriod({ from: "2026-12-30", to: "2027-01-02" }), "30 ธ.ค. 2569 ถึง 2 ม.ค. 2570");
    for (const { count } of Object.values(PROOF_NUMBERS)) assert.ok(!all.includes(String(count)) && !all.includes(count.toLocaleString("en-US")), "no count is written into the page");
  });

  await check("script, subtitle and clip are one text", () => {
    assert.deepEqual(sentences(["ก|ข", 2])[0].cards.map(({ text, start }) => [text, start]), [["ก", 0], ["ข", 1]]);
    for (const one of STORIES) {
      let end = 0;
      for (const [i, sentence] of one.sentences.entries()) {
        assert.equal(sentence.start, end, `${one.name}: no hole between the sentences`);
        assert.ok(sentence.end > sentence.start);
        end = sentence.end;
        for (const [card, { start }] of sentence.cards.entries()) assert.deepEqual(spokenAt(one, start + .001), { sentence: i, card });
        assert.equal(sentence.cards.map((card) => card.raw).join("").replace(/\s/g, ""), sentence.cards.map((card) => card.text).join("").replace(/\s/g, ""));
      }
      assert.ok(one.rest < wholeLength(one));
      assert.deepEqual(spokenAt(one, 999).sentence, one.sentences.length - 1);
    }
  });

  await check("nothing that the old page answers is lost", () => {
    const { first, more } = questions({ managed: true, minutes: 15 });
    const text = JSON.stringify([...first, ...more]);
    assert.equal(first.length, 8);
    assert.equal(new Set([...first, ...more].map(({ q }) => q)).size, first.length + more.length);
    for (const answer of [
      "ไม่ต้อง ได้ใช้ครบ", "15 นาที", "กลับเป็น Free เอง", "โค้ด", "ChatGPT และ Grok กำลังทดสอบ", "Claude Code และ Codex", "โควตาเดียวกับแผน", "HeyGen",
      "ไม่เห็นรหัสผ่าน", "แก้กี่รอบ", "เชื่อมไม่ติด", "ลิงก์ดาวน์โหลด", "ยกเลิกรายเดือน", "PromptPay", "ซับตั้งเวลาตามเสียงพากย์จริง", "ElevenLabs", "เสียงโคลน",
      "ช่วงเงียบ", "โลโก้", "เขียนสคริปต์", "ระบบหยุดรอให้คุณยืนยัน", "https://studio.heroaiengine.com/api/mcp",
    ]) assert.ok(text.includes(answer), answer);
    // The way to connect Claude, as it is on its page today.
    for (const step of ["claude.ai/customize/connectors", "+ Add", "Add custom connector", "Continue"]) assert.ok(text.includes(step), step);
    assert.notEqual(questions({ managed: false, minutes: 15 }).first[2].a, first[2].a, "the answer about the AI follows the server");
    for (const link of ["/register", "/login", "/pricing", "/docs/mcp-agent", "/styles", "/templates", "https://app.heroaiengine.com/terms", "https://affiliate.heroaiengine.com/affiliate-program", "https://affiliate.heroaiengine.com/scripts/affiliate-tracking.js"]) {
      assert.ok(all.includes(`"${link}"`), link);
    }
    for (const anchor of ["demo", "connect", "outputs", "pricing", "faq"]) assert.ok(all.includes(`id="${anchor}"`), `old links to #${anchor} still arrive`);
    assert.match(read("src/components/marketing/auth-shell.tsx"), /TERMS_URL = "https:\/\/app\.heroaiengine\.com\/terms"/, "the terms are where the old page has them");
  });

  await check("plain Thai, and no emoji", () => {
    for (const word of [/\bworkflow\b/i, /\bHook\b/, /B-roll/i, /\bStock\b/, /\bAutoMix\b/, /\bFaceless\b/i, /cutaway/i, /\bTimeline\b/i, /\bSFX\b/, /keyword/i, /Visual Format/i, /\bReroll\b/i, /Brand Profile/i, /AI Avatar/i, /\bworkspace\b/i, /เรนเดอร์|เอ็กซ์พอร์ต|พรีวิว|อัปโหลด/, /violet|purple/i]) assert.doesNotMatch(all, word);
    assert.doesNotMatch(all, /\p{Emoji_Presentation}|\uFE0F/u);
    assert.doesNotMatch(all, /ปีละ ฿|บาทต่อปี|ต่อปี/, "prices are for a month");
  });

  await check("every picture and clip is there, used and small", () => {
    const files = (readdirSync("public/home", { recursive: true }) as string[]).map((file) => file.replace(/\\/g, "/")).filter((file) => statSync(path.join("public/home", file)).isFile());
    let sum = 0;
    for (const file of files) {
      const { size } = statSync(path.join("public/home", file));
      sum += size;
      const name = path.basename(file).replace(/(-print|-rest)?\.\w+$/, "").replace(/^film-/, "");
      assert.ok(all.includes(name), `${file} is not used`);
      if (!file.endsWith(".mp4")) { assert.ok(size < 400_000, `${file}: ${size}`); continue; }
      assert.ok(size < 2_000_000, `${file}: ${size}`);
      const bytes = readFileSync(path.join("public/home", file)).toString("latin1");
      assert.ok(bytes.indexOf("moov") < bytes.indexOf("mdat"), `${file} starts before it is whole`);
      assert.ok(bytes.includes("avc1"), `${file} is h264`);
      assert.ok(!bytes.includes("mp4a"), `${file} carries no sound that nobody hears`);
      assert.ok(existsSync(path.join("public/home", file.replace(/\.mp4$/, ".webp"))), `${file} has a picture`);
    }
    assert.ok(sum < 15_000_000, `${sum} bytes`);
    for (const { film, poster, strip } of STORIES) for (const file of [film, poster, strip]) assert.ok(existsSync(`public${file}`), file);
    for (const [, file] of all.matchAll(/["`](\/(?:home|brand)\/[\w/.-]+)["`]/g)) assert.ok(existsSync(`public${file}`), file);
  });
  console.log(`verify-home-words: OK (${passed})`);
}
void main();
