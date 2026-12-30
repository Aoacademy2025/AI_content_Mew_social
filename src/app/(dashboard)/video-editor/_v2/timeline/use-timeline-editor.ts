"use client";

/**
 * The model of the detailed editor (`TimelineEditorModel`), made from the session of the clip. The engine does things and
 * remembers them (`timeline-engine.ts`); here is only what the page shows.
 */
import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { baseBackgroundMusicEdit, previewSrcForTrack, speechSegments } from "@/lib/background-music";
import { useUnplacedAiPicture } from "@/components/clip/use-unplaced-ai-picture";
import { isStillBroll } from "@/lib/broll-playback";
import { trackEvent } from "@/lib/client-telemetry";
import { avatarLayerUnavailableReason } from "@/lib/editor-layer-visibility";
import { MAX_EDITOR_STYLE_PRESETS_PER_KIND, type EditorStylePreset } from "@/lib/editor-style-preset-contract";
import { structureProblem } from "@/lib/broll-windows-now";
import { automaticTitleTime, isTimedHeadline } from "@/lib/headline-hook";
import { withLookText, type Look } from "@/lib/look";
import { normalizeMotionTemplateConfig, parseMotionTemplateIdFromUri, type MotionTemplateConfig } from "@/lib/motion-broll-catalog";
import { directionForInsert } from "@/lib/motion-direction";
import { compareNarrationDuration } from "@/lib/narration-target";
import { motionWindowCopy } from "@/lib/picked-motion-insert";
import { loanwordSpans } from "@/lib/thai-loanwords";
import type { AgentChanges, ClipSpan, DetailedClipSession } from "../clip-session-types";
import { PENDING_EDIT_BANNER_TEXT } from "../pending-edit-view";
import { captionCutPlaces, enforceV2ExportCardLineBudget } from "../subtitle-style";
import {
  able, addReason, CAN, chosenCaption, chosenPicture, commandsOf, GOING_IN, headlineHereReason, pictureSplitReason, previewOf, rowsOf, cardOf, reusable, splitReason,
  type ClipFacts, type ClipNow, type ClipView, type PictureFile,
} from "./timeline-commands";
import { bringsPicture, createTimelineEngine, NO_LOGO_RIGHT, withKept, type TimelineEngine, type Ways } from "./timeline-engine";
import { hasMusic, type Command, type SavedLooks, type TimelineEditorModelWithoutExport, type TimelineNotice } from "./types";

type FilmWindow = {
  src?: unknown; keyword?: unknown; clipDuration?: unknown; stillImage?: boolean; provider?: string; motionTemplate?: unknown;
};
const NO_FILM: never[] = [];
const filmOf = (config: unknown) => (config as { bgVideos?: (FilmWindow | undefined)[] } | null)?.bgVideos ?? NO_FILM;

const command = (reason: string | null, run: () => void): Command => ({ ...able(reason), run });
const isPart = <Item,>(some: readonly Item[], all: readonly Item[]) => {
  const known = new Set(all.map((item) => JSON.stringify(item)));
  return some.every((item) => known.has(JSON.stringify(item)));
};
const saidYesTo = (changes: AgentChanges, agreed: AgentChanges | null) =>
  !!agreed && isPart(changes.windows, agreed.windows) && isPart(changes.text, agreed.text) && isPart(changes.other, agreed.other);

/** "บันทึกเป็นแบรนด์ของฉัน": the address of it, when the look of this clip can become a brand. */
function useBrandOffer({ projectId, jobId, allowed }: { projectId: string; jobId: string | null; allowed: boolean }) {
  const [offer, setOffer] = useState<{ jobId: string; properties: Record<string, string> } | null>(null);
  useEffect(() => {
    if (!jobId || !allowed) return;
    const away = new AbortController();
    void (async () => {
      try {
        const answer = await fetch(`/api/videos/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store", signal: away.signal });
        const job = answer.ok ? await answer.json() : null;
        const preflightId = typeof job?.contentPreflightId === "string" ? job.contentPreflightId.trim() : "";
        const source = job?.projectVisualContext?.source;
        if (job?.status !== "done" || job.projectId !== projectId || !preflightId || (source !== "project-look" && source !== "suggested")) return;
        const properties = { projectId, videoJobId: jobId, preflightId, source };
        trackEvent("brand_profile_save_prompt_shown", { path: "/video-editor", properties });
        setOffer({ jobId, properties });
      } catch {
        // It is an offer. Without an answer there is none.
      }
    })();
    return () => away.abort();
  }, [allowed, jobId, projectId]);
  return allowed && offer?.jobId === jobId ? offer.properties : null;
}
const brandHref = ({ projectId, preflightId, videoJobId }: Record<string, string>) => `/brands?${new URLSearchParams({ new: "1", projectId, preflightId, videoJobId })}`;

function savedLooks<Saved extends EditorStylePreset>(
  { stylePresets }: DetailedClipSession["editor"], list: readonly Saved[], kind: EditorStylePreset["kind"], engine: TimelineEngine,
): SavedLooks<Saved> {
  return {
    loading: stylePresets.loading,
    busy: Boolean(stylePresets.busy),
    list,
    use: engine.useSaved,
    save: {
      ...able(list.length >= MAX_EDITOR_STYLE_PRESETS_PER_KIND ? `บันทึกไว้ครบ ${MAX_EDITOR_STYLE_PRESETS_PER_KIND} ชุดแล้ว ลบชุดเก่าก่อน` : null),
      run: engine.saveLooks[kind],
    },
    remove: engine.removeLook,
  };
}

/** Whether the clip could not be saved. It stays so while it is tried again (after 3, 10 and then every 30 seconds): a banner
 *  that goes for the length of each try moves the page, and its button leaves the finger. Without the net it is not said. */
function useSaveFailed(session: DetailedClipSession): boolean {
  const { save, offline, status, puttingPicturesIn, restore, conflict, editor } = session;
  const others = offline || status !== "ready" || puttingPicturesIn || (!!restore && editor.restores !== "nothing") || !!conflict;
  const [failed, setFailed] = useState(false);
  const next = others || save === "saved" ? false : save === "unsaved" || failed;
  if (next !== failed) setFailed(next);
  return next;
}

function noticesOf(session: DetailedClipSession, engine: TimelineEngine, saveFailed: boolean, picture: ReturnType<typeof useUnplacedAiPicture>): TimelineNotice[] {
  const { closed, agreed, unplaced, goingBack } = engine.desk();
  const { editor, project, restore, agentChanges } = session;
  const all: TimelineNotice[] = [];
  const closes = (words: string) => () => engine.closeNotice(words);
  if (session.offline) {
    all.push({ id: "offline", tone: "trouble", words: "ไม่มีเน็ต งานยังอยู่ในเครื่องนี้", buttons: [], dismiss: null });
  } else if (saveFailed) {
    all.push({
      id: "save-failed", tone: "trouble", words: "ยังบันทึกไม่ได้", buttons: [{ name: "ลองอีกครั้ง", ...command(null, () => void session.saveNow()) }], dismiss: null,
    });
  }
  // What an agent or the clip still needs before a file can be made of it.
  const missing = (editor.pendingEditBanner ?? "").split(" · ").filter((words) => words && words !== PENDING_EDIT_BANNER_TEXT)
    .map((words) => words.replace(/^ช่วง (\d+): /, "ภาพ $1 ")).join(", ");
  if (session.status === "ready" && missing) all.push({ id: "pictures-failed", tone: "trouble", words: missing, buttons: [], dismiss: null });
  if (restore) {
    all.push({
      id: "newer-subtitles", tone: "news",
      words: editor.offerChanged ? `การแก้ที่ค้างไว้เพิ่งเปลี่ยนจากอีกหน้าหนึ่ง${editor.offerChanged === "again" ? " เลือกอีกครั้ง" : ""}`
        : !editor.restorableSubtitleDraft?.unsavedPictures ? "มีซับที่แก้ค้างไว้ในเครื่องนี้"
        : editor.restores === "nothing" ? "ภาพที่แก้ค้างไว้ใส่กลับไม่ได้ ช่วงเดิมไม่อยู่แล้ว"
        : editor.restores === "part" ? "มีการแก้ค้างไว้ในเครื่องนี้ ภาพบางช่วงใส่กลับไม่ได้แล้ว" : "มีการแก้ค้างไว้ในเครื่องนี้",
      buttons: [...(editor.restores === "nothing" ? [] : [{ name: "กู้คืน", ...command(null, engine.restoreWords) }]), { name: "ไม่ใช้", ...command(null, engine.discardWords) }], dismiss: null,
    });
  }
  if (picture) all.push({
    id: "unplaced-ai", tone: "news", words: picture.words, dismiss: null,
    buttons: [{ name: "บันทึกภาพลงเครื่อง", ...command(null, picture.save) }, { name: "ไม่ใช้", ...command(null, picture.dismiss) }],
  });
  if (agentChanges && !saidYesTo(agentChanges, agreed)) {
    all.push({
      id: "agent", tone: "news", words: "AI แก้คลิปนี้ไว้",
      buttons: [
        { name: "กลับไปก่อน AI แก้", ...command(session.puttingPicturesIn ? GOING_IN : goingBack ? "กำลังกลับไปแบบเดิม" : null, engine.beforeAgent) },
        { name: "ใช้แบบนี้", ...command(null, engine.agreeWithAgent) },
      ],
      dismiss: engine.agreeWithAgent,
    });
  }
  if (session.subtitleNote && !closed.includes(session.subtitleNote)) {
    all.push({ id: "subtitle-note", tone: "news", words: session.subtitleNote, buttons: [], dismiss: closes(session.subtitleNote) });
  }
  const { preview } = editor;
  const spoken = session.status === "ready" && project.mode === "script" && preview?.voiceUrl
    ? compareNarrationDuration(project.scriptTargetDurationSec, preview.audioDurationMs) : null;
  if (spoken && !spoken.withinTarget) {
    const words = `เสียงยาว ${Math.round(spoken.actualSec)} วินาที ${spoken.deltaSec > 0 ? "เกิน" : "สั้นกว่า"}ที่ตั้งไว้`;
    if (!closed.includes(words)) {
      all.push({
        id: "spoken-length", tone: "news", words, listen: preview!.voiceUrl!, dismiss: closes(words),
        buttons: [{ name: "แก้สคริปต์", ...command(null, engine.changeScript) }, { name: "ทำใหม่", ...command(null, engine.makeAgain) }],
      });
    }
  }
  if (unplaced) {
    all.push({
      id: "presenter-place", tone: "trouble", words: "ที่ใหม่ยังไม่ได้ลงในไฟล์", dismiss: engine.placeSeen,
      buttons: [{ name: "ปรับอีกครั้ง", ...command(null, engine.placeAgain) }],
    });
  }
  return all;
}

/** Asked for the chosen card with every step of the red line, so what is known of a text is kept. */
function cutTest(wordLook: DetailedClipSession["wordLook"]): ClipFacts["canCut"] {
  const known = new Map<string, boolean>();
  return (text) => {
    if (!known.has(text)) known.set(text, withLookText(wordLook, () => captionCutPlaces(text, loanwordSpans(text)).length > 0));
    return known.get(text)!;
  };
}

export function useTimelineEditor({ session: given, ways }: { session: DetailedClipSession; ways: Ways }): {
  model: TimelineEditorModelWithoutExport;
  /** The session with the pictures that wait for the clip to take them. What the page shows. */
  session: DetailedClipSession;
} {
  const [engine] = useState(() => createTimelineEngine(given));
  // Before the desk is read: what was chosen for a picture is drawn at its place under the number it has now.
  engine.follow(given);
  const desk = useSyncExternalStore(engine.subscribe, engine.desk, engine.desk);
  const { clock } = engine;
  const windows = useMemo(() => withKept(given.windows, desk.kept), [given.windows, desk.kept]);
  const session = useMemo(() => (windows === given.windows ? given : { ...given, windows }), [given, windows]);
  const { editor: ed, project, rights, durationMs, captions, overrides, uploaded, puttingPicturesIn: goingIn } = session;
  const { previewConfig, preview, effectiveWords, effectiveFullText, cardLen, cfg, logo: logoFile } = ed;
  const config = previewConfig as Record<string, unknown> | null;
  const isReady = session.status === "ready";
  const saveFailed = useSaveFailed(session);
  const unplacedAi = useUnplacedAiPicture(given);
  const { playing } = given.player;
  const brand = useBrandOffer({ projectId: session.projectId, jobId: isReady ? session.baseJobId : null, allowed: project.brandLibraryAllowed });

  // ── The clip, as the time line draws it ──
  const lineLook = cfg.look;
  const shownWords = useMemo<ClipFacts["shownWords"]>(() => (words) => enforceV2ExportCardLineBudget(
    words.captions, words.overrides, effectiveWords, effectiveFullText, cardLen, cfg.fontSize, { look: lineLook },
  ), [cardLen, cfg.fontSize, effectiveFullText, effectiveWords, lineLook]);
  const { wordLook } = session;
  const canCut = useMemo(() => cutTest(wordLook), [wordLook]);
  const songTitle = useMemo<ClipFacts["songTitle"]>(() => (track) =>
    desk.songs?.find((song) => track !== null && song.track === track)?.title ?? (track ? "เพลงที่เลือกไว้" : "เพลงของคลิปนี้"), [desk.songs]);
  const isOn = hasMusic(session.music);
  const madeMusic = useMemo(() => baseBackgroundMusicEdit(config), [config]);
  const song = isOn ? session.music.value : engine.lastMusic()?.value ?? (session.music.baseHasMusic ? madeMusic.edit : null);
  const clip = engine.same<ClipNow>("clip", {
    captions, captionIds: engine.idsOf(captions), overrides, windows, headline: session.headline, music: session.music, song,
    voice: ed.voiceVolume.value, layers: session.player.layerVisibility,
  });
  const picturesOff = rights.pictures ? null : "คลิปนี้เปลี่ยนภาพไม่ได้";
  const settingsOff = picturesOff ?? (goingIn ? GOING_IN : null);
  const { windowEdits } = ed;
  const base = useMemo(() => ({ windows: filmOf(config) as readonly unknown[], edits: windowEdits }), [config, windowEdits]);
  const cutsOff = useMemo(() => (session.structureOff ? "ตอนนี้ยังแยกหรือลบภาพไม่ได้" : structureProblem(base.windows, base.edits)), [base, session.structureOff]);
  const voiceOff = ed.voiceVolume.available && session.voiceAvailable !== false ? null : "เสียงพูดรวมอยู่ในวิดีโอ ปรับแยกไม่ได้";
  const musicOff = rights.music ? null : "คลิปนี้เปลี่ยนเพลงไม่ได้";
  const spans: readonly ClipSpan[] = uploaded ? [{ startMs: 0, endMs: durationMs }] : session.presenterSpans;
  const spoken = useMemo(() => speechSegments({ words: preview?.words, captions: preview?.captions }), [preview]);
  const facts = engine.same<ClipFacts>("facts", {
    durationMs, tailHoldMs: session.tailHoldMs, uploaded, presenterSpans: spans.length ? spans : null,
    canHidePresenter: ed.layerAvailability.avatar ? null : avatarLayerUnavailableReason({ isUploadedPresenter: uploaded }),
    canMovePresenter: ed.canAdjustAvatar ? null : uploaded ? "พิธีกรอยู่ในวิดีโอที่อัปโหลด ย้ายไม่ได้" : "คลิปนี้ย้ายพิธีกรไม่ได้",
    canChangePictures: picturesOff, canSetPictures: settingsOff, canCutPictures: cutsOff, base, canChangeMusic: musicOff, canChangeVoice: voiceOff,
    voice: { src: preview?.voiceUrl ?? null, spoken },
    songTitle, songFile: previewSrcForTrack, byAgent: session.agentChanges, shownWords, canCut, subtitleTop: cfg.verticalPos,
  });
  const rows = engine.same("rows", rowsOf(clip, facts, engine.switches));
  const selection = desk.selection && cardOf(rows, desk.selection) ? desk.selection : null;
  const view = useMemo<ClipView>(() => ({ clip, facts, rows, selection }), [clip, facts, rows, selection]);

  // ── What depends on where the red line is, and only that much of it ──
  useSyncExternalStore(clock.subscribe, () => {
    const now = clock.now();
    const ofCard = selection?.row === "pictures" ? pictureSplitReason(view, now) : selection?.row === "headline" ? headlineHereReason(view, now) : splitReason(view, now);
    return `${addReason(clip, now, durationMs)}|${ofCard}`;
  }, () => "");
  const chosen = commandsOf(view, clock.now(), engine.run);
  const shown = useMemo(
    () => (desk.pointed ? previewOf(desk.pointed, view, engine.clock.now(), engine.switches) : null), [desk.pointed, engine, view],
  );

  // ── ภาพ ──
  const place = chosenPicture(view);
  const window = place < 0 ? null : windows[place];
  const film = filmOf(config);
  const files = engine.same<(PictureFile | null)[]>("film", windows.map(({ index, baseIndex = index, picture, edit }) => {
    const raw = film[baseIndex];
    if (!raw || typeof raw.src !== "string" || !raw.src || raw.motionTemplate || parseMotionTemplateIdFromUri(raw.src)) return null;
    // A moment of a longer film: the person's own, under the clip.
    if (!(edit && bringsPicture(edit)) && picture?.atSec !== undefined) return null;
    const still = isStillBroll(raw);
    return {
      src: raw.src, picture: { src: raw.src, still }, keyword: typeof raw.keyword === "string" && raw.keyword ? raw.keyword : null,
      ...(!still && typeof raw.clipDuration === "number" ? { clipDuration: raw.clipDuration } : {}),
    };
  }));
  const reuse = useMemo(() => reusable({ windows, film: files, before: desk.files, chosen: place }), [desk.files, files, place, windows]);
  // The engine hears of it before any part does.
  useInsertionEffect(() => {
    engine.arrive({ session: given, view: { ...view, reuse }, ways, brand: brand && { href: brandHref(brand), properties: brand } });
  });
  useLayoutEffect(() => { engine.settle(); });
  useInsertionEffect(() => { engine.come(); }, [engine]);
  useEffect(() => () => engine.goAway(), [engine]);
  // Chosen while others go in: only this page knows of it, so the browser asks before it closes.
  const waits = desk.kept.length > 0;
  useEffect(() => {
    if (!waits) return;
    const stay = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    addEventListener("beforeunload", stay);
    return () => removeEventListener("beforeunload", stay);
  }, [waits]);
  useEffect(() => { if (isReady && rights.music) void engine.songs(); }, [engine, isReady, rights.music]);

  const setting = window && ed.brollWindowStyle(window.index);
  const shorter = chosen?.commands.find(({ id }) => id === "picture-shorter");
  const longer = chosen?.commands.find(({ id }) => id === "picture-longer");
  const drawLook = config?.look;
  const wordsOf = useMemo(() => {
    const said = withLookText(drawLook as Look | undefined, () => motionWindowCopy(windows, captions, preview));
    return (index: number) => said[windows.findIndex((one) => one.index === index)]?.text ?? "";
  }, [captions, drawLook, preview, windows]);
  const { activeTemplateId } = ed;
  const brandCi = useMemo(() => directionForInsert(config, activeTemplateId, captions.map(({ text }) => text).join(" "), cfg)
    ?? { primaryColor: cfg.accentColor, accentColor: cfg.textColor, fontFamily: cfg.fontFamily }, [activeTemplateId, captions, cfg, config]);
  const sceneOf = useCallback((index: number): MotionTemplateConfig | null => {
    const { edit = null, baseIndex = index } = windows.find((one) => one.index === index) ?? {};
    const from = edit && bringsPicture(edit) && !edit.original ? edit : film[baseIndex];
    return normalizeMotionTemplateConfig(from?.motionTemplate, parseMotionTemplateIdFromUri(from?.src) ?? undefined);
  }, [film, windows]);
  const scene = window ? sceneOf(window.index) : null;

  // ── ซับ, พาดหัว, โลโก้ ──
  const caption = chosenCaption(view);
  const isOne = desk.scope === "one" && caption >= 0;
  const own = isOne ? overrides[caption] : undefined;
  const hook = session.headline;
  const automatic = automaticTitleTime(hook, ed.totalDurationMs);
  const { logoEntitlement } = project;
  // logoFile.unsaved also covers an ordinary autosave in progress, even
  // for another tool. There is nothing to retry until that save fails.
  const logoSaveFailed = project.saveStatus === "error";

  const model = engine.same<TimelineEditorModelWithoutExport>("model", {
    projectId: session.projectId,
    name: session.name,
    setName: engine.setName,
    uploaded,
    save: { state: waits && session.save === "saved" ? "unsaved" : session.save, now: engine.saveNow },
    history: { undo: command(engine.undoReason(), engine.undo), redo: command(engine.redoReason(), engine.redo) },

    transport: {
      clock, playing: playing || desk.staying, durationMs: durationMs + session.tailHoldMs,
      toggle: engine.toggle, pause: engine.pause, seek: engine.seek,
      muted: ed.previewMuted, setMuted: engine.setMuted, volume: ed.previewVolume, setVolume: engine.setVolume,
      opening: {
        ...command(session.player.previewVideoUrl ? null : "รอคลิปโหลดก่อน", engine.seeOpening), playing: desk.opening,
        advice: desk.dark ? { words: "ภาพช่วงเปิดมืดมาก อาจมองไม่เห็นตัวแบบ", keep: engine.keepOpening, fix: engine.fixOpening } : null,
      },
    },
    rows, selection, select: engine.select, chosen,
    commandPreview: { shown, point: engine.pointer.point },
    drag: engine.drag,
    view: { zoom: desk.zoom, setZoom: engine.setZoom, snap: desk.snap, setSnap: engine.setSnap },

    words: {
      captions, overrides, setText: engine.setText, add: command(addReason(clip, clock.now(), durationMs), engine.addWords),
      loanwordSpans, spoken: effectiveWords?.length ? effectiveWords : null,
    },
    panel: { tab: desk.tab, isOpen: desk.toolOpen, open: engine.openPanel, close: engine.closePanel, wish: desk.wish, done: engine.wishDone },

    style: {
      activeId: activeTemplateId, use: { ...CAN, run: engine.useStyle }, music: able(musicOff), openMotion: { ...able(picturesOff), run: engine.openMotion },
    },
    picture: {
      right: able(picturesOff), windows, settings: able(settingsOff),
      chosen: window && setting && shorter && longer
        ? { window, number: place + 1, settings: { ...setting, enabled: window.enabled }, shorter, longer } : null,
      request: { accountId: session.accountId, projectId: session.projectId, videoJobId: session.baseJobId ?? "", ...session.pictureSearch },
      placeAt: engine.placeAt, choose: engine.choose, reuse: { list: reuse, use: engine.reuse }, change: engine.changePictures, setTransition: engine.setTransition,
      transitionDefault: { value: ed.brollTransitionDefault, set: engine.setTransitionDefault },
      ownFile: able(rights.ownFile ? null : "แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้"),
      ai: rights.aiPicture, aiReason: rights.aiPicture ? null : session.aiPictureReason ?? "คลิปนี้สร้างภาพด้วย AI ไม่ได้", setAiLeft: session.setAiPictureLeft,
      motion: { now: scene, sceneOf, wordsOf, brandCi, look: drawLook },
      tailHoldMs: session.tailHoldMs, setTailHoldMs: engine.setTailHold,
      movement: window?.canMove && setting ? { value: setting.movement, set: engine.setMovement } : null,
    },
    subtitle: {
      look: cfg, madeLook: session.madeLook, set: engine.setLook,
      scope: { value: isOne ? "one" : "all", set: engine.setScope, one: able(caption < 0 ? "เลือกซับก่อน" : null) },
      colors: { textColor: own?.textColor ?? cfg.textColor, accentColor: own?.accentColor ?? cfg.accentColor },
      setColor: engine.setColor, clearColor: engine.clearColor, cardLen, setCardLen: engine.setCardLen,
      found: {
        pointNumbers: ed.hasPointNumbers,
        statCards: { count: ed.statCardsStatus.count, words: ed.statCardsStatus.helperText ?? ed.statCardsStatus.badgeText ?? null },
      },
      saved: savedLooks(ed, ed.stylePresets.subtitle, "subtitle", engine),
    },
    headline: {
      value: hook, set: engine.setHeadline, shownAtPercent: hook.enabled ? hook.topPercent : null,
      automaticTime: { on: !hook.timeChosen && !isTimedHeadline(hook) && hook.durationMs === automatic.durationMs, use: engine.automaticHeadlineTime },
      ideas: {
        state: ed.headlineSuggestionState, words: ed.headlineSuggestionError, list: ed.headlineSuggestions,
        ask: command(ed.headlineSuggestionState === "loading" ? "กำลังคิดให้อยู่" : null, engine.askIdeas), use: engine.useIdea,
      },
      saved: savedLooks(ed, ed.stylePresets.headline, "headline", engine),
      wholeClip: { ...able(hook.enabled ? null : "เปิดพาดหัวก่อน"), on: !!hook.wholeClip, set: engine.setWholeClip },
    },
    logo: {
      right: { state: logoEntitlement, retry: logoEntitlement === "resolving" && project.logoEntitlementStalled ? engine.retryLogoRight : null },
      value: session.logo, set: engine.setLogo,
      shown: { ...able(!rights.logo ? NO_LOGO_RIGHT : session.logo ? null : "คลิปนี้ยังไม่มีโลโก้"), on: !!session.logo?.enabled, set: engine.showLogo },
      file: {
        asset: logoFile.asset, loading: logoFile.loading, saving: logoFile.saving, unsaved: logoSaveFailed, error: logoFile.error, upload: engine.uploadLogo,
      },
      saveAsDefault: engine.saveLogoAsDefault, retrySave: logoSaveFailed && !logoFile.saving ? engine.retryLogoSave : null,
      saved: savedLooks(ed, ed.stylePresets.logo, "logo", engine),
    },
    music: {
      right: able(musicOff), ownFile: able(rights.ownFile ? null : "แพ็กเกจนี้ใช้ไฟล์ของตัวเองไม่ได้"),
      isOn, value: session.music.value, isFirst: !session.music.changed, set: engine.setMusic,
      level: able(musicOff ?? (!isOn ? "ยังไม่มีเพลง" : session.music.value.track === null ? "เพลงนี้ปรับความดังไม่ได้" : null)),
      backToFirst: session.music.baseHasMusic ? command(musicOff ?? (session.music.changed ? null : "ใช้เพลงแรกอยู่แล้ว"), engine.firstMusic) : null,
      voiceVolume: { ...able(voiceOff), value: ed.voiceVolume.value, set: engine.setVoice },
      sceneSound: { ...CAN, on: cfg.sfxMode !== "none", set: engine.setSceneSound },
    },
    presenter: (facts.presenterSpans || desk.placement) && {
      placing: !!desk.placement,
      open: desk.presenterTool, close: engine.closePresenter, placed: engine.presenterPlaced,
      given: ed.canAdjustAvatar && preview?.avatarModel && preview.avatarMode && preview.avatarVideoUrl && ed.compositeBaseUrl ? {
        onBusyChange: engine.presenterBusy, canKeep: engine.sameFilm,
        avatarId: preview.avatarModel, avatarMode: preview.avatarMode, introSecs: preview.avatarIntroSecs ?? 5, tailSecs: preview.avatarTailSecs ?? 5,
        avatarVideoUrl: preview.avatarVideoUrl, tailAvatarUrl: preview.tailAvatarUrl ?? null, bgVideoUrl: ed.compositeBaseUrl,
        logoOverlay: session.logo ?? undefined, logoAsset: logoFile.asset, logoVisible: ed.layerVisibility.logo, jobId: session.baseJobId,
      } : null,
    },

    say: engine.say, said: desk.said, notices: noticesOf(session, engine, saveFailed, unplacedAi), question: desk.question,
    conflict: session.conflict && {
      mine: { name: "ฉบับในเครื่องนี้", changedAt: session.conflict.mineChangedAt },
      newest: { name: "ฉบับล่าสุดในสตูดิโอ", changedAt: session.conflict.newestChangedAt },
      keepMine: engine.keepMine, takeNewest: engine.takeNewest, refresh: session.conflict.mustRefresh ? engine.readNewest : null,
      busy: ({ local: "mine", server: "newest", refresh: "refresh" } as const)[session.conflict.resolving || "none" as "local"] ?? null,
      error: session.conflict.error,
    },

    links: {
      back: engine.back, go: engine.go, openProject: engine.openProject, deleted: engine.deleted,
      newProject: command(goingIn ? GOING_IN : null, engine.newProject), oldLook: engine.oldLook,
      saveAsBrand: brand && command(null, engine.saveAsBrand),
    },
  });
  return { model, session };
}
