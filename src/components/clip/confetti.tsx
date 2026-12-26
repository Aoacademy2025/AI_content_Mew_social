"use client";

/** The dots the clip was printed with fly off, the first time this browser opens the clip. */
import { useEffect, useRef, useState, type CSSProperties } from "react";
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

/** Stage-local canvas. Its lower edge follows the playback controls, including on a short phone. */
export function PaperBurst({ phone }: { phone: boolean }) {
  const paper = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = paper.current;
    const stage = canvas?.parentElement;
    const picture = stage?.querySelector(".cl-pic");
    const controls = stage?.querySelector(".cl-ctl");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!canvas || !picture || !controls || motion.matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const chips = Array.from({ length: phone ? 32 : 58 }, (_, i) => ({
      side: i % 2 ? 1 : -1, delay: Math.random() * .17,
      vx: 50 + Math.random() * (phone ? 200 : 440), vy: -100 - Math.random() * 530,
      spin: (Math.random() - .5) * 18, size: 4 + Math.random() * 7, type: i % 5,
      fill: ["#00d5c8", "#fff8ee", "#ff3d1f", "#ffcc29"][i % 4],
    }));
    let frame = 0;
    const timer = window.setTimeout(() => {
      const bounds = canvas.getBoundingClientRect();
      const rect = picture.getBoundingClientRect();
      const { width, height } = bounds;
      const end = Math.min(height, rect.bottom - bounds.top, controls.getBoundingClientRect().top - bounds.top - 12);
      if (end <= 0 || !rect.width || !width) return;
      const x = rect.left - bounds.left + rect.width / 2;
      const y = rect.top - bounds.top + rect.height * .44;
      const ratio = Math.min(2, window.devicePixelRatio);
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.scale(ratio, ratio);
      ctx.beginPath();
      ctx.rect(0, 0, width, end);
      ctx.clip();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = "#131211";
      const start = performance.now();
      const tick = (now: number) => {
        const seconds = (now - start) / 1000;
        ctx.clearRect(0, 0, width, height);
        for (const chip of chips) {
          const t = seconds - chip.delay;
          if (t < 0 || t > 1.45) continue;
          const px = x + chip.side * (rect.width * .43 + chip.vx * (1 - Math.exp(-1.32 * t)) / .97);
          const py = y + chip.vy * t + 490 * t * t;
          if (px < 0 || px > width || py < 0 || py > end) continue;
          const k = chip.size * Math.min(1, (1.45 - t) * 3, (end - py) / 32);
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(chip.spin * t);
          ctx.fillStyle = chip.fill;
          ctx.beginPath();
          if (chip.type === 0) ctx.arc(0, 0, k * .7, 0, Math.PI * 2);
          else if (chip.type === 1) {
            for (let j = 0; j < 8; j++) {
              const a = j * Math.PI / 4, r = k * (j % 2 ? .35 : 1.45);
              ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
            }
            ctx.closePath();
          } else ctx.rect(-k, -k * .38, 2 * k, k * .76 * Math.cos(9 * t));
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
        if (seconds < 1.65) frame = requestAnimationFrame(tick);
        else stop();
      };
      frame = requestAnimationFrame(tick);
      window.addEventListener("resize", stop);
    }, 425);
    function stop() {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", stop);
      motion.removeEventListener("change", stop);
      canvas!.width = 0;
    }
    motion.addEventListener("change", stop);
    return stop;
  }, [phone]);
  return <canvas className="cl-burst" ref={paper} aria-hidden="true" />;
}
