-- Atomic publishing for Animexd Smart Uploader candidates.
-- Run once in Supabase SQL Editor after the Smart Uploader tables exist.
-- Only candidates from permission-confirmed provider hosts can be published.

create or replace function public.publish_uploader_candidate(
  p_candidate_id text,
  p_series_id text,
  p_episode_number numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_candidate public.uploader_candidates%rowtype;
  v_job public.uploader_jobs%rowtype;
  v_series public.anime_series%rowtype;
  v_provider public.uploader_providers%rowtype;
  v_episode_id text;
  v_episode_number numeric;
  v_episode_title text;
  v_source_host text;
  v_episode_created boolean := false;
begin
  select * into v_candidate
  from public.uploader_candidates
  where id = p_candidate_id
  for update;

  if not found then
    raise exception 'Candidate not found.';
  end if;

  if v_candidate.review_status = 'published' and v_candidate.published_episode_id is not null then
    return jsonb_build_object(
      'published', true,
      'alreadyPublished', true,
      'episodeId', v_candidate.published_episode_id
    );
  end if;

  if v_candidate.review_status not in ('pending', 'approved') then
    raise exception 'Candidate must be pending or approved before publishing.';
  end if;

  if v_candidate.validation_status in ('invalid', 'unavailable', 'blocked', 'duplicate') then
    raise exception 'This candidate is marked % and cannot be published.', v_candidate.validation_status;
  end if;

  if v_candidate.source_url !~ '^https://[^/[:space:]]+'
     or v_candidate.video_mode not in ('embed', 'direct') then
    raise exception 'Candidate source URL or video mode is invalid.';
  end if;

  -- Derive the host from the URL itself; never trust the separately stored source_host.
  v_source_host := lower(rtrim((regexp_match(v_candidate.source_url, '^https://([^/:?#]+)'))[1], '.'));
  if v_source_host is null or v_source_host = '' then
    raise exception 'Candidate source URL has no valid host.';
  end if;

  select * into v_job from public.uploader_jobs where id = v_candidate.job_id;
  if not found then
    raise exception 'Uploader job not found.';
  end if;

  if p_series_id is null or btrim(p_series_id) = '' then
    raise exception 'Choose an Animexd anime page before publishing.';
  end if;

  select * into v_series from public.anime_series where id = p_series_id;
  if not found then
    raise exception 'Selected anime page was not found.';
  end if;

  v_episode_number := coalesce(p_episode_number, v_candidate.episode_number);
  if v_episode_number is null or v_episode_number <= 0 then
    raise exception 'Episode mapping is required. Enter a valid episode number.';
  end if;

  if v_candidate.provider_id is null then
    raise exception 'Candidate has no approved provider mapping.';
  end if;

  select * into v_provider
  from public.uploader_providers
  where id = v_candidate.provider_id
    and permission_confirmed = true;

  if not found or not exists (
    select 1
    from unnest(v_provider.allowed_hosts) as allowed_host
    where v_source_host = lower(allowed_host)
       or v_source_host like ('%.' || lower(allowed_host))
  ) then
    raise exception 'Candidate host is not in a permission-confirmed provider allowlist.';
  end if;

  -- Serialize matching series/source publishes so concurrent jobs cannot create duplicates.
  perform pg_advisory_xact_lock(hashtextextended(p_series_id || '|' || v_candidate.source_url, 0));

  -- Reuse an existing episode with the same series and source URL instead of duplicating it.
  select id into v_episode_id
  from public.episodes
  where series_id = p_series_id and video_url = v_candidate.source_url
  limit 1;

  if v_episode_id is null then
    v_episode_id := gen_random_uuid()::text;
    v_episode_title := nullif(btrim(v_candidate.episode_title), '');
    if v_episode_title is null or v_episode_title ilike 'manual source%' then
      v_episode_title := v_series.title || ' — Episode ' || trim(to_char(v_episode_number, 'FM999999990.99'));
    end if;

    insert into public.episodes (
      id, title, description, series_id, video_url,
      video_provider, video_mode, published
    ) values (
      v_episode_id, left(v_episode_title, 160), '',
      p_series_id, v_candidate.source_url,
      left(v_provider.id, 30), v_candidate.video_mode, true
    );
    v_episode_created := true;
  end if;

  update public.uploader_candidates
  set review_status = 'published',
      published_episode_id = v_episode_id,
      updated_at = now()
  where id = p_candidate_id;

  -- Count each candidate approval once, but count a published episode only when
  -- this call actually inserted a new episodes row (not when it reused one).
  update public.uploader_jobs
  set approved_count = approved_count + 1,
      published_count = published_count + case when v_episode_created then 1 else 0 end,
      updated_at = now()
  where id = v_job.id;

  insert into public.uploader_audit_events (
    job_id, candidate_id, actor_type, actor_id, event_type, message,
    details
  ) values (
    v_candidate.job_id, v_candidate.id, 'admin', 'web-admin',
    'candidate_published', 'Uploader candidate published to the selected anime gallery.',
    jsonb_build_object('episode_id', v_episode_id, 'series_id', p_series_id, 'episode_number', v_episode_number)
  );

  return jsonb_build_object(
    'published', true,
    'alreadyPublished', false,
    'episodeId', v_episode_id,
    'seriesId', p_series_id,
    'episodeNumber', v_episode_number
  );
end;
$$;

revoke all on function public.publish_uploader_candidate(text, text, numeric) from public, anon, authenticated;
grant execute on function public.publish_uploader_candidate(text, text, numeric) to service_role;
