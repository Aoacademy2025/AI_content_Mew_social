"use client";

/**
 * Who gets which page for the address of a clip (redesign step 4): `/clip/<projectId>`, its edit page, and the
 * editor's `/video-editor?projectId=`. See docs/ops/studio-new-look.md. The old look keeps the editor.
 */
import { useRouter } from "next/navigation";
import { lazy, Suspense, use, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { editorHref } from "@/components/making/editor-href";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { onLeaving } from "@/lib/leaving";
import { markProjectOpened, rememberClipOpened } from "@/lib/opened-clips";
import { currentStudioLook, useStudioLook, useStudioLookSettled } from "@/lib/use-studio-look";
import { clipEditHref, clipHref } from "./clip-href";

// Loaded for the new look only: the old look downloads none of their code or styles.
const FinishedClip = lazy(() => import("./finished-clip").then((page) => ({ default: page.FinishedClip })));
const EditClip = lazy(() => import("./edit-clip").then((page) => ({ default: page.EditClip })));

/** The editor waits no longer than this for an answer about the clip. */
const SLOW_MS = 3_000;

/** What a project is, for its addresses. "clip": its base job is done, whatever became of the files. */
type ClipPlace =
  | { at: "clip"; jobId: string; agentChanges: boolean }
  | { at: "making"; jobId: string }
  | { at: "editor" }
  | { at: "not_found" }
  | { at: "unreadable" };

async function answer<T>(address: string, signal: AbortSignal): Promise<T> {
  const response = await authenticatedFetch(address, { cache: "no-store", signal });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}

/** Two reads and no write. */
async function readClip(projectId: string, signal: AbortSignal): Promise<ClipPlace> {
  try {
    const { project } = await answer<{ project: { activeJobId: string | null; pendingEdit: { draft: { webOnly?: boolean } } | null } | null }>(
      `/api/editor-projects/${encodeURIComponent(projectId)}`, signal,
    ).catch((error: Error) => {
      if (error.message === "404") return { project: null };
      throw error;
    });
    if (!project) return { at: "not_found" };
    const jobId = project.activeJobId;
    if (!jobId) return { at: "editor" };
    const job = await answer<{ type: string; status: string }>(`/api/videos/jobs/${encodeURIComponent(jobId)}`, signal);
    // A draft of the web's own is not an AI agent waiting for the person.
    if (job.status === "done") return { at: "clip", jobId, agentChanges: project.pendingEdit ? !project.pendingEdit.draft.webOnly : false };
    return job.type === "create" && job.status !== "canceled" ? { at: "making", jobId } : { at: "editor" };
  } catch {
    return { at: "unreadable" };
  }
}

// ── The editor's address ───────────────────────────────────────────────────

/** Which project this address of the editor asks about. Null: the editor, as it is. */
function gatedProject(search: string): string | null {
  const query = new URLSearchParams(search);
  return query.get("detail") === "1" ? null : query.get("projectId") || null;
}

/** Where a person is led instead of the editor, or null: the editor. An answer that is slow or missing is the editor. */
function ledAway(projectId: string): Promise<string | null> {
  const slow = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => { slow.abort(); resolve(null); }, SLOW_MS);
  });
  const asked = readClip(projectId, slow.signal).then((clip) =>
    clip.at !== "clip" ? null : clip.agentChanges ? clipEditHref(projectId) : clipHref(projectId));
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

/** One question per address while the server's HTML is taken over: React tries again and finds the same one. */
const arrivals = new Map<string, Promise<void>>();

function arrival(search: string): Promise<void> | null {
  const projectId = gatedProject(search);
  if (!projectId) return null;
  let asked = arrivals.get(search);
  if (!asked) {
    asked = ledAway(projectId).then((to) => {
      if (!to) return;
      window.location.replace(to);
      // Never answered: the editor of this document is never mounted, it is on its way out.
      return new Promise<void>(() => {});
    });
    arrivals.set(search, asked);
  }
  return asked;
}

type Editors = {
  editor: ReactNode;
  /** For `detail=1` in the new look, where a person comes from a clip's page and goes back to it. */
  detailed?: ReactNode;
};

/** The editor, with whatever held it back taken away. */
function Shown({ editor, detailed }: Editors) {
  // The address is the new one by now. Decided once: the editor may change its address later.
  const [isDetailed] = useState(() => new URLSearchParams(window.location.search).get("detail") === "1");
  useEffect(() => {
    arrivals.clear();
    document.documentElement.removeAttribute("data-editor-held");
  }, []);
  return isDetailed && detailed !== undefined ? <div className="contents" data-clip-detail="">{detailed}</div> : editor;
}

/**
 * A new page load. The server has drawn the editor, so nothing else may be drawn over its HTML: React waits with
 * that HTML, mounting and writing nothing, until it is known that the editor is the page.
 */
function Arriving(editors: Editors) {
  const [asked] = useState(() => arrival(window.location.search));
  if (asked) use(asked);
  return <Shown {...editors} />;
}

/** A change of page inside the app. */
function Coming(editors: Editors) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Next writes the new address before the layout effects run, and nothing is painted yet.
  useLayoutEffect(() => {
    const projectId = gatedProject(window.location.search);
    if (!projectId) {
      // At once, before anything is painted: the address is not the new one yet while this component renders.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOpen(true);
      return;
    }
    const leaving = new AbortController();
    const forget = onLeaving(() => leaving.abort());
    void ledAway(projectId).then((to) => {
      if (leaving.signal.aborted) return;
      if (to) router.replace(to);
      else setOpen(true);
    });
    return () => {
      forget();
      leaving.abort();
    };
  }, [router]);
  return open ? <Shown {...editors} /> : null;
}

const never = () => () => {};
/** True while the browser takes over the server's HTML. */
const useHydrating = () => useSyncExternalStore(never, () => false, () => true);

/** `/video-editor`. Its server HTML and, in the old look, its first commit are the editor, as before. */
export function EditorGate({ editor, detailed }: Editors) {
  const hydrating = useHydrating();
  // Decided once: a look that changes later never takes a mounted editor away.
  const [first] = useState(() => ({ newLook: currentStudioLook() === "poster", hydrating }));
  if (!first.newLook) return editor;
  return first.hydrating ? <Arriving editor={editor} detailed={detailed} /> : <Coming editor={editor} detailed={detailed} />;
}

// ── The clip's own addresses ───────────────────────────────────────────────

function ToEditor({ projectId }: { projectId: string }) {
  const router = useRouter();
  useEffect(() => { router.replace(editorHref(projectId)); }, [projectId, router]);
  return null;
}

type ClipPageName = "finished" | "edit";
/** What a page of a clip is told. It opens the clip itself when `place` is "clip", and says the other three. */
export type GatedClipProps = {
  projectId: string;
  /** `loading`: still asked for, or on the way to another page. */
  place: "loading" | "clip" | "not_found" | "load_failed";
  onAskAgain: () => void;
};

function ClipRoute({ projectId, page }: { projectId: string; page: ClipPageName }) {
  const router = useRouter();
  const [asked, setAsked] = useState<{ turn: number; place: GatedClipProps["place"] }>({ turn: 0, place: "loading" });
  const { turn, place } = asked;
  useEffect(() => {
    const leaving = new AbortController();
    const forget = onLeaving(() => leaving.abort());
    void readClip(projectId, leaving.signal).then((clip) => {
      if (leaving.signal.aborted) return;
      if (clip.at === "making") router.replace(`/making/${encodeURIComponent(clip.jobId)}`);
      else if (clip.at === "editor") router.replace(editorHref(projectId));
      else {
        if (clip.at === "clip") {
          rememberClipOpened(clip.jobId);
          markProjectOpened(projectId);
        }
        // Unreadable: the page stays and says so itself.
        setAsked({ turn, place: clip.at === "unreadable" ? "load_failed" : clip.at });
      }
    });
    return () => {
      forget();
      leaving.abort();
    };
  }, [projectId, router, turn]);
  const given: GatedClipProps = { projectId, place, onAskAgain: () => setAsked({ turn: turn + 1, place: "loading" }) };
  return (
    <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}>
      {/* The edit page opens the clip at once, beside the question above. What it cannot open, the clip's page says. */}
      {page === "edit" ? <EditClip projectId={projectId} /> : <FinishedClip {...given} />}
    </Suspense>
  );
}

export function ClipGate({ projectId, page }: { projectId: string; page: ClipPageName }) {
  const look = useStudioLook();
  const settled = useStudioLookSettled();
  // Not known yet: nothing at all, so nothing has to go away again.
  if (!settled) return null;
  if (look !== "poster") return <ToEditor projectId={projectId} />;
  return <ClipRoute key={`${page} ${projectId}`} projectId={projectId} page={page} />;
}
