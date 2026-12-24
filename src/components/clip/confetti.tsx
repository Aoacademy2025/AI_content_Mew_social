"use client";

/** The dots the clip was printed with fly off, the first time this browser opens the clip. */
import { useEffect, useState, type CSSProperties } from "react";
import { CLIP_STAGES } from "./clip-poses";

const CHEERED = "studio-cheered-clips";
const MOST = 200;

/** The clips this browser has opened, newest first. Null: storage is denied, so nobody knows. */
function cheeredClips(accountId: string): string[] | null {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(`${CHEERED}:${accountId}`) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id) => typeof id === "string") : [];
  } catch {
    return null;
  }
}

/** True during the visit in which this browser opens the finished clip for the first time. */
export function useFirstVisit({ accountId, projectId, ready }: { accountId: string | null; projectId: string; ready: boolean }): boolean {
  const clip = ready && accountId ? `${accountId} ${projectId}` : null;
  const [visit, setVisit] = useState<{ clip: string | null; first: boolean }>({ clip: null, first: false });
  if (visit.clip !== clip) setVisit({ clip, first: Boolean(clip && accountId && cheeredClips(accountId)?.includes(projectId) === false) });
  const first = visit.clip === clip && visit.first;
  useEffect(() => {
    if (!first || !accountId) return;
    const others = (cheeredClips(accountId) ?? []).filter((id) => id !== projectId);
    try {
      window.localStorage.setItem(`${CHEERED}:${accountId}`, JSON.stringify([projectId, ...others].slice(0, MOST)));
    } catch {
      // Storage full: they fly once more next time.
    }
  }, [first, accountId, projectId]);
  return first;
}

const COLOURS = { t: "#00D5C8", c: "#fff8ee", r: "#D92C10", k: "#FFB8A3" };
type Dot = [x: number, y: number, r: number, colour: keyof typeof COLOURS];
/** Placed by the design: free of the letters, his hat and hands and the edge of the print. `r` 0: nine small ones. */
const DOTS: Record<"wide" | "phone", Dot[]> = {
  wide: [[474, 50, 17, "t"], [536, 26, 9, "k"], [586, 74, 28, "c"], [652, 30, 0, "r"], [708, 70, 21, "t"], [742, 14, 9, "c"], [486, 120, 0, "c"], [560, 156, 19, "k"], [640, 142, 9, "t"], [690, 168, 0, "k"], [738, 140, 14, "c"], [462, 196, 11, "r"], [516, 222, 9, "t"], [742, 214, 12, "r"], [462, 262, 8, "k"]],
  phone: [[58, 74, 26, "t"], [128, 50, 13, "k"], [190, 98, 34, "c"], [262, 78, 17, "r"], [110, 122, 12, "c"], [34, 138, 14, "k"], [72, 190, 21, "r"], [136, 176, 15, "t"], [240, 158, 24, "t"], [286, 122, 9, "c"], [284, 212, 13, "k"], [196, 196, 10, "k"], [148, 236, 0, "c"], [26, 226, 10, "t"], [222, 232, 11, "c"], [34, 292, 14, "c"], [300, 268, 9, "t"], [28, 348, 8, "t"]],
};
const NINE = [-13, 0, 13].flatMap((x) => [-13, 0, 13].map((y) => [x, y] as const));

export function Confetti({ phone }: { phone: boolean }) {
  const place = phone ? "phone" : "wide";
  const { sw, sh } = CLIP_STAGES[place];
  return (
    <svg className="cl-dots" viewBox={`0 0 ${sw} ${sh}`} aria-hidden="true">
      {DOTS[place].map(([x, y, r, colour], index) => (
        <g key={index} className="o" style={{ "--x": `${x}px`, "--y": `${y}px`, "--i": index } as CSSProperties}>
          <g>
            {r > 0
              ? <circle r={r} fill={COLOURS[colour]} stroke="#0b0b0b" strokeWidth="4.5" />
              : NINE.map(([cx, cy]) => <circle key={`${cx} ${cy}`} cx={cx} cy={cy} r="4.6" fill={colour === "k" ? "#B3220B" : COLOURS[colour]} />)}
          </g>
        </g>
      ))}
    </svg>
  );
}
