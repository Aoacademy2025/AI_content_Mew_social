"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useClerk } from "@clerk/nextjs";
import { forgetStarted } from "@/components/create/started-toast";
import { noteTarget, timeAgo, type Notification } from "@/components/layout/notification-bell";
import { allowanceText, planText } from "@/components/layout/poster/poster-account";
import { SupportModal } from "@/components/ui/support-modal";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { createClientPoller, type ClientPoller } from "@/lib/client-polling";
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
import { useModalDialog } from "./use-modal-dialog";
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
  const [notesError, setNotesError] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pollerRef = useRef<ClientPoller | null>(null);
  const openRef = useRef(open);
  const titleId = useId();

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const openMenu = useCallback(() => {
    setView("main");
    setOpen(true);
    pollerRef.current?.wake();
  }, []);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setView("main");
  }, []);

  // Poll notifications with the same cadence and backoff as NotificationBell so the
  // unread dot on "อื่น ๆ" can show before the menu is opened, and no more often.
  useEffect(() => {
    let alive = true;
    const poller = createClientPoller({
      task: async (signal) => {
        if (alive) {
          setNotesLoading(true);
          setNotesError(null);
        }
        try {
          const res = await authenticatedFetch("/api/notifications", { signal });
          if (!res.ok) throw new Error(`notifications_poll_${res.status}`);
          const next = await res.json();
          if (!Array.isArray(next)) throw new Error("notifications_invalid_payload");
          if (alive && !signal.aborted) {
            setNotifications(next as Notification[]);
            setNotesError(null);
          }
        } catch (err) {
          if (alive && !signal.aborted) {
            setNotesError("โหลดการแจ้งเตือนไม่สำเร็จ กรุณาลองใหม่");
          }
          throw err;
        } finally {
          if (alive && !signal.aborted) setNotesLoading(false);
        }
      },
      isActive: () => alive,
      isVisible: () => document.visibilityState === "visible",
      nextDelayMs: ({ isVisible, failures }) => {
        if (!isVisible) return null;
        return failures >= 3 ? 300_000 : openRef.current ? 15_000 : 60_000;
      },
    });
    pollerRef.current = poller;
    const wake = () => {
      if (document.visibilityState === "visible") poller.wake();
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    poller.start();
    return () => {
      alive = false;
      poller.stop();
      if (pollerRef.current === poller) pollerRef.current = null;
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchMe()
      .then((data) => { if (alive) setMe(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, [open]);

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

  const handleEscape = useCallback(() => {
    if (view !== "main") {
      setDeleteProject(null);
      setView("main");
    } else {
      closeMenu();
    }
  }, [view, closeMenu, setDeleteProject]);

  useModalDialog({
    open,
    dialogRef,
    onEscape: handleEscape,
    fallbackFocus: () => triggerRef.current,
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
        data-phone={phone ? "true" : undefined}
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

                {phone ? (
                  <div className="te-mp-phone-tools">
                    <button
                      type="button"
                      className="te-mp-row"
                      aria-disabled={!model.transport.opening.available || undefined}
                      onClick={() => {
                        if (model.transport.opening.available) closeMenu();
                        press(model.transport.opening, model.say);
                      }}
                    >
                      <TeIcon name={model.transport.opening.playing ? "stop" : "play"} />
                      <span>ดู 3 วิแรก</span>
                    </button>

                    <div className="te-mp-row te-mp-vol">
                      <TeIcon name={model.transport.muted || model.transport.volume <= 0 ? "mute" : "snd"} />
                      <span className="te-mp-vol-lbl">เสียงตอนดู</span>
                      <input
                        type="range"
                        className="te-rng te-mp-rng"
                        min={0}
                        max={100}
                        step={1}
                        aria-label="เสียงตอนดู"
                        value={model.transport.muted ? 0 : Math.round(model.transport.volume * 100)}
                        style={{ "--v": `${model.transport.muted ? 0 : Math.round(model.transport.volume * 100)}%` } as CSSProperties}
                        onChange={(event) => {
                          const pct = Number(event.target.value);
                          if (pct <= 0) {
                            model.transport.setVolume(0);
                            model.transport.setMuted(true);
                          } else {
                            if (model.transport.muted) model.transport.setMuted(false);
                            model.transport.setVolume(pct / 100);
                          }
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      className="te-mp-row"
                      role="switch"
                      aria-checked={model.view.snap}
                      onClick={() => model.view.setSnap(!model.view.snap)}
                    >
                      <TeIcon name="mag" />
                      <span>ช่วยวางชิด</span>
                      <span className="te-mp-row-end">
                        <span className="te-mp-sw" data-on={model.view.snap ? "true" : undefined} aria-hidden="true">
                          {model.view.snap ? "เปิด" : "ปิด"}
                        </span>
                      </span>
                    </button>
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

                <a
                  href="/docs"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="te-mp-row"
                  onClick={closeMenu}
                >
                  <TeIcon name="help" />
                  <span>วิธีใช้งาน</span>
                </a>

                <a
                  href="/dashboard?tour=menu"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="te-mp-row"
                  onClick={closeMenu}
                >
                  <TeIcon name="help" />
                  <span>พาชมเมนูใหม่</span>
                </a>

                <a
                  href="/dashboard?tour=first"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="te-mp-row"
                  onClick={closeMenu}
                >
                  <TeIcon name="clips" />
                  <span>สอนทำคลิปแรก</span>
                </a>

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
                ) : notesError && notifications.length === 0 ? (
                  <div role="alert" className="te-mp-confirm">
                    <p>{notesError}</p>
                    <button type="button" className="te-lk" onClick={() => pollerRef.current?.wake()}>
                      ลองอีกครั้ง
                    </button>
                  </div>
                ) : notifications.length === 0 ? (
                  <p role="status">ไม่มีการแจ้งเตือน</p>
                ) : (
                  <>
                    {notesError ? (
                      <div role="alert" className="te-mp-confirm">
                        <p>{notesError}</p>
                        <button type="button" className="te-lk" onClick={() => pollerRef.current?.wake()}>
                          ลองอีกครั้ง
                        </button>
                      </div>
                    ) : null}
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
