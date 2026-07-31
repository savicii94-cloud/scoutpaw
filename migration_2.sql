-- ============================================================
-- ScoutPaw polish-pass migration #2 -- run once in the Supabase
-- SQL Editor (Project -> SQL Editor -> New query), same as
-- migration.sql. Safe to re-run (IF NOT EXISTS).
-- ============================================================

-- Optional free-text detail for any station_events row -- used by the
-- reasoned missing-report picker (Empty/Broken/Removed/Unsafe/Other) to
-- record which reason was chosen, shown in the station's activity feed.
alter table public.station_events add column if not exists detail text default '';
