import { createElement, useEffect, useState, type ComponentType } from "react";
import { useDelayRender } from "remotion";

type FontStack = string | null | undefined;

function familyName(value: string) {
  return value.trim().replace(/^['"]|['"]$/g, "").toLowerCase();
}

// render-fonts.css is registered synchronously by the Remotion entry. Load every
// weight and unicode range of the selected families, including Thai fallbacks.
// Waiting for document.fonts.ready alone misses fonts not used by the DOM yet.
async function loadFaces(stacks: FontStack[]) {
  const wanted = new Set(stacks.flatMap(stack => stack?.split(",").map(familyName) ?? []));
  const faces: FontFace[] = [];
  document.fonts.forEach(face => {
    if (wanted.has(familyName(face.family))) faces.push(face);
  });
  if (!faces.length) throw new Error("Missing bundled Remotion fonts");
  await Promise.all(faces.map(face => face.load()));
}

// Each render tab receives one immutable job. Mount its scene only once the
// fonts are available: a canvas drawn before then won't repaint by itself.
export function withRenderFonts<P extends object>(Scene: ComponentType<P>, select: (props: P) => FontStack[]) {
  return function FontReadyScene(props: P) {
    const { delayRender, continueRender, cancelRender } = useDelayRender();
    const [handle] = useState(() => delayRender("Loading bundled render fonts"));
    const [stacks] = useState(() => select(props));
    const [ready, setReady] = useState(false);
    useEffect(() => {
      let active = true;
      loadFaces(stacks).then(
        () => { if (active) setReady(true); },
        error => { if (active) cancelRender(error); },
      );
      return () => { active = false; };
    }, [stacks, cancelRender]);
    // Release after the children's layout effects have painted the first frame.
    useEffect(() => {
      if (ready) continueRender(handle);
    }, [ready, handle, continueRender]);
    return ready ? createElement(Scene, props) : null;
  };
}
