// Run: npx tsx scripts/verify-subtitle-draft-recovery.ts
// HERO-116 (Phase A1): verifies post-phase subtitle dirty detection, per-job localStorage
// persistence/re-keying, SecurityError/QuotaExceededError safety, B-roll rebase race guard,
// and desktop/mobile restore banner wiring (including "แก้ซับต่อ").

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SUBTITLE_DRAFT_MAX_BYTES,
  SUBTITLE_DRAFT_RESTORE_COPY,
  SUBTITLE_DRAFT_STORAGE_PREFIX,
  SUBTITLE_DRAFT_VERSION,
  clearSubtitleDraft,
  decidePendingEditResyncAction,
  hasUnsavedSubtitleChanges,
  isForDetailedEditor,
  joinSubtitleDrafts,
  parseStoredSubtitleDraft,
  readSubtitleDraft,
  rekeySubtitleDraft,
  safeSubtitleDraftStorage,
  subtitleDraftEquals,
  subtitleDraftKey,
  writeSubtitleDraft,
  type StorageLike,
  type SubtitleDraftScope,
  type SubtitleDraftState,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-draft-storage";
import { addCopy, browserCopies } from "../src/app/(dashboard)/video-editor/_v2/browser-copies";
import {
  DEFAULT_V2_SUB, buildV2BurnConfig, resolveSmartDefaultV2Sub, restyleSubtitles, type V2SubConfig,
} from "../src/app/(dashboard)/video-editor/_v2/subtitle-style";
import { NO_PICTURES, applyPicturesPatch, type PicturesPatch } from "../src/app/(dashboard)/video-editor/_v2/pending-edit-view";
import { sameStyle, swapStyle } from "../src/app/(dashboard)/video-editor/_v2/style-step";
import { createEditorExportSnapshot, parseEditorExportSnapshot } from "../src/lib/editor-export-snapshot";
import { normalizeSubtitleStylePresetConfig } from "../src/lib/editor-style-preset-contract";

function makeState(overrides: Partial<SubtitleDraftState> = {}): SubtitleDraftState {
  return {
    captions: [
      { text: "ประโยคเปิดคลิป", startMs: 0, endMs: 1_400, tag: "hook" },
      { text: "เนื้อหาหลักของคลิป", startMs: 1_400, endMs: 3_100, tag: "body" },
      { text: "กดติดตามได้เลย", startMs: 3_100, endMs: 4_500, tag: "cta" },
    ],
    overrides: {
      0: { textColor: "#FFE500" },
    },
    cfg: { ...DEFAULT_V2_SUB },
    cardLen: "sentence",
    tailHoldMs: 0,
    ...overrides,
  };
}

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

let checks = 0;
function pass(label: string) {
  checks += 1;
  console.log(`  PASS  ${label}`);
}

console.log("0) The look of a caption design");
{
  const old: V2SubConfig = { ...DEFAULT_V2_SUB };
  for (const patch of [{ fontSize: 60 }, { textColor: "#FFFFFF" }, { verticalPos: 40 }, { statCards: true }, { effect: old.effect }, { effect: "karaoke" as const }]) {
    assert.ok(!("look" in restyleSubtitles(old, patch)), `${Object.keys(patch)[0]} keeps the saved drawing`);
  }
  const today = restyleSubtitles(old, { preset: old.preset === "box" ? "news" : "box" });
  assert.equal(today.look, 2);
  assert.equal(restyleSubtitles(old, { preset: old.preset }).look, 2, "the preset it has, chosen again, is asked for as well");
  assert.equal(restyleSubtitles(today, { fontSize: 60 }).look, 2);
  assert.ok(!("look" in restyleSubtitles(today, { ...old, look: undefined })), "undo and an older saved style bring their own drawing back");
  pass("a chosen preset is a new design, everything else keeps the drawing");

  // Undo and Redo of a chosen style, with things changed by hand in between.
  const words = { enabled: true, headline: "ร้านเปิดแล้ววันนี้", preset: "viral" as const, durationMs: 5_000, topPercent: 12 };
  const before = { cfg: old, title: words, templateId: null };
  const after = { cfg: restyleSubtitles(old, { preset: "news" }), title: { ...words, look: 2 as const }, templateId: null };
  assert.ok(sameStyle(before, { ...before, cfg: { ...old } }) && !sameStyle(before, after));
  assert.deepEqual(swapStyle(after, after, before), before, "the look that was there, with no new field");
  assert.deepEqual(swapStyle(before, before, after), after);
  const edited = { ...after, cfg: { ...after.cfg, fontSize: 61, textColor: "#123456" }, title: { ...after.title, headline: "ร้านปิดแล้ว" } };
  const undone = swapStyle(edited, after, before);
  assert.deepEqual(undone, { cfg: { ...old, fontSize: 61, textColor: "#123456" }, title: { ...words, headline: "ร้านปิดแล้ว" }, templateId: null }, "only the style goes back");
  assert.deepEqual(swapStyle(undone, before, after), edited);
  assert.equal(swapStyle({ ...after, title: undefined }, after, before).title, undefined, "a title taken off stays off");
  pass("Undo of a chosen style brings the former look back, and keeps later words, sizes and colours");

  // A clip without a saved title shows one from its script. That one comes back too.
  const shownBefore = { ...words, headline: "ปิดปลั๊กก่อนนอน" };
  const none = { cfg: old, title: undefined, shown: shownBefore, templateId: null };
  const chosenTitle = { ...shownBefore, preset: "banner" as const, look: 2 as const };
  const chosen = { cfg: { ...old, look: 2 as const }, title: chosenTitle, shown: { ...chosenTitle, topPercent: 17, anchor: "top" as const, offsetPercent: 17 }, templateId: null };
  assert.deepEqual(swapStyle(chosen, chosen, none), { cfg: old, title: undefined, templateId: null }, "nothing was saved, so nothing is again");
  const typedOver = { ...chosen, title: { ...chosen.shown, headline: "ร้านปิดแล้ว" } };
  const back = swapStyle(typedOver, chosen, none);
  assert.deepEqual(back.title, { ...shownBefore, headline: "ร้านปิดแล้ว" }, "the former style and place, with the typed words");
  assert.deepEqual(swapStyle({ ...none, title: back.title }, none, chosen).title, { ...chosenTitle, headline: "ร้านปิดแล้ว" }, "and the chosen style again");
  pass("without a saved title Undo brings the former title style back and keeps the typed words");

  const store = new MemoryStorage();
  for (const cfg of [old, today]) {
    const { captions } = makeState();
    const snapshot = createEditorExportSnapshot({
      draft: { version: 1, captions, originalCaptions: captions, subtitleConfig: cfg, cardLen: "sentence", captionOverrides: {} },
      sourcePreview: { captions, config: {}, voiceUrl: "voice.mp3", audioDurationMs: 4_500 }, videoUrl: "base.mp4",
    });
    const scope = { accountId: "u", projectId: "p", jobId: `job-${cfg.look ?? 1}` };
    assert.ok(writeSubtitleDraft(store, scope, makeState({ cfg })));
    for (const [where, kept] of [
      ["burn", buildV2BurnConfig("base.mp4", captions, 4_500, cfg, 30)],
      ["export", parseEditorExportSnapshot(JSON.parse(JSON.stringify(snapshot)))?.subtitleConfig],
      ["browser copy", readSubtitleDraft(store, scope)?.cfg],
      ["saved style", normalizeSubtitleStylePresetConfig({ ...cfg, cardLen: "sentence" })],
    ] as const) {
      assert.ok(kept, where);
      assert.equal(kept.look, cfg.look, where);
      assert.equal("look" in kept, "look" in cfg, `${where}: an old design gets no new field`);
    }
  }
  pass("burn, export snapshot, saved style and browser copy keep it");

  const opened = (firstLook: boolean, id = "thai-history", statCards = false) =>
    resolveSmartDefaultV2Sub({ firstLook, enabledByEnv: true, activeStylePack: { id, highlightKeywords: true, statCards, sfxMode: "none" } });
  assert.ok(!("look" in opened(true)) && opened(false).look === 2);
  assert.deepEqual([opened(true).statCards, opened(false).statCards, opened(true, "thai-ghost").statCards], [true, false, false]);
  pass("a clip from before opens with the defaults it had");
}

console.log("1) Dirty detection across captions, overrides, cfg, cardLen, tailHoldMs");
{
  const baseline = makeState();
  assert.equal(hasUnsavedSubtitleChanges(makeState(), baseline), false);
  pass("identical baseline state is clean");

  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({
        captions: [
          { text: "ประโยคเปิดที่แก้แล้ว", startMs: 0, endMs: 1_400, tag: "hook" },
          baseline.captions[1],
          baseline.captions[2],
        ],
      }),
      baseline,
    ),
    true,
  );
  pass("caption text change marks dirty");

  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({
        captions: [
          { ...baseline.captions[0], endMs: 1_650 },
          baseline.captions[1],
          baseline.captions[2],
        ],
      }),
      baseline,
    ),
    true,
  );
  pass("caption timing change marks dirty");

  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({
        captions: [...baseline.captions, { text: "การ์ดใหม่", startMs: 4_500, endMs: 5_200, tag: "body" }],
      }),
      baseline,
    ),
    true,
  );
  pass("inserted caption card marks dirty");

  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({ overrides: { 0: { textColor: "#38BDF8" } } }),
      baseline,
    ),
    true,
  );
  pass("per-card override change marks dirty");

  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({ cfg: { ...baseline.cfg, fontSize: 96 } }),
      baseline,
    ),
    true,
  );
  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({ cfg: { ...baseline.cfg, preset: "hormozi", effect: "bounce" } }),
      baseline,
    ),
    true,
  );
  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({ cfg: { ...baseline.cfg, fontWeight: 600, bold: false } }),
      baseline,
    ),
    true,
  );
  assert.equal(
    hasUnsavedSubtitleChanges(
      makeState({ cfg: { ...baseline.cfg, sfxMode: "subtle" } }),
      baseline,
    ),
    true,
  );
  pass("subtitle cfg changes (fontSize, preset/effect, fontWeight, sfxMode) mark dirty");

  assert.equal(hasUnsavedSubtitleChanges(makeState({ cardLen: "3" }), baseline), true);
  pass("cardLen change marks dirty");

  assert.equal(hasUnsavedSubtitleChanges(makeState({ tailHoldMs: 1_200 }), baseline), true);
  pass("tailHoldMs change marks dirty");

  // Benign normalizations never cause false dirty positives
  const legacyBaseline = makeState({
    cfg: {
      ...DEFAULT_V2_SUB,
      fontWeight: undefined,
      bold: true,
      highlightKeywords: undefined,
      statCards: undefined,
      sfxMode: undefined,
    },
    overrides: { 0: { textColor: "#FFE500" }, 1: {} },
  });
  const normalizedCurrent = makeState({
    cfg: {
      ...DEFAULT_V2_SUB,
      fontWeight: 900,
      bold: true,
      highlightKeywords: false,
      statCards: false,
      sfxMode: "none",
    },
    overrides: { 0: { textColor: "#FFE500" } },
  });
  assert.equal(subtitleDraftEquals(normalizedCurrent, legacyBaseline), true);
  pass("benign normalizations (fontWeight/bold fallback, undefined vs false/none, empty override) stay clean");

  // Defensive against synthetic partial configs (e.g. test fixtures with `{}`)
  const partial = {
    captions: [],
    overrides: {},
    cfg: {} as V2SubConfig,
    cardLen: "sentence" as const,
    tailHoldMs: 0,
  };
  assert.equal(subtitleDraftEquals(partial, { ...partial }), true);
  pass("partial synthetic configs compare safely without throwing");
}

console.log("2) Per-job localStorage save, load, scope isolation, validation, and clear");
{
  const storage = new MemoryStorage();
  const scopeA = { accountId: "acct-1", projectId: "proj-1", jobId: "job-1" };
  const scopeB = { accountId: "acct-1", projectId: "proj-1", jobId: "job-2" };
  const scopeOtherAcct = { accountId: "acct-2", projectId: "proj-1", jobId: "job-1" };

  assert.equal(subtitleDraftKey({ accountId: null, projectId: "proj-1", jobId: "job-1" }), null);
  assert.equal(subtitleDraftKey({ accountId: "acct-1", projectId: "", jobId: "job-1" }), null);
  assert.equal(subtitleDraftKey({ accountId: "acct-1", projectId: "proj-1", jobId: "  " }), null);
  assert.equal(writeSubtitleDraft(storage, { accountId: null, projectId: "proj-1", jobId: "job-1" }, makeState()), false);
  pass("missing accountId/projectId/jobId fails closed without writing");

  const edited = makeState({
    captions: [
      { text: "ซับที่แก้ไขแล้ว", startMs: 0, endMs: 1_500, tag: "hook" },
      { text: "การ์ดสอง", startMs: 1_500, endMs: 3_000, tag: "cta" },
    ],
    overrides: { 1: { accentColor: "#34D399" } },
    cfg: { ...DEFAULT_V2_SUB, fontSize: 92, verticalPos: 74, highlightKeywords: true },
    cardLen: "2",
    tailHoldMs: 1_500,
  });

  assert.equal(writeSubtitleDraft(storage, scopeA, edited, 1_732_000_000_000), true);
  const loaded = readSubtitleDraft(storage, scopeA);
  assert.ok(loaded, "stored draft reads back");
  assert.equal(loaded.version, SUBTITLE_DRAFT_VERSION);
  assert.equal(loaded.jobId, "job-1");
  assert.equal(loaded.savedAt, 1_732_000_000_000);
  assert.equal(subtitleDraftEquals(loaded, edited), true);
  assert.equal(readSubtitleDraft(storage, scopeB), null, "different jobId is isolated");
  assert.equal(readSubtitleDraft(storage, scopeOtherAcct), null, "different accountId is isolated");
  pass("save/load round-trips all 5 fields + savedAt + jobId and isolates account/project/job");

  // Validation fails closed on corruption/tampering
  const keyA = subtitleDraftKey(scopeA)!;
  const validRaw = storage.getItem(keyA)!;
  storage.setItem(keyA, "{not-json");
  assert.equal(readSubtitleDraft(storage, scopeA), null);
  assert.equal(parseStoredSubtitleDraft({ ...JSON.parse(validRaw), version: 2 }, "job-1"), null);
  assert.equal(parseStoredSubtitleDraft({ ...JSON.parse(validRaw), jobId: "wrong-job" }, "job-1"), null);
  assert.equal(parseStoredSubtitleDraft({ ...JSON.parse(validRaw), cardLen: "99" }, "job-1"), null);
  assert.equal(
    parseStoredSubtitleDraft({ ...JSON.parse(validRaw), overrides: { 9: { textColor: "#fff" } } }, "job-1"),
    null,
  );
  assert.equal(
    parseStoredSubtitleDraft(
      { ...JSON.parse(validRaw), captions: [{ text: "bad", startMs: 2_000, endMs: 1_000 }] },
      "job-1",
    ),
    null,
  );
  storage.setItem(keyA, validRaw);
  pass("corrupt JSON and malformed schemas fail closed");

  assert.equal(writeSubtitleDraft(storage, scopeB, makeState(), 1_732_000_001_000), true);
  assert.equal(clearSubtitleDraft(storage, scopeA), true);
  assert.equal(readSubtitleDraft(storage, scopeA), null);
  assert.ok(readSubtitleDraft(storage, scopeB), "clearing one job keeps sibling jobs intact");
  pass("clear removes only the target job draft");
}

console.log("3) Re-key / migration on adoptJob (B-roll apply + reload survival)");
{
  const storage = new MemoryStorage();
  const owner = { accountId: "acct-1", projectId: "proj-1" };
  const edited = makeState({
    captions: [{ text: "แก้ก่อนกด B-roll", startMs: 0, endMs: 1_500, tag: "hook" }],
    overrides: { 0: { textColor: "#38BDF8" } },
    tailHoldMs: 800,
  });
  assert.equal(writeSubtitleDraft(storage, { ...owner, jobId: "source-job" }, edited, 1_732_000_100_000), true);

  const migrated = rekeySubtitleDraft(storage, owner, "source-job", "adopted-job");
  assert.ok(migrated);
  assert.equal(migrated.jobId, "adopted-job");
  assert.equal(migrated.savedAt, 1_732_000_100_000);
  assert.equal(subtitleDraftEquals(migrated, edited), true);
  assert.equal(readSubtitleDraft(storage, { ...owner, jobId: "source-job" }), null, "old key removed after migration");
  assert.ok(readSubtitleDraft(storage, { ...owner, jobId: "adopted-job" }), "new key readable after reload");
  pass("rekeySubtitleDraft migrates draft to adopted jobId and clears old key");

  // Newer destination draft wins over older source draft
  const newerEdited = makeState({
    captions: [{ text: "ใหม่กว่า", startMs: 0, endMs: 1_500, tag: "hook" }],
  });
  assert.equal(writeSubtitleDraft(storage, { ...owner, jobId: "source-job" }, edited, 1_000), true);
  assert.equal(writeSubtitleDraft(storage, { ...owner, jobId: "adopted-job" }, newerEdited, 2_000), true);
  const kept = rekeySubtitleDraft(storage, owner, "source-job", "adopted-job");
  assert.ok(kept);
  assert.equal(kept.captions[0].text, "ใหม่กว่า");
  assert.equal(readSubtitleDraft(storage, { ...owner, jobId: "source-job" }), null);
  pass("rekeySubtitleDraft keeps a newer destination draft and cleans up stale source");

  // Failed write on destination preserves source draft (no data loss under quota failure)
  const failDestStorage = new MemoryStorage();
  assert.equal(writeSubtitleDraft(failDestStorage, { ...owner, jobId: "src-quota" }, edited, 1_000), true);
  const destKey = subtitleDraftKey({ ...owner, jobId: "dst-quota" })!;
  const origSetItem = failDestStorage.setItem.bind(failDestStorage);
  failDestStorage.setItem = (k: string, v: string) => {
    if (k === destKey) throw new DOMException("Quota exceeded", "QuotaExceededError");
    origSetItem(k, v);
  };
  assert.equal(rekeySubtitleDraft(failDestStorage, owner, "src-quota", "dst-quota"), null);
  assert.ok(
    readSubtitleDraft(failDestStorage, { ...owner, jobId: "src-quota" }),
    "source draft remains intact if destination write fails",
  );
  pass("rekeySubtitleDraft preserves source draft when destination write hits quota");
}

console.log("3b) What only the detailed editor can give back has a place of its own");
{
  const owner = { accountId: "acct-1", projectId: "proj-1" };
  const scope = { ...owner, jobId: "job-1" };
  const waiting = { ...scope, detailed: true };
  const picture = (src: string) => ({ picture: { kind: "stock" as const, src, keyword: "ข่าว", clipDuration: 7 } });
  const free = (at: number, src: string) => ({ windows: [[at, picture(src)]] as PicturesPatch["windows"], overlays: {}, freeOnly: true as const });
  const typed = (text: string) => makeState({ captions: [{ text, startMs: 0, endMs: 1_500, tag: "hook" }] });
  assert.equal(subtitleDraftKey(scope), `${SUBTITLE_DRAFT_STORAGE_PREFIX}acct-1:proj-1:job-1`, "the key of every copy until now");
  assert.notEqual(subtitleDraftKey({ ...owner, jobId: "job-1:detailed" }), subtitleDraftKey(waiting));
  assert.deepEqual([
    {}, { unsavedPictures: { windows: [], overlays: { headlineHook: null } } }, { unsavedPictures: { ...free(1, "a.mp4"), freeOnly: undefined } },
    { unsavedPictures: free(1, "a.mp4") }, { unsavedPictures: { windows: [], overlays: {}, transition: "cut" as const } },
    { unsavedPictures: { windows: [], overlays: {}, transition: null } },
  ].map((copy) => isForDetailedEditor(copy)), [false, false, false, true, true, true]);
  pass("a free picture and a way from picture to picture are the detailed editor's, everything else is anybody's");

  const storage = new MemoryStorage();
  assert.equal(writeSubtitleDraft(storage, scope, { ...typed("แบบละเอียด"), unsavedPictures: free(1, "a.mp4") }, 1_000), true);
  assert.deepEqual([...storage.map.keys()], [subtitleDraftKey(waiting)]);
  assert.equal(readSubtitleDraft(storage, scope), null, "no other page finds it");
  assert.equal(writeSubtitleDraft(storage, scope, typed("หน้าคลิป"), 2_000), true);
  assert.equal(clearSubtitleDraft(storage, scope), true);
  assert.equal(readSubtitleDraft(storage, waiting)?.captions[0].text, "แบบละเอียด");
  pass("words written or cleared on another page leave it as it is");

  const told = { ...readSubtitleDraft(storage, waiting)!, told: true as const };
  assert.equal(writeSubtitleDraft(storage, scope, told, told.savedAt), true);
  assert.deepEqual(readSubtitleDraft(storage, waiting), told);
  pass("that the person was told is kept with it");

  // A full browser: everything else goes first, and this never.
  const full = new MemoryStorage();
  assert.equal(writeSubtitleDraft(full, scope, { ...typed("รออยู่"), unsavedPictures: free(1, "a.mp4") }, 1), true);
  assert.equal(writeSubtitleDraft(full, { ...owner, jobId: "older" }, typed("เก่า"), 2), true);
  full.setItem = () => { throw new DOMException("Quota exceeded", "QuotaExceededError"); };
  assert.equal(writeSubtitleDraft(full, { ...owner, jobId: "new" }, typed("ใหม่"), 3), false);
  assert.deepEqual([...full.map.keys()], [subtitleDraftKey(waiting)]);
  pass("it is never thrown away to make room");

  // Pictures that do not fit beside the words: from another page nothing is written, rather than a copy that says less.
  const room = new MemoryStorage();
  const huge = free(1, `${"a".repeat(SUBTITLE_DRAFT_MAX_BYTES)}.mp4`);
  assert.equal(writeSubtitleDraft(room, scope, typed("หน้าคลิป"), 1), true);
  assert.equal(writeSubtitleDraft(room, scope, { ...typed("แบบละเอียด"), unsavedPictures: huge }, 2), false);
  assert.equal(readSubtitleDraft(room, scope)?.captions[0].text, "หน้าคลิป");
  pass("too much for one copy: the words of another page are not written over");

  // The clip has a new video.
  const moved = new MemoryStorage();
  const next = { ...owner, jobId: "job-2" };
  assert.equal(writeSubtitleDraft(moved, scope, { ...typed("แบบละเอียด"), unsavedPictures: free(1, "a.mp4") }, 1), true);
  assert.equal(writeSubtitleDraft(moved, scope, typed("หน้าคลิป"), 2), true);
  assert.equal(rekeySubtitleDraft(moved, owner, "job-1", "job-2")?.captions[0].text, "หน้าคลิป");
  assert.ok(readSubtitleDraft(moved, waiting), "each is carried along by itself");
  assert.equal(rekeySubtitleDraft(moved, owner, "job-1", "job-2", true)?.captions[0].text, "แบบละเอียด");
  assert.deepEqual([...moved.map.keys()].sort(), [subtitleDraftKey(next), subtitleDraftKey({ ...next, detailed: true })]);
  assert.equal(writeSubtitleDraft(moved, scope, { ...typed("ไม่ใช้"), onlyPictures: true, unsavedPictures: { ...free(1, "b.mp4"), transition: "cut" } }, 3), true);
  const both = rekeySubtitleDraft(moved, owner, "job-1", "job-2", true)!;
  assert.deepEqual([both.captions[0].text, both.onlyPictures, both.unsavedPictures!.transition, both.unsavedPictures!.freeOnly, both.savedAt, both.jobId],
    ["แบบละเอียด", undefined, "cut", true, 3, "job-2"]);
  const shown = applyPicturesPatch(NO_PICTURES, both.unsavedPictures!);
  assert.equal(shown.windows.get(1)?.src, "b.mp4");
  assert.equal(joinSubtitleDrafts(both, { ...both, ...typed("หลังสุด"), told: true }).captions[0].text, "หลังสุด");
  assert.equal(joinSubtitleDrafts(both, { ...both, told: true }).told, undefined, "something new in it is said again");
  pass("two of them become one: the later wins where both say something, and nothing else is lost");
}

console.log("3c) A copy belongs to whoever wrote it: two detailed tabs and a clip page on one storage");
{
  const owner = { accountId: "acct-1", projectId: "proj-1" };
  const scope = { ...owner, jobId: "job-1" };
  const waiting = { ...scope, detailed: true };
  const typed = (text: string) => makeState({ captions: [{ text, startMs: 0, endMs: 1_500, tag: "hook" }] });
  const free = (at: number, src: string) => ({ windows: [[at, { picture: { kind: "stock" as const, src } }]] as PicturesPatch["windows"], overlays: {}, freeOnly: true as const });
  const CUT = { windows: [], overlays: {}, transition: "cut" as const, freeOnly: true as const };
  const only = (unsavedPictures: PicturesPatch) => ({ ...typed("ไม่นับ"), onlyPictures: true as const, unsavedPictures });
  const tabs = () => {
    const storage = new MemoryStorage();
    return { storage, a: browserCopies(() => storage), b: browserCopies(() => storage), at: (place = scope as SubtitleDraftScope) => readSubtitleDraft(storage, place) };
  };
  /** Not one letter more than there is now. */
  const full = (storage: MemoryStorage) => {
    const { setItem } = MemoryStorage.prototype;
    const size = () => [...storage.map].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
    const room = size();
    storage.setItem = (key, value) => {
      if (size() - (storage.map.get(key)?.length ?? -key.length) + value.length > room) throw new DOMException("Quota exceeded", "QuotaExceededError");
      setItem.call(storage, key, value);
    };
    return () => { storage.setItem = setItem; };
  };

  {
    const { storage, a, b, at } = tabs();
    a.keep(scope, typed("คำเดิม"));
    const saved = at()!;
    writeSubtitleDraft(storage, scope, saved, saved.savedAt + 1);
    a.clear();
    assert.equal(at()?.captions[0].text, "คำเดิม", "a fresh copy with identical words belongs to its writer");
    b.keep(scope, only(CUT));
    assert.deepEqual(a.waiting(scope, false).map((copy) => copy.captions[0].text), ["คำเดิม"]);
    assert.equal(a.waiting(scope).length, 2);
    for (let i = 0; i < 100; ++i) assert.equal(a.keep(scope, typed(String(i))), false);
    assert.equal(storage.map.size, 2);
    assert.equal(a.answer(scope, saved), true);
    a.clear();
    assert.equal(at(), null);
    assert.ok(at(waiting));
    pass("ordinary tabs only offer the shared copy and never replace unfamiliar words");
  }
  {
    const { a, b, at } = tabs();
    assert.equal(a.keep(scope, only(CUT)), true);
    assert.deepEqual(a.waiting(scope), [], "nobody is asked about their own");
    b.clear();
    assert.equal(b.keep(scope, typed("แท็บสอง")), true);
    b.clear();
    assert.deepEqual([at(), at(waiting)?.unsavedPictures?.transition], [null, "cut"]);
    assert.equal(b.waiting(scope).length, 1);
    a.clear();
    assert.deepEqual([at(waiting), b.waiting(scope)], [null, []]);
    pass("saving and clearing takes only what this tab wrote");
  }
  {
    const { storage, a, at } = tabs();
    writeSubtitleDraft(storage, scope, typed("หน้าคลิป"), 1);
    assert.equal(a.keep(scope, only(CUT)), true);
    assert.equal(at()?.captions[0].text, "หน้าคลิป");
    assert.equal(a.keep(scope, typed("คำของแท็บนี้")), false, "it would hide the other's words");
    assert.deepEqual([at()?.captions[0].text, at(waiting)?.unsavedPictures?.transition], ["หน้าคลิป", "cut"]);
    pass("words of another page are neither written over nor removed");
  }
  {
    const { a, b, at } = tabs();
    a.keep(scope, only(CUT));
    const [asked] = b.waiting(scope);
    a.keep(scope, only({ ...free(1, "a.mp4"), ...CUT, windows: free(1, "a.mp4").windows }));
    assert.equal(b.answer(scope, asked), false, "it has changed since");
    assert.equal(at(waiting)?.unsavedPictures?.windows.length, 1);
    const [now] = b.waiting(scope);
    assert.equal(b.answer(scope, now), true);
    assert.deepEqual(b.waiting(scope), []);
    b.clear();
    assert.equal(at(waiting), null);
    assert.equal(b.answer(scope, now), false, "it is gone");
    pass("an answer counts only for the copy it was given for");
  }
  {
    const { a, b, at } = tabs();
    a.keep(scope, only(CUT));
    const [asked] = b.waiting(scope);
    a.keep(scope, only(CUT));
    assert.equal(b.answer(scope, asked), true, "written once more, it is still the same");
    pass("the content stands for a copy, not the moment it was written");
    assert.ok(at(waiting));
  }
  {
    const { a, b, at } = tabs();
    a.keep(scope, only(CUT));
    assert.equal(b.keep(scope, { ...typed("แท็บสอง"), unsavedPictures: free(1, "b.mp4") }), true);
    const both = at(waiting)!;
    assert.deepEqual([both.captions[0].text, both.unsavedPictures?.transition, both.unsavedPictures?.windows.length], ["แท็บสอง", "cut", 1]);
    assert.deepEqual(b.waiting(scope).map(({ unsavedPictures }) => unsavedPictures?.transition), ["cut"]);
    a.keep(scope, only(CUT)); // pagehide, after b combined the two
    assert.deepEqual(at(waiting), both, "flushing the same work leaves the other tab's write intact");
    b.clear();
    assert.deepEqual([at(waiting)?.onlyPictures, at(waiting)?.unsavedPictures], [true, CUT], "what was its own is saved, the rest is as it was");
    assert.equal(b.keep(scope, only({ ...CUT, transition: null })), false, "each would hide the other");
    assert.deepEqual(at(waiting)?.unsavedPictures, CUT);
    assert.equal(b.keep(scope, only({ ...CUT, windows: free(1, "b.mp4").windows })), true);
    b.clear();
    assert.deepEqual(at(waiting)?.unsavedPictures, CUT, "it said that as well, and took it back: the other's stays");
    b.keep(scope, only(CUT));
    b.keep(scope, typed("แท็บสอง"));
    assert.deepEqual([at(waiting)?.unsavedPictures, b.waiting(scope).length], [CUT, 1], "the same alone, and then nothing of it");
    assert.equal(b.keep(scope, only({ ...CUT, windows: free(1, "b.mp4").windows })), true);
    assert.equal(b.answer(scope, b.waiting(scope)[0]), true, "the server has it");
    b.clear();
    assert.deepEqual([at(waiting), at()], [null, null], "a save that has all of it leaves nothing to ask");
    pass("two that do not hide one another are one copy, and come apart again");
  }
  {
    // Taken away and never there are not the same.
    const { a, b, at } = tabs();
    a.keep(scope, only({ ...CUT, overlays: { backgroundMusic: null } }));
    b.keep(scope, only(CUT));
    b.clear();
    assert.deepEqual(at(waiting)?.unsavedPictures?.overlays, { backgroundMusic: null });
    pass("a thing that was taken away counts as work, too");
  }
  {
    const { storage, a } = tabs();
    writeSubtitleDraft(storage, scope, only(CUT), 2_000);
    writeSubtitleDraft(storage, scope, typed("เก่ากว่า"), 1_000);
    assert.deepEqual(a.waiting(scope).map(({ savedAt }) => savedAt), [1_000, 2_000]);
    writeSubtitleDraft(storage, scope, typed("ใหม่กว่า"), 3_000);
    assert.deepEqual(a.waiting(scope).map(({ savedAt }) => savedAt), [2_000, 3_000]);
    pass("the older one is asked about first, whichever it is");
  }
  {
    const { storage, a, at } = tabs();
    writeSubtitleDraft(storage, { ...owner, jobId: "another" }, typed("คลิปอื่น"), 1);
    a.keep(scope, typed("คำ"));
    const roomAgain = full(storage);
    assert.equal(a.keep(scope, { ...typed("คำ"), unsavedPictures: free(1, "a.mp4") }), false);
    assert.deepEqual([at()?.captions[0].text, at(waiting), storage.map.size], ["คำ", null, 2], "the words stay, and nobody else pays for it");
    const gaveWay = { ...only(CUT), version: SUBTITLE_DRAFT_VERSION, jobId: "job-1", savedAt: 5 };
    assert.equal(a.leave(scope, gaveWay), false);
    assert.deepEqual([a.holdsMore(scope), a.holdsMore({ ...scope, projectId: "proj-2" }), a.waiting(scope).length], [true, false, 1], "still asked about");
    assert.equal(a.answer(scope, gaveWay), true);
    assert.deepEqual([a.holdsMore(scope), a.waiting(scope)], [false, []]);
    assert.equal(addCopy(storage, scope, only(CUT)), false);
    roomAgain();
    assert.equal(addCopy(storage, scope, only(CUT)), true);
    assert.equal(addCopy(storage, scope, only({ ...CUT, transition: null })), false);
    pass("without room nothing is thrown away, and it is said that it is not kept");
  }
  {
    // The clip has a new video.
    const { storage, a, b, at } = tabs();
    const next = { ...owner, jobId: "job:2" };
    const there = { ...next, detailed: true };
    a.keep(scope, only(CUT));
    writeSubtitleDraft(storage, { ...owner, projectId: "proj-1:x", jobId: "job-1" }, only(CUT), 1);
    const roomAgain = full(storage);
    b.carry(owner, "job-1", "job:2");
    b.clear();
    assert.deepEqual([at(waiting)?.unsavedPictures, at(there), b.holdsMore(next)], [CUT, null, false], "it stays where it was");
    const [asked, ...more] = browserCopies(() => storage).waiting(next);
    assert.deepEqual([asked.unsavedPictures, asked.jobId, more.length], [CUT, "job-1", 0], "and is found again from there");
    roomAgain();
    b.carry(owner, "job-1", "job:2");
    assert.ok(at(waiting), "nothing is taken away before this page's own is kept, too");
    b.keep(next, typed("แท็บสอง"));
    assert.deepEqual([at(waiting), at(there)?.unsavedPictures, at(next)?.captions[0].text, b.waiting(next).length], [null, CUT, "แท็บสอง", 1]);
    pass("it goes along to the new video, or stays where it was");
  }
  {
    // Left with an older video, and answered from the new one.
    const { storage, a, b, at } = tabs();
    const next = { ...owner, jobId: "job-2" };
    a.keep(scope, only(CUT));
    assert.equal(b.answer(next, b.waiting(next)[0]), true);
    b.keep(next, only(CUT));
    assert.deepEqual([at(waiting), at({ ...next, detailed: true })?.unsavedPictures], [null, CUT]);
    b.clear();
    assert.equal(storage.map.size, 0);
    pass("an answer reaches the copy that was left with an older video");
  }
  {
    // Ordinary words of an older video are looked for by nobody.
    const { storage, b, at } = tabs();
    const next = { ...owner, jobId: "job-2" };
    writeSubtitleDraft(storage, scope, typed("หน้าคลิป"), 1);
    full(storage);
    b.carry(owner, "job-1", "job-2-with-a-longer-name");
    assert.deepEqual([at()?.captions[0].text, b.holdsMore(next), b.waiting(next).length], ["หน้าคลิป", true, 1], "this page holds them, and knows it");
    assert.equal(b.answer(next, b.waiting(next)[0]), true);
    b.clear();
    assert.deepEqual([storage.map.size, b.holdsMore(next)], [0, false]);
    pass("ordinary words that cannot be moved count as held by this page only");
  }
  {
    const { a } = tabs();
    a.keep(scope, only(CUT));
    a.forget();
    assert.equal(a.waiting(scope).length, 1);
    pass("a page that starts anew asks about its own as well");
  }
}

console.log("4) SecurityError (private browsing) and QuotaExceededError safety");
{
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        get localStorage() {
          throw new DOMException("Access is denied for this document.", "SecurityError");
        },
      },
    });
    assert.equal(safeSubtitleDraftStorage(), null);
    assert.equal(readSubtitleDraft(safeSubtitleDraftStorage(), { accountId: "a", projectId: "p", jobId: "j" }), null);
    assert.equal(
      writeSubtitleDraft(safeSubtitleDraftStorage(), { accountId: "a", projectId: "p", jobId: "j" }, makeState()),
      false,
    );
    assert.equal(clearSubtitleDraft(safeSubtitleDraftStorage(), { accountId: "a", projectId: "p", jobId: "j" }), false);
    pass("window.localStorage getter SecurityError fails silently without throwing");
  } finally {
    if (savedWindow) Object.defineProperty(globalThis, "window", savedWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }

  const securityThrowStorage: StorageLike = {
    getItem() { throw new DOMException("Access denied", "SecurityError"); },
    setItem() { throw new DOMException("Access denied", "SecurityError"); },
    removeItem() { throw new DOMException("Access denied", "SecurityError"); },
  };
  assert.equal(readSubtitleDraft(securityThrowStorage, { accountId: "a", projectId: "p", jobId: "j" }), null);
  assert.equal(writeSubtitleDraft(securityThrowStorage, { accountId: "a", projectId: "p", jobId: "j" }, makeState()), false);
  assert.equal(clearSubtitleDraft(securityThrowStorage, { accountId: "a", projectId: "p", jobId: "j" }), false);
  pass("getItem/setItem/removeItem SecurityError never throws");

  // QuotaExceededError evicts corrupt/oldest subtitle drafts first (never unrelated app keys) and retries
  const quotaStorage = new MemoryStorage();
  const unrelatedKey = "editor-v2-broll-apply:acct-1:proj-1";
  quotaStorage.setItem(unrelatedKey, '{"version":1}');
  const oldestScope = { accountId: "acct-1", projectId: "proj-1", jobId: "oldest-job" };
  const newerSiblingScope = { accountId: "acct-1", projectId: "proj-1", jobId: "newer-sibling-job" };
  const corruptKey = `${SUBTITLE_DRAFT_STORAGE_PREFIX}acct-1:proj-1:corrupt-job`;
  assert.equal(writeSubtitleDraft(quotaStorage, oldestScope, makeState(), 1_000), true);
  assert.equal(writeSubtitleDraft(quotaStorage, newerSiblingScope, makeState(), 5_000), true);
  quotaStorage.setItem(corruptKey, "{broken");

  // Initial write + first retry fail -> evicts corrupt first, then oldest, while sparing newer sibling
  let quotaFailuresRemaining = 2;
  const baseSetItem = quotaStorage.setItem.bind(quotaStorage);
  quotaStorage.setItem = (k: string, v: string) => {
    if (quotaFailuresRemaining > 0) {
      quotaFailuresRemaining -= 1;
      throw new DOMException("QuotaExceededError", "QuotaExceededError");
    }
    baseSetItem(k, v);
  };
  const freshScope = { accountId: "acct-1", projectId: "proj-1", jobId: "fresh-job" };
  assert.equal(writeSubtitleDraft(quotaStorage, freshScope, makeState({ tailHoldMs: 500 }), 6_000), true);
  assert.equal(quotaStorage.getItem(corruptKey), null, "corrupt subtitle draft was evicted first");
  assert.equal(readSubtitleDraft(quotaStorage, oldestScope), null, "oldest subtitle draft was evicted next");
  assert.ok(readSubtitleDraft(quotaStorage, newerSiblingScope), "newer sibling draft was spared once space freed");
  assert.equal(quotaStorage.getItem(unrelatedKey), '{"version":1}', "unrelated B-roll journal key was untouched");
  assert.equal(readSubtitleDraft(quotaStorage, freshScope)?.tailHoldMs, 500);
  pass("QuotaExceededError evicts corrupt then oldest subtitle drafts incrementally, spares newer & unrelated keys, and retries");

  // Persistent QuotaExceededError returns false without throwing
  const alwaysFullStorage: StorageLike = {
    length: 0,
    key: () => null,
    getItem: () => null,
    setItem: () => { throw new DOMException("Full", "QuotaExceededError"); },
    removeItem: () => {},
  };
  assert.equal(writeSubtitleDraft(alwaysFullStorage, freshScope, makeState(), 3_000), false);
  pass("persistent QuotaExceededError returns false without throwing");

  // Oversized draft (> SUBTITLE_DRAFT_MAX_BYTES) fails safely
  const giantCaptions = Array.from({ length: 120 }, (_, i) => ({
    text: "ก".repeat(1_000),
    startMs: i * 1_000,
    endMs: (i + 1) * 1_000,
    tag: "body",
  }));
  const giantSerialized = JSON.stringify(giantCaptions);
  assert.ok(Buffer.byteLength(giantSerialized, "utf8") > SUBTITLE_DRAFT_MAX_BYTES);
  const oversizeStorage = new MemoryStorage();
  assert.equal(writeSubtitleDraft(oversizeStorage, freshScope, makeState({ captions: giantCaptions }), 4_000), false);
  assert.equal(oversizeStorage.map.size, 0);
  pass("oversized draft payload is rejected before calling setItem");
}

console.log("5) Pending-edit rebase race guard (decidePendingEditResyncAction)");
{
  assert.equal(
    decidePendingEditResyncAction({
      incomingRevision: 3,
      appliedRevision: null,
      hasUnsavedLocalSubtitles: false,
      brollRebaseInFlight: false,
      forceApply: false,
    }),
    "apply-draft",
  );
  pass("clean editor adopts initial async pendingEdit normally");

  assert.equal(
    decidePendingEditResyncAction({
      incomingRevision: 3,
      appliedRevision: 3,
      hasUnsavedLocalSubtitles: true,
      brollRebaseInFlight: false,
      forceApply: false,
    }),
    "refresh-media-only",
  );
  pass("equal revision only refreshes untouched media pointers");

  assert.equal(
    decidePendingEditResyncAction({
      incomingRevision: 4,
      appliedRevision: 3,
      hasUnsavedLocalSubtitles: true,
      brollRebaseInFlight: true,
      forceApply: false,
    }),
    "preserve-local-subtitles-rebase",
  );
  assert.equal(
    decidePendingEditResyncAction({
      incomingRevision: 4,
      appliedRevision: 3,
      hasUnsavedLocalSubtitles: false,
      brollRebaseInFlight: true,
      forceApply: false,
    }),
    "preserve-local-subtitles-rebase",
  );
  pass("B-roll rebase revision bump never overwrites local subtitle edits");

  assert.equal(
    decidePendingEditResyncAction({
      incomingRevision: 5,
      appliedRevision: 3,
      hasUnsavedLocalSubtitles: true,
      brollRebaseInFlight: false,
      forceApply: false,
    }),
    "preserve-local-subtitles",
  );
  pass("unsolicited revision bump while local subtitle edits are unsaved preserves local subtitles");

  assert.equal(
    decidePendingEditResyncAction({
      incomingRevision: 5,
      appliedRevision: 3,
      hasUnsavedLocalSubtitles: true,
      brollRebaseInFlight: false,
      forceApply: true,
    }),
    "apply-forced",
  );
  pass("explicit 409 stale_revision reload forces adoption of the agent's latest draft");
}

console.log("6) Editor hook, desktop/mobile banner, and 'แก้ซับต่อ' wiring invariants");
{
  const root = process.cwd();
  const hookSource = readFileSync(
    path.join(root, "src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts"),
    "utf8",
  );
  const desktopSource = readFileSync(
    path.join(root, "src/app/(dashboard)/video-editor/_v2/PostPhase.tsx"),
    "utf8",
  );
  const mobileSource = readFileSync(
    path.join(root, "src/app/(dashboard)/video-editor/_v2/PostPhaseMobile.tsx"),
    "utf8",
  );
  const bannerSource = readFileSync(
    path.join(root, "src/app/(dashboard)/video-editor/_v2/SubtitleDraftRestoreBanner.tsx"),
    "utf8",
  );
  const shellSource = readFileSync(
    path.join(root, "src/app/(dashboard)/video-editor/_v2/EditorV2Shell.tsx"),
    "utf8",
  );

  // 1) beforeunload covers both pending B-roll and unsaved subtitle edits + flushes on unload/pagehide
  assert.match(
    hookSource,
    /const hasUnsavedChanges = pendingBrollEditCount > 0 \|\| hasUnsavedSubtitleEdits;/,
    "beforeunload guard combines pending B-roll edits and unsaved subtitle edits",
  );
  assert.match(
    hookSource,
    /window\.addEventListener\("beforeunload", warnAboutUnsavedChanges\)/,
    "beforeunload listener registered",
  );
  assert.match(
    hookSource,
    /window\.addEventListener\("pagehide", persistOnPageHide\)/,
    "pagehide listener flushes draft for mobile tab drops",
  );
  pass("beforeunload + pagehide guard covers unsaved subtitle edits");

  // 2) Debounced save, B-roll apply flush & adoptJob re-key, export clear
  assert.match(hookSource, /SUBTITLE_DRAFT_DEBOUNCE_MS/, "debounced localStorage write configured");
  assert.match(hookSource, /flushSubtitleDraftNow\(operation\.sourceJobId\)/, "flushes subtitle draft before B-roll apply");
  assert.match(hookSource, /operation\.sourceJobId\]\)\) takeCopiesAlong\(from, newJobId\)/, "moves copies on B-roll job adoption");
  assert.match(
    hookSource,
    /clearStoredSubtitleDraft\(\);\s+const exportedBaseline/,
    "clears stored draft upon successful export",
  );
  pass("debounced save, B-roll adoptJob re-key, and export clear are wired");

  // 3) Pending-edit rebase guard & 409 forced reload
  assert.match(hookSource, /decidePendingEditResyncAction\(/, "pendingEdit resync effect uses rebase race guard");
  assert.match(hookSource, /brollRebasePendingRef\.current = true;/, "marks B-roll rebase before adoptJob");
  assert.match(
    hookSource,
    /if \(result\.staleRevision\)[\s\S]{0,400}?forceApplyNextPendingEditRef\.current = true;/,
    "409 stale_revision arms forced agent draft reload",
  );
  pass("pendingEdit rebase race guard and 409 forced reload are wired");

  // 4) Restore & discard handlers restore/clear all 5 fields
  assert.match(
    hookSource,
    /function restoreSubtitleDraft\(\)[\s\S]*?setCaptions\(nextCaptions\)[\s\S]*?setOverrides\(nextOverrides\)[\s\S]*?setCfg\(nextCfg\)[\s\S]*?setCardLen\(draft\.cardLen\)[\s\S]*?setTailHoldMsState\(nextTailHoldMs\)/,
    "restoreSubtitleDraft restores captions, overrides, cfg, cardLen, and tailHoldMs",
  );
  assert.match(
    hookSource,
    /function discardSubtitleDraft\(\)[\s\S]*?clearStoredSubtitleDraft\(/,
    "discardSubtitleDraft clears stored draft and dirty state",
  );
  pass("restoreSubtitleDraft & discardSubtitleDraft cover all 5 subtitle fields");

  // 5) Desktop & mobile surfaces render SubtitleDraftRestoreBanner + Thai copy + "แก้ซับต่อ" continuity
  assert.equal(SUBTITLE_DRAFT_RESTORE_COPY.title, "พบการแก้ไขซับที่ยังไม่ได้ส่งออก");
  assert.equal(SUBTITLE_DRAFT_RESTORE_COPY.restoreLabel, "กู้คืนการแก้ไข");
  assert.equal(SUBTITLE_DRAFT_RESTORE_COPY.discardLabel, "ทิ้งฉบับร่าง");
  assert.match(bannerSource, /data-subtitle-draft-restore-banner="true"/);
  assert.match(bannerSource, /data-subtitle-draft-action="restore"/);
  assert.match(bannerSource, /data-subtitle-draft-action="discard"/);
  assert.match(
    desktopSource,
    /<SubtitleDraftRestoreBanner[\s\S]{0,200}?draft=\{ed\.restorableSubtitleDraft\}[\s\S]{0,200}?onRestore=\{ed\.restoreSubtitleDraft\}[\s\S]{0,200}?onDiscard=\{ed\.discardSubtitleDraft\}/,
    "PostPhase.tsx wires SubtitleDraftRestoreBanner",
  );
  assert.match(
    mobileSource,
    /<SubtitleDraftRestoreBanner[\s\S]{0,200}?draft=\{ed\.restorableSubtitleDraft\}[\s\S]{0,200}?onRestore=\{ed\.restoreSubtitleDraft\}[\s\S]{0,200}?onDiscard=\{ed\.discardSubtitleDraft\}/,
    "PostPhaseMobile.tsx wires SubtitleDraftRestoreBanner",
  );
  assert.match(
    shellSource,
    /job\.output\?\.editSnapshot[\s\S]{0,80}?resumeExportEditSnapshot/,
    "EditorV2Shell.tsx routes 'แก้ซับต่อ' through resumeExportEditSnapshot into PostPhase",
  );
  pass("desktop PostPhase, mobile PostPhaseMobile, and 'แก้ซับต่อ' wiring verified");
}

console.log(`\nsubtitle-draft-recovery: all ${checks} checks passed`);
