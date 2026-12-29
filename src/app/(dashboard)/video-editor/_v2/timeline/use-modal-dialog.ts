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

type DialogEntry = {
  id: symbol;
  getBox: () => HTMLElement | null;
  getOnEscape: () => (() => void) | undefined;
  getFallback: () => (() => HTMLElement | null) | undefined;
  previous: HTMLElement | null;
};

const dialogStack: DialogEntry[] = [];
let listenersBound = false;
let redirectingFocus = false;

function focusInside(box: HTMLElement) {
  const items = visibleFocusables(box);
  const target = items[0] ?? box;
  redirectingFocus = true;
  try {
    target.focus({ preventScroll: true });
  } finally {
    redirectingFocus = false;
  }
}

function onGlobalKeyDown(event: KeyboardEvent) {
  const top = dialogStack[dialogStack.length - 1];
  if (!top) return;
  const box = top.getBox();
  if (!box) return;

  if (event.key === "Escape") {
    // Only the topmost modal handles Escape; dialogs underneath must never close.
    event.preventDefault();
    event.stopPropagation();
    top.getOnEscape()?.();
    return;
  }

  if (event.key !== "Tab") return;
  const items = visibleFocusables(box);
  if (items.length === 0) {
    event.preventDefault();
    focusInside(box);
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;

  if (event.shiftKey) {
    if (!box.contains(active) || active === first || active === box) {
      event.preventDefault();
      redirectingFocus = true;
      try {
        last.focus({ preventScroll: true });
      } finally {
        redirectingFocus = false;
      }
    }
  } else if (!box.contains(active) || active === last) {
    event.preventDefault();
    redirectingFocus = true;
    try {
      first.focus({ preventScroll: true });
    } finally {
      redirectingFocus = false;
    }
  }
}

function onGlobalFocusIn(event: FocusEvent) {
  if (redirectingFocus) return;
  const top = dialogStack[dialogStack.length - 1];
  if (!top) return;
  const box = top.getBox();
  if (!box) return;
  const target = event.target;
  if (target instanceof Node && !box.contains(target)) {
    focusInside(box);
  }
}

function syncGlobalListeners() {
  if (dialogStack.length > 0 && !listenersBound) {
    window.addEventListener("keydown", onGlobalKeyDown, true);
    document.addEventListener("focusin", onGlobalFocusIn, true);
    listenersBound = true;
  } else if (dialogStack.length === 0 && listenersBound) {
    window.removeEventListener("keydown", onGlobalKeyDown, true);
    document.removeEventListener("focusin", onGlobalFocusIn, true);
    listenersBound = false;
  }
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
 * Keeps keyboard focus (Tab and Shift+Tab) trapped inside the topmost open `aria-modal` dialog,
 * routes Escape only to the top dialog, handles stacked dialogs cleanly (including out-of-order
 * close), and restores focus to the opener (or dialog below / fallback) on every way of closing.
 */
export function useModalDialog({ open, dialogRef, onEscape, fallbackFocus }: UseModalDialogOptions) {
  const onEscapeRef = useRef(onEscape);
  const fallbackRef = useRef(fallbackFocus);

  useEffect(() => {
    onEscapeRef.current = onEscape;
    fallbackRef.current = fallbackFocus;
  });

  useEffect(() => {
    if (!open) return undefined;

    const active = document.activeElement;
    const entry: DialogEntry = {
      id: Symbol("modal-dialog"),
      getBox: () => dialogRef.current,
      getOnEscape: () => onEscapeRef.current,
      getFallback: () => fallbackRef.current,
      previous: active instanceof HTMLElement && active !== document.body ? active : null,
    };

    dialogStack.push(entry);
    syncGlobalListeners();

    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      focusInside(dialog);
    }

    return () => {
      const idx = dialogStack.findIndex((item) => item.id === entry.id);
      if (idx === -1) return;
      const wasTop = idx === dialogStack.length - 1;
      const closedBox = entry.getBox();
      dialogStack.splice(idx, 1);

      // If closed out of order underneath another dialog, hand over our return target
      // if the dialog above captured a focus target that lived inside this closing dialog.
      if (!wasTop) {
        for (let i = idx; i < dialogStack.length; i += 1) {
          const above = dialogStack[i];
          if (above.previous && (!above.previous.isConnected || closedBox?.contains(above.previous))) {
            above.previous = entry.previous;
            break;
          }
        }
        syncGlobalListeners();
        return;
      }

      syncGlobalListeners();
      const prev = entry.previous;
      const fallback = entry.getFallback();

      requestAnimationFrame(() => {
        const below = dialogStack[dialogStack.length - 1];
        if (below) {
          const belowBox = below.getBox();
          if (belowBox) {
            if (isUsableTarget(prev) && belowBox.contains(prev)) {
              redirectingFocus = true;
              try {
                prev.focus({ preventScroll: true });
              } finally {
                redirectingFocus = false;
              }
            } else {
              focusInside(belowBox);
            }
            return;
          }
        }

        if (isUsableTarget(prev)) {
          prev.focus({ preventScroll: true });
          return;
        }
        const fb = fallback?.() ?? null;
        if (isUsableTarget(fb)) {
          fb.focus({ preventScroll: true });
          return;
        }
        const back = document.querySelector<HTMLElement>('.te [aria-label="กลับไปหน้าคลิป"], .te button:not([disabled])');
        if (isUsableTarget(back)) back.focus({ preventScroll: true });
      });
    };
  }, [open, dialogRef]);
}
