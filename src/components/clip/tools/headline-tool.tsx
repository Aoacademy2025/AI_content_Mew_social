"use client";

/** พาดหัว: the words and how long they stand. Look, font and height stay as they are. */
import { useId } from "react";
import { MAX_HEADLINE_HOOK_CHARS, MAX_HEADLINE_HOOK_DURATION_MS, autoHeadlineHookDurationMs, isTimedHeadline } from "@/lib/headline-hook";
import type { ClipTool, HeadlineToolProps } from "../clip-props";
import { Seg, type SegChoice } from "./seg";
import "./tools.css";

type Length = "first" | "full" | "off";

/** The choices for a clip of this length, and the one the headline has now. */
function lengths({ headline, durationMs }: Pick<HeadlineToolProps, "headline" | "durationMs">) {
  const first = Math.round(autoHeadlineHookDurationMs(durationMs));
  const full = Math.round(Math.min(durationMs, MAX_HEADLINE_HOOK_DURATION_MS));
  const words: Record<Length, string> = {
    first: "แค่ช่วงแรก",
    full: durationMs <= MAX_HEADLINE_HOOK_DURATION_MS ? "ตลอดคลิป" : "20 วินาทีแรก",
    off: "ไม่ใส่พาดหัว",
  };
  // Over two minutes the first part is the whole 20 seconds: one choice for one thing.
  const offered: Length[] = first < full ? ["first", "full", "off"] : ["full", "off"];
  // The detailed editor and an agent can start it later or keep it for the whole clip. None of these choices says that.
  const lasts = (ms: number) => !headline.startMs && Math.abs(headline.durationMs - ms) < 1;
  const whole = headline.wholeClip && durationMs <= MAX_HEADLINE_HOOK_DURATION_MS;
  const chosen: Length | null = !headline.enabled ? "off" : whole ? "full" : headline.wholeClip ? null : lasts(full) ? "full" : lasts(first) ? "first" : null;
  return { first, full, words, offered, chosen };
}

function HeadlinePanel(props: HeadlineToolProps) {
  const { headline, onChange } = props;
  const { first, full, words, offered, chosen } = lengths(props);
  const title = useId();
  const shownTitle = useId();
  return (
    <div className="tl tl-head">
      <h2 id={title}>พาดหัวบนคลิป</h2>
      <textarea
        aria-labelledby={title} value={headline.headline} spellCheck={false} maxLength={MAX_HEADLINE_HOOK_CHARS}
        // Words alone, so that words typed one after the other are one step back. Turned on only when it is off, and
        // never without words: the page would fill in words of its own.
        onChange={({ target: { value } }) => onChange(!headline.enabled && value.trim() ? { enabled: true, headline: value } : { headline: value })}
      />
      <h2 id={shownTitle}>ให้เห็น</h2>
      <Seg
        className="tl-seg tl-stack" labelledBy={shownTitle} chosen={chosen}
        choices={offered.map((value): SegChoice<Length> => ({ value, face: <span>{words[value]}</span> }))}
        onChoose={(value) => onChange(value === "off" ? { enabled: false } : {
          enabled: true, durationMs: value === "first" ? first : full, timeChosen: true,
          ...(isTimedHeadline(headline) ? { startMs: undefined, wholeClip: undefined } : {}),
        })}
      />
    </div>
  );
}

export const headlineTool: ClipTool<HeadlineToolProps> = {
  Panel: HeadlinePanel,
  now: (props) => {
    const { chosen, words } = lengths(props);
    return chosen === "off" ? "ไม่ใส่" : chosen ? words[chosen] : props.headline.wholeClip ? "ตลอดคลิป" : "";
  },
};
