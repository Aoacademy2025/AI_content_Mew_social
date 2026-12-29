"use client";

/**
 * Top bar of the phone editor:
 * - Back arrow (`กลับไปหน้าคลิป`)
 * - Editable clip name + save state (`บันทึกแล้ว` / `กำลังบันทึก` / `ยังไม่ได้บันทึก`)
 * - Undo & Redo (`ย้อนกลับ` / `ทำซ้ำ`)
 * - `MoreMenu` slot (`อื่น ๆ`, provided by task 4 / task 8b)
 */
import type { ReactNode } from "react";
import { press, type TimelineEditorModel } from "../types";
import { PhoneIcon } from "./phone-icons";

const SAVE_LABEL: Record<TimelineEditorModel["save"]["state"], string> = {
  saved: "บันทึกแล้ว",
  saving: "กำลังบันทึก",
  unsaved: "ยังไม่ได้บันทึก",
};

export function PhoneTopBar({
  model,
  moreMenu,
  onEditName,
}: {
  model: TimelineEditorModel;
  moreMenu: ReactNode;
  onEditName: () => void;
}) {
  const saveText = SAVE_LABEL[model.save.state];
  return (
    <header className="te-ph-top">
      <button
        type="button"
        className="te-ph-ib te-ph-back"
        aria-label="กลับไปหน้าคลิป"
        onClick={model.links.back}
      >
        <PhoneIcon name="back" />
      </button>

      <button
        type="button"
        className="te-ph-title-btn"
        aria-label={`แก้ชื่อคลิป ${model.name}`}
        onClick={onEditName}
      >
        <span className="te-ph-title-text" data-te-dots>
          {model.name || "คลิปของฉัน"}
        </span>
        <span className={`te-ph-save is-${model.save.state}`}>
          {model.save.state === "saved" && <PhoneIcon name="ok" plate={false} className="te-ph-save-ic" />}
          <span>{saveText}</span>
        </span>
      </button>
      <span className="te-say" role="status" aria-live="polite">
        {saveText}
      </span>

      <div className="te-ph-top-right">
        <button
          type="button"
          className="te-ph-ib te-ph-ur-btn"
          aria-label="ย้อนกลับ"
          aria-disabled={!model.history.undo.available}
          onClick={() => press(model.history.undo, model.say)}
        >
          <PhoneIcon name="undo" plate={model.history.undo.available} />
        </button>
        <button
          type="button"
          className="te-ph-ib te-ph-ur-btn"
          aria-label="ทำซ้ำ"
          aria-disabled={!model.history.redo.available}
          onClick={() => press(model.history.redo, model.say)}
        >
          <PhoneIcon name="undo" flip plate={model.history.redo.available} />
        </button>
        <div className="te-ph-more-slot">{moreMenu}</div>
      </div>
    </header>
  );
}
