"use client";

/**
 * Which detailed editor a person gets (`STUDIO_NEW_EDITOR`): the old shell, which is `children`, or the new page. It
 * stands between `EditorGate` and the shell. Never both: two sessions over one project would write over each other.
 *
 * - An address with `detail=1` and a clip that is done opens the new page at once. The shell is not mounted before it.
 * - Everything else is the shell: steps 1 and 2, waiting, failed, expired. When its clip is done it hands it over.
 * - The page gives the shell back when no clip is left to edit, and to make the clip again.
 *
 * Who has the old look, or the switch closed for them, gets `children` as they are, from the first commit on.
 */
import {
  lazy, Suspense, use, useEffect, useRef, useState, useSyncExternalStore,
  type ComponentProps, type ReactElement,
} from "react";
import { readClip } from "@/components/clip/clip-gate";
import { detailEditorHref } from "@/components/clip/clip-href";
import { onLeaving } from "@/lib/leaving";
import { askNewEditor, newEditorKnown } from "@/lib/use-studio-look";
import type { EditorV2Shell } from "../EditorV2Shell";
import type { TimelineLeaving } from "./types";

type Shell = ReactElement<ComponentProps<typeof EditorV2Shell>, typeof EditorV2Shell>;

// Its code and styles are loaded only for who gets it.
const loadPage = () => import("./TimelineEditorPage");
const TimelineEditorPage = lazy(() => loadPage().then((page) => ({ default: page.TimelineEditorPage })));

/** Nobody waits longer than this for an answer. */
const SLOW_MS = 3_000;
const late = () => new Promise<null>((resolve) => { setTimeout(() => resolve(null), SLOW_MS); });

// ── The address ────────────────────────────────────────────────────────────

type Clip = { projectId: string; jobId: string };
type Arrived = {
  /** Does the person have the new editor? Null: not known yet, and it was not needed yet. */
  mayUse: boolean | null;
  /** The clip that the new page opens at once. */
  clip: Clip | null;
};

/** The project whose clip this address wants in the detailed editor. */
function detailedProject(search: string): string | null {
  const query = new URLSearchParams(search);
  return query.get("detail") === "1" ? query.get("projectId") || null : null;
}

async function arrive(projectId: string, signal: AbortSignal): Promise<Arrived> {
  const known = newEditorKnown();
  const answer = known ?? askNewEditor();
  const tooLate = late();
  const clip = await Promise.race([readClip(projectId, signal), tooLate]);
  // A slow or missing answer about the clip is the shell. It hands the clip over when it has found it itself.
  if (clip?.at !== "clip") return { mayUse: known, clip: null };
  // No answer about the person: the old editor for this visit.
  const mayUse = await Promise.race([answer, tooLate]) ?? false;
  return { mayUse, clip: mayUse ? { projectId, jobId: clip.jobId } : null };
}

/** One question per address while the server's HTML is taken over: React tries again and finds the same one. */
const arrivals = new Map<string, Promise<Arrived>>();

function arrival(search: string): Promise<Arrived> | null {
  const projectId = detailedProject(search);
  if (!projectId) return null;
  let asked = arrivals.get(search);
  if (!asked) {
    // The empty frame of the gate. The gate takes it away with the first commit.
    document.documentElement.setAttribute("data-editor-held", "");
    asked = arrive(projectId, new AbortController().signal);
    arrivals.set(search, asked);
  }
  return asked;
}

const notAsked = (): Arrived => ({ mayUse: newEditorKnown(), clip: null });

/** A new page load: React waits with the server's HTML, which is the shell, and mounts nothing. */
function Arriving({ children }: { children: Shell }) {
  const [asked] = useState(() => arrival(window.location.search));
  const [nothingAsked] = useState(notAsked);
  const arrived = asked ? use(asked) : nothingAsked;
  return <OneOfThem arrived={arrived}>{children}</OneOfThem>;
}

/** A change of page inside the app. The gate mounts it when the address is the new one. */
function Coming({ children }: { children: Shell }) {
  const [projectId] = useState(() => detailedProject(window.location.search));
  const [arrived, setArrived] = useState<Arrived | null>(() => projectId ? null : notAsked());
  useEffect(() => {
    if (!projectId) return;
    const leaving = new AbortController();
    const forget = onLeaving(() => leaving.abort());
    void arrive(projectId, leaving.signal).then((answer) => { if (!leaving.signal.aborted) setArrived(answer); });
    return () => {
      forget();
      leaving.abort();
    };
  }, [projectId]);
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
  // Decided once, at the latest when a clip is opened. The switch never takes an open editor away.
  const [mayUse, setMayUse] = useState(arrived.mayUse);
  const keepTitle = useTitleOfHiddenTab(shown.editor);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    arrivals.clear();
    return () => { here.current = false; };
  }, []);
  useEffect(() => {
    if (mayUse === null) void askNewEditor().then((answer) => { if (answer !== null) setMayUse((decided) => decided ?? answer); });
    // Loaded while the clip is still being made, so it opens at once.
    if (mayUse) void loadPage().catch(() => {});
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

  const open = async (projectId: string, jobId: string) => {
    const answer = mayUse ?? newEditorKnown() ?? await Promise.race([askNewEditor(), late()]) ?? false;
    if (!here.current) return;
    setMayUse((decided) => decided ?? answer);
    // The shell is told by `onClipReady` going away, and opens the clip itself.
    if (!answer) return;
    keepTitle();
    window.history.replaceState(null, "", detailEditorHref(projectId));
    setShown({ editor: "new", projectId, jobId });
  };
  const OldEditor = children.type;
  return (
    <OldEditor
      {...children.props} onClipReady={mayUse === false ? undefined : open} givenBackJobId={shown.givenBackJobId} startAt={shown.startAt}
    />
  );
}

const never = () => () => {};
/** True while the browser takes over the server's HTML. */
const useHydrating = () => useSyncExternalStore(never, () => false, () => true);

export function EditorEntry({ children }: { children: Shell }) {
  const hydrating = useHydrating();
  // Decided once, as in the gate. On the server it is always the shell.
  const [first] = useState(() => ({ old: newEditorKnown() === false, hydrating }));
  if (first.old) return children;
  return first.hydrating ? <Arriving>{children}</Arriving> : <Coming>{children}</Coming>;
}
