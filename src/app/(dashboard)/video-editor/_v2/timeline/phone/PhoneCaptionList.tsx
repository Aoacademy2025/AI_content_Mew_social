"use client";

/**
 * Full caption list sheet (`ซับทั้งหมด`) on phone:
 * Header ("ซับ N แผ่น", "+ เพิ่มซับ", "เสร็จ") + captions grouped by picture window.
 */
import { useMemo } from "react";
import { press, useTime, type CaptionCard, type TimelineEditorModel } from "../types";
import { formatMinutesSeconds } from "./phone-format";
import { PhoneIcon } from "./phone-icons";

export function PhoneCaptionList({
  model,
  onEditCaption,
  onClose,
}: {
  model: TimelineEditorModel;
  onEditCaption: (cardId: string) => void;
  onClose: () => void;
}) {
  const nowMs = useTime(model.transport.clock);
  const cards = model.rows.captions.cards;
  const pics = model.rows.pictures.cards;
  const selectedId = model.selection?.row === "captions" ? model.selection.id : null;
  const spokenId = cards.find((card) => nowMs >= card.startMs && nowMs < card.endMs)?.id ?? null;

  const groups = useMemo(() => {
    if (pics.length === 0) {
      return [{ key: "all", picture: null as CaptionCard["picture"], items: cards }];
    }
    const grouped: { key: string; picture: CaptionCard["picture"]; items: CaptionCard[] }[] = [];
    const assigned = new Set<string>();
    for (const pic of pics) {
      const items = cards.filter((c) => !assigned.has(c.id) && c.startMs >= pic.startMs - 10 && c.startMs < pic.endMs - 10);
      if (items.length > 0) {
        items.forEach((c) => assigned.add(c.id));
        grouped.push({ key: pic.id, picture: items[0].picture, items });
      }
    }
    const rest = cards.filter((c) => !assigned.has(c.id));
    if (rest.length > 0) {
      grouped.push({ key: "rest", picture: rest[0].picture, items: rest });
    }
    return grouped;
  }, [cards, pics]);

  return (
    <section className="te-ph-panel" aria-label="ซับทั้งหมด">
      <div className="te-ph-panel-head">
        <h2>
          ซับ <small>{cards.length} แผ่น</small>
        </h2>
        <button
          type="button"
          className="te-ph-cmd-btn"
          aria-disabled={!model.words.add.available}
          onClick={() => press(model.words.add, model.say)}
        >
          <PhoneIcon name="plus" plate={model.words.add.available} />
          <span>เพิ่มซับ</span>
        </button>
        <button type="button" className="te-ph-done" onClick={onClose}>
          เสร็จ
        </button>
      </div>

      <div className="te-ph-panel-body te-ph-list-body">
        {groups.map((group) => (
          <div key={group.key} className="te-ph-list-group">
            <div
              className="te-ph-list-thumb"
              aria-hidden="true"
              style={
                group.picture?.still
                  ? { backgroundImage: `url(${group.picture.src})`, backgroundSize: "cover", backgroundPosition: "center" }
                  : undefined
              }
            />
            <div className="te-ph-list-rows">
              {group.items.map((card) => {
                const isSelected = selectedId === card.id;
                const isSpoken = spokenId === card.id;
                return (
                  <div
                    key={card.id}
                    className={[
                      "te-ph-list-row",
                      isSelected ? "is-selected" : "",
                      isSpoken ? "is-now" : "",
                    ].filter(Boolean).join(" ")}
                  >
                    <button
                      type="button"
                      className="te-ph-list-pick"
                      aria-current={isSpoken ? "true" : undefined}
                      onClick={() => {
                        model.select({ row: "captions", id: card.id });
                        model.transport.seek(card.startMs + Math.min(200, Math.floor((card.endMs - card.startMs) / 3)));
                      }}
                    >
                      <time>{formatMinutesSeconds(card.startMs)}</time>
                      <span data-te-dots>{card.text || "ซับว่าง"}</span>
                    </button>
                    <button
                      type="button"
                      className="te-ph-ib"
                      data-phone-edit-card={card.id}
                      aria-label={`แก้คำ ${card.text || `ซับ ${card.number}`}`}
                      onClick={() => {
                        model.select({ row: "captions", id: card.id });
                        onEditCaption(card.id);
                      }}
                    >
                      <PhoneIcon name="pen" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
