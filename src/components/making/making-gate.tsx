"use client";

import { useRouter } from "next/navigation";
import { lazy, Suspense, useEffect } from "react";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { onLeaving } from "@/lib/leaving";
import { useStudioLook, useStudioLookSettled } from "@/lib/use-studio-look";
import { editorHref } from "./editor-href";

/** Loaded for the new look only: the old look downloads none of its code or pictures. */
const MakingPage = lazy(() => import("./making-page"));

/** A person on the old look waits where they always did: in the editor, with the project of this clip. */
function ToEditor({ jobId }: { jobId: string }) {
  const router = useRouter();
  useEffect(() => {
    const leaving = new AbortController();
    const forget = onLeaving(() => leaving.abort());
    void authenticatedFetch(`/api/videos/jobs/${encodeURIComponent(jobId)}`, { signal: leaving.signal })
      .then((response) => response.ok ? response.json() : null)
      .catch(() => null)
      .then((job: { projectId?: string | null } | null) => {
        if (!leaving.signal.aborted) router.replace(editorHref(job?.projectId));
      });
    return () => {
      forget();
      leaving.abort();
    };
  }, [jobId, router]);
  return null;
}

export function MakingGate({ jobId }: { jobId: string }) {
  const look = useStudioLook();
  const settled = useStudioLookSettled();
  // Not known yet: nothing at all, so nothing has to go away again.
  if (!settled) return null;
  if (look !== "poster") return <ToEditor jobId={jobId} />;
  // Another clip (a retry) is another page: nothing of the last one stays.
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><MakingPage key={jobId} jobId={jobId} /></Suspense>;
}
