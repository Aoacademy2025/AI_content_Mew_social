/**
 * The page of the detailed editor on the real session, routes, worker and draft of `clip-studio-server.ts`, for the
 * checks of its model (`verify-timeline-model.mts`, `verify-timeline-session.mts`). The parts of the page are not in it:
 * a probe stands in their places and hands the model to the check, so what is pressed there is what a part would press.
 * With `whole` they are all there, and the check presses what a person presses (`verify-timeline-inventory.mts`,
 * `verify-timeline-flow.mts`).
 *
 * CLIP_ONLY=<words>: see `clip-browser-harness.mts`. CLIP_PATIENCE=<ms>: a check that cannot pass says so sooner.
 */
import assert from "node:assert/strict";
import type { Dialog, Page } from "puppeteer";
import { PATIENCE_MS, land, openHarness, type Answerer, type OpenClip } from "./clip-browser-harness.mts";
import { openStudio, type StudioClip, type StudioClipOptions } from "./clip-studio-server.ts";
import type { DetailedClipSession } from "../src/app/(dashboard)/video-editor/_v2/clip-session-types.ts";
import type { PostPhaseEditor } from "../src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor.ts";
import type { useProjectMenu } from "../src/app/(dashboard)/video-editor/_v2/use-project-menu.ts";
import type { useV2Project } from "../src/app/(dashboard)/video-editor/_v2/useV2Project.ts";
import type { TimelineEditorModel, TimelineRowId } from "../src/app/(dashboard)/video-editor/_v2/timeline/types.ts";

declare global {
  interface Window {
    __go: (href: string) => void;
    model: TimelineEditorModel;
    clip: DetailedClipSession;
    /** The old editor at `/old-editor`: what its panels press. */
    old: {
      editor: PostPhaseEditor; saving: string; project: Record<string, unknown>;
      whole: ReturnType<typeof useV2Project>; menu: ReturnType<typeof useProjectMenu>; openMenu: () => void;
    };
    /** Every model the page has drawn, and where it went. */
    models: Set<TimelineEditorModel>;
    gone: string[];
    left: unknown[];
    jumps: number[];
  }
}

export const LINES = ["แมวขี้เกียจ นอนทั้งวัน", "หมาขยัน เฝ้าบ้าน", "กาแฟแก้วแรก ตอนเช้า", "ฝนตก รถติด", "กลับถึงบ้าน แล้วนอน", "พรุ่งนี้ เจอกันใหม่"];
export const CLIP: StudioClipOptions = { lines: LINES, durationMs: 18_000 };

const view = String.raw`
import { useEffect, useState } from "react";
import { Toaster } from "sonner";
import { usePathname, useSearchParams } from "next/navigation";
import { PARTS, TimelineEditorPage } from "./src/app/(dashboard)/video-editor/_v2/timeline/TimelineEditorPage";
import { ClipStage } from "./src/app/(dashboard)/video-editor/_v2/timeline/ClipStage";
import { useClipSession } from "./src/app/(dashboard)/video-editor/_v2/use-clip-session";
import { usePostPhaseEditor } from "./src/app/(dashboard)/video-editor/_v2/usePostPhaseEditor";
import { AvatarAdjustOverlay } from "./src/app/(dashboard)/video-editor/_v2/AvatarAdjustOverlay";
import { BrollWindowInspector } from "./src/app/(dashboard)/video-editor/_v2/BrollWindowInspector";
import { OpeningReview } from "./src/app/(dashboard)/video-editor/_v2/OpeningReview";
import { EditorProjectRecoveryDialog } from "./src/app/(dashboard)/video-editor/_v2/EditorProjectRecoveryDialog";
import { useProjectMenu } from "./src/app/(dashboard)/video-editor/_v2/use-project-menu";
import { SaveProjectLookPrompt } from "./src/app/(dashboard)/video-editor/_v2/SaveProjectLookPrompt";
import { ClipGate } from "./src/components/clip/clip-gate";

// The long waits of a page (asking how far a job is, saving once more) are eight times shorter here. Not how long one tab
// gives another to save (COPY_SETTLES_MS), or the opening preview's 12 s
// watchdog. A save and three seconds of actual video still take real time.
for (const name of ["setTimeout", "setInterval"]) {
  const real = window[name].bind(window);
  window[name] = (run, ms, ...given) => real(run, ms >= 2000 && ms <= 30000 && ms !== 2500 && ms !== 12000 ? ms / 8 : ms, ...given);
}
window.models = new Set();
window.gone = [];
window.left = [];
window.jumps = [];
const Probe = ({ model }) => {
  window.model = model;
  window.models.add(model);
  return <p data-model={model.save.state}>{model.name}</p>;
};
const Film = ({ session }) => {
  const { player } = window.clip = session;
  return <video ref={player.videoRef} src={player.previewVideoUrl || undefined} muted playsInline preload="auto"
    onTimeUpdate={(event) => player.setTimeMs(event.currentTarget.currentTime * 1000)}
    onPlay={() => player.setPlaying(true)} onPause={() => player.setPlaying(false)} onEnded={() => player.setPlaying(false)}
    onSeeking={(event) => window.jumps.push(event.currentTarget.currentTime)} onError={player.onVideoError} />;
};
/** "film=desktop" and "film=phone" in the address: the film as the page has it there, not the plain one. */
const FILMS = { desktop: false, phone: true };
const Stage = (given) => {
  const [film] = useState(() => new URLSearchParams(location.search).get("film"));
  window.clip = given.session;
  return film && film in FILMS
    ? <div style={{ width: 270, height: 480 }}><ClipStage {...given} phone={FILMS[film]} /></div>
    : <Film session={given.session} />;
};
const Nothing = () => null;
const real = { ...PARTS };
/** The part itself, seen by the check as well. */
const seen = (Part) => (given) => {
  window.model = given.model;
  if (given.session) window.clip = given.session;
  return <Part {...given} />;
};
if (WHOLE) Object.assign(PARTS, { TopBar: seen(real.TopBar), ClipStage: seen(real.ClipStage), Notices: seen(real.Notices), PhoneEditor: seen(real.PhoneEditor) });
else {
  for (const name of Object.keys(PARTS)) if (!["panels", "ExportBox"].includes(name)) PARTS[name] = Nothing;
  for (const tab of Object.keys(PARTS.panels)) PARTS.panels[tab] = Nothing;
  Object.assign(PARTS, { TopBar: Probe, ClipStage: Stage, Notices: ({ model }) => { window.model = model; return <i data-notices={model.conflict ? "conflict" : ""} />; } });
}

/** The session as the clip pages open it. */
const ClipPage = ({ projectId }) => {
  const session = useClipSession({ projectId, forClip: true, savePictures: true });
  return <div data-clip-page="clip"><Film session={session} /></div>;
};

/** The old editor as a person gets it who comes from a clip page and has no new one ("detail=1" of page.tsx), without its
 *  panels but for those that ask the server themselves: the pictures of a window, the place of the presenter, the brand. */
const OldFilm = ({ given, job, clipJob, saving, project }) => {
  const editor = usePostPhaseEditor(job, "", { ...given, onExportJob: clipJob.submitExport, onAdoptJob: clipJob.adoptJob, onNewProject() {}, surface: "desktop", brollEditAvailable: true });
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useProjectMenu({ activeProjectId: given.projectId, open: menuOpen });
  window.old = { editor, saving, project: given, whole: project, menu, openMenu: () => setMenuOpen(true) };
  const { preview } = editor;
  return <>
    <video ref={editor.videoRef} src={editor.previewVideoUrl || undefined} muted playsInline preload="auto"
      onTimeUpdate={(event) => editor.setTimeMs(event.currentTarget.currentTime * 1000)} onPlay={() => editor.setPlaying(true)} onPause={() => editor.setPlaying(false)} />
    <SaveProjectLookPrompt projectId={given.projectId} videoJobId={job.jobId} brandLibraryAllowed={given.brandLibraryAllowed} />
    <div data-old-pictures><BrollWindowInspector ed={editor} videoJobId={job.jobId} fullBrollEditEnabled sceneRerollEnabled /></div>
    <div data-old-opening><OpeningReview ed={editor} /></div>
    {editor.adjustingAvatar && <div data-old-presenter style={{ position: "relative", width: 270, height: 480 }}><AvatarAdjustOverlay
      avatarId={preview.avatarModel} avatarMode={preview.avatarMode} introSecs={preview.avatarIntroSecs ?? 5} tailSecs={preview.avatarTailSecs ?? 5}
      avatarVideoUrl={preview.avatarVideoUrl} tailAvatarUrl={preview.tailAvatarUrl ?? null} bgVideoUrl={editor.compositeBaseUrl}
      logoOverlay={editor.logoOverlay} logoAsset={editor.logo.asset} logoVisible={editor.layerVisibility.logo} jobId={job.jobId}
      onClose={() => editor.setAdjustingAvatar(false)}
      onDone={(url) => { editor.setBaseUrl(url); editor.setAdjustingAvatar(false); }} /></div>}
  </>;
};
const OldEditor = () => {
  const [savePictures] = useState(() => new URLSearchParams(location.search).get("savePictures") !== "0");
  const { project, clipJob, draft, postPhaseProjectProps } = useClipSession(savePictures ? { savePictures: true } : undefined);
  const { job } = clipJob;
  return <div data-clip-page="old"><Toaster />
    <EditorProjectRecoveryDialog recovery={project.recovery} onRetryLoad={project.retryProjectBootstrap} onRetryConflictRefresh={project.retryConflictServerRefresh}
      onChooseLocal={project.chooseLocalProjectDraft} onChooseServer={project.chooseServerProjectDraft} />
    {job.phase === "done" && job.output?.preview ? <OldFilm given={postPhaseProjectProps} job={job} clipJob={clipJob} saving={draft.subtitleSaveStatus} project={project} /> : <i data-old={job.phase} />}</div>;
};

const onLeave = (leaving) => { window.left.push(leaving); };
const View = () => {
  const projectId = useSearchParams().get("projectId");
  const path = usePathname();
  if (path === "/clip-page") return <ClipPage key={projectId} projectId={projectId} />;
  if (path === "/old-editor") return <OldEditor key={projectId} />;
  // A clip's own page, as a person sees it.
  const [, own, edit] = /^\/clip\/(?!sample-clip$)([^/]+)(\/edit)?$/.exec(path) ?? [];
  if (own) return <ClipGate key={edit} projectId={own} page={edit ? "edit" : "finished"} />;
  if (path !== "/video-editor" || !projectId || projectId === "sample-clip") return <main data-clip-page="away">another page</main>;
  return <div data-clip-page="detailed" className="flex min-h-0 flex-1 flex-col"><Toaster /><TimelineEditorPage key={projectId} projectId={projectId} onLeave={onLeave} /></div>;
};`;
const stubs = {
  "@/components/subtitle-fonts": "export const SubtitleFonts = () => null;",
  "next/navigation": `import { useSyncExternalStore } from "react";
const listeners = new Set(); const tell = () => listeners.forEach((listener) => listener());
const listen = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
const read = (of) => useSyncExternalStore(listen, of, of);
window.__go = (href) => { history.pushState(null, "", href); tell(); };
export const usePathname = () => read(() => location.pathname);
export const useSearchParams = () => new URLSearchParams(read(() => location.search));
const router = { push: (href) => { window.gone.push(href); window.__go(href); }, replace: (href) => { history.replaceState(null, "", href); tell(); }, prefetch() {} };
export const useRouter = () => router;`,
};

export type Visit = OpenClip & { again: () => Promise<void> };
const timeout = Number(process.env.CLIP_PATIENCE) || PATIENCE_MS;

/** `charges`: see `openStudio`. `whole`: the page as a person gets it, with every part. */
export async function openTimelineStudio({ whole = false, ...options }: { charges?: boolean; whole?: boolean } = {}) {
  const opening = openHarness({ frame: true, view: `const WHOLE = ${whole};\n${view}`, stubs });
  const studio = await openStudio(opening, options);
  const harness = await opening;

  const until = <Given,>(page: Page, what: (given: Given) => boolean, given?: Given) =>
    page.waitForFunction(what as (...all: unknown[]) => boolean, { timeout }, given);
  const addressOf = (clip: StudioClip) => `/video-editor?projectId=${clip.id}&detail=1`;
  const ready = async (page: Page) => {
    await until(page, () => window.clip?.status === "ready" && (window.clip.player.videoRef.current?.readyState ?? 0) > 0).catch(async (error: Error) => {
      throw new Error(`${error.message}: ${await page.evaluate(() => `${window.clip?.status} ${document.body.innerText.slice(0, 1_500)}`)}`);
    });
    await land(page);
  };
  async function visit(clip: StudioClip, { answer, open = true, film, ...options }: { answer?: Answerer; netErrors?: boolean; open?: boolean; film?: "desktop" | "phone"; beside?: Page; size?: readonly [number, number]; moving?: boolean } = {}): Promise<Visit> {
    const opened = await harness.open("ready", { answer: answer ?? clip.answer, size: [1440, 900], ...options });
    const { page } = opened;
    await studio.serveMedia(page);
    await page.evaluate((to) => window.__go(to), `${addressOf(clip)}${film ? `&film=${film}` : ""}`);
    if (open) await ready(page);
    const again = async () => {
      let asked = false;
      const answer = (dialog: Dialog) => { asked = true; dialog.accept().catch(() => {}); };
      page.on("dialog", answer);
      await page.reload();
      page.off("dialog", answer);
      assert.equal(asked, false, "the page asked before it was left: something was not saved yet");
      await ready(page);
    };
    return { ...opened, again };
  }
  const saved = async (page: Page) => {
    await land(page);
    await until(page, () => window.model.save.state === "saved");
    await land(page);
  };
  /** What a person sees of the clip, without anything that is only on this page. */
  const seen = (page: Page) => page.evaluate(() => {
    const { words, picture, subtitle, headline, logo, music, rows, transport } = window.model;
    const { player } = window.clip;
    return JSON.parse(JSON.stringify({
      captions: words.captions, overrides: words.overrides, look: subtitle.look, cardLen: subtitle.cardLen,
      windows: picture.windows.map(({ startMs, endMs, picture: shown, enabled, edit }) => ({ startMs, endMs, src: shown?.src ?? null, enabled, waits: edit ?? null })),
      ends: picture.transitionDefault.value, tail: picture.tailHoldMs, lasts: transport.durationMs,
      headline: headline.value, logo: logo.value, music: music.value, isOn: music.isOn, layers: player.layerVisibility,
      // A song that went quiet keeps its card, to be brought back. That is no part of the clip.
      rows: Object.fromEntries(Object.entries(rows).map(([name, row]) => [name, row && (name !== "music" || music.isOn) && { cards: row.cards.length, on: row.shown?.on ?? null }])),
    })) as {
      captions: { text: string; startMs: number; endMs: number }[]; overrides: Record<string, unknown>; look: Record<string, unknown>; cardLen: string;
      windows: { startMs: number; endMs: number; src: string | null; enabled: boolean; waits: Record<string, unknown> | null }[]; ends: string; tail: number; lasts: number;
      headline: Record<string, unknown>; logo: Record<string, unknown> | null; music: Record<string, unknown>; isOn: boolean; layers: Record<string, boolean>;
      rows: Record<string, { cards: number; on: boolean | null } | null | false>;
    };
  });
  /** The clip in a second browser: only what the server gives. */
  async function elsewhere<Found>(clip: StudioClip, read: (page: Page) => Promise<Found>): Promise<Found> {
    const second = await visit(clip);
    const found = await read(second.page);
    await second.close();
    return found;
  }
  /** Does something with the model, and waits until it is drawn. */
  async function act<Given, Answer>(page: Page, run: (model: TimelineEditorModel, given: Given) => Answer, given?: Given): Promise<Awaited<Answer>> {
    const answer = await page.evaluate(`(async () => (${run.toString()})(window.model, ${JSON.stringify(given) ?? "undefined"}))()`) as Awaited<Answer>;
    await land(page);
    return answer;
  }
  const undo = (page: Page) => act(page, ({ history }) => { history.undo.run(); });
  const redo = (page: Page) => act(page, ({ history }) => { history.redo.run(); });
  async function steps(page: Page, which: "undo" | "redo") {
    let count = 0;
    for (; await act(page, ({ history }, to) => history[to].available, which) && count < 60; count += 1) await (which === "undo" ? undo : redo)(page);
    return count;
  }
  const texts = (page: Page) => page.evaluate(() => window.model.words.captions.map(({ text }) => text));
  const said = (page: Page) => page.evaluate(() => window.model.said?.words ?? null);
  const ids = (page: Page, row: TimelineRowId = "captions") => page.evaluate((name) => window.model.rows[name]!.cards.map(({ id }) => id), row);
  const noticeIds = (page: Page) => page.evaluate(() => window.model.notices.map(({ id }) => id));
  const choose = (page: Page, row: TimelineRowId, place: number) => act(page, (model, [name, at]) => { model.select({ row: name, id: model.rows[name]!.cards[at]!.id }); }, [row, place] as const);
  const command = (page: Page, id: string) => act(page, ({ chosen }, wanted) => {
    const found = chosen!.commands.find((one) => one.id === wanted)!;
    if (found.available) found.run();
    return found.reason;
  }, id);
  const writes = ({ requests }: OpenClip) => requests.filter(({ method }) => method !== "GET").map(({ method, path }) => `${method} ${path}`);

  return { studio, harness, check: harness.check, until, addressOf, ready, visit, saved, seen, elsewhere, act, undo, redo, steps, texts, said, ids, noticeIds, choose, command, writes };
}
