-- Animexd Smart Uploader: durable jobs, candidates, provider allowlist, and audit trail.
-- Apply manually in Supabase SQL Editor after reviewing. This migration does not alter
-- existing anime_series or episodes rows.

create table if not exists public.uploader_providers (
  id text primary key,
  name text not null,
  adapter_key text not null,
  allowed_hosts text[] not null default '{}',
  enabled boolean not null default false,
  permission_confirmed boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uploader_providers_hosts_nonempty
    check (cardinality(allowed_hosts) > 0)
);

create unique index if not exists uploader_providers_adapter_key_uidx
  on public.uploader_providers (adapter_key);

create table if not exists public.uploader_jobs (
  id text primary key,
  anime_title text not null,
  anime_series_id text null references public.anime_series(id) on delete set null,
  job_scope text not null check (job_scope in ('full_anime', 'season')),
  season_number integer null check (season_number is null or season_number > 0),
  source_mode text not null check (source_mode in ('automatic', 'manual', 'both')),
  manual_source_url text null,
  publish_mode text not null check (publish_mode in ('approval', 'auto')),
  status text not null default 'queued'
    check (status in ('queued', 'discovering', 'validating', 'awaiting_approval', 'publishing', 'paused', 'completed', 'completed_with_errors', 'failed', 'cancelled')),
  requested_by text null,
  total_candidates integer not null default 0 check (total_candidates >= 0),
  approved_count integer not null default 0 check (approved_count >= 0),
  published_count integer not null default 0 check (published_count >= 0),
  rejected_count integer not null default 0 check (rejected_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  options jsonb not null default '{}'::jsonb,
  last_error text null,
  started_at timestamptz null,
  finished_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uploader_jobs_season_scope_check
    check ((job_scope = 'season' and season_number is not null) or (job_scope = 'full_anime' and season_number is null)),
  constraint uploader_jobs_manual_url_check
    check (source_mode = 'automatic' or manual_source_url is not null)
);

create index if not exists uploader_jobs_status_created_idx
  on public.uploader_jobs (status, created_at asc);

create index if not exists uploader_jobs_series_created_idx
  on public.uploader_jobs (anime_series_id, created_at desc);

create table if not exists public.uploader_candidates (
  id text primary key,
  job_id text not null references public.uploader_jobs(id) on delete cascade,
  provider_id text null references public.uploader_providers(id) on delete set null,
  episode_number numeric(8,2) null,
  episode_title text not null default '',
  language_label text not null default '',
  season_number integer null,
  source_url text not null,
  source_host text not null,
  video_mode text not null default 'embed' check (video_mode in ('direct', 'embed')),
  validation_status text not null default 'pending'
    check (validation_status in ('pending', 'valid', 'unavailable', 'blocked', 'invalid', 'duplicate', 'needs_review')),
  review_status text not null default 'pending'
    check (review_status in ('pending', 'approved', 'rejected', 'published')),
  published_episode_id text null,
  idempotency_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  validation_message text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists uploader_candidates_job_review_idx
  on public.uploader_candidates (job_id, review_status, created_at asc);

create index if not exists uploader_candidates_job_episode_idx
  on public.uploader_candidates (job_id, episode_number);

create table if not exists public.uploader_audit_events (
  id bigint generated always as identity primary key,
  job_id text null references public.uploader_jobs(id) on delete set null,
  candidate_id text null references public.uploader_candidates(id) on delete set null,
  actor_type text not null check (actor_type in ('system', 'admin', 'telegram')),
  actor_id text null,
  event_type text not null,
  message text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists uploader_audit_job_created_idx
  on public.uploader_audit_events (job_id, created_at desc);

-- These tables are accessed only by the server using the Supabase service-role key.
-- Do not expose that key in browser code or Telegram messages.
alter table public.uploader_providers enable row level security;
alter table public.uploader_jobs enable row level security;
alter table public.uploader_candidates enable row level security;
alter table public.uploader_audit_events enable row level security;

revoke all on public.uploader_providers from anon, authenticated;
revoke all on public.uploader_jobs from anon, authenticated;
revoke all on public.uploader_candidates from anon, authenticated;
revoke all on public.uploader_audit_events from anon, authenticated;

comment on table public.uploader_providers is
  'Explicit allowlist of authorized embed providers. No providers are enabled by default.';
comment on table public.uploader_jobs is
  'Durable Smart Uploader jobs and resumable processing state.';
comment on table public.uploader_candidates is
  'Discovered episode embed candidates with validation, deduplication, and approval state.';
comment on table public.uploader_audit_events is
  'Append-only operational history for Smart Uploader jobs and review actions.';


-- Initial provider records supplied by the project owner.
-- Permission is recorded as user-confirmed. AniEmbed is enabled for candidate
-- generation only; generated embed URLs still require admin review.
insert into public.uploader_providers
  (id, name, adapter_key, allowed_hosts, enabled, permission_confirmed, notes)
values
  ('animehd', 'AnimeHD', 'animehd', array['animahd.com'], false, true,
   'Owner-confirmed permission. Adapter pending documented access-method review and tests.'),
  ('aniembed', 'AniEmbed', 'aniembed', array['aniembed.se'], true, true,
   'Owner-confirmed permission. Generates documented embed candidates; playback is not verified and approval is required.')
on conflict (id) do update set
  name = excluded.name,
  adapter_key = excluded.adapter_key,
  allowed_hosts = excluded.allowed_hosts,
  permission_confirmed = excluded.permission_confirmed,
  enabled = excluded.enabled,
  notes = excluded.notes,
  updated_at = now();
