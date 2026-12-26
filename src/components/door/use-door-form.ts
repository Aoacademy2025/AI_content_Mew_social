"use client";

import { useEffect, useState, type RefObject } from "react";

/** What Clerk's form shows now. `start`: the first step, with Google and the fields. `later`: a password, a code, a new password. */
export type DoorForm = { step: "none" | "start" | "later"; google: boolean; typed: boolean; alert: boolean };

const NOTHING: DoorForm = { step: "none", google: false, typed: false, alert: false };

/** Reads the class names Clerk documents for styling, and only reads: the form stays Clerk's own. */
export function readDoorForm(root: ParentNode): DoorForm {
  if (!root.querySelector(".cl-cardBox")) return NOTHING;
  const start = root.querySelector(".cl-signIn-start, .cl-signUp-start");
  return {
    step: start ? "start" : "later",
    google: !!start?.querySelector(".cl-socialButtonsBlockButton"),
    typed: !!start && [...start.querySelectorAll<HTMLInputElement>(".cl-formFieldInput")].some((input) => input.value !== ""),
    alert: !!root.querySelector(".cl-alert"),
  };
}

/** Until the form is there, and whenever it looks unlike what we know, nothing of it is hidden. */
export function useDoorForm(root: RefObject<HTMLElement | null>): DoorForm {
  const [form, setForm] = useState(NOTHING);
  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const read = () => setForm((was) => {
      const now = readDoorForm(node);
      return (Object.keys(now) as (keyof DoorForm)[]).every((key) => now[key] === was[key]) ? was : now;
    });
    const observer = new MutationObserver(read);
    observer.observe(node, { childList: true, subtree: true });
    read();
    return () => observer.disconnect();
  }, [root]);
  return form;
}
