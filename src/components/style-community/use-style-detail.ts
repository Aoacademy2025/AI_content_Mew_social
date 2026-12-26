"use client";

/** What the page of one style does: use it, put it into a project, save it. Both looks draw from it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { getTelemetrySessionId } from "@/lib/client-telemetry";
import type { PublicStyleCommunityDetail, PublicStyleCommunityViewerInfo } from "@/lib/style-community-contract";
import { examplesFor } from "@/lib/style-showcase";
import type { StudioLook } from "@/lib/studio-look";
import { useLookTurn } from "./look-turn";

type ExistingProjectChoice = {
  id: string;
  title: string;
  status: string;
};

export function useStyleDetail({
  item,
  viewer,
  autoApply,
  initialExample,
  look = "classic",
}: {
  item: PublicStyleCommunityDetail;
  viewer: PublicStyleCommunityViewerInfo;
  autoApply: boolean;
  initialExample?: string;
  look?: StudioLook;
}) {
  const router = useRouter();
  const examples = examplesFor(item.slug, item.version);
  const [selected, setSelected] = useState(initialExample);
  const example = examples.find((e) => e.id === selected);
  const [useBrandColorsOverride, setUseBrandColorsOverride] = useState(false);
  const canApply = Boolean(item.access?.canApply);
  const isClipStyle = item.kind === "clip_style";
  const applyOnLogin = autoApply && viewer.authenticated && canApply && isClipStyle;
  const [applying, setApplying] = useState(applyOnLogin);
  const [lockedOpen, setLockedOpen] = useState(autoApply && viewer.authenticated && !canApply);
  const [bookmarked, setBookmarked] = useState(Boolean(item.bookmarked));
  const [bookmarkBusy, setBookmarkBusy] = useState(false);

  const [existingProjects, setExistingProjects] = useState<ExistingProjectChoice[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(viewer.authenticated && !isClipStyle && canApply);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [targetWindowIndex, setTargetWindowIndex] = useState<number>(0);

  const turn = useLookTurn(look);
  const autoAppliedRef = useRef(false);

  const isMotionBrollInsert =
    item.recipe.kind === "motion_insert" && item.recipe.insertKind === "motion_broll";

  type ApplyOptions = { projectId?: string | null; windowIndex?: number };
  const submitApply = useCallback(
    async (opts?: ApplyOptions) => {
      try {
        const res = await fetch("/api/style-community/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug: item.slug,
            telemetrySession: getTelemetrySessionId(),
            projectId: opts?.projectId ?? null,
            ...(opts?.projectId && isMotionBrollInsert ? { targetWindowIndex: opts.windowIndex ?? 0 } : {}),
            ...(isClipStyle ? { useBrandColorsOverride } : {}),
            ...(isClipStyle && !opts?.projectId && look === "poster" ? { target: "create" } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401 && data?.loginUrl) {
          router.push(data.loginUrl);
          return;
        }
        if (res.status === 403) {
          setLockedOpen(true);
          return;
        }
        if (!res.ok || !data?.redirectUrl) {
          toast.error(data?.message || "ไม่สามารถนำสไตล์ไปใช้งานได้");
          return;
        }
        toast.success(`กำลังเปิด "${item.thaiTitle}"`);
        router.push(data.redirectUrl);
      } catch {
        toast.error("เชื่อมต่อระบบไม่สำเร็จ กรุณาลองใหม่");
      } finally {
        setApplying(false);
      }
    },
    [
      isClipStyle,
      look,
      isMotionBrollInsert,
      item.slug,
      item.thaiTitle,
      router,
      useBrandColorsOverride,
      setLockedOpen,
      setApplying,
    ],
  );

  function executeApply(opts?: ApplyOptions) {
    if (!viewer.authenticated || !canApply || applying) return;
    setApplying(true);
    return submitApply(opts);
  }

  // Login lands on a fresh detail page. Do not submit twice in Strict Mode.
  useEffect(() => {
    if (!turn || !applyOnLogin || autoAppliedRef.current) return;
    autoAppliedRef.current = true;
    void submitApply();
  }, [applyOnLogin, submitApply, turn]);

  // Load recent non-archived projects when viewing an insert while signed in.
  useEffect(() => {
    if (!turn || !viewer.authenticated || isClipStyle || !canApply) return;
    let cancelled = false;
    fetch("/api/editor-projects", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data?.projects) ? data.projects : [];
        const usable = list
          .filter(
            (proj: { id?: unknown; status?: unknown }) =>
              typeof proj.id === "string" && proj.status !== "archived",
          )
          .slice(0, 8)
          .map((proj: { id: string; title?: string; status?: string }) => ({
            id: proj.id,
            title: proj.title || "New Project",
            status: proj.status || "draft",
          }));
        setExistingProjects(usable);
        if (usable[0]?.id) setSelectedProjectId(usable[0].id);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setProjectsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canApply, isClipStyle, turn, viewer.authenticated]);

  const palette = item.recipe.kind === "clip_style" ? item.recipe.palette : [];

  const handleToggleBookmark = async () => {
    if (!viewer.authenticated) {
      router.push(`/login?redirect_url=${encodeURIComponent(`/styles/${item.slug}`)}`);
      return;
    }
    if (bookmarkBusy) return;
    setBookmarkBusy(true);
    try {
      const res = await fetch("/api/style-community/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug: item.slug, bookmarked: !bookmarked }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || "ไม่สามารถบันทึกสไตล์ได้");
        return;
      }
      const nextState = Boolean(data.bookmarked);
      setBookmarked(nextState);
      toast.success(nextState ? "บันทึกลงสไตล์ที่เซฟไว้แล้ว" : "นำออกจากสไตล์ที่เซฟไว้แล้ว");
    } catch {
      toast.error("เชื่อมต่อระบบไม่สำเร็จ");
    } finally {
      setBookmarkBusy(false);
    }
  };

  function copySampleScript() {
    void navigator.clipboard
      ?.writeText(item.starterScriptBlueprint?.sampleScript ?? "")
      .then(() => toast.success("คัดลอกโครงบทตัวอย่างแล้ว"))
      .catch(() => {});
  }

  return {
    examples,
    example,
    selected,
    setSelected,
    useBrandColorsOverride,
    setUseBrandColorsOverride,
    canApply,
    isClipStyle,
    applying,
    lockedOpen,
    setLockedOpen,
    bookmarked,
    bookmarkBusy,
    existingProjects,
    projectsLoading,
    selectedProjectId,
    setSelectedProjectId,
    targetWindowIndex,
    setTargetWindowIndex,
    isMotionBrollInsert,
    executeApply,
    palette,
    handleToggleBookmark,
    copySampleScript,
  };
}
