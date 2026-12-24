# Redesign step 3: the Create page and the waiting page

Goal: a person who signs in to the new look sees one screen, picks a clip they like, puts in a script, presses one
button, and is told plainly what happens until the clip is finished. Step 3 of `docs/plans/2026-12-22-studio-redesign.md`
(section 3 "สร้าง" and "รอ", section 8). Words used here are defined in `CONTEXT.md`; the decisions are in ADR 0072.

Everything is behind the new look switch (`docs/ops/studio-new-look.md`). No customer sees any of it when it ships.

## What exists today (checked in the code on 2026-12-23, main `d6eb7c3d`)

- A clip starts with `POST /api/videos/jobs`. The server then does everything up to the preview; the page may be closed.
  Export is a second job and stays in the editor until step 4.
- The request body for that route is written inside a React hook, `_v2/useV2Job.ts` `submit()` (about 270 lines). No other
  page can start a clip without copying it. (`_v2` = `src/app/(dashboard)/video-editor/_v2`.)
- `applyStyleCommunityItemToProject` (`src/lib/style-community.server.ts`) writes a whole Clip Style into a project and
  keeps a script that is already there. It builds the headline from that script, so the script must be in the project first.
- **The first clip of an account loses the look of the chosen style.** For an account on the First-Clip Path the jobs route
  calls `ensureFirstClipProjectSpine`, which pins a blank brand and sets `projectLookJson` to null and rewrites the
  project's subtitle and voice defaults. This hits every style, also those built on a style pack (comic), because the pack
  is not applied again once a brand is pinned. New sign-ups are exactly the people on this path.
- **The first clip of a free trial always uses AI images**, whatever the style says (`route.ts:585`), and is refused with
  403 when the eight images are used up, also when stock was asked for (`route.ts:895`). An account stays "first clip"
  until it has exported once, so a trial that made one preview and wants another try can be stuck.
- Music: the style only gives a mood. The real track is picked inside the editor hook, so another page must pick it itself
  (`pickDefaultMusicTrack`, `src/lib/music-mood.ts`), or the clip has no music.
- `GET /api/videos/jobs/:id` gives status, step, queue position and error, but not when work started or whether the time was
  given back. A failed job is saved as failed before the refund runs; `deriveSettlementFields` (`src/lib/mcp/video-job.ts`)
  tells both facts.
- A finishing job itself writes the project's `lastOpenedAt`, a moment after `finishedAt`. Opening the editor writes it only
  when the draft is saved. So `lastOpenedAt` alone does not say whether anyone looked.
- An editor save keeps only the draft fields it knows. A new field is lost unless it is carried the way `createdVia` is.
- Production counts minutes (`MINUTE_QUOTA=1`) and then does not check the number of clips. "2 คลิป" for Free is not a real limit there.
- **All of the first six examples use AI images.** Four are AI only; `unboxing` and `first-100k` mix stock with AI (3 video, 2 photo, 1 AI).
  One image costs 2 credits. By the page's own estimate a 45 second AI-only clip needs about 11 images, a mixed one about 2.
- The team is "internal": team accounts skip the First-Clip Path and the trial rules. **Nobody who can see the new look today
  can try what a new customer gets.** Task 3 fixes that with named test accounts.

## The two pages

Approved designs, to be ported and not redesigned: `create.html`, `wait.html`, `kit/`, `art/` in
`~/.heroai-ops/redesign-2026-12/loop/set-1b/` on the Windows PC (outside the repo). When this plan and a design file
disagree about a word or a rule, this plan wins; about position, size, shape and movement the design file wins.

| Address | New look | Old look |
|---|---|---|
| `/dashboard` | Create page | today's dashboard, unchanged |
| `/making/<jobId>` | waiting page | goes to `/video-editor?projectId=…` |

### Create: what is on it

1. Heading "ชอบคลิปไหน ทำแบบนั้นเลย".
2. **1** "เลือกตัวอย่างที่ชอบ", under it "คลิปของคุณจะออกมาแนวนี้" (phone: "เลือกคลิป แนวที่ชอบ"). Tiles, see below. The chosen
   clip stands big beside them with its drawn thing.
3. **2** "สคริปต์ของคุณ แก้ได้เลย". The box holds the example's words. Changing the example changes the words only while they
   are still an example's own words. Placeholder "วางสคริปต์ หรือเล่าเรื่องของคุณตรงนี้". Grows with the text from 3 lines up to
   the room there is, then scrolls inside. Two actions: "ช่วยเขียนให้" and "มีคลิปอยู่แล้ว".
4. Voice row: listen button, "Aoede เสียงผู้หญิง", "เปลี่ยนเสียง" (phone "เปลี่ยน"), "ปรับเพิ่ม".
5. Sticker "เพิ่มแบรนด์ของฉัน" (phone "แบรนด์"), or the brand's own logo and name when there is one. Goes to `/brands`.
6. **3** one main button "สร้างคลิป" and the cost line beside it.

Not on this page in the new look: greeting, suggestion cards, quick actions, recent clips, the trial strip, the product-update
strip, `DashboardOnboarding`, `DashboardFounderBanner`, `FirstClipHero`, `ReturnLoopCard`, `McpCoworkCard`, `TemplateStarterCard`,
`QuotaStatus` (the cost line replaces it) and `V2JobBadge` (the lamp replaces it). Kept: the past-due strip (a payment has
failed) and the coupon-grant-is-ending strip. Admin is in the profile menu. The old look keeps all of them.

### Tiles

| id | name / short | style | tier, external cost | pictures | first words in the box |
|---|---|---|---|---|---|
| `unboxing` | ขายของออนไลน์ / ขายของ | `clip-tiktok-affiliate-unboxing` | PRO, no | mix | แกะกล่องของดีบนโต๊ะทำงาน ⏎ แกะไวในไม่ถึง 2 นาที ⏎ จัดเสร็จ โต๊ะโล่งขึ้นทันที |
| `ayutthaya` | ย้อนรอยเมืองเก่า / เมืองเก่า | `clip-3d-diorama-world-history` | PRO, yes | AI | ค.ศ. 1511 โปรตุเกสเข้ามาเปิดประตูการค้าทางทะเล ⏎ เชื่อมอยุธยากับอินเดีย จีน ญี่ปุ่น และโลกอิสลาม |
| `first-100k` | การเงินเข้าใจง่าย / การเงิน | `clip-salaryman-wealth-formula` | PRO, no | mix | เงินเดือนน้อย ก็เก็บแสนแรกได้ ⏎ หักเก็บอัตโนมัติก่อนใช้ทุกเดือน ⏎ เริ่มแค่ 15% ตั้งแต่วันเงินเข้า |
| `rainy-chat` | เรื่องเล่าดราม่า / ดราม่า | `clip-comic-story` | PRO, yes | AI | ข้อความเดียวในคืนฝนตก เปลี่ยนทุกอย่าง ⏎ เราเงียบใส่กันมาสามปี ⏎ แค่ยอมรับฟังสิบนาที ชีวิตก็ไม่เหมือนเดิม |
| `chaophraya` | เล่าประวัติศาสตร์ / ตำนาน | `clip-2d-chronicle-legend` | PRO, yes | AI | เรือสำเภาทอง ล่องสู่ปากแม่น้ำเจ้าพระยา ⏎ ตลาดริมน้ำเต็มไปด้วยผ้าไหมและเครื่องเทศ ⏎ ตำนานความกล้านี้ ถูกเล่าต่อมานับร้อยปี |
| `coffee-comic` | ร้านกาแฟและคาเฟ่ / คาเฟ่ | `clip-comic-story` (task 1 confirms) | PRO, yes | AI | กาแฟดริปแก้วนี้ขมไปไหมคะ ⏎ ลองพักน้ำเดือดสักสามสิบวินาที ⏎ แล้วค่อยเทช้าๆ |
| `news` | ข่าวสรุปไว / ข่าว | `clip-news-fast` | FREE, no | stock | ด่วน ปรับเกณฑ์ใหม่วันนี้ ⏎ เกณฑ์ใหม่เริ่มใช้ทั่วประเทศ |
| `doodle` | การ์ตูน Doodle / Doodle | `clip-faceless-doodle-explainer` | FREE, no | drawn | ย่อยเรื่องยากใน 30 วินาที ⏎ เรื่องซับซ้อนก็เข้าใจง่าย |
| `compare` | เทียบสองรุ่น / เทียบ | `clip-value-vs-price-battle` | FREE, no | drawn | ตัวถูก VS ตัวท็อป เลือกไหนดี ⏎ รุ่นเริ่มต้นจ่ายเบากว่างบเยอะ |
| `tips` | ช่างบอกเคล็ดลับ / เคล็ดลับ | `clip-technician-3-tips-authority` | FREE, no | stock | ช่างแอร์บอก 3 เรื่อง ⏎ ที่ลูกค้าถามทุกวัน |

Tier, cost and pictures were read from the live catalogue on 2026-12-23. The code reads them from the style, never from this
table. "drawn" = a motion theme draws the pictures, no AI and no stock. Only five of these styles are in the repo's seed files; the
other four rows live only in the database (task 5 brings a fixture).

Which tiles an account gets, in this order:

| Account | Tiles |
|---|---|
| paid, coupon grant, team | the first six |
| free trial with AI images left | the first six |
| free trial with none left, or Free | `news`, `doodle`, `compare`, `tips`, then `ayutthaya` and `rainy-chat` locked with the label "แผน Pro" |

- **"None left" is one rule: a trial with fewer than 3 of its 8 AI images counts as having none.** It lives in one function in
  `create-page.ts` and is used for the tiles, for what the page shows as left (then 0) and in `prepare`.
- A "finished clip" is a project whose preview is done or which was exported.
- Anyone with a finished clip gets **"แบบล่าสุดของฉัน"** (short "ล่าสุด") in front, already chosen, box empty. With seven tiles
  the row scrolls sideways on a phone; on a computer the last example is left out so six stay.
- A style that is missing or unpublished in the database: its tile is left out, no error for the visitor, one warning in the server log.
- A locked tile can be looked at. The button then says "ดูแพ็กเกจ" and the cost line "แนวนี้ใช้ภาพ AI / ใช้ได้ในแผน Pro".

### Create: states and words

| State | When | Button | Cost line (bold / rest) |
|---|---|---|---|
| ready | enough for this clip | สร้างคลิป | ใช้ประมาณ {n} นาที / จากที่เหลือ {m} นาที |
| ready, trial with AI images | this clip needs at least one AI image | สร้างคลิป | ใช้ประมาณ {n} นาที และภาพ AI {i} ภาพ / เหลือ {m} นาที ภาพ AI {k} ภาพ. {i} is never above {k} |
| ready, costs credits | AI images or minutes over the plan | สร้างคลิป | ใช้ประมาณ {n} นาที และ {c} เครดิต / เหลือ {m} นาที {b} เครดิต |
| empty | no script | สร้างคลิป (press puts the cursor in the box) | ยังไม่มีสคริปต์ / เหลือ {m} นาที. After a press: ใส่สคริปต์ก่อนนะ / แล้วกดสร้างคลิปได้เลย |
| loading | page data on its way | disabled | กำลังเปิดคลิปตัวอย่าง / รอสักครู่ |
| quota | no minutes left and no credits that can pay | ดูแพ็กเกจ | ใช้ครบ {limit} นาทีแล้ว / สคริปต์นี้ยังอยู่ครบ |
| ended | trial over, on Free | สร้างคลิป | ครบ 7 วันแล้ว ตอนนี้เป็นแผน Free / ยังสร้างได้ {min} นาที ใน 30 วัน คลิปละไม่เกิน 2 นาที |
| too long | longer than one clip may be on this plan | disabled | คลิปนี้ยาวประมาณ {n} นาที / แผนนี้ทำได้คลิปละไม่เกิน {max} นาที |
| pressed | at once on press | กำลังสร้าง (disabled) | เริ่มทำคลิปให้แล้ว / กำลังเปิดหน้าถัดไป |
| failed to load | page data did not arrive | ลองอีกครั้ง | โหลดหน้านี้ไม่สำเร็จ / สคริปต์ที่พิมพ์ไว้ยังอยู่ |
| failed to start | the server refused or the net dropped | สร้างคลิป | the server's own Thai message; without one: ยังเริ่มไม่ได้ / กดอีกครั้งได้เลย ไม่คิดซ้ำ |

Known refusals get their own words: three clips already running "ทำพร้อมกันได้ 3 คลิป / รอให้เสร็จสักคลิปก่อน"; maintenance
"กำลังอัปเดตระบบ / อีกไม่กี่นาทีลองใหม่ได้เลย"; the estimate changed (409 `render_receipt_changed`): the page loads its data again, works
out the numbers again and asks for one more press. The same refusal twice in a row counts as "failed to start", so it never loops.

The number of clips is only counted when `MINUTE_QUOTA` is off, which production does not use. Then, and only then: quota also when no
clips are left, words "ใช้ครบ {clipLimit} คลิปแล้ว", and "ended" reads "ยังสร้างได้ {clips} คลิป รวม {min} นาที ใน 30 วัน".

### Before credits are spent: one question

Shown only when the clip would spend credits (ADR 0072). Never for minutes inside the plan or for trial images. In practice a
paid account sees it for nearly every clip made from the first six examples, because they use AI images: about 6 credits for the
sample words, about 22 for 45 seconds of AI pictures. Clips from stock or drawn examples start in one press.

- Title "คลิปนี้ใช้ {c} เครดิต". Lines, only those that apply: "ภาพ AI ประมาณ {i} ภาพ ใช้ {x} เครดิต", "นาทีเกินแพ็กเกจ {k} นาที ใช้ {y}
  เครดิต", "ทำเสร็จแล้วจะเหลือ {left} เครดิต".
- Main button "สร้างเลย". Link "ใช้ภาพสต็อกแทน ไม่ใช้เครดิต" when only AI images cost credits. Link "กลับไปแก้".
- Not enough credits: title "เครดิตไม่พอสำหรับภาพ AI", line "ต้องใช้ {c} เหลือ {b}", main button "ใช้ภาพสต็อกแทน", link "ดูแพ็กเกจ".

### ปรับเพิ่ม

A sheet with five things that work and three links. Nothing else is in it. Every row starts on its first choice, which means
"leave it as the example has it".

| Row | Choices |
|---|---|
| ภาพ | ตามคลิปที่เลือก, วิดีโอสต็อก, ผสมสต็อกกับภาพ AI, ภาพ AI ทั้งหมด. Those with AI are shown only when the account can use AI images. Any choice but the first also removes the example's motion theme, which would otherwise win (`doodle`, `compare`) |
| จำนวนภาพ | ตามจังหวะเสียง, 4, 6, 8, 12, 16. With "ภาพ AI ทั้งหมด" it never goes above what a trial has left. Hidden while the pictures are drawn |
| เพลง | ตามคลิปที่เลือก, ไม่ใส่เพลง, then the list from `/api/music` with a listen button per track |
| ความเร็วเสียง | ตามคลิปที่เลือก, ช้าลง 0.9, ปกติ 1, เร็วขึ้น 1.1, เร็ว 1.2 |
| เปลี่ยนภาพ | ตามคลิปที่เลือก, ค่อยๆ เปลี่ยน (`dissolve`), ตัดทันที (`cut`) |

Links, with the script and the chosen example carried along: "ใส่พิธีกร AI" and "ใช้เสียง ElevenLabs" (old editor), "ดูสไตล์ทั้งหมด"
(`/styles`). "มีคลิปอยู่แล้ว" goes to the old editor in upload mode, also with script and example. A trial that has not exported
yet cannot start from its own clip (existing rule): there "มีคลิปอยู่แล้ว" shows "คลิปแรกเริ่มจากสคริปต์ก่อน คลิปต่อไปใช้คลิปของคุณได้".

### เปลี่ยนเสียง and ช่วยเขียนให้

- Voices: the 15 from `src/lib/gemini-voices.ts`, each with a listen button that plays a stored sample ("สวัสดีค่ะ นี่คือเสียงที่จะเล่าเรื่องในคลิปของคุณ",
  "ครับ" for male voices). A voice without a stored sample has no listen button. Listening costs the account nothing.
  When the account's brand has its own voice, that voice is first and chosen: "เสียงแบรนด์ของฉัน".
- "ช่วยเขียนให้" opens in place: "อยากเล่าเรื่องอะไร", one line of text, lengths 30 or 60 วินาที, button "เขียนให้เลย". The answer goes
  into the box and can be undone once ("เอาของเดิมกลับมา"). Uses `POST /api/scripts/generate` with `mode:"quick"`; `hookText`, `bodyText`
  and `ctaText` are joined with a line break, empty ones and blank lines left out. A clip from these words is saved with
  `narrativeSourceKind: "ai-script"`, also after small edits; replaced words or an example's words are `"creator-script"`. Trial: "เหลือ {n} จาก 3 ครั้ง".
  Not allowed or used up: "ใช้ตัวช่วยเขียนได้ในแผน Pro", link "ดูแพ็กเกจ", and "ใช้สคริปต์ตัวอย่าง" which puts the example's words back.
  Accounts with Hero Script also get the link "เขียนแบบละเอียด" to `/hero-script`.

### Waiting page: states and words

| State | When | Heading | Under it |
|---|---|---|---|
| queue | not started | อยู่ในคิวแล้ว ไปพักได้เลย | อยู่ในคิว เริ่มเองเมื่อถึงลำดับ |
| working | running, under 10 minutes | กำลังทำคลิป ไปพักได้เลย | the four steps |
| long | running for 10 minutes or more | คลิปนี้นานกว่าปกติ | ยังทำอยู่ ไม่ต้องรอหน้านี้. With a presenter from the start: คลิปที่มีพิธีกร AI ใช้ 15 ถึง 25 นาที (the number today's `RenderingScreen.tsx` gives) |
| offline | the browser lost the net | เน็ตหลุด คลิปยังทำอยู่ | ฝั่งเราทำต่อให้ ต่อเน็ตแล้วอัปเดตเอง. Link "ลองเชื่อมต่ออีกครั้ง" |
| failed | failed | by step, see below | เวลาที่ใช้คืนให้แล้ว, only when the answer says `refunded`. กำลังคืนเวลาให้ while it is not there yet |
| canceled | stopped | หยุดทำคลิปนี้แล้ว | สคริปต์ยังอยู่. Button "กลับไปที่สคริปต์" |
| done | finished | คลิปเสร็จแล้ว | opens the clip by itself after 1.2 s when the page is in view |
| not found | unknown job or someone else's | ไม่พบคลิปนี้ | link "คลิปของฉัน" |

- Steps: สร้างเสียงพากย์ · แบ่งฉากตามจังหวะเสียง · หาภาพให้แต่ละฉาก · ประกอบคลิป ใส่เพลงและซับ. Jobs steps map: `tts` 1; `captions` 2;
  `keywords`, `stock` 3; everything later 4. Running without a step yet: step 1. Waiting for an uploaded file (`waiting_import`, `import`):
  the queue heading with "กำลังรับไฟล์คลิปของคุณ".
- Always: "ผ่านไป {n} นาที" (under one minute: "เพิ่งเริ่ม"), "ปกติใช้ 3 ถึง 6 นาที", "ปิดหน้านี้ได้เลย คลิปจะไปรอที่คลิปของฉัน". Never a percentage,
  never "แป๊บเดียว".
- Quiet links "ทำอีกคลิปหนึ่ง" and "ยกเลิก". Cancel asks "หยุดทำคลิปนี้ไหม / ถ้าหยุดตอนนี้ ต้องเริ่มทำใหม่ตั้งแต่ต้น", main "ทำต่อ", link "หยุดเลย".
  When the server says it is too late (409 `not_cancelable`), the page asks for the job again at once and shows what it finds; still
  running: "หยุดไม่ทันแล้ว คลิปใกล้เสร็จแล้ว".
- Failed headings: step 1 "ทำเสียงไม่สำเร็จ", 2 "แบ่งฉากไม่สำเร็จ", 3 "หาภาพไม่ครบ", 4 "ประกอบคลิปไม่สำเร็จ", each with "ลองใหม่ได้เลย". When
  `classifyFailure` gives anything but `generic`, the text of `failureViewCopy` is shown under the heading. Buttons "ลองอีกครั้ง"
  (same project, new request) and "แก้สคริปต์" (`/dashboard?from=<projectId>`: Create with script and tile filled in).

### Everywhere in the new look: lamp, slip, tab title

- A red lamp beside "คลิปของฉัน" in the menu while a clip is being made.
- A slip under the bar when one is finished: "คลิปเสร็จแล้ว ดูคลิป". It opens `/video-editor?projectId=…` until step 4. It goes away when
  pressed, closed, or when the clip was opened in any other way, also on another device. Changed after the test on the live site
  (2026-12-24): only the clip that was finished last is news. An older one never comes up behind it; it stands in คลิปของฉัน under
  "ยังไม่ได้ส่งออก". Failures are all told, one at a time.
- **"Opened" means `lastOpenedAt` is more than 5 seconds after `finishedAt`** (the finishing job itself writes it within a moment).
  Three places send the existing `PATCH /api/editor-projects/:id` with `touchLastOpened: true`: the slip when pressed, the waiting page when it
  opens the clip, and, in the new look only, the editor, 6 seconds after both are true: the project is open and its clip is finished. The first two also
  remember the job id in this browser, which covers those first seconds.
- Browser tab: "กำลังทำคลิป | HERO AI Creator Studio" and "คลิปเสร็จแล้ว | …"; the second only for a clip that was finished after every clip that is being made had started. No e-mail.
- A failed clip: "คลิปทำไม่สำเร็จ ดูว่าเกิดอะไร", opens the waiting page.

## Architecture

- `src/lib/create-page.ts`: pure rules and words. Tile list, which tiles an account gets, page state, cost line.
- `src/lib/create-page.server.ts` with `GET /api/create-page` (what the page needs) and `POST /api/create-page/prepare`
  (makes the project). `prepare` does in one request what the page would otherwise do in four, and is the only caller that
  may open example styles to a trial. The browser then posts the job to the existing `POST /api/videos/jobs`.
- `_v2/create-job-body.ts`: the one place that turns a draft into the job request, used by the editor, Create and the waiting page.
- **One mark in the draft, `createTile`**, says that Create made this project and with which tile (`last` for the last look). An editor
  save keeps it. The shared builder turns it into `startedFrom: "create"` in the job request, so a retry on the waiting page and a first clip
  that goes on in the old editor also keep the example's look. No other place writes `startedFrom`.
- `canSeeNewLook(user)` in `src/lib/studio-look.server.ts`: the one server answer to "may this account see the new look".
- `src/lib/wait-view.ts`: pure, job answer in, words out. `GET /api/videos/jobs/active` feeds lamp, slip and title.
- `src/components/create/`, `src/components/making/`: the pages. Styles stay under `.pk`, colours are the `--pk-*` variables.
- No database change. No change to the worker, prices, credits, MCP tools or admin.

## Tasks

Branches from the latest `origin/main`, worktree through Orca. Three PRs, in this order: **A** tasks 2, 4, 5 (server, nothing
visible); **B** tasks 3, 6, 7, 8 (Create); **C** tasks 9, 10, 11 (waiting). B starts from A's branch and C from B's, or from `main` once
the one before is merged. Until C is live, Create opens `/video-editor?projectId=…` after the press. Each PR: CI green, then Mew decides
about merge and deploy.

Every task that adds a check registers it itself in `package.json` and `.github/workflows/ci.yml`; those two files are therefore part of
each task below, also where they are not named. Tasks that share a worktree run one after the other.

### 1. Real clips of the six examples (paid, session model)

- [ ] Read the present credit balance and note it. Expected: 0 to 6 credits per clip, about 25 for all six. Make one clip per tile of the first six, with exactly the words of the tile
  table and voice Aoede, through the studio connector on Mew's account. Preview only, no export.
- [ ] `coffee-comic`: make it with `clip-comic-story`. If it does not look like the example, try at most one other published
  comic style.
- [ ] Put each result beside its example and show Mew. Pass = a stranger would say "same kind of clip": picture style,
  subtitle style, pace. A tile that fails does not ship: its example is replaced by the real result, or by another tile, Mew chooses.
- [ ] Ask in the same message whether the short sample words (clips of about 6 to 12 seconds) are good, or longer ones are wanted.
- [ ] Write in this file: tile, style, credits used, pass or fail. No job ids, no account names.

Limit for tasks 1 and 6 together: ฿100 and 120 credits. Stop and ask before going over.

### 2. One builder for the job request (no behaviour change)

Files: new `_v2/create-job-body.ts`; `_v2/useV2Job.ts`, `_v2/useV2Project.ts`; new `scripts/verify-create-job-body.ts` + `package.json` + `ci.yml`.

- [ ] First, with the code as it is, record what `submit()` posts for at least 14 drafts through
  `scripts/editor-project-job-runtime-harness.ts`: stock, automix in each preset, AI images, admin and customer, motion theme,
  own footage, upload with one and with several clips, presenter, each voice engine, user music, no music, voice speed. Save as a fixture.
- [ ] Move the building into `buildCreateJobBody(input: CreateJobInput): Record<string, unknown>` where `CreateJobInput` names
  only the fields it reads. Network calls (reusable image count) stay in the hook and are passed in as numbers.
- [ ] Add `createJobInputFromDraft(draft, account): CreateJobInput` for callers that have a stored draft and no hook, using the
  same defaults as `useV2Project`. Test: draft → hook → body equals draft → function → body for every fixture.
- [ ] Bodies equal the fixture byte for byte (ignoring `idempotencyKey`). `verify:editor-job-runtime`, `verify:render-receipt` pass.
- [ ] Draft field `createTile` (one of the ten tile ids or `last`; any other value is dropped), in the draft type and carried through an
  editor save the way `createdVia` is (`_v2/useV2Project.ts`), in all three places: `buildDraft`, `applyDraft`, and cleared in "new project". With it the builder adds `startedFrom: "create"`.
  Nothing writes the field yet, so no request changes. Test: load, edit, save in the hook harness, the field is still there; without it no `startedFrom`; "new project" after a
  Create project has no `createTile`.

### 3. Frame for the two pages, and named test accounts

Files: `src/lib/studio-look.ts`, `src/lib/studio-look.server.ts` (from task 4), `poster/poster-header.tsx`, `poster/poster-menu.ts`, `poster/poster.css`,
`dashboard-layout.tsx`, `docs/ops/studio-new-look.md`, `scripts/verify-studio-look.ts`, `scripts/verify-studio-look-browser.mts`.

- [ ] `STUDIO_NEW_LOOK_ACCOUNTS`: comma-separated account ids that also get the new look while `STUDIO_NEW_LOOK=team`. Unset = as
  today. Off switch wins. It changes looks only. Never write a real id in the repo. The rule goes into `canSeeNewLook`, so the menu, the
  page data and the jobs route agree.
- [ ] Look for a path: on `/dashboard` and `/making/*` the bar stands on red as in the design, the row under the bar is gone,
  `TrialBanner` and `ProductUpdateBanner` are not shown and `FirstClipConvertPrompt` stays closed. Old look: all as today.
- [ ] Menu: `/making` belongs to "สร้าง". Row words on the remaining pages: `/dashboard` "สร้างคลิป", `/video-editor` "ตัดต่อแบบละเอียด".
- [ ] Browser check: page inside still mounts once when the look arrives; a customer sees no difference on `/dashboard`.

### 4. The chosen example survives the first clip (high risk)

Files: `src/lib/style-community-access.ts`, `src/lib/style-community-contract.ts` (list of reasons), `src/lib/style-community.server.ts`,
`src/app/api/videos/jobs/route.ts`, new `src/lib/studio-look.server.ts`, `src/app/api/user/me/route.ts` (uses it, same answer), new
`scripts/verify-create-first-clip.ts`; `verify-trial-first-clip-path.ts`, `verify-style-community-wave1.ts` extended.

- [ ] `canSeeNewLook(user): boolean`, moved out of the inline check in `api/user/me/route.ts` without changing what it answers.
- [ ] `evaluateStyleCommunityItemAccess({ item, viewer, exampleClip? })`: with `exampleClip: true` an active trial may use a PRO item
  that has an external cost, reason `allowed_trial_example_clip`. No effect for Free, suspended, signed out or unpublished.
  `applyStyleCommunityItemToProject` passes it on. The public apply route and MCP never send it; a test proves both still refuse.
- [ ] Jobs route, only when the body says `startedFrom: "create"` **and** `canSeeNewLook(user)` (else, or with any other value, it is ignored):
  1. `ensureFirstClipProjectSpine` is not called, so look, subtitles and voice of the example stay.
  2. a trial's picture source is not forced to AI images; the source in the request is used.
  3. what a trial may do with its images depends on the source:

  | Source | No images left | Some left |
  |---|---|---|
  | stock, drawn, none | starts | starts, nothing capped |
  | mix with AI (`auto-mix`, AI weight above 0) | refused, same 403 as today | `maxAiImages` = the smaller of asked and left; `targetClipCount` untouched |
  | AI only (`kie-image`) | refused, same 403 as today | `targetClipCount` = the smaller of asked and left; not given = left |

  The existing rule that a trial's first clip cannot be its own upload stays.
- [ ] Route tests on a throwaway database, for trial, new paid account and account with a finished clip, with one style without a pack and
  one with a pack (comic): with `startedFrom` the project's `projectLookJson` and `brandSubtitleDefault` are the same before and after; every
  row of the table above. Without `startedFrom`, and with it on an account that may not see the new look, every one of today's outcomes is the same.
- [ ] `startedFrom` gives nothing a person could not have: a trial can never use more than its eight images. Test it, also for the mix.

### 5. What the page needs, and making the project (high risk)

Files: new `src/lib/create-page.ts`, `src/lib/create-page.server.ts`, `src/app/api/create-page/route.ts`,
`src/app/api/create-page/prepare/route.ts`, `scripts/verify-create-page.ts`,
`scripts/fixtures/create-example-styles.json`; `src/lib/editor-follow-up.server.ts`, `src/lib/editor-follow-up.ts`,
`src/lib/style-community.server.ts` (share, do not copy).

`GET /api/create-page?from=<projectId>` answers:

```ts
type CreatePageData = {
  state: "ready" | "quota" | "ended";
  plan: string;                           // for the "too long" rule of buildReceipt
  tiles: {
    id: string; kind: "example" | "last"; name: string; short: string; script: string; locked: boolean;
    // everything the cost line needs, read from the style (for "last": from the project's draft)
    // weights as RenderReceiptDialog has them: AI only is { 0, 0, 1 }, mix is PRESET_WEIGHTS.recommended, drawn is all 0
    pictures: { source: "stock" | "automix" | "kie-image" | "drawn"; weights: { video: number; photo: number; ai: number } };
    pictureCount: number | null;          // null = ตามจังหวะเสียง
    voiceSpeed: number;                   // same rule as applying a style: its pace, else the brand voice's speed, else 1
    media: { smallClip: string | null; bigClip: string | null; smallPicture: string | null; bigPicture: string | null };
  }[];
  selectedId: string;
  minutes: { limit: number; left: number };
  clips: { limit: number; left: number } | null;   // null while MINUTE_QUOTA is on
  maxClipMinutes: number;
  credits: { left: number; reserved: number } | null;   // null when credits are not live
  perImageCredits: number;
  minuteCreditRate: number;
  aiImages: { paidBy: "trial"; left: number; limit: number } | { paidBy: "credits" | "none" };
  voice: { engine: "gemini" | "elevenlabs" | "omnivoice"; id: string | null; label: string };
  scriptHelp: { allowed: boolean; left: number | null; heroScript: boolean };
  brand: { name: string; logoUrl: string | null } | null;
  ownClipAllowed: boolean;
  resume: { projectId: string; script: string; tileId: string } | null;   // tileId = the draft's createTile
};
```

`POST /api/create-page/prepare` takes `{ attemptId, tileId, script, scriptFromAi, voice?, adjust?, projectId?, target, lookupOnly?, telemetrySession? }`,
`target` = `job | editor | upload`, `adjust` = `{ pictures?, pictureCount?, music?, voiceSpeed?, transition? }` (a row left on its first choice is
not sent), and answers `{ projectId, draft, notices: string[] }`, or `{ projectId, jobId }` when this attempt already has a job.

- [ ] Both answer 404 unless `canSeeNewLook(user)`. Signed out 401. Suspended 403.
- [ ] Order inside `prepare`: look for a job of this attempt (its `idempotencyKey` is `create-<attemptId>`; found = answer its `jobId`, change nothing);
  read the account's rights again; build the draft **from the editor's default draft plus the script, every time, never on top of an older draft**;
  apply the style with `exampleClip: true` (only for the fixed list of example styles); write voice and ปรับเพิ่ม; pick the music track; write
  `createTile`; return the draft.
- [ ] The rule for the voice speed (today inside `applyStyleCommunityItemToProject`) becomes one small function that the page data and the apply function both use.
- [ ] Every input is checked against a closed list or a range: tile id, voice id, pictures, count 1 to 60, speed 0.85 to 1.25,
  transition, music track that exists and is a system track or this account's own. Script 1 to 20,000 characters for `job`. For `editor` and
  `upload` it may be empty and stays empty: the style's own sample script, which applying a style puts into an empty project, is taken out again.
  For `upload` the mode is set last, because applying a style sets it to `script`.
- [ ] **Pressing twice, or again after the net dropped:**
  1. The project id comes from account and `attemptId`, the way `followUpProjectId` does it, so the same attempt gives the same project.
  2. The job key comes from `attemptId`, and the page keeps the exact job body it sent (in `sessionStorage`, so a reload keeps it too).
  3. No answer, 429 or 5xx = not known whether it started: the next press posts the **same body with the same key**, without `prepare`. This is the
     rule `submit()` has today (`retryAmbiguous`).
  4. **An attempt without an answer keeps its `attemptId` and its key, also when the person changed something.** The changed request goes through `prepare` and out under the
     same key. One key can never make two jobs: 409 `idempotency_conflict` means the first request did start, so the page asks for its job and opens its waiting page. What the
     person changed stays in the box for the next clip.
  5. A new `attemptId` comes only after a definite refusal other than `idempotency_conflict`, or after a job was opened. After a refusal it sends the earlier `projectId`, so no
     second project is left behind.
  6. After a reload with an attempt that has no answer, the page asks with `lookupOnly: true`: `prepare` answers `{ jobId }` or `{ jobId: null }` and writes nothing.
- [ ] `projectId` is accepted only for an own project that has `createTile`, no finished clip and no job waiting or running. Otherwise a new project is made.
- [ ] **The number of pictures shown is the number made.** For AI-only pictures `prepare` writes `targetClipCount` = `estimatedAiImages` of `buildReceipt` for this script and speed
  (or the number chosen under จำนวนภาพ), on a trial never above what is left. Without it the route gives a trial all eight images for a clip of eight seconds. Paid accounts too, so that
  the credits in the question match the clip. For a mix the builder's `maxAiImages` does this already. The route's own rule for a missing number stays as it is.
- [ ] AI images on a trial also follow the table in task 4 and the "none left" rule of `create-page.ts`.
- [ ] `last`: source is the newest own project with a finished clip (preview done or exported). When its style is still open to the account
  (asked with `exampleClip: true` when it is in the fixed list), apply that style again and lay the person's own voice, music, subtitles, speed,
  transition and picture choices over it. Otherwise use what the follow-up function already rebuilds, taken out of `createEditorFollowUp` into a shared
  function that takes the project in either state and has an option `keepAiImagesAndSpeed`, off by default: the old look's "ทำคลิปต่อ" gives exactly what it gives
  today (its own test), the Create page turns it on. Hero Voice is kept when the account may still use it, else the account's normal voice. AI images no longer
  available: use stock and return the notice "แบบเดิมใช้ภาพ AI ตอนนี้ใช้ภาพสต็อกแทน". Presenter or own-clip projects: skip to the newest
  that has neither; none left means no such tile.
- [ ] `style_applied` telemetry: once per project, when `prepare` made the project with an example style, with the same name, source, key
  (`style_apply:<projectId>`) and session check as the public apply route. Not for `last`. Rebuilding the same project writes nothing new.
- [ ] Fixture `scripts/fixtures/create-example-styles.json` with the four recipes that live only in the database (`clip-tiktok-affiliate-unboxing`,
  `clip-salaryman-wealth-formula`, `clip-value-vs-price-battle`, `clip-technician-3-tips-authority`), copied from the studio connector's `get_style_detail`:
  published recipe, tier, cost flag and sample script only, no usage numbers. The test fails when one of the ten tiles has no style, so a missing one cannot hide.
- [ ] Tests on a throwaway database: every row of the tile table for paid, grant, trial with 8, 3, 2 and 0 images, Free, team; every
  page state, with `MINUTE_QUOTA` on and off; `doodle` first and then another tile on the same project leaves no motion theme; a new script gives a new
  headline; another person's project id refused; each of the ten tiles and `last` gives a job body that the jobs route accepts, and
  `buildReceipt` fed from `CreatePageData` gives the same minutes as the route for each of them, also for an account whose brand voice has another speed; the AI images
  it shows equal the `targetClipCount` or `maxAiImages` in the request.

### 6. Pictures, drawings and voice samples

Files: `public/create/**`, new `scripts/build-create-media.mjs`, `src/components/create/things.tsx`, `scripts/verify-create-media.ts`.

- [ ] Sources: for the six, the approved clips (address in `~/.heroai-ops/redesign-2026-12/step3/media-sources.md`), or the
  result of task 1 where Mew chose it. For the four, `https://studio.heroaiengine.com/style-previews/<slug>.mp4`, showing the part without the black card.
- [ ] Names are fixed: `/create/<tileId>/small.mp4`, `big.mp4`, `small.jpg`, `big.jpg`; `/create/voices/<voiceId>.mp3`; the drawings are code. For the
  tile `last` there are no files: it shows the project's own cover when that still exists, else the first line of its script on paper.
- [ ] Per tile: small clip without sound, 9:16, at most 200 KB; big clip at most 900 KB; two still pictures at most 40 KB each.
  Made with ffmpeg by the script, so they can be made again.
- [ ] Drawings (box, sail, jar, cup, ship, kettle, and the printer man for the waiting page) taken from the design files as they are.
  The four tiles for Free (`news`, `doodle`, `compare`, `tips`) use the box.
- [ ] 15 voice samples, at most 60 KB each, made with the live Gemini voice. This needs the managed key: ask Mew first, where to run it.
- [ ] `git add -f` for `.jpg`. Check: every tile and voice has its files, none above its limit. `src/proxy.ts` stays as it is: `mp4` and `jpg` open
  without sign-in already, voices are only played on a page that needs sign-in.

### 7. The Create page

Files: `src/app/(dashboard)/dashboard/page.tsx` (only chooses), new `src/components/dashboard/classic-dashboard.tsx` (today's page, moved
unchanged), new `src/components/create/*`, `scripts/verify-create-browser.mts`.

- [ ] Everything under "Create: what is on it", "Tiles", "states and words" and "one question". The cost comes from `buildReceipt`, never its own sums,
  fed with `estimateScriptPacedDurationSec(script, { ttsSpeed })` and the fields of `CreatePageData`.
- [ ] Press: the button changes within 100 ms; then `prepare`; then the job request, built by `buildCreateJobBody` from the draft that came back, with the minutes
  the page shows (`confirmedMeteredMinutes`); then the address from `src/components/create/after-start.ts`, one function that gives `/video-editor?projectId=…` until task 9 changes it to `/making/<jobId>`. If that draft would cost more credits than the page showed, the credits question comes (again)
  before anything is sent. A failure anywhere puts the button back and keeps everything on the page. The second press follows the six rules in task 5. Two browser
  checks, each ending with one job: the net is cut after the job was accepted, then pressed again; the first request is held back, the script is changed, pressed again, then the first
  one is let through.
- [ ] The credits question is its own component (`src/components/create/credit-question.tsx`); the waiting page uses it too.
- [ ] Script, tile, voice and ปรับเพิ่ม are remembered in this browser per account until a clip starts, so a visit to another page or a
  reload loses nothing. `?from=` wins over it.
- [ ] A person on the old look never downloads the new page's pictures, and the old page never flashes before the new one.
- [ ] Small clips start after the page is quiet; none with reduced motion or data saver. Only the chosen big clip loads. Arrow keys move
  between tiles, the choice and the cost line are read out, everything pressable is at least 44 px.
- [ ] Button and cost line in view without scrolling at 1440×900, 1366×768, 1280×600, 1366×411, 390×844, 390×664 and 360×640, in every
  state. Below 560 px height they stick to the bottom edge.
- [ ] Browser check runs every state from fixed answers and saves a picture of each.

### 8. ปรับเพิ่ม, voices, writing help, own clip

Files: `src/components/create/{more-sheet,voice-sheet,script-help}.tsx`, `src/components/create/create-page.tsx`, `scripts/verify-create-browser.mts`.

- [ ] As in "ปรับเพิ่ม" and "เปลี่ยนเสียง and ช่วยเขียนให้". Every row in the sheet changes the request; the test reads the posted body for each choice.
- [ ] Changing pictures or number changes the cost line at once.
- [ ] Links to the old editor go through `prepare` with `target` `editor` or `upload`, so nothing typed is lost; they also work with an empty box. The project
  carries `createTile`, so a first clip that is finished there keeps the example's look.
- [ ] Only one sound at a time; closing a sheet stops it. Esc closes, focus returns to the button that opened it.

### 9. The waiting page

Files: `src/components/create/after-start.ts`, new `src/app/(dashboard)/making/[jobId]/page.tsx`, `src/components/making/*`, `src/lib/wait-view.ts`, `src/app/api/videos/jobs/[id]/route.ts`,
`scripts/verify-wait-view.ts`, `scripts/verify-making-browser.mts`.

- [ ] `src/components/create/after-start.ts` now gives `/making/<jobId>`; the browser check of Create follows the press to the waiting page.
- [ ] The job answer also has `startedAt`, and for a failed or canceled job `refunded` and `refundPending` from `deriveSettlementFields`. Nothing else in it changes. The page keeps
  asking every 5 s while a failed job is not yet `refunded`, at most 2 minutes. After that "กำลังคืนเวลาให้" stays only when the answer says `refundPending`; with neither, no line about time.
- [ ] Tile, first script line and presenter come from the existing `GET /api/editor-projects/:id` (`createTile`, `script`, `useAvatar`), asked once.
- [ ] `waitView(job, { now, online }): WaitView` gives every state and word above. Tests for each row, both edges of 10 minutes, presenter,
  unknown step.
- [ ] The printer rolls colour over the chosen example's picture; for "last" or an unknown style over the first script line on paper.
  Still with reduced motion.
- [ ] Asks every 5 s in view, 30 s hidden, slower after three failures, with `createClientPoller`. Offline and back by itself.
- [ ] Retry builds the request from the stored draft (`createJobInputFromDraft`, so `startedFrom` comes along when `createTile` is there), with minutes worked out anew, a new
  key, same project. The key is kept until there is an answer, as in task 5. It asks the credits question whenever the retry would spend credits. Test: a new account's failed first
  clip, tried again, still has the example's look and its own picture source.
- [ ] When the job is done: remember the job id in this browser, send `touchLastOpened`, open the clip after 1.2 s.
- [ ] Old look: straight to the editor. `emitFirstClipRenderActive` stays true while the page is open.

### 10. Lamp, slip and tab title

Files: new `src/app/api/videos/jobs/active/route.ts`, `src/components/layout/poster/{clip-lamp,clip-slip}.tsx`, `src/lib/use-active-clips.ts`,
`poster-header.tsx`, `_v2/useV2Project.ts` (one call), `scripts/verify-active-clips.ts`, `scripts/verify-studio-look-browser.mts`.

- [ ] Answer: `{ making, ready, failed }`, each `{ jobId, projectId, title, at }`, own `create` jobs only, at most 5 each. `ready` = finished in the last 24
  hours and the project not opened since (see "Opened" above: `lastOpenedAt` at most 5 seconds after `finishedAt`). `failed` = in the last 24 hours, newest job of its project.
  Reads no large columns; two indexed queries at most.
- [ ] Asked once per page load, then every 15 s only while something is being made and the tab is in view. Nothing at all in the old look.
- [ ] Closed, pressed and already shown slips are remembered in the browser by job id. No slip for the clip whose waiting page is open, nor for the project that is open in the editor.
- [ ] The editor, in the new look only, sends `touchLastOpened: true` once, 6 seconds after both are true: the project is open and its clip is finished. The old look sends nothing new.
- [ ] Tests with a job finished through the real `finishJobWithTransition` on a throwaway database: right after it the clip is in `ready`; after the touch it is not; after an editor
  save it is not. The touch alone does not raise the draft's revision.

### 11. Counting, written guide, last checks

Files: the event calls in tasks 7 to 10, `docs/ops/studio-new-look.md`, `STATUS.md`, `ci.yml`, `scripts/clip-download-funnel.sql` (read, change only if wrong).

| Event | When | Carries |
|---|---|---|
| `create_page_viewed` | page data shown | page state, tile group |
| `editor_create_engaged` | first real touch: tile, typing, voice, sheet | what was touched |
| `editor_create_pressed` | press that goes to the server | tile, uses AI images, asks credits |
| `editor_create_refused` | server or page said no | reason code |
| `create_more_opened`, `create_more_changed` | sheet | row name |
| `create_script_help_used` | words arrived | length asked |
| `making_viewed`, `making_canceled`, `making_retried` | waiting page | state, step |
| `clip_slip_pressed` | slip | ready or failed |

- [ ] What must stay true in `/admin` → Insights, without changing the report: (a) **editor sessions** counts any name that starts with `editor_`, so a session
  that only opened Create must not count and one that touched it must; that is why only the first real touch and later carry the prefix. (b) **"เปิดหน้าตัดต่อ"** in the
  funnel counts the exact name `editor_opened`, which only `/video-editor` sends, plus everyone who started a job or finished a clip. People who touch Create and leave are
  missing there. That is accepted and written in the guide; never send `editor_opened` from Create. Test (a) with the report's own filter.
- [ ] No script, topic, title or file name in any event. A test reads every event the browser checks sent.
- [ ] `docs/ops/studio-new-look.md`: the table of new and old parts, `STUDIO_NEW_LOOK_ACCOUNTS`, how to go back, and one known gap: when the database is so busy that finishing a job is
  tried again for more than 5 seconds, that clip gets no slip; it is still in คลิปของฉัน.

### 12. A real free trial, on the live site (session model, after Mew has deployed)

- [ ] Mew names one account that is on a real free trial; its id goes into the server's `STUDIO_NEW_LOOK_ACCOUNTS`, never into the repo. Changing the server needs Mew's yes in
  that message.
- [ ] On a computer: one AI example from Create to the preview. Check the look against the example (task 1 went through the connector, this is the real path), the number of trial images
  before and after, the lamp and the slip from another page.
- [ ] On a phone: one stock or drawn example (`ภาพ` → `วิดีโอสต็อก` when the account still sees the first six), same checks.
- [ ] Write the result in this file: pass or fail per point, no ids.

## Global Constraints

- Live site with paying customers. An account on the old look must see and get exactly what it gets today: same pages, same requests, same refusals.
- Do not touch: rendering, the worker, credit prices, plan prices and offers, MCP tools, admin, the AI Templates menu entry, card and events.
- `STUDIO_NEW_LOOK` keeps `team` as its only value. No value for customers before 2 January 2027.
- No database change.
- A trial never gets more than its eight AI images. Credits are never spent without the question in this plan.
- Never show a percentage of progress, "แป๊บเดียว", or a time shorter than "3 ถึง 6 นาที".
- Nothing on the page may look pressable without doing something.
- No promotion on Create or on the waiting page.
- Thai words exactly as written here. Sentences without dashes.
- Colours: `--pk-red #ff3d1f` (never text on cream), `--pk-red-deep #d92c10`, `--pk-action #00d5c8` (one main button per screen), `--pk-ink #0b0b0b`,
  `--pk-paper #fff8ee`. Heading Mitr 700, reading Anuphan. No violet inside `.pk`. Text at least 16 px, contrast at least 4.5:1, targets at least 44 px.
- The repository is public: no customer data, account ids, job ids, keys or names in code, tests, plans or PR text.
- A new import in the editor job routes can break CI's editor harnesses while `tsc` stays green: run `verify:editor-job-runtime` after every such change.
- CI runs Node 22; this PC has Node 24.

## Assurance and Budget

- Profile: high-assurance
- Risk: high, because tasks 4 and 5 change who may use paid AI images and take text from people, and task 7 can spend credits
- Automatic fix rounds per task: 5
- Maximum subagent runs: 40
- Concurrency: fill only live harness slots; never two tasks that share a file. The one exception is `package.json` and `ci.yml` between different worktrees, merged when the branches meet
- Usage checkpoints: before execute, after each frontier wave, before final gate
- Money: at most ฿100 and 120 credits, tasks 1 and 6 only

## Execution Directive

| # | Task | Agent | Mode | Blocked by | Review gates |
|---|------|-------|------|-----------|--------------|
| 1 | Real clips of the six examples | (session model) | inline | — | Mew compares result and example |
| 2 | One builder for the job request | mew-worker-heavy | subagent | — | build+test, code review |
| 3 | Frame and named test accounts | mew-worker | subagent | 4 | build+test, code review |
| 4 | The example survives the first clip | mew-worker-heavy | subagent | 2 | build+test, code review, security review |
| 5 | Page data and making the project | mew-worker-heavy | subagent | 4 | build+test, code review, security review |
| 6 | Pictures, drawings, voice samples | mew-worker | subagent | 1 | build+test, code review |
| 7 | The Create page | mew-worker-heavy | subagent | 3, 5, 6 | build+test, code review, session model compares pictures with the design |
| 8 | ปรับเพิ่ม, voices, writing help, own clip | mew-worker | subagent | 7 | build+test, code review |
| 9 | The waiting page | mew-worker-heavy | subagent | 7 | build+test, code review, session model compares pictures with the design |
| 10 | Lamp, slip, tab title | mew-worker | subagent | 9 | build+test, code review |
| 11 | Counting, guide, last checks | mew-worker | subagent | 8, 10 | build+test, code review |
| 12 | A real free trial on the live site | (session model) | inline | 11, and Mew's deploy | Mew sees the result |

After task 11: whole-branch review and security review over the three PRs. Task 12 waits for Mew's deploy and does not hold up the hand-over.
Run in parallel where the table allows it: 1 beside 2, then 4; 3 beside 5; 6 once 1 is accepted; 8 beside 9.

## Acceptance Criteria

- [ ] In tests, a trial account with eight images left starts a clip with each of the six examples: one press, the job is accepted, and the project
  still has the look and subtitles of that example afterwards.
- [ ] Real clips from all six examples look like their examples, seen and accepted by Mew.
- [ ] A trial with fewer than 3 images left, and a Free account, see four examples that work and two marked "แผน Pro", and the four start a clip.
- [ ] After a first finished clip, "แบบล่าสุดของฉัน" is first and chosen, and starts a clip with the same voice, picture source, subtitles, speed and music mood; AI images turn into stock only when the account can no longer use them, and the page says so.
- [ ] Inside the plan one press starts the clip. When credits would be spent there is exactly one question with the amount.
- [ ] Each of the five things in ปรับเพิ่ม changes the clip request.
- [ ] Close the waiting page, open another page: the lamp is on, and the slip "คลิปเสร็จแล้ว ดูคลิป" comes when it is finished and opens the clip.
- [ ] The create button is in view without scrolling at all seven screen sizes and in every state.
- [ ] Create shows its states: no script, loading, failed, quota used, trial ended. The waiting page shows queue, working, long, failed, offline, canceled, done.
- [ ] Pressing twice, or again after the net dropped or the page was reloaded, never makes two clips and never charges twice.
- [ ] A failed first clip, tried again from the waiting page, keeps the look of its example.
- [ ] An account on the old look: `/dashboard`, the editor and the jobs route behave as before. Existing checks keep every assertion they have today; tasks only add to them.
- [ ] No script text or name in the counting events.
- [ ] After Mew has deployed (task 12): one named test account on a real free trial makes a clip from Create to the preview on a computer and on a phone, and it looks like the example.

## Out of scope

- The finished-clip page and the edit page: step 4. Until then the slip opens the editor.
- Choosing any style on Create from `/styles`: step 5. "ใช้สไตล์นี้" there keeps opening the editor.
- Opening the new look to customers: section 9 of the redesign plan, not before 2 January 2027.
- The same loss of look for a first clip started from `/styles` in the old look: real fault on the live site, but it changes what customers get, so it is a separate small fix for Mew to decide.
- E-mail when a clip is finished: Mew chose none.
- A presenter, ElevenLabs or own clip on the new page: old editor.

## Status

interviewed 2026-12-23 | approved: 2026-12-23 | executed: 2026-12-24 (#800, #801, #802, #804) | delivered: 2026-12-24 to the accounts of the team; the real free trial (task 12) is open
