"use client";

import type { ClipSession } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { useNewEditorKnown } from "@/lib/use-studio-look";

/**
 * What a clip page says of changes of the detailed editor that wait in this browser. Null: nothing to say.
 * Without a way to that editor (it was switched off for this person) it is said until the person has read it. They still
 * wait after that, and with the editor back it is said again.
 */
export function useDetailedEdits({ detailedEdits, restore }: Pick<ClipSession, "detailedEdits" | "restore">) {
  const hasEditor = useNewEditorKnown();
  // One question after the other, and none before it is known whether there is a way to that editor.
  if (!detailedEdits || restore || hasEditor === null || (!hasEditor && detailedEdits.told)) return null;
  return {
    title: "มีการแก้จากหน้าปรับแบบละเอียดที่ยังไม่ได้บันทึก",
    description: hasEditor ? "" : "ตอนนี้ยังเปิดหน้านั้นไม่ได้",
    hasEditor, openLabel: "เปิดดู", keepLabel: "เก็บไว้ก่อน", discardLabel: "ทิ้ง",
    keep: detailedEdits.keep, discard: detailedEdits.discard,
  };
}
