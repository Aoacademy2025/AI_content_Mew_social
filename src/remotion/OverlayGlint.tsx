import React from "react";

/** A small specular highlight pinned to the rim, outside the text's layout box. */
export function OverlayGlint({ size, style }: { size: number; style: React.CSSProperties }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 40 40"
      style={{
        position: "absolute", width: size, height: size, overflow: "visible",
        filter: `drop-shadow(0 0 ${size * 0.18}px #fff8ad)`,
        ...style,
      }}
    >
      <path fill="#fffef0" d="M20 0Q21 19 37 20Q21 21 20 40Q19 21 3 20Q19 19 20 0Z" />
    </svg>
  );
}
