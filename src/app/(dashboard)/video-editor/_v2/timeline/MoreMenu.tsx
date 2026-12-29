"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useClerk } from "@clerk/nextjs";
import { forgetStarted } from "@/components/create/started-toast";
import { noteTarget, timeAgo, type Notification } from "@/components/layout/notification-bell";
import { allowanceText, planText } from "@/components/layout/poster/poster-account";
import { SupportModal } from "@/components/ui/support-modal";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { fetchMe, type MeData } from "@/lib/use-me";
import {
  PROJECT_STATUS_FILTER_LABEL,
  projectDeleteBlocked,
  projectMenuAgentLabel,
  projectMenuDate,
  projectStatusLabel,
  type ProjectStatusFilter,
} from "../project-menu";
import { useProjectMenu } from "../use-project-menu";
import { TeIcon } from "./icons";
import { press, type MoreMenuProps } from "./types";
import "./frame.css";

type MenuView = "main" | "projects" | "notifications";

export function MoreMenu({ model, phone }: MoreMenuProps) {
  const { signOut } = useClerk();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<MenuView>("main");
  const [supportOpen, setSupportOpen] = useState(false);
  const [me, setMe] = useState<MeData | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const openMenu = () => {
    setView("main");
    setNotesLoading(true);
    setOpen(true);
  };

  const closeMenu = () => {
    setOpen(false);
    setView("main");
    requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchMe()
      .then((data) => { if (alive) setMe(data); })
      .catch(() => {});
    authenticatedFetch("/api/notifications")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => { if (alive && Array.isArray(data)) setNotifications(data as Notification[]); })
      .catch(() => {})
      .finally(() => { if (alive) setNotesLoading(false); });
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (view !== "main") setView("main");
        else closeMenu();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, view]);

  const {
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
  } = useProjectMenu({
    activeProjectId: model.projectId,
    open: open && view === "projects",
    onError: (message) => model.say(message),
    onSuccess: (message) => model.say(message),
    onArchiveActive: (_archivedId, nextProject) => {
      closeMenu();
      if (nextProject) model.links.openProject(nextProject.id);
      else model.links.go("/videos");
      return true;
    },
  });

  const unread = notifications.filter((n) => !n.read).length;
  const allowance = allowanceText(me);

  async function markAllRead() {
    const res = await authenticatedFetch("/api/notifications", { method: "PATCH" }).catch(() => null);
    if (!res?.ok) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }

  async function clearAllNotes() {
    const res = await authenticatedFetch("/api/notifications", { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return;
    setNotifications([]);
  }

  async function dismissNote(id: string) {
    const res = await authenticatedFetch(`/api/notifications/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) return;
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }

  async function openNote(n: Notification) {
    if (!n.read) {
      await authenticatedFetch(`/api/notifications/${encodeURIComponent(n.id)}`, { method: "PATCH" }).catch(() => {});
      setNotifications((prev) => prev.map((item) => (item.id === n.id ? { ...item, read: true } : item)));
    }
    const target = noteTarget(n);
    if (target) {
      closeMenu();
      model.links.go(target);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="te-mo"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (open) closeMenu();
          else openMenu();
        }}
      >
        <TeIcon name="dots" />
        <span>อื่น ๆ</span>
        {unread > 0 ? <span className="te-mo-dot" aria-hidden="true" /> : null}
      </button>

      {open ? (
        <>
          <div className="te-backdrop" aria-hidden="true" onClick={closeMenu} />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className="te-mp"
            data-phone={phone ? "true" : undefined}
          >
            <div className="te-mp-head">
              {view === "main" ? (
                <h2 id={titleId}>อื่น ๆ</h2>
              ) : (
                <button
                  type="button"
                  className="te-mp-back"
                  onClick={() => {
                    setDeleteProject(null);
                    setView("main");
                  }}
                >
                  <TeIcon name="back" />
                  <span id={titleId}>{view === "projects" ? "โปรเจกต์ล่าสุด" : "การแจ้งเตือน"}</span>
                </button>
              )}
              <button type="button" className="te-ib" aria-label="ปิด" onClick={closeMenu}>
                <TeIcon name="x" />
              </button>
            </div>

            {view === "main" ? (
              <div className="te-mp-body">
                <div className="te-mp-primary">
                  {model.links.saveAsBrand ? (
                    <button
                      type="button"
                      className="te-lk"
                      aria-disabled={!model.links.saveAsBrand.available || undefined}
                      onClick={() => {
                        const cmd = model.links.saveAsBrand;
                        if (!cmd) return;
                        if (cmd.available) closeMenu();
                        press(cmd, model.say);
                      }}
                    >
                      <TeIcon name="star" />
                      <span>บันทึกเป็นแบรนด์ของฉัน</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    className="te-lk"
                    aria-disabled={!model.links.newProject.available || undefined}
                    onClick={() => {
                      if (model.links.newProject.available) closeMenu();
                      press(model.links.newProject, model.say);
                    }}
                  >
                    <TeIcon name="file" />
                    <span>เริ่มโปรเจกต์ใหม่</span>
                  </button>
                </div>

                {me ? (
                  <div className="te-mp-acct">
                    <b>{me.name || planText(me)}</b>
                    <span>{[allowance, planText(me)].filter(Boolean).join(" · ")}</span>
                  </div>
                ) : null}

                <button type="button" className="te-mp-row" onClick={() => setView("projects")}>
                  <TeIcon name="folder" />
                  <span>โปรเจกต์ล่าสุด</span>
                  <span className="te-mp-row-end">
                    <TeIcon name="chevRight" />
                  </span>
                </button>

                <button type="button" className="te-mp-row" onClick={() => setView("notifications")}>
                  <TeIcon name="bell" />
                  <span>การแจ้งเตือน</span>
                  <span className="te-mp-row-end">
                    {unread > 0 ? <span className="te-mp-badge">ใหม่ {unread}</span> : null}
                    <TeIcon name="chevRight" />
                  </span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.go("/videos");
                  }}
                >
                  <TeIcon name="clips" />
                  <span>คลิปของฉัน</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.go("/styles");
                  }}
                >
                  <TeIcon name="pal" />
                  <span>คลังสไตล์</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.go("/docs");
                  }}
                >
                  <TeIcon name="help" />
                  <span>วิธีใช้งาน</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    setSupportOpen(true);
                  }}
                >
                  <TeIcon name="help" />
                  <span>ติดต่อทีมช่วยเหลือ</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.go("/pricing");
                  }}
                >
                  <TeIcon name="star" />
                  <span>แพ็กเกจและราคา</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.go("/settings");
                  }}
                >
                  <TeIcon name="user" />
                  <span>ตั้งค่าบัญชี</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.go("/settings?tab=billing");
                  }}
                >
                  <TeIcon name="file" />
                  <span>การเรียกเก็บเงิน</span>
                </button>

                <a
                  href="https://affiliate.heroaiengine.com/affiliate-program"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="te-mp-row"
                >
                  <TeIcon name="star" />
                  <span>Affiliate รับค่าคอม 25%</span>
                </a>

                <button
                  type="button"
                  className="te-mp-row"
                  onClick={() => {
                    closeMenu();
                    model.links.oldLook();
                  }}
                >
                  <TeIcon name="swap" />
                  <span>กลับไปหน้าตาเดิม</span>
                </button>

                <button
                  type="button"
                  className="te-mp-row te-mp-danger"
                  onClick={() => {
                    closeMenu();
                    forgetStarted();
                    void signOut({ redirectUrl: "/login" });
                  }}
                >
                  <TeIcon name="x" />
                  <span>ออกจากระบบ</span>
                </button>
              </div>
            ) : view === "projects" ? (
              <div className="te-mp-body">
                <div className="te-mp-filters" role="group" aria-label="กรองโปรเจกต์">
                  {(Object.keys(PROJECT_STATUS_FILTER_LABEL) as ProjectStatusFilter[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="te-mp-filter"
                      aria-pressed={projectFilter === key}
                      onClick={() => setProjectFilter(key)}
                    >
                      {PROJECT_STATUS_FILTER_LABEL[key]}
                    </button>
                  ))}
                </div>

                {deleteProject ? (
                  <div className="te-mp-confirm" role="alertdialog" aria-label="ยืนยันการนำโปรเจกต์ออก">
                    <p>
                      นำโปรเจกต์ออกไหม: <b>{deleteProject.title || "โปรเจกต์ไม่มีชื่อ"}</b>
                    </p>
                    <div className="te-mp-confirm-btns">
                      <button
                        type="button"
                        className="te-bt"
                        disabled={!!deletingProjectId}
                        onClick={() => void archiveProject(deleteProject)}
                      >
                        {deletingProjectId ? "กำลังนำออก…" : "นำออกจากรายการ"}
                      </button>
                      <button
                        type="button"
                        className="te-lk"
                        disabled={!!deletingProjectId}
                        onClick={() => setDeleteProject(null)}
                      >
                        ยกเลิก
                      </button>
                    </div>
                  </div>
                ) : null}

                {projectsLoading ? (
                  <p role="status">กำลังโหลด…</p>
                ) : projectsError ? (
                  <div role="alert" className="te-mp-confirm">
                    <p>{projectsError}</p>
                    <button type="button" className="te-lk" onClick={reloadProjects}>
                      ลองอีกครั้ง
                    </button>
                  </div>
                ) : visibleProjects.length === 0 ? (
                  <p>ไม่มีโปรเจกต์ในตัวกรองนี้</p>
                ) : (
                  <div>
                    <p className="te-mp-proj-meta">{projectTotal} รายการ</p>
                    {visibleProjects.map((project) => {
                      const active = project.id === model.projectId;
                      const blocked = projectDeleteBlocked(project.status);
                      const dateText = projectMenuDate(project);
                      const agentText = projectMenuAgentLabel(project);
                      const meta = [projectStatusLabel(project.status), dateText, agentText].filter(Boolean).join(" · ");
                      return (
                        <div key={project.id} className="te-mp-proj-item">
                          <button
                            type="button"
                            className="te-mp-proj-open"
                            aria-current={active ? "true" : undefined}
                            onClick={() => {
                              if (active) {
                                closeMenu();
                                return;
                              }
                              closeMenu();
                              model.links.openProject(project.id);
                            }}
                          >
                            <span className="te-mp-proj-title" data-te-dots="" title={project.title || "โปรเจกต์ไม่มีชื่อ"}>
                              {project.title || "โปรเจกต์ไม่มีชื่อ"}
                            </span>
                            <span className="te-mp-proj-meta" data-te-dots="" title={meta}>
                              {meta}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="te-ib"
                            aria-label={`นำโปรเจกต์ ${project.title || "ไม่มีชื่อ"} ออกจากรายการ`}
                            aria-disabled={blocked || undefined}
                            onClick={() => {
                              if (blocked) {
                                model.say("โปรเจกต์นี้กำลังทำงานอยู่ — รอให้เสร็จก่อนลบ");
                                return;
                              }
                              setDeleteProject(project);
                            }}
                          >
                            <TeIcon name="trash" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="te-mp-body">
                {notesLoading && notifications.length === 0 ? (
                  <p role="status">กำลังโหลด…</p>
                ) : notifications.length === 0 ? (
                  <p role="status">ไม่มีการแจ้งเตือน</p>
                ) : (
                  <>
                    <div>
                      {notifications.map((n) => (
                        <div key={n.id} className="te-mp-note-item" data-new={!n.read ? "true" : undefined}>
                          <button type="button" className="te-mp-note-btn" onClick={() => void openNote(n)}>
                            <b>{n.title}</b>
                            <span>{n.body}</span>
                            <span>{timeAgo(n.createdAt)}</span>
                          </button>
                          <button
                            type="button"
                            className="te-ib"
                            aria-label={`ลบการแจ้งเตือน ${n.title}`}
                            onClick={() => void dismissNote(n.id)}
                          >
                            <TeIcon name="x" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="te-mp-note-foot">
                      {unread > 0 ? (
                        <button type="button" className="te-lk" onClick={() => void markAllRead()}>
                          อ่านทั้งหมด
                        </button>
                      ) : null}
                      <button type="button" className="te-lk" onClick={() => void clearAllNotes()}>
                        ลบทั้งหมด
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </>
      ) : null}

      {supportOpen ? <SupportModal open onClose={() => setSupportOpen(false)} /> : null}
    </>
  );
}
