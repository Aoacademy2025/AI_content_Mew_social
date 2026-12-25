"use client";

/**
 * The cinema of the campaign "ราคาผู้ก่อตั้ง" as React parts. What they show comes from numbers alone
 * (`foundingStatus()`, minutes of a plan). They are pictures: the words beside them say the same, so readers skip them.
 */
import { useEffect, useId, useLayoutEffect, useRef, type RefObject } from "react";
import "./cinema.css";
import { PAY_CARD, PAY_PHONE, SEAT, SOFA, STOOL, type Drawing } from "./furniture";
import { fillFullHall, fillHall, type HallNumbers, type HallScene } from "./hall";
import { PAPER } from "./ink";
import { SKIN, TAKEN_SEAT, person, type Person } from "./people";
import { KERNEL, bucket } from "./popcorn";
import { STAR, STAR_BOX, STAR_STRIP_BOX } from "./star";

export { partOf, starParts, type HallNumbers, type HallScene, type HallShape } from "./hall";
export type { Person } from "./people";

/** An id that two drawings on one page do not share, and that the server and the browser agree on. */
const useDrawingId = () => `cn${useId().replace(/\W/g, "")}`;
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

function Picture({ svg, box, className }: Drawing & { className?: string }) {
  return <svg className={className ? `cn-pic ${className}` : "cn-pic"} viewBox={box} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Seats and people of the campaign, from what `foundingStatus()` says. */
export const seatsOf = (founding: { total: number; remaining: number }): HallNumbers =>
  ({ total: founding.total, taken: founding.total - founding.remaining });

/** Draws again when the room changes its size and when the letters have their final shape. */
function useDrawing(svg: RefObject<SVGSVGElement | null>, draw: (svg: SVGSVGElement) => void, key: string) {
  const latest = useRef(draw);
  useBrowserLayoutEffect(() => { latest.current = draw; });
  useBrowserLayoutEffect(() => {
    const node = svg.current;
    const room = node?.parentElement;
    if (!node || !room) return;
    let frame = 0;
    let gone = false;
    const again = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (!gone) latest.current(node); });
    };
    latest.current(node);
    const observer = new ResizeObserver(again);
    observer.observe(room);
    window.addEventListener("resize", again);
    void document.fonts?.ready.then(() => { if (!gone) again(); });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", again);
    };
  }, [svg, key]);
}

/**
 * The hall: `seats.total` seats that can be counted, `seats.taken` of them turquoise. `scene` is asked in the browser
 * for what stands in front of it; null = not ready. `shape`: a word that changes when the scene does.
 */
export function Hall({ seats, scene, shape = "", className }: {
  seats: HallNumbers;
  scene: () => HallScene | null;
  shape?: string;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const id = useDrawingId();
  useDrawing(svg, (node) => {
    const now = scene();
    if (now) fillHall(node, seats, now, id);
  }, `${seats.total}/${seats.taken}/${shape}`);
  return <svg ref={svg} className={className ? `cn-hall ${className}` : "cn-hall"} viewBox="0 0 100 1" aria-hidden="true" data-hall="" />;
}

/** Everybody has come. `room` says in the browser how much space there is. */
export function FullHall({ seats, room, shape = "", className }: {
  seats: HallNumbers;
  room: () => Parameters<typeof fillFullHall>[2] | null;
  shape?: string;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const id = useDrawingId();
  useDrawing(svg, (node) => {
    const now = room();
    if (now) fillFullHall(node, seats, now, id);
  }, `${seats.total}/${shape}`);
  return <svg ref={svg} className={className ? `cn-hall ${className}` : "cn-hall"} viewBox="0 0 100 1" aria-hidden="true" data-hall="full" />;
}

/** The one who jumps out of the hall with his popcorn. */
export const Star = ({ className, room }: { className?: string; room?: "strip" }) =>
  <Picture svg={STAR} box={room ? STAR_STRIP_BOX : STAR_BOX} className={className} />;

/** One guest in a turquoise seat, whole. */
export function Guest({ who, className, box = "-46 -106 92 113" }: { who: Pick<Person, "hair"> & Partial<Person>; className?: string; box?: string }) {
  const guest: Person = { hairColour: "#0b0b0b", mouth: "laugh", cloth: PAPER, skin: SKIN[0], ...who };
  return <Picture svg={TAKEN_SEAT + person(guest)} box={box} className={className} />;
}

/** A bucket with one kernel for every minute. `unit`: css length of one unit of the drawing. */
export function Popcorn({ minutes, unit, className }: { minutes: number; unit?: string; className?: string }) {
  const id = useDrawingId();
  const { svg, box, kernels } = bucket(minutes, id);
  return (
    <svg
      className={className ? `cn-pic ${className}` : "cn-pic"}
      style={unit ? { width: `calc(${box[2]} * ${unit})` } : undefined}
      viewBox={box.join(" ")}
      data-kernels={kernels}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export const Kernel = ({ className }: { className?: string }) => <Picture svg={KERNEL} box="-12 -12 24 24" className={className} />;

const PLAN_SEATS = { FREE: STOOL, PRO: SEAT, BUSINESS: SOFA };
/** What a plan sits on: a stool, a cinema seat, a sofa. */
export const PlanSeat = ({ plan, className }: { plan: keyof typeof PLAN_SEATS; className?: string }) =>
  <Picture {...PLAN_SEATS[plan]} className={className} />;

export const PayPhone = ({ className }: { className?: string }) => <Picture {...PAY_PHONE} className={className} />;
export const PayCard = ({ className }: { className?: string }) => <Picture {...PAY_CARD} className={className} />;

/** The yellow ticket. It says how much less, never a sum: the sum is said once, in the payment window. */
export const SaveTicket = ({ percentOff, className }: { percentOff: number; className?: string }) => (
  <span className={className ? `cn-save ${className}` : "cn-save"}>{percentOff === 50 ? "ลดครึ่งราคา" : `ลด ${percentOff}%`}</span>
);

/** The yellow ground with its rays. Yellow belongs to the campaign and to nothing else. */
export const Rays = () => <div className="cn-rays" aria-hidden="true" />;
