"use client";

/**
 * Command row for the chosen item on a phone.
 * Uses the exact Round 1 commands from `model.chosen` (full Thai names such as "แยกตรงเส้นแดง"),
 * plus the phone-specific "แก้คำ" shortcut when a caption is chosen so the keyboard writing bar opens.
 * No `commandPreview` on phone.
 */
import { press, type TimelineCommandId, type TimelineEditorModel } from "../types";
import { PhoneIcon, type PhoneIconName } from "./phone-icons";

const COMMAND_ICON: Record<TimelineCommandId, PhoneIconName> = {
  "caption-split": "cut",
  "caption-merge": "join",
  "caption-delete": "x",
  "picture-change": "swap",
  "picture-shorter": "minus",
  "picture-longer": "plus",
  "headline-write": "pen",
  "headline-remove": "x",
  "presenter-corner": "swap",
  "presenter-place": "mv",
  "presenter-shown": "eye",
  "music-change": "swap",
  "music-remove": "x",
  "picture-split": "cut",
  "picture-delete": "x",
  "headline-here": "swap",
  "voice-muted": "mute",
};

export function PhoneCommandRow({
  model,
  stacked,
  hideIcons,
  headTrailing,
  onWriteCaption,
  onWriteHeadline,
}: {
  model: TimelineEditorModel;
  stacked?: boolean;
  hideIcons?: boolean;
  headTrailing?: React.ReactNode;
  onWriteCaption: () => void;
  onWriteHeadline: () => void;
}) {
  const { chosen, selection, say, words, transport } = model;
  const selectedCaption =
    selection?.row === "captions"
      ? model.rows.captions.cards.find((card) => card.id === selection.id) ?? null
      : null;

  if (!chosen) {
    return (
      <div className={["te-ph-cmd", stacked ? "is-stacked" : ""].filter(Boolean).join(" ")} role="region" aria-label="ทำกับสิ่งที่เลือก">
        <div className="te-ph-cmd-head">
          <span className="te-ph-chip is-ink">ทั้งคลิป</span>
          {headTrailing}
        </div>
        <div className="te-ph-cmd-list">
          <button
            type="button"
            className="te-ph-cmd-btn"
            aria-disabled={!words.add.available}
            onClick={() => press(words.add, say)}
          >
            {!hideIcons && <PhoneIcon name="plus" plate={words.add.available} />}
            <span>เพิ่มซับ</span>
          </button>
          <button
            type="button"
            className="te-ph-cmd-btn"
            aria-disabled={!transport.opening.available}
            onClick={() => press(transport.opening, say)}
          >
            {!hideIcons && <PhoneIcon name={transport.opening.playing ? "stop" : "play"} plate={transport.opening.available} />}
            <span>ดู 3 วิแรก</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={["te-ph-cmd", stacked ? "is-stacked" : ""].filter(Boolean).join(" ")} role="region" aria-label="ทำกับสิ่งที่เลือก">
      <div className="te-ph-cmd-head">
        <span className="te-ph-chip">{chosen.name}</span>
        {stacked && selectedCaption && (
          <p className="te-ph-cmd-preview" data-te-dots>
            {selectedCaption.text || "ซับว่าง"}
          </p>
        )}
        {headTrailing}
      </div>
      <div className="te-ph-cmd-list">
        {selectedCaption && (
          <button type="button" className="te-ph-cmd-btn" data-phone-opener="write-caption" onClick={onWriteCaption}>
            {!hideIcons && <PhoneIcon name="pen" />}
            <span>แก้คำ</span>
          </button>
        )}
        {chosen.commands.map((command) => (
          <button
            key={command.id}
            type="button"
            className="te-ph-cmd-btn"
            data-phone-command={command.id}
            aria-disabled={!command.available}
            onClick={() => {
              if (command.id === "headline-write" && command.available) {
                onWriteHeadline();
                return;
              }
              press(command, say);
            }}
          >
            {!hideIcons && <PhoneIcon name={COMMAND_ICON[command.id]} plate={command.available} />}
            <span>{command.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
