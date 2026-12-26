"use client";

import { useEffect, useRef } from "react";

const LINE = { fill: "none", strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** A limb: a wide ink line with a narrower one of paper on it. */
function Limb({ d }: { d: string }) {
  return <><path d={d} {...LINE} stroke="#0b0b0b" strokeWidth="44" /><path d={d} {...LINE} stroke="#fff8ee" strokeWidth="28" /></>;
}

function RestingArm({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 120 180" aria-hidden="true">
      <Limb d="M112 16C40 20 30 90 62 146" />
      <g transform="translate(66 150) rotate(170) scale(1.2)">
        <ellipse rx="27" ry="25" fill="#ffd9b8" stroke="#0b0b0b" strokeWidth="7" />
        <path d="M-8 -22Q-10 -8 -6 0M6 -23Q6 -10 9 -2M-20 8Q-4 4 6 12" {...LINE} stroke="#0b0b0b" strokeWidth="4" />
      </g>
    </svg>
  );
}

function WavingArm() {
  const fingers = "M0 0L-18 -24M0 0L-9 -39M0 0L9 -39M0 0L19 -25M0 4L-36 8";
  return (
    <svg className="dr-arm" viewBox="0 0 200 220" aria-hidden="true">
      <g className="dr-wave">
        <Limb d="M10 190C70 200 110 160 120 100" />
        <g transform="translate(124 74) rotate(12) scale(1.35)">
          <path d={fingers} {...LINE} stroke="#0b0b0b" strokeWidth="30" />
          <ellipse rx="24" ry="24" fill="#ffd9b8" stroke="#0b0b0b" strokeWidth="7" />
          <path d={fingers} {...LINE} stroke="#ffd9b8" strokeWidth="17" />
          <ellipse cy="1" rx="21" ry="21" fill="#ffd9b8" />
        </g>
      </g>
    </svg>
  );
}

function Leg({ x, className }: { x: number; className: string }) {
  return (
    <g className={className}><g transform={`translate(${x} 0)`}>
      <Limb d="M70 0C74 40 68 70 74 112" />
      <path d="M58 66Q70 74 84 66M58 82Q72 90 86 82" {...LINE} stroke="#ff3d1f" strokeWidth="7" />
      <path d="M48 104C46 100 90 98 96 106C114 122 154 124 158 144C160 158 154 160 144 160L50 160C40 160 42 130 48 104Z" fill="#00d5c8" stroke="#0b0b0b" strokeWidth="8" strokeLinejoin="round" />
      <path d="M46 146L156 146" {...LINE} stroke="#0b0b0b" strokeWidth="6" />
      <path d="M92 116L106 108M106 122L120 114" {...LINE} stroke="#fff8ee" strokeWidth="6" />
    </g></g>
  );
}

/** A clip with arms and legs, sitting on the edge of the paper. When something went wrong it shrugs instead of waving. */
export function Sitter({ clip, label, shrug }: { clip: string; label?: string; shrug: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
    const film = video.current;
    if (!film || saving) return;
    const motion = matchMedia("(prefers-reduced-motion: no-preference)");
    // The small file is enough for a phone, at a quarter of the weight.
    const sync = () => {
      if (!motion.matches || document.hidden) return film.pause();
      if (!film.src) film.src = `/create/${clip}/${matchMedia("(max-width: 760px)").matches ? "small" : "big"}.mp4`;
      film.play().catch(() => {}); // a browser that refuses keeps the picture
    };
    sync();
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      film.pause();
    };
  }, [clip]);
  return (
    <div className="dr-sit" data-shrug={shrug || undefined}>
      <div className="dr-clip">
        <video key={clip} ref={video} poster={`/create/${clip}/small.jpg`} muted loop playsInline preload="none" {...(label ? { "aria-label": label } : { "aria-hidden": true })} tabIndex={-1} />
      </div>
      <RestingArm className="dr-rest" />
      {shrug ? <RestingArm className="dr-rest dr-two" /> : <WavingArm />}
      <svg className="dr-legs" viewBox="0 -10 330 190" aria-hidden="true">
        <Leg x={0} className="dr-leg" />
        <Leg x={130} className="dr-leg dr-late" />
      </svg>
    </div>
  );
}
