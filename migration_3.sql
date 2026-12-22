-- ============================================================
-- ScoutPaw migration #3 -- safer writes + edit history (moderation)
-- Run once in the Supabase SQL Editor, AFTER migration.sql.
-- It includes migration_2.sql, so that one no longer needs a separate run.
-- Safe to re-run.
--
-- What it changes:
-- 1. Visitors can no longer PATCH station rows directly. Every action
--    (refill, confirm, report missing, adopt, edit) goes through a server
--    function that only touches the columns that action needs. Before this,
--    anyone with the public key could rewrite any column of any station
--    (move it, reset refill counts, wipe missing reports, steal adoptions).
-- 2. Counters and the missing-reporters list are updated server-side, so
--    two people acting at the same moment no longer overwrite each other.
-- 3. Every edit stores the previous version in station_revisions, and
--    anyone can restore an earlier version. A restore is itself recorded,
--    so vandalism can be undone and undoing can't destroy history.
-- 4. Adoption is tied to the adopter's device: someone else can no longer
--    overwrite or remove your adoption.
-- 5. The contact field of animal reports (often a phone number) is no
--    longer readable by the public; you still see it in the dashboard.
-- ============================================================

-- All or nothing: if any statement fails, nothing is changed.
begin;

-- ---------- columns ----------
alter table public.station_events add column if not exists detail text default '';
alter table public.stations add column if not exists adopted_device text default '';

alter table public.station_events drop constraint if exists station_events_type_check;
alter table public.station_events add constraint station_events_type_check
  check (type in ('created','food_refill','water_refill','confirmed','reported_missing','adopted','unadopted','edited','reverted'));

-- ---------- edit history ----------
create table if not exists public.station_revisions (
  id bigint generated always as identity primary key,
  station_id uuid not null references public.stations(id) on delete cascade,
  snapshot jsonb not null,          -- the editable fields as they were BEFORE the change
  actor text default '',
  created_at timestamptz not null default now()
);
create index if not exists station_revisions_station_id_idx on public.station_revisions(station_id, created_at desc);
alter table public.station_revisions enable row level security;
drop policy if exists "Anyone can view station revisions" on public.station_revisions;
create policy "Anyone can view station revisions" on public.station_revisions for select using (true);
-- no insert/update/delete policy: only the functions below write here

-- ---------- lock down direct updates ----------
drop policy if exists "Anyone can update stations" on public.stations;
drop policy if exists "Anyone can resolve animal reports" on public.animal_reports;
revoke update, delete on public.stations from anon, authenticated;
revoke update, delete on public.animal_reports from anon, authenticated;
revoke update, delete on public.station_events from anon, authenticated;

-- hide the contact column from the public
revoke select on public.animal_reports from anon, authenticated;
grant select (id, lat, lng, description, photo, status, created_at) on public.animal_reports to anon, authenticated;

-- ---------- helpers ----------
create or replace function public.sp_log(p_station uuid, p_type text, p_actor text, p_detail text default '')
returns void language sql security definer set search_path = public as $$
  insert into station_events(station_id, type, actor, detail)
  values (p_station, p_type, left(coalesce(p_actor, ''), 60), left(coalesce(p_detail, ''), 200));
$$;
revoke execute on function public.sp_log(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.sp_snapshot(s public.stations)
returns jsonb language sql stable as $$
  select jsonb_build_object('name', s.name, 'description', s.description, 'type', s.type,
                            'animals', s.animals, 'needs', s.needs, 'photos', s.photos);
$$;

-- ---------- actions ----------
create or replace function public.refill_station(p_id uuid, p_kind text, p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r stations;
begin
  if p_kind = 'food' then
    update stations set food_last_refill = now(), food_refill_count = food_refill_count + 1
      where id = p_id and type <> 'water' returning * into r;
  elsif p_kind = 'water' then
    update stations set water_last_refill = now(), water_refill_count = water_refill_count + 1
      where id = p_id and type <> 'food' returning * into r;
  else
    raise exception 'unknown refill kind %', p_kind;
  end if;
  if r.id is null then raise exception 'station not found'; end if;
  perform sp_log(p_id, p_kind || '_refill', p_actor);
  return to_jsonb(r) - 'adopted_device';
end $$;

create or replace function public.confirm_station(p_id uuid, p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r stations;
begin
  update stations set exists_confirmations = exists_confirmations + 1, missing_reporters = '{}'
    where id = p_id returning * into r;
  if r.id is null then raise exception 'station not found'; end if;
  perform sp_log(p_id, 'confirmed', p_actor);
  return to_jsonb(r) - 'adopted_device';
end $$;

create or replace function public.report_station_missing(p_id uuid, p_device text, p_reason text default '', p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r stations;
begin
  if coalesce(p_device, '') = '' then raise exception 'device required'; end if;
  update stations
    -- store a hash, not the raw device id: this column is publicly readable
    set missing_reporters = case when md5(p_device) = any(missing_reporters) then missing_reporters
                                 else array_append(missing_reporters, md5(p_device)) end
    where id = p_id returning * into r;
  if r.id is null then raise exception 'station not found'; end if;
  perform sp_log(p_id, 'reported_missing', p_actor, p_reason);
  return to_jsonb(r) - 'adopted_device';
end $$;

create or replace function public.adopt_station(p_id uuid, p_device text, p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r stations;
begin
  if coalesce(p_device, '') = '' then raise exception 'device required'; end if;
  update stations set adopted_by = left(coalesce(p_actor, ''), 60), adopted_at = now(), adopted_device = left(p_device, 64)
    where id = p_id and (coalesce(adopted_by, '') = '' and coalesce(adopted_device, '') = '' or adopted_device = p_device)
    returning * into r;
  if r.id is null then raise exception 'already adopted'; end if;
  perform sp_log(p_id, 'adopted', p_actor);
  return to_jsonb(r) - 'adopted_device';
end $$;

-- Adoptions made before this migration have no device; anyone may release those.
create or replace function public.unadopt_station(p_id uuid, p_device text, p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare r stations;
begin
  update stations set adopted_by = '', adopted_at = null, adopted_device = ''
    where id = p_id and (coalesce(adopted_device, '') = '' or adopted_device = p_device)
    returning * into r;
  if r.id is null then raise exception 'not your adoption'; end if;
  perform sp_log(p_id, 'unadopted', p_actor);
  return to_jsonb(r) - 'adopted_device';
end $$;

create or replace function public.edit_station(p_id uuid, p_name text, p_description text, p_type text,
  p_animals text[], p_needs text[], p_photos text[], p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare old stations; r stations;
begin
  select * into old from stations where id = p_id for update;
  if old.id is null then raise exception 'station not found'; end if;
  insert into station_revisions(station_id, snapshot, actor) values (p_id, sp_snapshot(old), left(coalesce(p_actor, ''), 60));
  update stations set
    name = left(coalesce(p_name, ''), 120),
    description = left(coalesce(p_description, ''), 1000),
    type = p_type,
    animals = coalesce(p_animals, '{}'),
    needs = coalesce(p_needs, '{}'),
    photos = coalesce(p_photos[1:4], '{}')
    where id = p_id returning * into r;
  perform sp_log(p_id, 'edited', p_actor);
  return to_jsonb(r) - 'adopted_device';
end $$;

create or replace function public.revert_station(p_revision bigint, p_actor text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare rev station_revisions; old stations; r stations;
begin
  select * into rev from station_revisions where id = p_revision;
  if rev.id is null then raise exception 'revision not found'; end if;
  select * into old from stations where id = rev.station_id for update;
  insert into station_revisions(station_id, snapshot, actor) values (old.id, sp_snapshot(old), left(coalesce(p_actor, ''), 60));
  update stations set
    name = rev.snapshot->>'name',
    description = rev.snapshot->>'description',
    type = rev.snapshot->>'type',
    animals = array(select jsonb_array_elements_text(coalesce(rev.snapshot->'animals', '[]'))),
    needs = array(select jsonb_array_elements_text(coalesce(rev.snapshot->'needs', '[]'))),
    photos = array(select jsonb_array_elements_text(coalesce(rev.snapshot->'photos', '[]')))
    where id = old.id returning * into r;
  perform sp_log(old.id, 'reverted', p_actor);
  return to_jsonb(r) - 'adopted_device';
end $$;

create or replace function public.resolve_animal_report(p_id uuid)
returns void language sql security definer set search_path = public as $$
  update animal_reports set status = 'resolved' where id = p_id;
$$;

grant execute on function public.refill_station(uuid, text, text) to anon, authenticated;
grant execute on function public.confirm_station(uuid, text) to anon, authenticated;
grant execute on function public.report_station_missing(uuid, text, text, text) to anon, authenticated;
grant execute on function public.adopt_station(uuid, text, text) to anon, authenticated;
grant execute on function public.unadopt_station(uuid, text, text) to anon, authenticated;
grant execute on function public.edit_station(uuid, text, text, text, text[], text[], text[], text) to anon, authenticated;
grant execute on function public.revert_station(bigint, text) to anon, authenticated;
grant execute on function public.resolve_animal_report(uuid) to anon, authenticated;

-- adopted_device identifies a browser; keep it out of public reads
revoke select on public.stations from anon, authenticated;
grant select (id, lat, lng, name, description, type, animals, photos, created_by, created_at,
  food_last_refill, water_last_refill, food_refill_count, water_refill_count,
  exists_confirmations, missing_reporters, needs, adopted_by, adopted_at) on public.stations to anon, authenticated;

notify pgrst, 'reload schema';

commit;
