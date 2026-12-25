"use client";

/**
 * A small print of a style: it moves under the mouse or the keyboard, and a tap puts it on the large print.
 * Without `onChoose` it is a link to the page of that style.
 */
import Link from "next/link";
import type { CSSProperties, FocusEvent } from "react";
import { KitIcon } from "@/components/create/kit";
import { useClipsMayPlay } from "@/components/create/use-calm";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { useStylePreview } from "../use-style-preview";
import { detailHref, isLocked, Poster, StyleIcon } from "./parts";

const TILT = [-.9, .8, -.6, 1, -1, .7];

export function Sample({ item, at, chosen, saved, reasons, onChoose }: {
  item: PublicStyleCommunitySummary;
  at: number;
  chosen?: boolean;
  saved?: boolean;
  reasons?: string[];
  onChoose?: (item: PublicStyleCommunitySummary) => void;
}) {
  const moves = useClipsMayPlay();
  const { videoRef, playing, previewFailed, playPreview, hoverEvents, videoEvents } = useStylePreview(item);
  const locked = isLocked(item);
  const inside = (
    <>
      <span className="st-print">
        <Poster item={item} />
        {item.previewVideoUrl && !previewFailed && (
          <video ref={videoRef} {...videoEvents} data-style-preview preload="none" muted loop playsInline aria-hidden="true" data-on={playing || undefined} />
        )}
        <span className="st-marks">
          {locked && <span className="st-mini"><StyleIcon name="lock" />Pro</span>}
          {item.resourceBadge === "uses_ai_image_credits" && <span className="st-mini">รูป AI</span>}
        </span>
        {saved && <span className="st-kept"><StyleIcon name="saved" /><span className="sr-only">บันทึกไว้แล้ว</span></span>}
        <span className="st-ck"><KitIcon name="ok" /></span>
      </span>
      <b>{item.thaiTitle}</b>
      {reasons?.slice(0, 2).map((reason) => <span key={reason} className="st-why">{reason}</span>)}
    </>
  );
  const shared = {
    className: "st-smp",
    "data-style-slug": item.slug,
    style: { "--r": `${TILT[at % 6]}deg` } as CSSProperties,
    onFocus: (event: FocusEvent<HTMLElement>) => { if (moves && event.currentTarget.matches(":focus-visible")) playPreview(); },
    onBlur: () => videoRef.current?.pause(),
    ...hoverEvents,
  };
  return onChoose
    ? <button type="button" aria-pressed={chosen} onClick={() => onChoose(item)} {...shared}>{inside}</button>
    : <Link href={detailHref(item)} {...shared}>{inside}</Link>;
}
