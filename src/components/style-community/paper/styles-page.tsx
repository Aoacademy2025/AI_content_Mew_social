"use client";

/**
 * "สไตล์และแบรนด์" of the new look. Left: pick how the clip looks and use it. Right: the person's own brand.
 * What the page does (filters, search, saving, the AI's choice, using a style) comes from the hooks the old page uses too.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { KitIcon, Lettering } from "@/components/create/kit";
import { useClipsMayPlay, useMedia } from "@/components/create/use-calm";
import {
  STYLE_CONTENT_CATEGORIES,
  STYLE_PRESENTATION_MODES,
  STYLE_TECHNIQUE_TAGS,
  type PublicStyleCommunitySummary,
  type StyleContentCategory,
  type StylePresentationMode,
  type StyleTechniqueTag,
} from "@/lib/style-community-contract";
import { collections, examplesFor, featuredStylePreview, matchesCollection, styleTypeSample } from "@/lib/style-showcase";
import { LibraryStage } from "../library-stage";
import { GuestTabs } from "../guest-catalog";
import { PaperTabs } from "../paper-tabs";
import type { StyleCommunityHubClient } from "../StyleCommunityHubClient";
import { resourceBadgeLabel } from "../style-community-labels";
import { libraryTabs, matchesLibraryTab, type LibraryTab } from "../style-discovery";
import { useStyleLibrary } from "../use-style-library";
import { useStylePreview } from "../use-style-preview";
import { MyBrand } from "./my-brand";
import { detailHref, isLocked, LockedSheet, NextButton, planLine, Poster, StyleIcon, StylePaper } from "./parts";
import { useLibraryPreview } from "../use-library-preview";
import { Sample, Trailer } from "./sample";
import { studyCopy } from "./study-copy";
import { Themes } from "./themes";
import { Wishes } from "./wishes";
import { KINDS, KIND_TITLES, PRESENTERS, STARTS, TECHNIQUES, TOPICS } from "./words";

type Props = Parameters<typeof StyleCommunityHubClient>[0];
type Item = PublicStyleCommunitySummary;
type Half = "style" | "brand";

/** The order of the approved design: what most shops make comes first. */
const TOPIC_ORDER = Object.keys(TOPICS).filter((topic) =>
  (STYLE_CONTENT_CATEGORIES as readonly string[]).includes(topic)) as StyleContentCategory[];

/** The chosen style, large. `asked`: the person tapped it, which counts as watched. */
function Chosen({ item, guest, asked, saved, busy, onSave, onUse }: {
  item: Item;
  guest: boolean;
  asked: boolean;
  saved: boolean;
  busy: boolean;
  onSave: () => void;
  onUse: (opener: HTMLElement) => void;
}) {
  const moves = useClipsMayPlay();
  const { media, exampleId, silent } = featuredStylePreview(item);
  const study = studyCopy(item, exampleId);
  const { videoRef, playing, previewFailed, playPreview, togglePreview, videoEvents, countPlay } = useStylePreview(media, exampleId);
  const viewer = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const start = useRef(playPreview);
  useEffect(() => { if (asked && moves) start.current(true); }, [moves, asked]);
  useLibraryPreview(videoRef, previewFailed ? null : media.previewVideoUrl);
  const locked = isLocked(item);
  const examples = examplesFor(item.slug, item.version).length + Number(exampleId === "study") + Number(Boolean(styleTypeSample(item)));
  const watch = media.previewVideoUrl && !previewFailed;
  return (
    <div className="st-pick">
      <LibraryStage>
        <div data-preview-card className={asked ? "st-print st-big st-fall" : "st-print st-big"}>
          <Poster item={media} />
          {watch && <video ref={videoRef} {...videoEvents} preload="none" muted loop playsInline aria-hidden="true" data-on={playing || undefined} />}
          {watch && (
            <button type="button" className="st-enlarge" aria-label={`ขยายตัวอย่าง ${item.thaiTitle}`} aria-haspopup="dialog"
              onClick={() => { viewer.current?.showModal(); setExpanded(true); }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6" />
              </svg>
            </button>
          )}
          <button type="button" className="st-on save" aria-pressed={saved} aria-label={saved ? "นำออกจากสไตล์ที่บันทึกไว้" : "บันทึกสไตล์นี้ไว้"} onClick={onSave}>
            <StyleIcon name={saved ? "saved" : "save"} />
          </button>
          {watch && (
            <button type="button" className="st-on play" aria-label={`${playing ? "หยุด" : "เล่น"}ตัวอย่าง ${item.thaiTitle}`} onClick={() => {
              const video = videoRef.current;
              if (video) video.dataset.userPaused = String(!video.paused);
              togglePreview();
            }}>
              <KitIcon name={playing ? "stop" : "play"} />
            </button>
          )}
        </div>
      </LibraryStage>
      <dialog className="st-viewer" ref={viewer} aria-label={item.thaiTitle}
        onClose={() => setExpanded(false)} onClick={(event) => { if (event.target === event.currentTarget) viewer.current?.close(); }}>
        {expanded && media.previewVideoUrl && (
          <video src={media.previewVideoUrl} poster={media.previewPosterUrl ?? undefined} controls playsInline autoPlay
            loop={silent} muted={silent} aria-label={item.thaiTitle} onPlaying={countPlay} />
        )}
        <button type="button" onClick={() => viewer.current?.close()}>ปิด</button>
        {silent && <span>พาดหัวและซับ · ไม่มีเสียง</span>}
        {study && <p className="px-2 py-1.5 text-center text-balance">{study.caption}</p>}
      </dialog>
      <div className="st-tx">
        <h3>{item.thaiTitle}</h3>
        {study && <p>{study.claim && <b>{study.claim} · </b>}{study.source}</p>}
        <p className="st-soft">
          {study ? `${item.accessTier === "PRO" ? "Pro ขึ้นไป" : "ทุกแพ็กเกจ"} · ` : <>{planLine(item)}<br /></>}
          {resourceBadgeLabel(item.resourceBadge)}
        </p>
      </div>
      <div className="st-ac">
        <NextButton disabled={busy} onClick={(event) => onUse(event.currentTarget)}>
          {busy ? "กำลังเปิด" : guest ? "เข้าสู่ระบบ" : locked ? "ปลดล็อก Pro" : study?.motion ? "เริ่มคลิปใหม่" : "ใช้สไตล์นี้"}
        </NextButton>
        <Link className="pk-lk" href={detailHref(item)}>
          {examples ? `ดู ${examples + Number(Boolean(item.previewVideoUrl))} ตัวอย่างและโครงคลิป` : "ดูโครงคลิป"}
        </Link>
      </div>
    </div>
  );
}

function halfOfAddress(): Half {
  return new URLSearchParams(window.location.search).get("tab") === "brand" ? "brand" : "style";
}

export default function StylesPage({ initialItems, popularSlugs = [], initialRequests = [], viewer, initialFilters }: Props) {
  const lib = useStyleLibrary({ initialItems, popularSlugs, viewer, initialFilters, look: "poster" });
  const phone = useMedia("(max-width: 760px)");
  const still = !useClipsMayPlay();
  const view = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const brandHalf = useRef<HTMLElement>(null);
  const guest = !viewer.authenticated;
  const [half, setHalf] = useState<Half>(guest ? "style" : halfOfAddress);
  const [picked, setPicked] = useState<string | null>(null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const [said, setSaid] = useState("");

  // The address may ask for the brand (beside or under the styles on a wide screen) or for the board of wishes.
  useEffect(() => {
    if (halfOfAddress() === "brand") brandHalf.current?.scrollIntoView({ block: "nearest" });
    else if (window.location.hash === "#style-requests") document.getElementById("style-requests")?.scrollIntoView();
  }, []);

  const onWall = useMemo(() => new Set([
    ...lib.sections.flatMap((section) => section.items.map((item) => item.slug)),
    ...(lib.matchResults ?? []).map((match) => match.slug),
  ]), [lib.sections, lib.matchResults]);
  const first = lib.sections[0]?.items[0];
  const chosen: Item | undefined = (picked && onWall.has(picked) ? lib.itemBySlug.get(picked) : undefined)
    ?? first ?? (picked ? lib.itemBySlug.get(picked) : undefined) ?? initialItems[0];

  function choose(item: Item) {
    setPicked(item.slug);
    setSaid(`เลือกสไตล์ ${item.thaiTitle}`);
    const page = view.current;
    const print = page?.querySelector(".st-big");
    if (page && print && print.getBoundingClientRect().bottom < page.getBoundingClientRect().top + 120) {
      page.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
    }
  }

  function showTopic(topic: StyleContentCategory | "all") {
    lib.setCategory(topic);
    setPicked(null);
  }

  function open(next: Half) {
    setHalf(next);
    const address = new URL(window.location.href);
    if (next === "brand") address.searchParams.set("tab", "brand");
    else address.searchParams.delete("tab");
    window.history.replaceState(null, "", `${address.pathname}${address.search}${address.hash}`);
    view.current?.scrollTo({ top: 0 });
  }

  function turnTabs(event: KeyboardEvent) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next: Half = event.key === "Home" ? "style" : event.key === "End" ? "brand" : half === "style" ? "brand" : "style";
    open(next);
    tabs.current?.querySelector<HTMLElement>(`[data-half="${next}"]`)?.focus();
  }

  const tabWords: [Half, string][] = [["style", "สไตล์"], ["brand", "ตั้งค่าแบรนด์ด่วน"]];
  const brandSaved = useCallback((name: string) => setSaid(`บันทึกแล้ว ทุกคลิปใหม่ใช้แบรนด์ ${name}`), []);
  const clipsOnly = lib.modeTab === "clip_style";
  let count = 0;

  return (
    <StylePaper view={view}>
      <h1 className="sr-only">{guest ? "สไตล์" : "สไตล์และแบรนด์"}</h1>
      <p className="sr-only" role="status">{said}</p>
      <div className="st-page" data-half={half}>
        <div className="lib-mast">
          {phone && !guest ? (
            <div className="st-tabs" ref={tabs} role="tablist" aria-label="สไตล์และแบรนด์" onKeyDown={turnTabs}>
              {tabWords.map(([id, word]) => (
                <button key={id} type="button" role="tab" id={`st-tab-${id}`} data-half={id} aria-label={word}
                  aria-controls={`st-half-${id}`} aria-selected={half === id} tabIndex={half === id ? 0 : -1} onClick={() => open(id)}>
                  {half === id ? <span className="pk-tt red sm"><Lettering rows={[word]} /></span> : <span className="st-plain">{word}</span>}
                </button>
              ))}
            </div>
          ) : (
            <h2 className="pk-tt red sm" aria-label={half === "style" ? "สไตล์" : "แบรนด์ของฉัน"}>
              <Lettering rows={[half === "style" ? "สไตล์" : "แบรนด์ของฉัน"]} />
            </h2>
          )}
          {guest ? <GuestTabs here="styles" /> : <PaperTabs here="styles" />}
        </div>
        <section
          className="st-sty"
          id="st-half-style" role={phone && !guest ? "tabpanel" : undefined}
          aria-label="สไตล์"
        >

          <div className="st-one">
            <div className="st-stay">
              {chosen ? (
                <Chosen
                  key={`${chosen.slug}:${chosen.version}`}
                  item={chosen}
                  guest={guest}
                  asked={picked === chosen.slug}
                  saved={lib.bookmarkedSet.has(chosen.slug)}
                  busy={lib.applyingSlug === chosen.slug}
                  onSave={() => void lib.handleToggleBookmark(chosen)}
                  onUse={(button) => { setOpener(button); void lib.handleQuickApply(chosen); }}
                />
              ) : <p className="st-first">ยังไม่มีสไตล์ให้เลือก ลองเปิดหน้านี้ใหม่อีกครั้ง</p>}
              {!guest && !phone && (
                <div className="st-extra">
                  <button type="button" className="st-word" onClick={() => open("brand")}><StyleIcon name="brand" />ตั้งค่าแบรนด์ด่วน</button>
                </div>
              )}
            </div>
          </div>

          <div className="st-many">
            <div className="st-grp" role="group" aria-label="เลือกตามเรื่องที่ทำ">
              {(["all", ...TOPIC_ORDER] as const).map((topic) => (
                <button key={topic} type="button" aria-pressed={lib.category === topic} onClick={() => showTopic(topic)}>
                  {topic === "all" ? "ทุกเรื่อง" : TOPICS[topic]}
                </button>
              ))}
            </div>

            <div className="st-tools">
              <label className="st-find">
                <KitIcon name="search" />
                <input type="search" aria-label="ค้นหาสไตล์" placeholder="ค้นหาสไตล์" value={lib.searchQuery} onChange={(event) => lib.typeSearch(event.target.value)} />
              </label>
              <button type="button" className="st-word" aria-expanded={lib.filtersOpen} aria-controls="st-filters" aria-label="ตัวกรอง" onClick={() => lib.setFiltersOpen(!lib.filtersOpen)}>
                <StyleIcon name="filter" /><span>ตัวกรอง</span>
              </button>
              <button type="button" className="st-word" aria-expanded={lib.matchOpen} aria-controls="st-match" onClick={() => lib.setMatchOpen(!lib.matchOpen)}>
                <KitIcon name="pen" />ให้ AI ช่วยเลือก
              </button>
            </div>

            <div id="st-filters" className="st-filters" hidden={!lib.filtersOpen}>
              <label>
                <span>ชนิด</span>
                <select className="st-in" value={lib.modeTab} onChange={(event) => { lib.switchTab(event.target.value as LibraryTab); setPicked(null); }}>
                  {libraryTabs.map(({ value }) => (
                    <option key={value} value={value}>{KINDS[value]} ({initialItems.filter((item) => matchesLibraryTab(item, value)).length})</option>
                  ))}
                </select>
              </label>
              {clipsOnly && (
                <label>
                  <span>เริ่มจาก</span>
                  <select className="st-in" value={lib.start} onChange={(event) => lib.setStart(event.target.value as typeof lib.start)}>
                    <option value="all">ทุกแบบ</option>
                    {Object.entries(STARTS).map(([start, word]) => <option key={start} value={start}>{word}</option>)}
                  </select>
                </label>
              )}
              {clipsOnly && Object.entries(collections).map(([label, options]) => (
                <label key={label}>
                  <span>{label}</span>
                  <select className="st-in" value={lib.facets[label] ?? ""} onChange={(event) => lib.setFacets({ ...lib.facets, [label]: event.target.value })}>
                    <option value="">ทั้งหมด</option>
                    {Object.keys(options)
                      .filter((name) => initialItems.some((item) => matchesCollection(item.slug, name)))
                      .map((name) => <option key={name}>{name}</option>)}
                  </select>
                </label>
              ))}
              <label>
                <span>แพ็กเกจ</span>
                <select className="st-in" value={lib.accessTier} onChange={(event) => lib.setAccessTier(event.target.value as typeof lib.accessTier)}>
                  <option value="all">ทุกแพ็กเกจ</option>
                  <option value="FREE">ใช้ได้ฟรี</option>
                  <option value="PRO">Pro ขึ้นไป</option>
                </select>
              </label>
              <label>
                <span>คนพูด</span>
                <select className="st-in" value={lib.presentationMode} onChange={(event) => lib.setPresentationMode(event.target.value as StylePresentationMode | "all")}>
                  <option value="all">ทั้งหมด</option>
                  {STYLE_PRESENTATION_MODES.filter((mode) => mode !== "any").map((mode) => <option key={mode} value={mode}>{PRESENTERS[mode]}</option>)}
                </select>
              </label>
              <label>
                <span>ภาพ</span>
                <select className="st-in" value={lib.technique} onChange={(event) => lib.setTechnique(event.target.value as StyleTechniqueTag | "all")}>
                  <option value="all">ทั้งหมด</option>
                  {STYLE_TECHNIQUE_TAGS.map((tag) => <option key={tag} value={tag}>{TECHNIQUES[tag]}</option>)}
                </select>
              </label>
              <div className="st-line">
                <button type="button" className="st-word" aria-pressed={lib.bookmarkedOnly} onClick={lib.toggleSavedOnly}>
                  <StyleIcon name={lib.bookmarkedOnly ? "saved" : "save"} />ที่บันทึกไว้{lib.bookmarkedSlugs.length > 0 && ` (${lib.bookmarkedSlugs.length})`}
                </button>
                <a className="st-word" href="#style-requests"><KitIcon name="plus" />ขอสไตล์และโหวต</a>
              </div>
            </div>

            <div id="st-match" className="st-match" hidden={!lib.matchOpen}>
              <form onSubmit={(event) => void lib.handleSmartMatch(event)}>
                <label htmlFor="st-match-text">วางหัวข้อหรือบทของคุณ</label>
                <textarea id="st-match-text" className="st-in" rows={3} maxLength={4000} placeholder="เช่น สามวิธีเก็บเงินสำหรับคนเพิ่งเริ่มทำงาน" value={lib.matchInput} onChange={(event) => lib.setMatchInput(event.target.value)} />
                <div className="st-line">
                  <button type="submit" className="pk-b2" disabled={lib.matching}>{lib.matching ? "กำลังเลือก" : "เลือกสไตล์ให้"}</button>
                  {lib.matchResults && <button type="button" className="pk-lk" onClick={lib.closeMatchResults}>ปิดผลที่เลือกให้</button>}
                </div>
              </form>
              {lib.matchResults && (
                <>
                  <p role="status">{lib.matchResults.length ? `สไตล์ที่เข้ากับเรื่องของคุณ ${lib.matchResults.length} แบบ` : "ยังไม่พบสไตล์ที่เข้ากัน ลองเล่าเรื่องให้ยาวขึ้น"}</p>
                  <div className="st-smps">
                    {lib.matchResults.map((match, at) => {
                      const item = lib.itemBySlug.get(match.slug);
                      return item && (
                        <Sample key={item.slug} item={item} at={at} chosen={chosen?.slug === item.slug} saved={lib.bookmarkedSet.has(item.slug)} reasons={match.reasonsThai} onChoose={choose} />
                      );
                    })}
                  </div>
                  {lib.proUpgradeSuggestion && (
                    <button type="button" className="pk-lk" onClick={(event) => { setOpener(event.currentTarget); lib.openProSuggestion(); }}>
                      มีสไตล์ Pro ที่ตรงกว่า: {lib.proUpgradeSuggestion.thaiTitle}
                    </button>
                  )}
                </>
              )}
            </div>

            {lib.activeFilterCount > 0 && (
              <div className="st-line st-found">
                <span role="status">{lib.filteredItems.length} สไตล์{lib.bookmarkedOnly && "ที่บันทึกไว้"}</span>
                <button type="button" className="pk-lk" onClick={() => { lib.resetAllFilters(); setPicked(null); }}>ล้างตัวกรอง</button>
              </div>
            )}

            {lib.themesOffered && (
              <button type="button" className="st-word" aria-expanded={lib.themesOpen} onClick={lib.toggleThemes}>
                <KitIcon name="clips" />{lib.themesOpen ? "ซ่อนธีม" : "ดูธีมของฉากโมชัน 6 แบบ"}
              </button>
            )}
            {lib.themesOffered && lib.themesOpen && (
              <Themes
                items={initialItems.filter((item) => matchesLibraryTab(item, lib.modeTab))}
                chosen={lib.selectedMotionTheme}
                onChoose={lib.setSelectedMotionTheme}
                onAll={lib.showAllMotions}
              />
            )}

            {lib.filteredItems.length === 0 ? (
              <div className="st-none">
                <h2>ไม่พบสไตล์แบบนี้</h2>
                <p>ลองพิมพ์คำที่สั้นลง หรือล้างตัวกรองเพื่อดูทั้งหมด</p>
              </div>
            ) : lib.sections.map((section, index) => (
              <div key={section.title} className="st-sec-wrap">
                {section.kind === "other" && lib.gallery.length > 0 && (
                  <section className="st-sec" aria-labelledby="st-hero-title">
                    <div className="st-sec-head">
                      <h2 id="st-hero-title">สร้างด้วย HERO AI</h2>
                      <Link className="pk-lk" href="/styles/showcase">ดูทั้งหมด {lib.gallery.length} คลิป</Link>
                    </div>
                    <div className="st-smps">
                      {lib.gallery.slice(0, 6).map(({ example }) => (
                        <Link key={example.id} className="st-smp" data-preview-card href={`/styles/showcase?example=${example.id}`} prefetch={false}>
                          <span className="st-print">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={`/style-examples/${example.id}.jpg`} alt="" loading="lazy" />
                            <Trailer src={`/style-examples/${example.id}.mp4`} />
                          </span>
                          <b>{example.title}</b>
                        </Link>
                      ))}
                    </div>
                  </section>
                )}
                <section className="st-sec" aria-label={section.title}>
                  <div className="st-sec-head">
                    {section.kind !== "results" && <h2>{section.title === "เทมเพลตอื่น ๆ" ? "สไตล์อื่น ๆ" : section.title === "เทมเพลตทั้งคลิป" ? KIND_TITLES.clip_style : section.title}</h2>}
                    {section.kind === "results" && !lib.activeFilterCount && <h2>{KIND_TITLES[lib.modeTab]}</h2>}
                    {index === 0 && <Link className="st-word" href="/styles/showcase">ดูตัวอย่าง <StyleIcon name="next" /></Link>}
                  </div>
                  <div className={section.items.length <= 4 ? "st-smps few" : "st-smps"}>
                    {section.items.map((item) => (
                      <Sample key={item.slug} item={item} at={count++} chosen={chosen?.slug === item.slug} saved={lib.bookmarkedSet.has(item.slug)} onChoose={choose} />
                    ))}
                  </div>
                </section>
              </div>
            ))}
            {!lib.sections.length && (
              <Link className="pk-lk" href="/styles/showcase">ดูผลงานตัวอย่าง</Link>
            )}

            <Wishes requests={initialRequests} authenticated={!guest} />
          </div>
        </section>

        {!guest && <section
          ref={brandHalf}
          className="st-brd"
          id="st-half-brand" role={phone ? "tabpanel" : undefined}
          aria-label="แบรนด์ของฉัน"
        >
          <div className="st-brd-in">
            {!phone && half === "brand" && <button className="st-word" type="button" onClick={() => open("style")}><KitIcon name="back" />สไตล์ทั้งหมด</button>}
            <MyBrand phone={phone} shown={!phone || half === "brand"} onSaved={brandSaved} />
          </div>
        </section>}
      </div>

      {lib.lockedItem && (
        <LockedSheet
          item={lib.lockedItem}
          opener={opener}
          onClose={() => lib.setLockedItem(null)}
          onFreeOnly={() => { lib.showFreeOnly(); setPicked(null); }}
        />
      )}
    </StylePaper>
  );
}
