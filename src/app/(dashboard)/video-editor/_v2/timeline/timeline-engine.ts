/**
 * Everything that can be done on the page of the detailed editor. One engine lives as long as the page, and its functions
 * stay the same: they read the newest clip, never the one of the render they were taken from. `use-timeline-editor.ts`
 * tells it what was rendered (`arrive`, `settle`) and draws the model from it.
 *
 * Every change goes through `act`: it is on the screen when `act` comes back, and what it changed is one step of the
 * history. What changes without `act` was changed by somebody else, an AI agent or another window.
 */
import { flushSync } from "react-dom";
import { backgroundMusicTrackPath, type BackgroundMusicEdit } from "@/lib/background-music";
import { adoptOldAiOrders, aiOrderTarget, aiPictureFits, aiPicturePlaced, type AiPictureOrder, clipOf, followAiOrders, forgetPlaced } from "@/lib/ai-picture-orders";
import { splitWindow, deleteWindow } from "@/lib/broll-windows-now";
import { effectiveBrollFit, isBrollTransition, type BrollMovement, type BrollTransition, type BrollTransitionEdit } from "@/lib/broll-window-style";
import type { EditorStylePreset } from "@/lib/editor-style-preset-contract";
import { automaticTitleTime, clampHeadlineHookDurationMs, type HeadlineHookConfig, type HeadlineHookSuggestion } from "@/lib/headline-hook";
import { normalizeLogoOverlayConfig, type LogoOverlayConfig } from "@/lib/logo-overlay";
import { withLookText } from "@/lib/look";
import { startPlayback } from "@/lib/media-playback";
import { createHomeKeeper, findHome, homeOf, type PictureDeletion, type PictureHome } from "@/lib/picture-home";
import type { MotionThemeId } from "@/lib/motion-broll-catalog";
import { pickDefaultMusicTrack, type MusicTrackForMoodPick } from "@/lib/music-mood";
import { activeStylePacks, type ActiveStylePackId } from "@/lib/style-pack-catalog";
import { loanwordSpans } from "@/lib/thai-loanwords";
import { chooseStudioLook } from "@/lib/use-studio-look";
import { clipHref, detailEditorHref } from "@/components/clip/clip-href";
import { trackEvent } from "@/lib/client-telemetry";
import type {
  AgentChanges, ClipPicture, ClipWindow, DetailedClipSession, DiscardPendingEditAnswer, DiscardPendingEditRequest, PictureChoice,
} from "../clip-session-types";
import { PICTURE_KEYS } from "../pending-edit-view";
import { restyleSubtitles, splitCaptionAt, type V2Caption, type V2CardLen, type V2SubConfig } from "../subtitle-style";
import type { ClipWork, WindowEdit } from "../usePostPhaseEditor";
import { createFilmClock } from "./timeline-clock";
import {
  addReason, addWords, alignIds, cardOf, chosenCaption, chosenPicture, deleteWords, headlineAt, headlineHereReason, headlineSpan, jointBy, keep, mergeWords, moveWords,
  pictureId, pictureSplitReason, previewOf, SPLIT_REASONS, splitWords,
  type ClipView, type PictureFile, type RowSwitches, type Words,
} from "./timeline-commands";
import {
  commandPointer, hasMusic, surface, TIMELINE, type PanelWish, type PictureInClip, type PicturePlace, type TimelineCommandId, type TimelineEditorPageProps, type TimelineMove, type TimelineQuestion,
  type TimelineSelection, type TimelineTab,
} from "./types";
import { changedParts, createTimelineHistory, isPicturePart, movesPlaces, partsOf, workOf, type PartName, type WorkPart } from "./use-timeline-history";

/** A picture that was chosen while the clip could not take it. It is shown, and given again (`giveKept`). */
export type KeptPictures = {
  places: { at: PicturePlace; picture: ClipPicture | null; keyword: string | null; edit: WindowEdit; order?: AiPictureOrder }[];
  /** Only while every place is there. It reads their numbers of that moment. */
  give: () => unknown;
  /** How many steps there were when it was chosen: undo takes it away before those. */
  steps: number;
};
/** A song of the studio's library, or an own file (`own`). `track`: as a clip names it. */
export type LibrarySong = MusicTrackForMoodPick & { title: string; own: boolean; track: string | null };

/** What is only on the screen. */
export type Desk = {
  selection: TimelineSelection | null;
  tab: TimelineTab;
  toolOpen: boolean;
  wish: PanelWish | null;
  zoom: number;
  snap: boolean;
  scope: "all" | "one";
  /** "ดู 3 วิแรก" runs. */
  opening: boolean;
  /** It was seen to the end, and it was dark. */
  dark: boolean;
  /** The last picture stays after the film: the red line runs without it. */
  staying: boolean;
  presenterTool: "corner" | "place" | null;
  placement: { jobId: string | null; baseUrl: string; result?: { videoUrl: string; kept: boolean } } | null;
  /** The presenter was moved, and the clip could not keep it. */
  unplaced: boolean;
  said: { turn: number; words: string } | null;
  question: TimelineQuestion | null;
  pointed: TimelineCommandId | null;
  /** Notices that were closed, by their words. */
  closed: readonly string[];
  /** Changes of an agent the person has said yes to. */
  agreed: AgentChanges | null;
  /** The way back before the agent is being asked for. */
  goingBack: boolean;
  kept: readonly KeptPictures[];
  /** Taken away again with undo. */
  keptAgain: readonly KeptPictures[];
  /** Stock and own files chosen since the page was opened, and what is known of them. */
  files: readonly PictureFile[];
  songs: readonly LibrarySong[] | null;
};

const TAB_OF: Partial<Record<TimelineSelection["row"], TimelineTab>> = { pictures: "picture", captions: "subtitle", headline: "headline", music: "music" };
const HEADLINE_WORDS = ["headline", "subheadline", "enabled"];
export const NO_LOGO_RIGHT = "แพ็กเกจนี้ใส่โลโก้ไม่ได้";
export const CANNOT_USE = "ใช้ภาพนี้ไม่ได้";
const OPENING_MS = 3_000;

const withoutPicture = (edit: WindowEdit | null | undefined): WindowEdit => {
  const rest: WindowEdit = { ...edit };
  for (const key of PICTURE_KEYS) delete rest[key];
  // It was chosen for the picture that goes.
  delete rest.movement;
  return rest;
};
export const bringsPicture = (edit: WindowEdit) => Boolean(edit.src || edit.motionTemplate || edit.original);

/** The clip with the pictures that wait for it. */
export function withKept(windows: ClipWindow[], kept: readonly KeptPictures[]): ClipWindow[] {
  if (!kept.length) return windows;
  const places = new Map(kept.flatMap((one) => one.places.map((place) => [place.at.index, place] as const)));
  return windows.map((window) => {
    const place = places.get(window.index);
    if (!place) return window;
    return {
      ...window, picture: place.picture, keyword: place.keyword, enabled: place.edit.enabled ?? true, edit: { ...withoutPicture(window.edit), ...place.edit },
      first: place.edit.original ? { state: "shown" } : window.first.state === "shown" ? { state: "there", picture: window.picture } : window.first,
    };
  });
}

/** The upper half of what the film shows is nearly all black. Only the picture is read: no words, no logo. */
function isDark(video: HTMLVideoElement): boolean {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 86;
    const context = canvas.getContext("2d");
    if (!context || !video.videoWidth || video.readyState < 2) return false;
    context.drawImage(video, 0, 0, video.videoWidth, video.videoHeight / 2, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let black = 0;
    for (let at = 0; at < data.length; at += 4) {
      const light = .2126 * data[at] + .7152 * data[at + 1] + .0722 * data[at + 2];
      if (data[at + 3] && light <= .06 * 255) black += 1;
    }
    return black >= .97 * canvas.width * canvas.height;
  } catch {
    // A film from elsewhere may play and not be read.
    return false;
  }
}

/** What the page can do that the engine cannot. */
export type Ways = Pick<TimelineEditorPageProps, "onLeave"> & {
  /** Another page of the studio. */
  go: (href: string) => void;
  /** The same page for another project: it is loaded anew. */
  load: (href: string) => void;
};
/** The clip as it is drawn, and what "ใช้ซ้ำจากคลิปนี้" offers. */
export type PageView = ClipView & { reuse: readonly PictureInClip[] };
/** `brand`: where the look of this clip can be kept as a brand. */
export type Rendered = {
  session: DetailedClipSession; view: PageView; ways: Ways; brand: { href: string; properties: Record<string, string> } | null;
};

export function createTimelineEngine(first: DetailedClipSession) {
  let session = first;
  let view: PageView | null = null;
  let ways: Ways | null = null;
  let brand: Rendered["brand"] = null;
  let wasPlaying = false;

  // ── The desk ──
  let desk: Desk = {
    selection: null, tab: "style", toolOpen: false, wish: null, zoom: 0, snap: true, scope: "all", opening: false, dark: false, staying: false,
    presenterTool: null, placement: null, unplaced: false, said: null, question: null, pointed: null, closed: [], agreed: null, goingBack: false,
    kept: [], keptAgain: [], files: [], songs: null,
  };
  let turns = 0;
  const listeners = new Set<() => void>();
  const set = (next: Partial<Desk>) => {
    desk = { ...desk, ...next };
    listeners.forEach((listener) => listener());
  };
  const say = (words: string) => set({ said: { turn: turns += 1, words } });

  // ── What the clip is made of ──
  let base: string | null = null;
  let work: ClipWork | null = null;
  /** The places somebody holds on to: a picture on its way, what waits, the chosen one, the open panel. */
  const keeper = createHomeKeeper();
  const places: { place: PicturePlace & { index: number | null }; home: PictureHome }[] = [];
  let placeIds = 0;
  let parts: WorkPart = new Map();
  /** Put back without waiting for it: on its way to the clip, and nobody else's change. */
  const onTheWay: WorkPart = new Map();
  let mine = false;
  let deleting: PictureDeletion | undefined;
  /** A logo is on its way: whatever comes of it belongs to one step. */
  let logoComes = false;
  const now = (): WorkPart => (onTheWay.size ? new Map([...parts, ...onTheWay]) : parts);
  const atOnce = (run: () => unknown, deletion?: PictureDeletion): boolean => {
    let done = false;
    mine = true;
    deleting = deletion;
    try {
      flushSync(() => { done = run() !== false; });
    } finally {
      mine = false;
      deleting = undefined;
      onTheWay.clear();
    }
    return done;
  };
  /** The history may have changed while React was putting the page together. Then the page hears of it after that. */
  let arriving = false;
  let untold = false;
  const history = createTimelineHistory({
    now,
    put: (back, deletion) => atOnce(() => session.change((editor) => editor.putWork(workOf(back))), deletion),
    putSoon: (back) => {
      if (!session.takeBack(workOf(back))) return false;
      back.forEach((was, name) => onTheWay.set(name, was));
      return true;
    },
    tell: () => { if (arriving) untold = true; else set({}); },
  });
  /** One change of the clip, one step. `same`: goes on with the step before when that has the same. False: nothing was changed. */
  const act = (run: () => unknown, same: string | null = null, deletion?: PictureDeletion): boolean => {
    pointer.end();
    const before = now();
    const done = atOnce(run, deletion);
    if (!done) return false;
    if (desk.keptAgain.length) set({ keptAgain: [] });
    history.add(changedParts(before, parts), same, deletion);
    return true;
  };
  type Editor = DetailedClipSession["editor"];
  const change = (run: (editor: Editor) => unknown, same?: string) => act(() => session.change(run), same);

  // ── Ids of the cards ──
  const ids = new WeakMap<V2Caption[], string[]>();
  let lastWords: { captions: V2Caption[]; ids: string[] } | null = null;
  let cards = 0;
  const newId = () => `caption-${cards += 1}`;
  const idsOf = (captions: V2Caption[]): string[] => {
    const known = ids.get(captions) ?? alignIds(lastWords, captions, newId);
    ids.set(captions, known);
    return known;
  };
  const putWords = ({ captions, captionIds, overrides }: Words, same?: string) => {
    ids.set(captions, captionIds);
    return change((editor) => editor.putWork({ words: { captions, overrides, cardLen: editor.cardLen } }), same);
  };
  const wordsNow = (): Words => {
    const { captions, overrides } = session;
    return { captions, captionIds: idsOf(captions), overrides };
  };

  // ── Time ──
  const film = () => session.player.videoRef.current;
  const endMs = () => session.durationMs + session.tailHoldMs;
  const clock = createFilmClock({ film, endMs, moved: (ms) => session.player.setTimeMs(ms) });
  const isPlaying = () => session.player.playing || desk.staying;
  /** Ends "ดู 3 วิแรก". `true`: it was seen to its end. */
  let endOpening: ((seen: boolean, goBack: boolean) => void) | null = null;
  const seek = (ms: number) => {
    if (Math.abs(ms - clock.now()) >= 1) pointer.end();
    endOpening?.(false, false);
    clock.seek(ms);
    if (desk.staying && clock.now() < session.durationMs) {
      stopStaying();
      void play();
    }
  };
  const stay = () => {
    set({ staying: true });
    clock.runOn(() => set({ staying: false }));
  };
  const stopStaying = () => { clock.stop(); set({ staying: false }); };
  const pause = () => {
    if (desk.staying) stopStaying();
    film()?.pause();
    if (session.player.playing) session.player.setPlaying(false);
  };
  const play = async () => {
    pointer.end();
    const video = film();
    if (!video) return;
    if (clock.now() >= endMs() - 1) clock.seek(0);
    else if (clock.now() >= session.durationMs && session.tailHoldMs > 0) return stay();
    if (await startPlayback(video)) session.player.setPlaying(true);
  };
  const seeOpening = () => {
    if (endOpening) return endOpening(false, true);
    const video = film();
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0 || video.error) return;
    pause();
    pointer.end();
    const from = clock.now();
    const until = Math.min(OPENING_MS / 1_000, video.duration);
    let looks = 0;
    let dark = !session.windows.some((window) => window.startMs < OPENING_MS && window.edit);
    let frame = 0;
    const onPause = () => { if (video.paused) endOpening?.(video.ended, true); };
    const onError = () => endOpening?.(false, true);
    const tooLong = setTimeout(onError, 12_000);
    endOpening = (seen, goBack) => {
      endOpening = null;
      clearTimeout(tooLong);
      cancelAnimationFrame(frame);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onError);
      video.pause();
      session.player.setPlaying(false);
      set({ opening: false, dark: seen && dark && looks === 3 });
      if (goBack) clock.seek(from);
    };
    const look = () => {
      const [time, next] = [video.currentTime, .5 + looks];
      if (!video.seeking && looks < 3 && time >= next) {
        dark &&= time - next < .12 && isDark(video);
        looks += 1;
      }
      if (time >= until && !video.seeking) endOpening?.(true, true);
      else frame = requestAnimationFrame(look);
    };
    set({ opening: true, dark: false });
    clock.seek(0);
    video.addEventListener("pause", onPause);
    video.addEventListener("error", onError);
    frame = requestAnimationFrame(look);
    void startPlayback(video).then((started) => { if (started) session.player.setPlaying(true); else onError(); });
  };

  // ── What is chosen ──
  const select = (selection: TimelineSelection | null) => {
    const card = view && cardOf(view.rows, selection);
    // A card that is not there: nothing happens. Null is what takes the choice away.
    if (selection && !card) return;
    pointer.end();
    history.rest();
    set({ selection, ...(card && TAB_OF[selection!.row] ? { tab: TAB_OF[selection!.row] } : {}) });
    if (card && (clock.now() < card.startMs || clock.now() >= card.endMs)) {
      seek(!card.startMs ? 0 : selection!.row === "pictures" ? seenAt(card) : card.startMs + 20);
    }
  };
  type Wish = PanelWish extends infer One ? One extends { turn: number } ? Omit<One, "turn"> : never : never;
  const wish = (next: Wish) => {
    pointer.end();
    history.rest();
    set({ tab: next.tab, toolOpen: true, wish: { ...next, turn: turns += 1 } as PanelWish });
  };
  const switches: RowSwitches = {
    captions: (on) => { change((editor) => editor.setLayerEnabled("subtitles", on)); },
    headline: (on) => { change((editor) => editor.setHeadlineHook({ enabled: on })); },
    voice: (on) => { if (on !== session.editor.voiceVolume.value > 0) setVoice(on ? lastVoice : 0); },
    presenter: (on) => { if (view && view.facts.canHidePresenter === null) change((editor) => editor.setLayerEnabled("avatar", on)); },
    music: (on) => { if (on !== hasMusic(session.music)) { if (on) musicBack(); else setMusic({ track: null }); } },
  };
  const pointer = commandPointer({
    may: (id) => view !== null && !isPlaying() && !history.drag.isOn() && previewOf(id, view, clock.now(), switches) !== null,
    show: (pointed) => { if (pointed !== desk.pointed) set({ pointed }); },
  });

  // ── Moving ──
  const move = (what: TimelineMove): number | null => {
    if (!view) return null;
    if (what.row === "captions") {
      const held = history.drag.was("words") as ClipWork["words"] | undefined;
      const { captions, ...others } = wordsNow();
      const moved = moveWords(held?.captions.length === captions.length ? held.captions : captions, what.cards, session.durationMs);
      return moved && putWords({ ...others, captions: moved.captions }) ? moved.landed : null;
    }
    if (what.row === "headline") {
      const from = headlineSpan(view.clip, view.facts).startMs;
      if (what.startMs !== undefined || from) {
        const { startMs = from, endMs } = what;
        const patch = { durationMs: Math.round(endMs - startMs), timeChosen: true as const, ...(startMs === from ? {} : { startMs: Math.round(startMs) }) };
        if (!change((editor) => editor.setHeadlineHook(patch))) return null;
        const is = headlineSpan(session, session);
        return what.startMs === undefined ? is.endMs : is.startMs;
      }
      const durationMs = clampHeadlineHookDurationMs(what.endMs, session.durationMs);
      return change((editor) => editor.setHeadlineHook({ durationMs, timeChosen: true })) ? durationMs : null;
    }
    if (view.facts.canSetPictures) return null;
    let landed: number | null = null;
    change((editor) => {
      landed = editor.moveBrollBoundary(what.leftIndex, what.timeMs);
      return landed !== null;
    });
    return landed;
  };

  // ── Music ──
  /** The last music that played, as the clip keeps it. `undefined` in it: the clip's own. Null: not known. */
  let lastMusic: { value: BackgroundMusicEdit | undefined } | null = null;
  const musicOff = () => view?.facts.canChangeMusic ?? null;
  const setMusic = (patch: Partial<BackgroundMusicEdit>) => {
    if (musicOff()) return say(musicOff()!);
    if (patch.track === null && !hasMusic(session.music)) return;
    // The clip's own song is no file that could be made louder.
    if (patch.track === undefined && session.music.value.track === null) return;
    change((editor) => editor.setBackgroundMusic(patch));
  };
  const musicBack = () => {
    if (musicOff()) return say(musicOff()!);
    change((editor) => editor.putWork({ music: lastMusic?.value }));
  };
  // ── The voice ──
  /** The last level it was heard with, for "เปิดเสียง". */
  let lastVoice = 1;
  const voiceOff = () => view?.facts.canChangeVoice ?? null;
  const setVoice = (level: number) => {
    if (voiceOff()) return say(voiceOff()!);
    if (Number.isFinite(level)) change((editor) => editor.setVoiceVolume(Math.max(0, Math.min(2, level))));
  };

  let songsAsked: Promise<readonly LibrarySong[]> | null = null;
  /** The library of the studio, for the names in the row and for the song of a style. */
  const songs = () => songsAsked ??= (async () => {
    try {
      const answer = await fetch("/api/music", { cache: "no-store" });
      if (!answer.ok) throw new Error(`music ${answer.status}`);
      const { tracks = [], userTracks = [] } = await answer.json() as Partial<Record<"tracks" | "userTracks", LibrarySong[]>>;
      const named = (songs: LibrarySong[], own: boolean) => songs.map(({ filename, title, mood }) =>
        ({ filename, title, mood, own, track: backgroundMusicTrackPath(filename, own ? "user" : "system") }));
      const list = [...named(tracks, false), ...named(userTracks, true)];
      set({ songs: list });
      return list;
    } catch {
      songsAsked = null;
      return [];
    }
  })();

  // ── Style ──
  const useStyle = (pack: ActiveStylePackId, { music }: { music: boolean }) => {
    const put = (list: readonly LibrarySong[]) => {
      const mood = activeStylePacks().find(({ id }) => id === pack)?.musicMood;
      const file = music && !musicOff() ? pickDefaultMusicTrack(list.filter(({ own }) => !own), mood) : null;
      const track = file && backgroundMusicTrackPath(file, "system");
      change((editor) => {
        editor.applyVideoTemplate(pack);
        if (track) editor.setBackgroundMusic({ track, ducking: true });
      });
      if (music && !musicOff() && !track) say("ไม่มีเพลงที่เข้ากับสไตล์นี้ ใช้เพลงเดิมไปก่อน");
    };
    if (!music || desk.songs) put(desk.songs ?? []);
    else void songs().then(put);
  };

  // ── Pictures ──
  /** The place that has this number now. It stays the same thing when the numbers change. */
  const placeAt = (index: number): PicturePlace => {
    const known = places.find(({ place }) => place.index === index);
    if (known) return known.place;
    const layout = keeper.layout();
    const window = layout?.windows.find((one) => one.index === index);
    const place = { id: placeIds += 1, index: window ? index : null };
    if (window) places.push({ place, home: homeOf(layout!.jobId, window) });
    return place;
  };
  const picturesOff = () => view?.facts.canChangePictures ?? null;
  const settingsOff = () => view?.facts.canSetPictures ?? null;
  const refused = (reason: string | null) => { if (reason) say(reason); return reason !== null; };
  /** The window of the present base it is made of. */
  const inBase = (index: number) => session.windows.find((window) => window.index === index)?.baseIndex ?? index;
  const placeOf = (index: number | null) => view?.clip.windows.find((window) => window.index === index);
  const canTake = () => session.status === "ready" && !session.puttingPicturesIn && !session.conflict;
  const remember = (file: PictureFile) => {
    if (!desk.files.some(({ src }) => src === file.src)) set({ files: [...desk.files, file] });
  };
  /** Gives it to the clip, or keeps it until the clip can take it: behind the ones that wait already, also when it is for
   *  the same place. Each is a step of its own, and of what waits the last one shows (`withKept`). */
  const giveOrKeep = (places: KeptPictures["places"], give: KeptPictures["give"]) => {
    for (const { edit } of places) if (edit.kind === "ai" && edit.imageJobId) aiPicturePlaced(edit.imageJobId);
    if (!desk.kept.length && canTake() && act(give)) return;
    pointer.end();
    set({ kept: [...desk.kept, { places, give, steps: history.steps() }], keptAgain: [] });
    session.pictureWaits();
  };
  /** Its place is not there any more, and nobody else's is touched. A file is among those of the clip already
   *  (`remember`), an AI picture stays ordered (`ai-picture-orders.ts`). */
  const layoutNow = () => ({ jobId: session.baseJobId ?? "", windows: session.windows });
  const keepForLater = (imageJobIds: string[], order?: AiPictureOrder) => {
    for (const id of imageJobIds) aiPicturePlaced(id, false);
    if (order && aiOrderTarget(order, layoutNow()) === null) return;
    say(imageJobIds.length ? "ช่องเดิมไม่อยู่แล้ว เก็บภาพ AI ไว้ให้แล้ว" : "ช่องเดิมไม่อยู่แล้ว ภาพอยู่ในใช้ซ้ำจากคลิปนี้");
  };
  let giving = false;
  const giveKept = () => {
    if (giving) return;
    giving = true;
    try {
      for (const one of desk.kept) {
        if (!canTake()) return;
        const { keptAgain } = desk;
        const isGone = one.places.some(({ at, order }) => at.index === null || (order && !aiPictureFits(order, layoutNow(), at.index)));
        if (!isGone && !act(one.give)) return;
        // What was undone meanwhile can still be done again: this is no new change of the person.
        set({ kept: desk.kept.filter((other) => other !== one), keptAgain });
        if (isGone) keepForLater(one.places.flatMap(({ edit }) => (edit.kind === "ai" && edit.imageJobId ? [edit.imageJobId] : [])), one.places[0].order);
      }
    } finally {
      giving = false;
    }
  };
  /** The pictures have other numbers or other times. Every place goes along, with what was chosen for it and with the
   *  selection. Called while the page is drawn, before it reads the desk: so nobody is told. */
  const follow = ({ accountId, projectId, baseJobId, windows }: DetailedClipSession) => {
    if (baseJobId === null || !windows.length) return;
    const chosenId = desk.selection?.row === "pictures" ? desk.selection.id : null;
    const chosen = chosenId === null ? undefined : keeper.layout()?.windows.find((window) => pictureId(window) === chosenId);
    const chosenPlace = chosen && placeAt(chosen.index);
    const isFirst = keeper.layout() === null;
    const layout = { jobId: baseJobId, windows };
    const step = keeper.follow(layout, mine, deleting);
    if (accountId && (isFirst || step)) adoptOldAiOrders(accountId, projectId, layout);
    if (!step) return;
    followAiOrders(clipOf(accountId, projectId), step);
    const taken = new Set<number>();
    for (const one of [...places].sort((left, right) => Number(left.place.index === null) - Number(right.place.index === null))) {
      one.home = step(one.home);
      const index = findHome(layout, one.home);
      one.place.index = index === null || taken.has(index) ? null : index;
      if (index !== null) taken.add(index);
    }
    const next = chosenPlace && windows.find(({ index }) => index === chosenPlace.index);
    desk = {
      ...desk, kept: [...desk.kept], keptAgain: [...desk.keptAgain],
      ...(chosenPlace ? { selection: next ? { row: "pictures", id: pictureId(next) } : null } : {}),
    };
  };
  /** Where a picture is seen alone: until then the one before it still fades out. */
  const seenAt = ({ startMs, endMs }: { startMs: number; endMs: number }) => startMs + Math.min(300, Math.floor((endMs - startMs) / 2));
  /** Somebody who chooses a picture wants to see it. The film is sent there by the clock, never on its own: a film
   *  moved past the clock leaves the red line where it was. */
  const showPicture = (window: { startMs: number; endMs: number }) => {
    if (!canTake()) return;
    pause();
    clock.seek(seenAt(window));
  };
  const choose = (at: number | PicturePlace, choice: PictureChoice, order?: AiPictureOrder): boolean => {
    const place = typeof at === "number" ? placeAt(at) : at;
    const still = choice.kind === "ai" || (choice.kind === "upload" && choice.stillImage);
    const file = choice.kind === "original" || !choice.src ? null : {
      src: choice.src, picture: { src: choice.src, still }, keyword: choice.kind === "stock" ? choice.keyword : null,
    };
    if (order && choice.kind === "ai" && (place.index === null || !aiPictureFits(order, layoutNow(), place.index))) {
      keepForLater([choice.imageJobId], order);
      return false;
    }
    if (typeof at !== "number" && place.index === null && file) {
      if (choice.kind !== "ai" && choice.kind !== "original") remember({ ...file, ...(still ? {} : { clipDuration: choice.clipDuration }) });
      keepForLater(choice.kind === "ai" ? [choice.imageJobId] : []);
      return false;
    }
    if (refused(picturesOff())) return false;
    const window = placeOf(place.index);
    if (!window) { say(CANNOT_USE); return false; }
    const { first: made } = window;
    if (choice.kind === "original") {
      if (made.state === "gone") { say("ภาพแรกของช่องนี้ไม่อยู่แล้ว"); return false; }
      if (made.state === "shown" && window.enabled) return true;
      const picture = made.state === "there" ? made.picture : window.picture;
      giveOrKeep([{ at: place, picture, keyword: null, edit: { original: true, ...(picture && { src: picture.src, stillImage: picture.still }) } }],
        () => session.setPicture(place.index!, choice));
      showPicture(window);
      return true;
    }
    if (!file) { say(CANNOT_USE); return false; }
    if (choice.kind !== "ai") remember({ ...file, ...(still ? {} : { clipDuration: choice.clipDuration }) });
    giveOrKeep([{ at: place, picture: file.picture, keyword: file.keyword, edit: choice, order }], () => session.setPicture(place.index!, choice));
    showPicture(window);
    return true;
  };
  type Change = { windowIndex: number; change: WindowEdit };
  /** Whole changes in the place of what waits: what a change does not name stays, and of a replaced picture nothing does. */
  const changeWindows = (changes: Change[]) => session.change((editor) => {
    const raw = (editor.previewConfig as { bgVideos?: unknown[] } | null)?.bgVideos;
    const edits = changes.map(({ windowIndex: index, change: next }) => {
      const film = raw?.[inBase(index)] as { fit?: unknown; transition?: unknown; movement?: unknown } | undefined;
      const waits = editor.windowEdits.get(index);
      const edit = Object.fromEntries(Object.entries({ ...(bringsPicture(next) ? withoutPicture(waits) : waits), ...next })
        .filter(([, value]) => value !== undefined)) as WindowEdit;
      // The server refuses these two together.
      if ((edit.fit ?? effectiveBrollFit(film?.fit)) === "contain") delete edit.movement;
      // As the film has it already: nothing waits.
      if (!edit.src && !edit.original && edit.movement !== undefined && edit.movement === film?.movement) delete edit.movement;
      if (edit.fit === effectiveBrollFit(film?.fit)) delete edit.fit;
      if (edit.transition === (isBrollTransition(film?.transition) ? film.transition : "default")) delete edit.transition;
      // A picture in a place that is shown anyway switches nothing on.
      if (bringsPicture(next) && next.enabled && waits?.enabled === undefined && editor.isBrollWindowEnabled(index)) delete edit.enabled;
      return { index, edit: Object.keys(edit).length ? edit : null };
    });
    return editor.replaceWindowEdits(edits);
  });
  const changePictures = (changes: Change[]): boolean => {
    const known = changes.filter(({ windowIndex }) => placeOf(windowIndex));
    if (!known.length) return false;
    const brings = known.every(({ change: next }) => bringsPicture(next) && next.startSec === undefined && next.endSec === undefined);
    if (refused(brings ? picturesOff() : settingsOff())) return false;
    if (!brings) return act(() => changeWindows(known));
    for (const { change: { src, kind, keyword = null, clipDuration, stillImage } } of known) {
      if (src && kind !== "ai") remember({ src, picture: { src, still: !!stillImage }, keyword, ...(stillImage || clipDuration === undefined ? {} : { clipDuration }) });
    }
    const kept = known.map(({ windowIndex, change: next }) => ({
      at: placeAt(windowIndex), picture: next.src ? { src: next.src, still: !!next.stillImage } : null, keyword: next.keyword ?? null, edit: next,
    }));
    giveOrKeep(kept, () => changeWindows(kept.map(({ at, edit }) => ({ windowIndex: at.index!, change: edit }))));
    return true;
  };
  const reuse = (index: number, src: string): boolean => {
    if (refused(picturesOff())) return false;
    const window = placeOf(index);
    const file = view?.reuse.find((one) => one.src === src);
    if (!window || !file) { say(CANNOT_USE); return false; }
    if (window.picture?.src === src && window.enabled) return true;
    // The first picture of the place comes back as just that, also after another one has been put into the clip.
    if (window.first.state === "there" && window.first.picture?.src === src) return choose(index, { kind: "original" });
    const change: WindowEdit = {
      src, stillImage: file.picture.still, clipDuration: file.clipDuration ?? (window.endMs - window.startMs) / 1_000,
      ...(file.keyword ? { keyword: file.keyword } : {}), ...(window.enabled ? {} : { enabled: true }),
    };
    const place = placeAt(index);
    giveOrKeep([{ at: place, picture: file.picture, keyword: file.keyword ?? null, edit: change }], () => {
      const index = place.index!;
      const inFilm = (session.player.previewConfig?.bgVideos as { src?: unknown }[] | undefined)?.[inBase(index)]?.src === src;
      // The film shows it already. Only what an agent has asked for there must be named another.
      if (!inFilm || session.agentChanges?.windows.includes(index)) return changeWindows([{ windowIndex: index, change }]);
      const edit = withoutPicture(session.windows.find((one) => one.index === index)?.edit);
      if (!window.enabled) edit.enabled = true;
      return session.change((editor) => editor.replaceWindowEdits([{ index, edit: Object.keys(edit).length ? edit : null }]));
    });
    showPicture(window);
    return true;
  };
  // ── Logo ──
  const setLogo = (patch: Partial<LogoOverlayConfig> | null) => {
    const { logo } = session;
    if (patch === null) { if (logo) change((editor) => editor.setLogoOverlay(undefined)); return; }
    if (!session.rights.logo) return say(NO_LOGO_RIGHT);
    const next = normalizeLogoOverlayConfig({ ...logo, ...patch });
    if (next) change((editor) => editor.setLogoOverlay(next));
  };
  const uploadLogo = async (file: File): Promise<boolean> => {
    logoComes = true;
    history.rest();
    try {
      return await session.logoFile.upload(file);
    } finally {
      // What the upload has changed is drawn by then.
      setTimeout(() => { logoComes = false; history.rest(); }, 0);
    }
  };

  // ── Commands ──
  const runs: Record<TimelineCommandId, () => void> = {
    "caption-split": () => {
      const index = view ? chosenCaption(view) : -1;
      const words = wordsNow();
      const card = words.captions[index];
      if (!card) return;
      const cut = withLookText(session.wordLook, () => splitCaptionAt(words.captions, index, clock.now(), session.player.words, loanwordSpans(card.text)));
      if (cut.reason) return say(SPLIT_REASONS[cut.reason]);
      putWords(splitWords(words, index, cut.captions, newId()));
    },
    "caption-merge": () => {
      const index = view ? chosenCaption(view) : -1;
      if (index >= 0 && index < session.captions.length - 1) putWords(withLookText(session.wordLook, () => mergeWords(wordsNow(), index)));
    },
    "caption-delete": () => {
      const index = view ? chosenCaption(view) : -1;
      if (index < 0 || session.captions.length < 2 || !putWords(deleteWords(wordsNow(), index))) return;
      trackEvent("editor_caption_card_deleted", { status: "done", properties: { surface: surface() } });
      const left = idsOf(session.captions);
      set({ selection: { row: "captions", id: left[Math.min(index, left.length - 1)] } });
    },
    "picture-change": () => { if (!refused(picturesOff())) wish({ tab: "picture", part: "choices" }); },
    "picture-shorter": () => longer(-TIMELINE.pictureStepMs),
    "picture-longer": () => longer(TIMELINE.pictureStepMs),
    "headline-write": () => wish({ tab: "headline", part: "words" }),
    "headline-remove": () => { change((editor) => editor.setHeadlineHook({ enabled: false })); },
    "presenter-corner": () => openPresenter("corner"),
    "presenter-place": () => openPresenter("place"),
    "presenter-shown": () => { if (view) switches.presenter(!view.clip.layers.avatar); },
    "music-change": () => { if (!refused(musicOff())) wish({ tab: "music", part: "songs" }); },
    "music-remove": () => setMusic({ track: null }),
    "picture-split": () => {
      const window = view?.clip.windows[chosenPicture(view)];
      if (!view || !window) return;
      const cutMs = Math.round(clock.now());
      if (refused(pictureSplitReason(view, cutMs)) || !changePlaces((windows, edits) => splitWindow(windows, edits, window.index, cutMs))) return;
      const half = session.windows.find(({ index, baseIndex }) => baseIndex === window.index && index !== window.index);
      if (half) choosePicture(half);
    },
    "picture-delete": () => {
      const place = view ? chosenPicture(view) : -1;
      const window = view?.clip.windows[place];
      if (!view || !window || refused(settingsOff() ?? view.facts.canCutPictures)) return;
      if (view.clip.windows.length < 2) return;
      // Of the first of two halves the second gets its number.
      const parent = window.baseIndex ?? window.index;
      const isDone = changePlaces((windows, edits) => deleteWindow(windows, edits, window.index),
        { parent, side: parent === window.index ? "left" : "right" });
      if (!isDone) return;
      choosePicture(session.windows[Math.max(0, place - 1)]);
    },
    "headline-here": () => {
      if (!view || refused(headlineHereReason(view, clock.now()))) return;
      move({ row: "headline", ...headlineAt(view, clock.now()) });
    },
    "voice-muted": () => { if (view) switches.voice(view.clip.voice <= 0); },
  };
  /** Splits and deletes give several windows other times and numbers: they change together, in one step. */
  const changePlaces = (to: (windows: readonly unknown[], edits: ReadonlyMap<number, WindowEdit>) => Map<number, WindowEdit> | null, deletion?: PictureDeletion): boolean =>
    act(() => session.change((editor) => {
      const { windowEdits } = editor;
      const next = view && to(view.facts.base.windows, windowEdits);
      if (!next) return false;
      const changed = [...new Set([...windowEdits.keys(), ...next.keys()])].filter((index) => windowEdits.get(index) !== next.get(index));
      return editor.replaceWindowEdits(changed.map((index) => ({ index, edit: next.get(index) ?? null })));
    }), null, deletion);
  /** The red line goes along only when it stands somewhere else. */
  const choosePicture = (window: ClipWindow) => {
    history.rest();
    set({ selection: { row: "pictures", id: pictureId(window) }, tab: "picture" });
    const now = clock.now();
    if (now < window.startMs || now >= window.endMs) clock.seek(now < window.startMs ? seenAt(window) : window.endMs - 20);
  };
  const longer = (ms: number) => {
    if (!view || refused(settingsOff())) return;
    const joint = jointBy(view.clip.windows, chosenPicture(view), ms);
    if (joint) move({ row: "pictures", leftIndex: joint.left.index, timeMs: joint.toMs });
  };
  const openPresenter = (tool: "corner" | "place") => {
    if (desk.placement || !view || refused(view.facts.canMovePresenter)) return;
    pause();
    pointer.end();
    set({ presenterTool: tool });
  };
  const sameFilm = () => desk.placement?.jobId === session.baseJobId && desk.placement.baseUrl === session.editor.baseUrl;
  const applyPlacement = () => {
    const placement = desk.placement;
    if (!placement?.result || !canTake()) return;
    const { videoUrl, kept } = placement.result;
    // Taking the newest version can already have read our own PATCH on the same job.
    if (!sameFilm() && !(kept && placement.jobId === session.baseJobId && session.editor.baseUrl === videoUrl)) {
      set({ placement: null, presenterTool: null });
      say("ย้ายพิธีกรไม่ได้ เพราะคลิปเปลี่ยนไป ลองอีกครั้งนะ");
      return;
    }
    if (!atOnce(() => session.change((editor) => editor.setBaseUrl(videoUrl)))) return;
    // ClipWork cannot undo a replacement film. Only end history once the clip accepted it.
    history.clear();
    set({ placement: null, presenterTool: null, unplaced: !kept, keptAgain: [] });
    const video = film();
    if (video) { video.load(); clock.seek(0); }
    if (kept) say("ย้ายพิธีกรแล้ว");
  };

  /**
   * On a computer the commands beside the clock are always for what the open tool is about: the card that is chosen
   * already, else the one under the red line, else the first. The red line stays where it is.
   */
  const chosenFor = (tab: TimelineTab): TimelineSelection | null => {
    // How loud the voice is stands in the tool for music.
    if (desk.selection && (TAB_OF[desk.selection.row] === tab || (desk.selection.row === "voice" && tab === "music"))) return desk.selection;
    const row = (Object.keys(TAB_OF) as (keyof typeof TAB_OF)[]).find((one) => TAB_OF[one] === tab);
    const cards = row && view?.rows[row]?.cards;
    const now = clock.now();
    const card = cards?.find(({ startMs, endMs }) => now >= startMs && now < endMs) ?? cards?.[0];
    return row && card ? { row, id: card.id } as TimelineSelection : null;
  };

  /** The first time on a computer, every time on a phone: as the old editor counts it. */
  let sawLogo = false;
  const openPanel = (tab: TimelineTab) => {
    const at = surface();
    if (tab === "logo" && (at === "mobile" ? !desk.toolOpen || desk.tab !== tab : !sawLogo)) {
      trackEvent("logo_overlay_panel_opened", { properties: { surface: at } });
      sawLogo = true;
    }
    pointer.end();
    history.rest();
    set({ tab, toolOpen: true, ...(at === "mobile" ? {} : { selection: chosenFor(tab) }) });
  };
  /** Of the chosen picture, else of the one on the screen, else of the first. */
  const openMotion = (themeId: MotionThemeId) => {
    if (refused(picturesOff())) return;
    const now = clock.now();
    const window = view && (view.clip.windows[chosenPicture(view)]
      ?? view.clip.windows.find(({ startMs, endMs }) => now >= startMs && now < endMs) ?? view.clip.windows[0]);
    if (window) {
      trackEvent("motion_broll_quick_cta_clicked", { properties: { themeId, surface: surface() === "mobile" ? "post-phase-mobile" : "post-phase" } });
      select({ row: "pictures", id: pictureId(window) });
    }
    wish({ tab: "picture", part: "motion", themeId });
  };

  // ── Leaving ──
  const ask = (question: Omit<TimelineQuestion, "busy" | "no"> & { no: string }) => {
    const close = () => set({ question: null });
    set({
      question: {
        ...question, busy: false, no: { name: question.no, run: close },
        yes: { name: question.yes.name, run: () => { close(); question.yes.run(); } },
      },
    });
  };
  /** A picture that waits for the clip is saved nowhere yet. */
  const isSaved = () => session.save === "saved" && !desk.kept.length;
  const saveNow = async () => await session.saveNow() && !desk.kept.length;
  /** Saves first. When that fails the person says whether to go all the same. */
  const leave = (go: () => void) => {
    pause();
    if (isSaved()) return go();
    void saveNow().then((saved) => {
      if (saved) return go();
      ask({ words: "ออกจากหน้านี้ไหม", more: "งานล่าสุดยังไม่ได้บันทึก", yes: { name: "ออกเลย", run: go }, no: "อยู่ต่อ" });
    });
  };
  /** Nothing of a deleted project is left to save, so nobody is asked about it either. */
  let isGone = false;
  const quietWhenGone = (event: Event) => { if (isGone) event.stopImmediatePropagation(); };
  const deleted = (next: string | null) => {
    pause();
    isGone = true;
    session.gone();
    if (next) ways?.load(detailEditorHref(next));
    else ways?.go("/videos");
  };
  const newProject = () => {
    const { project } = session;
    if (session.puttingPicturesIn || !project.canRunProjectOperation()) return;
    leave(() => {
      void project.resetProject().then((id) => {
        if (id) ways?.load(`/video-editor?ui=v2&projectId=${encodeURIComponent(id)}`);
        else say("เริ่มโปรเจกต์ใหม่ไม่ได้ ลองอีกครั้งนะ");
      });
    });
  };

  // ── The changes of an AI agent ──
  const beforeAgent = async () => {
    const { draftRevision, projectId } = session;
    if (desk.goingBack || draftRevision === null) return;
    set({ goingBack: true });
    let error: string | undefined;
    try {
      const answer = await fetch(`/api/editor-projects/${encodeURIComponent(projectId)}/pending-edit`, {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedRevision: draftRevision } satisfies DiscardPendingEditRequest),
      });
      const body = answer.ok ? null : await answer.json() as DiscardPendingEditAnswer;
      error = body && "error" in body ? body.error : answer.ok ? undefined : "internal_error";
    } catch {
      error = "internal_error";
    }
    set({ goingBack: false });
    if (error === "render_in_flight") return say("รอให้เสร็จสักงานก่อน");
    if (error && error !== "stale_revision") return say("เชื่อมต่อไม่สำเร็จ กรุณาลองอีกครั้ง");
    if (error) say("คลิปนี้ถูกแก้จากที่อื่น โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง");
    session.reload();
  };

  const undoKept = () => (desk.kept.at(-1)?.steps ?? -1) >= history.steps();
  const makeAgain = (startAt: "script" | "receipt") => leave(() => ways?.onLeave({ why: "again", jobId: session.baseJobId, startAt }));
  const saveLook = (kind: EditorStylePreset["kind"]) => (name: string) => session.editor.stylePresets.save(kind, name);
  /** What was drawn last. */
  const drawn = new Map<string, unknown>();
  const typed = (keys: string[]) => keys.length > 0 && keys.every((key) => HEADLINE_WORDS.includes(key)) && keys.some((key) => key !== "enabled");

  return {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    desk: () => desk,
    set,
    say,
    history,
    clock,
    pointer,
    switches,
    idsOf,
    lastMusic: () => lastMusic,
    /** What says the same as in the last render is the very object of the last render. */
    same: <Part,>(name: string, next: Part): Part => {
      const kept = keep(drawn.get(name), next);
      drawn.set(name, kept);
      return kept;
    },
    songs,
    run: (id: TimelineCommandId) => runs[id],

    // Told by the hook.
    follow,
    placeAt,
    /** Before anything on the page looks at the new clip. Nothing may be drawn from here. */
    arrive(next: Rendered) {
      arriving = true;
      const [before, lastBase] = [parts, base];
      wasPlaying = session.player.playing;
      ({ session, view, ways, brand } = next);
      if (session.baseJobId !== null) {
        base = session.baseJobId;
        if (session.editor.work !== work) {
          ({ work } = session.editor);
          parts = partsOf(work);
        }
        if (next.view.clip.voice > 0) lastVoice = next.view.clip.voice;
        lastWords = { captions: session.captions, ids: next.view.clip.captionIds };
        if (hasMusic(session.music)) lastMusic = { value: work?.music };
        const isNew = lastBase !== null && lastBase !== base;
        if (isNew) history.picturesAreIn();
        if (lastBase !== null && !mine && before !== parts) {
          const others = changedParts(before, parts);
          for (const name of [...others.keys()]) if (onTheWay.delete(name) || (isNew && isPicturePart(name))) others.delete(name);
          if (logoComes && others.has("logo")) {
            history.add(new Map([["logo", others.get("logo")]]), "logo file");
            others.delete("logo");
          }
          history.foreign(others.keys() as Iterable<PartName>, !isNew && [...others.keys()].some(isPicturePart) && movesPlaces(before, parts));
        }
      }
      arriving = false;
    },
    /** After everything is drawn. */
    settle() {
      if (untold) { untold = false; set({}); }
      if (desk.selection && view && !cardOf(view.rows, desk.selection)) set({ selection: null });
      history.giveBack();
      clock.bound();
      clock.follow(session.player);
      if (session.player.playing && !wasPlaying) {
        pointer.end();
        if (desk.staying) set({ staying: false });
      }
      if (wasPlaying && !session.player.playing && film()?.ended && session.tailHoldMs > 0 && !desk.opening) stay();
      if (desk.placement?.result && canTake()) queueMicrotask(applyPlacement);
      if (desk.kept.length && canTake()) queueMicrotask(giveKept);
    },
    /** Before any part has effects: the browser runs what listens to `beforeunload` in the order it was added. */
    come() {
      addEventListener("beforeunload", quietWhenGone);
    },
    goAway() {
      endOpening?.(false, false);
      clock.stop();
      pointer.end();
      removeEventListener("beforeunload", quietWhenGone);
      forgetPlaced(clipOf(session.accountId, session.projectId));
    },

    undoReason: (): string | null => {
      if (undoKept()) return null;
      const next = history.back();
      return !next ? "ยังไม่มีอะไรให้ย้อน" : [...next.keys()].some(isPicturePart) ? settingsOff() : null;
    },
    redoReason: (): string | null => {
      const next = history.forth();
      if (!next) return desk.keptAgain.length ? null : "ไม่มีอะไรให้ทำซ้ำ";
      return [...next.keys()].some(isPicturePart) ? settingsOff() : null;
    },
    undo: () => {
      pointer.end();
      const last = desk.kept.at(-1);
      if (last && undoKept()) return set({ kept: desk.kept.slice(0, -1), keptAgain: [...desk.keptAgain, last] });
      history.undo();
    },
    redo: () => {
      pointer.end();
      if (history.forth()) { history.redo(); return; }
      const next = desk.keptAgain.at(-1);
      if (!next) return;
      set({ keptAgain: desk.keptAgain.slice(0, -1), kept: [...desk.kept, { ...next, steps: history.steps() }] });
      session.pictureWaits();
    },

    select,
    toggle: () => { if (isPlaying()) pause(); else void play(); },
    pause,
    seek,
    seeOpening,
    keepOpening: () => set({ dark: false }),
    fixOpening: () => {
      set({ dark: false });
      const window = session.windows.find(({ enabled }) => enabled) ?? session.windows[0];
      if (window) select({ row: "pictures", id: pictureId(window) });
    },
    setMuted: (muted: boolean) => { if (muted !== session.editor.previewMuted) session.editor.togglePreviewMute(); },
    setVolume: (volume: number) => session.editor.setPreviewVolume(Math.max(0, Math.min(1, volume))),
    drag: {
      start: () => { pointer.end(); history.drag.start(); },
      change: move,
      commit: () => history.drag.commit(),
      cancel: () => { pointer.end(); history.drag.cancel(); },
    },
    setZoom: (zoom: number) => set({ zoom: Math.max(0, Math.min(1, zoom)) }),
    setSnap: (snap: boolean) => set({ snap }),
    openPanel,
    closePanel: () => set({ toolOpen: false }),
    wishDone: () => { if (desk.wish) set({ wish: null }); },

    setName: (name: string) => session.setName(name),
    saveNow,
    setText: (index: number, text: string) => {
      const words = wordsNow();
      if (!words.captions[index] || words.captions[index].text === text) return;
      const captions = words.captions.map((caption, at) => (at === index ? { ...caption, text } : caption));
      putWords({ ...words, captions }, `text ${words.captionIds[index]}`);
    },
    addWords: () => {
      const reason = addReason(session, clock.now(), session.durationMs);
      if (reason) return say(reason);
      const id = newId();
      if (!putWords(addWords(wordsNow(), clock.now(), session.durationMs, id).words)) return;
      trackEvent("editor_caption_card_added", { status: "done", properties: { surface: surface() } });
      history.rest();
      set({ selection: { row: "captions", id }, tab: "subtitle" });
    },

    useStyle,
    openMotion,
    setLook: (patch: Partial<V2SubConfig>) => { change((editor) => editor.setCfg((look) => restyleSubtitles(look, patch))); },
    setScope: (scope: Desk["scope"]) => set({ scope }),
    setColor: (which: "textColor" | "accentColor", color: string) => {
      const index = desk.scope === "one" && view ? chosenCaption(view) : -1;
      if (index < 0) return void change((editor) => editor.setCfg((look) => restyleSubtitles(look, { [which]: color })));
      const words = wordsNow();
      putWords({ ...words, overrides: { ...words.overrides, [index]: { ...words.overrides[index], [which]: color } } });
    },
    clearColor: () => {
      const index = view ? chosenCaption(view) : -1;
      const { overrides, ...words } = wordsNow();
      if (!Object.keys(overrides[index] ?? {}).length) return;
      const others = { ...overrides };
      delete others[index];
      putWords({ ...words, overrides: others });
    },
    setCardLen: (cardLen: V2CardLen) => { change((editor) => editor.applyCardLen(cardLen)); },
    setHeadline: (patch: Partial<HeadlineHookConfig>) => {
      change((editor) => editor.setHeadlineHook(patch), typed(Object.keys(patch)) ? "headline words" : undefined);
    },
    /** Off, the title has the time again that it had before. */
    setWholeClip: (on: boolean) => { if (on !== !!session.headline.wholeClip) change((editor) => editor.setHeadlineHook({ wholeClip: on || undefined })); },
    automaticHeadlineTime: () => { change((editor) => editor.setHeadlineHook(automaticTitleTime(editor.headlineHook, editor.totalDurationMs))); },
    askIdeas: () => { void session.editor.generateHeadlineSuggestions(); },
    useIdea: (idea: HeadlineHookSuggestion) => { change((editor) => editor.selectHeadlineSuggestion(idea)); },
    useSaved: (look: EditorStylePreset) => {
      if (look.kind === "logo" && !session.rights.logo) return say(NO_LOGO_RIGHT);
      change((editor) => editor.stylePresets.apply(look));
    },
    saveLooks: { subtitle: saveLook("subtitle"), headline: saveLook("headline"), logo: saveLook("logo") },
    removeLook: (look: EditorStylePreset) => session.editor.stylePresets.remove(look),

    choose,
    changePictures,
    reuse,
    setTransition: (index: number, transition: BrollTransitionEdit) => {
      if (placeOf(index) && !refused(settingsOff())) change((editor) => editor.setBrollWindowStyle(index, { transition }));
    },
    /** Of the chosen picture. */
    setMovement: (movement: BrollMovement) => {
      const window = view?.clip.windows[chosenPicture(view)];
      if (window?.canMove && !refused(settingsOff())) change((editor) => editor.setBrollWindowStyle(window.index, { movement }));
    },
    setTransitionDefault: (transition: BrollTransition) => { if (!refused(settingsOff())) change((editor) => editor.setBrollTransitionDefault(transition)); },
    setTailHold: (ms: number) => { change((editor) => editor.setTailHoldMs(ms)); },

    setLogo,
    showLogo: (on: boolean) => { if (session.logo) change((editor) => editor.setLayerEnabled("logo", on)); },
    uploadLogo,
    saveLogoAsDefault: () => session.editor.logo.saveAsDefault(),
    retryLogoSave: () => { void session.editor.logo.retryProjectSave(); },
    retryLogoRight: () => { void session.project.retryEntitlement(); },

    setVoice,
    setMusic,
    firstMusic: () => { if (session.music.changed && !refused(musicOff())) change((editor) => editor.resetBackgroundMusic()); },
    setSceneSound: (on: boolean) => { change((editor) => editor.setCfg((look) => restyleSubtitles(look, { sfxMode: on ? "subtle" : "none" }))); },

    closePresenter: () => { if (!desk.placement) set({ presenterTool: null }); },
    sameFilm,
    presenterBusy: (busy: boolean) => {
      if (busy) set({ placement: { jobId: session.baseJobId, baseUrl: session.editor.baseUrl } });
      else if (desk.placement && !desk.placement.result) set({ placement: null });
    },
    presenterPlaced: (videoUrl: string, kept: boolean) => {
      if (!desk.placement) return;
      // The conflict dialog owns the clip until the person chooses a version.
      set({ placement: { ...desk.placement, result: { videoUrl, kept } }, presenterTool: null });
    },
    placeAgain: () => { set({ unplaced: false }); openPresenter("place"); },
    placeSeen: () => set({ unplaced: false }),

    go: (href: string) => leave(() => ways?.go(href)),
    back: () => leave(() => ways?.go(clipHref(session.projectId))),
    openProject: (projectId: string) => leave(() => ways?.load(detailEditorHref(projectId))),
    deleted,
    newProject,
    saveAsBrand: () => {
      if (!brand) return;
      const { href, properties } = brand;
      trackEvent("brand_profile_save_prompt_clicked", { path: "/video-editor", properties });
      leave(() => ways?.go(href));
    },
    oldLook: () => leave(() => chooseStudioLook("classic")),
    changeScript: () => makeAgain("script"),
    makeAgain: () => makeAgain("receipt"),
    beforeAgent: () => ask({
      words: "กลับไปก่อน AI แก้ไหม", more: "ซับ ภาพ พาดหัว และเพลงที่ AI แก้จะกลับเป็นแบบก่อนหน้า ซับกับภาพที่คุณแก้เองในคลิปนี้ก็จะหายด้วย",
      yes: { name: "กลับไปแบบเดิม", run: () => void beforeAgent() }, no: "ไม่กลับ",
    }),
    agreeWithAgent: () => set({ agreed: session.agentChanges }),
    closeNotice: (key: string) => set({ closed: [...desk.closed, key] }),
    restoreWords: () => { act(() => session.restore?.restore()); },
    discardWords: () => session.restore?.discard(),
    keepMine: () => { void session.conflict?.keepMine(); },
    takeNewest: () => { void session.conflict?.takeNewest(); },
    readNewest: () => { void session.conflict?.refresh(); },
  };
}
export type TimelineEngine = ReturnType<typeof createTimelineEngine>;
