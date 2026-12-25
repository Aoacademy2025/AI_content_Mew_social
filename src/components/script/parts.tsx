"use client";

/** Small parts of the script writer in the new look. */
import { useLayoutEffect, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Sheet } from "@/components/create/sheet";

/** A field that is always as tall as its words: nothing scrolls inside it. */
export function Area({ value, onKeyDown, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value"> & { value: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = field.current;
    if (!node) return;
    let width = -1;
    const fit = () => {
      if (!node.offsetParent) return; // the other half of the page is showing
      node.style.height = "auto";
      node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
      width = node.clientWidth;
    };
    fit();
    const observer = new ResizeObserver(() => { if (node.clientWidth !== width) fit(); });
    observer.observe(node);
    return () => observer.disconnect();
  }, [value]);
  return (
    <textarea
      ref={field}
      value={value}
      {...rest}
      onKeyDown={(event) => {
        // The way round a sheet does not know this kind of field: Tab goes on by itself.
        if (event.key === "Tab") event.stopPropagation();
        onKeyDown?.(event);
      }}
    />
  );
}

/** The button that opens the choice of brand and tone: where the focus goes when what opened a sheet is gone. */
export const BRAND_BUTTON = "hs-brand-button";

/** A sheet over this page. The focus goes back to what opened it. */
export function Paper({ title, holds, onClose, children }: { title: string; holds?: boolean; onClose: () => void; children: ReactNode }) {
  const [opener] = useState(() => {
    const at = document.activeElement;
    return at instanceof HTMLElement && at !== document.body && !at.closest("dialog") ? at : document.getElementById(BRAND_BUTTON);
  });
  return <Sheet title={title} opener={opener} holds={holds} onClose={onClose}>{children}</Sheet>;
}
