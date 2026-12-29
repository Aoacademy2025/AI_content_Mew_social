"use client";

/**
 * เฟสแต่งซับ (สเต็ป 3, จอ 4b) — P6a: การ์ดซับซ้าย (แก้ข้อความได้) + preview กลางพร้อม
 * ซับสดตามสไตล์ + แผงคุมซับขวา + "ส่งออกวิดีโอ" (burn ผ่าน render path เดิม — ฟรี
 * เพราะ base render จ่ายแล้ว isBurnAlreadyPaid) · timeline หลายแทร็ก = P6b
 *
 * state/logic ทั้งหมดอยู่ใน usePostPhaseEditor (ใช้ร่วมกับ PostPhaseMobile) — ไฟล์นี้
 * เป็นเลย์เอาต์ desktop 3 คอลัมน์ (การ์ดซับ | preview | คุมซับ) + timeline ล้วน ๆ
 */

import {
  ArrowDownToLine, CheckCircle2, Download, Loader2, Move, Pencil, Plus, Redo2, Sparkles, Trash2, Undo2, Volume2, VolumeX,
} from "lucide-react";
import { toast } from "sonner";
import { activeStylePacks, type ActiveStylePackId } from "@/lib/style-pack-catalog";
import { featuredMotionThemes, type MotionThemeId } from "@/lib/motion-broll-catalog";
import {
  buildHeroSocialHandoffUrl,
  buildSocialPostCaptionPack,
  buildWeeklySeriesHref,
  HERO_AI_SOCIAL_SCHEDULER_URL,
} from "@/lib/social-post-handoff";
import { OpeningReview } from "./OpeningReview";
import { useStudioLook } from "@/lib/use-studio-look";
import { color, font, radius } from "./tokens";
import { BtnPrimary, BtnSecondary, BtnGhost, Card, GroupLabel, Segmented } from "./ui";
import {
  V2_QUICK_STYLES, PRESETS_DATA, EFFECTS_DATA, FONTS_LIST, subtitleFontOption,
  EDITABLE_EFFECT_PRESETS_DATA, BUILT_IN_EFFECT_PRESETS_DATA,
  V2_TEXT_COLORS, V2_ACCENT_COLORS,
  LOCKED_EFFECT_PRESETS, LOCKED_COLOR_PRESETS, LOCKED_ACCENT_PRESETS,
  V2_CARD_LEN_OPTIONS, resolveV2FontWeight, type V2CardLen, type V2FontWeight,
} from "./subtitle-style";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SubmitExportInput, V2JobState } from "./useV2Job";
import { TimelinePanel } from "./TimelinePanel";
import { EditorPanelLayout } from "./EditorPanelLayout";
import { avatarFadeApplies } from "@/lib/avatar-fade";
import { V2CaptionOverlay } from "./V2CaptionOverlay";
import { AvatarAdjustOverlay } from "./AvatarAdjustOverlay";
import { usePostPhaseEditor } from "./usePostPhaseEditor";
import type { WebPendingEdit } from "./pending-edit-view";
import type { SubtitleSaveQueue } from "./subtitle-save-queue";
import { LogoOverlayControls } from "./LogoOverlayControls";
import type { LogoEntitlementState } from "@/lib/logo-entitlement";
import { LogoOverlayPreview } from "./LogoOverlayPreview";
import { StagedBrollPreview } from "./StagedBrollPreview";
import { EditorStylePresetShelf } from "./EditorStylePresetShelf";
import {
  BrollWindowInspector,
  PendingBrollChangesDialog,
  PicturesFirst,
  WindowEditsBottomBar,
} from "./BrollWindowInspector";
import type { MeData } from "@/lib/use-me";
import type { BrollRegionPreference } from "@/lib/broll-preferences";
import type { ProjectStylePack } from "./project-style-pack";
import { trackEvent } from "@/lib/client-telemetry";
import type { LogoOverlayConfig } from "@/lib/logo-overlay";
import type { EditorLayerVisibility } from "@/lib/editor-layer-visibility";
import { HeadlineHookControls } from "./HeadlineHookControls";
import { HeadlineHookPreview } from "./HeadlineHookPreview";
import { StatCardPreview, StatCardToggleBadge, StatCardToggleHint } from "./StatCardPreview";
import type { HeadlineHookConfig } from "@/lib/headline-hook";
import type { BackgroundMusicEdit } from "@/lib/background-music";
import { BackgroundMusicControls } from "./BackgroundMusicControls";
import type { SubtitleStylePresetConfig } from "@/lib/editor-style-preset-contract";
import type { EditorNarrativeSourceKind } from "@/lib/editor-default-draft";
import { SaveProjectLookPrompt } from "./SaveProjectLookPrompt";
import { SubtitleDraftRestoreBanner } from "./SubtitleDraftRestoreBanner";
import { SubtitleQaInlineBanner } from "./SubtitleQaInlineBanner";
export { SubtitleQaInlineBanner } from "./SubtitleQaInlineBanner";
import { FirstClipExportedViewSignal } from "@/components/convert/first-clip-exported-view-signal";
import { GrantExpiryBanner } from "@/components/billing/grant-expiry-banner";
import { emitFirstClipViewed } from "@/lib/first-clip-convert-events";
import { trackClipDownload } from "@/lib/clip-download-telemetry";

function fmtMs(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const BROLL_WINDOW_EDIT = process.env.NEXT_PUBLIC_BROLL_WINDOW_EDIT === "1";

export function PostPhase({
  job,
  script,
  onExportJob,
  onAdoptJob,
  onNewProject,
  onPreviewError,
  projectId,
  accountId,
  narrativeSourceKind,
  logoOverlay,
  onLogoOverlayChange,
  initialSubtitleConfig,
  brandLibraryAllowed,
  layerVisibility,
  onLayerVisibilityChange,
  headlineHook,
  onHeadlineHookChange,
  backgroundMusic,
  onBackgroundMusicChange,
  voiceVolume,
  onVoiceVolumeChange,
  logoEligible,
  logoEntitlement,
  logoEntitlementStalled,
  logoEntitlementRetrying,
  retryEntitlement,
  projectSaveStatus,
  onRetryProjectSave,
  canRunProjectOperation,
  internalAiTester,
  sceneRerollEnabled,
  sceneRerollUnavailableReason,
  starterImageAllowance,
  expiringGrant,
  downloadFilename,
  brollRegionPreference,
  projectStylePack,
  initialTemplateId,
  onTemplateSelect,
  pendingEdit,
  onReloadPendingEdit,
  subtitleSave,
  savePictures,
  pendingEditUnread,
  autoExportOnReady,
  onAutoExportTriggered,
}: {
  job: V2JobState; script: string;
  onExportJob: (input: SubmitExportInput) => Promise<{ ok: boolean; message?: string; staleRevision?: boolean }>;
  onAdoptJob: (next: { id: string; projectId?: string | null; contentPreflightId?: string | null }) => void; onNewProject: () => void;
  onPreviewError: () => void;
  projectId: string | null;
  accountId: string | null;
  narrativeSourceKind: EditorNarrativeSourceKind;
  logoOverlay?: LogoOverlayConfig;
  onLogoOverlayChange: (next: LogoOverlayConfig | undefined) => void;
  initialSubtitleConfig?: SubtitleStylePresetConfig;
  brandLibraryAllowed: boolean;
  layerVisibility: EditorLayerVisibility;
  onLayerVisibilityChange: (
    next: EditorLayerVisibility | ((current: EditorLayerVisibility) => EditorLayerVisibility)
  ) => void;
  headlineHook?: HeadlineHookConfig;
  onHeadlineHookChange: (next: HeadlineHookConfig | undefined) => void;
  backgroundMusic?: BackgroundMusicEdit;
  onBackgroundMusicChange?: (next: BackgroundMusicEdit | undefined, mirror?: BackgroundMusicEdit) => void;
  voiceVolume?: number;
  onVoiceVolumeChange?: (next: number | undefined) => void;
  logoEligible: boolean;
  logoEntitlement: LogoEntitlementState;
  /** HERO-17: the automatic retry ladder is spent, so the panel must offer a manual one. */
  logoEntitlementStalled: boolean;
  logoEntitlementRetrying: boolean;
  retryEntitlement: () => void;
  projectSaveStatus: "idle" | "saving" | "saved" | "error";
  onRetryProjectSave: () => void;
  canRunProjectOperation?: () => boolean;
  internalAiTester: boolean;
  sceneRerollEnabled: boolean;
  sceneRerollUnavailableReason?: string;
  starterImageAllowance?: MeData["starterAiImageAllowance"];
  expiringGrant?: MeData["expiringGrant"];
  downloadFilename: string;
  brollRegionPreference?: BrollRegionPreference;
  projectStylePack?: ProjectStylePack | null;
  initialTemplateId?: ActiveStylePackId | null;
  onTemplateSelect?: (next: ActiveStylePackId | undefined) => void;
  pendingEdit?: WebPendingEdit | null;
  onReloadPendingEdit?: () => Promise<WebPendingEdit | null>;
  subtitleSave?: SubtitleSaveQueue | null;
  /** Both only for who comes from a clip's page in the new look: see `usePostPhaseEditor`. */
  savePictures?: boolean;
  pendingEditUnread?: boolean;
  autoExportOnReady?: boolean;
  onAutoExportTriggered?: () => void;
}) {
  const [rightTab, setRightTab] = useState<"hook" | "subtitle" | "logo" | "music">("hook");
  const [motionLaunch, setMotionLaunch] = useState<{ themeId: MotionThemeId; requestKey: number } | null>(null);
  const rightTabsId = useId();
  const logoPanelOpenedRef = useRef(false);
  const fullBrollEditEnabled = BROLL_WINDOW_EDIT || internalAiTester;
  const brollEditEnabled = fullBrollEditEnabled || sceneRerollEnabled;
  const featuredMotionList = useMemo(() => featuredMotionThemes(), []);
  const ed = usePostPhaseEditor(job, script, {
    onExportJob,
    onAdoptJob,
    onNewProject,
    projectId,
    accountId,
    narrativeSourceKind,
    logoOverlay,
    onLogoOverlayChange,
    initialSubtitleConfig,
    initialTemplateId,
    onTemplateSelect,
    layerVisibility,
    onLayerVisibilityChange,
    headlineHook,
    onHeadlineHookChange,
    backgroundMusic,
    onBackgroundMusicChange,
    voiceVolume,
    onVoiceVolumeChange,
    logoEligible,
    projectSaveStatus,
    onRetryProjectSave,
    canRunProjectOperation,
    surface: "desktop",
    brollEditAvailable: brollEditEnabled,
    pendingEdit,
    onReloadPendingEdit,
    subtitleSave,
    savePictures,
    pendingEditUnread,
    autoExportOnReady,
    onAutoExportTriggered,
  });
  const newLook = useStudioLook(false) === "poster";
  const { pendingBrollEditCount, applyingWindowsLabel, applyingWindows } = ed;
  const { plannedStatCards, headlineHook: previewTitle } = ed;
  const picturesWait = brollEditEnabled && pendingBrollEditCount > 0;
  const picturesFirst = newLook && picturesWait;
  const handleRightTabChange = (next: "hook" | "subtitle" | "logo" | "music") => {
    setRightTab(next);
    if (next === "logo" && !logoPanelOpenedRef.current) {
      logoPanelOpenedRef.current = true;
      trackEvent("logo_overlay_panel_opened", { properties: { surface: "desktop" } });
    }
  };
  // The full editor remains behind its legacy gate. Brand Visual V1 exposes
  // only Scene Reroll, without enabling Stock-to-AI or raw-prompt controls.
  const editedWindowIndices = useMemo(() => new Set(ed.windowEdits.keys()), [ed.windowEdits]);
  const canQuickLaunchMotion = fullBrollEditEnabled && ed.brollTimelineSpans.length > 0;

  useEffect(() => {
    if (ed.selectedWindow == null) setMotionLaunch(null);
  }, [ed.selectedWindow]);

  function handleQuickLaunchMotionTheme(themeId: MotionThemeId) {
    if (!canQuickLaunchMotion || ed.applyingWindows) return;
    const targetSpan =
      (ed.selectedWindow != null ? ed.brollTimelineSpans.find((s) => s.index === ed.selectedWindow) : null) ??
      ed.brollTimelineSpans.find((s) => ed.timeMs >= s.startMs && ed.timeMs < s.endMs) ??
      ed.brollTimelineSpans[0];
    if (!targetSpan) return;
    trackEvent("motion_broll_quick_cta_clicked", {
      properties: { themeId, surface: "post-phase" },
    });
    setMotionLaunch((prev) => ({ themeId, requestKey: (prev?.requestKey ?? 0) + 1 }));
    ed.setSelectedWindow(targetSpan.index);
  }
  const disabledWindowIndices = new Set<number>();
  const brollEntries = (ed.previewConfig as { bgVideos?: unknown } | null)?.bgVideos;
  if (Array.isArray(brollEntries)) {
    brollEntries.forEach((_entry, index) => {
      if (!ed.isBrollWindowEnabled(index)) disabledWindowIndices.add(index);
    });
  }

  if (ed.exp.phase === "done") {
    const exportedUrl = ed.exp.url;
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
        <FirstClipExportedViewSignal />
        {expiringGrant ? (
          <div className="w-full max-w-[560px]">
            <GrantExpiryBanner grant={expiringGrant} surface="post-export" compact />
          </div>
        ) : null}
        <div className="w-full max-w-[560px]">
          <SubtitleQaInlineBanner output={job.output} />
        </div>
        <div className="flex items-center gap-2">
          <CheckCircle2 size={18} color={color.success} />
          <span style={{ font: `600 16px ${font.heading}`, color: color.success }}>ส่งออกสำเร็จ — อยู่ใน Gallery แล้ว</span>
        </div>
        <video src={exportedUrl} controls playsInline className="max-h-[52vh]" style={{ borderRadius: radius.cardLg, border: `1px solid ${color.cardBorder}`, aspectRatio: "9/16" }} />
        <div className="flex flex-wrap items-center justify-center gap-3">
          <a href={exportedUrl} download={downloadFilename} onClick={() => { emitFirstClipViewed(); trackClipDownload({ surface: "post_desktop", kind: "clip", jobId: job.jobId, videoId: job.output?.videoId }); }}>
            <BtnPrimary><span className="flex items-center gap-2"><Download size={14} /> ดาวน์โหลด</span></BtnPrimary>
          </a>
          {(ed.exp.tiktokSoundUrl || job.output?.tiktokSoundVideoUrl) ? (
            <a
              href={ed.exp.tiktokSoundUrl ?? job.output?.tiktokSoundVideoUrl ?? exportedUrl}
              download={downloadFilename.replace(/\.mp4$/i, "-forTikTokSound.mp4")}
              onClick={() => { emitFirstClipViewed(); trackClipDownload({ surface: "post_desktop", kind: "tiktok_sound", jobId: job.jobId, videoId: job.output?.videoId }); }}
            >
              <BtnSecondary>
                <span className="flex items-center gap-2">
                  <Download size={14} /> ดาวน์โหลดไฟล์ TikTok (ไร้เพลง)
                </span>
              </BtnSecondary>
            </a>
          ) : null}
          <BtnSecondary
            onClick={() => {
              emitFirstClipViewed();
              const cleanTitle = downloadFilename.replace(/\.(mp4|mov)$/i, "");
              const lastCapEndMs = ed.captions.length > 0
                ? ed.captions[ed.captions.length - 1]!.endMs + (ed.tailHoldMs ?? 0)
                : 0;
              const rawDurationMs = Math.max(lastCapEndMs, job.output?.preview?.audioDurationMs ?? 0);
              const durationSec = rawDurationMs > 0 ? Math.round(rawDurationMs / 1000) : undefined;
              const handoffInput = {
                videoUrl: exportedUrl,
                title: cleanTitle,
                script,
                headline: ed.headlineHook?.headline,
                durationSec,
              };
              const pack = buildSocialPostCaptionPack(handoffInput);
              const handoffUrl = buildHeroSocialHandoffUrl(handoffInput);
              void navigator.clipboard?.writeText(pack.captionText).catch(() => {});
              toast.success(
                handoffUrl !== HERO_AI_SOCIAL_SCHEDULER_URL
                  ? "ส่งวิดีโอและแคปชันไปยังหน้าตั้งเวลาโพสต์ Hero AI แล้ว"
                  : "คัดลอกแคปชันพร้อมแฮชแท็กแล้ว · กำลังเปิดหน้าตั้งเวลาโพสต์",
              );
              window.open(handoffUrl, "_blank", "noopener,noreferrer");
            }}
          >
            ตั้งเวลาโพสต์ลงโซเชียล (Hero AI)
          </BtnSecondary>
          <a href="/videos" onClick={emitFirstClipViewed}><BtnSecondary>ดูใน Gallery</BtnSecondary></a>
          <a href={buildWeeklySeriesHref({ script, headline: ed.headlineHook?.headline })} onClick={emitFirstClipViewed}>
            <BtnSecondary>ต่อยอดซีรีส์รายสัปดาห์ (Hero Script)</BtnSecondary>
          </a>
          <BtnGhost onClick={() => ed.setExp({ phase: "idle" })}>แก้ซับต่อ &amp; ส่งออกใหม่</BtnGhost>
          <BtnGhost onClick={ed.requestNewProject}>เริ่มโปรเจกต์ใหม่</BtnGhost>
        </div>
      </main>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <SaveProjectLookPrompt projectId={projectId} videoJobId={job.jobId} brandLibraryAllowed={brandLibraryAllowed} />
      <SubtitleQaInlineBanner output={job.output} />
      {ed.pendingEditBanner && (
        <div className="px-5 py-2" style={{ fontSize: 11.5, color: color.warningText, background: color.bg1, borderBottom: `1px solid ${color.cardBorder}` }}>
          {ed.pendingEditBanner}
        </div>
      )}
      <SubtitleDraftRestoreBanner
        draft={ed.restorableSubtitleDraft}
        onRestore={ed.restoreSubtitleDraft}
        onDiscard={ed.discardSubtitleDraft}
      />
      {ed.exp.phase === "error" && (
        <div className="px-5 py-2" style={{ fontSize: 11.5, color: color.danger, borderBottom: `1px solid ${color.cardBorder}` }}>
          {ed.exp.message} — <button onClick={() => ed.setExp({ phase: "idle" })} style={{ color: color.link, background: "none", border: "none", cursor: "pointer", padding: 0 }}>ลองใหม่</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 overflow-x-auto">
        <EditorPanelLayout>
        {/* ── ซ้าย: การ์ดซับ ── */}
        <aside className="flex min-h-0 shrink-0 flex-col" style={{ width: "var(--editor-left-width)", borderRight: `1px solid ${color.cardBorder}`, background: color.bg1 }}>
          <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-3">
            <GroupLabel>การ์ดซับ ({ed.captions.length})</GroupLabel>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => ed.undoCaptions()}
                disabled={ed.historyLen === 0}
                aria-label="เลิกทำการแก้ซับ"
                title="เลิกทำ (Ctrl/⌘+Z)"
                className="flex h-8 w-8 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: "none",
                  border: `1px solid ${color.cardBorder}`,
                  color: ed.historyLen > 0 ? color.textSecondary : color.textFaintest,
                  cursor: ed.historyLen > 0 ? "pointer" : "default",
                  opacity: ed.historyLen > 0 ? 1 : 0.45,
                  outlineColor: color.primary300,
                }}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                onClick={ed.redoCaptions}
                disabled={ed.redoLen === 0}
                aria-label="ทำซ้ำการแก้ซับ"
                title="ทำซ้ำ (Ctrl/⌘+Shift+Z)"
                className="flex h-8 w-8 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: "none",
                  border: `1px solid ${color.cardBorder}`,
                  color: ed.redoLen > 0 ? color.textSecondary : color.textFaintest,
                  cursor: ed.redoLen > 0 ? "pointer" : "default",
                  opacity: ed.redoLen > 0 ? 1 : 0.45,
                  outlineColor: color.primary300,
                }}
              >
                <Redo2 size={14} />
              </button>
            </div>
          </div>
          <div onScroll={ed.onListScroll} className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3">
            {ed.captions.map((c, i) => (
              <div
                key={`${i}-${c.startMs}`}
                ref={(el) => { ed.cardRefs.current[i] = el; }}
                onClick={() => {
                  ed.setSelected(i);
                  ed.setFollow(true);
                  if (!c.text.trim()) ed.setEditingIdx(i);
                  const v = ed.videoRef.current;
                  if (v) v.currentTime = c.startMs / 1000 + 0.01;
                }}
                style={{ cursor: "pointer" }}
              >
                <Card
                  data-caption-card={i === ed.selected || i === ed.activeIdx ? "selected" : ""}
                  selected={i === ed.selected || i === ed.activeIdx}
                  style={i === ed.activeIdx ? { boxShadow: `inset 2.5px 0 0 ${color.primary300}` } : undefined}
                >
                  <div className="flex items-center justify-between" style={{ fontSize: 10.5 }}>
                    <span style={{ color: i === ed.selected || i === ed.activeIdx ? color.primary300 : color.textFaint }}>
                      {fmtMs(c.startMs)}–{fmtMs(c.endMs)}{c.tag === "hook" ? " · HOOK" : c.tag === "cta" ? " · CTA" : ""}
                    </span>
                    <button
                      onClick={(e) => { e.stopPropagation(); ed.setSelected(i); ed.setEditingIdx(ed.editingIdx === i ? null : i); }}
                      style={{ background: "none", border: "none", cursor: "pointer", color: color.textFaint, padding: 2 }}
                      aria-label="แก้ข้อความ"
                    >
                      <Pencil size={11} strokeWidth={1.7} />
                    </button>
                  </div>
                  {ed.editingIdx === i ? (
                    <textarea
                      autoFocus
                      value={c.text}
                      onChange={(e) => ed.setCaptions((caps) => caps.map((cc, ci) => ci === i ? { ...cc, text: e.target.value } : cc))}
                      onBlur={() => {
                        ed.commitCaptionText();
                        ed.setEditingIdx(null);
                      }}
                      placeholder="พิมพ์ข้อความซับ"
                      className="mt-1 w-full resize-none bg-transparent outline-none"
                      rows={2}
                      style={{ fontSize: 12, lineHeight: 1.5, color: color.text, border: `1px solid ${color.selectedBorder}`, borderRadius: 8, padding: "4px 6px" }}
                    />
                  ) : (
                    <div
                      data-caption-card-empty={!c.text.trim() ? "true" : undefined}
                      style={{
                        fontSize: 12,
                        lineHeight: 1.5,
                        marginTop: 4,
                        color: c.text.trim()
                          ? (i === ed.selected ? color.text : color.textSecondary)
                          : color.primary300,
                        fontStyle: c.text.trim() ? "normal" : "italic",
                      }}
                    >
                      {c.text.trim() ? c.text : "กล่องใหม่ — คลิกเพื่อพิมพ์"}
                    </div>
                  )}
                </Card>
              </div>
            ))}
            {!ed.follow && (
              <button
                onClick={ed.resumeFollow}
                className="sticky bottom-1 z-10 mx-auto flex shrink-0 items-center gap-1.5"
                style={{
                  padding: "5px 12px", borderRadius: radius.pill,
                  background: color.selectedBg, border: `1px solid ${color.selectedBorder}`,
                  color: color.primary300, fontSize: 11, cursor: "pointer",
                  backdropFilter: "blur(6px)",
                }}
              >
                <ArrowDownToLine size={11} strokeWidth={2} /> ตามซับที่กำลังเล่น
              </button>
            )}
          </div>
          <div className="flex shrink-0 flex-col gap-2 p-3" style={{ borderTop: `1px solid ${color.cardBorder}`, boxShadow: "0 -10px 24px rgba(0,0,0,.18)" }}>
            <div className="flex gap-2">
              <button
                type="button"
                data-caption-action="add"
                onClick={ed.insertCaptionAtPlayhead}
                disabled={!ed.canInsertCaption}
                title={ed.canInsertCaption ? "เพิ่มการ์ดซับที่ตำแหน่ง Playhead" : (ed.insertCaptionBlockedReason ?? undefined)}
                className="flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: color.tintFaint,
                  border: `1px dashed ${color.selectedBorderStrong}`,
                  color: color.primary300,
                  fontSize: 11,
                  cursor: ed.canInsertCaption ? "pointer" : "default",
                  opacity: ed.canInsertCaption ? 1 : 0.45,
                  outlineColor: color.primary300,
                }}
              >
                <Plus size={13} /> เพิ่มที่ Playhead
              </button>
              <button
                type="button"
                data-caption-action="delete"
                onClick={ed.deleteSelectedCaption}
                disabled={ed.captions.length <= 1}
                aria-label="ลบกล่องซับที่เลือก"
                title={ed.captions.length <= 1 ? "ต้องเหลืออย่างน้อย 1 กล่องซับ" : "ลบกล่องซับที่เลือก"}
                className="flex h-9 w-9 items-center justify-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: "rgba(248,113,113,.06)",
                  border: "1px solid rgba(248,113,113,.24)",
                  color: color.danger,
                  cursor: ed.captions.length <= 1 ? "default" : "pointer",
                  opacity: ed.captions.length <= 1 ? 0.4 : 1,
                  outlineColor: color.danger,
                }}
              >
                <Trash2 size={14} />
              </button>
            </div>
            <div className="flex gap-2">
              <button onClick={ed.mergeSelected} className="flex-1" style={{ padding: "7px 0", borderRadius: 9, background: "none", border: `1px solid ${color.cardBorder}`, color: color.textSecondary, fontSize: 11, cursor: "pointer" }}>
                รวมกับใบถัดไป
              </button>
              <button onClick={ed.splitSelected} className="flex-1" style={{ padding: "7px 0", borderRadius: 9, background: "none", border: `1px solid ${color.cardBorder}`, color: color.textSecondary, fontSize: 11, cursor: "pointer" }}>
                แยกการ์ด
              </button>
            </div>
          </div>
        </aside>

        {/* ── กลาง: preview + ซับสด ── */}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-2.5 overflow-hidden p-4" style={{ background: color.bg0 }}>
          <div className="flex min-h-0 w-full flex-1 items-center justify-center">
            <div
              className="relative"
              data-video-preview-frame="true"
              style={{ height: "min(100%, 640px)", aspectRatio: "9/16", containerType: "size" }}
            >
              <video
                ref={ed.videoRef}
                src={ed.previewVideoUrl}
                controls
                playsInline
                onTimeUpdate={(e) => ed.setTimeMs(e.currentTarget.currentTime * 1000)}
                onPlay={() => ed.setPlaying(true)}
                onPause={() => ed.setPlaying(false)}
                onVolumeChange={(e) => ed.onPreviewVideoVolumeChange(e.currentTarget)}
                onLoadedMetadata={ed.syncPreviewVideoAudio}
                onError={onPreviewError}
                className="h-full w-full object-cover"
                style={{ borderRadius: radius.cardLg, border: `1px solid ${color.cardBorder}` }}
              />
              <StagedBrollPreview
                config={ed.previewConfig}
                transition={ed.brollTransitionDefault}
                timeMs={ed.timeMs}
                playing={ed.playing}
                spans={ed.brollTimelineSpans}
                edits={ed.windowEdits}
                videoRef={ed.videoRef}
              />
              <LogoOverlayPreview
                value={logoOverlay}
                asset={ed.logo.asset}
                visible={ed.layerVisibility.logo}
              />
              <HeadlineHookPreview
                hook={ed.headlineHook}
                totalDurationMs={ed.titleClipMs}
                videoRef={ed.videoRef}
                playing={ed.playing}
                onTopPercent={(topPercent) => ed.setHeadlineHook({ topPercent })}
              />
              <StatCardPreview
                cards={ed.plannedStatCards}
                videoRef={ed.videoRef}
                timeMs={ed.timeMs}
                playing={ed.playing}
                fontFamily={ed.cfg.fontFamily}
              />
              {ed.layerVisibility.subtitles && (
                /* เส้นไกด์ตำแหน่งซับ */
                <div className="pointer-events-none absolute left-2 right-2" style={{ top: `${ed.cfg.verticalPos}%`, borderTop: "1px dashed rgba(255,255,255,.25)" }} />
              )}
              {/* ซับสด — renderer เดียวกับไฟล์ burn (WYSIWYG) + ลากปรับตำแหน่งได้ */}
              <V2CaptionOverlay
                captions={ed.layerVisibility.subtitles ? ed.captions : []}
                overrides={ed.overrides}
                cfg={ed.cfg}
                videoRef={ed.videoRef}
                playing={ed.playing}
                onVerticalPos={(p) => ed.set("verticalPos", p)}
                suppressUntilMs={ed.subtitleSuppressionEndMs}
                motionCards={ed.motionCards}
                statCards={plannedStatCards}
                headlineHook={previewTitle}
                words={ed.preview?.words}
                clipMs={ed.titleClipMs}
              />
              {ed.adjustingAvatar && ed.canAdjustAvatar && ed.preview && (
                <AvatarAdjustOverlay
                  avatarId={ed.preview.avatarModel!}
                  avatarMode={ed.preview.avatarMode!}
                  introSecs={ed.preview.avatarIntroSecs ?? 5}
                  tailSecs={ed.preview.avatarTailSecs ?? 5}
                  avatarVideoUrl={ed.preview.avatarVideoUrl!}
                  tailAvatarUrl={ed.preview.tailAvatarUrl ?? null}
                  bgVideoUrl={ed.compositeBaseUrl!}
                  logoOverlay={logoOverlay}
                  logoAsset={ed.logo.asset}
                  logoVisible={ed.layerVisibility.logo}
                  jobId={job.jobId}
                  onClose={() => ed.setAdjustingAvatar(false)}
                  onDone={(url) => {
                    ed.setBaseUrl(url);
                    ed.setAdjustingAvatar(false);
                    const v = ed.videoRef.current;
                    if (v) { v.load(); v.currentTime = 0; }
                  }}
                />
              )}
              {(ed.exp.phase === "burning" || ed.exp.phase === "saving") && (
                <div className="absolute inset-0 flex items-center justify-center" style={{ background: "rgba(10,10,16,.55)", borderRadius: radius.cardLg }}>
                  <Loader2 size={22} className="animate-spin" color={color.primary300} />
                </div>
              )}
            </div>
          </div>
          {!ed.adjustingAvatar && (
            <div
              data-preview-audio-controls="desktop"
              className="flex shrink-0 items-center gap-2.5 px-3 py-1.5"
              style={{
                borderRadius: radius.pill,
                background: color.bg1,
                border: `1px solid ${ed.previewMuted ? "rgba(251,191,36,.32)" : color.cardBorder}`,
              }}
            >
              <button
                type="button"
                data-preview-mute-toggle="desktop"
                onClick={ed.togglePreviewMute}
                aria-label={ed.previewMuted ? "เปิดเสียง" : "ปิดเสียง"}
                aria-pressed={ed.previewMuted}
                title={ed.previewMuted ? "เปิดเสียงพรีวิว" : "ปิดเสียงพรีวิว"}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: ed.previewMuted ? "rgba(251,191,36,.12)" : "rgba(255,255,255,.06)",
                  border: `1px solid ${ed.previewMuted ? "rgba(251,191,36,.35)" : color.cardBorder}`,
                  color: ed.previewMuted ? color.warning : color.text,
                  cursor: "pointer",
                  outlineColor: color.primary300,
                }}
              >
                {ed.previewMuted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
              </button>
              <input
                type="range"
                data-preview-volume-slider="desktop"
                min={0}
                max={100}
                step={1}
                value={ed.previewMuted ? 0 : Math.round(ed.previewVolume * 100)}
                onChange={(e) => ed.setPreviewVolume(Number(e.target.value) / 100)}
                aria-label="ระดับเสียงพรีวิว"
                style={{ width: 92, accentColor: color.primary500, cursor: "pointer" }}
              />
              <span
                style={{
                  fontSize: 11,
                  color: ed.previewMuted ? color.warning : color.textSecondary,
                  fontVariantNumeric: "tabular-nums",
                  minWidth: 44,
                  textAlign: "right",
                  whiteSpace: "nowrap",
                }}
              >
                {ed.previewMuted ? "ปิดเสียง" : `${Math.round(ed.previewVolume * 100)}%`}
              </span>
              {ed.backgroundMusic.changed && ed.backgroundMusic.available && (
                <span
                  style={{
                    fontSize: 10,
                    padding: "1px 7px",
                    borderRadius: radius.pill,
                    background: "rgba(244,114,182,.12)",
                    border: "1px solid rgba(244,114,182,.30)",
                    color: color.trackMusic,
                    whiteSpace: "nowrap",
                  }}
                >
                  เพลงใหม่
                </span>
              )}
            </div>
          )}
          {ed.previewVideoUrl && !ed.adjustingAvatar && !ed.applyingWindows && ed.exp.phase !== "burning" && ed.exp.phase !== "saving" && (
            <OpeningReview
              key={ed.previewVideoUrl}
              ed={ed}
              onEdit={brollEditEnabled ? index => {
                setMotionLaunch(null);
                ed.setSelectedWindow(index);
              } : undefined}
            />
          )}
        </main>

        {/* ── ขวา: พาดหัว / ซับ / โลโก้ / เพลง ── */}
        <aside className="flex shrink-0 flex-col gap-5 overflow-y-auto p-4" style={{ width: "var(--editor-right-width)", borderLeft: `1px solid ${color.cardBorder}`, background: color.bg1 }}>
          <div
            data-editor-function-tabs="true"
            className="sticky top-0 z-20 -mx-4 -mt-4 px-4 pb-2 pt-4"
            style={{ background: color.bg1, borderBottom: `1px solid ${color.cardBorder}` }}
          >
            <Segmented
              id={rightTabsId}
              semantics="tabs"
              ariaLabel="ตั้งค่าองค์ประกอบวิดีโอ"
              value={rightTab}
              onChange={handleRightTabChange}
              options={[
                { value: "hook", label: "พาดหัว" },
                { value: "subtitle", label: "ซับ" },
                { value: "logo", label: "โลโก้" },
                { value: "music", label: "เพลง" },
              ]}
              style={{ width: "100%", justifyContent: "center" }}
            />
          </div>

          {(rightTab === "hook" || rightTab === "subtitle") && (
            <section
              aria-label="เทมเพลตสไตล์วิดีโอ"
              className="flex flex-col gap-2"
              style={{
                borderRadius: radius.card,
                padding: "10px 11px",
                background: "rgba(255,255,255,.02)",
                border: `1px solid ${color.cardBorder}`,
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5" style={{ font: `600 11.5px ${font.heading}`, color: color.text }}>
                  <Sparkles size={12} strokeWidth={1.8} style={{ color: color.primary300 }} />
                  {newLook ? "เลือกสไตล์ทั้งคลิป" : "เทมเพลตสไตล์วิดีโอ (1 คลิกทั้งคลิป)"}
                </span>
              </div>
              <span style={{ fontSize: 10, color: color.textFaint }}>
                แปลงซับ + ไฮไลต์คำสำคัญ + พาดหัว + เอฟเฟกต์เสียงพร้อมกันทันที
              </span>
              <div data-editor-presets="" className="grid grid-cols-2 gap-1.5">
                {activeStylePacks().map((pack) => {
                  const active = ed.activeTemplateId === pack.id;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      data-post-template-id={pack.id}
                      aria-pressed={active}
                      onClick={() => {
                        ed.applyVideoTemplate(pack.id);
                        toast.success(`ใช้เทมเพลต "${pack.thaiLabel}" ทั้งคลิปแล้ว`);
                      }}
                      className="flex flex-col items-start gap-0.5 text-left"
                      style={{
                        borderRadius: radius.control,
                        padding: "7px 9px",
                        background: active ? color.selectedBg : color.cardBg,
                        border: `1px solid ${active ? color.selectedBorder : color.cardBorder}`,
                        cursor: "pointer",
                        transition: "all 150ms ease",
                      }}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="truncate" style={{ font: `500 11.5px ${font.heading}`, color: color.text }}>
                          {pack.thaiLabel}
                        </span>
                        <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                          {pack.palette.map((hex, idx) => (
                            <span
                              key={`${pack.id}-${idx}`}
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 999,
                                background: hex,
                                border: "1px solid rgba(255,255,255,.22)",
                              }}
                            />
                          ))}
                        </span>
                      </div>
                      <span
                        className="w-full truncate"
                        style={{ fontSize: 9.5, color: active ? color.primary300 : color.textFaint }}
                      >
                        {active ? "กำลังใช้" : pack.tagline}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {(rightTab === "hook" || rightTab === "subtitle") && canQuickLaunchMotion && (
            <section
              aria-label="Motion B-Roll กราฟิกขยับได้ (ใหม่)"
              data-motion-discovery-strip="post-phase"
              className="flex flex-col gap-2"
              style={{
                borderRadius: radius.card,
                padding: "10px 11px",
                background: "rgba(255,255,255,.02)",
                border: `1px solid ${color.cardBorder}`,
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5" style={{ font: `600 11.5px ${font.heading}`, color: color.text }}>
                  <Sparkles size={12} strokeWidth={1.8} style={{ color: color.primary300 }} />
                  Motion B-Roll กราฟิกขยับได้ (ใหม่)
                </span>
                <span
                  style={{
                    padding: "1px 6px",
                    borderRadius: radius.pill,
                    background: color.selectedBg,
                    border: `1px solid ${color.selectedBorder}`,
                    color: color.primary300,
                    fontSize: 9.5,
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                  }}
                >
                  ฟรี 0 เครดิต
                </span>
              </div>
              <span style={{ fontSize: 10, color: color.textFaint }}>
                คลิกเพื่อเปิดแผงโมชันพร้อมธีมที่เลือก — คุมธีมทั้งคลิปหรือปรับทีละฉากได้ทันที
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {featuredMotionList.map((theme) => {
                  const active = ed.selectedWindow != null && motionLaunch?.themeId === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      data-motion-quick-theme-id={theme.id}
                      aria-pressed={active}
                      disabled={Boolean(ed.applyingWindows)}
                      onClick={() => handleQuickLaunchMotionTheme(theme.id)}
                      className="flex flex-col items-start gap-0.5 text-left"
                      style={{
                        borderRadius: radius.control,
                        padding: "7px 9px",
                        background: active ? color.selectedBg : color.cardBg,
                        border: `1px solid ${active ? color.selectedBorder : color.cardBorder}`,
                        cursor: ed.applyingWindows ? "wait" : "pointer",
                        opacity: ed.applyingWindows ? 0.6 : 1,
                        transition: "all 150ms ease",
                      }}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="flex min-w-0 items-center gap-1">
                          <span className="truncate" style={{ font: `500 11.5px ${font.heading}`, color: color.text }}>
                            {theme.shortLabel}
                          </span>
                          {theme.isNew && (
                            <span
                              data-motion-new-badge="true"
                              style={{
                                padding: "0px 5px",
                                borderRadius: radius.pill,
                                background: color.selectedBg,
                                border: `1px solid ${color.selectedBorder}`,
                                color: color.primary300,
                                fontSize: 8.5,
                                fontWeight: 600,
                                lineHeight: 1.45,
                                flexShrink: 0,
                              }}
                            >
                              ใหม่
                            </span>
                          )}
                        </span>
                        <span className="flex shrink-0 items-center gap-0.5" aria-hidden="true">
                          {theme.palette.map((hex, idx) => (
                            <span
                              key={`${theme.id}-${idx}`}
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: 999,
                                background: hex,
                                border: "1px solid rgba(255,255,255,.22)",
                              }}
                            />
                          ))}
                        </span>
                      </div>
                      <span
                        className="w-full truncate"
                        style={{ fontSize: 9.5, color: active ? color.primary300 : color.textFaint }}
                      >
                        {active ? "เปิดแผงแล้ว" : theme.tagline}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {rightTab === "hook" && (
            <div
              id={`${rightTabsId}-hook-panel`}
              role="tabpanel"
              aria-labelledby={`${rightTabsId}-hook-tab`}
            >
              <HeadlineHookControls editor={ed} logoOverlay={logoOverlay} />
            </div>
          )}

          {rightTab === "subtitle" && (
            <div
              id={`${rightTabsId}-subtitle-panel`}
              role="tabpanel"
              aria-labelledby={`${rightTabsId}-subtitle-tab`}
              className="flex flex-col gap-5"
            >
          <EditorStylePresetShelf
            kind="subtitle"
            presets={ed.stylePresets.subtitle}
            loading={ed.stylePresets.loading}
            busy={ed.stylePresets.busy}
            canSave
            onSave={(name) => ed.stylePresets.save("subtitle", name)}
            onApply={ed.stylePresets.apply}
            onRemove={ed.stylePresets.remove}
          />

          {ed.canAdjustAvatar && (
            <section className="flex flex-col gap-2">
              <GroupLabel>อวตาร</GroupLabel>
              <button
                onClick={() => {
                  const v = ed.videoRef.current;
                  if (v) { v.pause(); v.currentTime = 0; }
                  ed.setAdjustingAvatar(true);
                }}
                className="flex items-center justify-center gap-2"
                style={{
                  padding: "9px 0", borderRadius: radius.control, background: color.tint,
                  border: `1px solid ${color.tintBorder}`, color: color.primary300,
                  fontSize: 12, cursor: "pointer",
                }}
              >
                <Move size={13} /> ปรับตำแหน่ง/ขนาดอวตาร (ฟรี)
              </button>
              <span style={{ fontSize: 9.5, color: color.textFaintest }}>
                ตำแหน่งที่บันทึกจะถูกใช้เป็นค่าเริ่มต้นของอวตารนี้ในการเรนเดอร์ครั้งถัดไปด้วย
              </span>
            </section>
          )}

          <section className="flex flex-col gap-2">
            <GroupLabel>ความยาวการ์ดซับ</GroupLabel>
            <Segmented
              value={ed.cardLen}
              onChange={(v) => ed.applyCardLen(v as V2CardLen)}
              options={V2_CARD_LEN_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              style={{ flexWrap: "wrap" }}
            />
            <span style={{ fontSize: 9.5, color: color.textFaintest }}>
              ≤N คำ = ซับสั้นเด้งเร็วแบบ TikTok · เปลี่ยนแล้วจะล้างการรวม/แยก/สีรายการ์ดที่แก้ไว้
            </span>
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>สไตล์แนะนำ</GroupLabel>
            <div className="grid grid-cols-2 gap-2">
              {V2_QUICK_STYLES.map((s) => {
                const active = ed.cfg.preset === s.preset && ed.cfg.effect === s.effect;
                return (
                  <button
                    key={s.key}
                    onClick={() => ed.chooseSubtitles({ preset: s.preset, effect: s.effect })}
                    className="flex flex-col items-start gap-1 text-left"
                    style={{
                      borderRadius: radius.card, padding: "10px 12px",
                      background: active ? color.selectedBg : color.cardBg,
                      border: `1px solid ${active ? color.selectedBorder : color.cardBorder}`,
                      cursor: "pointer", transition: "all 150ms ease",
                    }}
                  >
                    <span style={{ font: `500 12.5px ${font.heading}`, color: color.text }}>{s.label}</span>
                    <span style={{ fontSize: 10, color: active ? color.primary300 : color.textFaint }}>
                      {active ? "กำลังใช้" : s.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>ปรับเอฟเฟกต์ได้ ({EDITABLE_EFFECT_PRESETS_DATA.length})</GroupLabel>
            <div className="grid grid-cols-3 gap-1.5">
              {EDITABLE_EFFECT_PRESETS_DATA.map((p) => (
                <button
                  key={p.value}
                  onClick={() => ed.set("preset", p.value)}
                  style={{
                    borderRadius: 9, padding: "7px 4px", fontSize: 10.5,
                    background: ed.cfg.preset === p.value ? color.selectedBg : color.cardBg,
                    border: `1px solid ${ed.cfg.preset === p.value ? color.selectedBorder : color.cardBorder}`,
                    color: ed.cfg.preset === p.value ? color.primary300 : color.textSecondary,
                    cursor: "pointer", transition: "all 150ms ease",
                    fontFamily: font.body,
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>เอฟเฟกต์ติดมากับสไตล์ ({BUILT_IN_EFFECT_PRESETS_DATA.length})</GroupLabel>
            <div className="grid grid-cols-3 gap-1.5">
              {BUILT_IN_EFFECT_PRESETS_DATA.map((p) => (
                <button
                  key={p.value}
                  onClick={() => ed.set("preset", p.value)}
                  title="สไตล์นี้มีเอฟเฟกต์ในตัว"
                  style={{
                    borderRadius: 9, padding: "7px 4px", fontSize: 10.5,
                    background: ed.cfg.preset === p.value ? color.selectedBg : color.cardBg,
                    border: `1px solid ${ed.cfg.preset === p.value ? color.selectedBorder : color.cardBorder}`,
                    color: ed.cfg.preset === p.value ? color.primary300 : color.textSecondary,
                    cursor: "pointer", transition: "all 150ms ease",
                    fontFamily: font.body,
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 9.5, color: color.textFaintest }}>
              เลือกกลุ่มนี้แล้วระบบจะใช้เอฟเฟกต์ประจำสไตล์แทนปุ่มเอฟเฟกต์ด้านล่าง
            </span>
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>เอฟเฟกต์ตัวอักษร</GroupLabel>
            {LOCKED_EFFECT_PRESETS.includes(ed.cfg.preset) ? (
              <span style={{ fontSize: 10.5, color: color.textFaintest }}>สไตล์ &quot;{PRESETS_DATA.find((p) => p.value === ed.cfg.preset)?.label}&quot; กำหนดเอฟเฟกต์ในตัว</span>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {EFFECTS_DATA.map((ef) => (
                  <button
                    key={ef.value}
                    onClick={() => ed.set("effect", ef.value)}
                    title={ef.desc}
                    style={{
                      borderRadius: 9, padding: "7px 4px", fontSize: 10.5,
                      background: ed.cfg.effect === ef.value ? color.selectedBg : color.cardBg,
                      border: `1px solid ${ed.cfg.effect === ef.value ? color.selectedBorder : color.cardBorder}`,
                      color: ed.cfg.effect === ef.value ? color.primary300 : color.textSecondary,
                      cursor: "pointer", transition: "all 150ms ease", fontFamily: font.body,
                    }}
                  >
                    {ef.label}
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>ฟอนต์ · น้ำหนัก · ขนาด ({ed.cfg.fontSize}px)</GroupLabel>
            <div className="flex items-center gap-2">
              <select
                value={subtitleFontOption(ed.cfg.fontFamily)}
                onChange={(e) => ed.set("fontFamily", e.target.value)}
                className="flex-1 min-w-0"
                style={{ padding: "8px 10px", borderRadius: radius.control, fontSize: 12.5, background: "rgba(255,255,255,.05)", border: "1px solid rgba(255,255,255,.10)", color: color.text, fontFamily: font.body }}
              >
                {FONTS_LIST.map((f) => <option key={f.value} value={f.value} style={{ background: color.bg1 }}>{f.label}</option>)}
              </select>
              <Segmented
                value={resolveV2FontWeight(ed.cfg) === 900 ? "bold" : resolveV2FontWeight(ed.cfg) === 600 ? "medium" : "regular"}
                onChange={(v) => {
                  const fontWeight: V2FontWeight = v === "bold" ? 900 : v === "medium" ? 600 : 400;
                  ed.setCfg((current) => ({ ...current, fontWeight, bold: fontWeight === 900 }));
                }}
                options={[{ value: "bold", label: "หนา" }, { value: "medium", label: "กลาง" }, { value: "regular", label: "บาง" }]}
              />
            </div>
            <input
              type="range"
              min={30}
              max={160}
              value={ed.cfg.fontSize}
              onChange={(e) => ed.set("fontSize", Number(e.target.value))}
              style={{ accentColor: color.primary500 }}
            />
          </section>

          {(!LOCKED_COLOR_PRESETS.includes(ed.cfg.preset) || !LOCKED_ACCENT_PRESETS.includes(ed.cfg.preset)) && (
            <section className="flex flex-col gap-2">
              <GroupLabel>ใช้สีกับ</GroupLabel>
              <Segmented
                value={ed.scope}
                onChange={(v) => ed.setScope(v as "all" | "card")}
                options={[{ value: "all", label: "ทั้งคลิป" }, { value: "card", label: `การ์ดที่เลือก (#${ed.selected + 1})` }]}
              />
            </section>
          )}

          {!LOCKED_COLOR_PRESETS.includes(ed.cfg.preset) && (() => {
            const effective = ed.scope === "card" ? (ed.activeOverride.textColor ?? ed.cfg.textColor) : ed.cfg.textColor;
            return (
            <section className="flex flex-col gap-2">
              <GroupLabel>สีตัวอักษร{ed.scope === "card" ? ` · การ์ด #${ed.selected + 1}` : ""}</GroupLabel>
              <div className="flex items-center gap-2.5">
                {V2_TEXT_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => ed.setColorScoped("textColor", c)}
                    aria-label={c}
                    className="h-[19px] w-[19px] rounded-full"
                    style={{
                      background: c, cursor: "pointer",
                      border: c === "#FFFFFF" || c === "#000000" ? "1px solid rgba(255,255,255,.25)" : "none",
                      outline: effective === c ? `1.5px solid ${color.primary500}` : "none",
                      outlineOffset: 2,
                    }}
                  />
                ))}
                <label className="relative h-[19px] w-[19px] cursor-pointer rounded-full" style={{ background: "conic-gradient(red,yellow,lime,cyan,blue,magenta,red)", outline: !V2_TEXT_COLORS.includes(effective as typeof V2_TEXT_COLORS[number]) ? `1.5px solid ${color.primary500}` : "none", outlineOffset: 2 }}>
                  <input type="color" value={effective} onChange={(e) => ed.setColorScoped("textColor", e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="สีกำหนดเอง" />
                </label>
              </div>
            </section>
            );
          })()}

          {!LOCKED_ACCENT_PRESETS.includes(ed.cfg.preset) && (() => {
            const effective = ed.scope === "card" ? (ed.activeOverride.accentColor ?? ed.cfg.accentColor) : ed.cfg.accentColor;
            return (
            <section className="flex flex-col gap-2">
              <GroupLabel>สีเน้น HOOK · CTA{ed.scope === "card" ? ` · การ์ด #${ed.selected + 1}` : ""}</GroupLabel>
              <div className="flex items-center gap-2.5">
                {V2_ACCENT_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => ed.setColorScoped("accentColor", c)}
                    aria-label={c}
                    className="h-[19px] w-[19px] rounded-full"
                    style={{ background: c, cursor: "pointer", outline: effective === c ? `1.5px solid ${color.primary500}` : "none", outlineOffset: 2 }}
                  />
                ))}
                <label className="relative h-[19px] w-[19px] cursor-pointer rounded-full" style={{ background: "conic-gradient(red,yellow,lime,cyan,blue,magenta,red)", outline: !V2_ACCENT_COLORS.includes(effective as typeof V2_ACCENT_COLORS[number]) ? `1.5px solid ${color.primary500}` : "none", outlineOffset: 2 }}>
                  <input type="color" value={effective} onChange={(e) => ed.setColorScoped("accentColor", e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="สีเน้นกำหนดเอง" />
                </label>
              </div>
            </section>
            );
          })()}

          <section className="flex flex-col gap-2">
            <GroupLabel>เงา · เส้นขอบ · ไฮไลต์คำสำคัญ · การ์ดสถิติ · เสียงเอฟเฟกต์</GroupLabel>
            <div className="flex flex-wrap items-center gap-4" style={{ fontSize: 12, color: color.textSecondary }}>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={ed.cfg.shadow} onChange={(e) => ed.set("shadow", e.target.checked)} style={{ accentColor: color.primary500 }} /> เงา
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={ed.cfg.outline} onChange={(e) => ed.set("outline", e.target.checked)} style={{ accentColor: color.primary500 }} /> เส้นขอบ
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(ed.cfg.highlightKeywords)}
                  onChange={(e) => ed.set("highlightKeywords", e.target.checked)}
                  style={{ accentColor: color.primary500 }}
                />{" "}
                ไฮไลต์คำสำคัญอัตโนมัติ
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(ed.cfg.statCards)}
                  onChange={(e) => ed.set("statCards", e.target.checked)}
                  style={{ accentColor: color.primary500 }}
                />{" "}
                การ์ดสถิติอัตโนมัติ
                <StatCardToggleBadge
                  status={ed.statCardsStatus}
                  enabled={Boolean(ed.cfg.statCards)}
                />
              </label>
              {ed.hasPointNumbers && (
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(ed.cfg.numberPoints)}
                    onChange={(e) => ed.set("numberPoints", e.target.checked)}
                    style={{ accentColor: color.primary500 }}
                  />{" "}
                  เลขลำดับบนซับ
                </label>
              )}
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={ed.cfg.sfxMode === "subtle"}
                  onChange={(e) => ed.set("sfxMode", e.target.checked ? "subtle" : "none")}
                  style={{ accentColor: color.primary500 }}
                />{" "}
                เสียงเอฟเฟกต์เปลี่ยนฉาก
              </label>
              {ed.cfg.outline && (
                <input type="range" min={1} max={8} value={ed.cfg.outlineSize} onChange={(e) => ed.set("outlineSize", Number(e.target.value))} className="flex-1" style={{ accentColor: color.primary500 }} />
              )}
            </div>
            <StatCardToggleHint
              status={ed.statCardsStatus}
              enabled={Boolean(ed.cfg.statCards)}
              subtitlesVisible={ed.layerVisibility.subtitles}
            />
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>ตำแหน่งแนวตั้ง ({ed.cfg.verticalPos}%)</GroupLabel>
            <input
              type="range"
              min={10}
              max={95}
              value={ed.cfg.verticalPos}
              onChange={(e) => ed.set("verticalPos", Number(e.target.value))}
              style={{ accentColor: color.primary500 }}
            />
            <Segmented
              value={ed.cfg.verticalPos <= 30 ? "top" : ed.cfg.verticalPos <= 62 ? "mid" : "bot"}
              onChange={(v) => ed.set("verticalPos", v === "top" ? 20 : v === "mid" ? 55 : 82)}
              options={[{ value: "top", label: "บน" }, { value: "mid", label: "กลาง" }, { value: "bot", label: "ล่าง" }]}
            />
          </section>

          <section className="flex flex-col gap-2">
            <GroupLabel>ค้างท้ายคลิป ({(ed.tailHoldMs / 1000).toFixed(1)} วิ)</GroupLabel>
            <input
              type="range"
              min={0}
              max={3000}
              step={100}
              value={ed.tailHoldMs}
              onChange={(e) => ed.setTailHoldMs(Number(e.target.value))}
              style={{ accentColor: color.primary500 }}
            />
            <span style={{ fontSize: 10.5, color: color.textFaintest }}>
              ค้างภาพสุดท้ายไว้หลังเสียงพากย์จบ (ใส่ end card/ชวนแอ็กชัน) — เพลงพื้นหลังเล่นต่อ ซับไม่โชว์ในช่วงนี้ 0 = ไม่ค้าง (ค่าเริ่มต้น)
            </span>
          </section>

          <span style={{ fontSize: 10.5, color: color.textFaintest }}>
            ทิป: ลากซับบนจอเพื่อปรับตำแหน่ง · Space เล่น/หยุด · ←/→ ขยับ 1 วิ · Ctrl+Z เลิกทำ
          </span>
            </div>
          )}

          {rightTab === "logo" && (
            <div
              id={`${rightTabsId}-logo-panel`}
              role="tabpanel"
              aria-labelledby={`${rightTabsId}-logo-tab`}
              className="flex flex-col gap-5"
            >
              {logoEligible && (
                <EditorStylePresetShelf
                  kind="logo"
                  presets={ed.stylePresets.logo}
                  loading={ed.stylePresets.loading}
                  busy={ed.stylePresets.busy}
                  canSave={Boolean(logoOverlay)}
                  saveDisabledHint="อัปโหลดหรือเลือกโลโก้ก่อนบันทึกพรีเซ็ต"
                  onSave={(name) => ed.stylePresets.save("logo", name)}
                  onApply={ed.stylePresets.apply}
                  onRemove={ed.stylePresets.remove}
                />
              )}
              <LogoOverlayControls
                value={logoOverlay}
                eligible={logoEligible}
                entitlement={logoEntitlement}
                onRetryEntitlement={logoEntitlementStalled ? retryEntitlement : undefined}
                entitlementRetrying={logoEntitlementRetrying}
                editor={ed.logo}
              />
            </div>
          )}

          {rightTab === "music" && (
            <div
              id={`${rightTabsId}-music-panel`}
              role="tabpanel"
              aria-labelledby={`${rightTabsId}-music-tab`}
              className="flex flex-col gap-5"
            >
              <BackgroundMusicControls editor={ed} />
            </div>
          )}
        </aside>

        </EditorPanelLayout>
        {brollEditEnabled && ed.selectedWindow != null && !ed.applyingWindows && (
          <BrollWindowInspector
            ed={ed}
            videoJobId={job.jobId}
            fullBrollEditEnabled={fullBrollEditEnabled}
            sceneRerollEnabled={sceneRerollEnabled}
            sceneRerollUnavailableReason={sceneRerollUnavailableReason}
            starterImageAllowance={starterImageAllowance}
            brollRegionPreference={brollRegionPreference}
            projectStylePack={projectStylePack}
            initialTab={motionLaunch ? "motion" : null}
            initialMotionThemeId={motionLaunch?.themeId ?? null}
            initialMotionRequestKey={motionLaunch?.requestKey ?? 0}
          />
        )}
      </div>

      {/* DOM order keeps export after editor controls; flex order preserves its top-bar position. */}
      <div
        data-desktop-export-bar="true"
        data-pictures-waiting={picturesWait ? "" : undefined}
        className="order-first flex shrink-0 items-center justify-between gap-4 px-5 py-2"
        style={{ borderBottom: `1px solid ${color.cardBorder}` }}
      >
        {picturesFirst ? <PicturesFirst count={pendingBrollEditCount} label={applyingWindowsLabel} busy={!!applyingWindows} /> : <span className="flex min-w-0 flex-col gap-0.5" style={{ fontSize: 12 }}>
          <span className="flex items-center gap-2">
            <CheckCircle2 size={14} color={color.success} />
            <span style={{ color: color.success }}>พรีวิวพร้อมแต่ง</span>
            <span className="truncate" style={{ color: color.textFaintest }}>· แก้ซับเห็นผลทันที — แต่งเสร็จแล้วกด &ldquo;ส่งออกวิดีโอ&rdquo; เพื่อฝังซับความละเอียดเต็มและบันทึกเข้า Gallery</span>
          </span>
          <span style={{ fontSize: 11, color: color.primary300 }}>
            ฝังซับไว ~20–30 วินาที · แก้และส่งออกซ้ำฟรีไม่เสียโควตา
          </span>
        </span>}
        {!ed.adjustingAvatar && (
          <div className="flex items-center gap-3">
            <label
              className="flex cursor-pointer items-center gap-1.5"
              title="สร้างไฟล์คู่ไร้เพลงประกอบ เหลือเสียงพูด+เสียงคลิปจริง+SFX เพื่อนำไปใส่เพลงกระแสใน TikTok โดยไม่ติดลิขสิทธิ์"
              style={{ fontSize: 11.5, color: color.textSecondary }}
            >
              <input
                type="checkbox"
                checked={ed.dualTikTokExport}
                onChange={(e) => ed.setDualTikTokExport(e.target.checked)}
                className="accent-violet-500"
              />
              <span>ไฟล์คู่ TikTok (ไร้เพลง)</span>
            </label>
            <button onClick={ed.requestNewProject} style={{ fontSize: 12, color: color.link, background: "none", border: "none", cursor: "pointer" }}>
              เริ่มโปรเจกต์ใหม่
            </button>
            <BtnPrimary
              onClick={() => void ed.exportVideo()}
              disabled={ed.exp.phase === "burning" || ed.exp.phase === "saving" || !!ed.applyingWindows}
              style={{ padding: "9px 20px", ...(ed.exp.phase === "burning" || ed.exp.phase === "saving" || ed.applyingWindows ? { opacity: 0.7, cursor: "wait" } : {}) }}
            >
              {ed.applyingWindows
                ? ed.applyingWindowsLabel
                : ed.exp.phase === "burning"
                  ? `กำลังฝังซับ ${ed.exp.progress}%`
                  : ed.exp.phase === "saving"
                    ? "กำลังบันทึก…"
                    : picturesFirst ? "ขั้น 2: ส่งออกวิดีโอ" : "ส่งออกวิดีโอ"}
            </BtnPrimary>
          </div>
        )}
      </div>

      {/* Timeline หลายแทร็ก (P6b) — พาดหัว/ซับลากเวลาได้ และเลเยอร์ที่แยกได้เปิด–ปิดได้ */}
      <TimelinePanel
        newLook={newLook}
        captions={ed.captions}
        onCaptionsChange={ed.handleCaptionsChange}
        onUndo={() => ed.undoCaptions()}
        onRedo={() => ed.redoCaptions()}
        canUndo={ed.historyLen > 0}
        canRedo={ed.redoLen > 0}
        selected={ed.selected}
        onSelect={ed.setSelected}
        onEditCaption={ed.editCaptionFromTimeline}
        videoRef={ed.videoRef}
        timeMs={ed.timeMs}
        onScrub={ed.setTimeMs}
        durationMs={Math.max(ed.preview?.audioDurationMs ?? 0, ed.captions.length ? ed.captions[ed.captions.length - 1].endMs : 0)}
        config={ed.previewConfig}
        brollTimelineSpans={ed.brollTimelineSpans}
        onSelectBrollWindow={
          brollEditEnabled && !ed.applyingWindows
            ? (winIdx) => {
                setMotionLaunch(null);
                ed.setSelectedWindow(winIdx);
              }
            : undefined
        }
        onBrollBoundaryChange={fullBrollEditEnabled && !ed.applyingWindows ? ed.moveBrollBoundary : undefined}
        editedWindowIndices={brollEditEnabled ? editedWindowIndices : undefined}
        disabledWindowIndices={brollEditEnabled ? disabledWindowIndices : undefined}
        selectedWindowIndex={brollEditEnabled ? ed.selectedWindow : undefined}
        hasAvatar={!!(ed.preview?.avatarModel && ed.preview.avatarModel !== "none")}
        isUploadedPresenter={ed.isUploadedPresenter}
        avatarMode={ed.preview?.avatarMode ?? null}
        avatarIntroMs={(ed.preview?.avatarIntroSecs ?? 5) * 1000}
        avatarTailMs={(ed.preview?.avatarTailSecs ?? 5) * 1000}
        avatarFadeApplies={avatarFadeApplies(ed.preview?.avatarModel ?? null)}
        voiceUrl={ed.preview?.voiceUrl ?? null}
        musicChange={ed.backgroundMusic.changed ? {
          present: ed.backgroundMusic.value.track !== null,
          label: `♪ เพลงใหม่ · ${Math.round(ed.backgroundMusic.value.volume * 100)}%${ed.backgroundMusic.value.ducking ? " · ลดเสียงตอนพูด" : ""}`,
        } : null}
        layerVisibility={ed.layerVisibility}
        layerAvailability={ed.layerAvailability}
        onLayerVisibilityChange={ed.setLayerEnabled}
        layerControlsDisabled={ed.exp.phase === "burning" || ed.exp.phase === "saving" || ed.logo.saving}
        headlineHook={ed.headlineHook}
        onHeadlineHookDurationChange={(durationMs) => ed.setHeadlineHook({ durationMs, timeChosen: true })}
      />
      {brollEditEnabled && <WindowEditsBottomBar ed={ed} newLook={newLook} />}
      {brollEditEnabled && <PendingBrollChangesDialog ed={ed} />}
    </div>
  );
}
