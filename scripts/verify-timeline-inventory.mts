/**
 * Every tool of the old editor works in the detailed one: one check for each line of the table "Tool inventory" in
 * `docs/plans/2026-12-29-timeline-editor.md`. The same thing is done three times, on three clips that are alike: with
 * what the panels of the OLD editor press, by a person on the new page on a computer, and by one on a phone. Session,
 * routes, worker and draft are the real ones. Then what the server holds must be the same in all three (and not what it
 * was before), the new page must have asked the server for all the old one asked, and told of the same events.
 *
 * Run: node --conditions=react-server --import tsx scripts/verify-timeline-inventory.mts [1/2 | 2/2]
 */
import assert from "node:assert/strict";
import { cpSync } from "node:fs";
import { join } from "node:path";
import type { KeyInput, Page } from "puppeteer";
import type { PostPhaseEditor } from "../src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts";
import { EFFECTS_DATA, FONTS_LIST, PRESETS_DATA, V2_CARD_LEN_OPTIONS, V2_QUICK_STYLES } from "../src/app/(dashboard)/video-editor/_v2/subtitle-style.ts";
import { HERO_AI_IMAGE_CREDITS } from "../src/lib/credit-costs.ts";
import { automaticTitleTime } from "../src/lib/headline-hook.ts";
import { MAX_LOGO_SIZE_PCT, MIN_LOGO_OPACITY } from "../src/lib/logo-overlay.ts";
import { MOTION_THEMES, motionTemplatesForTheme } from "../src/lib/motion-broll-catalog.ts";
import { activeStylePacks } from "../src/lib/style-pack-catalog.ts";
import { land, type Answerer } from "./clip-browser-harness.mts";
import type { StudioClip, StudioClipOptions } from "./clip-studio-server.ts";
import { COMPUTER, PHONE, hands, type Hands } from "./timeline-hands.mts";
import { CLIP, openTimelineStudio } from "./timeline-studio-harness.mts";

const studioOfAll = await openTimelineStudio({ whole: true });
const { studio, harness, check, until, addressOf, visit, saved, act, said } = studioOfAll;

type Told = { name: string; properties: Record<string, unknown> };
type Asked = { method: string; path: string; body: unknown };
type Side = { clip: StudioClip; page: Page; asked: Asked[]; told: Told[] };
/** What the panels of the old editor press. */
type Old = Side & {
  do: <Given>(press: (editor: PostPhaseEditor, given: Given) => unknown, given?: Given) => Promise<void>;
  ask: <Answer>(read: (editor: PostPhaseEditor) => Answer) => Promise<Answer>;
  hands: Hands;
};
type New = Side & Hands;
type Row<Got> = {
  clip?: StudioClipOptions;
  answer?: (clip: StudioClip) => Answerer;
  old: (old: Old) => Promise<Got>;
  now: (now: New, got: Got) => Promise<void>;
  /** The clip itself does not change: the check compares by itself. */
  keepsClip?: true;
  /** The row makes a request fail: the browser says so by itself. */
  netErrors?: true;
  /** Where the new page does another thing on purpose: what of the clip is not compared, on the server and on the page. */
  except?: (kept: object) => void;
};
type Stored = { title: string; draft: Record<string, unknown> | null; waiting: Record<string, unknown> | null; looks: unknown[]; logos: number };

const SONGS = { tracks: [{ filename: "calm.mp3", title: "เบาๆ", mood: "calm" }, { filename: "drums.mp3", title: "กลองรัว", mood: "tense" }], userTracks: [{ filename: "mine.mp3", title: "ของฉัน", mood: null }] };
/** The library with songs that have a mood, and three titles from the AI. */
const library = (clip: StudioClip): Answerer => async (request) => {
  if (request.path === "/api/music") return { status: 200, body: SONGS };
  if (request.path === "/api/videos/headline-hook-suggestions") return { status: 200, body: { suggestions: [{ headline: "แมวนอนเก่ง", subheadline: "กว่าใคร" }, { headline: "หมาเฝ้าบ้าน" }, { headline: "กาแฟก่อนงาน" }] } };
  return clip.answer(request);
};
export const DRAFT = { headlineHook: { enabled: true, headline: "แมวครองบ้าน", subheadline: "ทั้งวัน" }, backgroundMusic: { track: "/music/calm.mp3", volume: 0.2 } };
const FULL: StudioClipOptions = { ...CLIP, draft: DRAFT };

/** No two clips have the same ids: what is the same thing gets the same name. */
const plain = <Any,>(value: Any): Any => value === undefined ? value : JSON.parse(JSON.stringify(value, (key, one) => /^(revision|draftRevision|updatedAt|createdAt|savedAt|baseRevision|expectedRevision|at)$/.test(key) ? undefined : one)
  // A picture that is a film says so, or says nothing: the same.
  .replace(/"stillImage":false,?/g, "").replace(/,\}/g, "}").replace(/window-pexels-0+[0-9a-f]{1,3}\b/g, "window-pexels-new").replace(/person-\d+/g, "person").replace(/\b(base|out)-\d+/g, "$1").replace(/placed-\d+-\d+/g, "placed").replace(/\bc[a-z0-9]{24}\b/g, "id")
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "uuid")) as Any;
async function storedOf(clip: StudioClip): Promise<Stored> {
  const { title, draftJson, pendingEditJson } = await clip.row();
  const looks = await studio.prisma.editorStylePreset.findMany({ where: { userId: clip.userId }, orderBy: { createdAt: "asc" } });
  const waiting = JSON.parse(pendingEditJson ?? "null");
  // How pictures give way waits on the server only for whoever has the new editor (`freeOnly`): the old one keeps it on
  // its page until the file is made. What both of them hold on the page is compared by `heldBy`.
  if (waiting) { delete waiting.freeOnly; delete waiting.brollTransition; delete waiting.webPictures; }
  return plain({
    title, draft: JSON.parse(draftJson ?? "null"), waiting,
    looks: looks.map(({ kind, name, configJson }) => ({ kind, name, config: JSON.parse(configJson) })),
    logos: await studio.prisma.brandAsset.count({ where: { userId: clip.userId } }),
  });
}
/** Everything the file is made from, as the page holds it. The new page has the same editor under it as the old one. */
const heldBy = async (page: Page, isOld: boolean) => plain(await page.evaluate((old) => {
  const { captions, overrides, cfg, cardLen, windowEdits, brollTransitionDefault, brollTransitionDefaultStaged, tailHoldMs, headlineHook, logoOverlay, backgroundMusic, layerVisibility, activeTemplateId } = old ? window.old.editor : window.clip.editor;
  return JSON.parse(JSON.stringify({ captions, overrides, cfg, cardLen, 
    // `label` is only what the old panel calls the picture.
    windowEdits: [...windowEdits].sort(([one], [other]) => one - other).map(([index, { label: _, ...edit }]) => [index, edit]), brollTransitionDefault, brollTransitionDefaultStaged, tailHoldMs, headlineHook, logoOverlay, backgroundMusic, layerVisibility, activeTemplateId })) as Record<string, unknown>;
}, isOld));
/** A save and what is only looked up are no orders. */
const orders = (asked: Asked[]) => plain(asked.filter(({ method, path }) => method !== "GET" && !/subtitle-draft$|^\/api\/editor-projects\/|broll-window\/search$/.test(path)))
  // Of a file only what is said beside it.
  .map(({ method, path, body }) => JSON.stringify({ method, path, body: typeof body === "string" && body.startsWith("--") ? [...body.matchAll(/ name="([^"]+)"/g)].map(([, name]) => name) : body }));
const events = (told: Told[], except?: (kept: object) => void) => plain(told).map(({ name, properties: { surface: _, ...properties } }) => { except?.(properties); return JSON.stringify({ name, properties }); });

const rows: [string, () => Promise<void>][] = [];
function row<Got = void>(name: string, { clip: made = FULL, answer = library, old, now, keepsClip, except, netErrors }: Row<Got>) {
  rows.push([name, async () => {
    async function side(size: readonly [number, number], isOld: boolean): Promise<Side & { close: () => Promise<void> }> {
      const clip = await studio.clip(made);
      const told: Told[] = [];
      const own = answer(clip);
      const opened = await visit(clip, {
        size, open: !isOld, netErrors: isOld || netErrors,
        answer: async (request) => {
          if (request.path !== "/api/telemetry") return own(request);
          const body = (typeof request.body === "string" ? JSON.parse(request.body) : request.body) as Told & { events?: Told[] };
          for (const { name: event, properties } of body.events ?? [body]) told.push({ name: event, properties: properties ?? {} });
          return { status: 200, body: { ok: true } };
        },
      });
      if (isOld) {
        await opened.page.evaluate((to) => window.__go(to), addressOf(clip).replace("/video-editor?", "/old-editor?"));
        await until(opened.page, () => window.old?.editor.videoRef.current != null && window.old.editor.videoRef.current.readyState > 0);
        await land(opened.page);
      }
      return { clip, page: opened.page, asked: opened.requests as Asked[], told, close: opened.close };
    }
    const before = side(COMPUTER, true).then(async (made) => {
      const { page } = made;
      const [start, held] = [await storedOf(made.clip), await heldBy(page, true)];
      const own: Old = {
        ...made, hands: hands(page),
        ask: (read) => page.evaluate(`(${read.toString()})(window.old.editor)`) as never,
        do: async (press, given) => { await page.evaluate(`(async () => { await (${press.toString()})(window.old.editor, ${JSON.stringify(given) ?? "undefined"}); })()`); await land(page); },
      };
      const got = await old(own).catch(async (error: Error) => {
        await page.screenshot({ path: `${process.env.CLIP_SHOTS ?? "."}/${name.replace(/\W+/g, "-")}-old.png` as `${string}.png`, fullPage: true });
        throw new Error("old editor: " + error.stack);
      });
      return { ...made, start, held, got };
    });
    const after = (size: readonly [number, number], isPhone: boolean) => Promise.all([side(size, false), before]).then(async ([made, { got }]) => {
      try {
        await now({ ...made, ...hands(made.page) }, got);
        await saved(made.page);
      } catch (error) {
        await made.page.screenshot({ path: `${process.env.CLIP_SHOTS ?? "."}/${name.replace(/\W+/g, "-")}-${isPhone ? "phone" : "computer"}.png` as `${string}.png` }).catch(() => {});
        throw new Error(`${isPhone ? "phone" : "computer"}: ${(error as Error).message}\n${(error as Error).stack}`);
      }
      return made;
    });
    const [was, computer, phone] = await Promise.all([before, after(COMPUTER, false), after(PHONE, true)]);
    for (const [where, one] of [["computer", computer], ["phone", phone]] as const) {
      const compare = async (stop: number): Promise<void> => {
        const [wanted, is, held, holds] = await Promise.all([storedOf(was.clip), storedOf(one.clip), heldBy(was.page, true), heldBy(one.page, false)]);
        for (const kept of [wanted, is, held, holds]) except?.(kept);
        try {
          assert.deepEqual(is, wanted, `${where}: the server holds what it holds after the old editor`);
          assert.deepEqual(holds, held, `${where}: the file will be made from the same`);
          if (!keepsClip) assert.notDeepEqual([wanted, held], [was.start, was.held], "the old editor changed something");
          for (const [what, wantedOnes, all] of [["asked of the server", orders(was.asked), orders(one.asked)], ["told", events(was.told, except), events(one.told, except)]] as const) {
            const missing = [...new Set(wantedOnes)].filter((each) => !all.includes(each));
            assert.deepEqual(missing, [], `${where}: what the old editor ${what}, not in\n${all.join("\n")}`);
          }
        } catch (error) {
          if (Date.now() > stop) throw error;
          await new Promise((resolve) => setTimeout(resolve, 150));
          await compare(stop);
        }
      };
      await compare(Date.now() + 4_000);
    }
    await Promise.all([was.close(), computer.close(), phone.close()]);
  }]);
}

// ── What several lines need ───────────────────────────────────────────────

const press2 = async ({ page }: Hands, held: KeyInput, key: KeyInput) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.down(held);
  await page.keyboard.press(key);
  await page.keyboard.up(held);
  await land(page);
};
/** The words of a card: in the list on a computer, over the keyboard on a phone. */
async function writeCaption(now: Hands, number: number, words: string) {
  await now.card("caption-" + number);
  if (now.phone) {
    await now.tool("subtitle");
    await now.tap('[data-phone-opener="write-caption"]');
    await now.type('[aria-label="ข้อความซับ"]', words);
  } else {
    if (!await now.there(".te-rw-input")) await now.tap('.te-rw[data-caption-id="caption-' + number + '"]');
    await now.type(".te-rw-input", words);
  }
  await now.keys(null, "Enter");
}
const LOGO_FILE = join(process.cwd(), "public/logo.png");
async function addLogo(now: Hands) {
  await now.tool("logo");
  await now.file('[aria-label="เลือกไฟล์โลโก้"]', LOGO_FILE);
  await until(now.page, () => window.model.logo.value?.enabled === true && !window.model.logo.file.saving);
  await land(now.page);
}
async function addOldLogo(old: Old) {
  await old.do(async (editor) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 20 });
    canvas.getContext("2d")!.fillRect(0, 0, 40, 20);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), "image/png"));
    if (!await editor.logo.upload(new File([blob], "logo.png", { type: "image/png" }))) throw new Error("the old editor takes no logo");
  });
  await until(old.page, () => window.old.editor.logoOverlay?.enabled === true && !window.old.editor.logo.saving);
}
async function ownColour(now: Hands, which: "text" | "accent", colour: string) {
  await (await now.find('[data-te-control="sub-' + which + '-color-custom"]')).evaluate((input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, colour);
  await land(now.page);
}
const PACKS = activeStylePacks();
const SCENE = motionTemplatesForTheme("social-chat-sim")[1]!.thaiLabel.split(" (")[0]!;
const FONT = FONTS_LIST[2]!.value;

// ── Subtitles ──────────────────────────────────────────────────────────────

row("Caption list, add, delete, merge, split, edit, follow", {
  old: async (old) => {
    await old.do((editor) => editor.setSelected(6));
    await old.do((editor) => editor.deleteSelectedCaption());
    await old.page.evaluate(() => new Promise<void>((done) => { const film = window.old.editor.videoRef.current!; film.addEventListener("seeked", () => done(), { once: true }); film.currentTime = 9.2; }));
    await old.do((editor) => editor.insertCaptionAtPlayhead());
    await old.do((editor) => editor.handleCaptionsChange(editor.captions.map((one, at) => at === 6 ? { ...one, text: "ฝนซา" } : one), true));
    await old.do((editor) => editor.setSelected(4));
    await old.do((editor) => editor.mergeSelected());
    await old.do((editor) => editor.setSelected(0));
    await old.do((editor) => editor.splitSelected());
    return old.ask((editor) => editor.captions[0]!.endMs);
  },
  now: async (now, cut) => {
    await now.card("caption-7");
    await now.command("caption-delete");
    await now.seek(9_200);
    if (now.phone) { await now.tap("ซับทั้งหมด"); await now.tap("เพิ่มซับ"); } else await now.tap("เพิ่มซับ");
    if (now.phone) {
      if (await now.there(".te-ph-done")) await now.tap(".te-ph-done");
      if (!await now.there('[aria-label="ข้อความซับ"]')) { await now.tool("subtitle"); await now.tap('[data-phone-opener="write-caption"]'); }
      await now.type('[aria-label="ข้อความซับ"]', "ฝนซา");
      await now.keys(null, "Enter");
    } else {
      await now.type(".te-rw-input", "ฝนซา");
      await now.keys(null, "Enter");
    }
    await now.card("caption-5");
    await now.command("caption-merge");
    await now.card("caption-1");
    await now.seek(cut);
    await now.command("caption-split");
  },
});

row("Undo, redo of subtitles and pictures", {
  old: async (old) => {
    const start = await storedOf(old.clip);
    await old.do((editor) => editor.handleCaptionsChange(editor.captions.map((one, at) => at === 0 ? { ...one, text: "แมวอ้วน" } : one), true));
    await old.do((editor) => editor.setBrollWindowStyle(1, { transition: "cut" }));
    await old.do((editor) => editor.undoWindowEdits());
    await old.do((editor) => editor.undoCaptions());
    await old.do((editor) => editor.redoCaptions());
    await old.do((editor) => editor.redoWindowEdits());
    return start;
  },
  now: async (now) => {
    const { seen } = studioOfAll;
    const story = [await seen(now.page)];
    await writeCaption(now, 1, "แมวอ้วน");
    story.push(await seen(now.page));
    await now.card("picture-1");
    await now.tool("picture", true);
    await now.tap("ตัดทันที");
    story.push(await seen(now.page));
    await now.closeTool();
    const back = () => (now.phone ? now.tap('[aria-label="ย้อนกลับ"]') : press2(now, "Control", "KeyZ"));
    const forth = () => (now.phone ? now.tap('[aria-label="ทำซ้ำ"]') : press2(now, "Control", "KeyY"));
    for (const step of [1, 0]) { await back(); assert.deepEqual(await seen(now.page), story[step], "one step back is one change, of whatever kind"); }
    for (const step of [1, 2]) { await forth(); assert.deepEqual(await seen(now.page), story[step]); }
  },
});

// ── Styles ─────────────────────────────────────────────────────────────────

row("All active style packs, with or without music", {
  old: async (old) => {
    const looks: unknown[] = [];
    for (const { id } of PACKS) {
      await old.do((editor, pack) => editor.applyVideoTemplate(pack), id);
      looks.push(await old.ask((editor) => [editor.cfg, editor.headlineHook, editor.cardLen, editor.captions.map(({ text }) => text)]));
    }
    // What the shell of the old editor does for the song of a style: the first of the library with its mood.
    await old.do((editor) => editor.applyVideoTemplate("news-fast"));
    await old.do((editor) => editor.setBackgroundMusic({ track: "/music/drums.mp3", ducking: true }));
    return plain(looks);
  },
  now: async (now, looks) => {
    await now.tool("style");
    await now.control("style-show-all");
    for (const [at, { id }] of PACKS.entries()) {
      await now.control("style-pack-" + id);
      const is = await now.page.evaluate(() => { const { subtitle, headline, words } = window.model; return [subtitle.look, headline.value, subtitle.cardLen, words.captions.map(({ text }) => text)]; });
      assert.deepEqual(plain(is), looks[at], id);
    }
    assert.equal(await now.page.evaluate(() => window.model.music.value.track), "/music/calm.mp3", "without music the song stays");
    await now.control("style-change-music");
    await now.control("style-pack-news-fast");
  },
});

row("Motion B-Roll quick themes", {
  old: async (old) => {
    await old.do((editor) => editor.setSelectedWindow(0));
    await old.hands.tap("โมชัน / Doodle");
    await old.hands.tap('[data-motion-theme-id="social-chat-sim"]');
    await old.hands.tap(SCENE);
  },
  now: async (now) => {
    await now.tool("style", true);
    await now.control("style-motion-social-chat-sim");
    await now.page.waitForFunction(() => document.activeElement?.closest(".te-motion") != null, { timeout: 4_000 });
    assert.deepEqual(events(now.told).filter((one) => one.includes("motion_broll_quick_cta_clicked")).length, 1);
    await now.tap(SCENE);
  },
});

row("Saved looks of the account (subtitles, logo): save, use, delete", {
  old: async (old) => {
    await old.do((editor) => editor.stylePresets.save("subtitle", "ชุดแมว"));
    await old.do((editor) => editor.chooseSubtitles({ preset: "news" }));
    await old.do((editor) => editor.stylePresets.save("subtitle", "ชุดข่าว"));
    await old.do((editor) => editor.stylePresets.apply(editor.stylePresets.subtitle.find(({ name }) => name === "ชุดแมว")!));
    await old.do((editor) => editor.stylePresets.remove(editor.stylePresets.subtitle.find(({ name }) => name === "ชุดข่าว")!));
    await addOldLogo(old);
    await old.do((editor) => editor.stylePresets.save("logo", "โลโก้มุม"));
    await old.do((editor) => editor.logo.setSizePct(30));
    await old.do((editor) => editor.stylePresets.apply(editor.stylePresets.logo[0]!));
  },
  now: async (now) => {
    await now.tool("subtitle", true);
    const keep = async (name: string) => {
      await now.type('[data-te-control="saved-name-ซับ"]', name);
      await now.control("saved-save-ซับ");
      await now.find(name);
    };
    await keep("ชุดแมว");
    await now.control("sub-preset-news");
    await keep("ชุดข่าว");
    await now.tap("ชุดแมว");
    const id = await now.page.evaluate(() => window.model.subtitle.saved.list.find(({ name }) => name === "ชุดข่าว")!.id);
    await now.control("saved-delete-" + id);
    await now.control("saved-confirm-delete-" + id);
    await until(now.page, () => window.model.subtitle.saved.list.length === 1);
    await addLogo(now);
    await now.tool("logo", true);
    await now.type('[aria-label="ชื่อชุดโลโก้"]', "โลโก้มุม");
    await now.tap("บันทึกชุด");
    await now.find("โลโก้มุม");
    await now.keys('[aria-label="ขนาด"]', "End");
    await now.tap("โลโก้มุม");
  },
});

row("Save as my brand", {
  keepsClip: true,
  old: async (old) => {
    await old.hands.tap("บันทึกแนวนี้เป็นแบรนด์");
    return plain(await old.page.evaluate(() => window.gone.at(-1) ?? location.pathname + location.search));
  },
  now: async (now, address) => {
    await now.menu("บันทึกเป็นแบรนด์ของฉัน");
    await now.page.waitForFunction(() => window.gone.length > 0);
    assert.equal(plain(await now.page.evaluate(() => window.gone.at(-1)!)), address);
  },
});

const LOOK = (page: Page) => page.evaluate(() => window.model.subtitle.look);
row("Quick styles and all presets, with editable and with built-in effects", {
  old: async (old) => {
    const looks: unknown[] = [];
    for (const { value } of PRESETS_DATA) { await old.do((editor, preset) => editor.set("preset", preset), value); looks.push(await old.ask((editor) => editor.cfg)); }
    for (const { preset, effect } of V2_QUICK_STYLES) { await old.do((editor, style) => editor.chooseSubtitles(style), { preset, effect }); looks.push(await old.ask((editor) => editor.cfg)); }
    return plain(looks);
  },
  now: async (now, looks) => {
    await now.tool("subtitle", true);
    let at = 0;
    for (const { value } of PRESETS_DATA) { await now.control("sub-preset-" + value); assert.deepEqual(plain(await LOOK(now.page)), looks[at++], value); }
    for (const { key } of V2_QUICK_STYLES) { await now.control("sub-quick-" + key); assert.deepEqual(plain(await LOOK(now.page)), looks[at++], key); }
  },
});

row("Text effect, the five and the full list", {
  old: async (old) => {
    const looks: unknown[] = [];
    for (const { value } of EFFECTS_DATA) { await old.do((editor, effect) => editor.set("effect", effect), value); looks.push(await old.ask((editor) => editor.cfg)); }
    return plain(looks);
  },
  now: async (now, looks) => {
    await now.tool("subtitle", true);
    for (const [at, { value }] of EFFECTS_DATA.entries()) {
      await now.control(await now.there('[data-te-control="sub-effect-' + value + '"]') ? "sub-effect-" + value : "sub-effect-all-" + value);
      assert.deepEqual(plain(await LOOK(now.page)), looks[at], value);
    }
  },
});

row("Font, exact size, outline and its thickness, shadow", {
  old: async (old) => {
    await old.do((editor, font) => editor.set("fontFamily", font), FONT);
    await old.do((editor) => editor.set("fontSize", 157));
    await old.do((editor) => editor.set("shadow", !editor.cfg.shadow));
    await old.do((editor) => editor.set("outline", true));
    await old.do((editor) => editor.set("outlineSize", 7));
  },
  now: async (now) => {
    await now.tool("subtitle", true);
    await now.pick('[data-te-control="sub-font"]', FONT);
    await now.keys('[data-te-control="sub-exact-size"]', "End", "ArrowLeft", "ArrowLeft", "ArrowLeft");
    await now.control("sub-shadow");
    await now.control("sub-outline");
    await now.keys('[data-te-control="sub-outline-size"]', "End", "ArrowLeft");
  },
});

row("Weight, text colour, accent colour, own colour, for all or one card", {
  old: async (old) => {
    await old.do((editor) => editor.setCfg((cfg) => ({ ...cfg, fontWeight: 600, bold: false })));
    await old.do((editor) => editor.setColorScoped("textColor", "#FFE500"));
    await old.do((editor) => editor.setColorScoped("accentColor", "#34D399"));
    await old.do((editor) => editor.setSelected(2));
    await old.do((editor) => editor.setScope("card"));
    await old.do((editor) => editor.setColorScoped("textColor", "#38BDF8"));
    await old.do((editor) => editor.setColorScoped("accentColor", "#12ab34"));
  },
  now: async (now) => {
    await now.card("caption-3");
    await now.tool("subtitle");
    await now.control("sub-tab-1");
    await now.control("sub-weight-600");
    await now.control("sub-text-color-ffe500");
    await now.control("sub-accent-color-34d399");
    await (now.phone ? now.tap("เฉพาะซับ 3") : now.control("sub-scope-one"));
    await now.control("sub-text-color-38bdf8");
    await ownColour(now, "accent", "#12ab34");
  },
});

row("Height 10 to 95 %, and drag on the clip", {
  old: async (old) => { await old.do((editor) => editor.set("verticalPos", 55)); await old.do((editor) => editor.set("verticalPos", 94)); },
  now: async (now) => {
    await now.tool("subtitle", true);
    await now.control("sub-tab-1");
    await now.control("sub-pos-55");
    await now.closeTool();
    const before = (await LOOK(now.page)).verticalPos;
    await now.drag(".te-stage-sub-drag", 0, -60, before / 100);
    const dragged = (await LOOK(now.page)).verticalPos;
    assert.ok(dragged < before - 3 && dragged >= 10, "dragged on the clip: from " + before + " to " + dragged);
    await now.tool("subtitle", true);
    await now.keys('[data-te-control="sub-exact-height"]', "End", "ArrowLeft");
  },
});

row("Card length", {
  old: async (old) => {
    const cut: unknown[] = [];
    for (const { value } of V2_CARD_LEN_OPTIONS) { await old.do((editor, length) => editor.applyCardLen(length), value); cut.push(await old.ask((editor) => editor.captions.map(({ text, startMs, endMs }) => [text, startMs, endMs]))); }
    return cut;
  },
  now: async (now, cut) => {
    await now.tool("subtitle");
    await now.control("sub-tab-2");
    for (const [at, { value }] of V2_CARD_LEN_OPTIONS.entries()) {
      await now.control("sub-cardlen-" + value);
      assert.deepEqual(await now.page.evaluate(() => window.model.words.captions.map(({ text, startMs, endMs }) => [text, startMs, endMs])), cut[at], value);
    }
  },
});

row("Keyword highlight, point numbers, stat cards", {
  old: async (old) => { for (const key of ["highlightKeywords", "numberPoints", "statCards"] as const) await old.do((editor, which) => editor.set(which, !editor.cfg[which]), key); },
  now: async (now) => {
    await now.tool("subtitle", true);
    for (const id of ["sub-highlight-keywords", "sub-number-points", "sub-stat-cards"]) await now.control(id);
  },
});

// ── Sound, end of the clip, headline ───────────────────────────────────────

row("Scene-change sound", {
  old: async (old) => { await old.do((editor) => editor.set("sfxMode", editor.cfg.sfxMode === "subtle" ? "none" : "subtle")); },
  now: async (now) => { await now.tool("music", true); await now.tap("เสียงเปลี่ยนฉาก"); },
});

row("Tail hold 0 to 3 s", {
  old: async (old) => { await old.do((editor) => editor.setTailHoldMs(3_000)); await old.do((editor) => editor.setTailHoldMs(2_500)); },
  now: async (now) => {
    await now.card("picture-5");
    await now.tool("picture", true);
    await now.keys('[aria-label="ค้างภาพท้ายคลิป"]', "End");
    assert.equal(await now.page.evaluate(() => window.model.picture.tailHoldMs), 3_000);
    await now.keys('[aria-label="ค้างภาพท้ายคลิป"]', ...Array<KeyInput>(5).fill("ArrowLeft"));
  },
});

row("Headline: words, second line, on/off, time", {
  old: async (old) => {
    await old.do((editor) => editor.setHeadlineHook({ enabled: false }));
    await old.do((editor) => editor.setHeadlineHook({ enabled: true }));
    await old.do((editor) => editor.setHeadlineHook({ headline: "แมวสองตัว" }));
    await old.do((editor) => editor.setHeadlineHook({ subheadline: "เฝ้าบ้าน" }));
    await old.do((editor) => editor.setHeadlineHook({ preset: "news" }));
    await old.do((editor) => editor.setHeadlineHook({ durationMs: 5_000, timeChosen: true }));
  },
  now: async (now) => {
    const headline = () => now.page.evaluate(() => window.model.headline.value);
    await now.tool("headline");
    await now.control("head-off");
    assert.equal((await headline()).enabled, false);
    if (now.phone) {
      await now.tap('[data-phone-opener="write-headline-1"]');
      await now.type('[aria-label="บรรทัดแรก"]', "แมวสองตัว");
      await now.type('[aria-label="บรรทัดเน้น"]', "เฝ้าบ้าน");
      await now.keys(null, "Enter");
      await now.tool("headline");
    } else {
      await now.type('[data-te-control="head-line1"]', "แมวสองตัว");
      await now.type('[data-te-control="head-line2"]', "เฝ้าบ้าน");
    }
    assert.equal((await headline()).enabled, true, "words bring it back");
    await now.control("head-preset-news");
    if (now.phone) await now.control("head-phone-tab-1");
    await now.control("head-time-5s");
  },
});

row("Headline: AI suggestions, automatic time, font, weight, both sizes, exact height", {
  old: async (old) => {
    await old.do((editor) => editor.generateHeadlineSuggestions());
    await old.do((editor) => editor.selectHeadlineSuggestion(editor.headlineSuggestions[0]!));
    await old.do((editor) => editor.setHeadlineHook({ fontFamily: "Prompt" }));
    await old.do((editor) => editor.setHeadlineHook({ fontWeight: 600 }));
    await old.do((editor) => editor.setHeadlineHook({ fontSize: 116 }));
    await old.do((editor) => editor.setHeadlineHook({ subheadlineFontSize: 86 }));
    await old.do((editor) => editor.setHeadlineHook({ durationMs: 5_000, timeChosen: true }));
    const [hook, total] = await old.ask((editor) => [editor.headlineHook, editor.totalDurationMs] as const);
    await old.do((editor, durationMs) => editor.setHeadlineHook({ durationMs, timeChosen: undefined }), automaticTitleTime(hook, total).durationMs);
    await old.do((editor) => editor.setHeadlineHook({ anchor: "bottom", offsetPercent: 80 }));
    await old.do((editor) => editor.setHeadlineHook({ offsetPercent: 100 }));
    await old.do((editor) => editor.setHeadlineHook({ offsetPercent: editor.headlineHook.offsetPercent! - 3 }));
    const sized = await old.ask((editor) => editor.headlineHook);
    await old.do((editor) => editor.setHeadlineHook({ subheadlineFontSize: undefined }));
    return plain(sized);
  },
  now: async (now, sized) => {
    await now.tool("headline", true);
    await now.control("head-ai-ask");
    await now.control("head-ai-idea-0");
    await now.pick('[data-te-control="head-font"]', "Prompt");
    await now.control("head-weight-600");
    await now.keys('[data-te-control="head-exact-size"]', "End", "ArrowLeft", "ArrowLeft");
    await now.keys('[data-te-control="head-exact-subsize"]', "End", "ArrowLeft");
    await now.keys('[data-te-control="head-exact-duration"]', "End");
    await now.control("head-time-auto");
    await now.control("head-anchor-bottom");
    await now.keys('[data-te-control="head-exact-offset"]', "End", "ArrowLeft", "ArrowLeft", "ArrowLeft");
    assert.deepEqual(plain(await now.page.evaluate(() => window.model.headline.value)), sized);
    await now.control("head-subsize-auto");
  },
});

// ── Logo ───────────────────────────────────────────────────────────────────

row("Logo: file, corner, size, default for which projects", {
  old: async (old) => {
    await addOldLogo(old);
    await old.do((editor) => editor.logo.setPosition("bottom-right"));
    await old.do((editor, size) => editor.logo.setSizePct(size), MAX_LOGO_SIZE_PCT);
    await old.do(async (editor) => { if (!await editor.logo.saveAsDefault()) throw new Error("no default"); });
    return plain(await studio.prisma.brandAsset.findMany({ where: { userId: old.clip.userId }, select: { isDefault: true, defaultConfigJson: true } }).catch(() => []));
  },
  now: async (now) => {
    await addLogo(now);
    await now.tap("ล่างขวา");
    await now.keys('[aria-label="ขนาด"]', "End");
    await now.tap("ตั้งเป็นโลโก้หลัก");
    await until(now.page, () => !window.model.logo.file.saving);
  },
});

row("Logo: a file that fails, and once more", {
  netErrors: true,
  answer: (clip) => {
    let failed = false;
    return async (request) => {
      if (request.path === "/api/user/brand-assets" && request.method === "POST" && !failed) { failed = true; return { status: 500, body: { error: "unknown", message: "อัปโหลดไม่ได้" } }; }
      return library(clip)(request);
    };
  },
  old: async (old) => {
    await old.do(async (editor) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 20 });
      const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), "image/png"));
      if (await editor.logo.upload(new File([blob], "logo.png", { type: "image/png" }))) throw new Error("it should fail");
    });
    const words = await old.ask((editor) => editor.logo.error);
    await addOldLogo(old);
    return words!;
  },
  now: async (now, words) => {
    await now.tool("logo");
    await now.file('[aria-label="เลือกไฟล์โลโก้"]', LOGO_FILE);
    await now.page.waitForFunction((expected) => document.querySelector(".te-logo [role=alert]")?.textContent === expected, { timeout: 4_000 }, words);
    await addLogo(now);
  },
});

row("Logo: other positions than the corners, opacity, off and on again", {
  old: async (old) => {
    await addOldLogo(old);
    await old.do((editor) => editor.logo.setPosition("center"));
    await old.do((editor, opacity) => editor.logo.setOpacity(opacity), MIN_LOGO_OPACITY);
    await old.do((editor) => editor.logo.setEnabled(false));
    await old.do((editor) => editor.logo.setEnabled(true));
  },
  now: async (now) => {
    await addLogo(now);
    await now.tool("logo", true);
    await now.tap("ตรงกลาง");
    await now.keys('[aria-label="ความทึบ"]', "Home");
    await now.tap("แสดงโลโก้");
    assert.equal(await now.page.evaluate(() => window.model.logo.value!.enabled), false);
    await now.tap("แสดงโลโก้");
  },
});

// ── Music ──────────────────────────────────────────────────────────────────

const SONG_FILE = join(process.cwd(), "public/song.mp3");
cpSync(join(process.cwd(), "public/create/tips/small.mp4"), SONG_FILE);
/** What the page plays beside the film. */
const listens = (page: Page) => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
const withUpload = (clip: StudioClip): Answerer => async (request) => (request.path === "/api/music/upload"
  ? { status: 200, body: { track: { filename: "new.mp3", title: "เพลงใหม่" } } } : library(clip)(request));

row("Music: library with listening, own files, loudness, none", {
  answer: withUpload,
  old: async (old) => {
    const { backgroundMusicTrackPath } = await import("../src/lib/background-music.ts");
    const own = backgroundMusicTrackPath("new.mp3", "user")!;
    await old.page.evaluate(async () => {
      const form = new FormData();
      form.append("file", new File(["song"], "song.mp3", { type: "audio/mpeg" }));
      await fetch("/api/music/upload", { method: "POST", body: form });
    });
    await old.do((editor, track) => editor.setBackgroundMusic({ track }), own);
    const mine = await old.ask((editor) => editor.backgroundMusic);
    await old.do((editor) => editor.setBackgroundMusic({ track: null }));
    const none = await old.ask((editor) => editor.backgroundMusic);
    await old.do((editor) => editor.setBackgroundMusic({ track: "/music/drums.mp3" }));
    await old.do((editor) => editor.setBackgroundMusic({ volume: 0.98 }));
    return plain({ mine, none });
  },
  now: async (now, { mine, none }) => {
    const music = async () => plain(await now.page.evaluate(() => window.clip.editor.backgroundMusic));
    await now.page.evaluate(() => {
      const heard: string[] = (window as unknown as { heard: string[] }).heard = [];
      HTMLAudioElement.prototype.play = function () { if (!this.muted) heard.push(new URL(this.src).pathname); return Promise.resolve(); };
    });
    await now.tool("music");
    await now.tap('[aria-label="ลองฟัง กลองรัว"]');
    await now.tap('[aria-label="หยุดฟัง กลองรัว"]');
    assert.deepEqual(await listens(now.page), ["/api/music/drums.mp3"]);
    await now.file('[aria-label="ไฟล์เพลง"]', SONG_FILE);
    await until(now.page, () => /new/.test(window.model.music.value.track ?? ""));
    assert.deepEqual(await music(), mine);
    await now.tap("ไม่ใส่เพลง");
    assert.deepEqual(await music(), none);
    await now.tap('.te-pick-song[aria-label="กลองรัว"]');
    await now.keys('[aria-label="ความดังเพลง"]', "End", "ArrowLeft", "ArrowLeft");
  },
});

row("Music: lower under speech, back to the first music", {
  clip: { ...CLIP, config: { bgmFile: "/music/calm.mp3", bgmVolume: .12 }, draft: { headlineHook: DRAFT.headlineHook } },
  old: async (old) => {
    await old.do((editor) => editor.setBackgroundMusic({ ducking: true }));
    const low = await old.ask((editor) => editor.backgroundMusic);
    await old.do((editor) => editor.setBackgroundMusic({ track: "/music/drums.mp3" }));
    await old.do((editor) => editor.resetBackgroundMusic());
    return plain(low);
  },
  now: async (now, low) => {
    await now.tool("music", true);
    await now.tap("เบาเพลงตอนพูด");
    assert.deepEqual(plain(await now.page.evaluate(() => window.clip.editor.backgroundMusic)), low);
    await now.tap('.te-pick-song[aria-label="กลองรัว"]');
    await now.tap("กลับไปใช้เพลงแรก");
  },
});

// ── Pictures ───────────────────────────────────────────────────────────────

const PICTURE_FILE = join(process.cwd(), "public/create/tips/small.mp4");
const oldPicture = async (old: Old, index: number, tab: string) => {
  await old.do((editor, at) => editor.setSelectedWindow(at), index);
  await old.hands.tap(tab);
};
const waits = (page: Page, index: number, kind: string) => page.waitForFunction((at, wanted) =>
  (window.old?.editor ?? window.clip.editor).windowEdits.get(at)?.kind === wanted, { timeout: 6_000 }, index, kind);

row("Picture: search, own file, back to the first picture", {
  old: async (old) => {
    await oldPicture(old, 0, "เปลี่ยนสต็อก");
    await old.hands.type('[data-old-pictures] input[placeholder="คำค้นหา (อังกฤษ)"]', "beach");
    await old.hands.tap("ค้นหา");
    await old.hands.tap("[data-old-pictures] button:has(img)", 2);
    await waits(old.page, 0, "stock");
    await oldPicture(old, 1, "อัปโหลด");
    await old.hands.file("[data-old-pictures] input[type=file]", PICTURE_FILE);
    await waits(old.page, 1, "upload");
    await oldPicture(old, 2, "เปลี่ยนสต็อก");
    await old.hands.type('[data-old-pictures] input[placeholder="คำค้นหา (อังกฤษ)"]', "rain");
    await old.hands.tap("ค้นหา");
    await old.hands.tap("[data-old-pictures] button:has(img)", 0);
    await waits(old.page, 2, "stock");
    await old.do((editor) => editor.clearWindowEdit(2));
  },
  now: async (now) => {
    const search = async (words: string, tile: string) => {
      await now.type('[aria-label="ค้นหาภาพ"]', words);
      await now.keys(null, "Enter");
      await now.page.waitForFunction((title) => [...document.querySelectorAll(".te-tile")].some((one) => one.getAttribute("aria-label") === title && one.getAttribute("aria-disabled") !== "true"), { timeout: 6_000 }, "stock " + tile);
      await now.tap('[aria-label="stock ' + tile + '"]');
    };
    await now.card("picture-0");
    await now.tool("picture");
    await search("beach", "chaophraya");
    await waits(now.page, 0, "stock");
    await now.card("picture-1");
    await now.tool("picture");
    await now.file('.te-picture input[type="file"]', PICTURE_FILE);
    await waits(now.page, 1, "upload");
    await now.card("picture-2");
    await now.tool("picture");
    await search("rain", "ayutthaya");
    await waits(now.page, 2, "stock");
    await now.tap("ภาพเดิม");
  },
});

for (const trial of [false, true]) row("Picture: AI with " + (trial ? "the trial allowance" : "its price") + ", scene description and story style", {
  answer: (clip) => async (request) => {
    const answer = await library(clip)(request);
    if (!trial || !answer) return answer;
    const allowance = { eligible: true, fundingSource: "starter_allowance", limitImages: 8, remainingImages: 3, usedImages: 5 };
    if (request.path === "/api/user/me") return { ...answer, body: { ...answer.body as object, starterAiImageAllowance: allowance } };
    return request.path.endsWith("/generate") ? { ...answer, body: { ...answer.body as object, allowanceRemaining: 2, balanceAfter: undefined } } : answer;
  },
  old: async (old) => {
    await oldPicture(old, 1, "สร้างภาพ AI");
    await old.hands.pick('[aria-label="สไตล์การเล่าเรื่องของฉากนี้"]', await old.page.$eval('[aria-label="สไตล์การเล่าเรื่องของฉากนี้"]', (select) => (select as HTMLSelectElement).options[2]!.value));
    await old.hands.tap("ขั้นสูง: เขียนคำอธิบายฉากเอง");
    await old.hands.type('[aria-label="คำอธิบายฉากสำหรับสร้างภาพ AI"]', "แมวริมหน้าต่าง");
    const button = await old.page.evaluate(() => [...document.querySelectorAll("[data-old-pictures] button")].map((one) => (one as HTMLElement).innerText).find((words) => words.includes(" · ") && words.includes("แทนสต็อก"))!);
    await old.hands.tap(button);
    await waits(old.page, 1, "ai");
    return old.page.evaluate(() => document.querySelector<HTMLSelectElement>('[aria-label="สไตล์การเล่าเรื่องของฉากนี้"]')?.options[2]?.value ?? "");
  },
  now: async (now) => {
    await now.card("picture-1");
    await now.tool("picture", true);
    const story = await now.field("สไตล์การเล่าเรื่อง");
    await now.pick(story, await now.page.$eval(story, (select) => (select as HTMLSelectElement).options[2]!.value));
    await now.tap('[aria-label="ภาพ AI"]');
    await now.type('[aria-label="เล่าภาพที่อยากได้"]', "แมวริมหน้าต่าง");
    await now.find(trial ? "สร้าง สิทธิ์ทดลอง 1 ภาพ" : `สร้าง ${HERO_AI_IMAGE_CREDITS} เครดิต`);
    await now.tap(trial ? "สร้าง สิทธิ์ทดลอง" : `สร้าง ${HERO_AI_IMAGE_CREDITS} เครดิต`);
    await now.tap("สร้างเลย");
    await waits(now.page, 1, "ai");
    const left = await now.page.evaluate(() => document.querySelector(".te-left")!.textContent);
    assert.equal(left, trial ? "เหลือ 2 ภาพ" : "เหลือ 38 เครดิต");
  },
});

const CARD_WORDS = ["ข่าวเช้า", "ด่วน", "แมวตื่นแล้ว", "ทั้งบ้านรู้", "เมื่อวาน", "วันนี้"];
const [, CUE, , PAPER] = MOTION_THEMES;

row("Picture: motion scene planned, picked, with its six texts and a character", {
  old: async (old) => {
    await oldPicture(old, 0, "โมชัน / Doodle");
    await old.hands.tap(`[data-motion-theme-id="${PAPER!.id}"]`);
    await old.hands.tap("หมวกแก๊ป");
    await old.hands.tap("จัดฉากที่");
    await oldPicture(old, 1, "โมชัน / Doodle");
    await old.hands.tap(`[data-motion-theme-id="${PAPER!.id}"]`);
    await old.hands.tap("หมวกแก๊ป");
    await old.hands.tap(motionTemplatesForTheme(PAPER!.id)[1]!.thaiLabel);
    for (const [place, words] of ["ป้ายบนสุด (Header)", "ป้าย Badge / ตัวเลข", "หัวข้อหลักบนการ์ด (Title)", "ข้อความรอง / บทสรุป (Subtitle)", "ข้อความซ้าย / ก่อน", "ข้อความขวา / หลัง"].entries()) {
      await old.hands.type(`[data-old-pictures] input[placeholder="${words}"]`, CARD_WORDS[place]!);
    }
    await old.hands.tap("ใช้ข้อความนี้กับฉากที่");
  },
  now: async (now) => {
    for (const number of [0, 1]) {
      await now.card("picture-" + number);
      await now.tool("picture", true);
      await now.pick(await now.field("สไตล์ฉาก"), PAPER!.id);
      await now.tap("หมวกแก๊ป");
      if (number === 0) { await now.tap("จัดฉากนี้ให้"); continue; }
      await now.tap(".te-scene-grid .te-tile", 1);
      for (const [place, name] of ["หัวเรื่อง", "ป้าย", "ข้อความหลัก", "ข้อความรอง", "ฝั่งซ้าย", "ฝั่งขวา"].entries()) await now.type(await now.field(name), CARD_WORDS[place]!);
      await now.tap("ใช้ฉากนี้");
    }
  },
});

row("Picture: one motion theme for the whole clip", {
  old: async (old) => {
    await oldPicture(old, 2, "โมชัน / Doodle");
    await old.hands.tap(`[data-motion-theme-id="${CUE!.id}"]`);
    await old.hands.tap("คุมธีมนี้ทั้งคลิป");
  },
  now: async (now) => {
    await now.card("picture-2");
    await now.tool("picture", true);
    await now.pick(await now.field("สไตล์ฉาก"), CUE!.id);
    await now.tap("จัดฉากทั้งคลิป");
  },
});

row("Picture: full or whole, how it ends, for the whole clip, shown or not", {
  old: async (old) => {
    await oldPicture(old, 1, "พอดีภาพ");
    await old.hands.tap('[aria-label="ตอนจบช่วงนี้"] button', 2);
    await old.hands.tap('[aria-label="ค่าหลักการเปลี่ยนฉากทั้งคลิป"] button', 1);
    await old.hands.tap("ปิด B-roll ช่วงนี้");
    await oldPicture(old, 2, '[aria-label="ตอนจบช่วงนี้"] button:nth-child(2)');
    await old.hands.tap('[aria-label="ตอนจบช่วงนี้"] button', 0);
    await oldPicture(old, 3, "ปิด B-roll ช่วงนี้");
    await old.hands.tap('[aria-label="เปิด B-roll ช่วงนี้"]');
  },
  now: async (now) => {
    await now.card("picture-1");
    await now.tool("picture", true);
    await now.tap("เห็นทั้งภาพ");
    await now.tap('[aria-label="จบภาพนี้"] button', 2);
    await now.tap('[aria-label="ค่าเริ่มต้นทั้งคลิป"] button', 1);
    await now.tap("แสดงภาพนี้");
    await now.card("picture-2");
    await now.tool("picture", true);
    await now.tap('[aria-label="จบภาพนี้"] button', 1);
    await now.tap('[aria-label="จบภาพนี้"] button', 0);
    await now.card("picture-3");
    await now.tool("picture", true);
    await now.tap("แสดงภาพนี้");
    await now.tap("แสดงภาพนี้");
  },
});

row("Picture: one source for many places, two that change places, also a motion scene", {
  old: async (old) => {
    // The old editor has one place at a time: one source for many is the same change in each of them.
    await oldPicture(old, 0, "โมชัน / Doodle");
    await old.hands.tap(`[data-motion-theme-id="${PAPER!.id}"]`);
    await old.hands.tap("จัดฉากที่");
    await old.hands.tap("สลับกับฉากถัดไป");
    await oldPicture(old, 2, "สลับกับฉากถัดไป");
    await old.do((editor) => {
      const [, from] = (editor.previewConfig as unknown as { bgVideos: { src: string; keyword: string; clipDuration: number }[] }).bgVideos;
      return editor.setWindowEdits([4, 5].map((index) => ({ index, edit: { src: from!.src, keyword: from!.keyword } })));
    });
  },
  // The new page also says how long the file is. It does not call it stock: the server would refuse that word for a picture
  // the clip was made with (`PictureTool.reuse`), and so such a change is not counted as one with a stock picture.
  except: (kept) => { delete (kept as Record<string, unknown>).stockReplacementCount; JSON.stringify(kept, (key, value) => {
    if (value && typeof value === "object" && "src" in value) { delete value.clipDuration; if (value.kind === "stock") delete value.kind; }
    return value;
  }); },
  now: async (now) => {
    await now.card("picture-0");
    await now.tool("picture", true);
    await now.pick(await now.field("สไตล์ฉาก"), PAPER!.id);
    await now.tap("จัดฉากนี้ให้");
    const many = async (words: string, ...numbers: number[]) => {
      for (const number of numbers) await now.tap("ภาพ " + number);
      await now.tap(words);
    };
    await many("สลับภาพ", 2);
    await now.card("picture-2");
    await now.tool("picture", true);
    await many("สลับภาพ", 4);
    await now.card("picture-0");
    await now.tool("picture", true);
    await many("ใช้กับภาพที่เลือก", 5, 6);
  },
});

const [which, of] = (/^(\d)\/(\d)$/.exec(process.argv[2] ?? "") ?? ["", "1", "1"]).slice(1).map(Number) as [number, number];
rows.forEach(([name, run], at) => { if (at % of === which - 1) check(name, run); });
await harness.finish();
