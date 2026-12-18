-- Chicken Run: run this once in the Supabase SQL editor (Dashboard → SQL → New query).
-- Then, in Authentication → Sign In / Providers → Email: keep Email enabled, turn OFF "Confirm email".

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

-- Push zone + pot changes to everyone in real time.
do $$ begin
  alter publication supabase_realtime add table public.zone;
exception when duplicate_object then null; end $$;

-- If the chicken forgets the password: Authentication → Users → delete admin@chickenrun.app.
-- The next person to open admin.html can then set a new one.
