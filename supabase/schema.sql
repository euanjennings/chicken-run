-- Chicken Run: run this once in the Supabase SQL editor (Dashboard → SQL → New query).
-- Then, in Authentication → Sign In / Providers:
--   * Email: keep it enabled, turn OFF "Confirm email"   (for the admin's password)
--   * turn ON "Allow anonymous sign-ins"               (so players can share their team's location without an account)

-- The live zone (and the pot). One row; everyone can read it, only the admin can change it.
create table if not exists public.zone (
  id           int primary key default 1 check (id = 1),
  from_lat     double precision not null,
  from_lng     double precision not null,
  from_radius  double precision not null,
  to_lat       double precision not null,
  to_lng       double precision not null,
  to_radius    double precision not null,
  shrink_start timestamptz not null default now(),
  shrink_end   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  pot          numeric(10,2) not null default 0   -- money left in the pot, shown to everyone
);
alter table public.zone add column if not exists pot numeric(10,2) not null default 0;
alter table public.zone add column if not exists game text;
alter table public.zone add column if not exists hidden jsonb not null default '[]'::jsonb;  -- pubs the chicken took out of the game   -- changes on every New game, so players' ticks reset
insert into public.zone (id, from_lat, from_lng, from_radius, to_lat, to_lng, to_radius)
values (1, 52.6638, -8.6267, 1500, 52.6638, -8.6267, 1500)
on conflict (id) do nothing;

-- The secret: which pub the chicken is in. Only the admin can read or write it.
create table if not exists public.hider (
  id         int primary key default 1 check (id = 1),
  pub_id     text,
  pub_name   text,
  lat        double precision,
  lng        double precision,
  updated_at timestamptz not null default now()
);

-- There is exactly one admin account, admin@chickenrun.app. It doesn't exist until someone opens
-- admin.html for the first time and chooses a password. Because the address can only be registered
-- once, nobody else can create it afterwards.
create or replace function public.is_admin() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'email', '') = 'admin@chickenrun.app';
$$;

-- Lets the admin page know whether to show "create a password" or "sign in". Reveals nothing else.
create or replace function public.admin_claimed() returns boolean
language sql stable security definer set search_path = auth, public as $$
  select exists (select 1 from auth.users where email = 'admin@chickenrun.app');
$$;
grant execute on function public.admin_claimed() to anon, authenticated;

alter table public.zone  enable row level security;
alter table public.hider enable row level security;

drop policy if exists "zone: anyone can read"   on public.zone;
drop policy if exists "zone: admins can update" on public.zone;
drop policy if exists "zone: admin can update"  on public.zone;
create policy "zone: anyone can read"  on public.zone for select using (true);
create policy "zone: admin can update" on public.zone for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "hider: admins only" on public.hider;
drop policy if exists "hider: admin only"  on public.hider;
create policy "hider: admin only" on public.hider for all using (public.is_admin()) with check (public.is_admin());

-- Teams. Each phone signs in anonymously (no password) and can only write its own row.
-- Only the admin (the chicken) can see where the teams are.
create table if not exists public.players (
  id         uuid primary key default auth.uid(),
  team       text not null check (char_length(team) between 1 and 40),
  lat        double precision,
  lng        double precision,
  accuracy   integer,
  updated_at timestamptz not null default now()
);
alter table public.players enable row level security;
drop policy if exists "players: write own row" on public.players;
drop policy if exists "players: update own row" on public.players;
drop policy if exists "players: admin reads all" on public.players;
create policy "players: write own row"   on public.players for insert with check (id = auth.uid());
create policy "players: update own row"  on public.players for update using (id = auth.uid()) with check (id = auth.uid());
create policy "players: admin reads all" on public.players for select using (public.is_admin() or id = auth.uid());

-- A phone's team, lower-cased, so "Egg Hunters" and "egg hunters" are the same team.
create or replace function public.my_team_key() returns text
language sql stable security definer set search_path = public as $$
  select lower(trim(team)) from public.players where id = auth.uid();
$$;

-- Team names in play (no locations), so new phones can tap to join their team instead of typing.
create or replace function public.team_names() returns setof text
language sql stable security definer set search_path = public as $$
  -- one name per team: the spelling most of its phones use, preferring one with capitals
  with spellings as (
    select lower(trim(team)) as k, trim(team) as team, count(*) as n, max(updated_at) as last
    from public.players where updated_at > now() - interval '18 hours'
    group by 1, 2
  ), best as (
    select distinct on (k) k, team, max(last) over (partition by k) as last
    from spellings order by k, n desc, (team <> lower(team)) desc
  )
  select team from best order by last desc limit 30;
$$;
grant execute on function public.team_names() to anon, authenticated;

-- Pubs a team has checked. Shared by every phone on the team; reset per game.
create table if not exists public.visits (
  team_key   text not null,
  game       text not null default '',
  pub_id     text not null,
  by_player  uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (team_key, game, pub_id)
);
alter table public.visits enable row level security;
drop policy if exists "visits: team reads"   on public.visits;
drop policy if exists "visits: team adds"    on public.visits;
drop policy if exists "visits: team removes" on public.visits;
create policy "visits: team reads"   on public.visits for select using (team_key = public.my_team_key() or public.is_admin());
create policy "visits: team adds"    on public.visits for insert with check (team_key = public.my_team_key());
create policy "visits: team removes" on public.visits for delete using (team_key = public.my_team_key());

-- Push zone + pot changes to everyone in real time.
do $$ begin
  alter publication supabase_realtime add table public.zone;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.players;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.visits;
exception when duplicate_object then null; end $$;

-- If the chicken forgets the password: Authentication → Users → delete admin@chickenrun.app.
-- The next person to open admin.html can then set a new one.
