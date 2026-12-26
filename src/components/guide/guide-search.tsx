"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { findChapters } from "@/app/(docs)/docs/_content/search";
import { KitIcon } from "@/components/create/kit";
import { useGuidePlace } from "./guide-place";

export function GuideSearch({ className }: { className?: string }) {
  const { base, contents } = useGuidePlace();
  const router = useRouter();
  const box = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const list = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const found = useMemo(() => findChapters(contents.flatMap((part) => part.items), q), [contents, q]);
  const shown = open && q.trim() !== "";

  useEffect(() => {
    const beside = (event: Event) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", beside);
    document.addEventListener("focusin", beside);
    return () => {
      document.removeEventListener("pointerdown", beside);
      document.removeEventListener("focusin", beside);
    };
  }, []);

  const leave = () => { setOpen(false); setQ(""); };

  return (
    <form
      ref={box}
      role="search"
      className={className ? `gd-find ${className}` : "gd-find"}
      onSubmit={(event) => {
        event.preventDefault();
        if (!found[0]) return;
        router.push(`${base}/${found[0].slug}`);
        field.current?.blur();
        leave();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !shown) return;
        event.preventDefault();
        field.current?.focus();
        setOpen(false);
      }}
    >
      <KitIcon name="search" />
      <input
        ref={field}
        value={q}
        onChange={(event) => { setQ(event.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder="ค้นหาคู่มือ เช่น แก้ซับ"
        aria-label="ค้นหาวิธีใช้งาน"
        aria-controls={shown ? list : undefined}
        enterKeyHint="search"
        autoComplete="off"
      />
      <div id={list} className="gd-found" role="status" hidden={!shown}>
        {shown && (found.length > 0 ? (
          <ul>
            {found.map((chapter) => (
              <li key={chapter.slug}>
                <Link href={`${base}/${chapter.slug}`} onClick={leave}><b>{chapter.title}</b><span>{chapter.category} · {chapter.summary}</span></Link>
              </li>
            ))}
          </ul>
        ) : <p>ไม่พบหัวข้อที่ตรงกับ “{q}”</p>)}
      </div>
    </form>
  );
}
