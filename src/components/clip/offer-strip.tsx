"use client";

/**
 * The yellow offer on the clip pages, shown after a file was handed over. Who sees it, the price, the minutes and the
 * founding seats are what `/api/convert/first-clip` decides for the pop-up of the other pages. Closing it is the same
 * "not now". It never arms that pop-up. The design is the strip of the approved set 1b; on the edit page of a phone it
 * is that set's thin bar, so that the list of lines stays in view.
 */
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import "@/components/create/kit.css";
import { KitIcon, Lettering } from "@/components/create/kit";
import { authenticatedFetch } from "@/lib/authenticated-fetch";
import { trackEvent } from "@/lib/client-telemetry";
import type { FirstClipConvertDecision } from "@/lib/first-clip-convert";
import type { OfferStripProps } from "./clip-props";
import { OFFER_BOY, OFFER_BOY_BOX, OFFER_HEAD, OFFER_HEAD_BOX } from "./offer-boy";
import "./offer-strip.css";

const API = "/api/convert/first-clip";
const SURFACE = "clip_page_offer";
const FOUNDING_TITLE = "ราคาผู้ก่อตั้ง";

type Offer = Extract<FirstClipConvertDecision, { show: true }>;

const counted = (event: "paywall_shown" | "paywall_dismissed", page: OfferStripProps["page"]) =>
  trackEvent(event, { step: SURFACE, properties: { surface: SURFACE, page } });

export function OfferStrip({ page }: OfferStripProps) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  const titleId = useId();

  useEffect(() => {
    const question = new AbortController();
    // No answer, or one that cannot be read: the page is whole without an offer.
    authenticatedFetch(API, { cache: "no-store", signal: question.signal })
      .then((response) => response.ok ? response.json() as Promise<FirstClipConvertDecision> : null)
      .then((decision) => { if (decision?.show && !question.signal.aborted) setOffer(decision); })
      .catch(() => {});
    return () => question.abort();
  }, []);

  useEffect(() => {
    if (!offer || shown.current) return;
    shown.current = true;
    counted("paywall_shown", page);
  }, [offer, page]);

  if (!offer) return null;
  const { founding } = offer;

  const close = () => {
    // The button goes away with the strip: the focus goes on at the main button of the page.
    if (box.current?.contains(document.activeElement)) {
      box.current.closest("[data-clip-page]")?.querySelector<HTMLElement>(".pk-go")?.focus({ preventScroll: true });
    }
    setOffer(null);
    counted("paywall_dismissed", page);
    void authenticatedFetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "dismiss" }) }).catch(() => {});
  };

  return (
    <div ref={box} className="of-box" data-page={page}>
      <aside className="of pk-pp" data-offer={founding ? "founding" : "usual"} aria-labelledby={titleId}>
        <span className="of-boy" aria-hidden="true">
          <svg className="of-jumps" viewBox={OFFER_BOY_BOX} dangerouslySetInnerHTML={{ __html: OFFER_BOY }} />
          {page === "edit" && <svg className="of-small" viewBox={OFFER_HEAD_BOX} dangerouslySetInnerHTML={{ __html: OFFER_HEAD }} />}
        </span>
        {founding ? (
          <>
            <h2 id={titleId} className="of-name pk-tt flat" aria-label={FOUNDING_TITLE}><Lettering rows={[FOUNDING_TITLE]} /></h2>
            {/* The thin bar has the same words in plain letters. */}
            {page === "edit" && <b className="of-plain" aria-hidden="true">{FOUNDING_TITLE}</b>}
            <p className="of-words">
              <b>รายปีลด {founding.percentOff}%</b>
              {/* Where it is too long for one line it breaks between the two halves. */}
              <span><i>เหลือ {founding.remaining}</i> <i>จาก {founding.total} ที่นั่ง</i></span>
            </p>
          </>
        ) : (
          <>
            <h2 id={titleId} className="of-name"><i>ทำแบบนี้ได้อีก</i> <i>{offer.benefits.minutesPerMonth} นาทีทุกเดือน</i></h2>
            <p className="of-words">
              <span><i>PRO เดือนละ</i> <i>{offer.monthlyPriceThb.toLocaleString("th-TH")} บาท</i></span>
            </p>
          </>
        )}
        <Link className="pk-b2" href="/pricing">ดูแพ็กเกจ</Link>
        <button type="button" className="of-x" aria-label="ปิดข้อเสนอนี้" onClick={close}><KitIcon name="x" /></button>
      </aside>
    </div>
  );
}
