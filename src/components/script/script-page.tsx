"use client";

/** The script writer in the new look: a topic becomes a script on paper, then goes to the editor. The old look is `hero-script/page.tsx`. */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DURATIONS, isProfileVersioned, useBrandProfiles, type Tell } from "@/app/(dashboard)/hero-script/_components/BrandProfilePanel";
import { hookContextKey } from "@/app/(dashboard)/hero-script/_components/HookStep";
import { useQuickStart } from "@/app/(dashboard)/hero-script/_components/HeroScriptQuickStart";
import { useScriptEditor } from "@/app/(dashboard)/hero-script/_components/ScriptEditorStep";
import { useScriptLibrary } from "@/app/(dashboard)/hero-script/_components/ScriptHistory";
import { useTopicIdeas } from "@/app/(dashboard)/hero-script/_components/TopicStep";
import { useHeroScriptWorkspace } from "@/app/(dashboard)/hero-script/_components/use-hero-script-workspace";
import { createFonts } from "@/components/create/create-font";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { anuphan } from "@/components/layout/poster/poster-font";
import { trackEvent } from "@/lib/client-telemetry";
import { HERO_SCRIPT_STARTER_TOPICS } from "@/lib/hero-script-presets";
import { TTS_WORDS_PER_SECOND } from "@/lib/prompts/content-generator";
import { cn } from "@/lib/utils";
import { CTA_STYLES, STORY_STRUCTURES } from "@/lib/viral-frameworks";
import { BrandForm, ChooseBrand, RemoveBrand, type Said } from "./brand-sheets";
import { DraftPaper, DraftSide } from "./draft-paper";
import { LibraryFilters, LibraryList } from "./library";
import { Openings } from "./openings";
import { Area, BRAND_BUTTON, Paper } from "./parts";
import "./script.css";

const GUIDE = [
  "เลือกความยาว แบรนด์หรือโทน แล้วพิมพ์หัวข้อ",
  "กดเขียนสคริปต์ให้เลย หรือเลือกประโยคเปิดก่อนก็ได้",
  "อ่านแล้วแก้ทีละส่วน เราบันทึกให้เอง",
  "ส่งไปตัดต่อเมื่อพอใจ",
];

export default function ScriptPage() {
  const {
    activeTab, setActiveTab, selectedProfileId, stylePreset, durationSec, topic, selectedHook, draft, draftRef, recentDraft, openingScriptId,
    editorStatus, handoffPhase, editorRef, availableProfiles, pendingReplacement, requestWorkspaceAction, workspaceActionsBusy,
    accountId, beforeDelete, brandPanelRef, canSendToEditor, cancelReplacement, changeDraft, changeDuration, changeHook, changeProfile,
    changeStylePreset, changeTopic, createEditorProject, ctaStyleOverride, dropAndGoOn, handleDeleted, handleRequestHooks, handleSaved,
    handleStarterTopicPick, heroScriptCohort, historyKey, hookStepLoading, hookStepOpen, hookStepRef, plan, preferredStructure,
    replacementAfterSaveFailure, saveReplacementAgain, setAvailableProfiles, setCtaStyleOverride, setEditorStatus, setHookStepLoading,
    setPreferredStructure, showLibrary,
  } = useHeroScriptWorkspace("poster");

  // Toasts lie under an open sheet: what the form has to say is said in the form.
  const [said, setSaid] = useState<Said>(null);
  const inForm = useRef<"no" | "example" | "form">("no");
  const tell = useMemo<Tell>(() => ({
    error: (text) => inForm.current === "no" ? toast.error(text) : setSaid({ text, bad: true }),
    success: (text) => inForm.current === "example" ? setSaid({ text, bad: false }) : toast.success(text),
  }), []);
  const brands = useBrandProfiles({
    plan: plan,
    selectedProfileId,
    onSelectedProfileIdChange: changeProfile,
    stylePreset,
    onStylePresetChange: changeStylePreset,
    durationSec,
    onDurationSecChange: changeDuration,
    preferredStructure: preferredStructure,
    onPreferredStructureChange: setPreferredStructure,
    ctaStyleOverride: ctaStyleOverride,
    onCtaStyleOverrideChange: setCtaStyleOverride,
    onProfilesChange: setAvailableProfiles,
  }, brandPanelRef, "poster", tell);
  const { selectedProfile, activePreset, dialogOpen, showManualForm } = brands;
  useEffect(() => { inForm.current = !dialogOpen ? "no" : showManualForm ? "form" : "example"; }, [dialogOpen, showManualForm]);

  const editor = useScriptEditor({
    saysRefusals: true,
    topic,
    durationSec,
    selectedProfileId,
    stylePreset,
    preferredStructure: preferredStructure,
    ctaStyleOverride: ctaStyleOverride,
    profilesCount: availableProfiles?.length ?? 0,
    selectedHook,
    onSelectedHookChange: changeHook,
    draft,
    onDraftChange: changeDraft,
    onSaved: handleSaved,
    onCreateEditorProject: () => createEditorProject(draftRef.current?.id ?? null),
    onStatusChange: setEditorStatus,
    handoffPending: handoffPhase !== null,
    handoffPosting: handoffPhase === "posting",
  }, editorRef);
  const { generating, generationError, generationRefusal } = editor;
  // What the editor tells the page comes a moment later: asked here too, a second press never writes a second script.
  const busy = workspaceActionsBusy || editor.anyBusy;

  const library = useScriptLibrary({
    active: activeTab === "library",
    refreshKey: historyKey,
    activeScriptId: draft?.id ?? null,
    onOpenScript: () => {},
    onCreateEditorProject: async (item) => { await createEditorProject(item.id); },
    handoffPending: handoffPhase !== null,
    beforeDelete: beforeDelete,
    onDeleted: handleDeleted,
  });

  const { loadingIdeas, ideas, handleGenerateIdeas } = useTopicIdeas({ selectedProfileId, stylePreset });
  const guide = useQuickStart(accountId, "poster");

  const hasTopic = topic.trim().length > 0;
  const write = () => { if (hasTopic && !busy) void editor.runQuickGenerate(); };
  const askOpenings = () => { if (hasTopic && !busy && !hookStepLoading) handleRequestHooks(); };
  // One main button: on with the script that is there, or the opening that was chosen, or a script from the topic.
  const chosen = hookStepOpen && selectedHook?.contextKey === hookContextKey(topic, durationSec, selectedProfileId, stylePreset);
  const leads = draft ? (canSendToEditor ? "send" : "none") : chosen ? "opening" : "topic";
  const begun = Boolean(draft || hasTopic || selectedHook);
  const reason = generationRefusal?.text ?? generationError;
  const refusal = reason && /[\u0E00-\u0E7F]/.test(reason) ? reason : "เขียนไม่สำเร็จ";
  const limit = generationRefusal?.status === 429 || generationRefusal?.code === "SCRIPT_LIMIT";

  // A new script was written: read it from the top.
  const view = useRef<HTMLDivElement>(null);
  const [told, setTold] = useState("");
  const before = useRef<{ draft: typeof draft } | null>(null);
  useEffect(() => {
    if (generating) { before.current ??= { draft }; return; }
    const old = before.current;
    before.current = null;
    // A new script has no row yet. The old one stays when it could not be kept first.
    if (!old || generationError || !draft || draft.id || draft === old.draft) return;
    const heading = document.getElementById("hs-script");
    if (!heading) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    heading.closest("section")?.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
    // The button that was pressed gave way to another one.
    if (document.activeElement === document.body) heading.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- said once, when the wait is over.
    setTold("เขียนเสร็จแล้ว");
  }, [generating, generationError, draft]);
  const now = generating ? "กำลังเขียนสคริปต์" : editorStatus.compacting ? "กำลังย่อสคริปต์" : editor.regenTarget ? "กำลังเขียนใหม่" : handoffPhase ? "กำลังส่งไปตัดต่อ" : openingScriptId ? "กำลังเปิดสคริปต์" : told;

  const goTo = (tab: "write" | "library") => {
    if (tab === activeTab) return;
    if (tab === "library") showLibrary();
    else setActiveTab("write");
    view.current?.scrollTo({ top: 0 });
  };
  const chooseBrand = (profileId: string | null, preset: string | null) => {
    if (profileId !== selectedProfileId) changeProfile(profileId);
    if (!profileId && preset !== stylePreset) changeStylePreset(preset);
  };

  const notes = !draft && ideas.length === 0 && !hasTopic
    ? HERO_SCRIPT_STARTER_TOPICS.map((starter) => ({
      key: starter.topic, topic: starter.topic, angle: null as string | null, on: false,
      pick: () => {
        trackEvent("hero_script_starter_topic_clicked", { properties: { presetKey: starter.presetKey, durationSec: starter.durationSec } });
        handleStarterTopicPick(starter);
      },
    }))
    : ideas.map((idea, index) => ({
      key: `${index}`, topic: idea.topic, angle: idea.angle as string | null, on: topic === idea.topic,
      pick: () => {
        trackEvent("hero_script_idea_selected", { properties: { position: index + 1 } });
        changeTopic(idea.topic);
      },
    }));
  const notePaper = notes.length > 0 && (
    <section className="hs-notes pk-pp" aria-label={ideas.length > 0 ? "ไอเดียหัวข้อ" : "หัวข้อตัวอย่าง"}>
      <h2>{ideas.length > 0 ? "หยิบไปใช้ได้เลย" : "ลองเริ่มจากเรื่องนี้"}</h2>
      <ul>
        {notes.map((note) => (
          <li key={note.key}>
            <button type="button" aria-pressed={ideas.length > 0 ? note.on : undefined} onClick={() => { note.pick(); document.getElementById("hs-topic")?.focus(); }}>
              <b>{note.topic}</b>
              {note.angle && <span>{note.angle}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div className={cn("ve-no-padding pk hs", anuphan.variable, createFonts)}>
      <p className="hs-said" role="status">{now}</p>
      <div ref={view} className="hs-view">
        <div className="hs-page">
          <aside className="hs-side">
            <h1 className="pk-tt red" aria-label="เขียนสคริปต์"><Lettering rows={["เขียนสคริปต์"]} /></h1>
            <div className="hs-kinds hs-tabs" role="group" aria-label="เลือกหน้า">
              <button type="button" aria-pressed={activeTab === "write"} onClick={() => goTo("write")}>กำลังเขียน</button>
              <button type="button" aria-pressed={activeTab === "library"} onClick={() => goTo("library")}>สคริปต์ที่เก็บไว้</button>
            </div>
            {activeTab === "library" && <LibraryFilters library={library} />}
            <div className="hs-ways">
              {begun && (
                <button type="button" className="pk-lk" onClick={() => { setTold(""); void requestWorkspaceAction({ kind: "new" }); }}>
                  <KitIcon name="plus" />เริ่มเรื่องใหม่
                </button>
              )}
              {activeTab === "write" && recentDraft && recentDraft.id !== draft?.id && (
                <button
                  type="button"
                  className="pk-lk hs-last"
                  aria-disabled={openingScriptId === recentDraft.id || undefined}
                  onClick={() => {
                    if (openingScriptId === recentDraft.id) return;
                    trackEvent("hero_script_script_opened", { properties: { source: "recent_draft", status: recentDraft.status } });
                    void requestWorkspaceAction({ kind: "open", item: recentDraft });
                  }}
                >
                  <KitIcon name="pen" /><span>{openingScriptId === recentDraft.id ? "กำลังเปิด" : `เขียนต่อ: ${recentDraft.topic}`}</span>
                </button>
              )}
            </div>
            {heroScriptCohort === "trial" && <p className="hs-trial" data-testid="hero-script-trial-sample-pill">ช่วงทดลองเขียนได้ฟรี 3 สคริปต์ และส่งไปตัดต่อได้เลย</p>}
            {activeTab === "write" && (
              <details className="hs-guide" open={guide.open} onToggle={guide.toggled}>
                <summary>วิธีใช้<KitIcon name="chev" /></summary>
                <ol>{GUIDE.map((step) => <li key={step}>{step}</li>)}</ol>
                <Link className="pk-lk" href="/docs/hero-script" onClick={() => trackEvent("hero_script_guide_docs_clicked")}>อ่านวิธีใช้ทั้งหมด</Link>
              </details>
            )}
          </aside>

          <div className="hs-room" hidden={activeTab !== "write"} data-draft={draft ? true : undefined}>
            <div className="hs-main">
              <section className="hs-topic" aria-label="หัวข้อและแบบที่อยากได้">
                <div className="hs-head">
                  <h2><label htmlFor="hs-topic">อยากเล่าเรื่องอะไร</label></h2>
                  <button type="button" className="pk-lk" aria-disabled={loadingIdeas || undefined} onClick={() => { if (!loadingIdeas) void handleGenerateIdeas(); }}>
                    <KitIcon name="search" />{loadingIdeas ? "กำลังคิด" : "คิดไอเดียให้หน่อย"}
                  </button>
                </div>
                <Area
                  id="hs-topic"
                  rows={1}
                  value={topic}
                  placeholder="เช่น ทำไมเงินเดือนขึ้นทุกปี แต่ไม่เคยมีเงินเก็บ"
                  onChange={(event) => changeTopic(event.target.value.replace(/\s*\n\s*/g, " "))}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                    event.preventDefault(); // a topic is one line
                    if (event.metaKey || event.ctrlKey) write();
                  }}
                />

                <fieldset className="hs-set">
                  <legend>ความยาว</legend>
                  <div className="hs-long-pick">
                    {DURATIONS.map((seconds) => (
                      <label key={seconds}>
                        <input type="radio" name="hs-duration" checked={durationSec === seconds} aria-label={`${seconds} วินาที`} onChange={() => changeDuration(seconds)} />{seconds}
                      </label>
                    ))}
                    <span aria-hidden="true">วินาที</span>
                  </div>
                </fieldset>
                <div className="hs-set">
                  <span id="hs-brand-label">แบรนด์และโทน</span>
                  <div>
                    <button id={BRAND_BUTTON} type="button" className="pk-lk" aria-haspopup="dialog" aria-describedby="hs-brand-label" onClick={() => brands.setPickerOpen(true)}>
                      {selectedProfile ? selectedProfile.name : activePreset ? activePreset.label : "ทั่วไป"}<KitIcon name="chev" />
                    </button>
                    {selectedProfile && (
                      <p className="hs-note">
                        {selectedProfile.niche}{selectedProfile.tone ? ` น้ำเสียง${selectedProfile.tone}` : ""}{" "}
                        {isProfileVersioned(selectedProfile)
                          ? <Link className="pk-lk" href={`/brands?brand=${encodeURIComponent(selectedProfile.id)}`}>แก้แบรนด์นี้</Link>
                          : <button type="button" className="pk-lk" onClick={() => brands.openEditDialog(selectedProfile)}>แก้แบรนด์นี้</button>}
                      </p>
                    )}
                  </div>
                </div>
                <div className="hs-pair">
                  <label className="hs-set">
                    <span>วิธีเล่า</span>
                    <select value={preferredStructure ?? ""} onChange={(event) => setPreferredStructure(event.target.value || null)}>
                      <option value="">ให้ AI เลือก</option>
                      {STORY_STRUCTURES.map((one) => <option key={one.key} value={one.key}>{one.name}</option>)}
                    </select>
                  </label>
                  <label className="hs-set">
                    <span>ปิดท้าย</span>
                    <select value={ctaStyleOverride ?? ""} onChange={(event) => setCtaStyleOverride(event.target.value || null)}>
                      <option value="">{brands.defaultBrandCtaLabel ? `ตามแบรนด์หรือโทน: ${brands.defaultBrandCtaLabel}` : "ฝากติดตาม"}</option>
                      {CTA_STYLES.map((one) => <option key={one.key} value={one.key}>{one.label}</option>)}
                    </select>
                  </label>
                </div>
                <p className="hs-note">{durationSec} วินาทีพูดได้ราว {Math.round(durationSec * TTS_WORDS_PER_SECOND)} คำ</p>

                <div className="hs-acts">
                  {leads === "topic"
                    ? <GoButton icon="pen" disabled={!hasTopic} aria-disabled={busy || undefined} data-pressed={generating || undefined} onClick={write}>{generating ? "กำลังเขียน" : "เขียนสคริปต์ให้เลย"}</GoButton>
                    : <button type="button" className="pk-b2" disabled={!hasTopic} aria-disabled={busy || undefined} onClick={write}>{draft ? "เขียนฉบับใหม่" : "เขียนสคริปต์ให้เลย"}</button>}
                  <button type="button" className="pk-b2" disabled={!hasTopic} aria-disabled={busy || hookStepLoading || undefined} onClick={askOpenings}>เลือกประโยคเปิดก่อน</button>
                </div>
                {draft && !selectedHook && <p className="hs-note">สคริปต์เดิมยังอยู่ครบ เขียนฉบับใหม่แล้วฉบับเดิมจะอยู่ในสคริปต์ที่เก็บไว้</p>}
              </section>

              {hasTopic && hookStepOpen && (
                <Openings
                  ref={hookStepRef}
                  leads={leads === "opening"}
                  topic={topic}
                  durationSec={durationSec}
                  selectedProfileId={selectedProfileId}
                  stylePreset={stylePreset}
                  selectedHook={selectedHook}
                  onSelectedHookChange={changeHook}
                  onLoadingChange={setHookStepLoading}
                  onGenerateWithHook={() => { void editor.runHookGenerate(); }}
                  generateDisabled={busy}
                  generating={generating}
                />
              )}

              {generationError && (
                <div className="hs-bad" role="alert">
                  <p><b>{refusal}</b> หัวข้อที่พิมพ์ไว้ยังอยู่</p>
                  {limit && <button type="button" className="pk-b2" onClick={editor.goToPricing}>ดูแผนราคา</button>}
                  {generationRefusal?.code === "KEY_REQUIRED" && <Link className="pk-b2" href="/settings?tab=api-keys">ไปใส่คีย์ในตั้งค่า</Link>}
                  {generationRefusal?.code !== "SCRIPT_LIMIT" && (
                    <button
                      type="button"
                      className={limit || generationRefusal?.code === "KEY_REQUIRED" ? "pk-lk" : "pk-b2"}
                      aria-disabled={editor.anyBusy || undefined}
                      onClick={() => {
                        if (editor.anyBusy) return;
                        if (editor.generatingMode === "hook" && selectedHook) void editor.runHookGenerate();
                        else void editor.runQuickGenerate();
                      }}
                    >
                      ลองอีกครั้ง
                    </button>
                  )}
                </div>
              )}

              {draft && notePaper}
              {generating && (
                <div className="hs-wait hs-writing">
                  <p>{editor.generatingMode === "quick" ? "กำลังเขียนทั้งเรื่องและคิดประโยคเปิดให้เลือก รอสักครู่" : "กำลังเขียนต่อจากประโยคที่เลือก รอสักครู่"}</p>
                  <i /><i /><i /><i />
                </div>
              )}
              {draft && (
                <DraftPaper
                  draft={draft}
                  editor={editor}
                  locked={handoffPhase === "posting"}
                  askBrand={!draft.brandProfileId && availableProfiles?.length === 0 && !editor.brandNudgeDismissed}
                  onMakeBrand={brands.openCreateDialog}
                />
              )}
            </div>
            {!draft && notePaper}
            {draft && (
              <DraftSide
                draft={draft}
                durationSec={durationSec}
                saveState={editorStatus.saveState}
                canSendToEditor={canSendToEditor}
                generating={generating}
                compacting={editorStatus.compacting}
                sending={editorStatus.sending}
                handoffPending={handoffPhase !== null}
                onCompact={() => { void editor.runCompact(); }}
                onOpenEditorProject={(projectId) => { void requestWorkspaceAction({ kind: "navigate", projectId }); }}
                onCreateEditorProject={() => { void editorRef.current?.createEditorProject(); }}
                onSaveAgain={() => { void editorRef.current?.saveLatest(); }}
              />
            )}
          </div>

          <div className="hs-room" hidden={activeTab !== "library"}>
            <LibraryList
              library={library}
              activeScriptId={draft?.id ?? null}
              busy={handoffPhase !== null}
              onOpen={(item) => { void requestWorkspaceAction({ kind: "open", item }); }}
              onOpenEditor={(item) => { if (item.editorProjectId) void requestWorkspaceAction({ kind: "navigate", projectId: item.editorProjectId }); }}
              onStart={() => goTo("write")}
            />
          </div>
        </div>
      </div>

      {brands.pickerOpen && (
        <ChooseBrand brands={brands} failed={availableProfiles === null} profileId={selectedProfileId} preset={selectedProfileId ? null : stylePreset} onChoose={chooseBrand} />
      )}
      {dialogOpen && <BrandForm brands={brands} said={said} onTry={() => setSaid(null)} />}
      {brands.deleteId && <RemoveBrand brands={brands} />}
      {pendingReplacement && (
        <Paper title={replacementAfterSaveFailure ? "บันทึกไม่สำเร็จ" : "ทิ้งที่พิมพ์ไว้ไหม"} onClose={cancelReplacement}>
          <p>
            {!replacementAfterSaveFailure
              ? "หัวข้อหรือประโยคเปิดนี้ยังไม่ได้เขียนเป็นสคริปต์ ถ้าไปต่อจะหายไป"
              : pendingReplacement.kind === "handoff"
                ? "ข้อความล่าสุดยังอยู่ในหน้านี้ บันทึกให้ได้ก่อน แล้วเราจะส่งไปตัดต่อให้"
                : "ข้อความล่าสุดยังอยู่ในหน้านี้ บันทึกอีกครั้ง หรือทิ้งที่แก้แล้วไปต่อ"}
          </p>
          <div className="hs-end">
            {replacementAfterSaveFailure && <button type="button" className="pk-b2" onClick={saveReplacementAgain}>บันทึกอีกครั้ง</button>}
            {!(replacementAfterSaveFailure && pendingReplacement.kind === "handoff") && (
              <button type="button" className={replacementAfterSaveFailure ? "pk-lk" : "pk-b2"} onClick={dropAndGoOn}>ทิ้งแล้วไปต่อ</button>
            )}
            <button type="button" className="pk-lk" data-first onClick={cancelReplacement}>กลับไปเขียนต่อ</button>
          </div>
        </Paper>
      )}
    </div>
  );
}
