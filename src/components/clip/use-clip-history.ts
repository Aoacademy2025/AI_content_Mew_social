"use client";

/**
 * "ย้อนกลับ" of the edit page: the changes of this visit, and the last one back with every press.
 *
 * It holds what was there before a change and hands that to the same setter, so a step back is saved like any change.
 * A step ends when something else than this page has changed the same thing (an AI agent, another window): going back
 * would undo that too.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClipRow, ClipSession, ClipWords } from "@/app/(dashboard)/video-editor/_v2/clip-session-types";
import { applyRowText } from "@/lib/clip-row-edit";
import { clipRows } from "@/lib/clip-rows";
import type { ClipEdits, ClipHistory, ClipStep } from "./clip-props";

const same = (one: unknown, two: unknown): boolean => {
  if (Object.is(one, two)) return true;
  if (typeof one !== "object" || typeof two !== "object" || !one || !two) return false;
  const [left, right] = [one as Record<string, unknown>, two as Record<string, unknown>];
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => same(left[key], right[key]));
};
/**
 * A setter takes what changes. This takes away as well what was not there before.
 * `look` is always named: a style without it would count as chosen today, and an older clip would change its look.
 */
const whole = <Value extends { look?: unknown }>(before: Value, now: Value): Value =>
  ({ look: undefined, ...Object.fromEntries(Object.keys(now).map((key) => [key, undefined])), ...before });
const changesNothing = <Value extends object>(now: Value, patch: Partial<Value>) =>
  Object.entries(patch).every(([key, value]) => same(now[key as keyof Value], value));

const ofPictures = (step: ClipStep | undefined) => step?.kind === "picture" || step?.kind === "joint";
const wordsOf = ({ captions, overrides }: ClipWords): ClipWords => ({ captions, overrides });
const waiting = ({ windows }: ClipSession) => windows.map(({ index, startMs, endMs, edit }) => ({ index, startMs, endMs, edit }));

/** What a step puts back. The logo is not here: no agent can change it, and a new file arrives by itself. */
const touched: Record<Exclude<ClipStep["kind"], "logo">, (session: ClipSession) => unknown> = {
  words: wordsOf,
  picture: waiting,
  joint: waiting,
  look: ({ look }) => look,
  headline: ({ headline }) => headline,
  music: ({ music }) => [music.changed, music.value],
};

type Typing =
  /** The words are always measured against how they were when the typing began. */
  | { in: "row"; rowIndex: number; before: ClipWords; rows: readonly ClipRow[] }
  | { in: "headline" };

export function useClipHistory(session: ClipSession): ClipHistory & {
  /** Everything has gone back to before the agent. A step from this visit could write the agent's values again. */
  startAgain: () => void;
} {
  const [steps, setSteps] = useState<readonly ClipStep[]>([]);
  /** The newest of everything, for a press that comes before the page is drawn again. */
  const visit = useRef({
    session, words: wordsOf(session), baseJobId: session.baseJobId, steps, typing: null as Typing | null,
    /** This page has changed something since it was drawn. */
    ours: false,
  });

  useLayoutEffect(() => {
    const now = visit.current;
    const { session: was, ours } = now;
    Object.assign(now, { session, words: wordsOf(session), ours: false });
    let left = now.steps;
    if (session.projectId !== was.projectId) left = [];
    if (session.baseJobId && session.baseJobId !== now.baseJobId) {
      // A download has put the pictures into the clip. From there "ภาพเดิม" is the way back.
      if (now.baseJobId) left = left.slice(left.map(ofPictures).lastIndexOf(true) + 1);
      now.baseJobId = session.baseJobId;
    }
    if (!ours && left.length) {
      const changed = new Set(Object.entries(touched).flatMap(([kind, of]) => same(of(was), of(session)) ? [] : [kind]));
      left = left.filter(({ kind }) => !changed.has(kind));
    }
    if (left.length === now.steps.length) return;
    if (left[left.length - 1] !== now.steps[now.steps.length - 1]) now.typing = null;
    now.steps = left;
    setSteps(left);
  }, [session]);

  const { edits, undo, startAgain } = useMemo(() => {
    const keep = (next: readonly ClipStep[], typing: Typing | null = null) => {
      Object.assign(visit.current, { steps: next, typing, ours: true });
      setSteps(next);
    };
    const remember = (step: ClipStep, typing?: Typing) => keep([...visit.current.steps, step], typing);

    const own: ClipEdits = {
      setRowText(rowIndex, text) {
        const { session: now, words, steps: held, typing: open } = visit.current;
        const typing = open?.in === "row" && open.rowIndex === rowIndex ? open : null;
        const before = typing?.before ?? words;
        const rows = typing?.rows ?? (words.captions === now.captions ? now.rows : clipRows({ ...now, captions: words.captions }));
        const next = applyRowText({ ...before, rows, rowIndex, text, wordLook: now.wordLook });
        if (next.captions === words.captions) return;
        if (!typing) remember({ kind: "words", rowIndex, before }, { in: "row", rowIndex, before, rows });
        // Typed back to how it was: nothing is left to go back to.
        else if (next.captions === before.captions) keep(held.slice(0, -1));
        visit.current.words = next;
        visit.current.ours = true;
        now.setWords(next);
      },
      setPicture(windowIndex, choice) {
        const { session: now } = visit.current;
        const window = now.windows.find(({ index }) => index === windowIndex);
        const there = choice.kind === "original" ? window?.first.state === "shown" : window?.edit?.src === choice.src;
        if (there) return true;
        const taken = now.setPicture(windowIndex, choice);
        if (taken && window) remember({ kind: "picture", before: { index: windowIndex, edit: window.edit } });
        return taken;
      },
      moveJoint(leftIndex, targetMs) {
        const { session: now } = visit.current;
        const place = now.windows.findIndex(({ index }) => index === leftIndex);
        const [left, right] = [now.windows[place], now.windows[place + 1]];
        const landed = now.moveJoint(leftIndex, targetMs);
        if (landed !== null && left && right && landed !== Math.round(left.endMs)) {
          const number = ({ index, baseIndex = index }: typeof left) => baseIndex;
          const back = number(right) - number(left) > 1 ? { back: { leftIndex, ms: Math.round(left.endMs) } } : {};
          remember({ kind: "joint", before: [{ index: left.index, edit: left.edit }, { index: right.index, edit: right.edit }], ...back });
        }
        return landed;
      },
      setLook(patch) {
        const { session: now } = visit.current;
        if (changesNothing(now.look, patch)) return;
        remember({ kind: "look", before: now.look });
        now.setLook(patch);
      },
      setHeadline(patch) {
        const { session: now, typing } = visit.current;
        if (changesNothing(now.headline, patch)) return;
        // Emptied, the headline is off: the first letter after that turns it on again and belongs to the same typing.
        const letters = Object.entries(patch).every(([key, value]) =>
          key === "headline" || key === "subheadline" || (key === "enabled" && value === true && patch.headline !== undefined));
        if (letters && typing?.in === "headline") visit.current.ours = true;
        else remember({ kind: "headline", before: now.headline }, letters ? { in: "headline" } : undefined);
        now.setHeadline(patch);
      },
      setLogo(next) {
        const { session: now } = visit.current;
        if (same(now.logo, next)) return;
        remember({ kind: "logo", before: now.logo });
        now.setLogo(next);
      },
      async uploadLogo(file) {
        const { projectId, logo, logoFile } = visit.current.session;
        const worked = await logoFile.upload(file);
        if (worked && visit.current.session.projectId === projectId) remember({ kind: "logo", before: logo });
        return worked;
      },
      setMusic(patch) {
        const { session: now } = visit.current;
        const { value, changed } = now.music;
        if (patch ? changesNothing(value, patch) : !changed) return;
        remember({ kind: "music", before: changed ? value : null });
        now.setMusic(patch);
      },
    };

    return { edits: own, startAgain: () => keep([]), undo() {
      const { session: now, steps: held } = visit.current;
      const step = held[held.length - 1];
      if (!step || (ofPictures(step) && now.puttingPicturesIn)) return;
      keep(held.slice(0, -1));
      switch (step.kind) {
        case "words":
          visit.current.words = step.before;
          return now.setWords(step.before);
        case "picture": return now.setWindowEdits([step.before]);
        case "joint": return step.back ? void now.moveJoint(step.back.leftIndex, step.back.ms) : now.setWindowEdits(step.before);
        case "look": return now.setLook(whole(step.before, now.look));
        case "headline": return now.setHeadline(whole(step.before, now.headline));
        case "logo": return now.setLogo(step.before);
        case "music": return now.setMusic(step.before);
      }
    } };
  }, []);

  // While pictures are being put into the clip they cannot go back any more, and they are in it a moment later.
  return { edits, undo, startAgain, canUndo: steps.length > 0 && !(ofPictures(steps[steps.length - 1]) && session.puttingPicturesIn) };
}
