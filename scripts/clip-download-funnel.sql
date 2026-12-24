-- Read-only. How many new people got their first file within 7 days of signing up.
-- Counts only: no id, e-mail or name. Team accounts (role ADMIN) are excluded.
-- "downloaded" is every surface and kind of the event: a press in the editor and the Gallery, and on the
-- clip pages (finished_*, edit_*) a file that was handed to the browser or taken by the share sheet.
-- See docs/ops/clip-download-metric.md for what it can and cannot see.
-- Weeks start Monday, Asia/Bangkok (UTC+7).
WITH RECURSIVE clock AS (
  SELECT strftime('%s','now')*1000 AS now_ms
), weeks(n, week_start) AS (
  SELECT 0, date(now_ms/1000 + 25200, 'unixepoch', '-6 days', 'weekday 1') FROM clock
  UNION ALL
  SELECT n+1, date(week_start, '-7 days') FROM weeks WHERE n < 11
), bounds AS (
  SELECT week_start, (strftime('%s',week_start) - 25200)*1000 AS start_ms FROM weeks
), people AS (
  SELECT id,
    CASE WHEN typeof(createdAt)='integer' THEN createdAt ELSE strftime('%s',createdAt)*1000 END AS signup_ms
  FROM User
  WHERE role <> 'ADMIN'
), actions AS (
  SELECT userId, CASE type WHEN 'create' THEN 'made_clip' ELSE 'exported' END AS step,
    CASE WHEN typeof(createdAt)='integer' THEN createdAt ELSE strftime('%s',createdAt)*1000 END AS ms
  FROM VideoJob
  WHERE status='done' AND type IN ('create','export')
  UNION ALL
  SELECT userId, 'downloaded',
    CASE WHEN typeof(createdAt)='integer' THEN createdAt ELSE strftime('%s',createdAt)*1000 END
  FROM TelemetryEvent
  WHERE name='clip_download_clicked' AND userId IS NOT NULL
  UNION ALL
  SELECT userId, 'fetched_by_ai',
    CASE WHEN typeof(createdAt)='integer' THEN createdAt ELSE strftime('%s',createdAt)*1000 END
  FROM ToolCallAudit
  WHERE toolName='download_video' AND status='ok' AND userId IS NOT NULL
), measured AS (
  -- NULL until the first download is recorded.
  SELECT MIN(CASE WHEN typeof(createdAt)='integer' THEN createdAt ELSE strftime('%s',createdAt)*1000 END) AS first_ms
  FROM TelemetryEvent
  WHERE name='clip_download_clicked'
), first_week AS (
  -- Each person's steps within 7 days of their own signup.
  SELECT p.id, p.signup_ms,
    MAX(a.step='made_clip') AS made_clip,
    MAX(a.step='exported') AS exported,
    MAX(a.step='downloaded') AS downloaded,
    MAX(a.step='fetched_by_ai') AS fetched_by_ai,
    MAX(a.step IN ('downloaded','fetched_by_ai')) AS got_file
  FROM people p
  LEFT JOIN actions a ON a.userId=p.id AND a.ms BETWEEN p.signup_ms AND p.signup_ms+604800000
  WHERE p.signup_ms >= (SELECT MIN(start_ms) FROM bounds)
  GROUP BY p.id, p.signup_ms
), weekly AS (
  SELECT b.week_start AS signup_week,
    COUNT(f.id) AS signups,
    COALESCE(SUM(f.made_clip), 0) AS made_clip,
    COALESCE(SUM(f.exported), 0) AS exported,
    CASE WHEN m.first_ms <= b.start_ms THEN COALESCE(SUM(f.downloaded), 0) END AS downloaded,
    COALESCE(SUM(f.fetched_by_ai), 0) AS fetched_by_ai,
    CASE WHEN m.first_ms <= b.start_ms THEN COALESCE(SUM(f.got_file), 0) END AS got_file,
    CASE WHEN b.start_ms+604800000 <= c.now_ms
      AND COALESCE(MAX(f.signup_ms), 0) <= c.now_ms-604800000 THEN 1 ELSE 0 END AS complete
  FROM bounds b
  CROSS JOIN clock c
  CROSS JOIN measured m
  LEFT JOIN first_week f ON f.signup_ms >= b.start_ms AND f.signup_ms < b.start_ms+604800000
  GROUP BY b.week_start, b.start_ms, m.first_ms, c.now_ms
), recent AS (
  SELECT a.userId, a.step
  FROM actions a
  JOIN people p ON p.id=a.userId
  CROSS JOIN clock c
  WHERE a.ms >= c.now_ms-2592000000
)
SELECT signup_week, signups, made_clip, exported, downloaded, fetched_by_ai, got_file, complete
FROM (
  SELECT 0 AS position, * FROM weekly
  UNION ALL
  SELECT 1, 'last_30_days',
    (SELECT COUNT(*) FROM people, clock WHERE signup_ms >= now_ms-2592000000),
    (SELECT COUNT(DISTINCT userId) FROM recent WHERE step='made_clip'),
    (SELECT COUNT(DISTINCT userId) FROM recent WHERE step='exported'),
    CASE WHEN m.first_ms IS NOT NULL THEN
      (SELECT COUNT(DISTINCT userId) FROM recent WHERE step='downloaded') END,
    (SELECT COUNT(DISTINCT userId) FROM recent WHERE step='fetched_by_ai'),
    CASE WHEN m.first_ms IS NOT NULL THEN
      (SELECT COUNT(DISTINCT userId) FROM recent WHERE step IN ('downloaded','fetched_by_ai')) END,
    NULL
  FROM measured m
)
ORDER BY position, signup_week;
