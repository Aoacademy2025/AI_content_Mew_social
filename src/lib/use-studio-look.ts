"use client";

import { useEffect, useSyncExternalStore } from "react";
import { askMe, fetchMe, type MeData } from "@/lib/use-me";
import {
  LOOK_AVAILABLE_KEY,
  LOOK_PREFERENCE_KEY,
  NEW_EDITOR_KEY,
  readStudioLook,
  rememberLookAvailable,
  rememberLookPreference,
  type StudioLook,
} from "@/lib/studio-look";

export { NEW_EDITOR_KEY };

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

/** What the server says of this account, for the next page load. */
function rememberAccount(me: MeData) {
  rememberNewEditor(me.newEditorAvailable === true);
  const available = me.newLookAvailable === true;
  if (available === (browserStorage()?.getItem(LOOK_AVAILABLE_KEY) === "1")) return;
  change(() => rememberLookAvailable(browserStorage(), available));
}

export function useStudioLook(checkAccount = true): StudioLook {
  const look = useSyncExternalStore<StudioLook>(subscribe, currentStudioLook, () => "classic");

  useEffect(() => {
    if (!checkAccount) return;
    void fetchMe().then((me) => {
      // No answer (offline, signed out) is not a "no": keep what we knew.
      if (!me) return;
      rememberAccount(me);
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
 * What this browser remembers of the new detailed editor. False: the old one, and nobody need be asked, because the person
 * chose the old look or an account was told no. True only prepares the page: it may have been said to another account, or
 * before the switch was closed, so `askNewEditor` decides. Null: no account has answered here yet.
 */
export function newEditorKnown(): boolean | null {
  const storage = browserStorage();
  // Without a memory this browser always has the old look.
  if (!storage || storage.getItem(LOOK_PREFERENCE_KEY) === "classic") return false;
  const known = storage.getItem(NEW_EDITOR_KEY);
  if (known !== "1" && known !== "0") return null;
  return known === "1" && currentStudioLook() === "poster";
}

/** `newEditorKnown`, followed as it changes. */
export function useNewEditorKnown(): boolean | null {
  return useSyncExternalStore(subscribe, newEditorKnown, () => null);
}

export function rememberNewEditor(available: boolean) {
  if (browserStorage()?.getItem(NEW_EDITOR_KEY) === (available ? "1" : "0")) return;
  change(() => browserStorage()?.setItem(NEW_EDITOR_KEY, available ? "1" : "0"));
}

/**
 * Does the person who is signed in now have the new detailed editor? Always a question to the server: `fetchMe` may give
 * the account of before. No answer is a no, and changes nothing of what is remembered.
 */
export async function askNewEditor(): Promise<boolean> {
  const me = await askMe();
  if (!me) return false;
  rememberAccount(me);
  // The look counts as it is now: allowed by the server, not given up by the person, and kept by this browser.
  return me.newEditorAvailable === true && currentStudioLook() === "poster";
}
