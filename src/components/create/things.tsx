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

function Figure({ art, kind, className, style }: ThingProps & { art: keyof typeof THING_ART; kind: string }) {
  const html = useArt(art);
  return (
    <div className={["pk-thing", "fig", kind, className].filter(Boolean).join(" ")} style={style} aria-hidden="true">
      <div>
        <div className="bo" dangerouslySetInnerHTML={html} />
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
