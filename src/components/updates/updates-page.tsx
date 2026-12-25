"use client";

/** What is new in the product, for a person on the new look: the same list as `classic-updates.tsx`, read like a notebook. */
import Link from "next/link";
import { useRef, useState } from "react";
import { GoButton, KitIcon, Lettering } from "@/components/create/kit";
import { createFonts } from "@/components/create/create-font";
import { anuphan } from "@/components/layout/poster/poster-font";
import { cn } from "@/lib/utils";
import { formatDate, useUpdates, type ProductUpdate, type UpdateCategory } from "./use-updates";
import "./updates.css";

const KINDS: Record<UpdateCategory, string> = {
  FEATURE: "ของใหม่",
  IMPROVEMENT: "ทำให้ดีขึ้น",
  FIX: "แก้ปัญหา",
  PATCH: "แก้เล็กน้อย",
  KNOWN_ISSUE: "กำลังติดตาม",
  IN_PROGRESS: "กำลังแก้",
};

/** The menu counts again once the server knows that the news has been seen. */
const tellMenu = () => window.dispatchEvent(new CustomEvent("product-updates-read"));
/** What went wrong in the server's own words, when they are words for a person. */
const readable = (error: string) => (/[\u0E00-\u0E7F]/.test(error) && error !== "โหลดอัปเดตไม่ได้" ? error : null);

function Entry({ update, fresh }: { update: ProductUpdate; fresh: boolean }) {
  const leads = update.ctaHref || update.targetPath;
  return (
    <article className={cn("up-one", update.isPinned && "pk-pp pinned")}>
      <p className="up-when">
        <time dateTime={update.publishedAt}>{formatDate(update.publishedAt)}</time>
        <span>{update.version}</span>
        <span>{KINDS[update.category] ?? update.category}</span>
      </p>
      <div className="up-what">
        <h2>
          {update.title}
          {update.isPinned && <> <span className="pk-tag">สำคัญ</span></>}
          {fresh && <> <span className="pk-tag">ใหม่</span></>}
        </h2>
        <p>{update.summary}</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- any address the team gives, any size */}
        {update.imageUrl && <img src={update.imageUrl} alt={update.title} loading="lazy" />}
        {update.body && <p className="up-more">{update.body}</p>}
        {leads && <Link className="pk-b2" href={leads}>{update.ctaLabel ?? "ไปใช้งาน"}</Link>}
      </div>
    </article>
  );
}

export default function UpdatesPage() {
  const { data, loading, error, filter, setFilter, query, setQuery, fresh, visibleUpdates, latestUpdate, again } = useUpdates("poster", tellMenu);
  const view = useRef<HTMLDivElement>(null);
  const [touched, setTouched] = useState(false);
  const all = data?.updates ?? [];
  const listed = !loading && !error && all.length > 0;
  const kinds = (Object.keys(KINDS) as UpdateCategory[]).filter((kind) => all.some((update) => update.category === kind));
  const choose = (next: "ALL" | UpdateCategory) => {
    setFilter(next);
    setTouched(true);
    view.current?.scrollTo({ top: 0 });
  };

  return (
    <div className={cn("ve-no-padding pk up", anuphan.variable, createFonts)}>
      <div ref={view} className="up-view">
        <div className="up-page">
          <aside className="up-side">
            <h1 className="pk-tt red" aria-label="อัปเดต HERO AI Creator Studio"><Lettering rows={["อัปเดต"]} /></h1>
            {data && !error && (
              <p className="up-say">
                <b>{data.currentVersion}</b>
                {latestUpdate && <>อัปเดตล่าสุด {formatDate(latestUpdate.publishedAt)}</>}
              </p>
            )}
            {listed && (
              <>
                <label className="up-find">
                  <KitIcon name="search" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => { setQuery(event.target.value); setTouched(true); }}
                    placeholder="ค้นหาอัปเดต"
                    aria-label="ค้นหาอัปเดต"
                  />
                </label>
                <div className="up-kinds" role="group" aria-label="เลือกเรื่องที่อยากดู">
                  <button type="button" aria-pressed={filter === "ALL"} onClick={() => choose("ALL")}>ทั้งหมด <b>{all.length}</b></button>
                  {kinds.map((kind) => (
                    <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => choose(kind)}>
                      {KINDS[kind]} <b>{all.filter((update) => update.category === kind).length}</b>
                    </button>
                  ))}
                </div>
              </>
            )}
          </aside>

          <section className="up-list" aria-label="รายการอัปเดต" aria-busy={loading}>
            <p className="up-said" role="status">{loading ? "กำลังโหลด" : touched && listed ? `พบ ${visibleUpdates.length} เรื่อง` : ""}</p>
            {loading && [0, 1, 2].map((row) => <div key={row} className="up-wait" aria-hidden="true"><i /><span><i /><i /><i /></span></div>)}
            {!loading && error && (
              <div className="up-none" role="alert">
                <h2>โหลดอัปเดตไม่ได้</h2>
                {readable(error) && <p>{readable(error)}</p>}
                <GoButton icon="again" onClick={again}>ลองอีกครั้ง</GoButton>
              </div>
            )}
            {!loading && !error && all.length === 0 && (
              <div className="up-none">
                <h2>ยังไม่มีเรื่องอัปเดต</h2>
                <p>เมื่อมีของใหม่หรือมีการแก้ไข จะขึ้นที่นี่</p>
              </div>
            )}
            {listed && visibleUpdates.map((update) => <Entry key={update.id} update={update} fresh={fresh.has(update.id)} />)}
            {listed && visibleUpdates.length === 0 && (
              <div className="up-none">
                <h2>ไม่พบเรื่องที่ค้นหา</h2>
                <button type="button" className="pk-lk" onClick={() => { setQuery(""); choose("ALL"); }}>ดูอัปเดตทั้งหมด</button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
