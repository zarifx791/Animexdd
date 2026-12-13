-- Add official, free-to-watch YouTube channel discovery to Smart Uploader.
-- RSS discovery is limited to the latest public uploads from these verified channels.
-- It does not download or re-host video files; candidates use YouTube's official embed player.

insert into public.uploader_providers
  (id, name, adapter_key, allowed_hosts, enabled, permission_confirmed, notes)
values
  ('youtube-official', 'Official YouTube Anime Channels', 'youtube-official',
   array['youtube.com', 'youtu.be'], true, true,
   'Owner-confirmed permission. RSS adapter checks only Muse India, Muse Asia, Ani-One Asia, and Ani-One India official channel IDs. Latest uploads only; per-video territory availability must be checked.')
on conflict (id) do update set
  name = excluded.name,
  adapter_key = excluded.adapter_key,
  allowed_hosts = excluded.allowed_hosts,
  permission_confirmed = excluded.permission_confirmed,
  enabled = excluded.enabled,
  notes = excluded.notes,
  updated_at = now();
