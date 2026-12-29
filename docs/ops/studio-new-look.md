# The new look and its switch

Redesign plan `docs/plans/2026-12-22-studio-redesign.md`, section 8. The redesign is built page by page
on `main`, and this switch decides who sees it.

## Who sees it

| `STUDIO_NEW_LOOK` in the server `.env` | Who gets the new look |
|---|---|
| not set, or any other value | nobody |
| `team` | accounts in the team list (`isInternalAiTester`, `src/lib/internal-ai-access.ts`), and the accounts named in `STUDIO_NEW_LOOK_ACCOUNTS` |
| `signups` | the same testers plus accounts created at or after `STUDIO_NEW_LOOK_SINCE` |
| `customers` | every signed-in account, including existing customers |

Use an explicit UTC timestamp for the signup cutoff, for example `2027-01-01T00:00:00Z`. Use the
actual launch instant and retain it for reporting. Missing or invalid cutoffs leave `signups` at team
scope. There is no calendar trigger. `customers` ignores the timestamp. The browser still remembers
an explicit preference for the classic interface. Older values such as `all` and `1` stay off.

Changing it: edit `.env`, then `pm2 restart ai-content --update-env`. No build. An open page follows on its
next full load. After switching the look off, a Create or waiting page that is still open keeps its new look and
its requests get 404: tell the tester to reload the page.

The switch changes looks only. It never decides access to a page or a feature.

## Named test accounts

`STUDIO_NEW_LOOK_ACCOUNTS` in the server `.env` lists more accounts that get the new look, so it can be
tried with a customer's account (team accounts skip the First-Clip Path and the trial rules).

- Account ids (`User.id` in our database, not the Clerk id and not an e-mail), separated by commas. Spaces
  and empty entries are ignored. An id counts only when it is the same, letter for letter.
- Named accounts are included in `team` and `signups`. Switching the look off switches these accounts off too.
- It gives the look and nothing else: no AI Studio, no admin, and the account keeps its own plan, trial
  and credits. What the new pages themselves do comes with them, for example a first clip from the Create
  page keeps the look of the chosen example.
- Change it like the switch: edit `.env`, then `pm2 restart ai-content --update-env`.
- Never write a real id in the repo.

## The new public pages: `STUDIO_NEW_HOME`

The home page, the campaign page, sign-in, sign-up and the guide are the same for everyone who opens them, so the
account switch above cannot decide who sees their new look. They have a switch of their own, read in
`src/lib/new-home.server.ts`.

| `STUDIO_NEW_HOME` in the server `.env` | What people get |
|---|---|
| not set, or any other value | the old public pages. The preview addresses answer 404 |
| `preview` | the old pages on their own addresses. The new ones only on `/preview/…`, kept out of search engines. Anyone who has the address can open them |
| `on` | the new pages on their own addresses, including the guest pricing and catalog landing pages. The template store still requires its own flag |

- Test `preview` first. For a release, build and start the app with the same setting. Home and guide
  pages may have been generated before the restart and can stay cached until revalidation.
- To return to the old public pages, restore the previous value and restart. Verify the home page
  and guide after revalidation. Restore the previous build if cached content is still inconsistent.
- `on` is Mew's decision, not part of a deploy.
- The two switches do not know of each other: signed-in pages follow `STUDIO_NEW_LOOK`, public pages follow `STUDIO_NEW_HOME`.

## The new detailed editor: `STUDIO_NEW_EDITOR`

The page where a finished clip is edited on a timeline (`/video-editor?projectId=…&detail=1`) has a switch of its own, because
the new look is open to customers already. The rule is `canUseNewEditor` in `src/lib/studio-editor.server.ts`.

| `STUDIO_NEW_EDITOR` in the server `.env` | Who gets the new detailed editor |
|---|---|
| not set, or any other value | nobody. The old editor downloads none of its code |
| `team` | the people `team` means for the look: the team list, and the accounts named in `STUDIO_NEW_LOOK_ACCOUNTS` |
| `customers` | every signed-in account |

- It counts only in the new look. Someone who went back to the old look has the old editor.
- Steps 1 and 2, a clip that is still being made, failed or expired: the old editor, also with the switch open. It hands a
  finished clip over to the new page.
- The server is asked at each visit. No answer within 3 seconds, or an error: the old editor for this visit.
- It gives no rights. Plan, minutes, credits and own files keep their own checks.

**To open:** set `STUDIO_NEW_EDITOR=team` in `.env`, then `pm2 restart ai-content --update-env`. No build. Later `customers`. Each
step is Mew's decision, not part of a deploy.

**To close:** take the line out and restart the same way. A page that is open goes on until its next full load. Projects are
the same for both editors: what was saved in one opens in the other. What was
chosen in the new editor and is not in a file yet still never costs a minute, also when the old editor makes that file.

**After opening, look at:**

1. With a team account in the new look: open a finished clip, ปรับแบบละเอียด. The page has a dark timeline at the bottom. With a customer's
   account, and after กลับไปหน้าตาเดิม, it is the old editor.
2. Change a caption, a picture, the headline and the song. Wait for บันทึกแล้ว, reload: all of it is there.
3. Export. The minutes left do not change, the page stays where it was, and the file shows the changes.
4. The same on a real iPhone and a real Android phone, writing a caption with the phone's own keyboard: the field and เสร็จ stand
   above the keys. The checks have only the browser's phone sizes.
5. Sentry for errors with `/video-editor`, and `pm2 logs ai-content` for refused exports (`rerender_not_free`, `free_rerenders_used`).

Checks: `verify:studio-editor-switch`, `verify:timeline-*`. `verify:timeline-inventory` does each tool in the old and in the new
editor and compares what is sent, `verify:timeline-flow` goes the whole way. Both take a part such as `-- 1/3`, and `CLIP_ONLY=<words>`.

### Round two in the detailed editor

- **ภาพ** — แยกตรงเส้นแดง needs at least one second on each side. ลบ gives the time to the picture before it, or the next one for the first picture. Keep at least one picture. Apply a pending split before splitting its new half again. การขยับ appears only for eligible still pictures. Changing the picture or choosing to show it in full clears its movement.
- **พาดหัว** — Drag either edge to change the length, or the middle to keep the length. Arrow keys move 0.1 s, Shift and an arrow move 1 s. ย้ายมาตรงเส้นแดง starts it at the playhead where space allows. ทั้งคลิป includes the held end. Press again to restore the previous timing during this visit. After reload the fallback is automatic timing.
- **เสียงพูด** — The row switch silences the voice and restores the last audible setting of this visit. Under เพลง the voice slider runs from 0 (silent) to 2. The middle and กลับค่าเดิม restore the original sound. Peak protection can limit increases. A voice baked into an uploaded video cannot be adjusted separately. The speaker beside Play controls monitoring only.
- **เพลง** — Switching the row off keeps the song and its level for when it is switched back on. The song and the voice have independent controls.

`EDITOR_WINDOW_STRUCTURE` is a separate server switch for both web and MCP. Unset allows splits and deletions.
Set it to `0` and restart the app with updated environment to stop new structural edits. Existing saved changes can
still be read, applied or discarded, and jobs already running finish. If a save receives 503, undo unsaved splits
or deletions and retry before expecting other picture changes to save. Remove the override and restart to reopen.
Closing `STUDIO_NEW_EDITOR` changes access to the page only.

For the team trial, split a still, choose a different movement on each half, remove a different picture, place the
headline mid-clip, lower the voice and export. Compare both halves, the headline boundaries and sound with the preview.
Repeat on a real iPhone and Android phone. Browser coverage lives in `verify:timeline-round2-controls`, alongside
`verify:timeline-round2-fields`, `verify:timeline-round2-model`, `verify:timeline-round2-session` and
`verify:timeline-round2-preview`. The file checks are `verify:broll-window-structure`, `verify:broll-movement`,
`verify:headline-start` and `verify:voice-loudness`. Use system ffmpeg and ffprobe.

## One release

1. Check the merged commit's CI, the current production revision, and both previous switch values.
   Keep the previous revision and settings available for rollback. Avoid mixing unrelated releases.
2. Test the public pages and the signed-in flow in a production build with isolated accounts.
   Check Google sign-in on a physical phone, style selection, creation, editing, download and pricing.
   Use the payment provider's test environment for checkout. Do not charge a customer as a smoke test.
3. For a combined launch, set `STUDIO_NEW_HOME=on` with either `STUDIO_NEW_LOOK=customers` for
   everyone or `signups` and the UTC cutoff for a cohort. Apply both in the same release before the
   build so prerendered content and runtime settings agree. Keep the old pages for rollback.
4. Verify logged-out and signed-in navigation in fresh sessions on desktop and phone. Check an existing
   account, a new account and a browser that chose classic. Confirm the plan, trial balance and price
   still agree with the account. Record the launch time against the template experiment.
5. For a visibility rollback restore both previous values and restart the app. Reload existing tabs.
   Roll back the build too if static content or the build itself is affected. Check the public and
   authenticated paths again.

Use [the download report](clip-download-metric.md) for the seven-day outcome. Keep weeks crossing
the launch separate from fully exposed weeks. The report excludes admins, not every named tester.

## What a person can do

- Profile menu, **กลับไปหน้าตาเดิม**: back to the old look, remembered in that browser.
- Old account menu, **ใช้หน้าตาใหม่**: shown only to someone who went back.

## What is new and what is still old

| Part | State |
|---|---|
| Top bar, phone bar, logo, menu words, profile menu | new |
| Row under the top bar (สร้างคลิป, ตัดต่อแบบละเอียด, เขียนสคริปต์ and so on), trial strip, product-update strip, upgrade ask | only on pages that are not redrawn (`isRedrawnPage` in `src/lib/studio-look.ts`). "What the strips said" below has where the messages are now |
| Past-due strip | new colours, on every page: a card that failed is never left out |
| Create (`/dashboard`) and the waiting page (`/making/…`) | new, inside and out: the bar stands on red, no row and no strips |
| The finished clip (`/clip/…`) and its edit page (`/clip/…/edit`) | new, inside and out, like Create: the finished clip on red, the edit page on cream, คลิปของฉัน marked in the menu |
| Lamp beside คลิปของฉัน, slip under the bar, words in the browser tab | new, on every page that has the menu |
| คลิปของฉัน (`/videos`), สไตล์และแบรนด์ (`/styles`, `/templates`, `/my-templates`, `/brands`), เชื่อม AI (`/mcp`), `/settings`, `/pricing` | new, redrawn in steps 5 and 6, on cream |
| อัปเดต (`/updates`) and เขียนสคริปต์ (`/hero-script`), with the page of a plan that has no script writer | new, on cream. Same requests, same events |
| `/video-creator` | no page of its own in the new look: it goes to Create and takes along what Create understands. The old look keeps the page |
| AI Studio (team only) | old |
| `/video-editor` | the old editor, or for a finished clip the new detailed editor (`STUDIO_NEW_EDITOR`, above). It keeps its own full-screen bar and timeline. A finished clip opens its own page instead (below), and a clip that is finished while its project is open counts as opened after 6 seconds |
| `/admin` | old on purpose, not part of the redesign |
| `/docs`, the home page, sign-in and sign-up | public switch (above) |

On the old look `/dashboard` is the page it always was, and `/making/…` and `/clip/…` send the person on to the editor.

## What the strips said, and where it is now

| Message | New look |
|---|---|
| Days left of the trial | profile menu, with a dot on the profile picture in the last 2 days, and the reminders in the bell |
| Product updates | profile menu: the one news that needs attention, closable, and a dot on the profile picture while something is not read |
| Upgrade ask after the first clip | on the finished clip's page |
| Minutes running out | on Create, in the allowance of the profile menu, and in the bell |
| A payment that failed | the past-due strip, on every page |

## The addresses of a clip

"Finished" means the job of the project's `activeJobId` is done. All of this is `src/components/clip/clip-gate.tsx`.

| Address | New look | Old look |
|---|---|---|
| `/clip/<projectId>` | the finished clip's page | the editor |
| `/clip/<projectId>/edit` | the edit page | the editor |
| `/video-editor?projectId=` | finished: `/clip/<projectId>`, or the edit page when an AI agent's changes wait. Anything else: the editor | the editor, as before |
| `/video-editor?projectId=…&detail=1` | the editor, always | the editor |

- In the new look, `/clip/…` of a clip that is still being made, or that failed, goes to `/making/<jobId>`. A project without a job goes to the editor.
- While the new look asks about a clip nothing of the editor is mounted, because the editor writes. After 3 seconds,
  or on an error, it is the editor.
- A link inside the editor that comes back to it carries `detail=1`.
- The clip pages are loaded on demand: the old look downloads none of their code.

## Known gaps

- When the database is so busy that finishing a job is tried again for more than 5 seconds, that clip gets no
  slip. It is still in คลิปของฉัน. The finishing job writes "last opened" itself, and only what is written more
  than 5 seconds after the end counts as a person.
- The slip and the lamp know the last 24 hours. Of the finished clips only the last one gets a slip.

## Counting (`/admin/insights`)

The report itself is unchanged. What the new pages do to it:

- **Editor sessions** counts every event whose name starts with `editor_` or `pipeline_`, and every event on
  `/video-editor`. Somebody who only looks at Create sends
  `create_page_viewed` and is not counted. The first real touch sends `editor_create_engaged` and is.
- **เปิดหน้าตัดต่อ** in the funnel counts `editor_opened`, which only `/video-editor` sends, and everyone who started a
  job or finished a clip. People who touch Create and leave are missing there. That is accepted: never send
  `editor_opened` from Create.
- `editor_create_refused` counts what the server refused and what the page itself refuses (no script, a locked
  example, no minutes left).
- No event of these pages carries a script, topic, title, file name, address or id. `scripts/studio-events.mts` is
  the closed list of names and values: a new event or a new value goes there too, or the browser checks fail.
- The older `auth_request_recovery`, which every page can send, does carry the address that answered 401. On the
  waiting page that address has the id of the clip in it.

## Pictures and voices of Create

They lie in `public/create/` and are made by `scripts/build-create-media.mjs` from clips that are kept outside
the repo. Its header has every option.

1. One example: put the new `<tileId>.mp4` in the folder of clean clips, and in the folder of clips with words (or
   take the old one out of there). Then `node scripts/build-create-media.mjs --clean <folder> --words <folder> <tileId>`.
2. One voice: `node scripts/build-create-media.mjs --voices <folder> <voiceId>`.
3. Look at the two stills of the example, or listen to the voice. When the script says that one failed, run it
   again for that one before changing anything else.
4. `npm run verify:create-media`, then `git add -f public/create scripts/create-media-sources.json` (`.jpg` files are ignored by git).

The words, look and voice of each example are in `src/lib/create-page.ts`. A clip whose example changed there has to be made anew.

## Where the code is

- `src/lib/studio-look.ts`: the rules. `src/lib/use-studio-look.ts`: what the browser remembers.
- `src/lib/studio-look.server.ts`: `canSeeNewLook`, the server's one answer to who may see it.
- `src/components/layout/poster/`: the frame. Colours are the `--pk-*` variables in `poster.css`.
- `src/components/layout/dashboard-layout.tsx`: both looks share one tree, so a page never remounts
  when the look changes. Keep it that way: a remount in the middle of an edit loses work.
- `src/components/create/`, `src/components/making/`: the two pages. `src/lib/use-active-clips.ts`: lamp and slip.
- `src/components/clip/`: the finished clip and the edit page. `clip-gate.tsx`: who gets which page.
- `src/components/updates/`, `src/components/script/`: updates and the script writer. The old pages stay where they were, and what
  both looks do (asking, saving, counting) is in hooks they share: `use-updates.ts`, and `use-hero-script-workspace.ts` and the `use…`
  functions in `src/app/(dashboard)/hero-script/_components/`.
- Checks of these two: `verify:updates-browser`, `verify:hero-script-look-browser`, and `verify:hero-script-workspace` for the old look.
- Checks: `npm run verify:studio-look` and `npm run verify:studio-look-browser`.
  `STUDIO_LOOK_SHOTS=<folder>` also saves a picture of each screen size.
- Checks of the two pages: `verify:create-browser`, `verify:making-browser`, `verify:active-clips`, `verify:create-counting`,
  `verify:create-media` and the other `verify:create-*` and `verify:making-*` scripts in `package.json`. `CREATE_ONLY`, `MAKING_ONLY` and
  `STUDIO_LOOK_ONLY` run the checks whose name fits a pattern.
