"use client";

import { KitIcon } from "@/components/create/kit";
import type { SaveSignProps } from "./clip-props";

const WORDS = { saved: "บันทึกแล้ว", saving: "กำลังบันทึก", unsaved: "ยังไม่ได้บันทึก" } as const;
const WARN = "M12 3L22 21H2zM10.100 8.300H13.900V14.600H10.100zM10.100 14.900H13.900V18.900H10.100z";

/** One sign for everything a person can change: words, pictures, tools, name. */
export function SaveSign({ save }: SaveSignProps) {
  return (
    <p className="ed-saved" role="status" data-save={save}>
      {save === "saved" && <KitIcon name="ok" />}
      {save === "saving" && <i className="ed-dot" />}
      {save === "unsaved" && (
        <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true">
          <path className="pk-ic-plate" fillRule="evenodd" d={WARN} />
          <path fillRule="evenodd" d={WARN} />
        </svg>
      )}
      <span>{WORDS[save]}</span>
    </p>
  );
}
