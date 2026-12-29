import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";
import type { TimelineEditorModel } from "./types";

/** Key repeat belongs to the same history step until release, even if the control loses focus. */
export function useKeyDrag(drag: TimelineEditorModel["drag"]) {
  const release = useRef<(() => void) | null>(null);
  useEffect(() => () => release.current?.(), []);
  return useCallback((event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || !/^(Arrow|Page|Home|End)/.test(event.key)) return;
    if (release.current && event.repeat) return;
    release.current?.();
    drag.start();
    const { currentTarget, key } = event;
    const listeners = new AbortController();
    const options = { signal: listeners.signal, capture: true };
    const finish = () => {
      listeners.abort();
      release.current = null;
      drag.commit();
    };
    release.current = finish;
    window.addEventListener("keyup", e => { if (e.key === key) finish(); }, options);
    window.addEventListener("keydown", e => { if (e.key !== key) finish(); }, options);
    window.addEventListener("pointerdown", finish, options);
    window.addEventListener("blur", finish, { signal: listeners.signal });
    currentTarget.addEventListener("blur", finish, options);
  }, [drag]);
}
