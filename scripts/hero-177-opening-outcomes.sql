-- Read-only SQLite report. Bind :cohort_start_ms and :as_of_ms (UTC epoch ms).
-- Compare equivalent mature windows before/after rollout. This measures projects
-- with durable jobs, not who pressed replay. It cannot establish causality.
WITH jobs AS (
  SELECT j.userId, j.projectId, j.type,
         CASE WHEN typeof(j.finishedAt) = 'integer' THEN j.finishedAt
              ELSE CAST(strftime('%s', j.finishedAt) AS INTEGER) * 1000 END AS at_ms
  FROM VideoJob j JOIN User u ON u.id = j.userId
  WHERE u.role <> 'ADMIN' AND j.projectId IS NOT NULL AND j.status = 'done'
    AND j.type IN ('create', 'export') AND j.finishedAt IS NOT NULL
), projects AS (
  SELECT userId, projectId,
         min(at_ms) FILTER (WHERE type = 'create') AS preview_ms,
         min(at_ms) FILTER (WHERE type = 'export') AS export_ms
  FROM jobs WHERE at_ms <= :as_of_ms GROUP BY userId, projectId
), anchors AS (
  SELECT userId, projectId, export_ms,
         row_number() OVER (PARTITION BY userId ORDER BY export_ms, projectId) AS position
  FROM projects WHERE export_ms BETWEEN :cohort_start_ms AND :as_of_ms - 604800000
)
SELECT 'preview_to_export_24h' AS outcome, count(*) AS eligible_projects_or_creators,
       count(*) FILTER (WHERE export_ms BETWEEN preview_ms AND preview_ms + 86400000) AS converted
FROM projects WHERE preview_ms BETWEEN :cohort_start_ms AND :as_of_ms - 86400000
UNION ALL
SELECT 'creator_new_project_7d', count(*), count(*) FILTER (WHERE EXISTS (
  SELECT 1 FROM projects p WHERE p.userId = a.userId AND p.projectId <> a.projectId
    AND p.preview_ms > a.export_ms AND p.export_ms BETWEEN p.preview_ms AND a.export_ms + 604800000
))
FROM anchors a WHERE position = 1;
