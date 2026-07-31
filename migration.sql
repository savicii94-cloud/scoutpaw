-- ============================================================
-- ScoutPaw feature-pack migration -- run this once in the
-- Supabase SQL Editor (Project -> SQL Editor -> New query).
-- Safe to re-run: every statement is idempotent (IF NOT EXISTS /
-- ON CONFLICT DO NOTHING), matching the "anyone can do anything"
-- security model already in place for the stations table (see
-- README.md) -- there is still no login system, so these policies
-- stay permissive by design. Tighten them if/when accounts land.
-- ============================================================

-- ---------- stations: new columns ----------
alter table public.stations add column if not exists needs text[] not null default '{}';
alter table public.stations add column if not exists adopted_by text default '';
alter table public.stations add column if not exists adopted_at timestamptz;

-- ---------- station_events: activity feed ----------
create table if not exists public.station_events (
  id uuid primary key default gen_random_uuid(),
  station_id uuid not null references public.stations(id) on delete cascade,
  type text not null check (type in ('created','food_refill','water_refill','confirmed','reported_missing','adopted','unadopted')),
  actor text default '',
  created_at timestamptz not null default now()
);
create index if not exists station_events_station_id_idx on public.station_events(station_id);

alter table public.station_events enable row level security;

drop policy if exists "Anyone can view station events" on public.station_events;
create policy "Anyone can view station events" on public.station_events for select using (true);

drop policy if exists "Anyone can log station events" on public.station_events;
create policy "Anyone can log station events" on public.station_events for insert with check (true);

-- ---------- animal_reports: injured/sick animal sightings ----------
create table if not exists public.animal_reports (
  id uuid primary key default gen_random_uuid(),
  lat double precision not null,
  lng double precision not null,
  description text default '',
  photo text default '',
  contact text default '',
  status text not null default 'open' check (status in ('open','resolved')),
  created_at timestamptz not null default now()
);

alter table public.animal_reports enable row level security;

drop policy if exists "Anyone can view animal reports" on public.animal_reports;
create policy "Anyone can view animal reports" on public.animal_reports for select using (true);

drop policy if exists "Anyone can add animal reports" on public.animal_reports;
create policy "Anyone can add animal reports" on public.animal_reports for insert with check (true);

drop policy if exists "Anyone can resolve animal reports" on public.animal_reports;
create policy "Anyone can resolve animal reports" on public.animal_reports for update using (true);

-- ---------- storage: station-photos bucket ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('station-photos', 'station-photos', true, 5242880, array['image/png','image/jpeg','image/webp','image/gif'])
on conflict (id) do nothing;

drop policy if exists "Public read station photos" on storage.objects;
create policy "Public read station photos" on storage.objects for select using (bucket_id = 'station-photos');

drop policy if exists "Anyone can upload station photos" on storage.objects;
create policy "Anyone can upload station photos" on storage.objects for insert with check (bucket_id = 'station-photos');
