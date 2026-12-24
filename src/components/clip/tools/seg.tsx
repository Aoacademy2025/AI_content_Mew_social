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

export function Seg<Value extends string>({ choices, chosen, labelledBy, className = "tl-seg", onChoose }: {
  choices: readonly SegChoice<Value>[];
  /** Null: the setting is none of the choices, and none is marked. */
  chosen: Value | null;
  /** The heading above. */
  labelledBy: string;
  className?: string;
  onChoose: (value: Value) => void;
}) {
  const group = useId();
  return (
    <div className={className} role="radiogroup" aria-labelledby={labelledBy}>
      {choices.map(({ value, face, name, shut }) => (
        <label key={value} data-v={value}>
          <input type="radio" name={group} aria-label={name} checked={chosen === value} disabled={shut} onChange={() => onChoose(value)} />
          {face}
        </label>
      ))}
    </div>
  );
}
