"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useEffectEvent, useInsertionEffect, useMemo, useRef, useState } from "react";
import { askedFiles, rememberAsked, rememberHanded } from "@/lib/asked-files";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { isAuthSessionEnded } from "@/lib/auth-session-ended";
import { trackEvent } from "@/lib/client-telemetry";
import { trackClipDownload } from "@/lib/clip-download-telemetry";
import { buildHeroSocialHandoffUrl, buildSocialPostCaptionPack, resolveStudioHandoffVideoUrl } from "@/lib/social-post-handoff";
import { clipStarted } from "@/lib/use-active-clips";
import { fingerprintVideoJobRequest } from "@/lib/video-job-idempotency";
import { resolveVideoDownloadFilename } from "@/lib/video-export-name";
import type { ClipExportResult, ClipLatestFile } from "../clip-session-types";
import { CAN } from "./timeline-commands";
import { PICTURES_LATER, surface, type TimelineExport, type TimelineExportInput, type TimelineExportState, type TimelineNotice, type UseTimelineExport } from "./types";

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

function schedulePost(post: TimelineExportInput["socialPost"], videoUrl: string, say: TimelineExportInput["model"]["say"]) {
  if (!post) return;
  const clip = { ...post, videoUrl };
  void navigator.clipboard?.writeText(buildSocialPostCaptionPack(clip).captionText)
    .then(() => say("คัดลอกแคปชันแล้ว")).catch(() => {});
  window.open(buildHeroSocialHandoffUrl(clip), "_blank", "noopener,noreferrer");
}

const PLACING = "รอย้ายพิธีกรเสร็จก่อนส่งออก";
const FAILED = "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ";
const OFFLINE = "ไม่มีเน็ต ลองอีกครั้งเมื่อเน็ตกลับมา";
const CHANGED: TimelineExportState = { step: "ask", note: "มีการแก้คลิป เริ่มส่งออกใหม่ได้เลย" };
const STOPPED = { ...CHANGED };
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
    case "pictures_stopped": return STOPPED;
    default:
      if (isAuthSessionEnded()) return { step: "failed", words: "เข้าสู่ระบบอีกครั้งเพื่อส่งออกคลิป", signIn: true, plans: false };
      return { step: "failed", words: message ?? (session.offline ? OFFLINE : FAILED), plans: code === "forbidden" };
  }
}

type Answer = { changes: number; given: TimelineExportState | { jobId: string; again: boolean; fingerprint: string | null } };

// A caption draft disappears after export. A project revision also changes on rename.
// Compare the film and its overlays instead, keeping only their digest in browser storage.
type Session = TimelineExportInput["session"];
const receiptKey = (s: Session) => `timeline-order:${s.accountId}:${s.projectId}`;
function restoreMusicChoice(s: Session) {
  try {
    const dual = localStorage.getItem(receiptKey(s) + ":dual");
    if (dual !== null) s.editor?.setDualTikTokExport?.(dual === "true");
  } catch { /* Keep the choice already in the session. */ }
}

function rememberOrder(s: Session, jobId: string, fingerprint: string | null) {
  try {
    localStorage.setItem(receiptKey(s), JSON.stringify({ jobId, fingerprint }));
  } catch { /* A live order still works without storage. */ }
}

function readOrder(s: Session, jobId: string): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(receiptKey(s)) ?? "null");
    return saved?.jobId === jobId && typeof saved.fingerprint === "string" && /^[a-f0-9]{64}$/.test(saved.fingerprint)
      ? saved.fingerprint : null;
  } catch { return null; }
}

function useFileInputs({ session, model }: TimelineExportInput) {
  const { work, baseUrl } = session.editor ?? {};
  // With its time: when it starts, how long it stays, the whole clip.
  const headline = model.headline.value;
  const music = model.music.value;
  const voice = session.editor?.voiceVolume?.value;
  const transition = model.picture.transitionDefault.value;
  return useMemo(() => work && baseUrl ? {
    baseUrl, words: work.words, look: work.cfg, layers: work.layers, tail: work.tailHoldMs,
    headline, logo: work.logo, music, voice, transition,
    // What waits, not the windows on the time line: one that was taken away is not among those any more.
    pictures: [...work.windows].sort(([left], [right]) => left - right),
  } : null, [baseUrl, work, headline, music, voice, transition]);
}

type FileInputs = ReturnType<typeof useFileInputs>;
const fingerprintOf = (inputs: FileInputs) =>
  inputs ? fingerprintVideoJobRequest("export", inputs).catch(() => null) : Promise.resolve(null);

const picturesWait = ({ editor, windows }: TimelineExportInput["session"]) =>
  (editor?.pendingBrollEditCount ?? 0) > 0 || windows.some(({ edit }) => edit);

export const useTimelineExport: UseTimelineExport = (input) => {
  const { session, model, withoutMusicToo, socialPost } = input;
  const { latestFile, puttingPicturesIn, changes, expiringGrant, projectId, status, afterPicturesAreIn } = session;
  // The file ledger belongs to Clerk, not the database id on the session.
  const { userId } = useAuth();
  const inputs = useFileInputs(input);
  const now = useRef({ ...input, inputs });
  useInsertionEffect(() => { now.current = { ...input, inputs }; });
  const [isOpen, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [resumedAt, setResumedAt] = useState<number | null>(null);
  const [handedOver, setHandedOver] = useState(false);
  const pressing = useRef(false);
  const waits = picturesWait(session);
  const placing = !!model.presenter?.placing;
  const open = useCallback(() => {
    const { model } = now.current;
    if (model.presenter?.placing) return model.say(PLACING);
    if (model.presenter?.open) model.presenter.close();
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);

  // After a reload there is no live press to receive pictures_stopped. An edit cancels the stored wish too.
  if (!asking && session.thenMakeFile && resumedAt === null) setResumedAt(changes);
  if (resumedAt !== null && !session.thenMakeFile) {
    setResumedAt(null);
    if (!asking && resumedAt !== changes) setAnswer({ given: STOPPED, changes });
  }
  useEffect(() => {
    if (resumedAt !== null) restoreMusicChoice(now.current.session);
  }, [resumedAt]);

  // A refusal belongs to this edit. The hourly limit lasts while pictures wait, a stopped order until the next press.
  if (answer && "step" in answer.given && answer.given !== STOPPED
    && (answer.given.step === "pictures-later" ? !waits : answer.changes !== changes
      || (answer.given.step === "failed" && answer.given.words === OFFLINE && !session.offline))) setAnswer(null);

  const start = useCallback(async (resume = false) => {
    const { session, byItself, model } = now.current;
    if (model.presenter?.placing || pressing.current || session.latestFile?.state === "making" || (session.puttingPicturesIn && !resume)) return;
    if (model.presenter?.open) model.presenter.close();
    pressing.current = true;
    if (!resume) setOpen(true);
    setAnswer(null);
    setAsking(true);
    if (byItself.wanted) byItself.done();
    const pictures = picturesWait(session);
    // A recovered picture job can finish before its first render here.
    if (!model.music.isOn) session.editor?.setDualTikTokExport?.(false);
    else if (resume) restoreMusicChoice(session);
    else if (pictures) {
      try { localStorage.setItem(receiptKey(session) + ":dual", String(!!session.editor?.dualTikTokExport)); }
      catch { /* A live press already has its choice. */ }
    }
    if (pictures) session.setThenMakeFile(true);
    const result = await session.exportNow({ picturesConfirmed: true })
      .catch((): ClipExportResult => ({ ok: false, code: "failed", message: null }));
    const current = now.current;
    if ((pictures || current.session.thenMakeFile) && (result.ok || result.code !== "offline")) current.session.setThenMakeFile(false);
    if (result.ok) {
      const { jobId } = result;
      const again = result.reused && askedFiles(userId).some((f) => f.jobId === jobId && f.state === "handed");
      // Picture jobs replace the base before the export. Never sign edits that arrived after the request.
      const fingerprint = current.session.changes === session.changes ? await fingerprintOf(current.inputs) : null;
      rememberOrder(current.session, jobId, fingerprint);
      rememberAsked(userId, { jobId, projectId: session.projectId });
      if (current.session.latestFile?.state !== "ready" || current.session.latestFile.jobId !== jobId) clipStarted();
      setAnswer({ given: { jobId, again, fingerprint }, changes: session.changes });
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
    if (placing || !byItself.wanted || status !== "ready" || !baseJobId || tried.current === baseJobId
      || model.conflict || session.puttingPicturesIn || session.thenMakeFile || !captions.length) return;
    tried.current = baseJobId;
    // pendingEditBanner also covers drafts with no individual change marks and unfilled external windows.
    if (session.latestFile || session.project?.activeExportJobId || session.agentChanges || editor?.pendingEditBanner
      || session.changes || captions.some(({ text }) => !text.trim()) || editor?.firstEmptyCaption?.() != null) return;
    trackEvent("editor_auto_export_triggered", { status: "started", properties: { surface: surface(), jobId: baseJobId } });
    void start();
  }, [placing, input.byItself.wanted, status, session.baseJobId, session.captions.length, model.conflict, puttingPicturesIn, session.thenMakeFile, start]);

  // Follow an order from this visit or one the browser still has outstanding after a reload.
  const given = answer?.given;
  const order = given && "jobId" in given ? given : null;
  const [verified, setVerified] = useState<{ inputs: FileInputs; fingerprint: string } | null>(null);
  useEffect(() => {
    if (!order?.fingerprint || !inputs) return;
    let active = true;
    void fingerprintOf(inputs).then(hash => {
      if (active && hash && hash === order.fingerprint) setVerified({ inputs, fingerprint: hash });
    });
    return () => { active = false; };
  }, [inputs, order]);
  const edited = !verified || verified.inputs !== inputs || verified.fingerprint !== order?.fingerprint;
  const delivered = useRef<Answer["given"] | null>(null);
  const recovered = useRef<string | null>(null);
  const follow = useEffectEvent(() => {
    if (asking || !latestFile || status !== "ready") return;
    const { jobId, state } = latestFile;
    if (!order || order.jobId !== jobId) {
      if ((given && "step" in given) || recovered.current === jobId) return;
      const file = askedFiles(userId).find((f) => f.projectId === projectId && f.jobId === jobId);
      if (!file) return;
      const fingerprint = readOrder(session, jobId);
      if (file.state === "handed" && fingerprint === null) return;
      recovered.current = jobId;
      setAnswer({ given: { jobId, again: false, fingerprint }, changes: 0 });
      return;
    }
    if (state !== "ready" || !resolveStudioHandoffVideoUrl(latestFile.videoUrl) || delivered.current === order) return;
    delivered.current = order;
    recovered.current = jobId;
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

  // Polls replace latestFile even when neither the phase nor the percentage has changed.
  const making = latestFile?.state === "making";
  const percent = latestFile?.percent ?? null;
  const finished = making ? null : latestFile;
  const state = useMemo((): TimelineExportState => {
    if (puttingPicturesIn || (asking && waits)) return { step: "pictures" };
    if (asking) return { step: "making", percent: null };
    if (making) return { step: "making", percent };
    if (given && "step" in given) return given;
    if (!order) return { step: "ask", note: null };
    if (finished?.jobId !== order.jobId) return { step: "ask", note: "คลิปนี้ถูกแก้จากที่อื่น ดูแล้วกดอีกครั้ง" };
    if (finished.state === "failed" || !finished.videoUrl || !resolveStudioHandoffVideoUrl(finished.videoUrl)) {
      return { step: "failed", words: finished.message ?? FAILED, plans: finished.errorCode === "duration_exceeded" };
    }
    if (edited) return CHANGED;
    const { videoUrl } = finished;
    return {
      step: "ready", again: () => give(finished, "clip"),
      tiktokSound: resolveStudioHandoffVideoUrl(finished.tiktokSoundVideoUrl) ? () => give(finished, "tiktok_sound") : null,
      schedulePost: socialPost ? () => schedulePost(socialPost, videoUrl, now.current.model.say) : null,
      followUp: { ...(pending ? { available: false, reason: "กำลังเริ่มตอนต่อไป" } : CAN), run: followUp },
      changeOrder: () => setAnswer(null),
    };
  }, [edited, asking, followUp, give, given, finished, making, percent, order, pending, puttingPicturesIn, socialPost, waits]);

  const isMaking = asking || puttingPicturesIn || latestFile?.state === "making";
  const { isOn } = model.music;
  return useMemo(() => ({
    isOpen, open, close, state, hasMusic: isOn, withoutMusicToo,
    start: { ...(placing ? { available: false, reason: PLACING } : isMaking ? { available: false, reason: "กำลังทำไฟล์อยู่" } : CAN), run: () => { void start(); } },
    handedOver, expiringGrant,
  }), [close, expiringGrant, handedOver, isMaking, isOn, isOpen, open, placing, start, state, withoutMusicToo]);
};

const OVER_IT = ["save-failed", "offline"];
/** A closed box must still explain why no file came. An edit after delivery is quiet. */
export function withExportNotice(notices: TimelineNotice[], { isOpen, state, open }: TimelineExport, closed: (() => void) | null): TimelineNotice[] {
  if (isOpen || !closed || state === CHANGED) return notices;
  const words = state.step === "ask" ? state.note : state.step === "empty-caption" ? "มีซับที่ยังว่างอยู่"
    : "words" in state ? state.words : null;
  if (!words) return notices;
  const notice: TimelineNotice = {
    id: state.step === "pictures-later" ? "pictures-later" : "export", tone: "trouble", words, dismiss: closed,
    buttons: [{ name: "เปิดดู", ...CAN, run: open }],
  };
  // The general offline strip has no action. Put the export-specific offline answer first.
  const place = words === OFFLINE ? 0 : notices.findLastIndex(({ id }) => OVER_IT.includes(id)) + 1;
  return [...notices.slice(0, place), notice, ...notices.slice(place)];
}
