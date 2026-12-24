# The new look and its switch

Redesign plan `docs/plans/2026-12-22-studio-redesign.md`, section 8. The redesign is built page by page
on `main`, and this switch decides who sees it.

## Who sees it

| `STUDIO_NEW_LOOK` in the server `.env` | Who gets the new look |
|---|---|
| not set, or any other value | nobody |
| `team` | accounts in the team list (`isInternalAiTester`, `src/lib/internal-ai-access.ts`), and the accounts named in `STUDIO_NEW_LOOK_ACCOUNTS` |

There is no value for customers yet. The step that opens it to new sign-ups adds one, not before
2 January 2027: AI Templates is being measured until then and its menu entry must not move for customers.

Changing it: edit `.env`, then `pm2 restart ai-content --update-env`. No build. An open page follows on its
next full load.

The switch changes looks only. It never decides access to a page or a feature.

## Named test accounts

`STUDIO_NEW_LOOK_ACCOUNTS` in the server `.env` lists more accounts that get the new look, so it can be
tried with a customer's account (team accounts skip the First-Clip Path and the trial rules).

- Account ids (`User.id` in our database, not the Clerk id and not an e-mail), separated by commas. Spaces
  and empty entries are ignored. An id counts only when it is the same, letter for letter.
- It works only while `STUDIO_NEW_LOOK=team`. Switching the look off switches these accounts off too.
- It gives the look and nothing else: no AI Studio, no admin, and the account keeps its own plan, trial
  and credits. What the new pages themselves do comes with them, for example a first clip from the Create
  page keeps the look of the chosen example.
- Change it like the switch: edit `.env`, then `pm2 restart ai-content --update-env`.
- Never write a real id in the repo.

## What a person can do

- Profile menu, **กลับไปหน้าตาเดิม**: back to the old look, remembered in that browser.
- Old account menu, **ใช้หน้าตาใหม่**: shown only to someone who went back.

## What is new and what is still old

| Part | State |
|---|---|
| Top bar, phone bar, logo, menu words, profile menu | new |
| Row under the top bar (สร้างคลิป, ตัดต่อแบบละเอียด, เขียนสคริปต์ and so on) | temporary, until each section has become one page |
| Frame of Create (`/dashboard`) and the waiting page (`/making/…`) | new: the bar stands on red, no row under it, no trial strip, no product-update strip, no upgrade ask. The past-due strip stays |
| Everything inside a page, including its violet | old, redrawn in steps 3 to 6 |
| `/video-editor` | old, keeps its own full-screen bar |
| `/admin` | old on purpose, not part of the redesign |
| `/docs`, the home page, sign-in, the browser-tab icon | old, changed for everyone in step 7 |

## Where the code is

- `src/lib/studio-look.ts`: the rules. `src/lib/use-studio-look.ts`: what the browser remembers.
- `src/lib/studio-look.server.ts`: `canSeeNewLook`, the server's one answer to who may see it.
- `src/components/layout/poster/`: the frame. Colours are the `--pk-*` variables in `poster.css`.
- `src/components/layout/dashboard-layout.tsx`: both looks share one tree, so a page never remounts
  when the look changes. Keep it that way: a remount in the middle of an edit loses work.
- Checks: `npm run verify:studio-look` and `npm run verify:studio-look-browser`.
  `STUDIO_LOOK_SHOTS=<folder>` also saves a picture of each screen size.
