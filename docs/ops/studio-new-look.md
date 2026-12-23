# The new look and its switch

Redesign plan `docs/plans/2026-12-22-studio-redesign.md`, section 8. The redesign is built page by page
on `main`, and this switch decides who sees it.

## Who sees it

| `STUDIO_NEW_LOOK` in the server `.env` | Who gets the new look |
|---|---|
| not set, or any other value | nobody |
| `team` | accounts in the team list (`isInternalAiTester`, `src/lib/internal-ai-access.ts`) |

There is no value for customers yet. The step that opens it to new sign-ups adds one, not before
2 January 2027: AI Templates is being measured until then and its menu entry must not move for customers.

Changing it: edit `.env`, then `pm2 restart ai-content --update-env`. No build. An open page follows on its
next full load.

The switch changes looks only. It never decides access to a page or a feature.

## What a person can do

- Profile menu, **กลับไปหน้าตาเดิม**: back to the old look, remembered in that browser.
- Old account menu, **ใช้หน้าตาใหม่**: shown only to someone who went back.

## What is new and what is still old

| Part | State |
|---|---|
| Top bar, phone bar, logo, menu words, profile menu | new |
| Row under the top bar (หน้าแรก, ทำคลิป, เขียนสคริปต์ and so on) | temporary, until each section has become one page |
| Everything inside a page, including its violet | old, redrawn in steps 3 to 6 |
| `/video-editor` | old, keeps its own full-screen bar |
| `/admin` | old on purpose, not part of the redesign |
| `/docs`, the home page, sign-in, the browser-tab icon | old, changed for everyone in step 7 |

## Where the code is

- `src/lib/studio-look.ts`: the rules. `src/lib/use-studio-look.ts`: what the browser remembers.
- `src/components/layout/poster/`: the frame. Colours are the `--pk-*` variables in `poster.css`.
- `src/components/layout/dashboard-layout.tsx`: both looks share one tree, so a page never remounts
  when the look changes. Keep it that way: a remount in the middle of an edit loses work.
- Checks: `npm run verify:studio-look` and `npm run verify:studio-look-browser`.
  `STUDIO_LOOK_SHOTS=<folder>` also saves a picture of each screen size.
