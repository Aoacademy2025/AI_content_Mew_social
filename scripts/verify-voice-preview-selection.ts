// Real React button, offline browser. A late response deliberately ignores abort:
// the UI must also discard a response already delivered to the browser.
import assert from "node:assert/strict";
import { build } from "esbuild";
import puppeteer from "puppeteer";

const entry = `
import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { VoicePreviewButton } from "./src/app/(dashboard)/video-editor/_components/VoicePreviewButton";
import { GEMINI_VOICES } from "./src/lib/gemini-voices";
const root = createRoot(document.getElementById("root"));
const requests = [], plays = [], notices = [], failures = [];
const check = (ok, why) => { if (!ok) failures.push(why); };
const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const button = () => document.querySelector("button");
async function select(name, extra = {}) {
  flushSync(() => root.render(<VoicePreviewButton provider="gemini" voiceId="" geminiVoiceName={name}
    onPlanError={msg => notices.push(msg)} {...extra} />));
  await settle();
}
async function click() { button().click(); await settle(); }
window.fetch = (url, {body, signal}) => new Promise(resolve => {
  requests.push({url, body: JSON.parse(body), signal, async finish(voiceUrl, status = 200) {
    resolve({ ok: status === 200, status, json: async () => ({voiceUrl}) });
    await settle();
  }});
});
let releasePlay;
window.Audio = class {
  constructor(url) { this.url = url; }
  pause() { this.paused = true; }
  async play() {
    plays.push(this);
    if (this.url === "delayed") await new Promise(resolve => { releasePlay = resolve; });
  }
};
window.runChecks = async () => {
  await select("Puck"); await click();
  const first = requests.at(-1);
  await select("Aoede"); await click();
  check(first.signal?.aborted, "Changing voice must abort Puck");
  await requests.at(-1).finish("Aoede");
  const current = plays.at(-1);
  await first.finish("Puck");
  check(!current.paused && plays.length === 1 && current.url === "Aoede", "Puck interrupted Aoede");
  await click(); await click();
  check(plays.at(-1).url === "Aoede" && requests.length === 2, "Replay cached the wrong voice");

  await select("Kore"); await click();
  const neutral = requests.at(-1);
  await select("Kore", {geminiVoiceStyle:"serious"}); await click();
  const styled = requests.at(-1);
  await neutral.finish("stale", 403);
  check(neutral.signal?.aborted && !notices.length && button().disabled, "Stale error affected new style");
  check(styled.body.style === "serious", "Style missing");
  await styled.finish("delayed");
  await select("Kore", {provider:"elevenlabs", voiceId:"test-voice"}); await click();
  const eleven = requests.at(-1);
  releasePlay(); await settle();
  check(plays.at(-1).paused && button().disabled && button().getAttribute("aria-pressed") === "false",
    "Late play completion changed new provider state");
  check(eleven.body.preview && eleven.body.voiceId === "test-voice" && !/ครับ|ค่ะ/.test(eleven.body.text),
    "Voice without gender metadata needs neutral preview text");
  await eleven.finish("eleven");
  await select("Aoede", {onRequestError: () => { notices.push("missing key"); return true; }});
  await click(); await requests.at(-1).finish("", 409);
  check(notices.join() === "missing key" && !button().disabled, "Creator error callback or retry failed");
  await select("Aoede"); await click(); await requests.at(-1).finish("", 403);
  check(notices.length === 2 && !button().disabled, "Brand plan notice or retry failed");
  await select("Puck"); await click();
  const oldPuck = requests.at(-1);
  await select("Aoede"); await select("Puck"); await click();
  await requests.at(-1).finish("new-puck"); await oldPuck.finish("old-puck");
  check(plays.at(-1).url === "new-puck", "A → B → A accepted the first request");

  check(GEMINI_VOICES.length === 15, "Update catalog coverage when adding voices");
  for (const voice of GEMINI_VOICES) {
    await select(voice.id, {geminiVoiceStyle:"warm"});
    await click();
    const req = requests.at(-1);
    const greeting = voice.gender === "Female" ? "สวัสดีค่ะ" : "สวัสดีครับ";
    check(req.url === "/api/videos/tts-gemini" && req.body.preview === true &&
      req.body.voiceName === voice.id && req.body.text.startsWith(greeting), "Wrong request for " + voice.id);
    await req.finish(voice.id);
    check(plays.at(-1).url === voice.id, "Wrong playback for " + voice.id);
  }
  await select("Puck"); await click();
  const last = requests.at(-1), count = plays.length;
  root.unmount(); await last.finish("stale");
  check(last.signal?.aborted && plays.length === count, "Preview played after unmount");
  return failures;
};
`;

async function main() {
  const bundle = await build({
    stdin: { contents: entry, loader: "tsx", resolveDir: process.cwd() },
    bundle: true, write: false, platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    banner: { js: 'var process = {env: {NODE_ENV: "production"}};' },
  });
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_BIN || (process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : await puppeteer.executablePath()),
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(String(error)));
    await page.setOfflineMode(true);
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content: bundle.outputFiles[0].text});
    const failures = await page.evaluate("window.runChecks()") as string[];
    assert.deepEqual([...errors, ...failures], []);
    console.log("PASS voice preview selection, cancellation, replay, unmount and 15 Gemini voices");
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
