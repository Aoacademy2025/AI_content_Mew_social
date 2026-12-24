# ADR 0073: Picture changes made on the web live in the Pending Edit Draft

Status: proposed 2026-12-24, accepted when the plan `docs/plans/2026-12-24-finished-clip-and-edit-pages.md` is approved
(amends ADR 0064, carries out point 4 of ADR 0066)

Someone who swaps a picture on the web loses the swap when the page is closed before the clip is rendered again: it lives only
in the browser's memory. The Clip Editing Screen says "บันทึกแล้ว" beside the clip's name, and that has to be true for pictures
too, also on another device.

1. **One place.** The web saves picture changes into the project's Pending Edit Draft, through the same route, queue and
   compare-and-swap revision as its subtitle edits. The web sends only the windows it changed, and the server merges them by
   index. It never sends the whole list, because an agent's replacement may still be waiting for its imported file, which the
   web cannot see.
2. **`webOnly` keeps its meaning** (only the creator has edited, so the project's own headline, logo and music apply) and may now
   go together with picture changes. An agent that opens such a project gets the creator's pictures with it, and its export
   applies them.
3. **What the person sets last wins, also over an agent's draft.** An agent's draft carries its own headline, logo and music, which
   win over the project's when the clip is opened and are written over them at the agent's export. A change of one of these on the
   Clip Editing Screen therefore goes into that draft too, in the same write. A draft that is `webOnly` never holds them (as before).
4. **The draft knows what an agent changed.** `agentChanges` lists the picture windows, the spans of words and the other fields
   (headline, music, look) an agent changed and nobody has changed since. Both writers keep it up to date. It exists so the web can
   mark those rows. It changes no export and is not part of any MCP answer.
5. **Going back to before the agent leaves no draft.** The web's reset names the revision it saw, is refused when something newer is
   there, and leaves the project without a draft. The agent's own discard keeps its present behaviour.
6. **Off switch.** `EDITOR_PICTURE_SERVER_SAVE=0` refuses picture changes in this route. They then stay in the browser, as before.
   Use it instead of rolling back a release: older code reads a creator's draft that has pictures in it as an agent's draft, and an
   agent's export could then lose the project's headline and music.

Considered and rejected: keeping picture changes in the project's own draft JSON (a second place for the same thing, which an agent
does not read), and rendering again after every swap (minutes of waiting for each picture).
