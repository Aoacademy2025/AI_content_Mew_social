"use client";

import { lazy, Suspense } from "react";
import { FilePlus2, History, NotebookPen } from "lucide-react";
import { trackEvent } from "@/lib/client-telemetry";
import { useStudioLook } from "@/lib/use-studio-look";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { BrandProfilePanel } from "./_components/BrandProfilePanel";
import { TopicStep } from "./_components/TopicStep";
import { HookStep } from "./_components/HookStep";
import { ScriptEditorStep } from "./_components/ScriptEditorStep";
import { ScriptPacingRail } from "./_components/ScriptPacingRail";
import { ScriptLibrary } from "./_components/ScriptHistory";
import { HeroScriptQuickStart } from "./_components/HeroScriptQuickStart";
import { useHeroScriptWorkspace } from "./_components/use-hero-script-workspace";
import { HS_COLOR, HS_FONT } from "./_components/hero-script-tokens";

/** Loaded for the new look only: the old look downloads none of its code. */
const PosterScript = lazy(() => import("@/components/script/script-page"));

/** Today's script writer, or the same one in the new look. */
export default function HeroScriptPage() {
  if (useStudioLook() !== "poster") return <ClassicHeroScript />;
  return <Suspense fallback={<div className="ve-no-padding pk pk-blank" />}><PosterScript /></Suspense>;
}

function ClassicHeroScript() {
  const {
    plan, heroScriptCohort, accountId, availableProfiles, setAvailableProfiles, activeTab, setActiveTab, showLibrary,
    selectedProfileId, changeProfile, stylePreset, changeStylePreset, durationSec, changeDuration,
    preferredStructure, setPreferredStructure, ctaStyleOverride, setCtaStyleOverride,
    topic, changeTopic, handleStarterTopicPick, handleRequestHooks,
    selectedHook, changeHook, hookStepOpen, hookStepLoading, setHookStepLoading,
    draft, draftRef, changeDraft, recentDraft, historyKey, openingScriptId,
    editorStatus, setEditorStatus, handoffPhase, handleSaved, createEditorProject, beforeDelete, handleDeleted,
    editorRef, hookStepRef, brandPanelRef, requestWorkspaceAction,
    pendingReplacement, replacementAfterSaveFailure, closeReplacement, saveReplacementAgain, dropAndGoOn,
    canSendToEditor, workspaceActionsBusy,
  } = useHeroScriptWorkspace("classic");

  return (
    <div className="relative flex-1 overflow-y-auto" style={{ fontFamily: HS_FONT.body }}>
      <div className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-7">
        <div className="space-y-5">
          {/* ── Editor v2-Aligned Header ── */}
          <header
            className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"
            style={{ borderColor: "var(--ui-divider)" }}
          >
            <div className="flex items-center gap-3">
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ background: HS_COLOR.violetSoft, border: `1px solid ${HS_COLOR.violetBorder}`, color: HS_COLOR.violet }}
              >
                <NotebookPen className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h1
                  className="text-xl font-bold tracking-tight md:text-2xl"
                  style={{ fontFamily: HS_FONT.heading, color: "var(--ui-text-primary)" }}
                >
                  เขียนสคริปต์ AI
                </h1>
                <p className="text-xs" style={{ color: "var(--ui-text-muted)" }}>
                  พิมพ์หัวข้อ → สร้างสคริปต์พร้อมแบ่งซีนในคลิกเดียว หรือเลือก 5 Hook ก่อน
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {heroScriptCohort === "trial" && (
                <span
                  data-testid="hero-script-trial-sample-pill"
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
                  style={{
                    background: HS_COLOR.violetSoft,
                    border: `1px solid ${HS_COLOR.violetBorder}`,
                    color: HS_COLOR.violet,
                  }}
                >
                  ทดลองฟรี 3 สคริปต์ · ส่งเข้าตัดต่อได้ทันที
                </span>
              )}
              <button
                type="button"
                onClick={() => { void requestWorkspaceAction({ kind: "new" }); }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/5 sm:text-sm"
                style={{ borderColor: "var(--ui-card-border)", color: "var(--ui-text-primary)" }}
              >
                <FilePlus2 className="h-4 w-4" style={{ color: HS_COLOR.violet }} aria-hidden="true" />
                สคริปต์ใหม่
              </button>

              <div
                role="tablist"
                aria-label="พื้นที่สคริปต์"
                className="flex min-h-11 items-center gap-1 rounded-xl border p-1"
                style={{ background: "var(--ui-btn-bg)", borderColor: "var(--ui-card-border)" }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "write"}
                  onClick={() => setActiveTab("write")}
                  className="min-h-9 rounded-lg px-3 text-xs font-semibold transition-all sm:text-sm"
                  style={{
                    background: activeTab === "write" ? HS_COLOR.violetGradient : "transparent",
                    color: activeTab === "write" ? "#ffffff" : "var(--ui-text-secondary)",
                    fontFamily: HS_FONT.heading,
                  }}
                >
                  เขียนสคริปต์
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "library"}
                  onClick={showLibrary}
                  className="min-h-9 rounded-lg px-3 text-xs font-semibold transition-all sm:text-sm"
                  style={{
                    background: activeTab === "library" ? HS_COLOR.violetGradient : "transparent",
                    color: activeTab === "library" ? "#ffffff" : "var(--ui-text-secondary)",
                    fontFamily: HS_FONT.heading,
                  }}
                >
                  คลังสคริปต์
                </button>
              </div>
            </div>
          </header>

          {/* ── Writing Tab (2-Column Studio Layout; kept mounted across tab switches) ── */}
          <div role="tabpanel" hidden={activeTab !== "write"} className="space-y-4">
            {/* Compact top utility bar: recent draft recovery + collapsed guide */}
            {recentDraft && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={openingScriptId === recentDraft.id}
                  onClick={() => {
                    trackEvent("hero_script_script_opened", { properties: { source: "recent_draft", status: recentDraft.status } });
                    void requestWorkspaceAction({ kind: "open", item: recentDraft });
                  }}
                  className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border px-3 py-1.5 text-left text-xs font-medium transition-colors hover:border-violet-400 sm:text-sm"
                  style={{
                    borderColor: HS_COLOR.violetBorder,
                    background: HS_COLOR.violetSoft,
                    color: "var(--ui-text-primary)",
                  }}
                >
                  <History className="h-3.5 w-3.5 shrink-0" style={{ color: HS_COLOR.violet }} aria-hidden="true" />
                  <span className="truncate">
                    {openingScriptId === recentDraft.id ? "กำลังเปิดร่างล่าสุด…" : `ทำร่างล่าสุดต่อ · ${recentDraft.topic}`}
                  </span>
                </button>
              </div>
            )}

            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
              {/* Left Main Column: Controls → Smart Composer → Optional Hook Step → Full Script Editor */}
              <div className="min-w-0 space-y-4">
                <BrandProfilePanel
                  ref={brandPanelRef}
                  plan={plan}
                  selectedProfileId={selectedProfileId}
                  onSelectedProfileIdChange={changeProfile}
                  stylePreset={stylePreset}
                  onStylePresetChange={changeStylePreset}
                  durationSec={durationSec}
                  onDurationSecChange={changeDuration}
                  preferredStructure={preferredStructure}
                  onPreferredStructureChange={setPreferredStructure}
                  ctaStyleOverride={ctaStyleOverride}
                  onCtaStyleOverrideChange={setCtaStyleOverride}
                  onProfilesChange={setAvailableProfiles}
                />

                <TopicStep
                  selectedProfileId={selectedProfileId}
                  stylePreset={stylePreset}
                  topic={topic}
                  hasDraft={Boolean(draft)}
                  quickGenerating={editorStatus.generating}
                  hookPickerLoading={hookStepLoading}
                  actionsDisabled={workspaceActionsBusy}
                  onTopicChange={changeTopic}
                  onStarterTopicPick={handleStarterTopicPick}
                  onQuickGenerate={() => { void editorRef.current?.runQuickGenerate(); }}
                  onRequestHooks={handleRequestHooks}
                />

                {topic.trim() && hookStepOpen && (
                  <HookStep
                    ref={hookStepRef}
                    topic={topic}
                    durationSec={durationSec}
                    selectedProfileId={selectedProfileId}
                    stylePreset={stylePreset}
                    selectedHook={selectedHook}
                    onSelectedHookChange={changeHook}
                    onLoadingChange={setHookStepLoading}
                    onGenerateWithHook={() => { void editorRef.current?.runHookGenerate(); }}
                    generateDisabled={workspaceActionsBusy}
                    generating={editorStatus.generating}
                  />
                )}

                {!selectedHook && draft && (
                  <p role="status" className="rounded-xl px-3 py-2 text-xs" style={{ background: "var(--ui-card-bg-2)", color: "var(--ui-text-muted)" }}>
                    ร่างเดิมยังอยู่ — กด “สร้างสคริปต์เลย (1 คลิก)” หรือเลือก Hook ใหม่เพื่อสร้างฉบับใหม่
                  </p>
                )}

                <ScriptEditorStep
                  ref={editorRef}
                  topic={topic}
                  durationSec={durationSec}
                  selectedProfileId={selectedProfileId}
                  stylePreset={stylePreset}
                  preferredStructure={preferredStructure}
                  ctaStyleOverride={ctaStyleOverride}
                  profilesCount={availableProfiles?.length ?? 0}
                  selectedHook={selectedHook}
                  onSelectedHookChange={changeHook}
                  draft={draft}
                  onDraftChange={changeDraft}
                  onSaved={handleSaved}
                  onCreateEditorProject={() => createEditorProject(draftRef.current?.id ?? null)}
                  onOpenCreateBrand={() => brandPanelRef.current?.openCreateDialog()}
                  onStatusChange={setEditorStatus}
                  handoffPending={handoffPhase !== null}
                  handoffPosting={handoffPhase === "posting"}
                />

                <HeroScriptQuickStart accountId={accountId} />
              </div>

              {/* Right Sticky Rail: Live Spoken Duration · Scene Breakdown · Copy · Send to Editor */}
              <ScriptPacingRail
                draft={draft}
                durationSec={durationSec}
                saveState={editorStatus.saveState}
                canSendToEditor={canSendToEditor}
                generating={editorStatus.generating}
                compacting={editorStatus.compacting}
                sending={editorStatus.sending}
                handoffPending={handoffPhase !== null}
                onCompact={() => { void editorRef.current?.runCompact(); }}
                onOpenEditorProject={(projectId) => { void requestWorkspaceAction({ kind: "navigate", projectId }); }}
                onCreateEditorProject={() => { void editorRef.current?.createEditorProject(); }}
              />
            </div>
          </div>

          {/* ── Library Tab ── */}
          <div role="tabpanel" hidden={activeTab !== "library"}>
            <ScriptLibrary
              active={activeTab === "library"}
              refreshKey={historyKey}
              activeScriptId={draft?.id ?? null}
              onOpenScript={(item) => { void requestWorkspaceAction({ kind: "open", item }); }}
              onOpenEditorProject={(item) => { if (item.editorProjectId) void requestWorkspaceAction({ kind: "navigate", projectId: item.editorProjectId }); }}
              onCreateEditorProject={async (item) => { await createEditorProject(item.id); }}
              handoffPending={handoffPhase !== null}
              beforeDelete={beforeDelete}
              onDeleted={handleDeleted}
              onStartWriting={() => setActiveTab("write")}
            />
          </div>
        </div>
      </div>

      <AlertDialog open={!!pendingReplacement} onOpenChange={(open) => { if (!open) closeReplacement(); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{replacementAfterSaveFailure ? "บันทึกไม่สำเร็จ" : "ทิ้งสิ่งที่กำลังเขียน?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {replacementAfterSaveFailure
                ? pendingReplacement?.kind === "handoff"
                  ? "ข้อความล่าสุดยังอยู่ในหน้านี้ ลองบันทึกอีกครั้ง หรือยกเลิกเพื่อกลับไปแก้ไข"
                  : "ข้อความล่าสุดยังอยู่ในหน้านี้ ลองบันทึกอีกครั้ง หรือทิ้งการแก้ไขเพื่อไปต่อ"
                : "หัวข้อและ Hook นี้ยังไม่ได้สร้างเป็นสคริปต์ คุณต้องการทิ้งแล้วไปต่อหรือไม่"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">ยกเลิก</AlertDialogCancel>
            {replacementAfterSaveFailure && (
              <button type="button" className="min-h-11 rounded-md border px-4 text-sm font-medium" onClick={saveReplacementAgain}>
                ลองบันทึกอีกครั้ง
              </button>
            )}
            {!(replacementAfterSaveFailure && pendingReplacement?.kind === "handoff") && (
              <AlertDialogAction className="min-h-11" onClick={dropAndGoOn}>ทิ้งแล้วไปต่อ</AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
