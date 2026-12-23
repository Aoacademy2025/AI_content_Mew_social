# Clip download count

## What the event means

`clip_download_clicked` is written when someone presses a download button for a finished clip: the
editor's export screens (desktop and mobile) and the Gallery (hover and touch). It stores the person,
the surface, the kind (`clip` or `tiktok_sound`) and the clip's ids. It never stores the URL, title,
script or file name.

It means **the button was pressed**, not that the file finished saving. nginx serves the files itself,
so the app cannot see the transfer.

## What it cannot see

- The download item in the video player's own menu.
- Long-press save on a phone.
- A clip shared or scheduled through Hero AI.
- The old editor, `/video-creator` and `/content` (approved for removal).
- A browser that blocks or drops the telemetry request.

A clip fetched by an AI agent through the `download_video` MCP tool is not an event. The query reads it
from `ToolCallAudit` and reports it in its own column.

## Retention

Telemetry is kept for 90 days, so this answers questions about the last 12 weeks only. Save the output
if you need it for longer.

## Running it

On the server, from the app directory, with `sqlite3` 3.38 or newer. The query only reads.

```bash
sqlite3 -readonly -header -column prisma/dev.db < scripts/clip-download-funnel.sql
```

## Reading the output

One row per signup week (Monday, Asia/Bangkok) for the last 12 weeks, then `last_30_days`. No ids,
e-mails or names. Team accounts are excluded.

| Column | Weekly rows: people who signed up that week and, within 7 days of their own signup | `last_30_days`: people who did it in the last 30 days |
|---|---|---|
| `signups` | signed up | signed up in the last 30 days |
| `made_clip` | had a finished `create` job | same step |
| `exported` | had a finished `export` job | same step |
| `downloaded` | pressed a download button | same step |
| `fetched_by_ai` | fetched a clip through an AI agent | same step |
| `got_file` | `downloaded` or `fetched_by_ai`, each person once | same step |
| `complete` | `1` once the week is over and every signup in it is at least 7 days old | empty |

The `last_30_days` steps count people whatever their signup date, so they can be larger than `signups`.

An empty `downloaded` or `got_file` means **not measured**, not zero: the week started before the first
recorded press. In the first 30 days after release, `last_30_days` covers only the presses since then.

A week with `complete = 0` can still go up.
