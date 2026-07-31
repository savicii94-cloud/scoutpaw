# ScoutPaw

A community map of water & food stations for street animals. Users tap the
map (or search an address) to drop a station, mark it as water/food/both,
and the community keeps it "alive" by tapping refill/confirm buttons —
each station's health decays over ~5 days without a refill.

Live site: https://savicii94-cloud.github.io/scoutpaw/ (moved here 2026-07-31 from
Netlify after its free-tier usage was exhausted — the old
https://scoutpaw.netlify.app/ deploy still exists but is no longer updated)

## Stack & why

- **Leaflet 1.9.4** for the map, **not** MapLibre GL. MapLibre needs a
  Web Worker (via a blob: URL) to parse vector tiles, and that specific
  construction is blocked inside Claude.ai's artifact preview sandbox
  (`Failed to construct 'Worker': ... cannot be accessed from origin
  'https://www.claudeusercontent.com'`). Leaflet renders raster tiles as
  plain `<img>` elements on the main thread, so it has no such dependency.
  This constraint doesn't apply outside that sandbox, but there's no reason
  to migrate back — Leaflet is doing the job fine.
- **OpenStreetMap** raster tiles (`tile.openstreetmap.org`) — free, no key.
  At meaningful traffic this should move to a dedicated tile provider
  (MapTiler / Stadia / self-hosted) per OSM's tile usage policy.
- **Nominatim** for geocoding/search — same free/no-key OSM service.
- **Supabase** (Postgres + PostgREST) for the shared station data — see
  schema below. Plain `fetch()` calls against the REST API, no JS SDK.
- No build step, no framework — vanilla HTML/CSS/JS, one `<script>` and
  one `<style>` split out from what was previously a single-file artifact.
- Fonts: Manrope (headings) + Inter (body) + IBM Plex Mono (stat numbers).

## Files

- `index.html` — markup only
- `style.css` — all styling, CSS custom properties define the design
  system at the top (`:root`)
- `app.js` — all app logic, wrapped in an IIFE with a `main()` that only
  runs once Leaflet has confirmed loading (falls back to a second CDN if
  the primary one fails)
- `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png` — PWA install +
  offline app-shell support (see "PWA" below)
- `migration.sql` — schema additions for the feature pack below (photos,
  activity log, wishlist, adoption, animal reports). Idempotent, run once
  in the Supabase SQL Editor.
- `migration_2.sql` — adds `station_events.detail` (free-text reason for
  a logged event, e.g. which reason was picked when reporting a station
  missing). Run once, after `migration.sql`.
- `deploy.ps1` — commits any changes and pushes to the `main` branch of
  the `savicii94-cloud/scoutpaw` GitHub repo, which GitHub Pages serves
  directly (usually live within a minute or two of the push). The GitHub
  personal access token it reads lives at `../.github-token`, one level
  above this folder, and is only embedded in the git remote URL
  transiently for the push itself.

## Deploy history

- **GitHub Pages** (current, since 2026-07-31): `deploy.ps1` does
  `git add -A && git commit && git push`. Free, no usage quota for a
  static site this size.
- **Netlify** (used 2026-07-30 to 2026-07-31): deployed via their Deploy
  API from a zip, no git involved. Abandoned after the account's free-tier
  usage ran out. `.netlify-token` and the original Netlify-based
  `deploy.ps1` logic are no longer used but the info is kept here in case
  it's ever worth switching back.

## Supabase

Credentials are hardcoded near the top of `app.js`:

```js
var SUPABASE_URL = 'https://cmjfopeuwrzgsffbmenj.supabase.co';
var SUPABASE_ANON_KEY = 'sb_publishable_JICI2m2P6nc1A1Hs-HDiZA_7JUDsqtW';
```

If `SUPABASE_URL`/`SUPABASE_ANON_KEY` are ever reset to the placeholder
`YOUR_SUPABASE_URL` / `YOUR_SUPABASE_ANON_KEY`, the app silently falls back
to `localStorage` (single browser only, not shared) — so a station that
"disappears" for everyone but you is usually this, not a real bug.

Table schema (already applied to the live project — this is here for
reference / if the project ever needs to be recreated):

```sql
create table public.stations (
  id uuid primary key default gen_random_uuid(),
  lat double precision not null,
  lng double precision not null,
  name text default '',
  description text default '',
  type text not null check (type in ('water', 'food', 'both')),
  animals text[] default '{}',
  photos text[] default '{}',
  created_by text default '',
  created_at timestamptz not null default now(),
  food_last_refill timestamptz,
  water_last_refill timestamptz,
  food_refill_count integer not null default 0,
  water_refill_count integer not null default 0,
  exists_confirmations integer not null default 0,
  missing_reporters text[] not null default '{}'
);

alter table public.stations enable row level security;

create policy "Anyone can view stations" on public.stations for select using (true);
create policy "Anyone can add stations" on public.stations for insert with check (true);
create policy "Anyone can update stations" on public.stations for update using (true);
```

No login yet — anyone can add/edit, by design (matches the original
"no accounts, nickname only" decision). Tighten these policies whenever
accounts/moderation get added.

**`migration.sql` adds, on top of the above:** `needs` / `adopted_by` /
`adopted_at` columns on `stations`; a `station_events` table (the activity
feed — one row per create/refill/confirm/report/adopt action); an
`animal_reports` table (injured/sick sightings, independent of the
water/food stations); and a public `station-photos` Storage bucket (5MB
limit, image mime types only) that the form's photo upload writes to
directly via `fetch()`, same pattern as the REST calls. Same permissive
"anyone can" policy model as `stations` — no moderation queue yet, by the
same design tradeoff.

## Design system (in `style.css` `:root`)

- Primary green `#69B53E` (hover `#5AA034`) — reserved for CTAs and
  active states only, not decorative use
- Dark `#1F2A2E` — utility icons, data accents
- Background `#F7F9F6`, cards `#FFFFFF`, border `#E5E9E4`
- 5-tier station health colors: Healthy `#34C759` ≥85%, Good `#8BC34A`
  ≥65%, Warning `#FFC107` ≥45%, Low `#FF8A00` ≥20%, Critical `#E53935`
  below that. Inactive/flagged stations use `#8B8B8B`.
- Cards `20px` radius, buttons/inputs `14px`, search bar & chips fully
  pill-shaped (`999px`)

## Features

Beyond the core map (drop a station, mark water/food/both, refill/confirm
to keep its health up), the app also has:

- **Photo uploads** — real file picker (resized client-side to 1600px
  JPEG before upload), not pasted URLs. Falls back to inline data URLs in
  non-Supabase/local-testing mode.
- **Activity feed** per station (`station_events`) — who added it,
  refilled it, confirmed it, adopted it, and when.
- **"Needs help most" list** (⚠️-flag icon button) — every non-flagged
  station sorted lowest-health-first, tap a row to fly to it.
- **Supply wishlist tags** (bowl / shelter / bedding / regular helper) —
  optional, shown as amber tags on the station detail.
- **Adopt a station** — claim one from its detail sheet; adopted stations
  you're tracking trigger a one-a-day local reminder toast if their health
  drops below 45%.
- **Injured/sick animal reports** — a second button in the map-tap popup
  opens a lightweight report form (independent of the water/food
  stations); open reports show as pulsing red markers with a "mark
  resolved" action.
- **Weather nudges** — one Open-Meteo call (free, no key) per day; toasts
  a freezing/heatwave heads-up based on the user's location or the map's
  default region.
- **"My stations" filter** — purely local (`prefs.myStationIds` in
  `localStorage`), no accounts: tracks stations you created or acted on.
- **CSV export** — in the Community Stats sheet, for anyone (NGOs,
  shelters) who wants the raw station data outside the app.
- **PWA** — installable to homescreen; `sw.js` caches the app shell
  (markup/styles/script/Leaflet/fonts) so the UI still loads with no
  signal. Map tiles, Supabase data, and search always need a live
  connection — only the shell is offline-safe.

## Known open items

1. **Onboarding-screen caching (originally seen on Netlify).** The
   onboarding card (logo + "Welcome to ScoutPaw" + description) is meant
   to show once per browser (tracked via a `hasOnboarded` flag in
   `localStorage`/prefs) and then never again on that device. It was
   reported missing on the live Netlify URL while working locally — the
   suspected cause was a stale Netlify deploy (drag-and-drop deploys can
   silently create a *new* site instead of updating the old one). Since
   the move to GitHub Pages (git push, not drag-and-drop) that specific
   failure mode shouldn't be possible anymore, but it hasn't been
   re-confirmed against the new URL.
2. **No way to re-open onboarding once dismissed.** Planned fix: a small
   "About ScoutPaw" link/button in the Community Stats sheet that clears
   `hasOnboarded` and re-shows the card.
3. **No moderation/edit history.** Anyone can edit anything; abuse is only
   handled via the 5-report auto-flag on "report missing". Same tradeoff
   now also applies to `animal_reports` and `station_events`.
4. **`missingReporters` array writes** aren't fully race-safe under heavy
   concurrent load (two people reporting the same station at literally the
   same instant could clobber each other) — low-stakes at current scale,
   but a Postgres function using `array_append` server-side would close
   this properly.
5. **Adoption is single-claim, no accounts.** `adopted_by` is a free-text
   nickname column, same as `created_by` — a second person can currently
   overwrite someone else's adoption. Fine at current scale, would need
   real accounts to lock down properly.
6. **Report photos are single-image**, unlike the two-photo station form
   (matches the simpler `animal_reports.photo` single-column schema).

## i18n

English and Serbian (Latin script), toggled in-app. All strings live in
the `I18N` object near the top of `app.js`.
