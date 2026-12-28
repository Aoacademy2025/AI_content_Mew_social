"use client";

/** One brand while it is edited: the real picture of a clip stays beside the form, the sections open one after the other. */
import { useLayoutEffect, useRef, useState } from "react";
import { KitIcon } from "@/components/create/kit";
import type { useBrandLibrary } from "@/app/(dashboard)/brands/_components/use-brand-library";
import { useBrandStage } from "@/app/(dashboard)/brands/_components/BrandLiveStage";
import { useBrandWorkspace } from "@/app/(dashboard)/brands/_components/use-brand-workspace";
import { NameSection, PictureSection } from "./form-look";
import { ScriptSection, SoundSection, SubtitleSection } from "./form-words";
import { LibraryStage } from "../style-community/library-stage";
import { Print } from "./parts";
import { StageTools } from "./stage-tools";

export type Kit = ReturnType<typeof useBrandLibrary>;
export type FormProps = { kit: Kit; desk: ReturnType<typeof useBrandWorkspace>; disabled: boolean };

const SECTIONS = [
  { id: "name", title: "ชื่อ โลโก้ และสี", Body: NameSection },
  { id: "picture", title: "ภาพในคลิป", Body: PictureSection },
  { id: "sound", title: "เสียงและเพลง", Body: SoundSection },
  { id: "subtitle", title: "ซับและพาดหัว", Body: SubtitleSection },
  { id: "script", title: "แนวบทพูด", Body: ScriptSection },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

export function BrandForm({ kit, disabled }: { kit: Kit; disabled: boolean }) {
  const library = kit.library!;
  const desk = useBrandWorkspace({
    draft: kit.payload, rawDraft: kit.draft, setDraft: kit.setDraft, updateVisual: kit.updateVisual,
    library, disabled, busy: kit.busy, proposal: kit.proposal,
  });
  const stage = useBrandStage({ draft: kit.payload, library, basePackLabel: desk.basePack?.thaiLabel ?? null });

  const [open, setOpen] = useState<SectionId | null>(kit.previewExpanded ? "picture" : "name");
  // Trial pictures that were on their way come back: show where they are.
  const [trialShown, setTrialShown] = useState(kit.previewExpanded);
  if (trialShown !== kit.previewExpanded) {
    setTrialShown(kit.previewExpanded);
    if (kit.previewExpanded) setOpen("picture");
  }

  // What was pressed stays where it was while another section closes above it.
  const list = useRef<HTMLDivElement>(null);
  const held = useRef<{ id: SectionId; top: number | null } | null>(null);
  const head = (id: SectionId) => list.current?.querySelector<HTMLElement>(`#bw-h-${id}`) ?? null;
  const turn = (id: SectionId) => {
    held.current = { id, top: head(id)?.getBoundingClientRect().top ?? null };
    setOpen(open === id ? null : id);
  };
  const goOn = (id: SectionId) => {
    held.current = { id, top: null };
    setOpen(id);
  };
  useLayoutEffect(() => {
    const { id, top } = held.current ?? {};
    held.current = null;
    const node = id && head(id);
    if (!node) return;
    if (top == null) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "start" });
    } else {
      node.closest(".bw-view")?.scrollBy(0, node.getBoundingClientRect().top - top);
    }
  }, [open]);

  const says: Record<SectionId, string> = {
    name: kit.payload.name,
    picture: stage.stageTitle,
    sound: stage.voiceSummary,
    subtitle: `${stage.subtitleConfig.fontFamily} ${stage.headlineEnabled ? "มีพาดหัว" : "ไม่มีพาดหัว"}`,
    script: desk.editable.niche.trim() || "ยังไม่ได้กรอก",
  };

  return (
    <div className="bw-edit">
      <aside className="bw-side" aria-label="ตัวอย่างคลิปของแบรนด์นี้">
        <LibraryStage><Print>{stage.renderStageFrame(false, true)}</Print></LibraryStage>
        <div className="bw-side-w">
          <p className="bw-cap">ตัวอย่างในคลิป</p>
          <StageTools stage={stage} />
          {!stage.isMotion && stage.imageUrl && stage.image?.label && <p className="bw-nt bw-src">{stage.image.label}</p>}
        </div>
      </aside>
      <div ref={list} className="bw-secs">
        {SECTIONS.map(({ id, title, Body }, index) => {
          const next = SECTIONS[index + 1];
          return (
            <section key={id} className="bw-sec" data-section={id} data-open={open === id || undefined}>
              <h3>
                <button id={`bw-h-${id}`} type="button" aria-expanded={open === id} aria-controls={open === id ? `bw-s-${id}` : undefined} onClick={() => turn(id)}>
                  <b>{title}</b>{open !== id && <span>{says[id]}</span>}<KitIcon name="chev" />
                </button>
              </h3>
              {open === id && (
                <div id={`bw-s-${id}`} className="bw-in-sec">
                  <Body kit={kit} desk={desk} disabled={disabled} />
                  {next && <button type="button" className="pk-lk bw-next" onClick={() => goOn(next.id)}>ต่อไป {next.title}<KitIcon name="chev" /></button>}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
