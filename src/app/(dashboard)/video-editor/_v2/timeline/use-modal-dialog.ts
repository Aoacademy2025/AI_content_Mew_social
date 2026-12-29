"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = [
  "button:not([disabled])",
  "a[href]",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function visibleFocusables(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el.closest("[hidden], [inert]")) return false;
    const style = window.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") return false;
    return el.getClientRects().length > 0;
  });
}

function isUsableTarget(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.closest("[hidden], [inert]")) return false;
  return el.getClientRects().length > 0;
}

export type UseModalDialogOptions = {
  open: boolean;
  dialogRef: RefObject<HTMLElement | null>;
  /** Called on Escape. Omit when the dialog must not be dismissed with Escape (e.g. conflict). */
  onEscape?: () => void;
  /** Optional fallback element if the previously focused element is gone when closing. */
  fallbackFocus?: () => HTMLElement | null;
};

/**
 * Keeps keyboard focus (Tab and Shift+Tab) trapped inside an `aria-modal` dialog, handles
 * Escape when allowed, and restores focus to the opener (or a sensible fallback) on every
 * way of closing (buttons, Escape, backdrop click, or state close).
 */
export function useModalDialog({ open, dialogRef, onEscape, fallbackFocus }: UseModalDialogOptions) {
  const onEscapeRef = useRef(onEscape);
  const fallbackRef = useRef(fallbackFocus);
  const previousRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    onEscapeRef.current = onEscape;
    fallbackRef.current = fallbackFocus;
  });

  useEffect(() => {
    if (open) {
      if (!wasOpenRef.current) {
        const active = document.activeElement;
        previousRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
        wasOpenRef.current = true;
      }

      const dialog = dialogRef.current;
      if (dialog && !dialog.contains(document.activeElement)) {
        const items = visibleFocusables(dialog);
        (items[0] ?? dialog).focus({ preventScroll: true });
      }

      const onKeyDown = (event: KeyboardEvent) => {
        const box = dialogRef.current;
        if (!box) return;

        if (event.key === "Escape") {
          if (onEscapeRef.current) {
            event.preventDefault();
            event.stopPropagation();
            onEscapeRef.current();
          }
          return;
        }

        if (event.key !== "Tab") return;
        const items = visibleFocusables(box);
        if (items.length === 0) {
          event.preventDefault();
          box.focus({ preventScroll: true });
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (!box.contains(active) || active === first || active === box) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (!box.contains(active) || active === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      };

      const onFocusIn = (event: FocusEvent) => {
        const box = dialogRef.current;
        if (!box) return;
        const target = event.target;
        if (target instanceof Node && !box.contains(target)) {
          const items = visibleFocusables(box);
          (items[0] ?? box).focus({ preventScroll: true });
        }
      };

      window.addEventListener("keydown", onKeyDown, true);
      document.addEventListener("focusin", onFocusIn, true);
      return () => {
        window.removeEventListener("keydown", onKeyDown, true);
        document.removeEventListener("focusin", onFocusIn, true);
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const prev = previousRef.current;
      previousRef.current = null;
      requestAnimationFrame(() => {
        if (isUsableTarget(prev)) {
          prev.focus({ preventScroll: true });
          return;
        }
        const fallback = fallbackRef.current?.() ?? null;
        if (isUsableTarget(fallback)) {
          fallback.focus({ preventScroll: true });
          return;
        }
        const back = document.querySelector<HTMLElement>('.te [aria-label="กลับไปหน้าคลิป"], .te button:not([disabled])');
        if (isUsableTarget(back)) back.focus({ preventScroll: true });
      });
    }
    return undefined;
  }, [open, dialogRef]);
}
