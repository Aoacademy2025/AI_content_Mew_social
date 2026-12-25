"use client";

import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Loader2, Save, Sparkles, SwatchBook } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { brandPreviewInputKey } from "@/lib/brand-setup";
import { clearBrandSetupReceipt } from "@/lib/brand-setup-client-state";
import { BrandLibraryOverview } from "./BrandLibraryOverview";
import { BrandLookPreviewPanel } from "./BrandLookPreviewPanel";
import { BrandStyleWorkspace } from "./BrandStyleWorkspace";
import { browserStorage } from "./preview-recovery";
import { useBrandLibrary } from "./use-brand-library";

export function BrandLibraryClient() {
  const {
    backToClip, editorOpen, setEditorOpen, returnProjectId, recoverableDraft, setRecoverableDraft,
    pendingNavigation, setPendingNavigation, completedSetup, setCompletedSetup, pendingSetup, previewKey,
    previewExpanded, setPreviewExpanded, library, me, activeId, draft, setDraft, setExpectedRevision, loading,
    setLoading, busy, notice, setNotice, proposal, preview, availabilityChoice, sourceProjectId,
    previewGenerationCount, pendingRecoveryOperation, activeProfile, canCreateVideo, allowElevenLabs,
    allowLogoExport, heroScriptAllowed, allowance, payload, localSaved, dirty, clearLocalDraft,
    navigateFromDraft, keepDraftAndContinue, submitSetup, useSavedBrand, load, toggleAvailability,
    confirmAvailability, resumePendingBrandPreviewOperation, openProfile, startNew, updateVisual,
    selectStylePack, selectVisualFormat, applyProposal, uploadBrandMark, saveDraftOnly, publishOrCreate,
    archiveProfile, askVisualHelper, previewLook, rerollPreviewItem,
  } = useBrandLibrary();

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-violet-500" />
      </div>
    );
  }
  if (!library) {
    return (
      <div className="space-y-4 p-8 text-sm">
        <p role="alert">{notice?.text ?? "โหลดคลังแบรนด์ไม่สำเร็จ"}</p>
        <Button onClick={() => { setLoading(true); void load().catch(() => setLoading(false)); }}>
          ลองโหลดอีกครั้ง
        </Button>
      </div>
    );
  }

  const canPublish = payload.name.trim().length > 0;
  const frozen = activeProfile?.frozen === true;
  const locked = frozen || busy !== null || pendingSetup !== null;
  const disabled = locked || recoverableDraft !== null;
  const statusBadge = frozen
    ? "อ่านอย่างเดียว"
    : activeProfile
      ? `รุ่น v${activeProfile.activeRevisionNumber}${dirty ? " · กำลังแก้" : ""}`
      : "แบรนด์ใหม่";

  const renderAiPreviewSection = () => (
    <details
      open={previewExpanded}
      onToggle={(event) => setPreviewExpanded(event.currentTarget.open)}
      className="rounded-xl border border-border bg-card/60 px-4 py-2"
    >
      <summary className="cursor-pointer py-2 text-sm font-semibold text-foreground">
        {sourceProjectId ? "ทดลองภาพ AI กับคลิปนี้" : "ทดลองสร้างภาพ AI 3 แบบฉาก"} · ไม่จำเป็นต้องทดลองก่อนบันทึก
      </summary>
      <div className="pb-3 pt-1">
        <p className="mb-3 text-xs leading-5 text-muted-foreground">
          {sourceProjectId
            ? "ใช้บริบทจากคลิปที่เลือก ตรวจสิทธิ์และราคาก่อนสร้างภาพ"
            : "ใช้ฉากทดสอบมาตรฐาน: ภาพกว้าง มือกับวัตถุ และภาพคน เพื่อดูโทนภาพ AI ก่อนนำไปสร้างคลิปจริง"}
        </p>
        <BrandLookPreviewPanel
          preview={preview}
          stale={!!preview && previewKey !== brandPreviewInputKey(payload)}
          previewGenerationCount={previewGenerationCount}
          allowance={allowance}
          imageAccess={library.imageAccess}
          canPublish={canPublish}
          busy={busy}
          disabled={disabled}
          onPreview={previewLook}
          onReroll={rerollPreviewItem}
        />
      </div>
    </details>
  );

  return (
    <div className="ve-no-padding relative flex-1 overflow-y-auto isolate">
      <div className="mx-auto max-w-[1200px] px-4 pb-16 pt-5 md:px-7 md:pt-8">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="mb-1.5 flex items-center gap-2 text-xs font-semibold text-violet-400">
              <SwatchBook className="h-4 w-4" />
              Brand Kit Studio
            </p>
            <h1 className="text-2xl font-bold leading-tight tracking-tight md:text-3xl">
              {!editorOpen
                ? "เลือกแบรนด์ แล้วสร้างคลิปต่อ"
                : activeId
                  ? "ปรับ Brand Kit สำหรับคลิปใหม่"
                  : "เลือกสไตล์ แล้วเริ่มคลิปแรก"}
            </h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {editorOpen
                ? "ตั้งครั้งเดียว ใช้ร่วมกันได้ทั้ง Video Editor, Hero Script และ AI Agent (MCP) · เปลี่ยนรายคลิปได้เสมอ"
                : "ภาพ Motion เสียง ซับ โลโก้ และ Script DNA ที่บันทึกไว้ พร้อมสร้างงานต่อในคลิกเดียว"}
            </p>
          </div>
          {editorOpen && library.profiles.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy !== null || !!pendingSetup}
              onClick={() => navigateFromDraft(() => setEditorOpen(false))}
              className="min-h-11"
            >
              <ArrowLeft className="h-4 w-4" />
              กลับคลังแบรนด์
            </Button>
          ) : null}
        </header>

        {returnProjectId ? (
          <Link
            href={backToClip(returnProjectId)}
            className="mb-5 inline-block py-2 text-sm underline underline-offset-4"
          >
            กลับคลิปเดิม · คลิปนี้ยังใช้เวอร์ชันเดิม
          </Link>
        ) : null}

        {library.availabilitySelectionRequired && library.cap !== null ? (
          <Card className="mb-6 p-5">
            <h2 className="font-semibold">เลือก {library.cap} แบรนด์สำหรับงานใหม่</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              แผนปัจจุบันรองรับน้อยกว่าจำนวนที่มี คลิปเดิมยังใช้เวอร์ชันเดิมได้
            </p>
            <div className="my-4 flex flex-wrap gap-2">
              {library.profiles.map((profile) => (
                <Button
                  key={profile.id}
                  disabled={busy !== null}
                  variant={availabilityChoice.includes(profile.id) ? "default" : "outline"}
                  onClick={() => toggleAvailability(profile.id)}
                >
                  {availabilityChoice.includes(profile.id) ? <Check className="h-4 w-4" /> : null}
                  {profile.name}
                </Button>
              ))}
            </div>
            <Button
              disabled={busy !== null || availabilityChoice.length !== library.cap}
              onClick={confirmAvailability}
            >
              ยืนยันแบรนด์ที่ใช้ต่อ
            </Button>
          </Card>
        ) : null}

        {pendingNavigation ? (
          <div role="alert" className="mb-5 rounded-xl border border-violet-500/40 bg-card p-4 text-sm">
            <p>ยังมีร่างที่ไม่ได้เผยแพร่ เก็บไว้ในเครื่องแล้วไปต่อได้</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={keepDraftAndContinue} className="min-h-11">เก็บร่างแล้วไปต่อ</Button>
              <Button variant="outline" onClick={() => setPendingNavigation(null)} className="min-h-11">แก้ไขต่อ</Button>
            </div>
          </div>
        ) : null}

        {notice ? (
          <div
            role="status"
            className={`mb-5 rounded-xl border p-4 text-sm leading-6 ${notice.tone === "error" ? "border-destructive/40 bg-destructive/5" : "border-border bg-muted/40"}`}
          >
            {notice.text}
          </div>
        ) : null}

        {completedSetup && !pendingSetup ? (
          <div role="status" className="mb-5 rounded-xl border border-border p-4 text-sm">
            <p>บันทึกแบรนด์สำเร็จแล้ว{completedSetup.projectId ? " และมีคลิปที่สร้างไว้" : ""}</p>
            <div className="mt-3 flex flex-wrap gap-3">
              {completedSetup.projectId ? (
                <Link className="py-2 underline" href={backToClip(completedSetup.projectId)}>
                  ไปคลิปที่สร้างไว้
                </Link>
              ) : (
                <Button variant="outline" onClick={() => void load(completedSetup.profileId).catch(() => setNotice({ tone: "error", text: "โหลดคลังไม่สำเร็จ กรุณาลองอีกครั้ง" }))}>
                  โหลดคลังอีกครั้ง
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => {
                  const storage = browserStorage();
                  if (storage && me?.id) clearBrandSetupReceipt(storage, me.id);
                  setCompletedSetup(null);
                }}
              >
                ปิดข้อความ
              </Button>
            </div>
          </div>
        ) : null}

        {pendingSetup ? (
          <div className="mb-5 rounded-xl border border-amber-500/40 p-4 text-sm">
            <p>
              มีคำขอบันทึก{pendingSetup.payload?.name ? ` “${pendingSetup.payload.name}”` : ""}ที่ยังไม่ได้ยืนยันผล
              ติดตามคำขอเดิมได้โดยไม่สร้างแบรนด์หรือคลิปซ้ำ
            </p>
            <Button
              variant="outline"
              className="mt-3 min-h-11"
              disabled={busy !== null}
              onClick={() => void submitSetup(pendingSetup)}
            >
              {busy === "setup" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              ติดตามคำขอบันทึกเดิม
            </Button>
          </div>
        ) : null}

        {pendingRecoveryOperation ? (
          <Button
            variant="outline"
            className="mb-5 min-h-11"
            disabled={busy !== null}
            onClick={() => void resumePendingBrandPreviewOperation(pendingRecoveryOperation)}
          >
            ติดตามคำขอทดลองภาพเดิม
          </Button>
        ) : null}

        {!editorOpen ? (
          <BrandLibraryOverview
            library={library}
            busy={busy !== null || !!pendingSetup}
            canCreateVideo={canCreateVideo}
            onNew={() => startNew()}
            onOpen={openProfile}
            onUse={useSavedBrand}
            onArchive={archiveProfile}
          />
        ) : (
          <div className="space-y-6">
            {recoverableDraft ? (
              <div className="rounded-xl border border-amber-500/40 p-4 text-sm">
                <p>พบร่างที่ยังไม่ได้เผยแพร่จากอุปกรณ์นี้</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    disabled={locked}
                    variant="outline"
                    onClick={() => {
                      setDraft(recoverableDraft.payload);
                      setExpectedRevision(recoverableDraft.expectedRevision);
                      setRecoverableDraft(null);
                    }}
                  >
                    กู้คืนร่าง
                  </Button>
                  <Button disabled={locked} variant="ghost" onClick={() => { clearLocalDraft(); }}>
                    ใช้ข้อมูลที่บันทึกไว้
                  </Button>
                </div>
              </div>
            ) : null}

            {sourceProjectId ? (
              <div className="rounded-xl border border-border p-4 text-sm">
                กำลังบันทึกสไตล์จากคลิปนี้ ภาพเดิมจะไม่ถูกสร้างซ้ำ{" "}
                <Link href={backToClip(sourceProjectId)} className="ml-2 underline underline-offset-4">
                  กลับคลิปต้นทาง
                </Link>
              </div>
            ) : null}

            {frozen ? (
              <p className="text-sm text-muted-foreground">แบรนด์นี้เป็นแบบอ่านอย่างเดียวตามแผนปัจจุบัน</p>
            ) : null}

            <BrandStyleWorkspace
              key={activeId ?? sourceProjectId ?? "new"}
              draft={payload}
              rawDraft={draft}
              setDraft={setDraft}
              updateVisual={updateVisual}
              library={library}
              activeId={activeId}
              statusBadge={statusBadge}
              disabled={disabled}
              busy={busy}
              proposal={proposal}
              allowElevenLabs={allowElevenLabs}
              allowLogoExport={allowLogoExport}
              heroScriptAllowed={heroScriptAllowed}
              sourceProjectId={sourceProjectId}
              onSelect={selectStylePack}
              onFormatChange={selectVisualFormat}
              onAskHelper={askVisualHelper}
              onApplyProposal={applyProposal}
              onUploadBrandMark={(file) => void uploadBrandMark(file)}
              renderAiPreviewSection={renderAiPreviewSection}
            />

            {/* Sticky bottom action bar */}
            <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 px-4 py-3.5 backdrop-blur-md lg:mx-0 lg:px-0">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">{payload.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  ตั้งค่าแบรนด์ไม่ใช้เครดิต ·{" "}
                  {dirty ? (localSaved ? "เก็บร่างในเครื่องแล้ว ยังไม่เผยแพร่" : "ยังไม่บันทึก") : "พร้อมใช้งาน"}
                </p>
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                {activeId ? (
                  <Button variant="ghost" disabled={disabled} onClick={saveDraftOnly} className="min-h-11">
                    <Save className="h-4 w-4" />
                    เก็บร่าง
                  </Button>
                ) : null}
                {!sourceProjectId ? (
                  <Button
                    variant="outline"
                    disabled={disabled || !canPublish}
                    onClick={() => void publishOrCreate(false)}
                    className="min-h-11"
                  >
                    {activeId ? "บันทึกสำหรับคลิปใหม่" : "บันทึกไว้ก่อน"}
                  </Button>
                ) : null}
                <Button
                  disabled={disabled || !canPublish}
                  onClick={() => void publishOrCreate(true)}
                  className="min-h-11 flex-1 whitespace-normal bg-violet-600 text-white hover:bg-violet-600/90 sm:flex-initial"
                >
                  {busy === "setup" || busy === "publish" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : !sourceProjectId && !canCreateVideo ? (
                    <Sparkles className="h-4 w-4" />
                  ) : (
                    <ArrowRight className="h-4 w-4" />
                  )}
                  {sourceProjectId
                    ? "บันทึกและใช้กับคลิปนี้"
                    : canCreateVideo
                      ? "ใช้แบรนด์นี้สร้างคลิป"
                      : "บันทึกแบรนด์ & อัปเกรดเพื่อสร้างคลิป"}
                </Button>
              </div>
            </div>

            {!sourceProjectId && canCreateVideo ? (
              <Link
                href="/video-editor?empty=1"
                className="inline-block py-2 text-sm text-muted-foreground underline underline-offset-4"
              >
                ไปสร้างคลิปก่อน โดยยังไม่ใช้แบรนด์
              </Link>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
