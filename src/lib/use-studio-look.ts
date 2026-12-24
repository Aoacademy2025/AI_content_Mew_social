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

export function useStudioLook(): StudioLook {
  const look = useSyncExternalStore<StudioLook>(subscribe, currentStudioLook, () => "classic");

  useEffect(() => {
    void fetchMe().then((me) => {
      // No answer (offline, signed out) is not a "no": keep what we knew.
      if (!me) return;
      const available = me.newLookAvailable === true;
      if (available === (browserStorage()?.getItem(LOOK_AVAILABLE_KEY) === "1")) return;
      change(() => rememberLookAvailable(browserStorage(), available));
    }).catch(() => {}).finally(() => change(() => { answered = true; }));
  }, []);

  useEffect(() => {
    // Hydration starts from the shared HTML ("classic") and corrects itself right after.
    // Un-hide the old frame only once this render really is the person's look.
    if (currentStudioLook() === look) document.documentElement.removeAttribute("data-look-pending");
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
