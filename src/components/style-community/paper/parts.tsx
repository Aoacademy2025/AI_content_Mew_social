"use client";

/** What the three pages of the styles share in the new look. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps, ReactNode, Ref } from "react";
import { createFonts } from "@/components/create/create-font";
import { GoButton } from "@/components/create/kit";
import { Sheet } from "@/components/create/sheet";
import { anuphan } from "@/components/layout/poster/poster-font";
import type { PublicStyleCommunitySummary } from "@/lib/style-community-contract";
import { cn } from "@/lib/utils";
import { lockReasonCopyThai, resourceBadgeLabel } from "../style-community-labels";
import "./styles.css";

const SHAPES = {
  next: "M13.500 4.500L20.500 12l-7 7.500v-5H3.500v-5H13.500z",
  brand: "M12 3C6.700 3 3 6.900 3 11.800 3 17 7 21 11.600 21c2.200 0 2.700-1.700 2-3.100-.8-1.700.2-3.200 2-3.200h2.300c2 0 3.100-1.500 3.100-3.500C21 6.300 17 3 12 3zM7.300 9.700a2.200 2.200 0 1 1-.01 4.400a2.200 2.200 0 1 1 .01-4.400zM11 5.300a2.200 2.200 0 1 1-.01 4.400a2.200 2.200 0 1 1 .01-4.400zM16.400 6.800a2.200 2.200 0 1 1-.01 4.400a2.200 2.200 0 1 1 .01-4.400z",
  filter: "M3 5H21V8H3zM6.500 10.500H17.500V13.500H6.500zM10 16H14V19H10z",
  save: "M5.500 3H18.500V21L12 16.200 5.500 21zM8.300 5.800V15.500L12 12.800l3.700 2.700V5.800z",
  saved: "M5.500 3H18.500V21L12 16.200 5.500 21z",
  lock: "M5 11H7.200V8a4.800 4.800 0 0 1 9.600 0V11H19V21H5zM9.300 11H14.700V8a2.700 2.700 0 0 0-5.400 0z",
} as const;

/** The icons this page needs beside those of the kit, drawn the same way. */
export function StyleIcon({ name }: { name: keyof typeof SHAPES }) {
  return (
    <svg className="pk-ic" viewBox="0 0 24 24" aria-hidden="true">
      <path className="pk-ic-plate" fillRule="evenodd" d={SHAPES[name]} />
      <path fillRule="evenodd" d={SHAPES[name]} />
    </svg>
  );
}

/** The page inside the frame: it scrolls by itself, so its parts can be measured against it. */
export function StylePaper({ view, children }: { view?: Ref<HTMLDivElement>; children: ReactNode }) {
  return (
    <div className={cn("ve-no-padding pk st", anuphan.variable, createFonts)}>
      <div className="st-view" ref={view}>{children}</div>
    </div>
  );
}

export function planLine(item: PublicStyleCommunitySummary): string {
  return item.accessTier === "PRO" ? "แพ็กเกจ Pro ขึ้นไป" : "ใช้ได้ทุกแพ็กเกจ";
}

/** Locked for this person by the plan or the trial, as the server decided. */
export function isLocked(item: PublicStyleCommunitySummary): boolean {
  return Boolean(item.access && !item.access.canApply && item.access.reason !== "login_required");
}

export function detailHref(item: Pick<PublicStyleCommunitySummary, "slug">): string {
  return `/styles/${encodeURIComponent(item.slug)}`;
}

export function Poster({ item }: { item: PublicStyleCommunitySummary }) {
  if (!item.previewPosterUrl) return <span className="st-noposter">{item.thaiTitle}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={item.previewPosterUrl} alt="" loading="lazy" draggable={false} />;
}

/** The big button with an arrow: these pages lead on to the next one, the red lamp is for making a clip. */
export function NextButton({ icon = "next", children, className, ...rest }: Omit<ComponentProps<typeof GoButton>, "icon"> & { icon?: ComponentProps<typeof StyleIcon>["name"] }) {
  return <GoButton className={cn("st-go", className)} {...rest}>{children}<StyleIcon name={icon} /></GoButton>;
}

/** What a style behind a higher plan answers: the same words and ways on as before. */
export function LockedSheet({ item, opener, onClose, onFreeOnly }: {
  item: PublicStyleCommunitySummary;
  opener: HTMLElement | null;
  onClose: () => void;
  /** On the wall the free ones are shown in place; elsewhere it is a link. */
  onFreeOnly?: () => void;
}) {
  const router = useRouter();
  const copy = lockReasonCopyThai(item.access?.reason);
  const plans = `/pricing?source=style_community&style=${encodeURIComponent(item.slug)}`;
  return (
    <Sheet title="ปลดล็อกสไตล์" opener={opener} onClose={onClose}>
      <div className="st-locked">
        <span className="st-print"><Poster item={item} /></span>
        <div>
          <h3>{item.thaiTitle}</h3>
          <p>{item.tagline}</p>
          <p>{resourceBadgeLabel(item.resourceBadge)}</p>
        </div>
      </div>
      <p><b>{copy.title}</b></p>
      <p>{copy.body}</p>
      <NextButton data-first="" onClick={() => router.push(plans)}>อัปเกรดเป็น Pro</NextButton>
      <div className="cr-sh-links">
        {onFreeOnly
          ? <button type="button" className="pk-lk" onClick={onFreeOnly}>ดูเฉพาะสไตล์ที่ใช้ได้ฟรี</button>
          : <Link className="pk-lk" href="/styles?accessTier=FREE">ดูเฉพาะสไตล์ที่ใช้ได้ฟรี</Link>}
        <Link className="pk-lk" href={detailHref(item)} onClick={onClose}>ดูโครงของสไตล์นี้</Link>
      </div>
    </Sheet>
  );
}
