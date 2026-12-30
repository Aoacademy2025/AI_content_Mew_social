# ADR 0075. Movement follows a single picture

Accepted 2026-12-29. Extends ADR 0074.

A window can ask for still, in, out, left, right or up. Omission preserves
the original playback, including its cache identity. The default single-shot
photo encoder pushes in from frame zero. Both renderers use that widest frame
throughout an explicit movement. Only a verified single still large enough
to cover the output can use this setting.

Movement belongs to the picture. Replacing it or restoring the original
clears the choice unless the same edit explicitly chooses movement on the
new picture. Switching to contain also clears it. Reject a new choice on an
ineligible picture at save and admission. This keeps a later change of media
from making a saved draft impossible to apply.

At a split, equal inherited movements share their original start and end in
timeline seconds. The renderer samples one continuous path on both sides
of the cut. A choice changed on one half starts its own path. Extending a
moving picture by deletion holds the nearest endpoint outside its old span.
These bounds come from the server timeline and never from client fields.
