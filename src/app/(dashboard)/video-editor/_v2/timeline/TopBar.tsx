"use client";

import { useEffect, useRef, useState } from "react";
import { GoButton } from "@/components/create/kit";
import { allowanceText } from "@/components/layout/poster/poster-account";
import { fetchMe, type MeData } from "@/lib/use-me";
import { TeIcon } from "./icons";
import type { TimelineExportState, TopBarProps } from "./types";
import "./frame.css";

function exportLabel(state: TimelineExportState): string {
  if (state.step === "pictures") return "กำลังใส่ภาพ…";
  if (state.step === "making") return state.percent !== null ? `กำลังส่งออก ${state.percent}%` : "กำลังส่งออก…";
  return "ส่งออกคลิป";
}

export function TopBar({ model, menu }: TopBarProps) {
  const [draftName, setDraftName] = useState<string | null>(null);
  const [me, setMe] = useState<MeData | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    let alive = true;
    fetchMe()
      .then((data) => { if (alive) setMe(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const commitName = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraftName(null);
      return;
    }
    const raw = draftName;
    setDraftName(null);
    if (raw === null) return;
    const trimmed = raw.trim().slice(0, 80);
    if (!trimmed) return;
    if (trimmed !== model.name) model.setName(trimmed);
  };

  const previewWords = model.commandPreview.shown?.done?.words ?? null;
  const allowance = allowanceText(me);
  const exportText = exportLabel(model.exporting.state);

  return (
    <div className="te-topbar">
      <div className="te-h1">
        <button
          type="button"
          className="te-ib"
          aria-label="กลับไปหน้าคลิป"
          title="กลับไปหน้าคลิป"
          onClick={model.links.back}
        >
          <TeIcon name="back" />
        </button>

        <input
          ref={nameRef}
          type="text"
          className="te-nm"
          data-te-dots=""
          aria-label="ชื่อคลิป"
          title={model.name}
          maxLength={80}
          spellCheck={false}
          value={draftName ?? model.name}
          onChange={(event) => {
            cancelledRef.current = false;
            setDraftName(event.target.value);
          }}
          onBlur={commitName}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              nameRef.current?.blur();
            } else if (event.key === "Escape") {
              event.preventDefault();
              cancelledRef.current = true;
              setDraftName(null);
              nameRef.current?.blur();
            }
          }}
        />

        <button
          type="button"
          className="te-ib te-nmp"
          aria-label="แก้ชื่อคลิป"
          title="แก้ชื่อคลิป"
          onClick={() => {
            nameRef.current?.focus();
            nameRef.current?.select();
          }}
        >
          <TeIcon name="pen" />
        </button>

        {previewWords ? (
          <b className="te-iff" role="status" data-te-preview-words="">
            {previewWords}
          </b>
        ) : (
          <span className="te-sv" role="status" data-te-save={model.save.state}>
            {model.save.state === "saved" ? (
              <>
                <TeIcon name="ok" />
                <span>บันทึกแล้ว</span>
              </>
            ) : model.save.state === "saving" ? (
              <span>กำลังบันทึก</span>
            ) : (
              <button
                type="button"
                className="te-sv-btn"
                onClick={() => void model.save.now()}
              >
                ยังไม่ได้บันทึก
              </button>
            )}
          </span>
        )}
      </div>

      <div className="te-h2">
        <ol className="te-steps" aria-label="ขั้นตอน">
          <li>สคริปต์</li>
          <li>เสียงและภาพ</li>
          <li aria-current="step">ตัดต่อ</li>
        </ol>

        {allowance ? <span className="te-qt">{allowance}</span> : null}

        {menu}

        <GoButton
          icon="down"
          className="te-go"
          aria-expanded={model.exporting.isOpen}
          aria-disabled={model.presenter?.placing || undefined}
          title={model.presenter?.placing ? model.exporting.start.reason ?? undefined : undefined}
          onClick={() => (model.exporting.isOpen ? model.exporting.close() : model.exporting.open())}
        >
          {exportText}
        </GoButton>
      </div>
    </div>
  );
}
