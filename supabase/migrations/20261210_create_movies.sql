-- Animexd separate Movies catalogue
-- Run once in Supabase Dashboard -> SQL Editor -> New query.
create table if not exists public.movies (
  id text primary key,
  title text not null,
  poster text not null default '',
  overview text not null default '',
  year text not null default '',
  genre text not null default '',
  duration text not null default '',
  video_url text not null,
  video_provider text not null default 'other',
  video_mode text not null default 'embed' check (video_mode in ('direct','embed')),
  published boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists movies_published_created_at_idx
  on public.movies (published, created_at desc);

-- The server uses the Supabase service-role key, so public table policies
-- are not needed for the website API. Never expose that key in browser code.
