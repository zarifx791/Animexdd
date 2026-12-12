'use strict';

const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { createConfiguredProviderRegistry } = require('./providers');
const { parsePublicHttpsUrl } = require('./url-safety');

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const pollMs = Math.max(5000, Number(process.env.UPLOADER_POLL_MS || 15000));
const batchSize = Math.min(500, Math.max(1, Number(process.env.UPLOADER_BATCH_SIZE || 500)));

if (!url || !key) {
  console.error('Worker requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const registry = createConfiguredProviderRegistry();
let stopping = false;

const normalizeTitle = value => String(value || '').toLocaleLowerCase().replace(/[^\\p{L}\\p{N}]+/gu, ' ').trim();
const makeId = () => 'cand_' + crypto.randomUUID().replace(/-/g, '');

function exactTitleMatch(matches, requestedTitle) {
  const target = normalizeTitle(requestedTitle);
  return matches.filter(item => [item.title, ...(item.alternateTitles || [])]
    .some(title => normalizeTitle(title) === target));
}

async function audit(jobId, eventType, message, details = {}) {
  const { error } = await db.from('uploader_audit_events').insert({
    job_id: jobId, actor_type: 'system', actor_id: 'uploader-worker',
    event_type: eventType, message, details
  });
  if (error) console.error('Audit write failed:', error.message);
}

function toCandidateRow(job, item) {
  const key = crypto.createHash('sha256').update([
    job.id, item.providerId, item.episodeNumber ?? 'unmapped',
    item.languageLabel || '', item.sourceUrl
  ].join('|')).digest('hex');
  return {
    id: makeId(), job_id: job.id, provider_id: item.providerId,
    episode_number: item.episodeNumber ?? null,
    episode_title: item.episodeTitle || '',
    language_label: item.languageLabel || '',
    season_number: job.job_scope === 'season' ? job.season_number : null,
    source_url: item.sourceUrl, source_host: item.sourceHost,
    video_mode: item.videoMode || 'embed',
    validation_status: item.validationStatus || 'needs_review',
    review_status: 'pending', idempotency_key: key,
    metadata: item.metadata || {}
  };
}

async function processJob(job) {
  const options = { ...(job.options || {}) };
  const rows = [];
  const notes = [];

  if (job.source_mode === 'manual' || job.source_mode === 'both') {
    const manual = parsePublicHttpsUrl(job.manual_source_url);
    const host = manual.hostname.toLowerCase().replace(/\\.$/, '');
    const { data: approved, error } = await db.from('uploader_providers')
      .select('id,allowed_hosts').eq('permission_confirmed', true);
    if (error) throw error;
    const provider = (approved || []).find(p => (p.allowed_hosts || [])
      .some(h => host === h || host.endsWith('.' + h)));
    if (!provider) throw new Error('Manual source host is not in the permission-confirmed allowlist');
    rows.push(toCandidateRow(job, {
      providerId: provider.id, episodeNumber: null,
      episodeTitle: 'Manual source — episode mapping required',
      languageLabel: 'Unspecified', sourceUrl: manual.toString(),
      sourceHost: host, videoMode: 'embed', validationStatus: 'needs_review',
      metadata: { source: 'manual', requiresEpisodeMapping: true }
    }));
    notes.push('Manual URL added for review; episode mapping is required.');
  }

  if (job.source_mode === 'automatic' || job.source_mode === 'both') {
    const { data: enabled, error } = await db.from('uploader_providers')
      .select('id,adapter_key').eq('enabled', true).eq('permission_confirmed', true);
    if (error) throw error;
    const active = (enabled || []).some(p => p.id === 'aniembed' && p.adapter_key === 'aniembed');
    if (!active) {
      notes.push('No automatic adapter is enabled in uploader_providers.');
    } else if (job.job_scope === 'season') {
      notes.push('Season mapping is not available yet; no full-series episodes were generated.');
    } else {
      const adapter = registry.get('aniembed');
      const search = await adapter.discover({ animeTitle: job.anime_title });
      const exact = exactTitleMatch(search.matches, job.anime_title);
      if (exact.length !== 1) {
        options.discoveryMatches = search.matches;
        options.discoveryNeedsSelection = true;
        notes.push(exact.length ? 'Multiple exact title matches need admin selection.' : 'No exact title match; admin selection is required.');
      } else {
        const selected = exact[0];
        options.selectedAnime = selected;
        if (!Number.isSafeInteger(Number(selected.episodeCount)) || selected.episodeCount < 1 || selected.episodeCount > batchSize) {
          notes.push('Episode count is unknown or exceeds batch size; split or review this job.');
        } else {
          const built = await adapter.discover({
            animeTitle: selected.title, anilistId: selected.anilistId,
            episodeCount: selected.episodeCount,
            language: options.language === 'dub' ? 'dub' : 'sub'
          });
          for (const candidate of built.candidates) {
            rows.push(toCandidateRow(job, {
              ...candidate,
              metadata: { anilistId: selected.anilistId, animeTitle: selected.title }
            }));
          }
          notes.push('Generated ' + built.candidates.length + ' documented embed URLs; playback availability is not verified.');
        }
      }
    }
  }

  if (rows.length) {
    const { error } = await db.from('uploader_candidates')
      .upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true });
    if (error) throw error;
  }
  const { count, error: countError } = await db.from('uploader_candidates')
    .select('id', { count: 'exact', head: true }).eq('job_id', job.id);
  if (countError) throw countError;

  const { error: updateError } = await db.from('uploader_jobs').update({
    status: 'awaiting_approval', total_candidates: count || 0,
    options: { ...options, workerNotes: notes }, last_error: null,
    updated_at: new Date().toISOString()
  }).eq('id', job.id).eq('status', 'discovering');
  if (updateError) throw updateError;
  await audit(job.id, 'discovery_finished', 'Candidates are waiting for admin review.', {
    totalCandidates: count || 0, notes
  });
  return { totalCandidates: count || 0, notes };
}

async function claimNextJob() {
  const { data, error } = await db.from('uploader_jobs').select('*')
    .eq('status', 'queued').order('created_at', { ascending: true }).limit(1);
  if (error) throw error;
  if (!data?.length) return null;
  const job = data[0];
  const { data: claimed, error: claimError } = await db.from('uploader_jobs')
    .update({ status: 'discovering', started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', job.id).eq('status', 'queued').select('*').maybeSingle();
  if (claimError) throw claimError;
  return claimed || null;
}

async function tick() {
  const job = await claimNextJob();
  if (!job) return;
  console.log('Discovering:', job.id, job.anime_title, job.source_mode);
  try {
    const result = await processJob(job);
    console.log('Awaiting approval:', job.id, result);
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    await db.from('uploader_jobs').update({
      status: 'failed', last_error: message,
      error_count: Number(job.error_count || 0) + 1,
      updated_at: new Date().toISOString()
    }).eq('id', job.id).eq('status', 'discovering');
    await audit(job.id, 'discovery_failed', message);
    console.error('Job failed:', job.id, message);
  }
}

async function main() {
  console.log('Animexd Smart Uploader worker started. Discovery only; publishing remains approval-gated.');
  while (!stopping) {
    try { await tick(); }
    catch (error) { console.error('Worker tick failed:', error.message || error); }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}

process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
main();

module.exports = { normalizeTitle, exactTitleMatch, processJob };
