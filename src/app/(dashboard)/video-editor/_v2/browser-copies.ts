/**
 * Every editor shares the ordinary storage key. Each page remembers the content it wrote
 * and the copies the person answered for. Before replacing or removing a copy it checks
 * the stored content again. This also works for copies from earlier versions.
 * Only the detailed editor offers copies with detailed-only pictures.
 */
import { joinPatches, samePatch } from "./pending-edit-view";
import {
  clearSubtitleDraft, isForDetailedEditor, joinSubtitleDrafts, olderDetailedPlaces, readSubtitleDraft, subtitleDraftEquals, subtitleDraftKey,
  writeSubtitleDraft,
  type StorageLike, type StoredSubtitleDraft, type SubtitleDraftOwner, type SubtitleDraftScope, type SubtitleDraftState, type UnsavedPictures,
} from "./subtitle-draft-storage";

type Copy = Omit<SubtitleDraftState, "pictures"> & UnsavedPictures;

/** What stands for a copy: its exact content. When and for which video it was written, whether the person was told of it,
 *  and the words beside `onlyPictures` are not part of that. */
const contentOf = ({ jobId: _jobId, savedAt: _savedAt, told: _told, ...copy }: StoredSubtitleDraft) => (
  JSON.stringify(copy.onlyPictures ? copy.unsavedPictures : copy)
);
export const sameCopy = (left: StoredSubtitleDraft | null, right: StoredSubtitleDraft | null) => (
  left === right || (left !== null && right !== null && contentOf(left) === contentOf(right))
);

/** Both in one copy: `copy` itself where it says everything already. Null: one would hide something of the other. */
function joined(there: StoredSubtitleDraft, copy: Copy): Copy | null {
  if (!there.onlyPictures && !copy.onlyPictures && !subtitleDraftEquals(there, copy)) return null;
  const { unsavedPictures } = copy;
  const both = joinPatches(unsavedPictures, there.unsavedPictures);
  if (!samePatch(both, joinPatches(there.unsavedPictures, unsavedPictures))) return null;
  if ((there.onlyPictures || !copy.onlyPictures) && samePatch(both, unsavedPictures)) return copy;
  return joinSubtitleDrafts(there, { ...there, onlyPictures: undefined, ...copy, unsavedPictures });
}

const placeOf = (scope: SubtitleDraftScope, copy: UnsavedPictures) => ({ ...scope, detailed: isForDetailedEditor(copy) });

/** Puts a copy beside what waits in its place. False: it is not there, for want of room or because one would hide the
 *  other. Nobody's copy is thrown away to make room. */
export function addCopy(
  storage: StorageLike | null, scope: SubtitleDraftScope, copy: Copy, now = Date.now(), waits = readSubtitleDraft(storage, placeOf(scope, copy)),
): boolean {
  const both = waits ? joined(waits, copy) : copy;
  return both !== null && writeSubtitleDraft(storage, scope, both, now, { evict: false, preservePictures: !!waits?.unsavedPictures })
    && readSubtitleDraft(storage, placeOf(scope, copy))?.savedAt === now;
}

export function browserCopies(storage: () => StorageLike | null) {
  /** By key: the content this page is answerable for. `waits`: the part of it that somebody else wrote, also where this
   *  page says the same, until the person has answered for it or the server has it. */
  const mine = new Map<string, { place: SubtitleDraftScope; savedAt: number; content: string; waits: StoredSubtitleDraft | null }>();
  /** What has to be asked about as well, and found no place in the storage. */
  let loose: { scope: SubtitleDraftScope; copy: StoredSubtitleDraft }[] = [];

  function look(place: SubtitleDraftScope) {
    const key = subtitleDraftKey(place) ?? "";
    const there = readSubtitleDraft(storage(), place);
    const known = mine.get(key);
    // Identical words written afresh in another tab are still that tab's copy.
    const own = there !== null && known?.savedAt === there.savedAt && known.content === contentOf(there);
    return { key, there, own, waits: own ? known!.waits : there };
  }
  const bothPlaces = (scope: SubtitleDraftScope) => [{ ...scope, detailed: true }, { ...scope, detailed: false }];
  const looseOf = (scope: SubtitleDraftOwner) => loose.filter((one) => one.scope.accountId === scope.accountId && one.scope.projectId === scope.projectId);

  function put(scope: SubtitleDraftScope, copy: Copy): boolean {
    const place = placeOf(scope, copy);
    const { key, waits, own } = look(place);
    // A closing tab can find its work already included in another tab's copy.
    // Leave that write intact so its author can still retire the part it saves.
    if (!own && waits && (copy.onlyPictures || (!waits.onlyPictures && subtitleDraftEquals(waits, copy)))
      && samePatch(joinPatches(waits.unsavedPictures, copy.unsavedPictures), waits.unsavedPictures)) return true;
    const savedAt = Date.now();
    if (!addCopy(storage(), scope, copy, savedAt, waits)) return false;
    const { there } = look(place);
    if (!there || there.savedAt !== savedAt) return false;
    mine.set(key, { place, savedAt, content: contentOf(there), waits });
    return true;
  }
  /** This page's part of what is there is on the server, kept in `but`, or thrown away. */
  function letGo(but?: string | null) {
    for (const [key, { place }] of mine) {
      const { own, waits } = look(place);
      if (key !== but && own
        && (waits ? writeSubtitleDraft(storage(), place, waits, waits.savedAt, { evict: false }) : clearSubtitleDraft(storage(), place))) mine.delete(key);
    }
  }
  /** Puts a copy where whoever looks is asked about it. */
  function give(scope: SubtitleDraftScope, copy: StoredSubtitleDraft): boolean {
    const { key, waits } = look(placeOf(scope, copy));
    const kept = addCopy(storage(), scope, copy, copy.savedAt, waits);
    if (kept) mine.delete(key);
    return kept;
  }

  const copies = {
    /** What the person has to be asked about, the oldest first: so of two answers the later work wins. */
    waiting: (scope: SubtitleDraftScope, detailed = true): StoredSubtitleDraft[] => [
      ...(detailed ? [...bothPlaces(scope), ...olderDetailedPlaces(storage(), scope)] : [scope]).map((place) => look(place).waits),
      ...looseOf(scope).map(({ copy }) => copy),
    ].filter((copy) => copy !== null).sort((left, right) => left.savedAt - right.savedAt),

    /** This page's own unsaved work. False: not all of it is kept. */
    keep(scope: SubtitleDraftScope, copy: Copy): boolean {
      const place = placeOf(scope, copy);
      if (put(scope, copy)) {
        letGo(subtitleDraftKey(place));
        return true;
      }
      // The words are never given up for the pictures.
      const { unsavedPictures: _pictures, onlyPictures, ...words } = copy;
      if (place.detailed && !onlyPictures) put(scope, words);
      return false;
    },

    /** Work of this page that had to give way: the person is asked about it. False: only this page holds it. */
    leave(scope: SubtitleDraftScope, copy: StoredSubtitleDraft): boolean {
      const kept = give(scope, copy);
      if (!kept) loose.push({ scope, copy });
      return kept;
    },
    /** Something of this clip is held by this page only. */
    holdsMore: (scope: SubtitleDraftScope) => looseOf(scope).length > 0,

    /** The person has answered about `asked`, so it is this page's now, but for `left`: that goes on waiting. False: `asked`
     *  does not wait any more. */
    answer(scope: SubtitleDraftScope, asked: StoredSubtitleDraft, left: StoredSubtitleDraft | null = null): boolean {
      const held = looseOf(scope).find(({ copy }) => sameCopy(copy, asked));
      loose = loose.flatMap((one) => (one !== held ? [one] : left ? [{ ...one, copy: left }] : []));
      let found = held !== undefined;
      // It may have been left with the video it was made for.
      for (const jobId of [scope.jobId, asked.jobId]) {
        const place = placeOf({ ...scope, jobId }, asked);
        const { key, there, waits } = look(place);
        if (!there || !sameCopy(waits, asked)) continue;
        mine.set(key, { place, savedAt: there.savedAt, content: contentOf(there), waits: left });
        found = true;
      }
      return found;
    },

    /** All of this page's work is on the server, or was thrown away. */
    clear: () => letGo(),

    /** The clip has a new video: what waits is asked about there. This page's own work is kept there from what is on screen.
     *  Nothing is removed here: that waits for `keep` or `clear`, and what could not be moved stays where it is. */
    carry(owner: SubtitleDraftOwner, from: string | null | undefined, to: string) {
      if (!from || from === to) return;
      for (const place of bothPlaces({ ...owner, jobId: from })) {
        const { key, there, waits } = look(place);
        if (!there || !waits) continue;
        if (give({ ...owner, jobId: to }, waits)) mine.set(key, { place, savedAt: there.savedAt, content: contentOf(there), waits: null });
        // Nobody looks for ordinary copies of an older video: this page holds it, and says so when it is left.
        else if (!place.detailed) loose.push({ scope: { ...owner, jobId: to }, copy: waits });
      }
    },

    /** The page starts anew: whatever is there is asked about. */
    forget: () => mine.clear(),
  };
  return copies;
}
