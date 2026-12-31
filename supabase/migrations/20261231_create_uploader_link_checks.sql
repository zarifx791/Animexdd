-- Store lightweight health results for published episode links.
-- This table stores metadata only; it never downloads or re-hosts video content.
create table if not exists public.uploader_link_checks (
  episode_id text primary key references public.episodes(id) on delete cascade,
  source_host text not null default '',
  check_status text not null check (
    check_status in ('reachable','unavailable','verification_required','rate_limited','redirect','temporary_error','unknown_response')
  ),
  http_status integer null,
  checked_at timestamptz not null default now(),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  note text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists uploader_link_checks_checked_at_idx
  on public.uploader_link_checks (checked_at asc);
alter table public.uploader_link_checks enable row level security;
revoke all on public.uploader_link_checks from anon, authenticated;
comment on table public.uploader_link_checks is
  'Lightweight health-check metadata for published episode URLs. Reachable does not guarantee playback.';
