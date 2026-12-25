"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { DocMeta } from "@/app/(docs)/docs/_content/types";
import { KitIcon } from "@/components/create/kit";
import { GuideContents } from "./guide-contents";
import { useGuidePlace } from "./guide-place";

type Neighbour = Pick<DocMeta, "slug" | "title"> | null;

export function GuideChapter({ meta, prev, next, children }: {
  meta: Pick<DocMeta, "title" | "category" | "summary">;
  prev: Neighbour;
  next: Neighbour;
  children: ReactNode;
}) {
  const { base } = useGuidePlace();
  return (
    <main className="gd-chapter">
      <header className="gd-head">
        <div className="gd-red" aria-hidden="true"><div className="dr-ground"><i /></div></div>
        <p>{meta.category}</p>
        <h1>{meta.title}</h1>
        <p className="gd-lead">{meta.summary}</p>
      </header>
      <div className="gd-side"><GuideContents /></div>
      <article className="gd-body">
        {children}
        {(prev || next) && (
          <nav aria-label="เปลี่ยนบทคู่มือ" className="gd-turn">
            {prev && <Link href={`${base}/${prev.slug}`}><KitIcon name="back" /><span>บทก่อนหน้า <b>{prev.title}</b></span></Link>}
            {next && <Link href={`${base}/${next.slug}`} className="gd-next"><span>บทถัดไป <b>{next.title}</b></span><KitIcon name="back" className="gd-flip" /></Link>}
          </nav>
        )}
      </article>
    </main>
  );
}
