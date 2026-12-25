"use client";

/** Five opening lines for the topic: read, chosen, changed, before the whole script is written. */
import { forwardRef, useEffect, useRef } from "react";
import { hookFormulaName, useHookStep, type HookStepHandle, type HookStepProps } from "@/app/(dashboard)/hero-script/_components/HookStep";
import { GoButton, KitIcon } from "@/components/create/kit";
import { Area } from "./parts";

export const Openings = forwardRef<HookStepHandle, HookStepProps & { /** The turquoise button of the screen is here. */ leads: boolean }>(function Openings({ leads, ...props }, ref) {
  const { selectedHook, onGenerateWithHook, generateDisabled = false, generating = false } = props;
  const { loading, hooks, selectedIndex, currentContext, handleFetchHooks, selectHook, editSelectedText } = useHookStep(props, ref);
  const list = useRef<HTMLUListElement>(null);
  const picked = useRef<number | null>(null);
  useEffect(() => {
    // The line that was pressed has become a field: the person goes on writing in it.
    if (selectedIndex !== null && selectedIndex !== picked.current) list.current?.querySelector("textarea")?.focus();
    picked.current = selectedIndex;
  }, [selectedIndex]);
  const chosen = selectedHook && selectedIndex !== null && selectedHook.contextKey === currentContext;
  const busy = generateDisabled || generating;
  const write = () => { if (!busy) onGenerateWithHook?.(); };
  const words = generating ? "กำลังเขียน" : "เขียนต่อจากประโยคนี้";

  return (
    <section className="hs-open" aria-label="ประโยคเปิด">
      <div className="hs-head">
        <h2>เลือกประโยคเปิด</h2>
        {!loading && (
          <button type="button" className="pk-lk" onClick={() => { void handleFetchHooks(); }}>
            <KitIcon name="again" />{hooks.length > 0 ? "ขออีกชุด" : "ลองอีกครั้ง"}
          </button>
        )}
      </div>
      <p className="hs-said" role="status">{loading ? "กำลังคิดประโยคเปิด" : hooks.length > 0 ? `มีให้เลือก ${hooks.length} ประโยค` : ""}</p>
      {loading && <div className="hs-wait" aria-hidden="true"><i /><i /><i /><i /></div>}
      {!loading && hooks.length === 0 && <p>ยังไม่ได้ประโยคเปิดมา</p>}
      {!loading && hooks.length > 0 && (
        <ul ref={list} className="hs-lines">
          {hooks.map((hook, index) => (
            <li key={index} data-on={selectedIndex === index || undefined}>
              {selectedIndex === index && selectedHook ? (
                <label>
                  <span>{hookFormulaName(hook.formula)}</span>
                  <Area rows={1} value={selectedHook.text} onChange={(event) => editSelectedText(event.target.value)} />
                </label>
              ) : (
                <button type="button" onClick={() => selectHook(index, hook)}>
                  <span>{hookFormulaName(hook.formula)}</span>
                  <b>{hook.text}</b>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!loading && chosen && (
        <div className="hs-acts">
          {leads
            ? <GoButton icon="pen" aria-disabled={busy || undefined} data-pressed={generating || undefined} onClick={write}>{words}</GoButton>
            : <button type="button" className="pk-b2" aria-disabled={busy || undefined} onClick={write}>{words}</button>}
          <p>แก้คำในประโยคที่เลือกได้เลย</p>
        </div>
      )}
    </section>
  );
});
