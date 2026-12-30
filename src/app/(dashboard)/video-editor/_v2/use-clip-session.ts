"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { clipOf, settleAiOrders } from "@/lib/ai-picture-orders";
import { isStillBroll } from "@/lib/broll-playback";
import { HERO_AI_IMAGE_CREDITS } from "@/lib/credit-costs";
import { customerSentence } from "@/lib/customer-api-error";
import { CURRENT_LOOK, isFirstLookClip } from "@/lib/look";
import { isInlineFixableSubtitleCode, subtitleQualityInlineCopy } from "@/lib/mcp/subtitle-quality";
import { MOTION_URI_PREFIX, isMotionBrollUri, normalizeMotionTemplateConfig, parseMotionTemplateIdFromUri } from "@/lib/motion-broll-catalog";
import type { PendingWindowMedia } from "@/lib/pending-broll-media";
import { isActiveStylePackId } from "@/lib/style-pack-catalog";
import { fetchMe } from "@/lib/use-me";
import type {
  AiPictureRight,
  ClipExportResult,
  ClipPicture,
  ClipSaveState,
  ClipSessionFromHook,
  ClipSessionOptions,
  ClipSpan,
  ClipStatus,
  ClipWindow,
  DetailedClipSession,
  FirstPicture,
} from "./clip-session-types";
import { originalWindowIndex, PICTURE_KEYS, webPendingWindowEdits, type WebPendingEdit } from "./pending-edit-view";
import { PICTURES_DRAFT_RESTORE_COPY, SUBTITLE_DRAFT_RESTORE_COPY } from "./subtitle-draft-storage";
import { enforceV2ExportCardLineBudget, restyleSubtitles, type V2Caption } from "./subtitle-style";
import { usePendingEditDraft } from "./usePendingEditDraft";
import { usePostPhaseEditor, type ClipWorkParts, type PostPhaseEditor, type WindowEdit } from "./usePostPhaseEditor";
import { useV2Job } from "./useV2Job";
import { useV2Project } from "./useV2Project";

/** `savePictures`: picture changes go to the server too, with headline, logo and music over an agent's draft. */
type EditorOptions = NonNullable<Parameters<typeof useV2Project>[0]> & { savePictures?: boolean };
type ClipDraft = ReturnType<typeof usePendingEditDraft>;

/**
 * One clip on screen: its project, its job, and the draft of its edit. Every page that shows a clip
 * gets them here, so all of them ask the server for the same things and save in the same way.
 *
 * `forClip: true` is for the clip pages (`/clip/<projectId>`): the page always works on the base job,
 * an export is only followed as `latestFile`, nothing is exported by itself and nothing is a toast.
 *
 * `detailed: true` besides is for the detailed editor: it also gets the project and the editor's hook, `change` for what it
 * changes with them, and two versions of the project as a question of its own (`conflict`), where a clip page takes the newest.
 */
export function useClipSession(options: ClipSessionOptions & { detailed: true }): DetailedClipSession;
export function useClipSession(options: ClipSessionOptions): ClipSessionFromHook;
export function useClipSession(options?: EditorOptions): ReturnType<typeof useSessionOfEditor>;
export function useClipSession(options?: EditorOptions | ClipSessionOptions) {
  // A page is one or the other for as long as it stands, so the hooks below never change.
  /* eslint-disable react-hooks/rules-of-hooks */
  if (options && "forClip" in options && options.forClip) return useSessionOfClip(options);
  return useSessionOfEditor(options);
  /* eslint-enable react-hooks/rules-of-hooks */
}

function useSessionOfEditor(options?: EditorOptions) {
  const p = useV2Project(options);
  // T8 (ADR 0064, G21): a standalone load of the project's Pending Edit Draft, scoped to the
  // job the Post phase currently opens. Kept independent of useV2Project's own bootstrap/autosave
  // state (see usePendingEditDraft's own comment for why).
  const draft = usePendingEditDraft(p.projectId, p.activeJobId);
  const { reloadPendingEdit } = draft;
  const clipJob = useV2Job(p);
  const { job } = clipJob;
  // A finished export clears the draft it exported: never open the editor with the old copy.
  const exportEnded = job.jobType === "export" && (job.phase === "done" || job.phase === "failed");
  useEffect(() => {
    if (exportEnded) void reloadPendingEdit();
  }, [exportEnded, reloadPendingEdit]);
  const inProjectConflict = p.recovery.status === "conflict";
  useEffect(() => {
    if (!inProjectConflict || !draft.subtitleSave) return;
    draft.subtitleSave.pause(PROJECT_CONFLICT);
    return () => { draft.subtitleSave?.resume(PROJECT_CONFLICT); };
  }, [draft.subtitleSave, inProjectConflict]);

  const postPhaseProjectProps = {
    ...editorPropsOf(p, draft, job.jobId, options?.savePictures),
    autoExportOnReady: Boolean(p.autoExportAfterPreview),
    onAutoExportTriggered: () => p.setAutoExportAfterPreview?.(false),
  };

  return { project: p, clipJob, draft, postPhaseProjectProps };
}

/** What the editor on screen gets from the project and the draft. */
function editorPropsOf(p: ReturnType<typeof useV2Project>, draft: ClipDraft, jobId: string | null, savePictures = false) {
  const { pendingEdit, reloadPendingEdit, subtitleSave } = draft;
  return {
    accountId: p.accountId,
    projectId: p.projectId,
    narrativeSourceKind: p.mode === "upload" ? "upload-transcript" as const : p.narrativeSourceKind,
    logoOverlay: p.logoOverlay,
    onLogoOverlayChange: p.setLogoOverlay,
    initialSubtitleConfig: p.brandSubtitleDefault,
    // "Save this look as a Brand" is a LIBRARY action, open to every plan
    // since `from-project-look` moved to `requireBrandLibraryUser` (wave 1b
    // D1) — not an AI-image affordance, so it follows library access.
    brandLibraryAllowed: p.brandLibraryAllowed,
    layerVisibility: p.layerVisibility,
    onLayerVisibilityChange: p.setLayerVisibility,
    headlineHook: p.headlineHook,
    onHeadlineHookChange: p.setHeadlineHook,
    backgroundMusic: p.backgroundMusic,
    onBackgroundMusicChange: p.setBackgroundMusic,
    voiceVolume: p.voiceVolume,
    onVoiceVolumeChange: p.setVoiceVolume,
    logoEligible: p.canUseLogoOverlay,
    logoEntitlement: p.logoEntitlement,
    logoEntitlementStalled: p.logoEntitlementStalled,
    logoEntitlementRetrying: p.logoEntitlementRetrying,
    retryEntitlement: p.retryEntitlement,
    projectSaveStatus: p.saveStatus,
    onRetryProjectSave: p.retryProjectSave,
    // M2: lets the style-preset "apply" toast check readiness before claiming success
    // for a logo change that p.setLogoOverlay would otherwise drop silently.
    canRunProjectOperation: p.canRunProjectOperation,
    // Step-2 preferences follow the project into the editor so a per-window
    // swap searches with the same qualifier the render used (F7 cause #3).
    brollRegionPreference: p.brollRegionPreference,
    // The pinned Style Pack follows the project into the post-render editor so a
    // per-window swap searches with the SAME footage style Step 2 reported. The
    // retired legacy style is deliberately NOT threaded: no surface can show or
    // change it any more, so no surface may keep searching with it either.
    projectStylePack: p.projectStylePack,
    initialTemplateId: p.templateId,
    onTemplateSelect: p.setTemplateId,
    // T8 (ADR 0064, G21): the unexported draft for this project's current base job, if any. One
    // that belongs to an earlier render says nothing about the video on screen.
    pendingEdit: pendingEdit?.baseJobId && pendingEdit.baseJobId !== jobId ? null : pendingEdit,
    onReloadPendingEdit: reloadPendingEdit,
    subtitleSave,
    ...(savePictures || draft.pendingEditUnread ? { savePictures, pendingEditUnread: draft.pendingEditUnread } : {}),
    ...(p.serverDraftVersion > 0 ? { projectServerVersion: p.serverDraftVersion } : {}),
  };
}

// ── Clip pages ───────────────────────────────────────────────────────────────

const NO_CAPTIONS: V2Caption[] = [];
const NO_OVERRIDES = {};
const NO_WINDOWS: ClipWindow[] = [];
const NO_SPANS: ClipSpan[] = [];
/** As long as the words of the clip wait (`SUBTITLE_SAVE_RETRY_MS`). */
const SAVE_AGAIN_MS = [3_000, 10_000, 30_000];

/** Holds the saves while the draft is read again. */
const READING = {};
/** Holds subtitle saves in the ordinary editor while two versions of the project wait for an answer. */
const PROJECT_CONFLICT = {};
/** Holds every save of a project that was taken away. */
const GONE = {};

const NO_NET = {
  subscribe(tell: () => void) {
    window.addEventListener("online", tell);
    window.addEventListener("offline", tell);
    return () => {
      window.removeEventListener("online", tell);
      window.removeEventListener("offline", tell);
    };
  },
  now: () => !navigator.onLine,
  onServer: () => false,
};

const failed: ClipExportResult = { ok: false, code: "failed", message: null };
const changedElsewhere: ClipExportResult = { ok: false, code: "stale_revision", message: null };
const stopped: ClipExportResult = { ok: false, code: "pictures_stopped", message: null };
const nothingToDo = () => {};

type BaseWindow = { src?: unknown; start?: unknown; end?: unknown; keyword?: unknown; stillImage?: boolean; provider?: string; motionTemplate?: unknown; fit?: unknown };
/** `src: null`: its file is no longer kept. */
type KnownFirst = { src: string | null; stillImage: boolean };

const IMAGE_FILE = /\.(jpe?g|png|webp|gif|avif|bmp|svg)$/i;
const FILM_FILE = /\.(mp4|m4v|mov|webm)$/i;

/** By what the file is: own and AI pictures come as a film that stands still. A link that does not say it: by its source. */
function pictureOf(from: BaseWindow | WindowEdit | undefined): ClipPicture | null {
  if (!from || typeof from.src !== "string" || !from.src || isScene(from)) return null;
  const file = from.src.replace(/[?#].*$/, "");
  return { src: from.src, still: IMAGE_FILE.test(file) || (!FILM_FILE.test(file) && isStillBroll(from)) };
}

/** Drawn by code: there is no file of it. */
const isScene = ({ src, motionTemplate }: BaseWindow | WindowEdit) => Boolean(motionTemplate) || String(src).startsWith(MOTION_URI_PREFIX);

/** What the clip shows in this window. A scene is seen in the middle of its time in the film: a joint may have moved since. */
function pictureInFilm(base: BaseWindow | undefined, film: string): ClipPicture | null {
  if (!base || !isScene(base)) return pictureOf(base);
  return film && typeof base.start === "number" && typeof base.end === "number"
    ? { src: film, still: false, atSec: (base.start + base.end) / 2 } : null;
}

/** `SubtitleQaInlineBanner`, in its own words. */
function subtitleNoteOf(output: ReturnType<typeof useV2Job>["job"]["output"]): string | null {
  const report = output?.subtitleQa;
  const acoustic = output?.subtitleEvidence?.verification?.acoustic;
  const note = acoustic?.applied && acoustic.status === "partial"
    ? "ซับบางช่วงยังใช้เวลาโดยประมาณ กรุณาดูตัวอย่างและตรวจซับกับเสียงก่อนดาวน์โหลด"
    : report && report.status !== "passed" && isInlineFixableSubtitleCode(report.code)
      ? subtitleQualityInlineCopy(report.code) : null;
  return note && `คลิปส่งออกได้แล้ว — ${note}`;
}

/** Where the presenter, or the person's own film, fills the screen. */
function presenterSpansOf(preview: PostPhaseEditor["preview"], ranges: PostPhaseEditor["presenterRanges"], durationMs: number, hasWindows: boolean): ClipSpan[] {
  if (!preview || durationMs <= 0) return NO_SPANS;
  if (ranges.length > 0) return ranges.map(({ start, end }) => ({ startMs: Math.round(start * 1_000), endMs: Math.round(end * 1_000) }));
  const mode = preview.avatarMode;
  if (mode === "full" || mode === "direct") return hasWindows ? NO_SPANS : [{ startMs: 0, endMs: durationMs }];
  if (mode !== "bookend" && mode !== "bookend-both") return NO_SPANS;
  const intro = { startMs: 0, endMs: Math.min(durationMs, (preview.avatarIntroSecs ?? 5) * 1_000) };
  if (mode === "bookend") return [intro];
  return [intro, { startMs: Math.max(intro.endMs, durationMs - (preview.avatarTailSecs ?? 5) * 1_000), endMs: durationMs }];
}

/** Credits and expiring rights of the account. Null until they are known. */
function useAccountNotes(asksCredits: boolean) {
  const [expiringGrant, setExpiringGrant] = useState<ClipSessionFromHook["expiringGrant"]>(null);
  const [credits, setCredits] = useState<number | null>(null);
  useEffect(() => {
    let gone = false;
    void fetchMe().then((me) => { if (!gone) setExpiringGrant(me?.expiringGrant ?? null); }).catch(nothingToDo);
    return () => { gone = true; };
  }, []);
  useEffect(() => {
    if (!asksCredits) return;
    let gone = false;
    void authenticatedFetch("/api/credits/balance", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((d: { total?: unknown } | null) => { if (!gone && typeof d?.total === "number") setCredits(d.total); })
      .catch(nothingToDo);
    return () => { gone = true; };
  }, [asksCredits]);
  return { expiringGrant, credits };
}

type ServerSays = {
  revision?: number;
  firstPictures?: (KnownFirst & { index: number })[];
  windows?: { index: number; movementAvailable: boolean }[];
  voiceAvailable?: boolean;
};
type KnownOfClip = {
  projectId: string;
  /** The pictures the clip was first made with, by the number the window had then. Null: deleted when it was asked. */
  first: ReadonlyMap<number, KnownFirst | null>;
  /** The pictures that can move (`movingPicture`). */
  movable: ReadonlySet<string>;
  voiceAvailable: boolean | null;
  /** The pictures it was asked about. */
  about: string;
};
/** One picture of the base window it belongs to. Both halves of a window show the same. */
const movingPicture = (baseIndex: number, src: unknown) => `${baseIndex}|${typeof src === "string" ? src : ""}`;
/** The pictures of a saved draft, with everything that decides whether they can move. Splits and deletes alone say nothing new. */
function picturesOfDraft(draft: WebPendingEdit | null): string {
  const media = new Map(draft?.draft.windowMedia?.map(({ index, status, original }) => [index, [status, original]]));
  const rows = [...webPendingWindowEdits(draft?.draft ?? null)].flatMap(([index, { splitFrom, src, fit }]) =>
    (src || fit || media.has(index) ? [JSON.stringify([splitFrom ?? index, src, fit, media.get(index)])] : []));
  return [...new Set(rows)].sort().join();
}

/**
 * What only the server knows of the clip: its first pictures and, for the detailed editor, which pictures can move and
 * whether the voice is a file of its own. Null until it has said it.
 *
 * The first pictures never change, so one answer is enough; without one it is asked again when the clip is read again. For
 * movement the server opens files: it is asked when the page opens and when the pictures of the saved draft change.
 */
function useServerSays({ projectId, ready, opening, base, baseJobId, draft, detailed }: {
  projectId: string; ready: boolean; opening: number; base: readonly unknown[] | undefined; baseJobId: string | null; draft: WebPendingEdit | null; detailed: boolean;
}): KnownOfClip | null {
  const [found, setFound] = useState<KnownOfClip | null>(null);
  const known = found?.projectId === projectId ? found : null;
  const about = useMemo(() => (detailed ? `${baseJobId} ${picturesOfDraft(draft)}` : ""), [baseJobId, detailed, draft]);
  /** The answer was about another version of the draft than this one: asked again when this page has the next. */
  const [missed, setMissed] = useState<{ about: string; revision: number | null } | null>(null);
  const revision = draft?.revision ?? null;
  const asks = ready && (!known || known.about !== about) && !(missed?.about === about && missed.revision === revision);
  const page = useRef({ base, draft });
  useEffect(() => { page.current = { base, draft }; });
  useEffect(() => {
    if (!asks) return;
    let gone = false;
    const asked = page.current.draft;
    void authenticatedFetch(`/api/editor-projects/${projectId}/pending-edit${detailed ? "?movement=1" : ""}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((d: ServerSays | null) => {
        if (gone || !Array.isArray(d?.firstPictures)) return;
        const { base = [], draft: now } = page.current;
        const windows = base as readonly BaseWindow[];
        // Its numbers are those of the draft it has read.
        const fits = !detailed || (!asked && !now) ? { draft: now } : [now, asked].flatMap((one) => (one?.revision === d.revision ? [{ draft: one }] : []))[0];
        const edits = webPendingWindowEdits((fits?.draft ?? now)?.draft ?? null);
        setFound((before) => {
          const same = before?.projectId === projectId ? before : null;
          const first = new Map(same?.first);
          for (const [index, { removed }] of edits) {
            const original = originalWindowIndex(windows[index], index);
            if (removed && index < windows.length && !first.has(original)) first.set(original, null);
          }
          for (const { index, src, stillImage } of d.firstPictures!) {
            // A half shows the first picture of the window it was cut from.
            if (index < windows.length || !windows.length) first.set(originalWindowIndex(windows[index], index), { src, stillImage });
          }
          const movable = new Set(same?.movable);
          for (const { index, movementAvailable } of fits && d.windows || []) {
            const edit = edits.get(index);
            const baseIndex = edit?.splitFrom ?? index;
            // A picture shown whole does not move, and says nothing of the same one over the whole screen.
            if ((edit?.fit ?? windows[baseIndex]?.fit) === "contain") continue;
            movable[movementAvailable ? "add" : "delete"](movingPicture(baseIndex, edit?.src ?? windows[baseIndex]?.src));
          }
          return { projectId, first, movable, voiceAvailable: d.voiceAvailable ?? same?.voiceAvailable ?? null, about: fits ? about : same?.about ?? "" };
        });
        if (!fits) setMissed({ about, revision: now?.revision ?? null });
      })
      .catch(nothingToDo);
    return () => { gone = true; };
  }, [about, asks, detailed, projectId, opening]);
  return known;
}

function useSessionOfClip({ projectId, savePictures = false, detailed = false }: ClipSessionOptions): ClipSessionFromHook | DetailedClipSession {
  const p = useV2Project({ projectId, saveAgainMs: detailed ? SAVE_AGAIN_MS : undefined });
  // Read together with the clip (`readDraft`), not by itself: the draft always fits the job on screen.
  const draft = usePendingEditDraft(p.projectId, null);
  const { reloadPendingEdit, subtitleSave } = draft;

  // Whoever has asked the server or changed something waits for the page to know it before going on.
  const [, setTick] = useState(0);
  const tickWaitersRef = useRef<(() => void)[]>([]);
  const rendered = useCallback(async () => {
    // Twice: what the effects of the first one changed is on screen after the second.
    for (let time = 0; time < 2; time += 1) {
      await new Promise<void>((settle) => {
        tickWaitersRef.current.push(settle);
        setTick((count) => count + 1);
      });
    }
  }, []);

  const unreadRef = useRef(false);
  const readDraft = useCallback(async () => {
    // `usePendingEditDraft` empties itself one step after a project opens. The reading comes after that.
    await new Promise((settle) => setTimeout(settle, 0));
    const found = await reloadPendingEdit();
    await rendered();
    return { draft: found, known: found !== null || !unreadRef.current };
  }, [reloadPendingEdit, rendered]);

  const clipJob = useV2Job(p, { readDraft });
  const { job, clipRead, opening, knowJob, endedFile } = clipJob;

  /** The press that is running, and what had been changed when it began. */
  const runRef = useRef<{ changes: number; result: Promise<ClipExportResult> } | null>(null);
  /** The running press follows its pictures with the file. "No longer" when the person changed something. */
  const thenFileRef = useRef<"as asked" | "no longer" | null>(null);
  /** A picture was chosen that the running press does not have. */
  const chosenSinceRef = useRef(false);
  const afterPicturesRef = useRef<(() => void) | null>(null);
  /** A press makes its file of the pictures that were there. One that comes meanwhile waits until its end. */
  const filingRef = useRef(false);
  /** The pictures the last one was added to. Until the page is drawn again the next one would take its place. */
  const addedToRef = useRef<PostPhaseEditor["windowEdits"] | null>(null);
  /** The exports that went out from this page. */
  const ownFilesRef = useRef(new Set<string>());
  const onPicturesIn = useCallback(() => {
    // The press that put them in goes on by itself.
    if (runRef.current) return;
    void rendered().then(() => afterPicturesRef.current?.());
  }, [rendered]);

  const canMakeAiPicture = job.sceneRerollCapability?.available === true;
  const canChangePictures = process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT === "1" || p.internalAiTester;
  const editorProps = editorPropsOf(p, draft, job.jobId, savePictures);
  const { pendingEdit } = editorProps;
  const editor = usePostPhaseEditor(job, p.mode === "script" ? p.script : "", {
    ...editorProps,
    onExportJob: async (input) => {
      // The last moment before the file is asked for.
      if (chosenSinceRef.current) return { ok: false, stopped: true };
      const revision = detailed ? p.confirmedProjectRevision() : null;
      const result = await clipJob.submitExport({ ...input, ...(revision === null ? {} : { expectedProjectRevision: revision }) });
      if (result.ok && result.jobId) {
        ownFilesRef.current.add(result.jobId);
        clipJob.followFile(result.jobId);
      }
      return result;
    },
    onAdoptJob: clipJob.adoptJob,
    onNewProject: nothingToDo,
    autoExportOnReady: false,
    brollEditAvailable: canChangePictures || canMakeAiPicture,
    clip: { opening, readDraft, knowJob, onPicturesIn, detailed },
  });

  // ── What is there ──
  // Words from before an unread draft must not be taken for the newest ones.
  const [draftWasRead, setDraftWasRead] = useState(false);
  const draftKnown = draftWasRead || (clipRead === "read" && !draft.pendingEditUnread);
  if (draftKnown && !draftWasRead) setDraftWasRead(true);
  const latestFile = useMemo(() => clipJob.latestFile && {
    ...clipJob.latestFile, message: customerSentence(clipJob.latestFile.message),
  }, [clipJob.latestFile]);
  const baseIsKept = Boolean(job.jobId && job.output?.videoUrl)
    && job.mediaState?.status !== "expired" && job.mediaState?.status !== "missing";
  const status: ClipStatus = p.recovery.status === "load-error"
    ? p.recovery.notFound ? "not_found" : "load_failed"
    : clipRead !== "read" ? clipRead === "failed" ? "load_failed" : "loading"
      : baseIsKept ? draftKnown ? "ready" : "load_failed"
        : latestFile?.videoUrl ? "file_only" : "gone";
  const ready = status === "ready";

  const { captions, overrides, cardLen, effectiveWords, effectiveFullText, windowEdits, previewConfig, brollTimelineSpans } = editor;
  const { fontSize, look } = editor.cfg;
  const shown = useMemo(
    () => enforceV2ExportCardLineBudget(captions, overrides, effectiveWords, effectiveFullText, cardLen, fontSize, { look }),
    [captions, overrides, effectiveWords, effectiveFullText, cardLen, fontSize, look],
  );
  const durationMs = ready || status === "file_only" ? editor.preview ? editor.totalDurationMs : 0 : 0;
  const presenterSpans = useMemo(
    () => presenterSpansOf(editor.preview, editor.presenterRanges, durationMs, brollTimelineSpans.length > 0),
    [editor.preview, editor.presenterRanges, durationMs, brollTimelineSpans.length],
  );
  const serverSays = useServerSays({ projectId, ready, opening, base: previewConfig?.bgVideos as BaseWindow[] | undefined, baseJobId: job.jobId, draft: pendingEdit, detailed });
  const firstPictures = serverSays?.first ?? null;
  const movable = serverSays?.movable;
  const windows = useMemo<ClipWindow[]>(() => brollTimelineSpans.map(({ index, place, baseIndex, originalIndex, window, startMs, endMs }) => {
    const base = (previewConfig?.bgVideos as BaseWindow[] | undefined)?.[baseIndex];
    const edit = windowEdits.get(index) ?? null;
    const [inClip, waiting] = [pictureInFilm(base, editor.previewVideoUrl), edit?.src ? pictureOf(edit) : null];
    const made = firstPictures?.get(originalIndex);
    const first: FirstPicture = firstPictures && made !== null
      ? !made || (made.src !== null && made.src === (edit?.src ?? base?.src)) ? { state: "shown" }
        : made.src === null ? { state: "gone" }
          : { state: "there", picture: made.src === base?.src ? inClip : pictureOf({ src: made.src, stillImage: made.stillImage }) }
      // Not known yet: the picture in the clip may be the first.
      : !edit?.src ? { state: "shown" } : inClip ? { state: "there", picture: inClip } : { state: "gone" };
    return {
      index, startMs, endMs, edit, first,
      ...(place === undefined ? {} : { place }), ...(baseIndex === index ? {} : { baseIndex }), ...(originalIndex === index ? {} : { originalIndex }),
      ...(edit || place !== undefined ? { window } : {}),
      ...(detailed ? {
        canMove: !edit?.original && (edit?.fit ?? base?.fit) !== "contain" && Boolean(movable?.has(movingPicture(baseIndex, edit?.src ?? base?.src))),
      } : {}),
      picture: edit?.src ? waiting : inClip,
      keyword: edit?.src ? edit.keyword ?? null : typeof base?.keyword === "string" && base.keyword ? base.keyword : null,
      enabled: editor.isBrollWindowEnabled(index),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `isBrollWindowEnabled` reads what is listed here
  }), [brollTimelineSpans, previewConfig, windowEdits, editor.presenterRanges, editor.previewVideoUrl, firstPictures, movable, detailed]);

  const { expiringGrant, credits } = useAccountNotes(canMakeAiPicture);
  const [aiPictureLeft, setAiPictureLeft] = useState<Pick<AiPictureRight, "balance" | "allowanceLeft"> | null>(null);
  const allowance = p.starterAiImageAllowance;
  const aiPicture = canMakeAiPicture ? {
    price: HERO_AI_IMAGE_CREDITS,
    balance: credits,
    allowanceLeft: allowance?.eligible && allowance.fundingSource === "starter_allowance" ? allowance.remainingImages : null,
    ...aiPictureLeft,
  } : null;

  // ── What is saved ──
  const offline = useSyncExternalStore(NO_NET.subscribe, NO_NET.now, NO_NET.onServer);
  const puttingPicturesIn = editor.applyingWindows !== null;
  // Without `savePictures` only the pictures of an agent's draft are on the server.
  const picturesAreSaved = useMemo(() => {
    const there = webPendingWindowEdits(pendingEdit?.draft ?? null);
    return windowEdits.size === there.size
      && [...windowEdits].every(([index, edit]) => JSON.stringify(edit) === JSON.stringify(there.get(index)));
  }, [pendingEdit, windowEdits]);
  // With `savePictures` the pictures count among them.
  const editWaits = editor.hasUnsavedSubtitleEdits;
  const saves = [draft.subtitleSaveStatus, p.saveStatus];
  const save: ClipSaveState = saves.includes("error") || p.recovery.status === "conflict" || (!savePictures && !picturesAreSaved)
    || (editWaits && (puttingPicturesIn || draft.subtitleSaveOff))
    // What the banner offers is in this browser only, until the person has said what to do with it. What has no place in the
    // clip any more is not a part of it.
    || (editor.restorableSubtitleDraft !== null && editor.restores !== "nothing")
    ? "unsaved" : editWaits || saves.includes("saving") ? "saving" : "saved";

  // ── What the person does ──
  const [changes, setChanges] = useState(0);
  const changesRef = useRef(0);
  /** The draft is being read again after an export. A press and a save wait for it. */
  const settlingRef = useRef<Promise<unknown>>(Promise.resolve());
  const now = { p, clipJob, editor, status, windows, save, changes, firstPictures, waiting: pendingEdit?.draft.windowMedia };
  const latest = useRef(now);
  useEffect(() => {
    latest.current = now;
    unreadRef.current = draft.pendingEditUnread;
  });
  // After the effects of every hook above.
  useEffect(() => {
    const settle = () => { for (const go of tickWaitersRef.current.splice(0)) go(); };
    settle();
    return settle;
  });

  // An AI picture is paid for: its order ends only when the server has the picture, waiting for the clip or in it.
  const { accountId } = p;
  const onServer = savePictures ? pendingEdit?.draft ?? null : null;
  useEffect(() => {
    if (!ready || !savePictures) return;
    const film = (previewConfig as { bgVideos?: { src?: unknown }[] } | null)?.bgVideos ?? [];
    const held = new Set([...film.map(({ src }) => src), ...(onServer?.windowEdits ?? []).map(({ src }) => src)]);
    settleAiOrders(clipOf(accountId, projectId), ({ src }) => held.has(src));
  }, [accountId, onServer, previewConfig, projectId, ready, savePictures]);

  /** The other version of the project. The detailed editor lets go of its own headline, song and voice level in the same
   *  step: they stood over those of the project until the clip was read again, for good when that failed, and the next
   *  change of the headline would have been saved over the other window's. */
  const takeTheirProject = useCallback(() => {
    const { p: { recovery, chooseServerProjectDraft }, editor } = latest.current;
    if (recovery.status !== "conflict" || recovery.resolving || recovery.requiresServerRefresh) return;
    const { templateId } = recovery.server.draft;
    if (detailed) editor.putWork({ title: undefined, music: undefined, voice: undefined, templateId: isActiveStylePackId(templateId) ? templateId : null });
    chooseServerProjectDraft();
  }, [detailed]);

  /** Reads project, job and draft again and shows the newest. Words that were not saved stay in this
   *  browser and are offered (`restore`). Of two versions of the project a clip page takes the newest; the detailed
   *  editor does so only when the person has said so (`asked`). */
  const refresh = useCallback(async (asked = false) => {
    const { editor, clipJob } = latest.current;
    if (latest.current.p.recovery.status === "load-error") {
      latest.current.p.retryProjectBootstrap();
      return;
    }
    const { recovery } = latest.current.p;
    const twoProjects = recovery.status === "conflict";
    if (detailed && twoProjects && !asked) return;
    // Two versions wait already: the banner has to be answered first.
    if (editor.restorableSubtitleDraft && editor.hasUnsavedSubtitleEdits) {
      if (!asked || !twoProjects) return;
      // That is about the words, and the project was answered for: only headline, logo, music and style are taken over.
      takeTheirProject();
      await rendered();
      return;
    }
    editor.flushSubtitleDraftNow();
    if (twoProjects) {
      if (recovery.requiresServerRefresh) await latest.current.p.retryConflictServerRefresh();
      await rendered();
      takeTheirProject();
    } else {
      await latest.current.p.flushPendingProjectDraft();
      if (detailed) {
        await rendered();
        // Saving has just found the other version. Reading it now would mix the two.
        if (latest.current.p.recovery.status === "conflict") return;
      }
      if (!await latest.current.p.reloadProjectFromServer() && clipJob.clipRead === "read") return;
    }
    await rendered();
    // The words were typed over another video of the same clip: they are looked for under the new one.
    latest.current.editor.flushSubtitleDraftNow(latest.current.p.activeJobId);
    await clipJob.reopenClip();
    await rendered();
  }, [detailed, rendered, takeTheirProject]);

  useEffect(() => {
    if (!endedFile) return;
    settlingRef.current = (async () => {
      const { editor, changes, clipJob } = latest.current;
      const untouched = changes === 0 && !runRef.current && (savePictures || editor.pendingBrollEditCount === 0)
        && !editor.applyingWindows && !editor.hasUnsavedSubtitleEdits && !editor.restorableSubtitleDraft;
      // Made on another page, and this one has nothing of its own: what is in the file is the newest.
      if (untouched && !ownFilesRef.current.has(endedFile.jobId)) {
        await clipJob.reopenClip();
        return;
      }
      // That file has taken the draft with it, unless something newer is in it.
      subtitleSave?.pause(READING);
      try { await readDraft(); } finally { subtitleSave?.resume(READING); }
    })();
  }, [endedFile, readDraft, savePictures, subtitleSave]);

  const actions = useMemo(() => {
    const makeNoFile = () => {
      if (thenFileRef.current === "as asked") thenFileRef.current = "no longer";
      latest.current.editor.setThenMakeFile(false);
    };
    const inConflict = () => detailed && latest.current.p.recovery.status === "conflict";
    /** Everything that is in the file goes through here. `false`: nothing was changed. */
    const changed = (run: (editor: PostPhaseEditor) => unknown): boolean => {
      if (latest.current.status !== "ready" || inConflict() || run(latest.current.editor) === false) return false;
      count();
      return true;
    };
    const change = (run: (editor: PostPhaseEditor) => unknown) => { changed(run); };
    const count = () => {
      changesRef.current += 1;
      setChanges(changesRef.current);
      if (latest.current.editor.thenMakeFile) makeNoFile();
    };

    /** The first picture of a window as a change, or null when the clip shows it by itself. */
    const firstPictureOf = (baseIndex: number, made: KnownFirst | null | undefined, waits: PendingWindowMedia | undefined): WindowEdit | "gone" | null => {
      if (!made) return null;
      if (made.src === null) return "gone";
      const base = (latest.current.editor.previewConfig?.bgVideos as BaseWindow[] | undefined)?.[baseIndex];
      // A file an agent asked for stays in the draft until another picture is named.
      if (base?.src === made.src && (!waits || waits.original)) return null;
      const motionTemplate = isMotionBrollUri(made.src)
        ? normalizeMotionTemplateConfig(base?.src === made.src && base.motionTemplate ? base.motionTemplate : { templateId: parseMotionTemplateIdFromUri(made.src) })
        : null;
      return { src: made.src, original: true, ...(made.stillImage ? { stillImage: true } : {}), ...(motionTemplate ? { motionTemplate } : {}) };
    };
    const saveAndReadAgain = async () => {
      await rendered();
      await latest.current.editor.saveSubtitlesFirst();
      subtitleSave?.pause(READING);
      try { await readDraft(); } finally { subtitleSave?.resume(READING); }
    };

    /** The detailed editor: the project has to be on the server as it is here. Whether somebody else has changed it shows
     *  then: before there is a file, not after. Null: it is. */
    const projectNotSaved = async (): Promise<ClipExportResult | null> => {
      const saved = !detailed || await latest.current.p.flushPendingProjectDraft();
      await rendered();
      if (latest.current.p.recovery.status === "conflict") return changedElsewhere;
      return saved ? null : failed;
    };
    const make = async (): Promise<ClipExportResult> => {
      await settlingRef.current;
      await rendered();
      if (latest.current.status !== "ready") return failed;
      const unsaved = await projectNotSaved();
      if (unsaved) return unsaved;
      const captionIndex = latest.current.editor.firstEmptyCaption();
      if (captionIndex !== null) return { ok: false, code: "empty_row", message: null, captionIndex };
      const picturesWait = () => latest.current.editor.pendingBrollEditCount > 0 || latest.current.editor.applyingWindows !== null;
      // A change that was found again after a reload may be on its way, with newer pictures behind it.
      for (let round = 0; picturesWait(); round += 1) {
        if (round === 3) return failed;
        if (chosenSinceRef.current) return stopped;
        thenFileRef.current = "as asked";
        const refused = await latest.current.editor.putPicturesIn();
        await rendered();
        if (refused) return refused;
        if (thenFileRef.current !== "as asked" || chosenSinceRef.current) return stopped;
        const unsaved = await projectNotSaved();
        if (unsaved) return unsaved;
      }
      return chosenSinceRef.current ? stopped : await latest.current.editor.exportVideo(true) ?? failed;
    };
    const press = async (): Promise<ClipExportResult> => {
      filingRef.current = true;
      chosenSinceRef.current = false;
      try {
        let result = await make();
        await rendered();
        // It came up meanwhile, and that is why there is no file.
        if (!result.ok && inConflict()) result = changedElsewhere;
        // That file had been made before, so the draft may be gone with this very answer. Read it before
        // the person can press again.
        if (result.ok && result.reused) await readDraft();
        if (!result.ok && result.code === "stale_revision") await refresh();
        // The picture that waited comes first: what is said of this press counts from there.
        filingRef.current = false;
        await rendered();
        return result;
      } catch {
        return failed;
      } finally {
        filingRef.current = false;
        thenFileRef.current = null;
        chosenSinceRef.current = false;
        if (latest.current.editor.thenMakeFile && !latest.current.editor.applyingWindows) latest.current.editor.setThenMakeFile(false);
        runRef.current = null;
      }
    };

    return {
      changed,
      takeBack(parts: ClipWorkParts): boolean {
        const putBack = () => latest.current.editor.putWork(parts);
        if (!inConflict()) return changed(putBack);
        if (latest.current.status !== "ready" || !latest.current.p.takeBackInConflict(putBack)) return false;
        count();
        return true;
      },
      pictureWaits() {
        if (!runRef.current) return;
        chosenSinceRef.current = true;
        // A press after this is about something else than the one that runs.
        count();
      },
      keepMine: async () => {
        await latest.current.p.chooseLocalProjectDraft();
        await rendered();
      },
      takeNewest: () => refresh(true),
      readNewest: async () => {
        await latest.current.p.retryConflictServerRefresh();
        await rendered();
      },
      setName(name: string) {
        const next = name.trim().slice(0, 80);
        if (next && next !== latest.current.p.projectTitle) latest.current.p.setProjectTitle(next);
      },
      setWords: (next: { captions: V2Caption[]; overrides: PostPhaseEditor["overrides"] }) => change((editor) => {
        editor.setCaptions(next.captions);
        editor.setOverrides(next.overrides);
      }),
      setPicture: ((windowIndex, choice) => {
        let later = true;
        change((editor) => {
          const { windows, firstPictures, waiting } = latest.current;
          const window = windows.find(({ index }) => index === windowIndex);
          if (!window || filingRef.current || addedToRef.current === editor.windowEdits) return false;
          const file = waiting?.find(({ index }) => index === windowIndex);
          // What was chosen beside a file that is still on its way belongs to the window, not to that file.
          const edit: WindowEdit = { ...file?.beside, ...window.edit };
          for (const key of PICTURE_KEYS) delete edit[key];
          // It was chosen for the picture that goes.
          delete edit.movement;
          const { baseIndex = windowIndex, originalIndex = windowIndex } = window;
          const picture = choice.kind === "original" ? firstPictureOf(baseIndex, firstPictures?.get(originalIndex), file) : choice;
          if (picture === "gone") {
            later = false;
            return false;
          }
          // Somebody who chooses a picture wants to see it.
          if (picture) Object.assign(edit, picture, window.enabled ? {} : { enabled: true });
          if (!editor.replaceWindowEdits([{ index: windowIndex, edit }])) return false;
          later = false;
          addedToRef.current = editor.windowEdits;
          // The words of a scene drawn by code are only in the server's record.
          if (savePictures && edit.original && edit.motionTemplate) settlingRef.current = saveAndReadAgain();
          // The detailed editor has a clock of its own, and sends the film there by that.
          const film = detailed ? null : editor.videoRef.current;
          if (film) {
            film.pause();
            film.currentTime = window.startMs / 1_000 + 0.05;
          }
        });
        return !later;
      }) satisfies ClipSessionFromHook["setPicture"],
      setWindowEdits: ((entries) => change((editor) => editor.replaceWindowEdits(entries))) satisfies ClipSessionFromHook["setWindowEdits"],
      moveJoint: ((leftIndex, targetMs) => {
        let landed: number | null = null;
        change((editor) => {
          landed = editor.moveBrollBoundary(leftIndex, targetMs);
          return landed !== null;
        });
        return landed;
      }) satisfies ClipSessionFromHook["moveJoint"],
      setLook: ((patch) => change((editor) => editor.setCfg((look) => restyleSubtitles(look, patch)))) satisfies ClipSessionFromHook["setLook"],
      setHeadline: ((patch) => change((editor) => editor.setHeadlineHook(patch))) satisfies ClipSessionFromHook["setHeadline"],
      setLogo: ((next) => change((editor) => editor.setLogoOverlay(next ?? undefined))) satisfies ClipSessionFromHook["setLogo"],
      upload: (async (file) => {
        const isOnClip = await latest.current.editor.logo.upload(file);
        if (isOnClip) change(nothingToDo);
        return isOnClip;
      }) satisfies ClipSessionFromHook["logoFile"]["upload"],
      setMusic: ((patch) => change((editor) => (patch ? editor.setBackgroundMusic(patch) : editor.resetBackgroundMusic()))) satisfies ClipSessionFromHook["setMusic"],
      restore: () => change((editor) => editor.restoreSubtitleDraft()),
      discard: () => latest.current.editor.discardSubtitleDraft(),
      reload: () => { void refresh(); },
      onVideoError: () => { if (latest.current.status === "ready") latest.current.clipJob.markPreviewMissing(); },
      async saveNow() {
        await settlingRef.current;
        await rendered();
        if (latest.current.status !== "ready") return latest.current.save === "saved";
        await Promise.all([latest.current.editor.saveSubtitlesFirst(), latest.current.p.flushPendingProjectDraft()]);
        await rendered();
        return latest.current.save === "saved";
      },
      gone() {
        subtitleSave?.pause(GONE);
        latest.current.p.completeArchivedProject(projectId);
      },
      setThenMakeFile: (on: boolean) => (on ? latest.current.editor.setThenMakeFile(true) : makeNoFile()),
      afterPicturesAreIn: (run: (() => void) | null) => { afterPicturesRef.current = run; },
      async exportNow(): Promise<ClipExportResult> {
        // One press at a time. A second one gets the same answer, unless something was changed after the first.
        for (let running = runRef.current; running; running = runRef.current) {
          const result = await running.result;
          if (running.changes === changesRef.current) return result;
        }
        const run = { changes: changesRef.current, result: Promise.resolve(failed) };
        runRef.current = run;
        run.result = press();
        return run.result;
      },
    };
  }, [detailed, projectId, readDraft, refresh, rendered, savePictures, subtitleSave]);

  const { recovery } = p;
  const conflict = useMemo(() => (detailed && recovery.status === "conflict" ? {
    mineChangedAt: recovery.local.updatedAt,
    newestChangedAt: recovery.server.updatedAt,
    resolving: recovery.resolving,
    mustRefresh: recovery.requiresServerRefresh,
    error: recovery.error,
    keepMine: actions.keepMine,
    takeNewest: actions.takeNewest,
    refresh: actions.readNewest,
  } : null), [actions, detailed, recovery]);

  const { restorableSubtitleDraft } = editor;
  const session: ClipSessionFromHook = {
    projectId,
    accountId: p.accountId,
    status,
    name: clipRead === "read" && status !== "load_failed" && status !== "not_found" ? p.projectTitle : "",
    setName: actions.setName,
    baseJobId: ready ? job.jobId : null,
    uploaded: p.mode === "upload",
    media: clipRead === "read" ? job.mediaState ?? null : null,
    reload: actions.reload,

    player: {
      videoRef: editor.videoRef,
      previewVideoUrl: ready ? editor.previewVideoUrl : status === "file_only" ? latestFile?.videoUrl ?? "" : "",
      previewConfig: ready ? previewConfig : null,
      timeMs: editor.timeMs,
      setTimeMs: editor.setTimeMs,
      playing: editor.playing,
      setPlaying: editor.setPlaying,
      previewMuted: editor.previewMuted,
      togglePreviewMute: editor.togglePreviewMute,
      onPreviewVideoVolumeChange: editor.onPreviewVideoVolumeChange,
      syncPreviewVideoAudio: editor.syncPreviewVideoAudio,
      brollTransitionDefault: editor.brollTransitionDefault,
      stagedPresenter: editor.stagedBroll.presenter,
      layerVisibility: editor.layerVisibility,
      plannedStatCards: editor.plannedStatCards,
      subtitleSuppressionEndMs: editor.subtitleSuppressionEndMs,
      motionCards: editor.motionCards,
      onVideoError: actions.onVideoError,
      words: editor.preview?.words,
    },
    durationMs,
    captions: ready ? captions : NO_CAPTIONS,
    overrides: ready ? overrides : NO_OVERRIDES,
    shown,
    setWords: actions.setWords,
    cardLen,
    tailHoldMs: editor.tailHoldMs,
    windows: ready ? windows : NO_WINDOWS,
    setPicture: actions.setPicture,
    setWindowEdits: actions.setWindowEdits,
    moveJoint: actions.moveJoint,
    presenterSpans: ready ? presenterSpans : NO_SPANS,

    wordLook: isFirstLookClip({ config: previewConfig }) ? undefined : CURRENT_LOOK,
    look: editor.cfg,
    madeLook: editor.madeLook,
    setLook: actions.setLook,
    headline: editor.headlineHook,
    setHeadline: actions.setHeadline,
    logo: editor.logoOverlay ?? null,
    setLogo: actions.setLogo,
    logoFile: {
      asset: editor.logo.asset, loading: editor.logo.loading, saving: editor.logo.saving, error: editor.logo.error, upload: actions.upload,
    },
    music: { value: editor.backgroundMusic.value, changed: editor.backgroundMusic.changed, baseHasMusic: editor.backgroundMusic.baseHasMusic },
    setMusic: actions.setMusic,

    save,
    offline,
    saveNow: actions.saveNow,
    draftRevision: pendingEdit?.revision ?? null,
    agentChanges: pendingEdit && !pendingEdit.draft.webOnly ? pendingEdit.draft.agentChanges ?? null : null,

    subtitleNote: ready ? subtitleNoteOf(job.output) : null,
    restore: ready && restorableSubtitleDraft ? {
      ...(restorableSubtitleDraft.unsavedPictures ? PICTURES_DRAFT_RESTORE_COPY : SUBTITLE_DRAFT_RESTORE_COPY),
      restore: actions.restore, discard: actions.discard,
    } : null,
    detailedEdits: ready ? editor.detailedEdits : null,
    expiringGrant,

    rights: {
      pictures: canChangePictures,
      logo: p.canUseLogoOverlay,
      ownFile: p.canUploadOwnMedia,
      music: editor.backgroundMusic.available,
      aiPicture,
    },
    setAiPictureLeft,
    pictureSearch: { brollRegionPreference: p.brollRegionPreference, stockMood: p.projectStylePack?.stockMood ?? null },

    latestFile,
    changes,
    puttingPicturesIn,
    thenMakeFile: editor.thenMakeFile,
    setThenMakeFile: actions.setThenMakeFile,
    afterPicturesAreIn: actions.afterPicturesAreIn,
    exportNow: actions.exportNow,
  };
  if (!detailed) return session;
  return {
    ...session, project: p, editor, change: actions.changed, takeBack: actions.takeBack, gone: actions.gone, pictureWaits: actions.pictureWaits, conflict,
    aiPictureReason: job.sceneRerollCapability?.message ?? null,
    structureOff: draft.structureOff, voiceAvailable: serverSays?.voiceAvailable ?? null,
  };
}
