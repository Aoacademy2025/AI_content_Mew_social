"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useEffectEvent, useInsertionEffect, useMemo, useRef, useState } from "react";
import { askedFiles, rememberAsked, rememberHanded } from "@/lib/asked-files";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import { trackClipDownload } from "@/lib/clip-download-telemetry";
import { buildHeroSocialHandoffUrl, buildSocialPostCaptionPack, resolveStudioHandoffVideoUrl } from "@/lib/social-post-handoff";
import { clipStarted } from "@/lib/use-active-clips";
import { resolveVideoDownloadFilename } from "@/lib/video-export-name";
import type { ClipExportResult, ClipLatestFile } from "../clip-session-types";
import { CAN } from "./timeline-commands";
import { PICTURES_LATER, TIMELINE, type TimelineExport, type TimelineExportInput, type TimelineExportState, type TimelineNotice, type UseTimelineExport } from "./types";

function surface() {
  return window.innerWidth < TIMELINE.computerFromPx ? "mobile" : "desktop";
}

function download(file: ClipLatestFile, input: TimelineExportInput, kind: "clip" | "tiktok_sound") {
  const url = kind === "clip" ? file.videoUrl : file.tiktokSoundVideoUrl;
  if (!url || !resolveStudioHandoffVideoUrl(url)) return;
  const { headline, script } = input.socialPost ?? {};
  const name = resolveVideoDownloadFilename({ projectTitle: input.session.name, headline, script });
  const link = document.createElement("a");
  link.href = url;
  link.download = kind === "clip" ? name : name.replace(/\.mp4$/i, "-forTikTokSound.mp4");
  document.body.append(link);
  link.click();
  link.remove();
  trackClipDownload({ surface: `post_${surface()}`, kind, jobId: file.jobId, videoId: file.videoId ?? undefined });
}

function schedulePost(post: TimelineExportInput["socialPost"], videoUrl: string) {
  if (!post) return;
  const clip = { ...post, videoUrl };
  void navigator.clipboard?.writeText(buildSocialPostCaptionPack(clip).captionText).catch(() => {});
  window.open(buildHeroSocialHandoffUrl(clip), "_blank", "noopener,noreferrer");
}

const FAILED = "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ";
const CHANGED: TimelineExportState = { step: "ask", note: "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย" };
type Refused = Extract<ClipExportResult, { ok: false }>;

function refusedState({ code, message, captionIndex }: Refused, { model, session }: TimelineExportInput): TimelineExportState {
  switch (code) {
    case "pictures_later": return { step: "pictures-later", words: PICTURES_LATER };
    case "empty_row": {
      const { cards } = model.rows.captions;
      const card = cards[captionIndex ?? -1] ?? cards.find(({ empty }) => empty);
      return card ? { step: "empty-caption", cardId: card.id } : { step: "ask", note: null };
    }
    case "too_many_jobs": return { step: "failed", words: message ?? "ทำพร้อมกันได้ 3 งาน รอให้เสร็จสักงานก่อน", plans: false };
    // The session maps both stale_project and stale_revision to this answer.
    case "stale_revision": return { step: "ask", note: "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง" };
    case "pictures_stopped": return CHANGED;
    default: return { step: "failed", words: message ?? (session.offline ? "ไม่มีเน็ต ลองอีกครั้งเมื่อเน็ตกลับมา" : FAILED), plans: code === "forbidden" };
  }
}

type Answer = { changes: number; given: TimelineExportState | { jobId: string; again: boolean } };

const picturesWait = ({ editor, windows }: TimelineExportInput["session"]) =>
  (editor?.pendingBrollEditCount ?? 0) > 0 || windows.some(({ edit }) => edit);

export const useTimelineExport: UseTimelineExport = (input) => {
  const { session, model, withoutMusicToo, socialPost } = input;
  const { latestFile, puttingPicturesIn, changes, expiringGrant, projectId, status, afterPicturesAreIn } = session;
  // The file ledger belongs to Clerk, not the database id on the session.
  const { userId } = useAuth();
  const now = useRef(input);
  useInsertionEffect(() => { now.current = input; });
  const [isOpen, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [resumedAt, setResumedAt] = useState<number | null>(null);
  const [handedOver, setHandedOver] = useState(false);
  const pressing = useRef(false);
  const waits = picturesWait(session);
  const open = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);

  // After a reload there is no live press to receive pictures_stopped. An edit cancels the stored wish too.
  if (!asking && session.thenMakeFile && resumedAt === null) setResumedAt(changes);
  if (resumedAt !== null && !session.thenMakeFile) {
    setResumedAt(null);
    if (!asking && resumedAt !== changes) setAnswer({ given: CHANGED, changes });
  }

  // A refusal belongs to this edit. The hourly limit lasts while pictures wait, a stopped order until the next press.
  if (answer && "step" in answer.given && answer.given !== CHANGED
    && (answer.given.step === "pictures-later" ? !waits : answer.changes !== changes)) setAnswer(null);

  const start = useCallback(async (resume = false) => {
    const { session, byItself, model } = now.current;
    if (pressing.current || session.latestFile?.state === "making" || (session.puttingPicturesIn && !resume)) return;
    pressing.current = true;
    if (!resume) setOpen(true);
    setAnswer(null);
    setAsking(true);
    if (byItself.wanted) byItself.done();
    if (!model.music.isOn && session.editor?.dualTikTokExport) session.editor.setDualTikTokExport?.(false);
    const pictures = picturesWait(session);
    if (pictures) session.setThenMakeFile(true);
    const result = await session.exportNow({ picturesConfirmed: true })
      .catch((): ClipExportResult => ({ ok: false, code: "failed", message: null }));
    const current = now.current;
    if ((pictures || current.session.thenMakeFile) && (result.ok || result.code !== "offline")) current.session.setThenMakeFile(false);
    if (result.ok) {
      const { jobId } = result;
      const again = result.reused && askedFiles(userId).some((f) => f.jobId === jobId && f.state === "handed");
      rememberAsked(userId, { jobId, projectId: session.projectId });
      if (current.session.latestFile?.state !== "ready" || current.session.latestFile.jobId !== jobId) clipStarted();
      setAnswer({ given: { jobId, again }, changes: session.changes });
    } else {
      const given = refusedState(result, current);
      if (given.step === "empty-caption") current.model.select({ row: "captions", id: given.cardId });
      setAnswer({ given, changes: current.session.changes });
    }
    pressing.current = false;
    setAsking(false);
  }, [userId]);

  // The session finishes a picture job recovered from storage. A live press already continues on its own.
  useEffect(() => {
    afterPicturesAreIn(() => void start(true));
    return () => afterPicturesAreIn(null);
  }, [afterPicturesAreIn, start]);

  const tried = useRef<string | null>(null);
  useEffect(() => {
    const { byItself, session, model } = now.current;
    const { baseJobId, editor, captions } = session;
    if (!byItself.wanted || status !== "ready" || !baseJobId || tried.current === baseJobId
      || model.conflict || session.puttingPicturesIn || session.thenMakeFile || !captions.length) return;
    tried.current = baseJobId;
    // pendingEditBanner also covers drafts with no individual change marks and unfilled external windows.
    if (session.latestFile || session.project?.activeExportJobId || session.agentChanges || editor?.pendingEditBanner
      || session.changes || captions.some(({ text }) => !text.trim()) || editor?.firstEmptyCaption?.() != null) return;
    trackEvent("editor_auto_export_triggered", { status: "started", properties: { surface: surface(), jobId: baseJobId } });
    void start();
  }, [input.byItself.wanted, status, session.baseJobId, session.captions.length, model.conflict, puttingPicturesIn, session.thenMakeFile, start]);

  // Follow an order from this visit or one the browser still has outstanding after a reload.
  const given = answer?.given;
  const order = given && "jobId" in given ? given : null;
  const delivered = useRef<Answer["given"] | null>(null);
  const follow = useEffectEvent(() => {
    if (asking || !latestFile || status !== "ready") return;
    const { jobId, state } = latestFile;
    if (!order || order.jobId !== jobId) {
      if (given && "step" in given) return;
      if (!askedFiles(userId).some((f) => f.projectId === projectId && f.jobId === jobId && f.state === "asked")) return;
      setAnswer({ given: { jobId, again: false }, changes });
      return;
    }
    if (state !== "ready" || !resolveStudioHandoffVideoUrl(latestFile.videoUrl) || delivered.current === order) return;
    delivered.current = order;
    if (rememberHanded(userId, { jobId, projectId }) || order.again) {
      download(latestFile, now.current, "clip");
      setHandedOver(true);
    }
  });
  useEffect(() => {
    const read = () => follow();
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, [asking, latestFile, order, status, userId]);

  const give = useCallback((file: ClipLatestFile, kind: "clip" | "tiktok_sound") => {
    download(file, now.current, kind);
    setHandedOver(true);
  }, []);

  const following = useRef(false);
  const [pending, setPending] = useState(false);
  const followUp = useCallback(async () => {
    const { session, model } = now.current;
    if (following.current) return;
    following.current = true;
    setPending(true);
    try {
      if (!await session.saveNow() || session.project?.canRunProjectOperation() === false) throw new Error();
      const response = await authenticatedFetch(`/api/editor-projects/${encodeURIComponent(session.projectId)}/follow-up`, { method: "POST" });
      const result = await response.json();
      if (!response.ok || typeof result?.projectId !== "string" || !result.projectId) throw new Error();
      const url = new URL("/video-editor", window.location.origin);
      url.searchParams.set("ui", "v2");
      url.searchParams.set("projectId", result.projectId);
      if (Array.isArray(result.fallbacks) && result.fallbacks.length) {
        url.searchParams.set("followUpFallback", result.fallbacks.filter((word: unknown) => typeof word === "string").join(" · ").slice(0, 1200));
      }
      trackEvent("editor_follow_up_started", { properties: { surface: "post_export" } });
      window.location.assign(url.href);
    } catch {
      model.say("เริ่มตอนต่อไปไม่ได้ ลองอีกครั้งนะ");
      following.current = false;
      setPending(false);
    }
  }, []);

  const state = useMemo((): TimelineExportState => {
    if (puttingPicturesIn || (asking && waits)) return { step: "pictures" };
    if (asking) return { step: "making", percent: null };
    if (latestFile?.state === "making") return { step: "making", percent: latestFile.percent };
    if (given && "step" in given) return given;
    if (!order) return { step: "ask", note: null };
    if (latestFile?.jobId !== order.jobId) return { step: "ask", note: "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง" };
    if (answer?.changes !== changes) return CHANGED;
    if (latestFile.state === "failed" || !latestFile.videoUrl || !resolveStudioHandoffVideoUrl(latestFile.videoUrl)) {
      return { step: "failed", words: latestFile.message ?? FAILED, plans: latestFile.errorCode === "duration_exceeded" };
    }
    const { videoUrl } = latestFile;
    return {
      step: "ready", again: () => give(latestFile, "clip"),
      tiktokSound: resolveStudioHandoffVideoUrl(latestFile.tiktokSoundVideoUrl) ? () => give(latestFile, "tiktok_sound") : null,
      schedulePost: socialPost ? () => schedulePost(socialPost, videoUrl) : null,
      followUp: { ...(pending ? { available: false, reason: "กำลังเริ่มตอนต่อไป" } : CAN), run: followUp },
      keptUntil: latestFile.expiresAt,
    };
  }, [answer, asking, changes, followUp, give, given, latestFile, order, pending, puttingPicturesIn, socialPost, waits]);

  const isMaking = asking || puttingPicturesIn || latestFile?.state === "making";
  const { isOn } = model.music;
  return useMemo(() => ({
    isOpen, open, close, state, hasMusic: isOn, withoutMusicToo,
    start: { ...(isMaking ? { available: false, reason: "กำลังทำไฟล์อยู่" } : CAN), run: () => { void start(); } },
    handedOver, expiringGrant,
  }), [close, expiringGrant, handedOver, isMaking, isOn, isOpen, open, start, state, withoutMusicToo]);
};

const OVER_IT = ["save-failed", "offline"];
/** The strip for pictures that cannot go in now: while the box is closed on that state. */
export function withPicturesLater(notices: TimelineNotice[], { isOpen, state, open, start }: TimelineExport, closed: (() => void) | null): TimelineNotice[] {
  if (isOpen || state.step !== "pictures-later" || !closed) return notices;
  const later: TimelineNotice = {
    id: "pictures-later", tone: "trouble", words: state.words, dismiss: closed,
    buttons: [{ name: "ลองอีกครั้ง", ...CAN, run: () => { open(); start.run(); } }],
  };
  const place = notices.findLastIndex(({ id }) => OVER_IT.includes(id)) + 1;
  return [...notices.slice(0, place), later, ...notices.slice(place)];
}
