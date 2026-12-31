'use strict';

const crypto = require('node:crypto');
const { createConfiguredProviderRegistry } = require('./providers');
const { parsePublicHttpsUrl } = require('./url-safety');
const youtubeOfficial = require('./providers/youtube-official');
const { resolveAnimeRequest } = require('./anime-title');
const linkChecker = require('./link-checker');

const pollMs = Math.max(5000, Number(process.env.UPLOADER_POLL_MS || 15000));
const batchSize = Math.min(500, Math.max(1, Number(process.env.UPLOADER_BATCH_SIZE || 500)));
const linkCheckIntervalMs = Math.max(60 * 60 * 1000, Number(process.env.UPLOADER_LINK_CHECK_INTERVAL_MS || 60 * 60 * 1000));
const linkCheckBatchSize = Math.min(100, Math.max(5, Number(process.env.UPLOADER_LINK_CHECK_BATCH_SIZE || 40)));

const db = require('./supabase-db');
const registry = createConfiguredProviderRegistry();
let stopping = false;
let lastLinkCheckAt = 0;

const normalizeTitle = value => String(value || '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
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
  const animeRequest = resolveAnimeRequest(job.anime_title);
  const rows = [];
  const notes = [];

  if (job.source_mode === 'manual' || job.source_mode === 'both') {
    const manual = parsePublicHttpsUrl(job.manual_source_url);
    const host = manual.hostname.toLowerCase().replace(/\.$/, '');
    const { data: approved, error } = await db.from('uploader_providers')
      .select('id,allowed_hosts').eq('permission_confirmed', true);
    if (error) throw error;
    let provider = (approved || []).find(p => (p.allowed_hosts || [])
      .some(h => host === h || host.endsWith('.' + h)));
    let sourceUrl = manual.toString();
    let metadata = { source: 'manual', requiresEpisodeMapping: true };
    if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      const videoId = youtubeOfficial.parseVideoId(sourceUrl);
      if (!videoId || !(await youtubeOfficial.isOfficialVideo(videoId))) {
        throw new Error('This YouTube video was not found in the latest RSS uploads of the configured official channels.');
      }
      provider = (approved || []).find(p => p.id === 'youtube-official');
      if (!provider) throw new Error('Official YouTube provider is not configured in uploader_providers.');
      sourceUrl = 'https://www.youtube.com/embed/' + videoId;
      metadata = { source: 'manual-official-youtube', youtubeVideoId: videoId, requiresEpisodeMapping: true };
    }
    if (!provider) throw new Error('Manual source host is not in the permission-confirmed allowlist');
    rows.push(toCandidateRow(job, {
      providerId: provider.id, episodeNumber: null,
      episodeTitle: 'Manual source — episode mapping required',
      languageLabel: 'Unspecified', sourceUrl,
      sourceHost: host, videoMode: 'embed', validationStatus: 'needs_review',
      metadata
    }));
    notes.push('Manual URL added for review; episode mapping is required.');
  }

  if (job.source_mode === 'automatic' || job.source_mode === 'both') {
    const { data: enabled, error } = await db.from('uploader_providers')
      .select('id,name,adapter_key').eq('enabled', true).eq('permission_confirmed', true);
    if (error) throw error;
    const activeProviders = enabled || [];
    if (!activeProviders.length) {
      notes.push('No automatic adapter is enabled in uploader_providers.');
    } else if (job.job_scope === 'season') {
      notes.push('Season-specific filtering is not available yet; no season candidates were generated.');
    } else {
      for (const provider of activeProviders) {
        const adapter = registry.get(provider.adapter_key);
        if (!adapter) {
          notes.push('No code adapter is registered for provider: ' + provider.id);
          continue;
        }
        if (provider.adapter_key === 'aniembed') {
          const search = await adapter.discover({ animeTitle: animeRequest.searchTitle });
          const exact = exactTitleMatch(search.matches, animeRequest.searchTitle);
          if (exact.length !== 1) {
            options.discoveryMatches = search.matches;
            options.discoveryNeedsSelection = true;
            notes.push(exact.length ? 'AniEmbed: multiple exact title matches need admin selection.' : 'AniEmbed: no exact title match; admin selection is required.');
            continue;
          }
          const selected = exact[0];
          options.selectedAnime = selected;
          options.language = animeRequest.language;
          options.requestedLanguage = animeRequest.requestedLanguage;
          if (!Number.isSafeInteger(Number(selected.episodeCount)) || selected.episodeCount < 1 || selected.episodeCount > batchSize) {
            notes.push('AniEmbed: episode count is unknown or exceeds batch size; split or review this job.');
            continue;
          }
          const built = await adapter.discover({
            animeTitle: selected.title, anilistId: selected.anilistId,
            episodeCount: selected.episodeCount,
            language: animeRequest.language
          });
          for (const candidate of built.candidates) {
            rows.push(toCandidateRow(job, {
              ...candidate,
              episodeTitle: candidate.episodeTitle || 'Episode ' + candidate.episodeNumber,
              languageLabel: animeRequest.requestedLanguage,
              metadata: { ...(candidate.metadata || {}), anilistId: selected.anilistId, animeTitle: selected.title }
            }));
          }
          notes.push('AniEmbed generated ' + built.candidates.length + ' URL-pattern candidates from AniList metadata; provider catalogue existence, licensing and playback are not verified.');
        } else {
          const found = await adapter.discover({ animeTitle: animeRequest.searchTitle });
          if (provider.adapter_key === 'youtube-official' && found.feedsSucceeded === 0) {
            throw new Error('All configured official YouTube channel feeds failed; no discovery result could be verified.');
          }
          for (const candidate of found.candidates || []) rows.push(toCandidateRow(job, candidate));
          notes.push(...(found.notes || []));
          notes.push(provider.name + ': found ' + (found.candidates || []).length + ' official-channel candidate(s).');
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

async function notifyJobOwner(job, message) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = String(job?.requested_by || '').trim();
  if (!botToken || !/^-?\d+$/.test(chatId) || chatId === '0') return;
  try {
    const response = await fetch('https://api.telegram.org/bot' + botToken + '/sendMessage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message, disable_web_page_preview: true })
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram notification failed');
  } catch (error) {
    console.error('Job notification failed:', job.id, error.message || String(error));
  }
}

async function notifyLinkCheckAdmins(message) {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatIds = [...new Set(String(process.env.TELEGRAM_ADMIN_IDS || '')
    .split(',').map(value => value.trim()).filter(value => /^-?\d+$/.test(value) && value !== '0'))];
  if (!botToken || !chatIds.length) return;
  for (const chatId of chatIds) {
    try {
      const response = await fetch('https://api.telegram.org/bot' + botToken + '/sendMessage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: message, disable_web_page_preview: true })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.description || 'Telegram notification failed');
    } catch (error) {
      console.error('Link-check notification failed for admin:', chatId, error.message || String(error));
    }
  }
}

async function runScheduledLinkChecks() {
  if (Date.now() - lastLinkCheckAt < linkCheckIntervalMs) return;
  lastLinkCheckAt = Date.now();
  const result = await linkChecker.checkBatch(db, {
    limit: linkCheckBatchSize,
    force: false,
    maxAgeMs: 24 * 60 * 60 * 1000
  });
  if (!result.checked) {
    console.log('Scheduled link check: no due allowlisted episode links.');
    return;
  }
  const counts = result.summary || {};
  console.log('Scheduled link check completed:', { checked: result.checked, summary: counts, skipped: result.skipped });
  const issues = (counts.unavailable || 0) + (counts.verification_required || 0) +
    (counts.rate_limited || 0) + (counts.temporary_error || 0) + (counts.redirect || 0) + (counts.unknown_response || 0);
  if (issues) {
    const details = result.items.filter(item => item.status !== 'reachable').slice(0, 3)
      .map(item => '• ' + item.title + ' — ' + item.status + (item.httpStatus ? ' (HTTP ' + item.httpStatus + ')' : '') + '\n' + String(item.sourceUrl || '').slice(0, 240))
      .join('\n');
    await notifyLinkCheckAdmins('MiraAnime link-check report\nChecked: ' + result.checked +
      '\nUnavailable: ' + (counts.unavailable || 0) +
      '\nVerification required: ' + (counts.verification_required || 0) +
      '\nRate limited: ' + (counts.rate_limited || 0) +
      '\nTemporary/redirect/uncertain: ' + ((counts.temporary_error || 0) + (counts.redirect || 0) + (counts.unknown_response || 0)) +
      (details ? '\n\nNeeds attention:\n' + details : '') +
      '\n\nUse /checklinks to run a manual check. No episodes were deleted or unpublished.');
  }
}

async function tick() {
  const job = await claimNextJob();
  if (!job) return;
  console.log('Discovering:', job.id, job.anime_title, job.source_mode);
  try {
    const result = await processJob(job);
    console.log('Awaiting approval:', job.id, result);
    const notes = (result.notes || []).slice(0, 4).map(note => '• ' + String(note).slice(0, 220));
    await notifyJobOwner(job,
      'MiraAnime uploader finished discovery.\n' + job.anime_title +
      '\nCandidates found: ' + result.totalCandidates +
      '\nStatus: awaiting review' +
      (notes.length ? '\n\nDetails:\n' + notes.join('\n') : '') +
      '\n\nUse /review ' + job.id + ' to inspect candidates. No episodes were published.');
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    await db.from('uploader_jobs').update({
      status: 'failed', last_error: message,
      error_count: Number(job.error_count || 0) + 1,
      updated_at: new Date().toISOString()
    }).eq('id', job.id).eq('status', 'discovering');
    await audit(job.id, 'discovery_failed', message);
    console.error('Job failed:', job.id, message);
    await notifyJobOwner(job, 'MiraAnime uploader could not finish: ' + job.anime_title +
      '\nReason: ' + message.slice(0, 500) + '\nJob ID: ' + job.id);
  }
}

async function main() {
  console.log('Animexd Smart Uploader worker started. Discovery only; publishing remains approval-gated.');
  while (!stopping) {
    try { await tick(); }
    catch (error) { console.error('Worker tick failed:', error.message || error); }
    try { await runScheduledLinkChecks(); }
    catch (error) { console.error('Scheduled link check failed:', error.message || error); }
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}

process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
main();

module.exports = { normalizeTitle, exactTitleMatch, processJob };
