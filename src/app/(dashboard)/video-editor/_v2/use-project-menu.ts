"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { customerApiErrorMessage } from "@/lib/customer-api-error";
import {
  fetchRecentProjectMenu,
  filterProjectMenuItems,
  projectDeleteBlocked,
  type ProjectMenuItem,
  type ProjectStatusFilter,
} from "./project-menu";

export type UseProjectMenuOptions = {
  activeProjectId: string | null;
  open: boolean;
  onError?: (message: string) => void;
  onSuccess?: (message: string) => void;
  /** Called when the currently open project was archived. Return false to abort navigation. */
  onArchiveActive?: (projectId: string, nextProject: ProjectMenuItem | undefined) => boolean | void;
};

/**
 * Shared project-list requests (load recent projects + archive/delete with race guard)
 * used by both `EditorV2Shell` and the detailed editor's `MoreMenu`.
 */
export function useProjectMenu({
  activeProjectId,
  open,
  onError,
  onSuccess,
  onArchiveActive,
}: UseProjectMenuOptions) {
  const [projects, setProjects] = useState<ProjectMenuItem[]>([]);
  const [projectTotal, setProjectTotal] = useState(0);
  const [projectsReloadRevision, setProjectsReloadRevision] = useState(0);
  const [prevOpen, setPrevOpen] = useState(open);
  const [openSeq, setOpenSeq] = useState(0);
  const [loadState, setLoadState] = useState<{ key: string | null; error: string | null }>({
    key: null,
    error: null,
  });
  const [projectFilter, setProjectFilter] = useState<ProjectStatusFilter>("all");
  const [deleteProject, setDeleteProject] = useState<ProjectMenuItem | null>(null);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(null);

  const nextOpenSeq = open && !prevOpen ? openSeq + 1 : openSeq;
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setOpenSeq(nextOpenSeq);
  }

  const activeProjectIdRef = useRef(activeProjectId);
  const callbacksRef = useRef({ onError, onSuccess, onArchiveActive });
  const mountedRef = useRef(false);
  const archiveGenerationRef = useRef(0);
  const archiveAttemptRef = useRef<{
    token: symbol;
    generation: number;
    projectId: string;
  } | null>(null);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
    callbacksRef.current = { onError, onSuccess, onArchiveActive };
  });

  useEffect(() => {
    mountedRef.current = true;
    archiveGenerationRef.current += 1;
    return () => {
      mountedRef.current = false;
      archiveGenerationRef.current += 1;
      archiveAttemptRef.current = null;
    };
  }, []);

  const fetchKey = open ? `${nextOpenSeq}:${activeProjectId ?? ""}:${projectsReloadRevision}` : null;

  useEffect(() => {
    if (!fetchKey) return;
    let alive = true;
    fetchRecentProjectMenu()
      .then((snapshot) => {
        if (!alive) return;
        setProjects(snapshot.projects);
        setProjectTotal(snapshot.total);
        setLoadState({ key: fetchKey, error: null });
      })
      .catch((error) => {
        if (!alive) return;
        setLoadState({
          key: fetchKey,
          error: error instanceof Error ? error.message : "โหลดรายการโปรเจกต์ไม่สำเร็จ กรุณาลองใหม่",
        });
      });
    return () => {
      alive = false;
    };
  }, [fetchKey]);

  const projectsLoading = fetchKey !== null && loadState.key !== fetchKey;
  const projectsError = loadState.key === fetchKey ? loadState.error : null;

  const reloadProjects = useCallback(() => {
    setProjectsReloadRevision((value) => value + 1);
  }, []);

  const archiveProject = useCallback(async (project: ProjectMenuItem) => {
    if (deletingProjectId) return;
    if (projectDeleteBlocked(project.status)) {
      setDeleteProject(null);
      callbacksRef.current.onError?.("โปรเจกต์นี้กำลังทำงานอยู่ — รอให้เสร็จก่อนลบ");
      return;
    }
    const attempt = {
      token: Symbol("archive-project"),
      generation: archiveGenerationRef.current,
      projectId: project.id,
    };
    const ownsAttempt = () => (
      mountedRef.current
      && archiveGenerationRef.current === attempt.generation
      && archiveAttemptRef.current?.token === attempt.token
      && archiveAttemptRef.current.projectId === attempt.projectId
    );
    archiveAttemptRef.current = attempt;
    setDeletingProjectId(project.id);
    try {
      const res = await fetch(`/api/editor-projects/${encodeURIComponent(project.id)}`, { method: "DELETE" });
      if (!ownsAttempt()) return;
      const data = await res.json().catch(() => null);
      if (!ownsAttempt()) return;
      if (!res.ok) throw new Error(customerApiErrorMessage(data, "นำโปรเจกต์ออกไม่สำเร็จ กรุณาลองใหม่"));
      const fallbackProjects = projects.filter((item) => item.id !== project.id);
      let remainingProjects = fallbackProjects;
      let remainingTotal = Math.max(0, projectTotal - 1);
      try {
        const snapshot = await fetchRecentProjectMenu();
        remainingProjects = snapshot.projects.filter((item) => item.id !== project.id);
        remainingTotal = snapshot.total;
      } catch {
        callbacksRef.current.onError?.("นำโปรเจกต์ออกแล้ว แต่โหลดรายการล่าสุดไม่สำเร็จ — กำลังใช้รายการที่มีอยู่");
      }
      if (!ownsAttempt()) return;
      setProjects(remainingProjects);
      setProjectTotal(remainingTotal);
      setDeleteProject(null);
      if (activeProjectIdRef.current === project.id) {
        if (!ownsAttempt()) return;
        const nextProject = remainingProjects[0];
        if (callbacksRef.current.onArchiveActive?.(project.id, nextProject) === false) return;
        return;
      }
      callbacksRef.current.onSuccess?.("นำโปรเจกต์ออกจากรายการแล้ว");
    } catch (error) {
      if (!ownsAttempt()) return;
      callbacksRef.current.onError?.(error instanceof Error ? error.message : "นำโปรเจกต์ออกไม่สำเร็จ");
    } finally {
      if (ownsAttempt()) {
        archiveAttemptRef.current = null;
        setDeletingProjectId(null);
      }
    }
  }, [deletingProjectId, projects, projectTotal]);

  const visibleProjects = filterProjectMenuItems(projects, projectFilter);

  return {
    projects,
    projectTotal,
    projectsLoading,
    projectsError,
    reloadProjects,
    projectFilter,
    setProjectFilter,
    visibleProjects,
    deleteProject,
    setDeleteProject,
    deletingProjectId,
    archiveProject,
  };
}
