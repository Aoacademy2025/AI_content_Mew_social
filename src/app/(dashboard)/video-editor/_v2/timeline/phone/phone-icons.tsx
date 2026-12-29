"use client";

/**
 * Shared icon shapes for the phone editor: solid ink with a small turquoise plate behind,
 * matching the approved studio icon family.
 */
const PHONE_ICON_PATHS = {
  back: "M10.5 4.5L3.5 12l7 7.5v-5H20.5v-5H10.5z",
  ok: "M3.5 12.7l2.4-2.4 4 4L18.2 6l2.4 2.4L9.9 19z",
  down: "M10 3h4v6h4.5L12 15.5 5.5 9H10zM4 18.5H20v2.5H4z",
  up: "M12 3L18.5 9.5H14v6h-4v-6H5.5zM4 18.2H20V20.7H4z",
  plus: "M10.2 4h3.6V10.2H20v3.6H13.8V20H10.2V13.8H4V10.2H10.2z",
  minus: "M4 10.2H20v3.6H4z",
  play: "M6 4.2L19.5 12 6 19.8z",
  stop: "M6.5 4.5H10V19.5H6.5zM14 4.5H17.5V19.5H14z",
  snd: "M3 9.3H6.7L12 5V19L6.7 14.7H3zM14.7 9.3l1.5-1.3c2 2.4 2 5.6 0 8l-1.5-1.3c1.3-1.6 1.3-3.8 0-5.4zM17.5 6.9l1.5-1.3c3.2 3.8 3.2 9 0 12.8l-1.5-1.3c2.5-3 2.5-7.2 0-10.2z",
  mute: "M3 9.3H6.7L12 5V19L6.7 14.7H3zM14.5 9.5l1.6-1.6 2.4 2.4 2.4-2.4 1.6 1.6-2.4 2.5 2.4 2.5-1.6 1.6-2.4-2.4-2.4 2.4-1.6-1.6 2.4-2.5z",
  undo: "M10 3.5V7.5H13.5a6.3 6.3 0 0 1 0 12.6H7.5V17.3H13.5a3.5 3.5 0 0 0 0-7H10V14L3.5 8.8z",
  x: "M5.7 3.5L12 9.8l6.3-6.3 2.2 2.2L14.2 12l6.3 6.3-2.2 2.2L12 14.2l-6.3 6.3-2.2-2.2L9.8 12 3.5 5.7z",
  swap: "M4 7H14V3.7L20.5 8.3 14 12V9.5H4zM20 15H10V12.7L3.5 16.7 10 20.7V17.5H20z",
  sub: "M2.5 5H21.5V19H2.5zM5 11.5H13V15.5H5zM14.5 11.5H19V15.5H14.5z",
  head: "M4 3.5H20V8.5H18V6.5H14V18.5H16.5V20.5H7.5V18.5H10V6.5H6V8.5H4z",
  logo: "M9.3 3.5h5.4v5.7l1.6 3.8H19.7v4.2H4.3v-4.2H7.7l1.6-3.8zM4.5 18.8h15v2h-15z",
  music: "M9 5.5L20 3.2V16a2.9 2.7 0 1 1-1.7-2.5V7.7l-7.6 1.6v9.2a2.9 2.7 0 1 1-1.7-2.5z",
  clips: "M8.5 2.8H20.7V16.5H18.5V5H8.5zM3 7.5H16V21.2H3zM4.8 18.5H14.2L10.8 12.5 8.6 16 7.3 14.3z",
  pal: "M12 3a9 9 0 0 0 0 18c1.8 0 2.3-1.2 1.9-2.6-.5-1.7.4-2.9 2.1-2.9h1.8A3.2 3.2 0 0 0 21 12.3C21 7 17 3 12 3zM5.7 11.7a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0zM8.8 7.6a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0zM14 8.2a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0z",
  cut: "M10.7 3H13.3V21H10.7zM3 7H8V17H3zM16 7H21V17H16z",
  join: "M3 7H9V10.5H15V7H21V17H15V13.5H9V17H3z",
  dots: "M3 10H7V14H3zM10 10H14V14H10zM17 10H21V14H17z",
  eye: "M12 5C6.5 5 3 9.5 1.8 12 3 14.5 6.5 19 12 19s9-4.5 10.2-7C21 9.5 17.5 5 12 5zM12 7.8a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  pen: "M16.3 3.5l4.2 4.2L8.2 20 3 21l1-5.2z",
  star: "M12 2.8l2.8 6 6.5.8-4.8 4.5 1.2 6.5L12 17.4l-5.7 3.2 1.2-6.5L2.7 9.6l6.5-.8z",
  zout: "M10 2a8 8 0 0 1 6.3 12.9L21.5 20 19.6 21.9 14.5 16.6A8 8 0 1 1 10 2zM10 4.6a5.4 5.4 0 1 0 .01 10.8a5.4 5.4 0 1 0-.01-10.8zM7 8.9h6v2.2H7z",
  zin: "M10 2a8 8 0 0 1 6.3 12.9L21.5 20 19.6 21.9 14.5 16.6A8 8 0 1 1 10 2zM10 4.6a5.4 5.4 0 1 0 .01 10.8a5.4 5.4 0 1 0-.01-10.8zM8.9 7h2.2v1.9H13v2.2h-1.9V13H8.9v-1.9H7V8.9h1.9z",
  full: "M3 3h7v2.8H5.8V10H3zM14 3h7v7h-2.8V5.8H14zM3 14h2.8v4.2H10V21H3zM18.2 14H21v7h-7v-2.8h4.2z",
  rows: "M3 4h18v4H3zM3 10h18v4H3zM3 16h18v4H3z",
  mv: "M2 12l6.5-6v4h7V6L22 12l-6.5 6v-4h-7v4z",
} as const;

export type PhoneIconName = keyof typeof PHONE_ICON_PATHS;

export function PhoneIcon({
  name,
  className,
  flip,
  plate = true,
}: {
  name: PhoneIconName;
  className?: string;
  flip?: boolean;
  plate?: boolean;
}) {
  return (
    <svg
      className={[
        "te-ph-ic",
        flip ? "is-flip" : "",
        className ?? "",
      ].filter(Boolean).join(" ")}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      {plate && <path className="te-ph-ic-pt" fillRule="evenodd" d={PHONE_ICON_PATHS[name]} />}
      <path fillRule="evenodd" d={PHONE_ICON_PATHS[name]} />
    </svg>
  );
}
