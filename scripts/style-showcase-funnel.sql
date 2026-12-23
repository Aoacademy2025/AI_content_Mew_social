-- Read-only. Each row counts distinct browser sessions per sample in retained
-- telemetry. Multi-touch: several samples may influence the same new project.
-- Never add these rows together for an overall unique-user count.
WITH events AS (
  SELECT name, sessionId, userId, dedupeKey,
    CASE WHEN typeof(createdAt)='integer' THEN createdAt ELSE strftime('%s',createdAt)*1000 END AS ms,
    json_extract(properties,'$.slug') AS slug,
    json_extract(properties,'$.example') AS example
  FROM TelemetryEvent
  WHERE name IN ('style_preview_played','style_applied')
    AND sessionId IS NOT NULL AND json_valid(properties)
), applied AS (
  SELECT e.*, p.id AS project
  FROM events e JOIN EditorProject p
    ON p.id=substr(e.dedupeKey,13) AND p.userId=e.userId AND p.appliedStyleSlug=e.slug
  WHERE e.name='style_applied' AND e.dedupeKey='style_apply:' || p.id
)
SELECT v.slug, v.example, COUNT(DISTINCT v.sessionId) AS played,
  COUNT(DISTINCT a.sessionId) AS applied,
  COUNT(DISTINCT CASE WHEN j.projectId IS NOT NULL THEN a.sessionId END) AS exported
FROM events v
LEFT JOIN applied a ON a.sessionId=v.sessionId AND a.slug=v.slug
  AND (v.userId IS NULL OR v.userId=a.userId)
  AND a.ms BETWEEN v.ms AND v.ms+604800000
LEFT JOIN VideoJob j ON j.projectId=a.project AND j.userId=a.userId
  AND j.status='done' AND j.type='export' AND j.videoId IS NOT NULL
  AND (CASE WHEN typeof(j.createdAt)='integer' THEN j.createdAt ELSE strftime('%s',j.createdAt)*1000 END)
      BETWEEN a.ms AND a.ms+604800000
WHERE v.name='style_preview_played' AND length(v.slug) BETWEEN 1 AND 100
  AND length(v.example) BETWEEN 1 AND 64 AND v.slug NOT GLOB '*[^a-z0-9-]*'
  AND v.example NOT GLOB '*[^a-z0-9-]*'
GROUP BY v.slug, v.example ORDER BY played DESC, v.slug, v.example;
