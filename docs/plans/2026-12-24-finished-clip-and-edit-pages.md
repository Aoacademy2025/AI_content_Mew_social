# Redesign step 4: the finished-clip page and the edit page

Goal: a person whose clip is finished sees it large, presses **one** button and gets the file. When something is not right they
change words, pictures, subtitles, headline, logo and music on one calm page, and never lose a change. Step 4 of
`docs/plans/2026-12-22-studio-redesign.md` (section 3 "คลิปเสร็จ" and "แก้คลิป", section 8). Words used here are defined in
`CONTEXT.md`; decisions in ADR 0064, 0066 and 0073.

**One delivery.** Mew's word at the approval (2026-12-24): many agents side by side, not one task after the other, and the work is looked at together when it is
done. This replaces the earlier choice of the finished-clip page first and the edit page later. Merge and deploy only when Mew says so. Everything is behind the new
look switch (`docs/ops/studio-new-look.md`). No customer sees any of it when it ships.

Decided by Mew on 2026-12-24: four tools and a small link to the old editor; stock pictures free, AI
pictures 2 credits with a question before every charge; the text field changes subtitles only; a slip when a file is ready and the
page was closed; a share button on phones; a yellow strip instead of the pop-up; marks on rows an AI changed; at most ฿50 and 40
credits for tests.

## What exists today (checked in the code on 2026-12-24, main `83a092ed`)

`_v2` = `src/app/(dashboard)/video-editor/_v2`.

- The finished clip is shown by the editor itself. Its logic is in hooks that draw nothing: `useV2Project`, `usePendingEditDraft`,
  `useV2Job`, `usePostPhaseEditor`. Their wiring stands inside `EditorV2Shell.tsx` (`postPhaseProjectProps`). `useV2Project` reads
  the project id only from the address of the page, then from what the browser remembers.
- **A finished clip has no file yet.** The preview has no subtitles in it. `exportVideo()` in `usePostPhaseEditor.ts` starts an
  `export` job, usually 20 to 30 seconds, free. When it is done a second press downloads the file.
- Every press on export makes a new job and a new row in the Gallery, also when nothing changed.
- Changed pictures need a `broll-rerender` job first (a few minutes, free). The browser starts it, waits, and then exports. Nothing on the
  server continues to the export when the page is closed (only the chain for AI agents does). `src/lib/broll-apply-recovery.ts` remembers in
  the browser that a picture change was sent.
- Subtitle text, card colours, style, card length and tail hold are saved to the server within about a second
  (`PUT /api/editor-projects/:id/subtitle-draft`, `src/lib/web-subtitle-draft.server.ts`). Headline, logo, music and name are saved with the
  project. **Picture changes live only in the memory of the page.**
- `parsePendingEditDraft` keeps `webOnly` only while a draft has no picture changes, `usePendingEditDraft.onSaved` and `loadPendingEditState`
  set `windowEdits: []` for the creator's own draft, and `clearPendingEditDraftIfRevision` rebuilds a rest of picture changes without `webOnly`.
- `src/lib/media-reference-graph.ts` protects files a project uses from the clean-up, but does not read `pendingEditJson`.
- `GET /api/videos/jobs/active` answers only about `create` jobs (`src/lib/active-clips.ts`), so an export that ends gets no slip.
- An exported project keeps its editable base: `resumeJob(sourceJobId)` plus the saved `editSnapshot`. The answer for an export job itself
  has no preview, so a page that opens on it has nothing to edit.
- The preview is kept 3, 7 or 14 days by plan; `mediaState { status, expiresAt }` says so. The exported file has a date of its own.
- Stock search gives moving pictures only, at most 12 per search. Choosing one is limited to 30 an hour. Own files are for Pro and up (Free gets 403).
  A new AI picture costs 2 credits, or one of the eight images of a trial, and is not possible for every clip (`sceneRerollCapability`).
- A headline can stay at most 20 seconds (`MAX_HEADLINE_HOOK_DURATION_MS`).
- The offer after the first clip is a pop-up (`first-clip-convert-prompt.tsx`), dismissed for 30 days on the server. Team accounts never get it.

## The two pages

Approved designs, to be ported and not redesigned: `done.html`, `edit.html`, `kit/`, `art/`, with `notes-wait.md` and `notes-edit.md`,
in `~/.heroai-ops/redesign-2026-12/loop/set-1b/` on the Windows PC (outside the repo). When this plan and a design file disagree about a
word or a rule, this plan wins; about position, size, shape and movement the design file wins.

| Address | New look | Old look |
|---|---|---|
| `/clip/<projectId>` | finished-clip page | goes to `/video-editor?projectId=<projectId>` |
| `/clip/<projectId>/edit`, optional `?t=<seconds>` | edit page | goes to `/video-editor?projectId=<projectId>` |
| `/video-editor?projectId=<projectId>` | finished clip: `/clip/<projectId>`, or its edit page when an AI agent's changes wait. Everything else: the editor | today's editor, unchanged |
| `/video-editor?projectId=<projectId>&detail=1` | the editor, always | today's editor |

- **Finished clip** here means: the project's base job (`activeJobId`) is done, whatever became of its files. `/clip/<projectId>` of a project whose `create`
  job still runs or failed goes to `/making/<jobId>`; of a project without any job, to the editor.
- `editorUrl` in the answers to AI agents stays as it is; the third line of the table leads it to the right page.
- A link that starts inside the detailed editor and comes back to it (the brand pages do this) carries `detail=1`.

### Both pages: what a press on "ดาวน์โหลดคลิป" does

1. Unsaved changes are saved first. The draft's revision is read again when an own export has ended since: that export raises it a moment after its job is done, and
   the page must not call its own file "แก้จากที่อื่น".
2. Pictures changed and not yet rendered: `broll-rerender` first, then the export, without another press. The browser remembers "then make the
   file" (in `broll-apply-recovery.ts`), so opening the page again **in the same browser** goes on by itself. On another device the pictures are in,
   and the person presses once more.
3. Nothing changed since the last file and that file is still there: that file, at once. No new job, no new row in the Gallery.
4. Otherwise an `export` job.
5. The file starts to download by itself, once. The page remembers in the browser which files it asked for and which it handed over, so a
   reload never downloads twice, and a page opened later hands over a file that got ready meanwhile.

| State | When | Main button | Words (bold / rest) |
|---|---|---|---|
| ready | clip is there | ดาวน์โหลดคลิป | เก็บไว้ให้ถึง {date} / โหลดเก็บไว้ในเครื่องได้เลย |
| pictures first | step 2 | none | กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที / เปิดหน้านี้ค้างไว้ |
| making the file | step 4 | none | strip "กำลังเตรียมไฟล์", with {n}% only while the job reports a number above 0. ปกติไม่ถึงนาที เสร็จแล้วเริ่มดาวน์โหลดให้เอง / ปิดหน้านี้ได้ ไฟล์พร้อมแล้วเราบอก |
| started | the browser was given the file | ทำคลิปถัดไป | เริ่มดาวน์โหลดแล้ว / เสร็จแล้วหาได้ในโฟลเดอร์ดาวน์โหลด. Phone: อยู่ในแอปไฟล์ โฟลเดอร์ดาวน์โหลด. Always beside it: "ดาวน์โหลดอีกครั้ง" |
| failed | job failed or net dropped | ลองอีกครั้ง | ทำไฟล์ไม่ได้ ลองอีกครั้งนะ / คลิปยังอยู่ครบ |
| changed elsewhere | 409 `stale_revision` | ดาวน์โหลดคลิป | คลิปนี้ถูกแก้จากที่อื่น / โหลดอันล่าสุดให้แล้ว ดูแล้วกดอีกครั้ง |
| an empty row | the editor's own check before an export | แก้คลิป | มีประโยคที่ยังว่างอยู่ / ใส่ข้อความก่อนดาวน์โหลด |
| three at once | 429 `too_many_jobs` | ดาวน์โหลดคลิป | ทำพร้อมกันได้ 3 งาน / รอให้เสร็จสักงานก่อน |
| not in the plan | the export job **failed** with code `duration_exceeded` (it comes from the worker, not from the press) | ดูแพ็กเกจ | the server's own Thai message |
| any other refusal | | ลองอีกครั้ง | the server's own Thai message; without one, the words of "failed" |

Never say that the file is in the device already: the page cannot know it. After "started" on the edit page the main button stays
"ดาวน์โหลดคลิป" as soon as something is changed again.

**Phones**, in "started": also "แชร์หรือเก็บลงรูปภาพ". It is shown only when the file could be fetched and `navigator.canShare({ files })` says yes;
until then it is not there. The fetch starts only after the download was handed over.

**Also in "started", small links:** "ตั้งเวลาโพสต์" (what "ตั้งเวลาโพสต์ลงโซเชียล (Hero AI)" does in the editor today), and "ไฟล์สำหรับใส่เสียงใน TikTok"
when the job has that second file.

### The finished-clip page

Heading "เย้! คลิปพร้อมแล้ว" (confetti only the first time this browser opens the clip), the clip in its frame, playing without sound until
"เปิดเสียง" is pressed, play and drag bar and time, the clip's name (press to change it), the rows of the clip three at a time with their time
("แก้" at the end opens the edit page at that row, a press on the row jumps there), "ดาวน์โหลดคลิป", "แก้คลิป", "ทำคลิปถัดไป" (goes to
`/dashboard`). The clip shows subtitles, headline, logo and music as they will be in the file.

| Extra state | When | What it shows |
|---|---|---|
| loading | project or job on its way | frame of the clip, "กำลังเปิดคลิป", no main button |
| only the file is left | preview gone, last file still there | plays the file, "ดาวน์โหลดคลิป" hands it over, no "แก้คลิป", line "แก้คลิปนี้ไม่ได้แล้ว ยังโหลดไฟล์ล่าสุดได้ถึง {date}" |
| gone | both gone | ภาพและไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว / สคริปต์ยังอยู่ ทำใหม่ได้. Main button "ทำคลิปนี้ใหม่" to `/dashboard?from=<projectId>` |
| gone, own upload | both gone, and the clip was a file the person uploaded | ไฟล์ของคลิปนี้หมดเวลาเก็บแล้ว / อัปโหลดไฟล์เดิมอีกครั้งเพื่อทำใหม่ได้. Main button "อัปโหลดอีกครั้ง" to `/video-editor` |
| not found | 404 | ไม่พบคลิปนี้. Main button "ไปที่คลิปของฉัน" to `/videos` |
| could not load | other error, offline | เปิดคลิปไม่ได้ตอนนี้ / ลองอีกครั้ง |
| subtitle timing note | `SubtitleQaInlineBanner` would show | its own words, once, above the rows |
| newer subtitles on this device | the restore banner would show | its own words and two choices |
| plan runs out | `expiringGrant` | the strip Create has (`grant-strip.tsx`) |

**Offer strip** (yellow, on both pages, only after a download was handed over): same people and terms as `GET /api/convert/first-clip` decides
today. With founding seats: "ราคาผู้ก่อตั้ง", "รายปีลด {percentOff}%", "เหลือ {remaining} จาก {total} ที่นั่ง", "ดูแพ็กเกจ". Without: "ทำแบบนี้ได้อีก
{minutesPerMonth} นาทีทุกเดือน", "PRO เดือนละ {monthlyPriceThb} บาท", "ดูแพ็กเกจ". The link opens `/pricing`. Closing it is the same 30 day "not now" as today's
pop-up. The pop-up stays closed on these pages, and they do not arm it, so nobody is asked twice.

### The slip for files

Someone leaves while the file is being made: when it is ready, a slip "ไฟล์พร้อมแล้ว ดาวน์โหลด" on the other pages, of the same kind as
"คลิปเสร็จแล้ว ดูคลิป"; when it failed, "ทำไฟล์ไม่ได้ ลองอีกครั้ง". Pressing it opens `/clip/<projectId>`, which hands the file over (or shows
"failed"). Only for files this browser asked for on these pages. No lamp for files, no slip on the page of that clip itself.

### The edit page

As in `edit.html`: the clip in its frame; every row with its small picture, the present one marked, a press jumps; the chosen row is open for
its words, with "แก้ข้อความ" and "เปลี่ยนภาพ"; four tools; "ย้อนกลับ"; one main button; name and save sign.

- **Words.** Under the open field: "แก้เฉพาะซับ เสียงพูดเหมือนเดิม" and the link "อยากเปลี่ยนเสียงพูดด้วย", which opens `/dashboard?from=<projectId>` (a new
  clip, uses minutes as normal; the finished clip stays as it is). An uploaded clip does not show the link: its voice is the person's own. A changed row keeps the timing of its unchanged words. The clip on screen shows the cards as the export
  will cut them.
- **Save sign.** กำลังบันทึก / บันทึกแล้ว / ยังไม่ได้บันทึก. One sign for everything: words, pictures, tools, name. "บันทึกแล้ว" only when the server has all of it.
- **"ย้อนกลับ"** undoes the last change of this visit, whatever kind it was. It does not go back past pictures that were already put into the clip by a
  download: from there "ภาพเดิม" is the way back.
- **เปลี่ยนภาพ.** Opens with moving stock pictures that fit the row (its own search word, else its words), already loaded. A search box "หาภาพอื่น",
  "ใช้ไฟล์ของฉัน", "สร้างภาพ AI ใหม่", "ภาพเดิม". A press shows the picture in the clip at once. A row without its own picture has no "เปลี่ยนภาพ", and no row has it while
  `NEXT_PUBLIC_BROLL_WINDOW_EDIT` is off and the account is not an internal one (the rule of the editor and the routes; on in production, checked 2026-10-03).
  - "ภาพเดิม" is the picture the clip was **first** made with (the draft's kind `original`). It is there only when the row shows another one. When that picture's file is gone:
    "ภาพเดิมหมดเวลาเก็บแล้ว".
  - AI picture: always one question first. "สร้างภาพใหม่ใช้ 2 เครดิต" / "ทำเสร็จแล้วจะเหลือ {n} เครดิต" / button "สร้างเลย" / "ไม่ใช้". Trial: "ใช้ภาพ AI 1 ภาพ จากที่เหลือ {k} ภาพ".
    Not enough: "เครดิตไม่พอ" / "ต้องใช้ 2 เหลือ {n}" / "ดูแพ็กเกจ". The number comes from the server's price, not from this text. Not possible for this
    clip: the choice is not shown.
  - Own file on Free: "ใช้ไฟล์ของตัวเองได้ในแผน Pro" / "ดูแพ็กเกจ". Too big: "รูปไม่เกิน 20 MB วิดีโอไม่เกิน 200 MB".
  - Nothing found: "ไม่เจอภาพที่ตรง ลองคำอื่น". Search limit reached: "ค้นถี่ไปนิด รอสักครู่แล้วลองใหม่". The limit of 30 choices an hour:
    "เปลี่ยนภาพครบจำนวนของชั่วโมงนี้แล้ว รอสักครู่แล้วลองใหม่".
- **ซับ.** "แบบของคลิปนี้" (what the clip was made with), then:

  | Choice | subtitle config |
  |---|---|
  | ปกติ | preset `box-rounded`, effect `fade`, text `#FFFFFF`, no keyword highlight |
  | เน้นคำ | preset `stroke`, effect `karaoke`, text `#FFFFFF`, accent `#FFA02E`, no keyword highlight |
  | ไม่มีกรอบ | preset `shadow`, effect `fade`, text `#FFFFFF`, no keyword highlight |

  Font, height on the clip and card length stay as they are. Size: เล็ก 72, กลาง 86, ใหญ่ 104 (`fontSize`). A clip with another size shows "ขนาดของคลิปนี้"
  and marks none.
- **พาดหัว.** The words, and how long: "แค่ช่วงแรก" (`autoHeadlineHookDurationMs`), "ตลอดคลิป" for a clip of up to 20 seconds and "20 วินาทีแรก" for a longer one,
  "ไม่ใส่พาดหัว". Look, font and height stay as they are.
- **โลโก้.** Choose a picture, ซ้าย or ขวา (`top-left`, `top-right`), "เอาโลโก้ออก". Without the right to it: "โลโก้ใช้ได้ในแผน Pro" / "ดูแพ็กเกจ".
- **เพลง.** ไม่ใส่เพลง, เบาๆ (volume 0.06), พอดี (0.12), ดังชัด (0.25), "เปลี่ยนเพลง" with the listening list of Create. Another volume marks none. A clip
  whose voice is not a file of its own: "คลิปนี้เปลี่ยนเพลงไม่ได้".
- **ปรับจังหวะละเอียด**, computer only, closed at first: a strip of the pictures; the joint between two is dragged or moved with the arrow keys, a black
  tag shows "0:14 ถึง 0:18".
- **"ปรับแบบละเอียด"**: small link to `/video-editor?projectId=<projectId>&detail=1`, after everything is saved. Before the new look opens to
  customers Mew decides again whether the old editor is redrawn or the link goes away.
- **An AI agent changed the clip:** strip "AI แก้คลิปนี้ไว้ {n} ประโยค", tag "AI แก้" on those rows, until the next file is there (also when step 3 gave a file that holds the
  changes already) or the person changes the row. When the agent changed only the headline, music or look: "AI แก้คลิปนี้ไว้", without a number and without tags.
  "กลับไปก่อน AI แก้" asks first: "ซับ ภาพ พาดหัว และเพลงที่ AI แก้จะกลับเป็นแบบก่อนหน้า ซับกับภาพที่คุณแก้เองในคลิปนี้ก็จะหายด้วย" / "กลับไปแบบเดิม" / "ไม่กลับ".

| Extra state | What it shows |
|---|---|
| loading | frame waits, rows can be changed already when they are there: "กำลังเปิดคลิป" / "แก้ข้อความไปก่อนได้" |
| offline | sign "ยังไม่ได้บันทึก", button quiet "รอเน็ตกลับมา", line "ที่แก้ไว้อยู่ในเครื่องนี้ บันทึกได้แล้วจะเข้าไปในไฟล์" |
| pictures are being put in | rows and tools can be looked at; words typed now are kept in the browser and saved after it |
| saving refused | the other page's newer version is loaded, the restore banner offers this device's own one, as today |
| only the file is left, gone, not found | goes to `/clip/<projectId>` |

## Architecture

- **The pages are new clothes on the same machine.** `useClipSession({ projectId })` holds the wiring that stands in `EditorV2Shell.tsx` today and is used by the
  old editor and both pages. The file is made by the same `exportVideo()`, so what the old editor can do right, these pages do right.
- On a clip page the session always works on the base job plus the saved `editSnapshot`, and knows the last export job only as "latest file", **also after an export
  was sent from that page**: today the export becomes the session's job and a second press does nothing until the page is opened again. `autoExportOnReady` is off.
- **One picture of a clip**: base video, `V2CaptionOverlay`, headline, logo, stat card, music preview and the changed pictures that wait (`StagedBrollPreview`) of the editor, in one component used by both pages.
- **Rows** are a pure function of picture windows, captions and presenter stretches (`src/lib/clip-rows.ts`).
- **Pictures are saved** in the Pending Edit Draft (ADR 0073).
- Nothing of the old editor's screen is loaded on the clip pages, and nothing of the clip pages in the old look.

## Tasks

**How the work runs side by side.** Task 0 fixes the types, the props and the sample data first. After it every task builds on those types and that sample data, not on the unfinished
work of another task. Tasks 15a and 15b put the real parts together.

- Two PRs: **A** what lies under the pages (tasks 0, 1, 1b, 2, 8a, 8b; nothing visible), **B** the pages (tasks 3 to 6, 9 to 13, 15a, 15b), stacked on A.
- One Orca worktree for each task that runs, never two agents in one. Branch `mew/clip-engine` (A) starts from the latest `origin/main` and takes task 0 first; `mew/clip-pages` (B) starts from that
  commit. Tasks 1, 2 and 8a may start beside task 0, from `origin/main`. The session merges each finished task into A or B, and A into B before 15a and 15b start.
- The "Files" of a task are its own. **No two tasks that can run at the same time have a file in common.** A worker who needs a file of another task asks the session.
- `package.json` and `.github/workflows/ci.yml` are touched only by 8b (for A) and 15a (for B). Every other worker writes the lines for its check into its report.
- At most **6** agents at a time. This PC has 32 GB of memory and the owner's own programs on it: whole `tsc`, `next dev` with a browser, and builds run at most **two** at a time, behind a lock file in the private
  note folder. The session looks at the free memory before it sends another one out, and sends none under 4 GB.
- Reports go to the private note folder, not into the repo.

### 0. The contract (first)

Files: new `_v2/clip-session-types.ts`, `src/components/clip/clip-props.ts`, `src/components/clip/clip-href.ts`, `src/components/clip/clip-page.tsx` and `edit-page.tsx` (empty frames with their props),
`src/lib/asked-files.ts`, `scripts/fixtures/clip-session.ts`, `scripts/clip-browser-harness.mts`, `scripts/verify-asked-files.ts`; `src/components/create/kit.tsx` (icons only).

- [ ] Types, no logic. `ClipSession` holds: project, name, base job, own upload or not, `mediaState` with its dates; rows, captions, card colours, tail hold, picture windows with waiting edits, presenter
  stretches; look, headline, logo, music; draft revision, `AgentChanges`, save state; subtitle note, restore banner with its two choices, `expiringGrant`; rights (logo, own file, AI picture with price and
  balance, music, changing pictures on or off); `latestFile`, "then make the file", `exportNow` with the result codes of task 1b; the setters the pages need.
- [ ] Also typed: `ClipRow`, the web's window entry and `overlays` of task 8a, one history step of task 9, and the signatures of `clipRows`, `applyRowText`, `useClipFile`, and of request and answers of
  `DELETE /api/editor-projects/:id/pending-edit`.
- [ ] Props of the parts more than one task touches: player, name, rows list, file status, offer strip, picture picker, the four tools, timing strip, AI marks, save sign. `clip-page.tsx` and `edit-page.tsx`
  **receive** the parts of other tasks as props, so 4 and 10 import nothing that does not exist yet.
- [ ] Sample sessions for every state in the tables above, one of them with a changed picture that waits, with small pictures that are in the repo already. Tasks 4, 5, 6, 10, 11, 12, 13 are built and checked
  on these.
- [ ] One browser harness for the sample sessions, built like `scripts/verify-making-browser.mts`: opens one part or one page in the four sizes, checks sideways scroll, target size, contrast and focus.
  The browser checks of 4, 10, 11, 12 and 13 use it.
- [ ] Every icon the two designs need and `kit.tsx` does not have (sound, download, search, undo and so on).
- [ ] `clip-href.ts`: the address of a clip, of its edit page with `?t=`, and of the detailed editor.
- [ ] `asked-files.ts`: job id, project id, `asked | handed`, per account, dropped after 24 hours; without storage the page still works, only the memory is missing.
- [ ] A change of the contract later is a decision of the session, told to every running task that uses it.

### 1. One clip session for every page (no behaviour change)

Files: new `_v2/use-clip-session.ts`, `_v2/EditorV2Shell.tsx`, `_v2/useV2Project.ts`, new `scripts/verify-clip-session.ts`.

- [ ] First, with the code as it is, record what the editor asks the server for and what it posts when a finished clip is opened, edited and exported, through
  the existing hook harnesses: plain clip, exported clip, clip with an agent's draft, own upload, presenter. Save as a fixture.
- [ ] `useClipSession(options)` returns the project, the job, the pending draft with its reload and save, and today's `postPhaseProjectProps`. `EditorV2Shell` uses it.
- [ ] `useV2Project({ projectId })`: a given id is treated like the id in the address today (explicit, a 404 is shown, never another project). Without it: as today.
- [ ] The recorded traffic is the same after the change. `verify:editor-job-runtime`, `verify:editor-pending-draft`, `verify:web-subtitle-server-save`,
  `verify:subtitle-draft-recovery`, `verify:post-export-edit-state`, `verify:broll-apply-recovery` pass without a changed assertion.

### 1b. A session for the clip pages: press again and again

Files: `_v2/use-clip-session.ts`, `_v2/usePostPhaseEditor.ts`, `_v2/useV2Job.ts`, `_v2/useV2Project.ts`, `src/lib/broll-apply-recovery.ts`, `scripts/verify-clip-session.ts`.

All of it only with the option `forClip: true`, which nobody uses yet. The recording of task 1 stays the same.

- [ ] Resolves base job plus `editSnapshot` for an exported project, gives `latestFile { jobId, videoId, videoUrl, tiktokSoundVideoUrl, state, errorCode, message, expiresAt } | null`, and turns
  `autoExportOnReady` off.
- [ ] The base job stays the job of the session when an export is sent; the export is followed as `latestFile` only, and the remembered job of the project in the browser stays the base job.
  Export state goes back to `idle` once the server has accepted it (today it stays on `saving`, and every later press returns without a word).
- [ ] `exportNow({ picturesConfirmed: true })` never opens the old dialog about waiting pictures and shows no toast. It returns `{ ok: true, jobId, reused }` or `{ ok: false, code, message, rowIndex? }`
  with a code for: empty row, 429 `too_many_jobs`, 403, 409 `stale_revision`, picture render failed, picture render stopped, no net, anything else.
- [ ] After a lost answer, a 5xx or a 429, `submitExport` keeps the attempt and today sends its **old** body again, so a headline, logo or music changed in between is missing from the file. Under
  `forClip` the old attempt is sent again only when the new body is the same apart from its key; otherwise it is a new attempt with a new key.
- [ ] A picture render that was recovered after a reload can be followed by the export: one callback, called once, only when "then make the file" is on. That mark
  stands beside the sent picture change in the browser's journal (`usePostPhaseEditor` writes and clears it); the session offers a setter, and it is dropped when the person changes something or stops it.
- [ ] After an own export has ended, **or was answered `reused`** (task 2 clears the draft then), the pending revision is read again before the next save or press. When a press still gets `stale_revision` and only the own export moved the
  revision (no draft, or the draft holds what this page saved), it goes out once more with the new one. Anything else is "changed elsewhere".
- [ ] Under `forClip` the request carries `reuseUnchanged: true` (task 2), and the result says `reused`.
- [ ] Tests without a remount between the steps: export, change a word, export again; export, press again while it runs; export twice where the first failed; an own export that ends just before
  the second press; an agent that writes in between; an empty row; 429, change the headline, press again: the new headline is in the request; a recovered picture render with and without "then make the file"; a reused file, change a word, press again.

### 2. The same file is not made twice (high risk)

Files: new `src/lib/export-reuse.ts`, `src/lib/editor-export-enqueue.ts`, `src/app/api/videos/jobs/route.ts`, new `scripts/verify-export-reuse.ts`.

- [ ] `POST /api/videos/jobs` with `mode: "export"` takes an optional `reuseUnchanged: true`. Any other value, or none: as today, byte for byte. Only the clip
  pages send it (task 1b).
- [ ] With it, look for the newest usable export **of this content** in the same project and from the same source job (not only the newest export: A, then B, then A again finds A). Content is: base video, final subtitle config after the
  server's own changes to it, card texts and times, headline, logo and the account's right to it, audio mix, tail hold, sound effects, transition, and anything the
  server adds by plan. Same, and the file still exists: answer with that job, `reused: true`, status 200. No new job, video row, count or notice.
- [ ] When a file is reused and the request named a draft revision that was confirmed, the draft is cleared at that revision as after a finished export (`clearPendingEditDraftIfRevision`), so the AI marks do not
  come back at the next opening.
- [ ] The place in `enqueueEditorExport`: **after** the source, media, music, headline and revision checks, **before** the limit of three jobs. A person with three jobs running still gets
  the file that is there; a draft that waits is still refused first. (The length limit of a plan is checked later, in the worker, and is not part of this.)
- [ ] The logo is compared by the content of the picture plus position, size and opacity. Its file name is new for every export (`createDurableExportWithStagedLogo`) and says nothing.
- [ ] The answer carries the idempotency key and fingerprint **of this request**, not those of the older job: the page checks both (`responseMatchesAttempt`) and would refuse the answer otherwise.
- [ ] Any difference, a missing field, an unreadable older job, a file that is gone or expires within an hour: a normal export. Never the other way round.
- [ ] A waiting or running export of the same content: answer with that one instead of a second.
- [ ] With `reuseUnchanged: true` the export also refuses with `stale_revision` when the draft holds picture changes that the page has not loaded (`windowEdits` not empty and no `expectedPendingRevision`): today
  `otherSubtitlesSaved` looks at subtitles only. Without that field, so for the old look and for agents: as today.
- [ ] Two presses at the same time make one export. With `reuseUnchanged` the job is stored under a key the server makes: source job, hash of the compared content, and a number. The number
  is how many earlier jobs of that content the rules above refuse (failed, canceled, file gone, expires within the hour, unreadable), so a new try always gets a free key. The database's own
  unique key (`[userId, idempotencyKey]`) decides who is first. The one that loses is answered with that job **inside** `enqueueEditorExport`: the route's own P2002 answer looks for the key of the
  request and would say 409.
- [ ] Tests on a throwaway database: same content twice; the same logo twice, and another picture under the same name; one changed letter; other music; logo right lost since; file deleted;
  base rendered again; another person's job id; two at once; same content after a failed job, and after a file that expires within the hour; A, B, A; same content with three jobs running; a reused file with a waiting draft; the key and fingerprint in a reused answer;
  with an agent's draft waiting, the revision check of today still answers first; a request without the field is stored under its own key as today.

### 3. Addresses, gate and links

Files: new `src/app/(dashboard)/clip/[projectId]/page.tsx`, `src/app/(dashboard)/clip/[projectId]/edit/page.tsx`, `src/components/clip/clip-gate.tsx`; `src/lib/studio-look.ts`, `src/components/layout/dashboard-layout.tsx`,
`poster/poster-menu.ts`, `video-editor/page.tsx`, `making/making-page.tsx`, `making/making-gate.tsx`, `videos/page.tsx`, `brands/_components/BrandLibraryClient.tsx`,
`docs/ops/studio-new-look.md`, `scripts/verify-studio-look.ts`, `scripts/verify-studio-look-browser.mts` (also the lines about the slip's address, for task 6), `scripts/verify-making-browser.mts`.

- [ ] The table of addresses above, in both looks. `isRedrawnPage` and the pattern in `LOOK_BEFORE_PAINT_SCRIPT` both get `/clip/`; the finished page stands on red, the
  edit page on cream, menu "คลิปของฉัน" marked.
- [ ] Gate in `video-editor/page.tsx`. Old look: the editor is mounted in the same commit as today, no wait, no extra request. New look: a person who is led on
  never sees the old editor, and it writes nothing. A project that cannot be read, or a slow answer (over 3 seconds): the editor.
- [ ] Links in the new look: the waiting page opens `/clip/<projectId>` (the slip: task 6); cards in "คลิปของฉัน" with a project and a finished clip too. In the old look every link stays.
- [ ] In the new look `detail=1` opens the editor as it is. The two routes show the frames of task 0; B is merged only as a whole.
- [ ] `opened-clips` is told, so the slip for this clip goes away.

### 4. The finished-clip page

Files: `src/components/clip/clip-page.tsx`, `src/lib/create-page.server.ts`, `src/lib/create-page.ts`, `src/components/create/create-page.tsx`, `scripts/verify-create-page.ts`, new `clip-player.tsx`, `clip-rows-list.tsx`, `clip-name.tsx`, `clip.css`, `confetti.tsx`, `clip-poses.js` with `clip-poses.d.ts` (the poses of the shopkeeper for done, failed and thumb up),
new `scripts/verify-clip-browser.mts`.

- [ ] `clip-page.tsx` takes a `ClipSession`: the clip playing with its overlays, a changed picture that waits (as `StagedBrollPreview` of the editor shows it), rows, name, and every state of the page, on the sample sessions. `clip-player.tsx` and `clip-name.tsx` are used by the edit page too.
- [ ] `/dashboard?from=<projectId>` works for every own clip, not only for those Create made (`readResume`): script of the project, else the words of the clip joined; the tile only when it is known,
  else the page's usual first one. It hands over no project id for a finished clip, and a test shows that the finished project is not written to and a new one is made. No words at all:
  the page opens empty. The state "กลับไปแก้สคริปต์" of the waiting page works as today.
- [ ] Port `done.html` for computer and phone: sizes, frame, three rows, play and sound, name, buttons, movement. Reduced motion: still.
- [ ] Every state of "The finished-clip page" with exactly the words above. Name: `PATCH` title, at most 80 letters, empty goes back to the old one; the name of the file follows it.
- [ ] No picture or script of the page is loaded in the old look. The page has one main button in every state that has one.
- [ ] Browser checks at 1440x900, 1366x768, 390x844, 390x664: main button on the first screen without scrolling, no sideways scroll, targets of 44 px, contrast, keyboard, words of every state.

### 5. One press gives the file

Files: new `src/components/clip/use-clip-file.ts`, `clip-file-status.tsx`, `share-clip.ts`;
`src/lib/clip-download-telemetry.ts`, `scripts/clip-download-funnel.sql`, `docs/ops/clip-download-metric.md`, `scripts/verify-clip-download-count.ts`, new `scripts/verify-clip-file.ts`.

- [ ] The five steps and all states of the first table, on `exportNow` and `latestFile` of task 1b. A failed job with code `duration_exceeded` shows "not in the plan". One press, one file, also after a double press, a reload while it is being made, and the net dropping between press and answer.
- [ ] Sets "then make the file" through the session (1b keeps it). After a press it calls `clipStarted()` of `use-active-clips.ts`, so the list is asked for the file too.
- [ ] Download count: surfaces `finished_desktop`, `finished_mobile`, `edit_desktop`, `edit_mobile`; kinds `clip`, `tiktok_sound`, new `share`. Written when the file is handed over,
  not at the press, because a press may end in "failed". The document and the query say so and still count the old surfaces.
- [ ] Share as described. Tests with a browser that can, one that cannot, and a file that does not load.
- [ ] "ตั้งเวลาโพสต์" and "ไฟล์สำหรับใส่เสียงใน TikTok" call the same helpers as the editor. What the editor does on a click stands inline in `PostPhase.tsx`; it is written
  anew here, and that file is not touched.

### 6. Slip for files, and the offer strip

Files: `src/lib/active-clips.ts`, `src/app/api/videos/jobs/active/route.ts`, `src/lib/use-active-clips.ts`, `poster/clip-slip.tsx`, `poster/poster-header.tsx` (hides the slip on the clip's own page), new `src/components/clip/offer-strip.tsx`, `scripts/verify-active-clips.ts`,
new `scripts/verify-clip-slip-browser.mts`.

- [ ] The answer gets `files: { jobId, projectId, title, state: "making" | "ready" | "failed", at }[]` of the last day for the signed-in person. `making`, `ready` and `failed` for clips stay
  exactly as they are. No output address in it.
- [ ] Slip as described, and the present slip "ดูคลิป" opens `/clip/<projectId>`; a clip that is ready goes before a file. The list is asked for only while something runs, as today, and a file being made counts as running.
- [ ] Strip as described, with `paywall_shown` and `paywall_dismissed` and its own surface name. The clip pages never emit the event that arms the pop-up.
- [ ] Tests: an internal account, a payer, a trial with seats left, a trial without, a person who said "not now" 10 days ago, no answer from the server.

### 8a. Picture changes are saved: the server (high risk)

Files: `src/lib/mcp/pending-edit-draft.ts`, `src/lib/web-subtitle-draft.server.ts`, new `src/app/api/editor-projects/[id]/pending-edit/route.ts` (`DELETE`), `src/app/api/editor-projects/[id]/subtitle-draft/route.ts`, `src/lib/pending-broll-media*.ts`, `src/lib/broll-rerender.ts` (shared check only),
`src/lib/media-reference-graph.ts`, new `scripts/verify-web-picture-save.ts`; ADR 0064 (note), `CONTEXT.md` ("Pending Edit Draft").

- [ ] The body may carry `windows: { index: number; edit: WindowEdit | null }[]`, `null` = back to the clip's own picture. Without the field: as today. Merged by index into the stored list. Entries
  the web did not send stay, also those with an `importId`.
- [ ] The kinds of entry the web may send, and what each needs to come back whole through `pendingEditForWebResolved` and through an agent's `export_video`. Today a stock or upload entry without an
  `importId` comes back as `original_unavailable` from `resolvePendingWindowMedia`, and `start`/`end` are dropped.

  | Kind | Must hold | Checked on the server |
  |---|---|---|
  | stock | `src`, `keyword`, `clipDuration` | `src` is a file this person's own select made |
  | own file | `src`, `clipDuration`, `stillImage` | `src` is this person's own upload |
  | AI picture | `imageJobId`, `src` | the job is this person's and done |
  | motion scene | as today | as today |
  | first picture (`original`) | nothing more | taken from the server's own record of the clip, never from the request |
  | no new picture | at least one of the fields below | |

  `start`, `end`, `enabled`, `fit` and `transition` may stand beside **every** kind: there is one entry per window, and a row can have a new picture and a moved joint. Joints of neighbours must fit together
  (`validateWindowEdits` and the merge check of the rerender route; `validateWindowEdits` does not know `original` today).
- [ ] `original` means the picture of the clip's **first** `create` job. For a web draft the stored root is only the present base (`saveWebSubtitleDraft`), which after a swap and a download is the clip with the
  swapped picture. So the first job is found by following `sourceJobId` back. An agent's chain keeps its root. Test: swap, download, "ภาพเดิม" gives the first picture.
- [ ] The merged list is checked before anything is written. Refused whole, never half. One test per kind through both ways out, and one for picture plus joint.
- [ ] `webOnly` may go together with picture changes, in parse, save, load, seed, clear and rebase. A draft of the creator that is opened by an agent keeps the pictures, and the agent's export
  applies them. The project's headline, logo and music still apply.
- [ ] **Headline, logo and music over an agent's draft.** They are saved with the project, but a draft that is not `webOnly` carries its own, shows them when the page is opened again, and writes them over the
  project's at the agent's export (`clearPendingEditDraftIfRevision`). So the body may carry `overlays: { headlineHook?, logoOverlay?, backgroundMusic? }`; the server puts the fields that are there into a
  draft that is not `webOnly`, in the same write and revision, and ignores them for a `webOnly` draft or none. The page sends a field when the person changed it; taking something away is sent as `null`. (An agent's logo is burned from the draft but not
  shown on the web today; the page shows the logo that will be in the file.) Tests: agent sets a headline, the person
  changes it, page closed and opened: the person's; then an agent's export: the person's, in the file and in the project. The same for music and logo.
- [ ] `agentChanges { windows: number[]; text: { startMs, endMs }[]; other: ("headline" | "music" | "look")[] }`, kept by one pure function that both writers go through: an agent's change adds, a change of the
  same row or field by the web removes. Older drafts without it: worked out from the difference to what a fresh draft of this project would hold (`seedPendingEditDraft`: last export, else the clip as
  made), not to `originalCaptions`, which would call the person's own exported edits an agent's. Not in any MCP answer.
- [ ] The shortcut "nothing to write" of `saveWebSubtitleDraft` looks at windows and overlays too, not at subtitles only.
- [ ] The files named in `pendingEditJson` are protected from the clean-up as long as the draft is there.
- [ ] `EDITOR_PICTURE_SERVER_SAVE=0` refuses the field with `disabled`.
- [ ] `DELETE /api/editor-projects/:id/pending-edit` goes back to before the agent. Owner only; it takes the revision the page knows; 409 when something newer is there; refused while a render runs.
- [ ] `discardPendingEditDraft` gets two options that its present caller does not use: `expectedRevision` (one try, no retry on a newer one) and `leaveNoDraft` (the stored draft becomes null, revision
  plus one). As it is today it takes the newest revision whatever it is, and stores a full draft without `webOnly`, which the page would show as an agent's changes again. The MCP call `discard_edits`
  answers and stores as today. Tests: after going back the page shows no strip and no tags, also after opening it again; headline and music are the project's; an agent's write between question and press: 409,
  nothing lost.
- [ ] Tests on a throwaway database: web only; web over an agent's draft with an import that is still running; agent after web; two devices; a save during a render; apply, then what is left; a foreign
  `src`; joints that do not fit; discard; the switch; the size limit. `verify:mcp-edit-draft`, `verify:mcp-edit-tools`, `verify:mcp-chain-export`, `verify:web-subtitle-server-save`,
  the checks of the media graph (`scripts/verify-hero-153-media-graph-depth.ts`, `scripts/verify-media-r2-orphan-gc.ts`), `verify:broll-rerender` pass without a changed assertion.

### 8b. Picture changes are saved: the page's hooks (high risk)

Files: `_v2/use-clip-session.ts`, `_v2/pending-edit-view.ts`, `_v2/usePendingEditDraft.ts`, `_v2/subtitle-save-queue.ts`, `_v2/subtitle-draft-storage.ts`, `_v2/usePostPhaseEditor.ts`, `scripts/verify-clip-session.ts`,
`package.json`, `.github/workflows/ci.yml`.

- [ ] `useClipSession` gets the option `savePictures`, off by default; 15b turns it on. Without it the editor sends what it sends today and only shows picture changes that are already in a draft as waiting changes.
- [ ] The hooks send picture changes and `overlays` with the same queue and revision, hold what was saved, and no longer throw them away when the draft is loaded again. The browser's own copy holds them too, for
  the time without a net or while a render runs.
- [ ] After `disabled`, or after any other refusal of the pictures, the page sends the words once more **without** `windows`, so words are never held back by a picture. The sign stays "ยังไม่ได้บันทึก" and the
  pictures stay in the browser.
- [ ] The warning when leaving the page counts only what the server does not have.
- [ ] Every new check of tasks 0, 1, 1b, 2, 8a and 8b is in `package.json` and in CI.
- [ ] Tests: close and open again; two devices; no net; a refusal; a save during a render; an agent that writes in between; the recording of task 1 is unchanged without the option.

### 9. The rows, changing a row, and one "ย้อนกลับ"

Files: new `src/lib/clip-rows.ts`, `src/lib/clip-row-edit.ts`, `src/components/clip/use-clip-history.ts`, `scripts/verify-clip-rows.ts`, `scripts/verify-clip-row-edit.ts`.

- [ ] `clipRows({ windows, captions, durationMs, presenterSpans })` as described in `CONTEXT.md` ("Clip Row"). Tests: words over a border, a window without words (its row
  shows "ไม่มีคำพูด"), no windows at all, presenter at both ends, one very long clip, empty captions.
- [ ] `applyRowText({ rows, captions, overrides, rowIndex, text })` gives new captions and card colours: unchanged words keep card and time, a changed stretch goes into the cards it touches, a card that
  becomes empty joins its neighbour, no card overlaps or leaves the row's time. The words of the other rows never change.
- [ ] Tests, Thai and mixed: one letter, a word in the middle, everything new, much longer, much shorter, emptied (stays an empty row, see "an empty row"), a line break, numbers and English names, pasted
  text with odd spaces, a row that shares a card with the next one. 1,000 random edits: other rows equal, times in order.
- [ ] History of this visit: words, pictures, joints, subtitle tool, headline, logo, music. One press, one step back; typing in one row counts as one step until another row or tool is touched. A step back is saved like
  any change. It never undoes what an AI agent did, and it stops at pictures that a download has already put into the clip (test: swap, download, change a word,
  two presses: only the word goes back).

### 10. The edit page

Files: `src/components/clip/edit-page.tsx`, new `edit-row.tsx`, `edit-save-sign.tsx`, `edit.css`, `scripts/verify-clip-edit-browser.mts`.

- [ ] Port `edit.html` for computer and phone with its rows, open row, tools bar, the places for picker, tools, timing strip and AI marks (tasks 11 to 13), name, sign, "ย้อนกลับ", download (task 5), "ปรับแบบละเอียด". `?t=` opens at that row.
- [ ] Player, name, file status, picker, tools, strip and marks belong to other tasks. Until 15b they are plain stand-ins with the props of task 0, in this task's own test file and not in `src/`.
- [ ] Words can be changed and are in the clip at once. Save sign, offline, loading, refused save, pictures being put in, as in the tables. Leaving with something unsaved: the browser copy is there on return.
- [ ] Phone: typing keeps clip and open row in view above the keyboard; "อีก {n} ประโยค"; black "เสร็จแล้ว" while a tool or the picker is open; back arrow to "คลิปของฉัน".
- [ ] A clip of 10 minutes (about 150 rows) opens and scrolls without a stall: no input waits longer than 200 ms on this PC at 4 times slower processor.
- [ ] Browser checks as in task 4, for every state, on the sample sessions.

### 11. เปลี่ยนภาพ

Files: new `src/components/clip/picture-picker.tsx`, `use-row-picture.ts`, `ai-picture-question.tsx`, `scripts/verify-clip-picture-browser.mts`.

- [ ] As described above, on the routes that exist (`broll-window/search`, `select`, `upload`, `generate`). The first search starts when the picker opens, not before.
- [ ] A chosen picture is given to the page at once (`onChange` of the contract); showing and saving it is 15b.
- [ ] AI picture: nothing is asked of the server before the question is answered. A double press, a reload or a lost answer never pays twice: the same attempt id goes again. It is kept in the
  browser per project and row from before the request until an answer is there. Failed: no credit used, and the page says so only when the server does.
- [ ] Refusals in the words above. No route, limit or price is changed.

### 12. The four tools

Files: new `src/components/clip/tools/{subtitle,headline,logo,music}-tool.tsx`, `scripts/verify-clip-tools-browser.mts`, `src/components/create/music-list.tsx`; `src/components/create/more-sheet.tsx`.

- [ ] As described above; each tool shows its present setting on its button. A setting that is none of the choices is shown as it is and stays until the person picks another.
- [ ] The listening list stands inside `MoreSheet` today. It moves to `music-list.tsx` and is used by both; `useMusic` stays exported from `more-sheet.tsx`, and Create behaves as before (`verify:create-browser`).
- [ ] A changed setting is given to the page at once (`onChange` of the contract).
- [ ] `verify:subtitle-preview-parity` covers the three looks in three sizes: page and file show the same.

### 13. Timing strip and AI marks

Files: new `src/components/clip/timing-strip.tsx`, `ai-changes.tsx`, `scripts/verify-clip-timing-browser.mts`.

- [ ] Strip as described, with `moveBrollBoundary` of the editor. Arrow keys work and are announced.
- [ ] Marks and strip from `agentChanges`; "กลับไปก่อน AI แก้" asks first and then calls the route of task 8a.

### 15a. Put together: the finished-clip page

Files: `src/app/(dashboard)/clip/[projectId]/page.tsx`, `src/components/clip/clip-page.tsx`, `use-clip-file.ts`, new `scripts/verify-clip-flow.mts`, `package.json`, `.github/workflows/ci.yml`.

- [ ] The page on `useClipSession({ projectId, forClip: true })`, `clipRows`, the file hook, the strip and the slip. Every state again, now with the real hooks and a throwaway database.
- [ ] Without a remount: download, change the name, download again; download twice; an AI agent changes the clip between two presses. Reload while the pictures are put in: the file comes without a press.
- [ ] Nothing of the old editor's screen is loaded on the clip pages (checked in the built page, as for the waiting page).
- [ ] Every new check of tasks 3 to 15a is in `package.json` and in CI (those of A: task 8b). The session has 15b's lines added when 15b is merged.

### 15b. Put together: the edit page

Files: `src/app/(dashboard)/clip/[projectId]/edit/page.tsx`, `src/components/clip/edit-page.tsx`, `clip-gate.tsx`, `_v2/EditorV2Shell.tsx`, `video-editor/page.tsx`, new `scripts/verify-clip-edit-flow.mts`.

- [ ] The page on the real session with rows, picker, tools, timing strip, AI marks, one history, one save sign, the download and the offer strip.
- [ ] `savePictures` on for this page, and for the old editor when it was opened in the new look with `detail=1`: else a picture swapped there would be lost on the way back. Never in the old look.
- [ ] An agent's waiting changes open here (`/video-editor?projectId=` in the new look).
- [ ] Every kind of change: seen in the clip at once, saved, still there after opening it in a second browser, undone by "ย้อนกลับ". Download with changed pictures goes through step 2 of the press, and
  what the export is told equals what is on screen.
- [ ] The old look: the recording of task 1 is unchanged.

After 15a and 15b the work is looked at **together**: whole-branch review and security review over A and over B, side by side, and the session model compares screenshots of both pages with the designs. Then
the PRs go to Mew.

### 14. Real clips (session model)

After Mew has merged and deployed, once for everything. Limit: ฿50 and 40 credits. Note the balance before and after.

- [ ] Finished-clip page, on the team account in the real browser: one press on a clip without a file; again without a change (no new row in the Gallery); a clip exported before; a clip with a presenter; an
  uploaded clip; a clip made by an AI agent; a clip that is gone; close the page while the file is made and take the slip. Use clips that are there already.
- [ ] Edit page: change words, one stock picture, one own file, one AI picture, a joint, all four tools; close the page; open it on another device: all of it is there. Download; compare the file with the page at
  each changed place: words, pictures, headline, logo, music. The same shorter with a clip with a presenter, an uploaded clip and a clip an AI agent changed.
- [ ] Mew, once on a real phone: download, "แชร์หรือเก็บลงรูปภาพ", change one row, download again.
- [ ] The strip on the named test account. An ordinary account on the old look sees no change.

## Global Constraints

- Live site with paying customers. An account on the old look must see and get exactly what it gets today: same pages, same requests, same refusals.
- Do not touch: rendering, the worker, credit prices, plan prices and offers, names, inputs and answers of MCP tools, admin.
- `STUDIO_NEW_LOOK` keeps `team` as its only value. No value for customers before 2 January 2027.
- No database change.
- Credits are never spent without the question in this plan, each time.
- Never show a percentage that the server did not report, and never say that a file is in the device.
- Nothing on the page may look pressable without doing something.
- No promotion before the file was handed over.
- Thai words exactly as written here. Sentences without dashes. Use the words of the page, never "export", "render", "B-roll" or "preview".
- Colours: `--pk-red #ff3d1f` (never text on cream), `--pk-red-deep #d92c10`, `--pk-action #00d5c8` (one main button per screen), `--pk-ink #0b0b0b`, `--pk-paper #fff8ee`. Heading Mitr 700, reading Anuphan.
  No violet inside `.pk`. Text at least 16 px, contrast at least 4.5:1, targets at least 44 px.
- The repository is public: no customer data, account ids, job ids, keys or names in code, tests, plans or PR text.
- Existing checks keep every assertion they have; tasks only add to them. The one exception: assertions that name the new look's old address of a finished clip (`/video-editor?projectId=`) follow the table of addresses. A new import in the editor job routes can break CI's editor harnesses while `tsc` stays green: run
  `verify:editor-job-runtime` after every such change.
- CI runs Node 22; the Windows PC has Node 24.

## Assurance and Budget

- Profile: high-assurance
- Risk: high, because tasks 2, 8a and 8b decide what ends up in a customer's file and can lose edits, task 11 spends credits, task 8a also deletes edits
- Automatic fix rounds per task: 5
- Maximum subagent runs: 60
- Concurrency: as many as the table allows, at most 6 agents at a time (see "How the work runs side by side"); never two tasks that share a file
- Reviews: at the end and together, as Mew asked. The one exception are tasks 2 and 8a, where a mistake ends up in a customer's file or loses edits: each gets its review when it is finished, **beside** the other work. Nothing waits for
  it but the merge into `main`
- Usage checkpoints: before execute, after each frontier wave, before final gate
- Money: at most ฿50 and 40 credits, task 14 only

## Execution Directive

| # | Task | Agent | Mode | Blocked by | Review gates |
|---|------|-------|------|-----------|--------------|
| 0 | The contract | mew-worker-heavy | subagent | — | build+test, session model reads it |
| 1 | One clip session | mew-worker-heavy | subagent | — | build+test |
| 1b | Press again and again | mew-worker-heavy | subagent | 0, 1 | build+test |
| 2 | Same file not made twice | mew-worker-heavy | subagent | — | build+test, code review and security review beside the other work |
| 3 | Addresses, gate, links | mew-worker | subagent | 0 | build+test |
| 4 | Finished-clip page | mew-worker-heavy | subagent | 0 | build+test |
| 5 | One press gives the file | mew-worker-heavy | subagent | 0 | build+test |
| 6 | Slip for files, offer strip | mew-worker | subagent | 0 | build+test |
| 8a | Picture changes: the server | mew-worker-heavy | subagent | — | build+test, code review and security review beside the other work |
| 8b | Picture changes: the hooks | mew-worker-heavy | subagent | 1b, 2, 8a | build+test |
| 9 | Rows, changing a row, one undo | mew-worker-heavy | subagent | 0 | build+test |
| 10 | The edit page | mew-worker-heavy | subagent | 0 | build+test |
| 11 | เปลี่ยนภาพ | mew-worker-heavy | subagent | 0 | build+test |
| 12 | The four tools | mew-worker | subagent | 0 | build+test |
| 13 | Timing strip, AI marks | mew-worker | subagent | 0 | build+test |
| 15a | Put together: finished-clip page | mew-worker-heavy | subagent | 1b, 2, 3, 4, 5, 6, 8b, 9 | build+test |
| 15b | Put together: edit page | mew-worker-heavy | subagent | 2, 3, 4, 5, 6, 8b, 9, 10, 11, 12, 13 | build+test, then the reviews over A and B together |
| 14 | Real clips | (session model) | inline | 15a, 15b, and Mew's deploy | Mew sees the result |

Order when there are more tasks than places: 0, 1, 2, 8a first; then 1b, 4, 10, 5, 9, 11; then 3, 6, 12, 13, 8b; 15a and 15b side by side at the end.

## Acceptance Criteria

- [ ] One press on "ดาวน์โหลดคลิป" gives the file on a computer and on a real phone, for a clip that had no file yet.
- [ ] A second press without a change gives the same file at once and adds nothing to the Gallery. A press after another change gives the new file, without opening the page again.
- [ ] Words, pictures, joints, subtitle look and size, headline, logo and music changed on the edit page are in the file exactly as on screen.
- [ ] Close the edit page and open it on another device: every change is there, also pictures.
- [ ] Without a net nothing typed is lost, and the page never says "บันทึกแล้ว" for something the server does not have.
- [ ] Clips with a presenter, uploaded clips, clips made by an AI agent and clips exported before open on the new pages and can be downloaded.
- [ ] Rows an AI agent changed carry "AI แก้", and one button goes back to before it. A headline, logo or music the person set afterwards is never replaced by the agent's.
- [ ] Leave while the file is made: the slip "ไฟล์พร้อมแล้ว ดาวน์โหลด" comes and leads to the file.
- [ ] An AI picture is never made without the question, and a double press or reload never pays twice.
- [ ] A clip whose files are gone, or that is not found, has a page that says what can be done.
- [ ] The offer appears only after the file was handed over, to the same people as today, with the real number of seats, and closing it lasts 30 days.
- [ ] The main button is in view without scrolling at 1440x900, 1366x768, 390x844 and 390x664 in every state that has one.
- [ ] An account on the old look: editor, Gallery, export and the jobs route behave as before. Existing checks keep every assertion.
- [ ] An AI agent's edit tools and export answer as before, and an agent that opens a clip a person edited keeps that person's pictures.

## Out of scope

- "คลิปของฉัน" in the new look: step 5. Only its links change here.
- The campaign set and Pricing: step 6. The strip here is one plain strip.
- Redrawing the detailed tools of the old editor (fonts, colours per card, presenter, transitions, sound effects, zoom, tail hold): reached through "ปรับแบบละเอียด". Mew decides before customers get the new look.
- Making the file on the server after changed pictures when the page was closed: the browser that asked goes on when it is opened again. A server chain for the web is its own piece of work.
- New spoken words inside a finished clip: a new clip from Create.
- Still pictures from stock, and buying credits in place.
- E-mail or a phone notice when a file is ready: Mew chose none.
- Phones held sideways, and the browsers inside LINE and Facebook, where a download depends on that app.
- Opening the new look to customers: section 9 of the redesign plan, not before 2 January 2027.

## Small choices made while planning (accepted by Mew, 2026-12-24)

1. After a download the page says "เริ่มดาวน์โหลดแล้ว", not that the file is in the device: a page cannot know that.
2. A headline stays at most 20 seconds, so a longer clip gets "20 วินาทีแรก" where the design says "ตลอดคลิป".
3. A small link "ตั้งเวลาโพสต์" (Hero AI) stands under the download. It is in the editor today and not in the approved design.
4. A clip whose files are gone: "ทำคลิปนี้ใหม่" with its script; an uploaded clip: "อัปโหลดอีกครั้ง".
5. "กลับไปก่อน AI แก้" also removes the words and pictures the person changed since the last download, and says so first.
6. Changed pictures: the page has to stay open a few minutes, else the file is made when the same browser opens it again.

## Status

Pre-flight critic: 2026-12-24, two rounds (23 findings, then 7), all written into the tasks above. The split for work side by side was made after that, at Mew's word, and checked once more (its findings are in the tasks).
interviewed 2026-12-24 | approved: 2026-12-24 | executed: 2026-12-25 (#809, #810) | delivered: 2026-12-25 to the accounts of the team

Built on 2026-12-25: tasks 0 to 13, 15a and 15b, in two pull requests (#809 and #810), each read by a code review and a security review. The boxes above stay open until task 14 (real clips on the live site, a real phone, one real AI picture), which needs the deploy.

Live since 2026-12-25. What the test on the live site found is repaired in a pull request of its own.
