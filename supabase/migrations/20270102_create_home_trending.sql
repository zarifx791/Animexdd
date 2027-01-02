-- MiraAnime homepage trending order, sourced from public AniList metadata.
-- The website catalogue remains authoritative: only exact, unambiguous title matches are ranked.
create table if not exists public.anime_home_settings (
  id text primary key check (id = 'home'),
  auto_enabled boolean not null default false,
  last_refreshed_at timestamptz,
  updated_at timestamptz not null default now()
);

insert into public.anime_home_settings (id, auto_enabled)
values ('home', false)
on conflict (id) do nothing;

create table if not exists public.anime_home_ranking (
  series_id text primary key,
  anilist_id integer not null,
  rank integer not null check (rank > 0),
  trending integer not null default 0,
  popularity integer not null default 0,
  average_score integer,
  updated_at timestamptz not null default now()
);

create index if not exists anime_home_ranking_rank_idx
  on public.anime_home_ranking (rank);

alter table public.anime_home_settings enable row level security;
alter table public.anime_home_ranking enable row level security;
