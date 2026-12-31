create table if not exists public.manga_series (
  id text primary key,
  title text not null,
  poster text not null default '',
  overview text not null default '',
  author text not null default '',
  genre text not null default '',
  published boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.manga_chapters (
  id text primary key,
  manga_id text not null references public.manga_series(id) on delete cascade,
  chapter_number numeric(10,2) not null,
  title text not null default '',
  reader_url text not null,
  reader_mode text not null default 'embed' check (reader_mode in ('embed','direct')),
  published boolean not null default true,
  created_at timestamptz not null default now(),
  unique (manga_id, chapter_number)
);
create index if not exists manga_chapters_public_order_idx
  on public.manga_chapters (manga_id, chapter_number);
alter table public.manga_series enable row level security;
alter table public.manga_chapters enable row level security;
revoke all on public.manga_series from anon, authenticated;
revoke all on public.manga_chapters from anon, authenticated;
