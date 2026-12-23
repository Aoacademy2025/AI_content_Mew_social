# Redesign step 1: count clip downloads, save web subtitle edits on the server

Source: `docs/plans/2026-12-22-studio-redesign.md` section 8 step 1. Two tasks, two branches, two PRs. No new look, no menu change.

## What is true today (checked at `da09bfcd`)

- Nothing records that a customer downloaded a finished clip. The download buttons are plain `<a download>` links and nginx serves the files itself, so the app server never sees the request.
- HERO-116 already keeps post-phase subtitle edits in `localStorage`, with a restore banner. Edits are lost only when the creator changes device or browser, or clears the browser. No server copy exists until an Export.
- MCP edits already live on the server in the Pending Edit Draft (`EditorProject.pendingEditJson` + `pendingEditRevision`, ADR 0064). The web editor loads that draft but never writes it.
- ADR 0066 point 4 already decides the direction: web edits move into that same draft. So this plan adds no column and no second store.

## Global Constraints

- No Prisma schema change. No change to rendering, credits, prices, offer terms, admin pages, or any MCP tool's name, input or output.
- No new design. Reuse `SaveStatus`, `SubtitleDraftRestoreBanner` and `toast`. Customer copy is the exact Thai text in this plan.
- An edit is never overwritten silently: not the creator's, not the agent's.
- Any failure of the new code leaves today's behaviour (local copy, restore banner, export). It never blocks editing or export.
- `node_modules` in each worktree is a junction to the main clone. Never run `npm install` or `npm ci`, never delete it.
- Tests first. New checks are `scripts/verify-*.ts` on a throwaway SQLite, added to `package.json` and `.github/workflows/ci.yml`. They must pass on Linux with Node 22 and on Windows with Node 24.
- This repo is public: no secrets, no customer data, no personal details.

## Assurance and Budget

- Profile: standard for task 1, high-assurance for task 2
- Risk: task 1 low (one event on existing buttons). Task 2 high (customer work, concurrent writers, live site)
- Automatic fix rounds per task: 2
- Maximum subagent runs: 8
- Concurrency: tasks 1 and 2 in parallel
- Usage checkpoints: after both workers, before the final gate

## Execution Directive

| # | Task | Agent | Mode | Blocked by | Review gates |
|---|------|-------|------|-----------|--------------|
| 1 | Count clip downloads (`mew/clip-download-count`) | mew-worker (sonnet) | subagent | none | tests, session review of the diff, CI |
| 2 | Save web subtitle edits (`mew/subtitle-server-save`) | mew-worker-heavy (opus) | subagent | none | tests, mew-reviewer (opus), CI |

## Task 1: count clip downloads

**Event.** New `src/lib/clip-download-telemetry.ts` exports `CLIP_DOWNLOAD_EVENT = "clip_download_clicked"` and `trackClipDownload({ surface, kind, videoId?, jobId? })`, a thin wrapper over `trackEvent`.
- `surface`: `post_desktop` | `post_mobile` | `exported_view` | `gallery_desktop` | `gallery_mobile`
- `kind`: `clip` | `tiktok_sound`
- Send only ids. Never the URL, title, script or file name. Check that `TELEMETRY_SECRET_KEY_RE` keeps these keys.
- It never throws, never calls `preventDefault`, never delays the download.

**Buttons.** Every `<a download>` for a finished clip:
- `_v2/PostPhase.tsx` and `_v2/PostPhaseMobile.tsx`: main and TikTok buttons. Keep `emitFirstClipViewed`.
- `_v2/EditorV2Shell.tsx` `ExportedView`: main and TikTok buttons. Keep `emitFirstClipViewed`.
- `(dashboard)/videos/page.tsx`: hover button and touch button. Keep `stopPropagation`.
- Not the old v1 editor, `/video-creator` or `/content`: approved for removal, no customers.

**Reading the number.** `scripts/clip-download-funnel.sql`: one read-only `SELECT` (CTEs allowed, no `json_each`), following `scripts/style-showcase-funnel.sql`, including its handling of integer and text `createdAt`. Rows:
- one per signup week for the last 12 weeks: `signups`, `made_clip` (a done `create` job), `exported` (a done `export` job), `downloaded` (this event), `fetched_by_ai` (`ToolCallAudit` `download_video` with status `ok`), `got_file` (either of the last two), and `complete` (1 when every signup in the week is at least 7 days old). Each step counts distinct people who did it within 7 days of their own signup;
- one row `last_30_days` with the distinct people for the same steps in the last 30 days, whatever their signup date.
- Team accounts (`role = 'ADMIN'`) are excluded. No id, e-mail or name is selected.
- `downloaded` and `got_file` are NULL, not 0, for a week that started before the first recorded event, so "not measured" never reads as "nobody".

**Docs.** `docs/ops/clip-download-metric.md`, one short page: what the event means (the button was pressed, not that the file finished saving), what it cannot see (the player's own download menu, long-press save, sharing through Hero AI), 90-day retention, and how to run the SQL.

**Checks.** `scripts/verify-clip-download-count.ts` (`npm run verify:clip-download-count`):
- the wrapper's payload, and that it survives a throwing `sendBeacon`;
- all eight anchors are wired with the right surface and kind;
- the SQL against a throwaway database built from the real schema: repeat presses count once, team excluded, day 6 counts and day 8 does not, AI-only fetch counts in `got_file` only, weeks before the first event are NULL.

## Task 2: save web subtitle edits on the server

**Fields saved.** `captions`, `captionOverrides`, `subtitleConfig`, `cardLen`, `tailHoldMs`: exactly `SubtitleDraftState`. Headline, logo and music already autosave into `draftJson` and stay there.

**Draft shape.** `PendingEditDraft` gets `webOnly?: true`: the draft exists only because the creator edited subtitles on the web.
- `parsePendingEditDraft` keeps `webOnly` only when there are no window edits, `brollTransition` or `punchZoom`, and then ignores any stored headline, logo, music, words and full text. The creator's newer headline must never be shadowed by an old copy.
- `loadPendingEditState` fills those ignored fields of a `webOnly` draft from a fresh seed, so an agent opening the project sees the web subtitles together with the project's current headline, logo and music.
- Any agent change (`updatePendingEditDraft`) removes `webOnly`.
- Keep the draft's `sfxMode` consistent with `subtitleConfig.sfxMode`, the way the MCP edit tools do.

**Server.** `src/lib/web-subtitle-draft.server.ts` with `saveWebSubtitleDraft(userId, projectId, input)`, and `PUT /api/editor-projects/[id]/subtitle-draft` calling it. Input: `baseJobId`, `expectedRevision: number | null`, and the five fields.

| Case | Answer |
|---|---|
| not signed in | 401 |
| project missing, archived or owned by someone else | 404 `not_found` |
| `EDITOR_SUBTITLE_SERVER_SAVE=0` (emergency off switch, default on) | 503 `disabled` |
| malformed fields (reuse `normalizeEditorExportDraft`) | 400 `invalid_draft` |
| body over 256 KB | 413 `draft_too_large` |
| `baseJobId` is not the project's `activeJobId` | 409 `base_changed` |
| an unfinished render that will replace the base (B-roll re-render, web or agent) | 409 `render_in_flight`. Saving then would raise the revision and make that render fail at its end with `StaleWebApplyError` |
| a stored agent draft for another base | 409 `draft_elsewhere`; it is left untouched |
| a live draft at another revision | 409 `stale_revision` |
| no live draft | saved, whatever `expectedRevision` says: there is nothing to overwrite |
| same content as stored | 200 with the current revision, no write |
| saved | 200 `{ ok, revision, webOnly }` |

- The root is the Held Preview root when the base belongs to one (`resolveMcpChain`), else the base job itself.
- Over an agent draft, replace only the five fields; window edits, headline, logo and music stay, and the draft does not become `webOnly`.
- Write by compare-and-swap through `savePendingEditDraft`, inside `withTransientSqliteRetry`.

**Client.**
- `_v2/subtitle-save-queue.ts`: plain TypeScript, no React, injected clock and transport. Saves 1 s after the last change, one request at a time, latest state wins. Retries network errors, 5xx, `render_in_flight` and `base_changed` after 3 s, 10 s, then every 30 s, and at once on `online`. Stops on `stale_revision` and `draft_elsewhere` (conflict) and on `disabled`. `flush()` resolves when settled or after 5 s. `pause()` and `resume()`.
- `usePendingEditDraft` owns the queue at Shell level and updates `pendingEdit` after each save, so a desktop/mobile switch or a phase change remounts with the saved text, never an older one.
- `usePostPhaseEditor`:
  - unsaved edits go to the local copy as today, and to the queue. An unanswered restore banner blocks only the local copy, not the server save;
  - after a save, the saved state becomes the baseline and the revision refs move. When nothing newer is unsaved, the local copy is cleared and the leave-page warning is off;
  - `pagehide` also sends the last state with `keepalive` when the body is under 60 KB;
  - Export and B-roll apply first `flush()`, then send the current revision. The queue is paused while a B-roll apply runs and resumed after the new job is adopted, so edits made meanwhile are saved on the new base;
  - after an export finishes, and before "แก้ซับต่อ" opens, the pending draft is reloaded, so a cleared draft is never shown again;
  - on conflict: load the server version, keep the creator's own version in the local copy and show it in the existing restore banner, with the toast `ซับคลิปนี้ถูกแก้จากที่อื่น โหลดฉบับล่าสุดให้แล้ว ถ้าจะใช้ที่เพิ่งแก้ในหน้านี้ กด "กู้คืนการแก้ไข"`;
  - the AI-agent banner text shows only for a draft that is not `webOnly`.
- The topbar `SaveStatus` shows the worse of project save and subtitle save; retry retries whichever failed.

**Docs.** A short amendment in ADR 0064 (the web is now a second writer, what `webOnly` means), and the `Pending Edit Draft` entry in `CONTEXT.md`.

**Checks.** `scripts/verify-web-subtitle-server-save.ts` (`npm run verify:web-subtitle-server-save`):
- every row of the server table, on a throwaway database, through the real route where practical;
- save, then load as another browser would (GET projection): the same five fields, `webOnly`, no agent banner;
- newer project headline wins over a `webOnly` draft, on the web and for the agent;
- agent draft with window edits and headline survives a web save; an agent edit after a web save keeps the web text;
- export at the current revision clears the draft; a save made during the export survives it;
- B-roll re-render with a saved draft finishes and carries the draft to the new base;
- the queue: joins fast changes, one request at a time, latest wins, retry, conflict stops, flush waits, pause holds.

Existing checks that must stay green: `verify:editor-pending-draft`, `verify:subtitle-draft-recovery`, `verify:editor-job-runtime`, `verify:mcp-edit-draft`, `verify:mcp-edit-tools`, `verify:mcp-chain-linkage`, `verify:broll-apply-recovery`, `verify:post-export-edit-state`, `verify:editor-background-music`, `verify:editor-layer-visibility`, `verify:headline-hook`, `verify:caption-card-editing`, `verify:editor-media-keys`, `verify:customer-error-copy`, and any other `scripts/verify-*` that reads a changed file.

## Acceptance Criteria

- [ ] A press on any finished-clip download button writes one `clip_download_clicked` event with the person, surface, kind and clip id.
- [ ] The SQL answers "how many new people got their first file within 7 days" without exposing who they are.
- [ ] A subtitle edit on the web is on the server about a second after typing stops, and opens on another device with no action.
- [ ] Two editors (two devices, or web and agent) never lose an edit without being told.
- [ ] Export and B-roll apply behave as today, with and without a saved draft.
- [ ] CI is green on both PRs. Nothing merged or deployed without Mew's word.

## Out of scope

- Saving headline, logo, music or B-roll picks into the draft: they already have their own storage.
- Saving to the server while a B-roll re-render runs: the local copy covers those minutes, and the save follows right after.
- Any screen for the download number: money and metrics pages belong to admin, which this job does not touch.

## Status

interviewed 2026-12-22 (redesign plan) | approved: 2026-12-23 (Mew: start the first job) | executed: - | delivered: -
