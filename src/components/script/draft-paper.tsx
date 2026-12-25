"use client";

/** The script on its paper, and beside it how long it takes to say, what becomes a picture, and the way on. */
import Link from "next/link";
import { type ScriptDraft, type useScriptEditor } from "@/app/(dashboard)/hero-script/_components/ScriptEditorStep";
import { hookFormulaName } from "@/app/(dashboard)/hero-script/_components/HookStep";
import { EDITOR_LOCKED_MESSAGE, fmtTime, useScriptPacing, type ScriptPacingRailProps } from "@/app/(dashboard)/hero-script/_components/ScriptPacingRail";
import { GoButton, KitIcon } from "@/components/create/kit";
import { trackEvent } from "@/lib/client-telemetry";
import { Area } from "./parts";

export type Editor = ReturnType<typeof useScriptEditor>;

const PARTS = [
  { key: "hook", field: "hookText", name: "ประโยคเปิด", rows: 1 },
  { key: "body", field: "bodyText", name: "เนื้อเรื่อง", rows: 5 },
  { key: "cta", field: "ctaText", name: "ปิดท้าย", rows: 1 },
] as const;

export function DraftPaper({ draft, editor, locked, askBrand, onMakeBrand }: {
  draft: ScriptDraft;
  editor: Editor;
  /** It is on its way to the editor: the words stay as they are. */
  locked: boolean;
  askBrand: boolean;
  onMakeBrand: () => void;
}) {
  const { alternativeHooks, hooksDrawerOpen, setHooksDrawerOpen, regenTarget, anyBusy, structureName, bodySceneCount } = editor;
  return (
    <section className="hs-paper pk-pp" aria-label="สคริปต์">
      <div className="hs-head">
        <h2 tabIndex={-1} id="hs-script">{draft.topic}</h2>
      </div>
      {structureName && <p className="hs-note">เล่าแบบ{structureName}</p>}
      {PARTS.map(({ key, field, name, rows }) => (
        <div key={key} className="hs-part">
          <div className="hs-head">
            <h3><label htmlFor={`hs-p-${key}`}>{name}</label></h3>
            {key === "hook" && draft.hookFormula && <span className="hs-note">{hookFormulaName(draft.hookFormula)}</span>}
            {key === "body" && <span className="hs-note">{bodySceneCount} บรรทัด 1 บรรทัดได้ 1 ภาพ</span>}
            <span className="hs-tools">
              {key === "hook" && alternativeHooks.length > 0 && (
                <button type="button" className="pk-lk" aria-expanded={hooksDrawerOpen} onClick={() => setHooksDrawerOpen((open) => !open)}>
                  <KitIcon name="swap" />ดูอีก {alternativeHooks.length} แบบ
                </button>
              )}
              <button
                type="button"
                className="pk-lk"
                aria-label={`${regenTarget === key ? "กำลังเขียน" : "เขียนใหม่"} ${name}`}
                aria-disabled={anyBusy || undefined}
                onClick={() => { if (!anyBusy) void editor.handleRegen(key); }}
              >
                <KitIcon name="again" />{regenTarget === key ? "กำลังเขียน" : "เขียนใหม่"}
              </button>
            </span>
          </div>
          <Area
            id={`hs-p-${key}`}
            rows={rows}
            value={draft[field]}
            disabled={locked}
            aria-describedby={key === "hook" && !draft.hookText.trim() ? "hs-need" : undefined}
            onChange={(event) => editor.editSection({ [field]: event.target.value })}
          />
          {key === "hook" && !draft.hookText.trim() && <p id="hs-need" className="hs-need">ใส่ประโยคเปิดก่อน แล้วเราจะบันทึกและส่งไปตัดต่อให้ได้</p>}
          {key === "hook" && hooksDrawerOpen && alternativeHooks.length > 0 && (
            <ul className="hs-lines" aria-label="ประโยคเปิดแบบอื่น กดเพื่อสลับกับประโยคที่ใช้อยู่">
              {alternativeHooks.map((other, index) => (
                <li key={`${other.formula}-${index}`}>
                  <button type="button" onClick={() => editor.swapAlternativeHook(index)}>
                    <span>{hookFormulaName(other.formula)}</span>
                    <b>{other.text}</b>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {askBrand && (
        <div className="hs-ask">
          <p>อยากให้ครั้งหน้าจำน้ำเสียงและคนดูของช่องนี้ไหม</p>
          <button type="button" className="pk-lk" onClick={onMakeBrand}>เก็บเป็นแบรนด์</button>
          <button type="button" className="pk-lk" aria-label="ไม่ต้อง ปิดคำแนะนำเรื่องแบรนด์" onClick={() => editor.setBrandNudgeDismissed(true)}>ไม่ต้อง</button>
        </div>
      )}
    </section>
  );
}

export function DraftSide(props: ScriptPacingRailProps & { draft: ScriptDraft; onSaveAgain: () => void }) {
  const { draft, saveState, canSendToEditor, generating, compacting, sending, handoffPending, onCompact, onOpenEditorProject, onCreateEditorProject, onSaveAgain } = props;
  const { copied, targetSec, wordBudget, wordCount, estimatedSec, maxBudget, isOverBudget, fillPct, segments, handleCopy } = useScriptPacing(props);
  const going = sending || handoffPending;
  const opening = draft.hookText.trim();
  const cannotShorten = compacting || generating || going || !opening;
  const sent = draft.status === "sent";
  const shorten = compacting ? "กำลังย่อ" : `ย่อให้พอดี ${targetSec} วินาที`;

  return (
    <aside className="hs-rail" aria-label="เวลาพูดและส่งไปตัดต่อ">
      <div>
        <p className="hs-long"><b>{Math.round(estimatedSec)} วินาที</b> จากที่ตั้งไว้ {targetSec}</p>
        <div className="hs-bar" data-over={isOverBudget || undefined} role="progressbar" aria-label="ความยาวเทียบกับที่ตั้งไว้" aria-valuenow={Math.min(wordCount, maxBudget)} aria-valuemin={0} aria-valuemax={maxBudget} aria-valuetext={`${wordCount} คำ จากราว ${wordBudget} คำ`}>
          <i style={{ width: `${fillPct}%` }} />
        </div>
        <p className="hs-note">{wordCount} คำ จากราว {wordBudget} คำ</p>
        {isOverBudget && <p className="hs-need">ยาวเกินไป พูดไม่จบใน {targetSec} วินาที</p>}
        <button type="button" className={isOverBudget ? "pk-b2" : "pk-lk"} aria-disabled={cannotShorten || undefined} onClick={() => { if (!cannotShorten) onCompact(); }}>{shorten}</button>
      </div>

      {canSendToEditor ? (
        <div className="hs-send">
          {sent && <p>{draft.editorProjectAvailable ? "ส่งไปตัดต่อแล้ว แก้ตรงนี้ไม่เปลี่ยนงานที่ส่งไป" : "ส่งไปตัดต่อแล้ว แต่เปิดงานเดิมไม่ได้แล้ว"}</p>}
          {sent && draft.editorProjectAvailable && draft.editorProjectId && (
            <button type="button" className="pk-b2" disabled={going} onClick={() => onOpenEditorProject(draft.editorProjectId!)}>เปิดงานเดิม</button>
          )}
          <GoButton
            icon="clips"
            disabled={!opening}
            aria-disabled={going || undefined}
            data-pressed={going || undefined}
            onClick={() => { if (!going) onCreateEditorProject(); }}
          >
            {going ? "กำลังส่ง" : sent ? "สร้างงานใหม่" : "ส่งไปตัดต่อ"}
          </GoButton>
        </div>
      ) : (
        <div className="hs-send">
          <p>{EDITOR_LOCKED_MESSAGE}</p>
          <Link
            className="pk-b2"
            href="/pricing?source=hero_script_editor_lock"
            onClick={() => trackEvent("hero_script_upgrade_clicked", { properties: { surface: "editor_lock" } })}
          >
            ดูแผนราคา
          </Link>
        </div>
      )}

      <div className="hs-kept">
        <button type="button" className="pk-lk" onClick={() => { void handleCopy(); }}>{copied ? <><KitIcon name="ok" />คัดลอกแล้ว</> : "คัดลอกทั้งหมด"}</button>
        {saveState === "failed"
          ? <span>บันทึกไม่สำเร็จ <button type="button" className="pk-lk" onClick={onSaveAgain}>บันทึกอีกครั้ง</button></span>
          : <span className="hs-note">{saveState === "saving" ? "กำลังบันทึก" : saveState === "saved" ? "บันทึกแล้ว" : saveState === "needs-hook" ? "ยังไม่ได้บันทึก" : ""}</span>}
      </div>

      {segments.length > 0 && (
        <div className="hs-pics">
          <h3>ภาพที่จะได้ {segments.length} ภาพ</h3>
          <ol tabIndex={0} aria-label="บทพูดของแต่ละภาพ">
            {segments.map((part) => (
              <li key={part.index}><time>{fmtTime(part.start)}</time><span>{part.text}</span></li>
            ))}
          </ol>
        </div>
      )}
    </aside>
  );
}
