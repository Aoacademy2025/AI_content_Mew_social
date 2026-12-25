import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { getDoc, docs } from "../_content/registry";
import { GuideChapter } from "@/components/guide/guide-loader";
import { newHomeState } from "@/lib/new-home.server";

export function generateStaticParams() {
  return docs.map((d) => ({ slug: d.meta.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const chapter = getDoc((await params).slug);
  return chapter && newHomeState() === "on"
    ? { title: `${chapter.meta.title} | HERO AI Creator Studio`, description: chapter.meta.summary }
    : {};
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const idx = docs.findIndex((d) => d.meta.slug === slug);
  if (idx === -1) notFound();
  const { Component, meta } = docs[idx];
  const prev = idx > 0 ? docs[idx - 1].meta : null;
  const next = idx < docs.length - 1 ? docs[idx + 1].meta : null;

  if (newHomeState() === "on") return <GuideChapter meta={meta} prev={prev} next={next}><Component /></GuideChapter>;

  return (
    <article className="space-y-6">
      <header className="space-y-1.5">
        <p className="eyebrow">{meta.category}</p>
        <h1
          className="text-2xl md:text-3xl font-bold tracking-tight"
          style={{ color: "var(--ui-text-primary)", fontFamily: "'Bai Jamjuree', sans-serif" }}
        >
          {meta.title}
        </h1>
        <p className="text-[13.5px]" style={{ color: "var(--ui-text-muted)" }}>
          {meta.summary}
        </p>
      </header>

      <Component />

      {(prev || next) && (
        <nav
          aria-label="เปลี่ยนบทคู่มือ"
          className="grid gap-3 pt-4 border-t sm:grid-cols-2"
          style={{ borderColor: "var(--ui-divider)" }}
        >
          {prev ? (
            <Link
              href={`/docs/${prev.slug}`}
              className="premium-card premium-card-interactive flex items-center gap-3 p-4"
            >
              <ArrowLeft className="h-4 w-4 shrink-0 text-violet-300" />
              <div className="min-w-0">
                <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>บทก่อนหน้า</p>
                <p className="text-[13.5px] font-bold truncate" style={{ color: "var(--ui-text-primary)" }}>
                  {prev.title}
                </p>
              </div>
            </Link>
          ) : <div />}

          {next ? (
            <Link
              href={`/docs/${next.slug}`}
              className="premium-card premium-card-interactive flex items-center justify-end gap-3 p-4 text-right"
            >
              <div className="min-w-0">
                <p className="text-[11px]" style={{ color: "var(--ui-text-muted)" }}>บทถัดไป</p>
                <p className="text-[13.5px] font-bold truncate" style={{ color: "var(--ui-text-primary)" }}>
                  {next.title}
                </p>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-violet-300" />
            </Link>
          ) : <div />}
        </nav>
      )}
    </article>
  );
}
