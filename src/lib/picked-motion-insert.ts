import {
  fitCardCopy,
  markMotionCatalogSample,
  motionTemplateEntry,
  normalizeMotionTemplateConfig,
  type MotionBrandCi,
  type MotionMascotId,
  type MotionSceneProps,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { isFirstLookText } from "@/lib/look";
import { layoutFor, phraseClock, timeMotionCard, type SpokenToken } from "@/lib/motion-insert-copy";
import { motionCopyWindows, writePickedInsertsFromScript } from "@/lib/style-motion-card";

type EditedCopy = Pick<MotionSceneProps, "headerText" | "title" | "subtitle" | "badgeText" | "leftText" | "rightText">;

type Span = { startMs: number; endMs: number };

/** How far the start of a phrase may lie from the cut that was made for it. */
const SAME_CUT_MS = 400;

/** Reapplying an insert must not turn a subtitle break into a space in a Thai
 * word. Restore narration spacing only for untouched, fully aligned captions. */
export function motionWindowCopy(
  spans: readonly Span[],
  captions: readonly (Span & { text: string })[],
  preview?: { captions: readonly { text: string }[]; fullText?: string } | null,
) {
  const windows = spans.map(span => ({
    text: captions.filter(c => c.endMs > span.startMs && c.startMs < span.endMs)
      .map(c => typeof c.text === "string" ? c.text.trim() : "").filter(Boolean).join(" "),
  }));
  const untouched = preview?.captions.length === captions.length
    && captions.every((c, i) => c.text === preview.captions[i].text);
  if (!untouched) return windows;
  // A caption may run over the cut, as in "6 เดือน 2." before step two. Where the cuts were made
  // between phrases, a window says its own phrases and nothing of its neighbour.
  const copy = motionCopyWindows(windows, preview.fullText);
  const clock = phraseClock({ script: preview.fullText ?? "", captions, audioEndMs: Math.max(0, ...spans.map(span => span.endMs)) });
  if (!clock) return copy;
  const cutAt = (ms: number) => {
    const near = clock.at.reduce((best, at, i) => Math.abs(at - ms) < Math.abs(clock.at[best] - ms) ? i : best, 0);
    return Math.abs(clock.at[near] - ms) <= SAME_CUT_MS ? near : -1;
  };
  return copy.map((window, i) => {
    const from = cutAt(spans[i].startMs), to = cutAt(spans[i].endMs);
    return from >= 0 && to > from ? { ...window, text: clock.phrases.slice(from, to).join(" ") } : window;
  });
}

/** A held preview uses the same layout, copy and renderer as a fresh insert.
 * Only the current window may supply words. A silent window can still take
 * a manually written card, but never the catalog's example or a neighbouring cue. */
export function pickedMotionInsert(input: {
  template: MotionTemplateConfig | MotionTemplateId;
  captionText: string;
  index: number;
  count: number;
  brandCi?: Partial<MotionBrandCi>;
  mascot?: MotionMascotId;
  typed?: EditedCopy;
  /** Nobody picked this layout for these words, so it may follow them as in a fresh clip. */
  fit?: boolean;
  /** Where the window sits, and what is said when (words first, then captions). */
  span?: Span;
  speech?: readonly (readonly SpokenToken[] | null | undefined)[];
}): MotionTemplateConfig | null {
  const template = normalizeMotionTemplateConfig(typeof input.template === "string"
    ? { templateId: input.template } : input.template);
  if (!template) return null;
  const fitted = input.fit && !input.typed && !isFirstLookText() && input.captionText.trim()
    ? layoutFor(template.templateId, input.captionText.trim()) : template.templateId;
  if (fitted !== template.templateId) {
    const { brandCi, backgroundVariant, mascot } = template;
    const other = normalizeMotionTemplateConfig({ ...motionTemplateEntry(fitted).defaultProps, templateId: fitted, brandCi, backgroundVariant, mascot });
    if (other) return pickedMotionInsert({ ...input, fit: false, template: other });
  }
  const typed = Object.fromEntries(Object.entries(input.typed ?? {}).filter(([, value]) => value !== undefined));
  const text = input.captionText.trim();
  if (!text && !Object.values(typed).some((value) => value.trim())) return null;
  const brandCi = { ...template.brandCi, ...input.brandCi, study: undefined };
  const sample = markMotionCatalogSample({ ...template, brandCi });
  const scripted = text ? writePickedInsertsFromScript(
    { [input.index]: { motionTemplate: sample } },
    Array.from({ length: input.count }, (_, index) => ({ text: index === input.index ? text : "" })),
  )?.[input.index]?.motionTemplate : undefined;
  const card = normalizeMotionTemplateConfig({
    templateId: template.templateId,
    brandCi,
    catalogSample: sample.catalogSample,
    props: fitCardCopy({
      ...scripted?.props,
      ...typed,
      ...(input.mascot ? { mascot: input.mascot } : {}),
      copySource: "script",
    }),
  });
  return card && input.span ? timeMotionCard(card, input.span, ...input.speech ?? []) : card;
}
