"use client";

/**
 * Keyboard-docked writing bar (`mode === "write"`).
 * Keeps the active field immediately above the virtual keyboard while the clip remains visible above it.
 * All inputs use >= 16px font size so mobile browsers never auto-zoom on focus.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { TimelineEditorModel } from "../types";
import type { PhoneWriteKind } from "./use-phone-viewport";

export function PhoneWriteBar({
  model,
  kind,
  captionIndex,
  headlineFocusLine,
  onDone,
}: {
  model: TimelineEditorModel;
  kind: PhoneWriteKind;
  captionIndex: number;
  headlineFocusLine: 1 | 2;
  onDone: () => void;
}) {
  const firstInputRef = useRef<HTMLInputElement>(null);
  const secondInputRef = useRef<HTMLInputElement>(null);
  const [nameDraft, setNameDraft] = useState(model.name);

  useEffect(() => {
    const target = kind === "headline" && headlineFocusLine === 2 ? secondInputRef.current : firstInputRef.current;
    if (!target) return;
    target.focus({ preventScroll: true });
    const end = target.value.length;
    try {
      target.setSelectionRange(end, end);
    } catch {
      /* Ignore selection errors on unsupported input states. */
    }
  }, [kind, captionIndex, headlineFocusLine]);

  const finish = () => {
    if (kind === "name") {
      const trimmed = nameDraft.trim();
      if (trimmed) model.setName(trimmed);
    }
    onDone();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      finish();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onDone();
    }
  };

  if (kind === "headline") {
    const h = model.headline.value;
    return (
      <div className="te-ph-write" role="region" aria-label="แก้พาดหัว">
        <div className="te-ph-write-fields">
          <label className="te-ph-field">
            <span>บรรทัด 1</span>
            <input
              ref={firstInputRef}
              type="text"
              aria-label="บรรทัดแรก"
              placeholder="บรรทัดแรก"
              value={h.headline}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => model.headline.set({ headline: event.target.value, enabled: true })}
              onKeyDown={onKeyDown}
            />
          </label>
          <label className="te-ph-field">
            <span>บรรทัด 2</span>
            <input
              ref={secondInputRef}
              type="text"
              aria-label="บรรทัดเน้น"
              placeholder="บรรทัดเน้น"
              value={h.subheadline ?? ""}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => model.headline.set({ subheadline: event.target.value })}
              onKeyDown={onKeyDown}
            />
          </label>
        </div>
        <button type="button" className="te-ph-done" onClick={finish}>
          เสร็จ
        </button>
      </div>
    );
  }

  if (kind === "name") {
    return (
      <div className="te-ph-write" role="region" aria-label="แก้ชื่อคลิป">
        <div className="te-ph-write-fields">
          <label className="te-ph-field">
            <span>ชื่อคลิป</span>
            <input
              ref={firstInputRef}
              type="text"
              aria-label="ชื่อคลิป"
              maxLength={80}
              value={nameDraft}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              onChange={(event) => {
                setNameDraft(event.target.value);
                if (event.target.value.trim()) model.setName(event.target.value);
              }}
              onKeyDown={onKeyDown}
            />
          </label>
        </div>
        <button type="button" className="te-ph-done" onClick={finish}>
          เสร็จ
        </button>
      </div>
    );
  }

  const caption = model.words.captions[captionIndex];
  const captionNumber = captionIndex + 1;
  return (
    <div className="te-ph-write" role="region" aria-label="แก้ข้อความซับ">
      <div className="te-ph-write-fields">
        <label className="te-ph-field">
          <span>ซับ {captionNumber}</span>
          <input
            ref={firstInputRef}
            type="text"
            aria-label="ข้อความซับ"
            value={caption?.text ?? ""}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            onChange={(event) => model.words.setText(captionIndex, event.target.value)}
            onKeyDown={onKeyDown}
          />
        </label>
      </div>
      <button type="button" className="te-ph-done" onClick={finish}>
        เสร็จ
      </button>
    </div>
  );
}
