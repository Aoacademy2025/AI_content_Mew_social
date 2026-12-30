"use client";

/**
 * Which detailed editor a person gets (`STUDIO_NEW_EDITOR`): the old shell, which is `children`, or the new page. It
 * stands between `EditorGate` and the shell. Never both: two sessions over one project would write over each other.
 *
 * - An address with `detail=1` and a clip that is done opens the new page at once. The shell is not mounted before it.
 * - "?resume=" is led to the project of its video first.
 * - Everything else is the shell: steps 1 and 2, waiting, failed, expired. When its clip is done it hands it over.
 * - The page gives the shell back when no clip is left to edit, and to make the clip again.
 *
 * The new page opens only after the server has said yes to this person in this visit, within three seconds. What the
 * browser remembers of an earlier yes only loads its code ahead. A remembered no, or the old look, is `children` as they
 * are, from the first commit on.
 */
import {
  lazy, Suspense, use, useEffect, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ReactElement,
} from "react";
import { readClip } from "@/components/clip/clip-gate";
import { detailEditorHref } from "@/components/clip/clip-href";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { onLeaving } from "@/lib/leaving";
import { askNewEditor, currentStudioLook, newEditorKnown } from "@/lib/use-studio-look";
import type { EditorV2Shell } from "../EditorV2Shell";
import type { TimelineLeaving } from "./types";

type Shell = ReactElement<ComponentProps<typeof EditorV2Shell>, typeof EditorV2Shell>;

// Its code and styles are loaded only for who gets it.
const loadPage = () => import("./TimelineEditorPage");
const TimelineEditorPage = lazy(() => loadPage().then((page) => ({ default: page.TimelineEditorPage })));

/** Nobody waits longer than this for an answer. */
const SLOW_MS = 3_000;

// ── The visit ──────────────────────────────────────────────────────────────

type Clip = { projectId: string; jobId: string };

/** What an address asks of the detailed editor. Null: nothing, it is the shell's. */
type Wanted = { projectId: string } | { videoId: string };

function wanted(search: string): Wanted | null {
  const query = new URLSearchParams(search);
  const projectId = query.get("projectId");
  if (projectId) return query.get("detail") === "1" ? { projectId } : null;
  const videoId = query.get("resume");
  return videoId ? { videoId } : null;
}

/** "?resume=" names a video. The shell does not look at it: it opens the clip this browser remembers. */
async function projectOfVideo(videoId: string, signal: AbortSignal): Promise<string | null> {
  try {
    const response = await authenticatedFetch(`/api/videos/${encodeURIComponent(videoId)}`, { cache: "no-store", signal });
    const video = response.ok ? await response.json() as { projectId?: string | null } : null;
    return video?.projectId || null;
  } catch {
    return null;
  }
}

type Arrived = {
  /** The server has said, in this visit, that the person has the new editor. Null: it is still being asked. */
  mayUse: boolean | null;
  /** The clip that the new page opens at once. Null: the shell, which finds out itself what there is to show. */
  clip: Clip | null;
};

/**
 * One visit is one question about the person and one deadline for everything that is waited for. A no counts at once, a
 * yes after the deadline is a no, and what was still being read then ends. `goTo`: the address of the clip that
 * "?resume=" meant. `arrived` never rejects.
 */
function visit(asks: Wanted | null, goTo?: (address: string) => Promise<void> | void) {
  const over = new AbortController();
  const tooLate = new Promise<null>((resolve) => { over.signal.addEventListener("abort", () => resolve(null), { once: true }); });
  const timer = setTimeout(() => over.abort(), SLOW_MS);
  const end = () => {
    clearTimeout(timer);
    over.abort();
  };
  const inTime = <Answer,>(answer: Promise<Answer>) => Promise.race([answer, tooLate]);

  async function ask(): Promise<Arrived> {
    // Two questions beside each other, when the address says which clip it is.
    const reading = asks && "projectId" in asks ? readClip(asks.projectId, over.signal) : null;
    const mayUse = await inTime(askNewEditor()) === true;
    if (!mayUse || !asks) return { mayUse, clip: null };
    const projectId = "projectId" in asks ? asks.projectId : await inTime(projectOfVideo(asks.videoId, over.signal));
    // Nobody knows whose clip the shell opens then, so it is never handed over.
    if (!projectId) return { mayUse: false, clip: null };
    if (!reading) await goTo?.(detailEditorHref(projectId));
    const found = await inTime(reading ?? readClip(projectId, over.signal));
    return { mayUse, clip: found?.at === "clip" ? { projectId, jobId: found.jobId } : null };
  }
  return { arrived: ask().finally(end), end };
}

/**
 * One visit per page load, until it is on the screen. React asks again when it goes on with the server's HTML, and also
 * when it throws that HTML away and mounts everything anew, as it does for the shell with `detail=1`.
 */
const arrivals = new Map<string, Promise<Arrived>>();

function arrival(search: string): Promise<Arrived> | null {
  const asks = wanted(search);
  if (!asks) return null;
  let asked = arrivals.get(search);
  if (!asked) {
    // The empty frame of the gate, until the first commit. Who is not known here to have the new look sees the old
    // editor already, and most of them keep it.
    if (currentStudioLook() === "poster") document.documentElement.setAttribute("data-editor-held", "");
    asked = visit(asks, (address) => {
      window.location.replace(address);
      // Never answered: this document is on its way out.
      return new Promise(() => {});
    }).arrived;
    arrivals.set(search, asked);
  }
  return asked;
}

const NOT_ASKED: Arrived = { mayUse: null, clip: null };

/** A new page load: React waits with the server's HTML, which is the shell, and mounts nothing. */
function Arriving({ children }: { children: Shell }) {
  const [asked] = useState(() => arrival(window.location.search));
  return <OneOfThem arrived={asked ? use(asked) : NOT_ASKED}>{children}</OneOfThem>;
}

/** A change of page inside the app. The gate mounts it when the address is the new one. */
function Coming({ children }: { children: Shell }) {
  const [asks] = useState(() => wanted(window.location.search));
  const [arrived, setArrived] = useState<Arrived | null>(asks ? null : NOT_ASKED);
  useEffect(() => {
    if (!asks) return;
    let here = true;
    const asked = visit(asks, (address) => { if (here) window.history.replaceState(null, "", address); });
    void asked.arrived.then((answer) => { if (here) setArrived(answer); });
    const leave = () => {
      here = false;
      asked.end();
    };
    const forget = onLeaving(leave);
    return () => {
      forget();
      leave();
    };
  }, [asks]);
  return arrived && <OneOfThem arrived={arrived}>{children}</OneOfThem>;
}

// ── One of the two ─────────────────────────────────────────────────────────

type Shown =
  | ({ editor: "new" } & Clip)
  /** `givenBackJobId`: the job the new page could not go on with. The shell keeps that one for itself. */
  | { editor: "old"; givenBackJobId?: string | null; startAt?: "script" | "receipt" };

/**
 * The shell names a finished clip in the title of a tab that nobody looks at, and takes it back when it goes. The new
 * page has come by then, so the title stays until the person is here.
 */
function useTitleOfHiddenTab(editor: Shown["editor"]) {
  const title = useRef<string | null>(null);
  useEffect(() => {
    const ready = title.current;
    title.current = null;
    if (editor !== "new" || !ready || document.title === ready) return;
    const own = document.title;
    document.title = ready;
    const seen = () => {
      if (document.visibilityState !== "visible") return;
      if (document.title === ready) document.title = own;
      document.removeEventListener("visibilitychange", seen);
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      document.removeEventListener("visibilitychange", seen);
      if (document.title === ready) document.title = own;
    };
  }, [editor]);
  return () => { title.current = document.visibilityState === "hidden" ? document.title : null; };
}

function OneOfThem({ arrived, children }: { arrived: Arrived; children: Shell }) {
  const hydrating = useHydrating();
  const [shown, setShown] = useState<Shown>(() => arrived.clip ? { editor: "new", ...arrived.clip } : { editor: "old" });
  // Decided once, for the whole visit: the switch never takes an open editor away, and a later yes counts for the next one.
  const [mayUse, setMayUse] = useState(arrived.mayUse);
  const keepTitle = useTitleOfHiddenTab(shown.editor);
  useEffect(() => {
    arrivals.clear();
    // The gate does the same, but only for who is known here to have the new look.
    document.documentElement.removeAttribute("data-editor-held");
    // Loaded while the clip is still being made, or while the answer is on its way.
    if (newEditorKnown()) void loadPage().catch(() => {});
  }, []);
  useEffect(() => {
    if (mayUse !== null) return;
    const asked = visit(null);
    let here = true;
    void asked.arrived.then((answer) => { if (here) setMayUse(answer.mayUse); });
    return () => {
      here = false;
      asked.end();
    };
  }, [mayUse]);

  if (shown.editor === "new") {
    // The server has drawn the shell. Its HTML is left as it is, unread, and goes with the next render, before a paint.
    if (hydrating) return <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: "" }} />;
    const giveBack = (leaving: TimelineLeaving) => setShown({
      editor: "old",
      givenBackJobId: leaving.jobId ?? shown.jobId,
      startAt: leaving.why === "again" ? leaving.startAt : undefined,
    });
    return (
      <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}>
        <TimelineEditorPage key={shown.projectId} projectId={shown.projectId} onLeave={giveBack} />
      </Suspense>
    );
  }

  const open = (projectId: string, jobId: string) => {
    keepTitle();
    window.history.replaceState(null, "", detailEditorHref(projectId));
    setShown({ editor: "new", projectId, jobId });
  };
  const OldEditor = children.type;
  return (
    <OldEditor
      {...children.props} clipGoesTo={mayUse === null ? "unknown" : mayUse ? open : undefined} givenBackJobId={shown.givenBackJobId} startAt={shown.startAt}
    />
  );
}

const never = () => () => {};
/** True while the browser takes over the server's HTML. */
const useHydrating = () => useSyncExternalStore(never, () => false, () => true);

export function EditorEntry({ children }: { children: Shell }) {
  const hydrating = useHydrating();
  // Decided once, as in the gate. On the server it is always the shell. A remembered no asks nobody.
  const [first] = useState(() => ({
    old: newEditorKnown() === false,
    isLoad: hydrating || (typeof window !== "undefined" && arrivals.has(window.location.search)),
  }));
  if (first.old) return children;
  return first.isLoad ? <Arriving>{children}</Arriving> : <Coming>{children}</Coming>;
}
