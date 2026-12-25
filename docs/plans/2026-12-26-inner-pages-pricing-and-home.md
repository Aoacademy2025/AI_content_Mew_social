# Redesign steps 5, 6 and 7: the inner pages, prices, and the public pages

Goal: a person on the new look never meets an old page on the way from the first visit to the finished clip. Steps 5 to 7 of
`docs/plans/2026-12-22-studio-redesign.md` (sections 3, 4, 5 and 8). Words are defined in `CONTEXT.md`.

Approved by Mew on 2026-12-26: build all of it, side by side, and look at it together when it is done. Step 8 (deleting old pages) is
not part of this: it waits until every customer has moved.

Three deliveries, in this order, each its own PR: **5 inner pages → 6 prices and the founding campaign → 7 public pages.**
No customer sees any of it when it ships.

## The two switches

| Switch | Decides | Values |
|---|---|---|
| `STUDIO_NEW_LOOK` (exists) | signed-in pages, per account | unset, `team` |
| `STUDIO_NEW_HOME` (new, `src/lib/new-home.server.ts`) | public pages, for everyone who opens them | unset = old pages, preview addresses 404 · `preview` = new pages only on `/preview/…`, `noindex` · `on` = everyone, on the real addresses |

Off means off: the old page renders the same HTML, sends the same requests and gives the same refusals as before.

## Which page becomes what

Approved designs (outside the repo) decide position, size, shape and movement. This plan decides words and rules. Pages without a
design of their own (settings, updates, script writing, templates, guide) are composed from the same parts and the same rules.

| Address | New page | Ground |
|---|---|---|
| `/videos` | **คลิปของฉัน**: prints on a line. Finished, being made, failed, draft; download, edit, rename, plan a post, delete; filters that hold something; search in a long list | cream |
| `/styles`, `/styles/[slug]`, `/styles/showcase` | **สไตล์และแบรนด์**: the sample wall on the left (phone: first tab), the person's brand on the right (second tab). The real catalogue, not a fixed list | cream |
| `/brands` | the brand workshop: everything the present page can do, in the new look | cream |
| `/templates`, `/templates/[slug]`, `/my-templates` | the template shop and the person's own templates, reached from the style page by paper tabs | cream |
| `/mcp` | **เชื่อม AI**: one promise, four steps, the chat at work | red, then cream |
| `/mcp/confirm/[quoteId]` | the same question as today in the new look | cream |
| `/settings` | the same sections and forms as today, calm, one section at a time | cream |
| `/updates`, `/hero-script` | the same content and tools as today in the new look | cream |
| `/pricing` | plans as seats in a cinema, minutes as popcorn, the payment dialog | cream, head yellow while the founding price runs |
| `/founding` (new, public) | the page behind a post about the founding price; follows `STUDIO_NEW_HOME` | yellow, cream |
| `/`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/docs` | the new public pages, follow `STUDIO_NEW_HOME` | red, cream |

`/video-editor` (behind "ปรับแบบละเอียด"), `/admin` and `/ai-studio` keep their look: the first is an open decision, the others are for the team.
On the new look `/video-creator` leads to Create.

## Rules for every page

1. **Nothing is lost.** Before drawing, list what the present page can do and say (actions, states, messages, addresses with parameters,
   counting events). Every item has a place on the new page, or is named in the report with the reason. Every old address with every
   parameter still works, also the ones sent in e-mails, by Stripe and by AI agents.
2. **The same requests.** The new page uses the present routes, checks and texts of refusal. Shared logic moves into a hook or a plain
   module that both looks import; the old page's behaviour does not change. No new database column, no change to rendering, the worker,
   credits, prices, plan limits or MCP tools.
3. **The old look downloads none of the new code** (`lazy`, as in `src/app/(dashboard)/dashboard/page.tsx`), and the two never fetch twice.
4. **Five states** on every page: nothing yet, loading, did not work, quota used up, trial over.
5. **One turquoise main button on a screen.** Red never as text on cream. No violet, no emoji, no row of equal cards with borders.
   Text at least 16 px and 4.5:1, touch areas at least 44 px, no sideways scroll at 360 px, usable at 1366x600, whole by keyboard, still
   with reduced motion, one announcement per change of state.
6. **Plain Thai.** Say clip, picture, subtitle, music, download, minute. Not export, render, B-roll, preview, upload, workspace.
   No promise the product does not keep. Never say a file is in the person's device: we cannot know.
7. **Nothing that looks pressable without doing something.** Samples are labelled "ตัวอย่าง" and never stand among the person's own clips.
8. **Prices per month only.** The sum for a year stands in one place, the payment dialog, before the way to pay. Prices, percent, seats
   left and sold-out come from the server (`getPlanConfig`, `foundingStatus`), never from the page. No countdown, no crossed-out price.
   At 0 seats, or without the coupon, the campaign disappears completely.
9. **Counted facts** (clips made by customers, clips ordered by chat) live in one file, `src/lib/proof-numbers.ts`, with their dates.
10. The address for a new connector in Claude is `https://claude.ai/customize/connectors`: "+ Add", "Add custom connector", paste the
    link, "Continue", "Add", sign in with the HERO account. The old three places that teach other steps are corrected for everyone.

## How it is checked

- Each page brings a browser check on the real components with a stubbed server (`scripts/studio-browser-harness.mts`), and unit checks for
  the logic it moved. They run in a CI job of their own, "Inner pages", beside "Build" and "Clip pages".
- Existing checks stay. One that reads an old page by its file name follows the code when it moves, with the same assertion.
- Money (`/pricing`, `/settings` billing) and sign-in get a security review besides the code review.
- Pictures of every state at 1440x900 and 390x844, beside the design where there is one.

## Order of the work

Base first (page list, grounds, public switch: this commit). Then side by side, each in its own worktree and with its own files:

| Task | Files it owns |
|---|---|
| 5A คลิปของฉัน | `src/app/(dashboard)/videos/`, `src/components/clips/` |
| 5B สไตล์ | `src/app/(styles)/styles/`, `src/components/style-community/`, `src/components/styles/` |
| 5C แบรนด์ | `src/app/(dashboard)/brands/`, `src/components/brands/` |
| 5D เทมเพลต | `src/app/(styles)/templates/`, `src/app/(dashboard)/my-templates/`, `src/components/templates/`, `src/components/template-shop/` |
| 5E เชื่อม AI | `src/app/(dashboard)/mcp/`, `src/components/connect/`, `src/components/settings/mcp-access-settings.tsx` |
| 5F ตั้งค่า | `src/app/(dashboard)/settings/`, the other files of `src/components/settings/`, `src/components/setup/` |
| 5G อัปเดต, เขียนสคริปต์, the frame's leftovers | `src/app/(dashboard)/{updates,hero-script,video-creator}/`, `src/components/{updates,script}/`, `src/components/layout/`, `src/components/convert/` |
| 6 ราคา and campaign | `src/app/(dashboard)/pricing/`, `src/app/founding/`, `src/components/{prices,cinema}/` |
| 7A หน้าแรก | `src/app/page.tsx`, `src/app/preview/`, `src/components/home/`, `src/lib/proof-numbers.ts` |
| 7B sign-in, guide, tab icon | `src/app/(auth)/`, `src/app/(docs)/`, `src/components/{door,guide}/`, `src/components/marketing/auth-shell.tsx`, the icons |

Parts everybody uses (`src/components/create/kit.tsx`, `kit.css`, `sheet.tsx`, `poster.css`) are extended, never changed in meaning.
