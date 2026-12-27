"use client";

/** A row of choices of which one can be marked: radios drawn as the joined keys of the design. */
import { useId, type ReactNode } from "react";

export type SegChoice<Value extends string> = {
  value: Value;
  face: ReactNode;
  /** The name, when the face does not say it. */
  name?: string;
  shut?: boolean;
};

export function Seg<Value extends string>({ choices, chosen, labelledBy, className = "tl-seg", again = false, onChoose }: {
  choices: readonly SegChoice<Value>[];
  /** Null: the setting is none of the choices, and none is marked. */
  chosen: Value | null;
  /** The heading above. */
  labelledBy: string;
  className?: string;
  /** The marked choice can be chosen again, which a radio does not report by itself. */
  again?: boolean;
  onChoose: (value: Value) => void;
}) {
  const group = useId();
  return (
    <div className={className} role="radiogroup" aria-labelledby={labelledBy}>
      {choices.map(({ value, face, name, shut }) => (
        <label key={value} data-v={value}>
          <input
            type="radio" name={group} aria-label={name} checked={chosen === value} disabled={shut} onChange={() => onChoose(value)}
            onClick={again && chosen === value ? () => onChoose(value) : undefined}
          />
          {face}
        </label>
      ))}
    </div>
  );
}
