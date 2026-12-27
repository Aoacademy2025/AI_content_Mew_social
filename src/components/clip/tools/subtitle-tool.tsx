"use client";

/** ซับ: the look of the clip, three other looks, three sizes. Font, height on the clip and card length stay as they are. */
import { useId } from "react";
import type { V2SubConfig } from "@/app/(dashboard)/video-editor/_v2/subtitle-style";
import { CURRENT_LOOK } from "@/lib/look";
import type { ClipTool, SubtitleToolProps } from "../clip-props";
import { Seg } from "./seg";
import { SUBTITLE_LOOKS, SUBTITLE_SIZES } from "./subtitle-looks";
import "./tools.css";

const MADE = "แบบของคลิปนี้";

/** What the choices here set; the rest of a look is not theirs. */
const parts = ({ preset, effect, textColor, accentColor, highlightKeywords, look }: V2SubConfig): Partial<V2SubConfig> =>
  ({ preset, effect, textColor, accentColor, highlightKeywords: Boolean(highlightKeywords), look });
const same = (look: V2SubConfig, patch: Partial<V2SubConfig>) => Object.entries(patch).every(([key, value]) => {
  const has = look[key as keyof V2SubConfig];
  return typeof value === "string" ? String(has).toLowerCase() === value.toLowerCase() : Boolean(has) === Boolean(value);
});

/** Back on the clip's own choice it is drawn as the clip was made, not as that choice is drawn today. */
const drawnAs = (madeLook: V2SubConfig, patch: Partial<V2SubConfig>): Partial<V2SubConfig> =>
  ({ ...patch, look: same(madeLook, patch) ? madeLook.look : CURRENT_LOOK });

/** The marked look, and the choice of the clip's own when it is none of the three. */
function looks({ look, madeLook }: Pick<SubtitleToolProps, "look" | "madeLook">) {
  // Drawn only when it is a fourth one: else it would be a second button for one of the three.
  const made = SUBTITLE_LOOKS.some(({ patch }) => same(madeLook, patch)) ? null : parts(madeLook);
  const named = SUBTITLE_LOOKS.find(({ patch }) => same(look, patch));
  return { made, chosen: named ? named.value : made && same(look, made) ? "made" as const : null };
}

function SubtitlePanel(props: SubtitleToolProps) {
  const { look, onChange } = props;
  const { made, chosen } = looks(props);
  const size = SUBTITLE_SIZES.find(({ fontSize }) => fontSize === look.fontSize);
  const title = useId();
  const sizeTitle = useId();
  return (
    <div className="tl tl-sub">
      <h2 id={title}>หน้าตาซับ</h2>
      {made && <Seg className="tl-seg tl-made" labelledBy={title} chosen={chosen === "made" ? chosen : null} choices={[{ value: "made" as const, face: <span>{MADE}</span> }]} onChoose={() => onChange(made)} />}
      <Seg
        className="tl-looks" labelledBy={title} chosen={chosen === "made" ? null : chosen}
        choices={SUBTITLE_LOOKS.map(({ value, words }) => ({
          value,
          face: <><span>{value === "words" ? <>เน้น<b>คำ</b></> : words}</span><Tick /></>,
          name: words,
        }))}
        onChoose={(value) => onChange(drawnAs(props.madeLook, SUBTITLE_LOOKS.find((one) => one.value === value)!.patch))}
      />
      <h2 id={sizeTitle}>{size ? <>ขนาด <span className="tl-now">{size.words}</span></> : "ขนาดของคลิปนี้"}</h2>
      <Seg
        className="tl-seg tl-sizes" labelledBy={sizeTitle} chosen={size?.value ?? null}
        choices={SUBTITLE_SIZES.map(({ value, words }) => ({
          value, name: words,
          face: <><span className="tl-word">{words}</span><i className="tl-ko" aria-hidden="true">ก</i></>,
        }))}
        onChoose={(value) => onChange({ fontSize: SUBTITLE_SIZES.find((one) => one.value === value)!.fontSize })}
      />
    </div>
  );
}

/** The mark of the design on the chosen look. */
const Tick = () => (
  <svg className="tl-ok" viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="24" cy="24" r="20" fill="#fff8ee" stroke="#0b0b0b" strokeWidth="4" />
    <path d="M12 26l5-5 5 5.5L31 15l5 5-14 15z" fill="var(--pk-action)" />
    <path d="M14 24l5-5 5 5.5L33 13l5 5-14 15z" fill="#0b0b0b" />
  </svg>
);

export const subtitleTool: ClipTool<SubtitleToolProps> = {
  Panel: SubtitlePanel,
  now: (props) => {
    const { chosen } = looks(props);
    return chosen === "made" ? MADE : SUBTITLE_LOOKS.find((one) => one.value === chosen)?.words ?? "";
  },
};
