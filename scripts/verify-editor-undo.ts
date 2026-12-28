/**
 * One step back brings everything back: the real editor hook in a browser, with random orders of
 * what a person does there. After Undo the editor stands as if the step had never been taken:
 * the same orders are played again without it in a fresh editor, and the two are compared.
 *
 * Run: npm run verify:editor-undo        EDITOR_UNDO_SEEDS=<n>: more or fewer orders
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import puppeteer from "puppeteer";

const root = process.cwd();
const editorDir = resolve(root, "src/app/(dashboard)/video-editor/_v2");
const SEEDS = Number(process.env.EDITOR_UNDO_SEEDS ?? 30);

const entry = `
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { usePostPhaseEditor } from ${JSON.stringify(join(editorDir, "usePostPhaseEditor.ts"))};
import { useClipHistory } from ${JSON.stringify(resolve(root, "src/components/clip/use-clip-history.ts"))};
import { restyleSubtitles } from ${JSON.stringify(join(editorDir, "subtitle-style.ts"))};
import { automaticTitleTime, directTemplateTitle } from ${JSON.stringify(resolve(root, "src/lib/headline-hook.ts"))};

const SCRIPTS = [
  ["ก่อนนอนคืนนี้", "ปิดปลั๊กให้ครบทุกตัว", "เพราะไฟฟ้ารั่วตอนดึก", "ไม่มีใครตื่นมาเห็น", "เช็กสามจุดนี้ก่อน", "ปลั๊กพ่วงหลังทีวี"],
  ["ร้านกาแฟเปิดใหม่", "ลดห้าสิบเปอร์เซ็นต์", "แค่วันเสาร์นี้เท่านั้น", "มาก่อนได้ก่อน", "เมนูแนะนำคือลาเต้", "หวานน้อยกำลังดี"],
  ["AI ตอบแชตแทนเรา", "ได้จริงหรือเปล่า", "ลองมาแล้วเจ็ดวัน", "ประหยัดเวลาไปสองชั่วโมง", "แต่ต้องตั้งค่าก่อน", "ไม่อย่างนั้นตอบมั่ว"],
];
const clipOf = ({ script, look, faces }) => {
  const captions = SCRIPTS[script].map((text, index) => ({ text, startMs: index * 2_000, endMs: (index + 1) * 2_000 }));
  const words = captions.flatMap(({ text, startMs }) => {
    const half = Math.ceil(text.length / 2);
    return [{ word: text.slice(0, half), startMs, endMs: startMs + 900 }, { word: text.slice(half), startMs: startMs + 900, endMs: startMs + 1_800 }];
  });
  const faceBoxes = [{ x: 0.3, y: 0.1, width: 0.4, height: 0.25 }];
  return { videoUrl: "/base.mp4", preview: { captions, words, audioDurationMs: 12_000, voiceUrl: "/voice.mp3",
    config: { ...(look ? { look } : {}), brollTransition: "dissolve",
      bgVideos: [{ start: 0, end: 5, src: "/a.mp4", ...(faces ? { faceBoxes } : {}) }, { start: 5, end: 12, src: "/b.mp4" }] } } };
};

let ed, project, phone, mounted = 0;
const PHONE = { opening: 0, readDraft: async () => ({ draft: null, known: true }), knowJob: () => {}, onPicturesIn: () => {} };
const exports = [];
function Editor({ base }) {
  const [title, setTitle] = useState(base.title);
  const [templateId, setTemplateId] = useState(base.templateId);
  const [job] = useState(() => ({ phase: "done", jobId: "job", projectId: null, contentPreflightId: null, output: clipOf(base), jobType: "preview",
    currentStep: null, progress: 100, queuePosition: null, errorMessage: null, errorCode: null, errorProvider: null, mediaState: null }));
  const [draft] = useState(() => (base.draft ? { revision: 1, baseJobId: "job", draft: base.draft } : null));
  project = { title, templateId };
  ed = usePostPhaseEditor(job, SCRIPTS[base.script].join(" "), {
    projectId: null, accountId: null, narrativeSourceKind: "manual", surface: base.surface, brollEditAvailable: true,
    headlineHook: title, onHeadlineHookChange: setTitle, initialTemplateId: base.templateId ?? null, onTemplateSelect: setTemplateId,
    pendingEdit: draft, ...(base.phone ? { clip: PHONE } : {}), onExportJob: async (input) => { exports.push(input); return { ok: true, jobId: "export" }; }, onAdoptJob: () => {}, onNewProject: () => {},
  });
  // The clip page has steps of its own, handed to the same setters as in use-clip-session.
  phone = useClipHistory({ projectId: "p", baseJobId: "job", captions: ed.captions, overrides: ed.overrides, rows: [], windows: [], logo: null,
    music: { changed: false, value: null }, look: ed.cfg, headline: ed.headlineHook,
    setLook: (patch) => ed.setCfg((look) => restyleSubtitles(look, patch)), setHeadline: (patch) => ed.setHeadlineHook(patch) });
  return null;
}
const screen = createRoot(document.getElementById("root"));
const drawn = () => new Promise((done) => setTimeout(() => setTimeout(done, 0), 0));
async function open(base) {
  mounted += 1;
  screen.render(<Editor key={mounted} base={base} />);
  // A saved draft is taken over after the first drawing.
  await new Promise((done) => setTimeout(done, 25));
  await drawn();
}

/** What a person can do. "step": it is one step of Undo. */
const ACTS = {
  captionStyle: (preset) => ed.set("preset", preset),
  quickStyle: (patch) => ed.chooseSubtitles(patch),
  savedCaptions: (config) => ed.stylePresets.apply({ id: "p", kind: "subtitle", name: "p", config }),
  savedTitle: (config) => ed.stylePresets.apply({ id: "p", kind: "headline", name: "p", config }),
  titleStyle: (preset) => ed.setHeadlineHook({ preset }),
  titleOfTemplate: (id) => ed.setHeadlineHook({ ...directTemplateTitle(ed.headlineHook, id), preset: "clean" }),
  template: (id) => ed.applyVideoTemplate(id),
  caption: (text) => { ed.setSelected(1); ed.handleCaptionsChange(ed.captions.map((card, index) => (index === 1 ? { ...card, text } : card)), true); },
  titleWords: (headline) => ed.setHeadlineHook({ headline }),
  titleOn: (enabled) => ed.setHeadlineHook({ enabled }),
  titleSize: (fontSize) => ed.setHeadlineHook({ fontSize }),
  titleTime: (durationMs) => ed.setHeadlineHook({ durationMs, timeChosen: true }),
  titleAuto: () => ed.setHeadlineHook(automaticTitleTime(ed.headlineHook, ed.totalDurationMs)),
  captionSize: (size) => ed.set("fontSize", size),
  captionColor: (hex) => ed.set("textColor", hex),
  numbers: (on) => ed.set("statCards", on),
  transition: (value) => ed.setBrollTransitionDefault(value),
  discard: () => ed.discardSubtitleDraft(),
};
const STEPS = new Set(["captionStyle", "quickStyle", "savedCaptions", "savedTitle", "titleStyle", "titleOfTemplate", "template", "caption"]);

const sorted = (value) => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]).filter(([, one]) => one !== undefined)) : value;
/** Everything the person sees and everything that is saved and sent. */
const state = () => ({
  cfg: ed.cfg, title: ed.headlineHook, saved: project.title ?? null, template: ed.activeTemplateId ?? null, projectTemplate: project.templateId ?? null,
  transition: ed.brollTransitionDefault, staged: ed.brollTransitionDefaultStaged, captions: ed.captions, overrides: ed.overrides, cardLen: ed.cardLen,
});
const text = (value) => JSON.stringify(value);
/** Whether a title is saved, and the order of its fields, may differ after later changes. What is on screen may not. */
const seen = ({ saved, title, ...rest }) => {
  const { topPercent, anchor, offsetPercent, placedTop, shade, paperInk, accent, leaveAtMs, ...off } = title;
  // The place of a title is looked for when it is on.
  return text(sorted({ ...rest, title: title.enabled ? title : off }));
};
/** What the same button sets again and again. Back on what the step left there it counts as never touched. */
const SETS = { numbers: ({ cfg }) => cfg.statCards, titleTime: ({ title }) => [title.durationMs, title.timeChosen], titleOn: ({ title }) => title.enabled, transition: ({ transition }) => transition };
SETS.titleAuto = SETS.titleTime;
const withoutUntouched = (acts, at, now, left) => acts.filter(({ name }, index) => index < at || !SETS[name] || text(SETS[name](now)) !== text(SETS[name](left)));

function random(seed) {
  let at = seed * 7919 + 13;
  const next = () => { at = (at * 1103515245 + 12345) % 2147483648; return at / 2147483648; };
  return { next, of: (list) => list[Math.floor(next() * list.length)] };
}
const PRESETS = ["stroke", "plain", "shadow", "box", "news", "karaoke"], TITLES = ["viral", "news", "clean", "banner", "stat-burst", "question-pill"];
const TEMPLATES = ["thai-ghost", "news-fast", "listicle-fast", "comic-story", "premium-product", "finance-clear", "product-beat-showcase"];
const WORDS = ["ร้านปิดแล้ว", "อย่าเพิ่งนอน", "รู้ก่อนสายเกินไป", "3 จุดที่ต้องเช็ก", "ใครยังไม่รู้บ้าง", "คุ้มจริงไหม"];

const bases = [
  { script: 0 }, { script: 1, look: 2 }, { script: 2, look: 2, faces: true },
  { script: 1, title: { enabled: true, headline: "ร้านกาแฟเปิดใหม่", durationMs: 4_000, preset: "viral", topPercent: 20 } },
  { script: 2, look: 2, title: { enabled: true, headline: "AI ตอบแชตแทนเราได้จริงหรือเปล่า", leadText: "AI ตอบแชตแทนเรา", durationMs: 3_000, preset: "viral", look: 2, topPercent: 20 } },
  { script: 0, look: 2, templateId: "thai-ghost" }, { script: 0, faces: true, templateId: "news-fast" }, { script: 1, look: 2, faces: true },
];

function nextAct(rnd, count) {
  const name = rnd.of(["captionStyle", "quickStyle", "savedCaptions", "savedTitle", "titleStyle", "titleStyle", "titleOfTemplate", "template", "template", "caption",
    "titleWords", "titleWords", "titleWords", "titleOn", "titleSize", "titleTime", "titleAuto", "captionSize", "captionColor", "numbers", "transition",
    "undo", "undo", "undo", "undo", "redo", "redo", "discard", "reload"]);
  const look = rnd.next() < 0.5 ? { look: 2 } : {};
  const value = {
    captionStyle: () => rnd.of(PRESETS), quickStyle: () => ({ preset: rnd.of(PRESETS), effect: rnd.of(["pop", "fade", "none"]) }),
    savedCaptions: () => ({ preset: rnd.of(PRESETS), effect: "pop", fontFamily: "Prompt", bold: true, fontWeight: 900, fontSize: 70, textColor: "#FFFFFF", accentColor: "#FFE500",
      shadow: true, outline: false, outlineSize: 2, verticalPos: 78, highlightKeywords: true, statCards: false, cardLen: rnd.of(["sentence", "4"]), ...look }),
    savedTitle: () => ({ preset: rnd.of(TITLES), durationMs: rnd.of([3_000, 5_000]), topPercent: rnd.of([20, 14]), ...look }),
    titleStyle: () => rnd.of(TITLES), titleOfTemplate: () => rnd.of(TEMPLATES), template: () => rnd.of(TEMPLATES),
    caption: () => "แก้คำ " + count, titleWords: () => rnd.of(WORDS) + " " + count, titleOn: () => rnd.next() < 0.5,
    titleSize: () => 60 + count, titleTime: () => 3_500 + count * 100, captionSize: () => 50 + count, captionColor: () => "#0000" + (10 + count),
    numbers: () => !ed.cfg.statCards, transition: () => rnd.of(["cut", "dissolve", "dip-black"]),
  }[name]?.();
  return { name, value };
}

/** Plays an order in a new editor. */
async function play(base, acts) {
  await open(base);
  for (const { name, value } of acts) { ACTS[name](value); await drawn(); }
  return state();
}

window.__sequence = async (seed, length) => {
  const rnd = random(seed), base = { surface: seed % 2 ? "desktop" : "mobile", ...bases[seed % bases.length] };
  const log = [], faults = [];
  let start = base, acts = [], undone = [], undos = 0;
  await open(base);
  const say = (what, got, want) => faults.push({ seed, what, log: [...log], got, want });
  for (let count = 0; count < length; count += 1) {
    const { name, value } = nextAct(rnd, count);
    log.push(name + (value === undefined ? "" : " " + text(value)));
    if (name === "reload") {
      // The project holds the title and the template, the draft holds the captions. The steps are gone,
      // and so is a transition that was not put into the clip yet.
      const before = state(), { cfg, captions, overrides, cardLen } = before;
      start = { ...start, title: project.title, templateId: project.templateId, draft: { webOnly: true, captions, originalCaptions: clipOf(start).preview.captions,
        subtitleConfig: cfg, captionOverrides: overrides, cardLen, tailHoldMs: 0 } };
      await open(start);
      const page = ({ transition, staged, ...rest }) => seen(rest);
      if (page(state()) !== page(before)) say("not as it was after a reload", state(), before);
      acts = [];
      undone = [];
      continue;
    }
    if (name === "undo" || name === "redo") {
      const before = state();
      const step = name === "undo" ? acts.findLast((act) => act.step && !act.fixed) : undone.at(-1)?.act;
      const did = name === "undo" ? ed.undoCaptions() : ed.redoCaptions();
      await drawn();
      if (!did) { if (step) say(name + " did nothing", null, step); continue; }
      if (!step) { say(name + " did something", state(), null); return { faults, undos }; }
      if (name === "undo") {
        undos += 1;
        const at = acts.indexOf(step), last = at === acts.length - 1;
        if (last && text(state()) !== step.before) say("byte for byte after " + step.name, state(), JSON.parse(step.before));
        undone.push({ act: step, at });
        acts = withoutUntouched(acts, at, before, JSON.parse(step.after)).filter((act) => act !== step);
      } else {
        const { act, at } = undone.pop();
        const later = withoutUntouched(acts, at, before, JSON.parse(act.before));
        acts = [...later.slice(0, at), act, ...later.slice(at)];
        if (at === acts.length - 1 && act.after && text(state()) !== act.after) say("byte for byte again after " + act.name, state(), JSON.parse(act.after));
      }
      window.__checks.push({ seed, base: start, log: [...log], acts: acts.map(({ name, value }) => ({ name, value })), got: state() });
      continue;
    }
    if (name === "titleAuto" && !ed.headlineHook.headline.trim()) { log.pop(); continue; }
    const before = text(state()), could = ed.historyLen;
    ACTS[name](value);
    await drawn();
    const step = STEPS.has(name) && ed.historyLen > could;
    const act = { name, value, step, before, after: text(state()) };
    // Chosen again, or what the style had set anyway: nobody can tell that it was asked for.
    if (!step && act.after === before && name !== "discard") continue;
    acts.push(act);
    if (step) undone = [];
    if (name === "discard") { acts.forEach((one) => { one.fixed = true; }); undone = []; }
    if (ed.headlineHook.enabled && Boolean(ed.cfg.look) !== Boolean(ed.headlineHook.look)) say("two looks after " + name, state(), null);
  }
  // What the file is told is what is on screen.
  ed.setBrollTransitionDefault("dissolve");
  await drawn();
  const shown = state();
  exports.length = 0;
  await ed.exportVideo();
  await drawn();
  const told = exports[0] && { cfg: exports[0].editorSnapshot.subtitleConfig, title: exports[0].subtitleOverlayConfig.headlineHook };
  if (!told || text(told.cfg) !== text(shown.cfg) || shown.title.enabled && text(sorted(told.title)) !== text(sorted(shown.title))) say("the file is told something else", told, shown);
  return { faults, undos };
};
/** The clip page: the last change back with every press, the look of an older clip included. */
const PHONE_ACTS = {
  look: (preset) => phone.edits.setLook({ preset, effect: "pop", look: 2 }),
  size: (fontSize) => phone.edits.setLook({ fontSize }),
  words: (headline) => phone.edits.setHeadline({ headline }),
  time: (durationMs) => phone.edits.setHeadline({ enabled: true, durationMs, timeChosen: true }),
  off: () => phone.edits.setHeadline({ enabled: false }),
};
window.__phone = async (seed, length) => {
  const rnd = random(seed), faults = [], log = [], back = [];
  await open({ surface: "mobile", phone: true, ...bases[seed % bases.length] });
  const page = () => { const { saved, projectTemplate, ...rest } = state(); return seen(rest); };
  let typing = false, undos = 0;
  for (let count = 0; count < length; count += 1) {
    const name = rnd.of(["look", "size", "words", "words", "time", "off", "undo", "undo", "undo"]);
    const value = { look: () => rnd.of(PRESETS), size: () => 50 + count, words: () => rnd.of(WORDS) + " " + count, time: () => 3_500 + count * 100 }[name]?.();
    const before = page();
    log.push(name + (value === undefined ? "" : " " + text(value)));
    if (name === "undo") {
      const want = back.pop();
      typing = false;
      if (!want) continue;
      undos += 1;
      phone.undo();
      await drawn();
      if (page() !== want) faults.push({ seed, what: "the clip page after undo", log: [...log], got: JSON.parse(page()), want: JSON.parse(want) });
      continue;
    }
    PHONE_ACTS[name](value);
    await drawn();
    if (!(name === "words" && typing) && page() !== before) back.push(before);
    typing = name === "words" || (typing && page() === before);
  }
  return { faults, undos };
};
window.__checks = [];
/** The same orders without the step that was taken back. */
window.__replay = async () => {
  const faults = [];
  for (const { seed, base, log, acts, got } of window.__checks.splice(0)) {
    const want = await play(base, acts);
    if (seen(got) !== seen(want)) faults.push({ seed, what: "as if the step had never been", log, got, want });
  }
  return faults;
};
/** The plain cases by name: what was, and what is there after it. */
window.__cases = async () => {
  const cases = [], key = async (shift) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, shiftKey: shift, bubbles: true, cancelable: true }));
    await drawn();
  };
  const add = (what, got, want) => cases.push({ what, got: text(sorted(got)), want: text(sorted(want)) });
  for (const look of [undefined, 2]) {
    const none = { surface: "desktop", script: 0, ...(look ? { look } : {}) };
    await open(none);
    const first = state();
    await ACTS.titleStyle("news"); await drawn();
    await ACTS.titleWords("ร้านปิดแล้ว"); await drawn();
    await key(false);
    const back = state(), typed = { headline: "ร้านปิดแล้ว" };
    add("no saved title: the former style, the typed words", back.title, (await play(none, [{ name: "titleWords", value: typed.headline }])).title);
    add("no saved title: the captions", back.cfg, first.cfg);
    await play(none, [{ name: "titleStyle", value: "news" }, { name: "titleWords", value: typed.headline }]);
    const styled = state();
    await key(false); await key(true);
    add("no saved title: the style again", state().title, styled.title);
    await open(none);
    await ACTS.template("news-fast"); await drawn();
    const chosen = state();
    await key(false);
    add("the template and its transition", state(), first);
    await key(true);
    add("the template and its transition again", state(), chosen);
  }
  const own = { surface: "desktop", ...bases[4] };
  await open(own);
  const { title } = state();
  await ACTS.titleTime(9_000); await drawn();
  const long = state().title;
  add("a chosen time counts", [long.timeChosen, long.durationMs, long.leaveAtMs ?? null], [true, 9_000, null]);
  await ACTS.titleAuto(); await drawn();
  add("Auto follows the voice again", state().title, title);
  return cases;
};
window.__play = play;
window.__ready = true;
`;

async function main() {
  const { outputFiles } = await build({
    stdin: { contents: entry, loader: "tsx", resolveDir: root, sourcefile: "editor-undo-probe.tsx" },
    bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "fetch", setup(plugin) {
      plugin.onResolve({ filter: /^@\/lib\/authenticated-fetch$/ }, () => ({ path: "fetch", namespace: "stub" }));
      plugin.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const authenticatedFetch = (...args) => fetch(...args);" }));
    } }],
    banner: { js: "var process = { env: {} };" }, define: { "process.env.NODE_ENV": '"production"' },
  });
  const http = createServer((request, response) => {
    const script = request.url === "/bundle.js";
    response.writeHead(200, { "Content-Type": `${script ? "text/javascript" : "text/html"}; charset=utf-8` });
    response.end(script ? outputFiles[0].contents : '<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || (process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : await puppeteer.executablePath()),
    headless: true, args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.evaluateOnNewDocument(() => { window.fetch = async () => new Response("{}", { status: 200 }); });
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready));
    type Fault = { seed: number; what: string; log: string[]; got: unknown; want: unknown };
    type Probe = { __sequence: (seed: number, length: number) => Promise<{ faults: Fault[]; undos: number }>;
      __phone: Probe["__sequence"]; __cases: () => Promise<Array<{ what: string; got: string; want: string }>>; __replay: () => Promise<Fault[]> };
    for (const { what, got, want } of await page.evaluate(() => (window as unknown as Probe).__cases())) assert.equal(got, want, what);
    let undos = 0;
    const faults: Fault[] = [];
    for (let seed = 0; seed < SEEDS; seed += 1) {
      const run = await page.evaluate((one) => (window as unknown as Probe).__sequence(one, 24), seed);
      undos += run.undos;
      faults.push(...run.faults, ...await page.evaluate(() => (window as unknown as Probe).__replay()));
    }
    for (let seed = 0; seed < SEEDS; seed += 1) {
      const run = await page.evaluate((one) => (window as unknown as Probe).__phone(one, 16), seed);
      undos += run.undos;
      faults.push(...run.faults);
    }
    const differs = (got: unknown, want: unknown) => {
      const [one, two] = [got, want].map((value) => (value ?? {}) as Record<string, unknown>);
      return [...new Set([...Object.keys(one), ...Object.keys(two)])].filter((key) => JSON.stringify(one[key]) !== JSON.stringify(two[key]))
        .map((key) => `    ${key}: ${JSON.stringify(one[key])}\n    not ${JSON.stringify(two[key])}`).join("\n");
    };
    for (const { seed, what, log, got, want } of faults.slice(0, 6)) console.log(`order ${seed}: ${what}\n  ${log.join(" → ")}\n${differs(got, want)}`);
    console.log(`${SEEDS} orders, ${undos} times back, ${faults.length} faults`);
    assert.equal(faults.length, 0);
    assert.deepEqual(errors, []);
    console.log("PASS: after every Undo the editor is as if the step had never been taken");
  } finally {
    await browser.close();
    http.closeAllConnections();
    await new Promise<void>((done) => http.close(() => done()));
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
