/**
 * The drawn things of the Create page and the waiting page: one jumps out of each example clip.
 * Size and place on a page are the page's (className, style); how a drawing moves is in things.css.
 * They use the --pk-* colours, so they stand inside `.pk`.
 *
 * This file is heavy (the drawings are inline): the old dashboard must not import it.
 */
import { useId, useMemo, type ComponentType, type CSSProperties } from "react";
import { PrinterMan } from "./printer-man";
import { POUR_VIEW_BOX, THING_ART } from "./things-art";
import "./things.css";

export { PrinterMan };

export type ThingProps = { className?: string; style?: CSSProperties };

/** The drawing with its ids made its own. The same object each render, so the drawing is left alone. */
function useArt(name: keyof typeof THING_ART) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return useMemo(() => ({ __html: THING_ART[name].replaceAll("__ID__", `${id}-`) }), [name, id]);
}

const SPARKS = [
  ["M75 40 Q49 33 27 5", "var(--pk-paper)", 13, 0],
  ["M99 15 Q78 -12 80 -61", "var(--pk-action)", 16, 65],
  ["M132 3 Q122 -10 125 -34", "var(--pk-paper)", 9, 140],
] as const;

function Figure({ art, kind, className, style }: ThingProps & { art: keyof typeof THING_ART; kind: string }) {
  const html = useArt(art);
  return (
    <div className={["pk-thing", "fig", kind, className].filter(Boolean).join(" ")} style={style} aria-hidden="true">
      <div>
        <div className="bo">
          <div dangerouslySetInnerHTML={html} />
          {art === "box" && (
            <svg className="pk-unbox" viewBox="0 0 340 366" focusable="false" aria-hidden="true">
              {SPARKS.map(([d, paint, width, lag]) => (
                <g key={d} style={{ "--lag": `${lag}ms` } as CSSProperties}>
                  <path d={d} pathLength="1" stroke="var(--pk-ink)" strokeWidth={width + 6} />
                  <path d={d} pathLength="1" stroke={paint} strokeWidth={width} />
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}

export const Box = (props: ThingProps) => <Figure art="box" kind="box8" {...props} />;
export const Sail = (props: ThingProps) => <Figure art="sail" kind="sail" {...props} />;
export const Jar = (props: ThingProps) => <Figure art="jar" kind="jar" {...props} />;
/** The coins that lie beside the jar. */
export const JarHeap = (props: ThingProps) => <Figure art="jarHeap" kind="heap" {...props} />;
export const Cup = (props: ThingProps) => <Figure art="cup" kind="cup" {...props} />;
export const Ship = (props: ThingProps) => <Figure art="ship" kind="ship" {...props} />;
export const Kettle = (props: ThingProps) => <Figure art="kettle" kind="kettle" {...props} />;

/** The coffee that runs out of the kettle. */
export function KettlePour({ className, style }: ThingProps) {
  const html = useArt("kettlePour");
  return (
    <svg
      className={["pk-thing", "pour", className].filter(Boolean).join(" ")}
      style={style}
      viewBox={POUR_VIEW_BOX}
      aria-hidden="true"
      dangerouslySetInnerHTML={html}
    />
  );
}

/** Which drawings come with which tile. */
export const TILE_THINGS: Record<string, ComponentType<ThingProps>[]> = {
  unboxing: [Box],
  ayutthaya: [Sail],
  "first-100k": [Jar, JarHeap],
  "rainy-chat": [Cup],
  chaophraya: [Ship],
  "coffee-comic": [Kettle, KettlePour],
  news: [Box],
  doodle: [Box],
  compare: [Box],
  tips: [Box],
};
