/**
 * The sign-in and sign-up pages of the new look in a real browser: the real page round a stand-in for Clerk's form,
 * built with the elements and class names Clerk's own form had when it was recorded (clerk-js 6, December 2026). The
 * stand-in notes what is pressed and sent. What Clerk is asked for by the page is checked in `verify-door-pages.mts`.
 *
 * CLIP_SHOTS=<dir> says where the pictures go, CLIP_ONLY=<words> which checks run.
 */
import assert from "node:assert/strict";
import type { Page } from "puppeteer";
import { contrast, focusOrder, land, lettering, openHarness, PATIENCE_MS, shoot, sidewaysScroll, targets } from "./clip-browser-harness.mts";

const SIZES = [[1440, 900], [1366, 600], [820, 1100], [390, 844], [360, 640]] as const;

/** What Clerk shows now. `window.__clerk(next)` changes it, as Clerk does by itself. */
type Clerk = { load?: "slow" | "failed" | "ready"; step?: "start" | "code" | "forgot" | "reset" | "other"; google?: boolean; alert?: string; error?: string; robot?: boolean };

const CLERK = `
import { useSyncExternalStore } from "react";
let now = { load: "ready", step: "start", google: true, ...window.__given.over.props.clerk };
const heard = new Set();
window.__clerk = (next) => { now = { ...now, ...next }; heard.forEach((tell) => tell()); };
const useNow = () => useSyncExternalStore((tell) => { heard.add(tell); return () => heard.delete(tell); }, () => now);
const sent = window.__sent = [];
const Field = ({ name, label, type = "text", error }) => (
  <div className={"cl-formFieldRow cl-formFieldRow__" + name}><div className="cl-formField">
    <div className="cl-formFieldLabelRow"><label className="cl-formFieldLabel" htmlFor={name + "-field"}>{label}</label></div>
    {type === "password"
      ? <div className="cl-formFieldInputGroup" style={{ position: "relative" }}><input style={{ width: "100%" }} className="cl-formFieldInput" id={name + "-field"} name={name} type="password" /><button type="button" className="cl-formFieldInputShowPasswordButton" aria-label="ให้เห็นรหัสผ่าน"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5" fill="currentColor" /></svg></button></div>
      : <input style={{ width: "100%" }} className="cl-formFieldInput" id={name + "-field"} name={name} type={type} aria-invalid={!!error} />}
    {error && <p className="cl-formFieldErrorText">{error}</p>}
  </div></div>
);
const Form = ({ mode, fallback }) => {
  const { load, step, google, alert, error, robot } = useNow();
  if (load !== "ready") return fallback;
  const box = mode === "login" ? "cl-signIn" : "cl-signUp";
  const send = (event) => { event.preventDefault(); sent.push(Object.fromEntries(new FormData(event.currentTarget))); };
  const said = alert && <div className="cl-alert"><p className="cl-alertText">{alert}</p></div>;
  if (step === "forgot" || step === "reset") return (
    <div className="cl-rootBox cl-signIn-root"><div className="cl-cardBox"><div className="cl-card">
      <div className="cl-header"><h1 className="cl-headerTitle">{step === "forgot" ? "ลืมรหัสผ่าน" : "ตั้งรหัสผ่านใหม่"}</h1></div>
      <div className="cl-main">{said}
        <form className="cl-form" onSubmit={send}>
          {step === "forgot" ? <Field name="identifier" label="อีเมล" type="email" /> : <>
            <Field name="password" label="รหัสผ่านใหม่" type="password" />
            <Field name="confirmPassword" label="ยืนยันรหัสผ่านใหม่" type="password" />
          </>}
          <button className="cl-formButtonPrimary">{step === "forgot" ? "ส่งรหัสไปที่อีเมล" : "บันทึกรหัสผ่านใหม่"}</button>
        </form>
        <a className="cl-backLink" href="#">กลับ</a>
      </div></div></div></div>
  );
  if (step !== "start") return (
    <div className={"cl-rootBox " + box + "-root"}><div className="cl-cardBox"><div className="cl-card">
      <div className="cl-header"><h1 className="cl-headerTitle">{step === "code" ? "ดูรหัสในอีเมล" : "ใช้วิธีอื่น"}</h1><p className="cl-headerSubtitle">ใส่รหัสที่ส่งไปที่อีเมลนี้</p>
        <div className="cl-identityPreview" style={{ display: "flex", alignItems: "center" }}><p className="cl-identityPreviewText">name@example.com</p><button type="button" className="cl-identityPreviewEditButton" aria-label="แก้อีเมล"><svg width="16" height="16" /></button></div></div>
      <div className="cl-main">{said}
        {step === "code" ? <form className="cl-form" onSubmit={send}>
          <div className="cl-otpCodeFieldInputs" style={{ display: "flex" }}>{[1, 2, 3, 4, 5, 6].map((n) => <input key={n} className="cl-otpCodeFieldInput" aria-label={"ตัวที่ " + n} />)}</div>
          <button type="button" className="cl-formResendCodeLink">ยังไม่ได้รหัส ส่งใหม่</button><button className="cl-formButtonPrimary">ต่อไป</button>
        </form> : <div className="cl-alternativeMethods" style={{ display: "grid" }}>
          <button type="button" className="cl-socialButtonsBlockButton"><span><span className="cl-socialButtonsBlockButtonText">ไปต่อด้วย Google</span></span></button>
          <button type="button" className="cl-alternativeMethodsBlockButton"><span>ส่งรหัสไปที่ name@example.com</span></button>
        </div>}
        <a className="cl-backLink" href="#">กลับ</a>
      </div></div></div></div>
  );
  return (
    <div className={"cl-rootBox " + box + "-root"}><div className={"cl-cardBox " + box + "-start"}><div className={"cl-card " + box + "-start"}>
      <div className="cl-header"><h1 className="cl-headerTitle">เข้าสู่ระบบ</h1></div>
      <div className="cl-main">{said}
        {google && <div className="cl-socialButtonsRoot"><div className="cl-socialButtons"><button type="button" className="cl-socialButtonsBlockButton" onClick={() => sent.push("google")}><span><span><span className="cl-socialButtonsProviderIcon" /></span><span className="cl-socialButtonsBlockButtonText">ไปต่อด้วย Google</span></span></button></div></div>}
        {google && <div className="cl-dividerRow"><p className="cl-dividerText">หรือ</p></div>}
        <form className="cl-form" onSubmit={send}>
          <button type="submit" aria-hidden="true" tabIndex={-1} style={{ visibility: "hidden", position: "absolute" }} />
          <div><Field name={mode === "login" ? "identifier" : "emailAddress"} label="อีเมล" error={error} /><Field name="password" label="รหัสผ่าน" type="password" /></div>
          <div><button className="cl-formButtonPrimary"><span>ต่อไป</span></button></div>
        </form>
        <div id="clerk-captcha">{robot && <button type="button" style={{ minHeight: 60 }}>ยืนยันว่าเป็นคนจริง</button>}</div>
      </div>
      <div className="cl-footer"><div className="cl-footerAction"><span className="cl-footerActionText">{mode === "login" ? "ยังไม่มีบัญชี" : "มีบัญชีแล้ว"}</span> <a className="cl-footerActionLink" href={mode === "login" ? "/register" : "/login"}>{mode === "login" ? "ทดลองใช้ฟรี" : "เข้าสู่ระบบ"}</a></div></div>
    </div></div></div>
  );
};
export const SignIn = (props) => <Form mode="login" {...props} />;
export const SignUp = (props) => <Form mode="register" {...props} />;
export const ClerkFailed = ({ children }) => useNow().load === "failed" ? children : null;
export const useClerk = () => ({ loaded: true });
export const useAuth = () => ({ userId: null });
export const getToken = async () => null;`;

const { open, check, finish } = await openHarness({
  stubs: { "@clerk/nextjs": CLERK },
  view: `
    import { DoorPage } from "./src/components/door/door-page";
    const given = window.__given.over.props;
    if (given.search) history.replaceState(null, "", "/register" + given.search);
    const View = () => <DoorPage mode={given.mode} seats={given.seats} trial={{ days: 7, minutes: 15 }} preview={!!given.preview} />;`,
});

type Mode = "login" | "register";
const SEATS = { active: true, remaining: 37, total: 100 };
const visit = (mode: Mode, clerk: Clerk = {}, more: { size?: readonly [number, number]; seats?: typeof SEATS | null; search?: string; moving?: boolean } = {}) => open("ready", {
  props: { mode, clerk, seats: more.seats === undefined ? SEATS : more.seats, search: more.search },
  size: more.size, moving: more.moving,
});
const say = async (page: Page, next: Clerk) => {
  await page.evaluate((to) => (window as unknown as { __clerk: (to: Clerk) => void }).__clerk(to), next);
  await land(page);
};
const sent = (page: Page) => page.evaluate(() => (window as unknown as { __sent: unknown[] }).__sent);
const seen = (page: Page, selector: string) => page.$eval(selector, (node) => node.checkVisibility()).catch(() => false);
const title = (page: Page) => page.$eval(".dr-title", (node) => node.getAttribute("aria-label"));
const until = (page: Page, selector: string) => page.waitForSelector(selector, { visible: true, timeout: PATIENCE_MS });
const MAIL = ".dr-mail", GOOGLE = ".cl-socialButtonsBlockButton", FIELD = ".cl-formFieldInput", SEND = ".cl-formButtonPrimary";

for (const mode of ["login", "register"] as const) {
  check(`${mode}: Google first, the fields behind "ใช้อีเมล", what is typed is what is sent`, async () => {
    const { page, close, requests } = await visit(mode);
    assert.deepEqual([await seen(page, GOOGLE), await seen(page, MAIL), await seen(page, FIELD), await seen(page, SEND)], [true, true, false, false]);
    await page.click(GOOGLE);
    assert.deepEqual(await sent(page), ["google"], "the press goes to Clerk's own button");
    await page.focus(MAIL);
    await page.keyboard.press("Enter");
    await until(page, FIELD);
    await page.waitForFunction((field) => document.activeElement === document.querySelector(field), { timeout: PATIENCE_MS }, FIELD);
    assert.equal(await seen(page, MAIL), false);
    await page.keyboard.type("name@example.com");
    await page.type("input[type=password]", "abcd1234");
    await page.keyboard.press("Enter");
    assert.deepEqual((await sent(page)).at(-1), { [mode === "login" ? "identifier" : "emailAddress"]: "name@example.com", password: "abcd1234" });
    assert.deepEqual(requests, [], "the page itself asks the server for nothing");
    await close();
  });
}

check("nothing Clerk says is ever hidden: a message, the check against robots, a wrong field", async () => {
  const { page, close } = await visit("login");
  await say(page, { robot: true });
  assert.ok(await seen(page, "#clerk-captcha button"), "the check against robots, while the fields are closed");
  await say(page, { robot: false, alert: "ยังไม่ได้เชื่อมกับ Google" });
  assert.ok(await seen(page, ".cl-alert"));
  assert.equal(await title(page), "เข้าไม่สำเร็จ ลองอีกครั้ง");
  assert.ok(await seen(page, FIELD), "after a failure the other way in is open");
  await say(page, { alert: undefined, error: "ยังไม่มีบัญชีที่ใช้อีเมลนี้" });
  await page.click(MAIL).catch(() => {});
  assert.ok(await seen(page, ".cl-formFieldErrorText"));
  await close();
});

check("without Google, and with fields the browser has filled in, the fields are open", async () => {
  const without = await visit("login", { google: false });
  assert.deepEqual([await seen(without.page, FIELD), await seen(without.page, MAIL)], [true, false]);
  await without.close();
  const filled = await visit("login");
  await filled.page.$eval(FIELD, (node) => { (node as HTMLInputElement).value = "name@example.com"; });
  await say(filled.page, { robot: true });
  assert.deepEqual([await seen(filled.page, FIELD), await seen(filled.page, MAIL)], [true, false]);
  await filled.close();
});

check("while the form is on its way, and when it does not come", async () => {
  const { page, close } = await visit("login", { load: "slow" });
  assert.equal(await page.$eval(".dr-soon", (node) => node.textContent), "รอแป๊บเดียว");
  assert.equal(await seen(page, MAIL), false, "no button that does nothing yet");
  await shoot(page, "door-loading");
  await say(page, { load: "failed" });
  assert.ok(await seen(page, ".dr-failed[role=alert]"));
  assert.equal(await seen(page, ".dr-soon"), false);
  await shoot(page, "door-offline");
  await Promise.all([page.waitForNavigation({ timeout: PATIENCE_MS }), page.click(".dr-failed button")]);
  await close();
});

check("the seats, the trial and the chosen clip are said only when they are so", async () => {
  const words = (page: Page) => page.$eval(".dr", (node) => node.textContent!);
  const { page, close } = await visit("register", {}, { search: "?clip=rainy-chat" });
  assert.equal(await title(page), "อยากได้แบบนี้ มาทำกันเลย");
  assert.match(await words(page), /เหลือ 37 จาก 100 ที่/);
  assert.match(await words(page), /7 วัน 15 นาที.*ไม่ต้องใช้บัตร/);
  await shoot(page, "door-chosen");
  await close();
  for (const seats of [null, { ...SEATS, active: false, remaining: 0 }]) {
    const other = await visit("register", {}, { seats, search: "?clip=nothing" });
    assert.equal(await title(other.page), "ทำคลิปแรก ฟรีได้เลย");
    assert.doesNotMatch(await words(other.page), /ผู้ก่อตั้ง/);
    await other.close();
  }
  const login = await visit("login");
  assert.doesNotMatch(await words(login.page), /ไม่ต้องใช้บัตร|ข้อกำหนด/);
  await login.close();
});

const STATES: [string, Mode, Clerk, boolean?][] = [
  ["register", "register", {}],
  ["login", "login", {}],
  ["register-mail", "register", {}, true],
  ["login-error", "login", { alert: "ยังไม่ได้เชื่อมกับ Google ลองอีกครั้ง หรือใช้อีเมลก็ได้", error: "อีเมลยังไม่ถูก ลองดูตัวสะกดอีกครั้ง" }],
  ["code", "register", { step: "code" }],
  ["forgot", "login", { step: "forgot" }],
  ["reset", "login", { step: "reset" }],
  ["other-ways", "login", { step: "other" }],
];
/** The eye stands in the password field and takes the end of it. The field is as high as the one above it. */
const WITH_BUTTON = "input[type=password]";
for (const [name, mode, clerk, mail] of STATES) {
  check(`every size: ${name}`, async () => {
    const { page, close } = await visit(mode, clerk);
    if (mail) { await page.click(MAIL); await until(page, FIELD); }
    const wrong: Record<string, string[]> = {};
    for (const [width, height] of SIZES) {
      await page.setViewport({ width, height });
      await land(page);
      await shoot(page, `door-${name}-${width}`);
      const found = {
        sideways: await sidewaysScroll(page),
        targets: await targets(page, WITH_BUTTON),
        letters: await lettering(page),
        contrast: width === 1440 || width === 390 ? await contrast(page) : [],
        first: clerk.step || mail ? [] : await page.evaluate((button) => { const { bottom } = document.querySelector(button)!.getBoundingClientRect(); return bottom > innerHeight ? [`the main button ends at ${bottom}`] : []; }, GOOGLE),
      };
      for (const [what, problems] of Object.entries(found)) if (problems.length) wrong[`${what} at ${width}x${height}`] = problems;
    }
    assert.deepEqual(wrong, {}, name);
    assert.deepEqual((await focusOrder(page)).problems, [], `${name}: the way of the Tab key`);
    await close();
  });
}

check("one turquoise button, and nothing moves for those who want it still", async () => {
  const { page, close } = await visit("login");
  const action = await page.$$eval("button, a", (all) => all.filter((node) => node.checkVisibility() && ["::before", "::after"].some((part) => getComputedStyle(node, part).backgroundColor === "rgb(0, 213, 200)")).map((node) => node.textContent));
  assert.deepEqual(action, ["ไปต่อด้วย Google"]);
  assert.equal(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running").length), 0);
  await close();
});

await finish();
