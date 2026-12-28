import { captionsSpeakForCard } from "./motion-visible-copy";
import type { MotionTemplateConfig } from "./motion-broll-catalog";

/** A card right before another one: what it said, for how long, and where its picture stood. */
export type CardBefore = { text: string; seconds: number; underTitle: boolean; captioned: boolean };
/** What a card knows of the cards around it. */
export type CardNeighbours = { artContext: string[]; cardsBefore: CardBefore[] };

type Clip = { start: number; end: number; src?: string; brollEnabled?: boolean; motionTemplate?: MotionTemplateConfig | null; motionBackdrop?: unknown };
const REACH = 3;

/** Nearby sentences can clarify an isolated clause. A hint for the drawing only: copy and timing stay. */
export function cardArtContext(clips: readonly Clip[], index: number): string[] {
  return clips.slice(Math.max(0, index - REACH), index + REACH + 1).flatMap(clip => {
    const props = clip.motionTemplate?.props;
    return props?.copySource === "script" && props.subtitle ? [props.subtitle] : [];
  });
}

/**
 * The unbroken run of drawn cards that leads up to this one, oldest first, so a picture that
 * goes on can start where the last card left it.
 */
export function cardsBefore(
  clips: readonly Clip[], index: number,
  { fps, captions, titleEndFrame = 0 }: { fps: number; captions: Parameters<typeof captionsSpeakForCard>[1]; titleEndFrame?: number },
): CardBefore[] {
  const out: CardBefore[] = [];
  let next = Math.round((clips[index]?.start ?? 0) * fps);
  for (let i = index - 1; i >= 0 && out.length < REACH; i--) {
    const clip = clips[i], card = clip.motionTemplate, from = Math.round(clip.start * fps), to = Math.round(clip.end * fps);
    const text = card?.props?.copySource === "script" && card.props.subtitle?.trim();
    if (!card || !text || clip.brollEnabled === false || clip.motionBackdrop || to !== next || from >= to) break;
    out.unshift({
      text, seconds: (to - from) / fps, underTitle: from < titleEndFrame || card.suppressTopHeader === true,
      captioned: captionsSpeakForCard(card, captions, from, to, fps),
    });
    next = from;
  }
  return out;
}
