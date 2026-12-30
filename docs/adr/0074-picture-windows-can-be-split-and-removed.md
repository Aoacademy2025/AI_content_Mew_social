# ADR 0074. Picture windows can be split and removed

Accepted 2026-12-29. Extends ADRs 0064, 0066 and 0073.

A picture edit may change the number of pictures in a finished clip. The voice, captions,
presenter footage and outside times stay fixed. Both clients use the same server draft,
revision check, media rights and free re-render.

* Until Apply succeeds, a window keeps its zero-based number in the active preview. A new
  right half takes the next number after the last one, with `splitFrom` naming its base
  window and `start` the cut in timeline seconds. Its left half ends there. Each half
  lasts at least one second. One split per base window per apply keeps the parent
  unambiguous. After apply either half can be split again.
* Each half can be edited independently. At the cut the new half continues the same
  footage at the offset reached by the left one. Picture settings and waiting media
  follow the picture. A replacement on just one half starts its own playback.
* `removed: true` takes a base window out. The preceding survivor takes its time, or
  the next survivor for a leading run. At least one survives. Undo a pending split
  before removing its parent. Neither a removed parent nor a pending child is a split target.
* The server checks the complete ordered result before saving and again before rendering.
  There is no reorder operation. Keep the existing edit limit for both edits and output.
  The effective list exposes the pending numbers in playback order. After a successful
  render array positions become the new numbers. Rebase remaining edits, marks and free
  promises together. Keep `originalIndex` on each resulting entry, inherited through all
  later renders. An older preview's own position is its original number. The server
  derives lineage and offsets from its own preview, never from a request.
* `EDITOR_WINDOW_STRUCTURE=0` refuses new splits and removals. Existing drafts can
  still be read, applied, edited and discarded. No schema migration is needed.

Renumbering on every edit was rejected because it could redirect a replacement, an
outstanding import or the creator's undo to an unrelated window. A second, browser-only
timeline would also leave the agent and the export looking at different pictures.
