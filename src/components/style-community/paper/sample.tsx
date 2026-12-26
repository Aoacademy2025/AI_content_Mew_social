"use client";

/**
 * A small print of a style: it moves under the mouse or the keyboard, and a tap puts it on the large print.
 * Without `onChoose` it is a link to the page of that style.
 */
import Link from "next/link";
import { useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import { useLibraryPreview } from "../use-library-preview";
import { featuredStylePreview } from "@/lib/style-showcase";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { detailHref, isLocked, Poster, StyleIcon } from "./parts";

/** Only the poster is requested until this card is selected or in view. */
export function Trailer({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  useLibraryPreview(ref, failed ? null : src);
  return failed ? null : (
    <video
      ref={ref} data-style-preview preload="none" muted loop playsInline aria-hidden="true"
      data-on={playing || undefined} onPlaying={() => setPlaying(true)}
      onPause={() => setPlaying(false)} onError={() => setFailed(true)}
    />
  );
}

export function Sample({ item, chosen, saved, reasons, onChoose }: {
  item: PublicStyleCommunitySummary;
  at: number;
  chosen?: boolean;
  saved?: boolean;
  reasons?: string[];
  onChoose?: (item: PublicStyleCommunitySummary) => void;
}) {
  const locked = isLocked(item);
  const { media } = featuredStylePreview(item);
  const inside = (
    <>
      <span className="st-print">
        <Poster item={media} />
        {media.previewVideoUrl && !chosen && <Trailer key={media.previewVideoUrl} src={media.previewVideoUrl} />}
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
    "data-preview-card": true,
  };
  return onChoose
    ? <button type="button" aria-pressed={chosen} onClick={() => onChoose(item)} {...shared}>{inside}</button>
    : <Link href={detailHref(item)} {...shared}>{inside}</Link>;
}
