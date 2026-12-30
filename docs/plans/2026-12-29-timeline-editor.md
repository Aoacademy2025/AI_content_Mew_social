# The detailed editor in the new look: clip, tools and a black timeline

Goal: the Post phase of `/video-editor` (a clip that is made and can be edited) gets the layout Mew approved on 2026-12-29, on computers and phones, and
**no tool of today's editor is lost**. Step 1 (script), step 2 (elements), the waiting screen and the expired and failed screens stay as they are.
Words used here are defined in `CONTEXT.md`. Decisions that bind this plan: ADR 0056, 0064, 0066 (`0066-one-edit-model-two-front-ends.md`), 0073. ADR 0074 is written in task 10.

**Two rounds, one plan** (Mew, 2026-12-29):

- **Round 1, PR A** `mew/video-editor-timeline`: the whole page, with everything the system can do today. A control the system cannot carry out yet is **not shown**.
- **Round 2, PR B** `mew/video-editor-timeline-2`, stacked on A: the missing server parts, then their controls.

Decided by Mew on 2026-12-29:

1. Two rounds as above.
2. Tools the design does not draw go under a button **"ปรับเพิ่ม"** at the end of the tab they belong to, closed at first. The tabs themselves look as approved.
3. The team gets the page first, through a switch of its own. Opening it to everyone is a later word from Mew.
4. After an export the person **stays in the editor**. The export box changes; there is no other page.
5. Tests may cost at most **฿50 and 20 credits** in total. No new HeyGen presenter is generated.
6. The work is spread over Claude Opus 5.6, Astra 6.3 (`gpt-6.3-astra`) and Neon 4 (`gemini-4-neon`) on several of Mew's machines, so that no single computer holds it up. Claude leads.

Defaults this plan sets, shown to Mew with the plan:

- **Widths.** From 1024 px: the computer layout. 1024 to 1279 px: the same, with the caption list behind a button, because the approved design runs out of the screen
  there (measured at 1024 and 1180). Below 1024 px: the phone layout, at most 700 px wide and centred. Today's border is 1024 too.
- **The presenter cannot be moved or cut in time, in either round.** Its place in time is made by a paid HeyGen job. Hiding it, showing it, and changing its corner and size stay.
- **Pictures keep the present lower limit of 1.0 s** (`MIN_BROLL_TIMELINE_WINDOW_MS`); the design used 0.5 s.

## Global Constraints

- The approved design is a folder outside this repo. The execute session is told where it is and gives each worker the path. It is **read only**. Nothing of that folder's
  path, notes or pictures goes into the repo, a commit message or a PR: the repo is public.
- When this plan and the design disagree about a word, a rule or whether a control exists, this plan wins. About position, size, shape, colour and movement the design wins.
- Every tool in "Tool inventory" works in the new editor, on computer and phone, before PR A is called done.
- The old editor (`PostPhase.tsx`, `PostPhaseMobile.tsx`, `TimelinePanel.tsx`) keeps working, unchanged, for everyone the switch leaves out.
- One logic. The new page stands on `useClipSession({ projectId, forClip: true, savePictures: true, detailed: true })`, the session of the clip edit page (see "The session"). It never calls an export, re-render or save route by itself.
- Subtitle timing: no new transcribe call, no gate (ADR 0056). `alignNarrationOnce` is not touched.
- Every capability that changes the output is in the shared server edit model and reachable from web **and** MCP (ADR 0066).
- Free stays free: picture changes and exports use no minutes. An AI picture costs `HERO_AI_IMAGE_CREDITS`, read from the server's price, and is asked about before every charge.
- Colours: paper `#fff8ee`, shade `#f6ead9`, ink `#0b0b0b`, red `#ff3d1f` (deep `#d92c10`), turquoise `#00d5c8`, quiet `#6b645a`. Text Anuphan; Kanit 800 only on the main button; Mitr 700 only in large titles.
- Letters at least 16 px, ruler and row names at least 14 px. Press targets at least 44 px on phones, 40 px on computers. Corners 0 to 6 px, hard shadows, one main button on a screen.
- UI words: short Thai, no emoji, no ครับ/ค่ะ, no explaining sentences. "HERO AI Creator Studio" in full. "ชุดสไตล์" or "สไตล์คลิป", never preset, theme or template. Minutes and credits are never mixed.
- No sideways scroll at the seven widths 1440, 1280, 1180, 1024, 768, 390 and 360 px. Everything can be reached and used with a keyboard; dragging always has a key or a button that does the same.
- Read the guides in `node_modules/next/dist/docs/` before writing Next code. No new package.
- No merge, no deploy, no SSH, no change of a server `.env` without Mew's word in the chat.
- Never in the repo: e-mail addresses, account ids, names of customers.

## What exists today (checked in the code at `16062b26`)

`_v2` = `src/app/(dashboard)/video-editor/_v2`.

- `EditorV2Shell.tsx` mounts `PostPhaseMobile` below 1024 px (`useIsMobile`) and `PostPhase` above, with the same props. The shell also draws the top bar (steps, minutes, account, project menu).
- `usePostPhaseEditor.ts` holds the logic and draws nothing: captions, look, headline, logo, music, picture windows, export. `use-clip-session.ts` puts it together with project and draft.
- `savePictures` saves picture changes into the Pending Edit Draft (ADR 0073). Only visitors who come from a clip page have it on today.
- Undo is two separate histories: captions (`undoCaptions`) and pictures (`undoWindowEdits`). Look, headline, logo and music have none. The clip edit page has one history for everything: `src/components/clip/use-clip-history.ts`.
- Pictures: `config.bgVideos[]`. A `WindowEdit` names its window by its place in that list and can change file, time, `enabled`, `fit`, `transition`. Only a shared boundary moves
  (`moveBrollBoundary`). `mergeWindowEdits` never adds, drops or reorders a window. The change is put in by a free `broll-rerender` job of a few minutes, then the export runs.
- Picture movement: `fast-broll-compositor.ts` moves pictures by itself in one of 4 directions chosen by place (`kbDir`). AI stills arrive as a film with the movement already in it (`applyKenBurns`).
- Headline: starts at 0, 3 to 20 seconds, a little less than 3 on clips of about 8 s (`clampHeadlineHookDurationMs`). Subtitles wait only where they would cover it (`subtitleWaitsForHeadline`).
- Presenter: `AvatarAdjustOverlay` changes corner and size, free, 1 to 2 minutes of work. `avatarLayerUnavailableReason` says when it cannot be hidden.
- Voice: the last mix has `voiceVolume` (0 to 2), always taken from the source config. No edit can set it.
- Caption cards are at least 300 ms (`MIN_CAPTION_CARD_MS`). `splitCaption` cuts near the middle of the text; it knows no time.
- The clip pages (`/clip/<projectId>`, `edit-clip.tsx`) already do what this page needs: the base job stays on screen after an export (`latestFile`), waiting pictures go in before the file (`exportNow`), a second export
  works, one save state, conflicts, restored words. In that mode the hook has no toasts, no keys and no saved looks.
- The end of a window that holds for the whole project (`brollTransition`) is in the Pending Edit Draft, but a save from the web does not send it: after a reload it is gone.
- The signed-in new look is on for all customers, so without a switch of its own this page would reach everyone at once.

## The page

### Computer

| Part | What it does |
|---|---|
| Top bar | back arrow; name of the clip (editable); save sign กำลังบันทึก / บันทึกแล้ว / ยังไม่ได้บันทึก; steps สคริปต์ · เสียงและภาพ · ตัดต่อ, a sign and not buttons, because they do nothing on a finished clip today; minutes left; "อื่น ๆ"; main button "ส่งออกคลิป" |
| Left | caption list: small picture, time, words, the present one marked; a press jumps; the chosen one is open for its words; "เพิ่มซับ"; follows while playing |
| Middle | the clip in the red frame, with every layer as it will be in the file (the layers of `clip-player.tsx`); subtitles can be dragged up and down on it |
| Right | tabs สไตล์ / ภาพ / ซับ / พาดหัว / โลโก้ / เพลง and the panel of the chosen one |
| Middle bar | commands of the chosen thing, play, time, "ดู 3 วิแรก", ย้อนกลับ, ทำซ้ำ, sound, "ช่วยวางชิด", zoom |
| Timeline | black; ruler, rows ภาพ, ซับ, พาดหัว, พิธีกร, เสียงพูด, เพลง with their switches; red line; small map and page arrows for long clips |

"บันทึกแล้ว" is shown only when the server has everything, pictures and the project's end of a window too.

**Commands of the chosen thing**

| Chosen | Round 1 | Added in round 2 |
|---|---|---|
| ซับ | แยกตรงเส้นแดง (new rule below), รวมกับถัดไป, ลบ | |
| ภาพ | เปลี่ยนภาพ, สั้นลง, ยาวขึ้น | แยกตรงเส้นแดง, ลบ |
| พาดหัว | แก้คำ, เอาออก | ย้ายมาตรงเส้นแดง |
| พิธีกร | ย้ายมุม, ปรับตำแหน่ง, ซ่อน / แสดง | |
| เสียงพูด | | ปิดเสียง / เปิดเสียง |
| เพลง | เปลี่ยนเพลง, เอาออก | |

- **แยกตรงเส้นแดง, ซับ:** the cut in time is the red line, moved so that both halves are at least 300 ms. The cut in the text is the word boundary whose spoken time is nearest to it: from the word times of the clip, else by share of
  letters; never inside a loanword. Off limits, with its reason, when the red line is not on the card, the card is shorter than 600 ms, or it has one word.
- **สั้นลง / ยาวขึ้น, ภาพ:** half a second at the right edge, as in the design; for the last picture at its left edge. A smaller step when the limit is nearer; off limits when nothing is left.
- **A command that cannot be used now** is drawn off limits and says why when pressed. It never does nothing.
- **While pictures are being put in** (some minutes): words, look, headline, logo and music go on. A picture chosen meanwhile waits and goes in after, as on the clip edit page (`use-row-picture.ts`). Edges and settings of pictures are off
  limits with "กำลังใส่ภาพใหม่ รอสักครู่".

**Row switches.** Round 1: ซับ, พาดหัว, พิธีกร, เพลง. Switching music off remembers the song and its loudness and brings both back. When the presenter cannot be hidden the switch is off limits and a
press gives the words of `avatarLayerUnavailableReason`. Round 2 adds เสียงพูด. The row ภาพ has no switch: one picture is switched off under "ปรับเพิ่ม", as today.

**Dragging**

- An edge of a caption moves with 10 ms steps; pushed into its neighbour it takes that time over, until the neighbour is 300 ms. A caption moved as a whole keeps its length and stops at its neighbours.
- The edge between two pictures moves both (`moveBrollBoundary`). The right edge of the headline sets `durationMs` with `timeChosen: true`.
- "ช่วยวางชิด" pulls to the edges of every row, the red line and the ends of the clip, within 8 px. Alt switches it off while held.
- While dragging: a label with the change ("+0.8"). Esc puts it back. One drag is one step of undo.
- Keys on a chosen card: left and right arrow 0.1 s, with Shift 1 s, for the edge or card that has focus. All keys of today's editor stay.

### Phone

As in the design: clip and caption list side by side, segmented bar, command row, black timeline with pictures and captions ("ทุกแถว" shows all), six tools that slide in with "เสร็จ", full-screen view,
turquoise "ส่งออกคลิป". The real keyboard: the open field and the clip stay visible, measured with `visualViewport`. In a tool, "ส่งออกคลิป" is not shown, so that "เสร็จ" is the only main button.

### Export box

1. Heading "ไฟล์ที่จะได้"; "ไฟล์ปกติ มีเพลง" or "ไฟล์ปกติ ไม่มีเพลง"; the switch "คลิปแถมไม่มีเพลง สำหรับ TikTok" (`dualTikTokExport`; only when the clip has music); the line **"ส่งออกซ้ำฟรี"**; button "เริ่มส่งออก".
2. Pictures wait: "กำลังใส่ภาพใหม่ก่อน ใช้เวลาไม่กี่นาที", then the file by itself (`exportNow` of the session has this order). A change made meanwhile stops the file, and the box says so (`pictures_stopped`).
3. Working: progress in the button. The box can be closed; "ส่งออกคลิป" then shows the progress.
4. Ready: the file starts to download once. The box says "เริ่มดาวน์โหลดแล้ว" with "ดาวน์โหลดอีกครั้ง", "ไฟล์สำหรับใส่เสียงใน TikTok" when there is one, "ตั้งเวลาโพสต์", "ดูในคลิปของฉัน", "ทำตอนต่อไป", "ทำคลิปใหม่", and today's notice about an allowance that runs out (`expiringGrant`).
5. A change after that brings the box back to 1.
6. Failed: the server's Thai sentence, else "ทำไฟล์ไม่ได้ ลองอีกครั้งนะ", and "ลองอีกครั้ง". An empty caption: "มีซับที่ยังว่างอยู่", and the page goes to that card.

The editor stays on screen because the session only follows an export (`latestFile`). A project whose last job is an export opens its base in the same way.

### Tool inventory: where every tool of today goes

This table is the acceptance list. Task 9 turns it into a check. "ปรับเพิ่ม" = under that button in the tab.

| Tool of today | New place |
|---|---|
| Caption list, add, delete, merge, split, edit, follow | left list, timeline, commands |
| Undo, redo (captions; pictures) | one ย้อนกลับ / ทำซ้ำ for everything, with the same keys |
| All active style packs, `applyVideoTemplate`, with or without music | สไตล์: 8 first, "ดูทั้งหมด" for the rest, "เปลี่ยนเพลงด้วย" |
| Motion B-Roll quick themes | สไตล์, ปรับเพิ่ม; opens the motion part of the picture tool |
| Saved looks of the account (subtitles, logo): save, use, delete | ซับ and โลโก้, ปรับเพิ่ม |
| Save as my brand (`SaveProjectLookPrompt`) | "อื่น ๆ": "บันทึกเป็นแบรนด์ของฉัน" |
| Quick styles, all presets with editable and with built-in effects | ซับ, แบบซับ: 8 first; the rest under ปรับเพิ่ม |
| Text effect | ซับ, แบบซับ: การขยับ; the full list under ปรับเพิ่ม |
| Font, exact size 30 to 160, outline and its thickness, shadow | ซับ, ปรับเพิ่ม (three sizes stay in the tab) |
| Weight, text colour, accent colour, own colour, for all or one card | ซับ, หน้าตา, "ใช้กับ" |
| Height 10 to 95 %, drag on the clip | ซับ, หน้าตา, and the clip |
| Card length (`V2_CARD_LEN_OPTIONS`) | ซับ, จังหวะคำ |
| Keyword highlight, point numbers, stat cards | ซับ, ปรับเพิ่ม |
| Scene-change sound | เพลง, ปรับเพิ่ม |
| Tail hold 0 to 3 s | ภาพ, ปรับเพิ่ม: "ค้างภาพท้ายคลิป" |
| Headline: words, second line, on/off, time | พาดหัว |
| Headline: AI suggestions, "Auto" time, font, weight, both sizes, exact height | พาดหัว, ปรับเพิ่ม |
| Logo: file, corner, size, right to use it, retry, default for which projects | โลโก้ |
| Logo: other positions than the corners, opacity | โลโก้, ปรับเพิ่ม |
| Music: library with listening, own files, loudness, none | เพลง |
| Music: lower under speech, back to the first music | เพลง, ปรับเพิ่ม |
| Picture: search, own file, AI with price and trial allowance, back to the first picture | ภาพ |
| Picture: motion scenes with all their fields, scene description for AI, story style | ภาพ, ปรับเพิ่ม |
| Picture: full or whole picture, end of the window, project default for it, window on/off, one source for many windows (`setWindowEdits`) | ภาพ, ปรับเพิ่ม |
| Presenter: position and size | commands of พิธีกร |
| Layers on/off (presenter, subtitles, logo) | row switches; logo in โลโก้ |
| Sound and loudness while watching | middle bar |
| First 3 seconds (`OpeningReview`) | "ดู 3 วิแรก" |
| TikTok file | export box |
| New project | "อื่น ๆ": "เริ่มโปรเจกต์ใหม่". Everything is saved first (`saveNow`), so today's question about waiting pictures is not needed; if saving fails the person is asked |
| Project menu, account menu and links of the shell's top bar | "อื่น ๆ" |
| Banners: subtitle note, agent's changes, newer subtitles on this device, save failed, spoken length | one strip under the top bar, one at a time, the most urgent first. The two buttons of the spoken-length one go back to step 1 or to the price ("Who shows the page") |
| Two versions of the project (`EditorProjectRecoveryDialog`) | the same question in the new page: keep mine or take the newest |
| Panel sizes that can be dragged (`EditorPanelLayout`) | border between list, clip and panel, and height of the timeline; same storage key style, own key |
| Keyboard shortcuts (space, arrows 1 s, undo, redo) | all kept, in the model of the page |
| "ทำไฟล์ให้เลย" (`autoExportAfterPreview`) | the page presses `exportNow` once, under the conditions of today's `autoExportOnReady` |
| After export: download, TikTok file, schedule, gallery, series, edit again, new project, grant notice | export box |

### Small things the design left open

- [ ] Caption letters in the timeline have no edge that covers the red line, on computers too.
- [ ] The clip uses the free height when a panel is short (logo empty, headline off, own look, headline place).
- [ ] Even gaps between the commands (5 and 12 px today in two states); "บันทึกแล้ว" at least 8 px from the frame; "อื่น ๆ" at least 8 px from the edge; picture button and "เสร็จ" on one line.
- [ ] One line, not two, above the writing field of the headline; no stray dot before a song's name; no cut last letter on a short card.
- [ ] "แยก" and "มาที่เส้นแดง" name the red line in full, as in the command table.
- [ ] Zoomed out, cards under 6 px are drawn as one quiet band instead of 40 slivers.
- [ ] The back arrow of the page and the close button of a panel are different signs.
- [ ] While a headline is written on a phone the caption list steps aside.
- [ ] The chosen colour and list strip follow the colours in Global Constraints (`#f6ead9`, white strip).

## Architecture

- New folder `_v2/timeline/`, loaded on demand, so the old editor downloads none of it.
- **Who shows the page.** `EditorEntry` stands between `EditorGate` and `EditorV2Shell` in `page.tsx`, for both of the gate's editors. It shows either the shell or `TimelineEditorPage` with a `projectId`, never both: two sessions over one
  project would write over each other.
  - An address with `detail=1` and a project whose base clip is done (`readClip` of `clip-gate.tsx` says "clip") goes straight to the new page. The entry waits for that answer the way `Arriving` does, so that the
    shell is not mounted first. Without `detail=1` the gate leads to `/clip/…`, as today.
  - Otherwise the shell is shown, for steps 1 and 2, waiting, failed and expired. When its job is done and has a clip to edit (after making one, or after `?resume=`), the shell writes its project (`flushPendingProjectDraft`) and
    calls `onClipReady(projectId)`. From the moment the job is done the shell draws an empty frame in place of `PostPhase`, so that its own auto export cannot start. The entry takes the shell away and shows the new page; the address becomes `?projectId=…&detail=1`.
  - The session answers `gone` or `file_only`: the page saves what it can, and the entry gives the shell back, which shows today's screen for it (`ExpiredPreviewView` or `ExportedView`). One failed load of the video is tried once more before that.
  - Both buttons of the spoken-length banner: after `saveNow` the entry gives the shell back with `startAt: "script" | "receipt"`. The shell then starts with the finished job cleared, as its `onEdit` and `onRegenerate` do today, and does not
    open that job by itself.
  - A shell that was given back remembers the **job** it was given back for: `onClipReady` is not called for that job again, and is called when another job of the project is done.
  - "เริ่มโปรเจกต์ใหม่" saves, calls `resetProject` and then loads the address anew. Another project and "ทำตอนต่อไป" load the address, as follow-up does today.
  - `loading`: the frame of the page in quiet blocks. `load_failed`: "โหลดคลิปไม่สำเร็จ" and "ลองอีกครั้ง". `not_found`: "ไม่พบคลิปนี้" and "ดูคลิปของฉัน".
- **The session.** `detailed: true` is new in `useClipSession` and in `clip` of the hook. It changes four things and nothing else: saved looks are on; the session also returns `project` (the answer of `useV2Project`) and
  `editor` (the hook's own answer, for tools the clip session does not name); and `change(run)`, through which every edit made with `editor` goes, so that the session counts it; and a conflict of the project is
  returned with both choices, so that neither `reload` nor `exportNow` chooses for the person. It also gives the reason why no AI picture can be made (`sceneRerollCapability.message`). Project list, minutes and account are parts of the top bar, not of the session. Without `detailed` the clip pages get exactly what they get today.
- `use-timeline-editor.ts` turns that session into one `TimelineEditorModel`: rows, selection, commands, one history, save state, export state, notices, links of the top bar. Parts receive the model as props and call no hook of the old editor, so
  they can be built and tested on sample data.
- Geometry is pure: `src/lib/timeline-geometry.ts` (time to pixel, zoom, snapping, take-over, small map).
- Film strip: `use-film-strip.ts` reads small frames from one hidden video at a time, only for what is on screen, 96 px wide, at most 120 kept. Waiting pictures use their own file. No new server route. If a frame cannot be read, the
  first frame of the file, else the plain row colour.
- Panels reuse logic, not looks: where a control of today mixes both (`BrollWindowInspector.tsx`, 94 KB), its requests move into a hook next to it that both editors use. Its drawing in the old editor does not change.
- **Switch.** `STUDIO_NEW_EDITOR` in the server `.env`: not set = nobody, `team` = the people of `canSeeNewLook`'s team rule and `STUDIO_NEW_LOOK_ACCOUNTS`, `customers` = everyone. It counts only in the new look, so
  "กลับไปหน้าตาเดิม" also gives the old editor. `/api/user/me` answers `newEditorAvailable`; the browser remembers it. The choice is made once when a clip opens and never changes under an open edit. On the first visit in a browser the answer is awaited for at most 3 s, with the gate's empty frame, and only when a clip is to be opened; without an answer it is
  the old editor for that visit. `EditorV2Shell` keeps its `savePictures` for people on the old editor.

## Assurance and Budget

- Profile: standard for round 1, high-assurance for tasks 10 to 13
- Risk: round 1 medium (large new page over logic that works, behind a switch). Round 2 high: it changes what the renderer makes and what the server accepts from users, for all clips.
- Automatic fix rounds per task: 2 in round 1, 5 in tasks 10 to 13
- Maximum subagent runs: 54, reviews, fixes and the trial of the machines included
- Concurrency: at most 6 workers over all machines, by free slots at that moment; at most 3 of them on the Claude account. On each machine at most 2 full `tsc`, builds or browser checks at a time, and none under 4 GB of free memory.
- Paid tests: at most ฿50 and 20 credits over both rounds, written down as they are used. No HeyGen job.
- Usage checkpoints: before execute, after each frontier wave, before the final gate of each PR

## Execution Directive

| # | Task | Agent | Model | Mode | Blocked by | Review gates |
|---|------|-------|-------|------|-----------|--------------|
| 0 | Trial of the machines | (session model) | Claude | inline | — | one small job on each machine and model comes back as a branch |
| 1 | Contract, switch, empty page | mew-worker-heavy | Claude | subagent | — | build+test, code review |
| 2 | Timeline | mew-worker-heavy | Astra | subagent | 0, 1 | build+test, code review |
| 3 | Session, model and one history | mew-worker-heavy | Claude | subagent | 1 | build+test, code review |
| 4 | Computer frame | mew-worker | Neon | subagent | 0, 1 | build+test, code review |
| 5 | Panels สไตล์, ซับ, พาดหัว | mew-worker | Neon | subagent | 0, 1 | build+test, code review |
| 6 | Panels ภาพ, โลโก้, เพลง | mew-worker-heavy | Astra | subagent | 0, 1 | build+test, code review |
| 7 | Export box and staying in the editor | mew-worker-heavy | Astra | subagent | 3 | build+test, code review |
| 8a | Phone: frame, gestures, keyboard | mew-worker-heavy | Neon | subagent | 0, 1 | build+test, code review |
| 8b | Phone: with the real parts | mew-worker-heavy | Neon | subagent | 2 to 7, 8a | build+test, code review |
| 9 | Put together, inventory check, PR A | mew-worker-heavy | Claude | subagent | 2 to 7, 8b | build+test, whole-branch review, real clip |
| 10 | Split and delete a picture, server and MCP | mew-worker-heavy | Astra | subagent | 3 | build+test, code review, security review |
| 11 | Movement of a picture, server and MCP | mew-worker-heavy | Astra | subagent | 10 | build+test, code review, security review |
| 12 | Start of the headline, loudness of the voice, server and MCP | mew-worker-heavy | Astra | subagent | 11 | build+test, code review, security review |
| 13 | Round 2 on the web side: draft, session, preview | mew-worker-heavy | Claude | subagent | 9, 12 | build+test, code review, security review |
| 14 | Controls of round 2, PR B | mew-worker-heavy | Claude | subagent | 13 | build+test, whole-branch and security review, real clip |

**What runs together:** 1 with the trial; then 2, 3, 4, 5, 6 and 8a; then 7 and 10 as soon as 3 is in; 11 and 12 while 8b and 9 are made. Tasks 10 to 12 run one after the other because they share `edit-tools.ts`, `pending-edit-draft.ts` and
`orchestrator.ts`; they live on the branch of PR B, which starts from PR A's branch with task 3 in it and is brought up to date when 9 is done. Nothing of them reaches PR A.

**Who does what, and where**

- The session that runs this plan is Claude Opus 5.6. It briefs, routes, merges finished branches one at a time and has the last word; it writes no production code.
- Claude: the parts where one mistake loses a customer's work (session, history, putting together). Astra: exact logic, server and renderer. Neon: screens from the approved design. This is a starting choice, not a measured one: when a model
  fails the same task twice, the task goes to another of the three and the ledger says so.
- **The reviewer is never the model that wrote the work.** Claude's work is reviewed by Astra; Astra's and Neon's by Claude.
- Machines are picked at the moment of dispatch by the Compute Pool (`pool_pick_machine`), not fixed here. Astra prefers the Linux server, which has the same system as CI; it has no Neon. Neon needs the Windows PC or a Mac. Claude uses the office
  account only (Windows PC, Mac mini). A laptop somebody is working on gets no heavy job. The iMac takes light work without the repo only.
- **Trial (0).** Many pool jobs failed at the start on two of the machines in the two weeks before this plan. So first one small job on each machine and model that will be used: get the repo, `npm ci`, `prisma generate`, one existing check, one browser check, push a branch.
  A machine or model that fails is left out and Mew is told; its work goes to what is left, nothing waits for it.
- Each worker has a checkout of its own: an Orca worktree on the Windows PC, the one T3 or the pool makes on another machine. Never two workers in one checkout, never in a machine's main clone.
- Allowed by Mew with the approval on 2026-12-29: checkouts made by T3 or the pool on the other machines, and the copy of the approved design described below. Merge, deploy and anything on the server are not allowed by it.
- Work comes back as a pushed branch `mew/timeline-<task>` with its commit, never as copied files. Workers open no PR, merge nothing and push to no other branch.
- The approved design reaches another machine as an attachment of the job's thread, into a temporary folder outside the repo, and is deleted there afterwards. No other private file goes along, and no `.env`, key or customer data: workers' checks run on a
  throwaway database. Paid tests and real clips are made only by tasks 9 and 14, on the Windows PC.

`package.json` and `.github/workflows/ci.yml` are changed only by tasks 9 and 14; the others write their lines into their report. Every checkout starts with `prisma generate`.
`types.ts`, the samples and the harness belong to task 1. A later task that needs more there may add an optional field or a sample and says so in its report; changing or removing one goes through the session, which tells the other workers.

## Tasks

### 1. Contract, switch, empty page

Files: new `_v2/timeline/{types.ts, EditorEntry.tsx, TimelineEditorPage.tsx, TimelineEditor.tsx, MoreSettings.tsx, timeline.css}`, `src/lib/studio-editor.server.ts`, `scripts/fixtures/timeline-editor.ts`, `scripts/timeline-browser-harness.mts`, `scripts/verify-studio-editor-switch.ts`;
changed `page.tsx` (one line), `EditorV2Shell.tsx` (`onClipReady` and `startAt`), `clip-gate.tsx` (`readClip` exported), `src/app/api/user/me/route.ts`, `src/lib/use-me.ts`, `src/lib/use-studio-look.ts`.

- [ ] `TimelineEditorModel` and the props of every part named in tasks 2 to 8. No part imports another task's part; `TimelineEditor` receives them.
- [ ] `EditorEntry` as in "Who shows the page", with a check for each way in: address, clip just made, `?resume=`, expired, making again from both buttons, clip page link, first visit with a slow answer. In every one only one of the two is mounted.
- [ ] `MoreSettings` ("ปรับเพิ่ม"): closed at first, open or closed is remembered per tab, `aria-expanded`. Used by tasks 5, 6 and 8.
- [ ] Sample models: normal clip, 10 minutes with 150 pictures, presenter that can and cannot be hidden, uploaded clip, no music, no logo right, pictures waiting, agent's draft, each export state, short cards.
- [ ] The harness extends `clip-browser-harness.mts`: the seven widths of the constraints, sideways scroll, target size, letter size, contrast, focus.
- [ ] Switch with its check: unset, `team`, `customers`, unknown value, old look, named account.
- [ ] With the switch unset the old editor is mounted as before; its present checks pass unchanged.

### 2. Timeline

Files: new `src/lib/timeline-geometry.ts`, `_v2/timeline/{Timeline.tsx, TimelineRows.tsx, TimelineMap.tsx, timeline-rows.css, use-film-strip.ts, use-timeline-drag.ts}`, `scripts/verify-timeline-geometry.ts`, `scripts/verify-timeline-browser.mts`.

- [ ] Rows, ruler, red line, zoom, small map, page arrows, as in the design, for clips of 5 s to 10 minutes.
- [ ] Every rule under "Dragging", with pointer events (mouse, pen, finger) and keys.
- [ ] Pure tests: take-over stops at 300 ms, snapping picks the nearest edge, no gap or overlap between pictures, zoom keeps the red line in place.
- [ ] 150 pictures and 300 captions: only what is on screen is drawn; a drag stays under 16 ms of script per frame in the harness.
- [ ] Of the small things: no letter edge over the red line, no cut last letter, narrow cards as one band, the strip colours.
- [ ] Film strip as in Architecture, stops while the clip plays, frees its video when the page closes.

### 3. Session, model and one history

Files: new `_v2/timeline/{use-timeline-editor.ts, use-timeline-history.ts, timeline-commands.ts}`, `scripts/verify-timeline-model.tsx`, `scripts/verify-caption-split-at.ts`; changed `TimelineEditorPage.tsx` (joined to the model), `use-clip-session.ts`,
`clip-session-types.ts`, `usePostPhaseEditor.ts`, `pending-edit-view.ts`, `subtitle-save-queue.ts`, `_v2/subtitle-style.ts`, `src/lib/web-subtitle-draft.server.ts`.

- [ ] `detailed: true` as in "The session". The checks of the clip pages and of the old editor pass unchanged.
- [ ] Two windows that each change the headline, the logo and the music: the person is asked, and both answers keep what they promise. Pressing export during such a conflict asks first.
- [ ] `brollTransition` is saved from the web: the save sends it beside `windows`, the server checks it with `isBrollTransition` and keeps it in the draft field that is already there, and it counts in "is everything saved". An agent's value is only
  replaced when the person changed it. Checked by a reload and by a second window.
- [ ] `splitCaptionAt(captions, index, timeMs, words, loanSpans)` beside `splitCaption`, by the rule under "Commands".
- [ ] One history: words, card times, pictures, look, style pack, headline, logo, music, layers. A drag, a word being typed and a style pack are one step each. It follows the rules of `use-clip-history.ts`:
  a step ends when an agent or another window changed the same thing, and undo never goes past pictures that were already put in.
  Redo, which that file does not have: any new edit empties it, and it ends where undo ends.
- [ ] Commands of round 1 with the reason when one cannot be used now (`insertCaptionBlockedReason` and so on).
- [ ] Every message the old editor gives as a toast is, in this page, the reason of a command, a line in the panel or a notice; none is lost silently.
- [ ] Row switches, music that comes back with its song and loudness, the save sign, the order of the banners.

### 4. Computer frame

Files: new `_v2/timeline/{TopBar.tsx, CaptionList.tsx, ClipStage.tsx, MiddleBar.tsx, Notices.tsx, MoreMenu.tsx, PanelRail.tsx, frame.css}`, `scripts/verify-timeline-frame-browser.mts`.

- [ ] Everything in the table "Computer" except the timeline and the panels, at 1024 to 1920 px, with the caption list behind a button below 1280 px.
- [ ] The clip shows the same layers as today's preview, stat cards, waiting pictures and the presenter tool included. When the new place of the presenter could not be kept in the job, the page says so instead of the success words.
- [ ] Panel borders can be dragged and moved with keys. "อื่น ๆ" holds every link of the shell's present top bar: project list with open and delete (its
  requests move out of `EditorV2Shell.tsx` into `_v2/use-project-menu.ts`, which both use),
  new project, help, notifications, account, "กลับไปหน้าตาเดิม".
- [ ] Of the small things: even gaps, distances of "บันทึกแล้ว" and "อื่น ๆ", two different signs for back and close, the clip uses free height.

### 5. Panels สไตล์, ซับ, พาดหัว

Files: new `_v2/timeline/panels/{StylePanel.tsx, SubtitlePanel.tsx, HeadlinePanel.tsx, looks.css}`, `scripts/verify-timeline-looks-browser.mts`.

- [ ] The three tabs as designed; every line of the inventory for them. Samples are drawn by the real preview parts, not by copies.
- [ ] Headline time: "3 วิแรก", "5 วิแรก", and "ทั้งคลิป" for clips up to 20 s, else "20 วินาทีแรก". Place: บน = `anchor: "top"`, `offsetPercent: 18`; กลาง = `"top"`, 50;
  ล่าง = `"bottom"`, 18. Where the subtitles are in the way the present clamp moves it, and the clip shows where it really is.
- [ ] The design has 9 headline looks and the system has 6 plus the art direction of style packs. Show the ones the system has; none is invented.
- [ ] Of the small things: one line above the writing field of the headline.

### 6. Panels ภาพ, โลโก้, เพลง

Files: new `_v2/timeline/panels/{PicturePanel.tsx, LogoPanel.tsx, MusicPanel.tsx, tools.css}`, `_v2/use-broll-window-tools.ts`, `scripts/verify-timeline-tools-browser.mts`; changed `BrollWindowInspector.tsx` (requests moved out, same drawing).

- [ ] The three tabs as designed; every line of the inventory for them. "การขยับ" is not shown in round 1.
- [ ] Choosing a picture shows it in the clip and the timeline at once. An AI picture asks first, with the price from the server or the trial allowance.
- [ ] Rights and limits have the words of the clip edit page (`picture-picker.tsx`): own file on Free, file too large, nothing found, searched too often, not enough credits.
- [ ] Song list with listening; only one thing makes sound at a time. No stray dot before a song's name.
- [ ] The present checks of the old inspector pass unchanged.

### 7. Export box and staying in the editor

Files: new `_v2/timeline/{ExportBox.tsx, use-timeline-export.ts, export.css}`, `scripts/verify-timeline-export.mts`. It uses `exportNow`, `latestFile`, `thenMakeFile` of the session; if one of them must change, the session's owner decides first.

- [ ] Every state under "Export box". The page keeps selection, time and history through an export and a second export. Checked on `TimelineEditorPage` with a plain page body.
- [ ] Closing and opening the page while a file is made shows its progress again; a file is downloaded by itself once, not after a reload (`asked-files.ts`).
- [ ] A second press while a file is made starts nothing. A refused export (`stale_revision`, `too_many_jobs`, `duration_exceeded`) has its words.
- [ ] `autoExportAfterPreview` fires once, not again after a reload, and not over an agent's draft or an empty caption. The first-clip offer behaves as today. The old editor still changes to `ExportedView`.

### 8. Phone

Files: new `_v2/timeline/phone/*`, `scripts/verify-timeline-phone-browser.mts`.

8a, on the samples of task 1, with an empty place for each part of 2, 5, 6 and 7:
- [ ] Everything under "Phone" at 360×640, 390×664, 390×844 and 768×1024.
- [ ] Finger: the page never scrolls or zooms by accident. Safe areas are kept free.
- [ ] Keyboard as described, checked with a reduced `visualViewport`.

8b:
- [ ] The panels of 5 and 6, the timeline of 2 and the export box of 7 in their places, not copies of them. The timeline scrolls with a finger, a chosen card is dragged.
- [ ] Every line of the inventory can be reached. The checks of 8a pass again.

### 9. Put together, inventory check, PR A

Files: `TimelineEditor.tsx`, new `scripts/verify-timeline-inventory.mts`, `scripts/verify-timeline-flow.mts`, `package.json`, `ci.yml`, `docs/ops/studio-new-look.md`.

- [ ] The inventory check has one entry for each line of the table: it does the thing in the new editor, on computer and phone, and compares the change with what the old editor sends for the same action.
- [ ] Flow over the real routes with a throwaway database: open, edit each kind, undo all, redo all, reload, export, edit again, export again.
- [ ] "Small things the design left open": each is looked at on the real page and has a picture. This task may finish what a part left open, in that part's file.
- [ ] Pictures at 1440×900, 1280×720 and 390×844 beside the approved design, with a list of the differences (kept outside the repo). A search finds no word of the design's sample clip in the code.
- [ ] The press tests of the approved design are repeated on the real page, where the control exists in round 1.
- [ ] One real clip, on this PC: change words, a picture, headline and music, export, look at the file. One AI picture (2 credits).
- [ ] The switch is in the ops document, with how to open and close it. PR A opened with pictures of computer and phone, and with the sentence that real phones are left for
  the team trial. The pictures show sample clips only.

### 10. Split and delete a picture: server and MCP

Files: new `docs/adr/0074-picture-windows-can-be-split-and-removed.md`, `src/lib/broll-window-structure.ts`, `scripts/verify-broll-window-structure.ts`; changed `broll-rerender.ts`, `web-subtitle-draft.server.ts`,
`mcp/{pending-edit-draft,edit-tools,orchestrator,rerender-chain,preview-frame}.ts`, `editor-export-enqueue.ts`, `external-media.server.ts`, `media-reference-graph.ts`, `pending-broll-media.server.ts`, `api/videos/jobs/route.ts`.

- [ ] ADR first. A waiting edit keeps naming windows by their number in the present base. A split adds a window with a new number after the last one and `splitFrom`. A delete sets `removed: true`, and the window before it (for the first one, the
  window after it) takes its time. Numbers are given anew only when the re-render has put the changes in.
- [ ] A half made by a split shows the same picture and goes on in the film where the first half stops. Both halves at least 1.0 s. The last window cannot be deleted.
- [ ] `mergeWindowEdits` gives a list without gap or overlap, or an error, never a part of it. The server checks everything again. At most `MAX_BROLL_WINDOW_EDITS`.
- [ ] Every `bgVideos[]` entry keeps which window of the first clip it came from, so "ภาพเดิม", the marks of an agent's changes, Visual Beats and presenter stretches stay right after a re-render.
- [ ] MCP can do the same through the present tool for picture windows; its answers name windows the same way. An agent that knows nothing of splits sees a normal list.
- [ ] Off switch `EDITOR_WINDOW_STRUCTURE=0`: new splits and deletes are refused. An older draft without them reads exactly as before.

### 11. Movement of a picture: server and MCP

Files: `src/lib/broll-window-style.ts`, `broll-rerender.ts`, `render/fast-broll-compositor.ts`, `src/remotion/{types.ts, ShortVideoComposition.tsx}`, `web-subtitle-draft.server.ts`, `mcp/{edit-tools,pending-edit-draft}.ts`,
new `scripts/verify-broll-movement.ts`.

- [ ] `movement`: `still`, `in`, `out`, `left`, `right`, `up`, or absent = as today. A clip without it renders the same bytes as before: the segment cache key changes only when it is there.
- [ ] Both renderers do the same movement; a check compares first and last frame of each of the six.
- [ ] A still that arrives as a film with movement in it: the widest frame of that film is taken as the picture and moved anew. When it is made of several shots, or that frame is smaller than the clip, the server answers `movementAvailable: false`.
- [ ] Not for motion scenes, uploaded presenter footage or `fit: "contain"`; the server says so in the same field.
- [ ] MCP tool for picture style takes it, with the allowed values in `get_edit_state`.

### 12. Start of the headline, loudness of the voice: server and MCP

Files: `src/lib/headline-hook.ts`, `src/lib/face-safe-placement.ts` (`subtitleWaitsForHeadline`), `src/lib/title-placement.ts`, `src/remotion/HeadlineHookOverlay.tsx`, `src/lib/render/burn-overlay-compositor.ts`,
`src/lib/render/dual-social-export.ts` (has a `voiceVolume` of its own), `_v2/subtitle-style.ts`, `background-music.ts`, `background-music.server.ts`, `web-subtitle-draft.server.ts`, `mcp/{edit-tools,pending-edit-draft}.ts`,
the places that read a saved headline or music of a project (`normalizeHeadlineHook` and its callers), new `scripts/verify-headline-start.ts`, `scripts/verify-voice-loudness.ts`.

- [ ] `startMs` on the headline, absent = 0. Start plus length stays inside the clip. "ทั้งคลิป" (`wholeClip: true`) is allowed for any clip and follows its length; without it the 20 s limit stays.
- [ ] Subtitles that would cover the headline wait only while it is on screen, not before it. In "ทั้งคลิป" the headline is moved clear of the subtitles instead, so that no subtitle is ever lost for the whole clip.
- [ ] Preview, export and both renderers agree. A headline without the new fields renders as before. Checks that read the opening (`OpeningReview`, title timing) still see a title at 0 only when there is one.
- [ ] `voiceVolume` 0 to 2 as an edit of its own beside the music, in web and MCP. Music is not lowered under a voice that is off. Not offered when the clip has no voice file of its own (`backgroundMusicVoiceFile`).

### 13. Round 2 on the web side: draft, session, preview

Files: `_v2/{pending-edit-view.ts, usePostPhaseEditor.ts, use-clip-session.ts, clip-session-types.ts, use-broll-window-tools.ts}`, `_v2/timeline/{types.ts, use-timeline-editor.ts, use-timeline-history.ts, timeline-commands.ts, ClipStage.tsx}`,
`src/components/clip/clip-player.tsx`, `src/lib/clip-rows.ts`, new `scripts/verify-timeline-round2-model.tsx`.

- [ ] The lists of known fields take the new ones: `PARTS`, `serverWindowEdit`, `readPicturesPatch`, and the copy of a window in `applyWindowEdits`. A patch kept in the browser from before still reads.
- [ ] One pure function makes the list of windows as it will be, base plus waiting edits with splits and deletes. The rows, the preview, the picture count and the clip pages read that list, not the base list.
- [ ] A waiting split, delete and movement is seen in the preview at once, before anything is put in.
- [ ] `voiceVolume` and the start of the headline are edits of their own: choosing another song keeps the loudness of the voice. Subtitles in the preview wait from the start of the headline to its end.
- [ ] Undo and redo of all of them. What the server says is not available (`movementAvailable`, voice) reaches the page with the answer of the pending edit and becomes `available: false` in the model.
- [ ] The clip pages open a clip with splits, deletes and movement, show it right and keep those edits when they save.

### 14. Controls of round 2, PR B

Files: the parts of tasks 2, 4, 5, 6 and 8 that get the controls, the inventory and flow checks, `package.json`, `ci.yml`, ops document.

- [ ] ภาพ: แยกตรงเส้นแดง, ลบ, การขยับ (นิ่ง, เข้าใกล้, ถอยออก, ไปซ้าย, ไปขวา, ขึ้นบน), shown at once in the preview. Where the server says it is not available the group is not there.
- [ ] พาดหัว: both edges and the whole card can be dragged, ย้ายมาตรงเส้นแดง, "ทั้งคลิป" for every clip.
- [ ] เสียงพูด: row switch, loudness in the tab เพลง.
- [ ] Undo covers all of them. The remaining press tests of the approved design pass, except those that move the presenter in time.
- [ ] One real clip with a split, a delete, each movement, a headline in the middle and a quieter voice; the file agrees with the preview.
- [ ] PR B says too that real phones are left for the team trial.

## Acceptance Criteria

PR A
- [ ] With `STUDIO_NEW_EDITOR` unset, nobody sees a difference: the old editor's checks pass and its files change only where a task names them. The clip pages behave as before.
- [ ] With `team`, a team account sees the new page; a customer and anyone on the old look sees the old editor.
- [ ] Every line of "Tool inventory" passes in `verify-timeline-inventory`, on computer and phone.
- [ ] Pictures of the page at 1440×900, 1280×720 and 390×844 lie beside the approved design; every difference is either in this plan or fixed.
- [ ] No sideways scroll, no cut word, no target or letter under the limits at all seven widths. Keyboard only: every kind of edit can be made and the clip exported.
- [ ] No change is lost by reload, export or a second window; "บันทึกแล้ว" is never shown before the server has everything.
- [ ] After an export the person is still in the editor, at the same place, and can edit and export again for free.
- [ ] No control on the page does nothing. No text of the design's sample data is left.
- [ ] A real export agrees with the preview.

PR B
- [ ] Split, delete, movement, start of the headline and loudness of the voice work from web and MCP and are in the exported file.
- [ ] A clip without any of the new fields renders as before, shown by the present render checks and an unchanged segment cache key.
- [ ] Security review without open findings about what the server accepts.

Both
- [ ] CI green, no blocking finding open, spending at most ฿50 and 20 credits, no private detail in the diff.
- [ ] Not merged, not deployed. **Left for the team trial, and said so in the PR:** a real iPhone and a real Android phone, with the real keyboard.

## Out of scope

- Moving or cutting the presenter in time: needs a new paid HeyGen job.
- Changing the order of pictures: neither the design nor the system has it.
- Steps 1 and 2, waiting, failed and expired screens: not in the approved design.
- Removing the old editor: only after the new one has been open to everyone for a while.
- The clip pages `/clip/…`: they keep their tools. Their link "ปรับแบบละเอียด" leads to this page.
- Opening the switch, merge and deploy: Mew's word, separately for each.

## Status

interviewed 2026-12-29 | approved: 2026-12-29 | executed: 2026-12-30, round 1 in PR #826 and round 2 in PR #827 | delivered: 2026-12-30, both live for the team only
