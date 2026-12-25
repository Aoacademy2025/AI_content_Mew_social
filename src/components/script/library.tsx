"use client";

/** The kept scripts in the new look: what to look for stands at the side, the list beside it. */
import { useEffect, useRef } from "react";
import { formatDate, type ScriptLibraryItem, type ScriptLibraryQuery, type useScriptLibrary } from "@/app/(dashboard)/hero-script/_components/ScriptHistory";
import { GoButton, KitIcon } from "@/components/create/kit";
import { trackEvent } from "@/lib/client-telemetry";
import { Paper } from "./parts";

export type Library = ReturnType<typeof useScriptLibrary>;

const STATES: { key: ScriptLibraryQuery["status"]; name: string }[] = [
  { key: "all", name: "ทั้งหมด" },
  { key: "draft", name: "ยังไม่ได้ส่ง" },
  { key: "sent", name: "ส่งไปตัดต่อแล้ว" },
];

/** Asks for a list again: the old one stays until the new one is there. */
function asking(library: Library, change: () => void) {
  change();
  library.setLoading(true);
  library.setError(null);
}

export function LibraryFilters({ library }: { library: Library }) {
  const { search, setSearch, status, setStatus, brandProfileId, setBrandProfileId, setPage, brandOptions } = library;
  return (
    <div className="hs-filters">
      <label className="hs-find">
        <KitIcon name="search" />
        <input
          type="search"
          value={search}
          maxLength={200}
          placeholder="ค้นหาสคริปต์"
          aria-label="ค้นหาสคริปต์จากหัวข้อ"
          onChange={(event) => asking(library, () => setSearch(event.target.value))}
        />
      </label>
      <div className="hs-kinds" role="group" aria-label="เลือกสคริปต์ที่อยากดู">
        {STATES.map(({ key, name }) => (
          <button key={key} type="button" aria-pressed={status === key} onClick={() => { if (status !== key) asking(library, () => { setStatus(key); setPage(1); }); }}>{name}</button>
        ))}
      </div>
      <label className="hs-set">
        <span>แบรนด์</span>
        <select value={brandProfileId ?? ""} onChange={(event) => asking(library, () => { setBrandProfileId(event.target.value || null); setPage(1); })}>
          <option value="">ทุกแบรนด์</option>
          <option value="none">ไม่ผูกแบรนด์</option>
          {brandOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </label>
    </div>
  );
}

function Row({ item, current, library, busy, onOpen, onOpenEditor }: {
  item: ScriptLibraryItem;
  current: boolean;
  library: Library;
  busy: boolean;
  onOpen: () => void;
  onOpenEditor: () => void;
}) {
  const sent = item.status === "sent";
  const wait = library.creatingId !== null || busy;
  return (
    <li className="hs-row" data-on={current || undefined}>
      <p className="hs-when">
        <time dateTime={item.updatedAt}>{formatDate(item.updatedAt)}</time>
        <span>{sent ? "ส่งไปตัดต่อแล้ว" : "ยังไม่ได้ส่ง"}</span>
      </p>
      <div>
        <h3><button type="button" onClick={onOpen}>{item.topic}</button></h3>
        <p className="hs-note">{item.brandName ?? "ไม่ผูกแบรนด์"} ยาว {item.durationSec} วินาที{sent && !(item.editorProjectAvailable && item.editorProjectId) ? " เปิดงานเดิมไม่ได้แล้ว" : ""}</p>
        <div className="hs-tools">
          {sent && item.editorProjectAvailable && item.editorProjectId && (
            <button type="button" className="pk-lk" aria-label={`เปิดงานเดิม ${item.topic}`} onClick={onOpenEditor}>เปิดงานเดิม</button>
          )}
          <button
            type="button"
            className="pk-lk"
            aria-label={`${sent ? "สร้างงานใหม่" : "ส่งไปตัดต่อ"} ${item.topic}`}
            aria-disabled={wait || undefined}
            onClick={() => { if (!wait) void library.createEditorProject(item); }}
          >
            {library.creatingId === item.id ? "กำลังส่ง" : sent ? "สร้างงานใหม่" : "ส่งไปตัดต่อ"}
          </button>
          <button type="button" className="pk-lk" aria-label={`ลบ ${item.topic}`} onClick={() => library.setDeleteItem(item)}>ลบ</button>
        </div>
      </div>
    </li>
  );
}

export function LibraryList({ library, activeScriptId, busy, onOpen, onOpenEditor, onStart }: {
  library: Library;
  activeScriptId: string | null;
  busy: boolean;
  onOpen: (item: ScriptLibraryItem) => void;
  onOpenEditor: (item: ScriptLibraryItem) => void;
  onStart: () => void;
}) {
  const { data, loading, error, hasFilters, page, pageCount, setPage, deleteItem, setDeleteItem, deleting } = library;
  const list = useRef<HTMLElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    // The row that was taken away held the focus.
    if (!deleteItem && asked.current && document.activeElement === document.body) list.current?.focus({ preventScroll: true });
    asked.current = !!deleteItem;
  }, [deleteItem]);
  const turn = (to: number) => {
    asking(library, () => setPage(to));
    list.current?.closest(".hs-view")?.scrollTo({ top: 0 });
  };
  const count = data?.total ?? 0;

  return (
    <section ref={list} tabIndex={-1} className="hs-lib" aria-label="สคริปต์ที่เก็บไว้" aria-busy={loading}>
      <p className="hs-said" role="status">{loading ? "กำลังโหลด" : !error && data ? `พบ ${count} สคริปต์` : ""}</p>
      {error && (
        <div className="hs-none" role="alert">
          <h2>โหลดสคริปต์ไม่ได้</h2>
          {error !== "โหลดคลังสคริปต์ไม่สำเร็จ" && /[\u0E00-\u0E7F]/.test(error) && <p>{error}</p>}
          <GoButton icon="again" onClick={() => asking(library, () => library.setRetryKey((key) => key + 1))}>ลองอีกครั้ง</GoButton>
        </div>
      )}
      {!error && !data && <div className="hs-wait" aria-hidden="true"><i /><i /><i /><i /></div>}
      {!error && data && count === 0 && (
        <div className="hs-none">
          <h2>{hasFilters ? "ไม่พบสคริปต์ที่ค้นหา" : "ยังไม่มีสคริปต์"}</h2>
          {hasFilters
            ? <button type="button" className="pk-lk" onClick={library.clearFilters}>ดูสคริปต์ทั้งหมด</button>
            : (
              <>
                <p>สคริปต์ที่เขียนไว้จะอยู่ที่นี่ กลับมาแก้หรือส่งไปตัดต่อเมื่อไรก็ได้</p>
                <GoButton icon="pen" onClick={onStart}>เริ่มเขียน</GoButton>
              </>
            )}
        </div>
      )}
      {!error && data && count > 0 && (
        <>
          <p className="hs-count">{count.toLocaleString("th-TH")} สคริปต์</p>
          <ul>
            {data.items.map((item) => (
              <Row
                key={item.id}
                item={item}
                current={item.id === activeScriptId}
                library={library}
                busy={busy}
                onOpen={() => {
                  trackEvent("hero_script_script_opened", { properties: { source: "library", status: item.status, durationSec: item.durationSec } });
                  onOpen(item);
                }}
                onOpenEditor={() => onOpenEditor(item)}
              />
            ))}
          </ul>
          {pageCount > 1 && (
            <nav className="hs-turn" aria-label="หน้าของรายการสคริปต์">
              <button type="button" className="pk-b2" disabled={page <= 1 || loading} onClick={() => turn(Math.max(1, page - 1))}>ก่อนหน้า</button>
              <span>หน้า {page} จาก {pageCount}</span>
              <button type="button" className="pk-b2" disabled={!data.hasNextPage || loading} onClick={() => turn(page + 1)}>ถัดไป</button>
            </nav>
          )}
        </>
      )}
      {deleteItem && (
        <Paper title="ลบสคริปต์นี้ไหม" holds={deleting} onClose={() => { if (!deleting) setDeleteItem(null); }}>
          <p><b>{deleteItem.topic}</b></p>
          <p>ลบแล้วเอากลับมาไม่ได้</p>
          <div className="hs-end">
            <button type="button" className="pk-b2" aria-disabled={deleting || undefined} onClick={() => { if (!deleting) void library.confirmDelete(); }}>{deleting ? "กำลังลบ" : "ลบ"}</button>
            <button type="button" className="pk-lk" data-first onClick={() => { if (!deleting) setDeleteItem(null); }}>เก็บไว้</button>
          </div>
        </Paper>
      )}
    </section>
  );
}
