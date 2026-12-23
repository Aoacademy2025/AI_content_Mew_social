---
status: accepted
---

Amended: 2026-12-23 — see [Amendment](#amendment-2026-12-23-the-web-saves-subtitle-edits-into-the-same-draft)

# Agents edit through a server-held Pending Edit Draft that one Export applies

On the web, Post-phase edits (caption text, merge/split, subtitle style, headline, B-roll window swaps) live only in browser state until the creator submits a re-render or Export. An MCP agent has no browser and edits across many separate tool calls, so we decided that Public HeroAI MCP edits land in a Pending Edit Draft stored on the Agent-created Project. Each small edit tool validates and saves one change. `export_video` applies the whole draft in one server chain: it re-renders B-roll only when windows changed, then exports. The web editor loads the same draft when the creator opens the project. A compare-and-swap revision means a web export and an agent export never silently overwrite each other.

## Considered Options

- **Stateless: the agent sends every edit in one large export call.** Rejected. Mistakes would surface only at export, and the large nested payload is the input shape that weaker MCP clients handle worst (Agent-neutral Tool).
- **Save each edit by re-rendering immediately.** Rejected. It costs a render per edit and contradicts "export once".

## Consequences

- Edits are free. The only paid render is the Base Render the project already paid for; the Burn and the B-roll re-render stay on the existing `isBurnAlreadyPaid` / `rerenderSkipEligible` free paths.
- A draft that is never exported changes nothing. The project still holds its last Base Render or Export.
- Re-exporting after an Export is allowed and free. The new draft starts from that Export's edits.

## Amendment (2026-12-23): the web saves subtitle edits into the same draft

The web editor is now a second writer. About a second after the creator stops typing it saves the captions, card colours, subtitle style, card length and tail hold into the project's Pending Edit Draft (`PUT /api/editor-projects/:id/subtitle-draft`), so the edits open on another device. Headline, logo and music stay in the project itself, as before; B-roll changes are still applied by their own re-render.

- **`webOnly`** marks a draft that exists only because the creator edited subtitles on the web. It carries those five fields and nothing else: the project's own headline, logo and music always apply, on the web and for an agent that opens the project. It shows no AI-agent banner and does not hold back auto-export.
- Over an agent's draft a web save replaces the five fields and leaves the rest. Any agent edit removes `webOnly`.
- Both writers use the same compare-and-swap revision. When the web loses, it loads the newer version and offers the creator's own one in the restore banner. Neither writer saves over the other's edit unseen. An agent's `discard_edits` is the exception: on request it clears the whole draft, the creator's web subtitles included.
- An export from a page that has not loaded the draft is refused when the subtitles saved in the draft, `webOnly` or an agent's, differ from the ones it carries; the page then loads them. A read that fails is repeated until it is answered.
- A B-roll re-render moves the draft to the new video by the same revision, so the server refuses web saves while one runs. The browser keeps what is typed meanwhile and saves it on the new video.
- The browser's own copy stays as the safety net for whatever is not on the server yet. `EDITOR_SUBTITLE_SERVER_SAVE=0` switches the server save off and leaves only that copy.
- To undo this feature use that switch, not a release rollback. Older code reads a `webOnly` draft as an agent's draft, so an agent's export of a held project could lose its headline and music.
