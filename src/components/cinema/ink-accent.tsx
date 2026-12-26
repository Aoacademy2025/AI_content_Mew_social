import "./ink-accent.css";

/** Short strokes stay in the artwork's coordinate system as the illustration moves. */
const MARKS = {
  wave: [
    ["M28 477 Q48 429 103 422", "var(--pk-paper)", 12],
    ["M38 419 Q85 377 147 398", "var(--pk-action)", 10],
    ["M84 373 Q113 362 139 368", "var(--pk-paper)", 6],
  ],
  pop: [
    ["M21 42 Q-5 25 -2 4", "var(--pk-paper)", 9],
    ["M41 16 Q27 -15 56 -44", "var(--pk-action)", 12],
    ["M72 9 Q72 -14 92 -21", "var(--pk-red)", 8],
  ],
} as const;

export function InkAccent({ kind }: { kind: keyof typeof MARKS }) {
  return (
    <svg aria-hidden="true" className={`print-ink print-ink-${kind}`} viewBox={kind === "wave" ? "0 0 728 749" : "0 0 344 391"}>
      {MARKS[kind].map(([d, color, width]) => (
        <g key={d}>
          <path d={d} stroke="var(--pk-ink)" strokeWidth={width + 6} pathLength={1} />
          <path d={d} stroke={color} strokeWidth={width} pathLength={1} />
        </g>
      ))}
    </svg>
  );
}

export function PrintRim() {
  return (
    <svg aria-hidden="true" className="print-ink print-ink-rim" viewBox="0 0 90 160" preserveAspectRatio="none">
      {["action", "ink", "red"].map((color) => (
        <path key={color} d="M0 160V0H90V160Z" pathLength={100} stroke={`var(--pk-${color})`} />
      ))}
    </svg>
  );
}
