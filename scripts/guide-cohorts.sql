-- PostgreSQL. Counts of retained accounts by signup week (UTC).
-- Unattributed includes pre-rollout signups and visitors without consent.
-- First use is the first recorded tool call, not an OAuth refresh.
WITH first_use AS (
  SELECT user_id, min(day) AS first_day FROM tool_call_daily GROUP BY user_id
), signups AS (
  SELECT id, coalesce(guide_source, 'unattributed') AS source,
         (to_timestamp(created_at / 1000.0) AT TIME ZONE 'UTC')::date AS signup_day
  FROM users
)
SELECT date_trunc('week', signup_day::timestamp)::date AS signup_week,
       source, count(*) AS registrations,
       count(first_day) AS used_mcp,
       count(*) FILTER (WHERE date '1970-01-01' + first_day BETWEEN signup_day AND signup_day + 2) AS used_within_three_calendar_days
FROM signups LEFT JOIN first_use ON user_id = id
GROUP BY 1, 2 ORDER BY 1, 2;
