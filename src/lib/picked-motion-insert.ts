import {
  fitCardCopy,
  markMotionCatalogSample,
  normalizeMotionTemplateConfig,
  type MotionBrandCi,
  type MotionMascotId,
  type MotionSceneProps,
  type MotionTemplateConfig,
  type MotionTemplateId,
} from "@/lib/motion-broll-catalog";
import { timeMotionCard, type SpokenToken } from "@/lib/motion-insert-copy";
import { motionCopyWindows, writePickedInsertsFromScript } from "@/lib/style-motion-card";

type EditedCopy = Pick<MotionSceneProps, "headerText" | "title" | "subtitle" | "badgeText" | "leftText" | "rightText">;

type Span = { startMs: number; endMs: number };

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
  return untouched ? motionCopyWindows(windows, preview.fullText) : windows;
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
  /** Where the window sits, and what is said when (words first, then captions). */
  span?: Span;
  speech?: readonly (readonly SpokenToken[] | null | undefined)[];
}): MotionTemplateConfig | null {
  const template = normalizeMotionTemplateConfig(typeof input.template === "string"
    ? { templateId: input.template } : input.template);
  if (!template) return null;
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
