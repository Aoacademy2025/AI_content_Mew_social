"use client";

import { useEffect, useSyncExternalStore } from "react";
import { fetchMe } from "@/lib/use-me";
import {
  LOOK_AVAILABLE_KEY,
  readStudioLook,
  rememberLookAvailable,
  rememberLookPreference,
  type StudioLook,
} from "@/lib/studio-look";

/** STUDIO_NEW_EDITOR, as the account last answered in this browser: "1" or "0". Missing: it has not been asked yet. */
export const NEW_EDITOR_KEY = "studio-new-editor-available";

const listeners = new Set<() => void>();
/** The account has answered, or could not. */
let answered = false;

function browserStorage() {
  try {
    // The localStorage getter itself throws when storage is denied.
    const storage = typeof window === "undefined" ? null : window.localStorage;
    return storage && typeof storage.getItem === "function" ? storage : null;
  } catch {
    return null;
  }
}

function change(write: () => void) {
  try {
    write();
  } catch {
    // Storage full or denied: the old frame stays, nothing else depends on this.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function currentStudioLook(): StudioLook {
  return readStudioLook(browserStorage());
}

export function chooseStudioLook(look: StudioLook) {
  change(() => rememberLookPreference(browserStorage(), look));
}

/**
 * Shows what LOOK_BEFORE_PAINT_SCRIPT kept hidden, all of it at once. For people who want less movement globals.css gives
 * every element a very short transition; "visible" is inherited, so it would come down the page one element a frame, and
 * nothing could be read or typed until it had arrived.
 */
function showPage() {
  const root = document.documentElement;
  if (!root.hasAttribute("data-look-pending")) return;
  root.setAttribute("data-look-shown", "");
  root.removeAttribute("data-look-pending");
  void document.body.offsetHeight; // the styles are settled here, without a transition
  root.removeAttribute("data-look-shown");
}

export function useStudioLook(checkAccount = true): StudioLook {
  const look = useSyncExternalStore<StudioLook>(subscribe, currentStudioLook, () => "classic");

  useEffect(() => {
    if (!checkAccount) return;
    void fetchMe().then((me) => {
      // No answer (offline, signed out) is not a "no": keep what we knew.
      if (!me) return;
      rememberNewEditor(me.newEditorAvailable === true);
      const available = me.newLookAvailable === true;
      if (available === (browserStorage()?.getItem(LOOK_AVAILABLE_KEY) === "1")) return;
      change(() => rememberLookAvailable(browserStorage(), available));
    }).catch(() => {}).finally(() => change(() => { answered = true; }));
  }, [checkAccount]);

  useEffect(() => {
    // Hydration starts from the shared HTML ("classic") and corrects itself right after.
    // Un-hide the old frame only once this render really is the person's look.
    if (currentStudioLook() === look) showPage();
  }, [look]);

  return look;
}

/** False only while a browser that does not know this person yet waits for the account's answer. */
export function useStudioLookSettled(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => answered || browserStorage()?.getItem(LOOK_AVAILABLE_KEY) === "1",
    () => false,
  );
}

/** True for a person who may see the new look but chose the old one. */
export function useCanReturnToNewLook(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => browserStorage()?.getItem(LOOK_AVAILABLE_KEY) === "1" && currentStudioLook() === "classic",
    () => false,
  );
}

/**
 * Does this browser know which detailed editor the person gets? Always the old one in the old look. Null: the account has
 * not said it here yet (`askNewEditor`). A later answer counts for the next clip, never for the one that is open.
 */
export function newEditorKnown(): boolean | null {
  if (currentStudioLook() !== "poster") return false;
  const known = browserStorage()?.getItem(NEW_EDITOR_KEY);
  return known === "1" ? true : known === "0" ? false : null;
}

export function rememberNewEditor(available: boolean) {
  if (browserStorage()?.getItem(NEW_EDITOR_KEY) === (available ? "1" : "0")) return;
  change(() => browserStorage()?.setItem(NEW_EDITOR_KEY, available ? "1" : "0"));
}

/** For the first clip in a browser. No answer: null, and nothing is remembered. */
export async function askNewEditor(): Promise<boolean | null> {
  const me = await fetchMe().catch(() => null);
  if (!me) return null;
  rememberNewEditor(me.newEditorAvailable === true);
  return me.newEditorAvailable === true;
}
