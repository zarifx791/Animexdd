'use strict';

const { parsePublicHttpsUrl, validatePublicHttpsUrl } = require('./url-safety');

const DEFAULT_CHECK_AGE_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_BATCH_SIZE = 100;
const CHECK_CONCURRENCY = 3;

function hostMatches(hostname, allowedHosts) {
  const host = String(hostname || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  return (allowedHosts || []).some(value => {
    const allowed = String(value || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
    return allowed && (host === allowed || host.endsWith('.' + allowed));
  });
}

function resolveProviderForEpisode(episode, providers) {
  const raw = String(episode?.video_url || '').trim();
  if (!raw.startsWith('https://')) return null;
  let hostname;
  try { hostname = new URL(raw).hostname; } catch { return null; }
  const preferred = (providers || []).find(provider => provider.id === episode.video_provider);
  const ordered = preferred
    ? [preferred, ...(providers || []).filter(provider => provider.id !== preferred.id)]
    : (providers || []);
  return ordered.find(provider =>
    provider.enabled && provider.permission_confirmed && hostMatches(hostname, provider.allowed_hosts)
  ) || null;
}

function classifyHttpStatus(status) {
  if (status >= 200 && status < 300) {
    return { status: 'reachable', note: 'HTTP response received. Actual player playback and iframe rendering are not confirmed.' };
  }
  if (status >= 300 && status < 400) {
    return { status: 'redirect', note: 'The source redirected. Redirects are not followed automatically; open it in a normal browser to review.' };
  }
  if ([401, 403].includes(status)) {
    return { status: 'verification_required', note: 'The source requires authorization or returned an access challenge. Manual browser verification is needed.' };
  }
  if (status === 429) {
    return { status: 'rate_limited', note: 'The source rate-limited the checker. It will not retry aggressively.' };
  }
  if ([404, 410].includes(status)) {
    return { status: 'unavailable', note: 'The source returned not found or gone.' };
  }
  if ([408, 425, 500, 502, 503, 504].includes(status) || status >= 500) {
    return { status: 'temporary_error', note: 'The source or network returned a temporary server error.' };
  }
  return { status: 'unknown_response', note: 'The source returned an HTTP status that does not prove playback availability.' };
}

async function probeUrl(url, {
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'user-agent': 'MiraAnimeLinkChecker/1.0 (+https://animexdd.onrender.com)' }
    });
  } catch (error) {
    return {
      status: 'temporary_error', httpStatus: null,
      note: 'Network check failed: ' + String(error?.name || 'Error').slice(0, 80)
    };
  }

  if (response.status === 405 || response.status === 501) {
    if (response.body) await response.body.cancel().catch(() => {});
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'user-agent': 'MiraAnimeLinkChecker/1.0 (+https://animexdd.onrender.com)',
          range: 'bytes=0-0'
        }
      });
    } catch (error) {
      return {
        status: 'temporary_error', httpStatus: null,
        note: 'The source refused HEAD and the small range check failed: ' + String(error?.name || 'Error').slice(0, 80)
      };
    }
  }

  const result = classifyHttpStatus(response.status);
  const httpStatus = response.status;
  if (response.body) await response.body.cancel().catch(() => {});
  return { ...result, httpStatus };
}

async function checkEpisode(episode, provider, options = {}) {
  const raw = String(episode.video_url || '').trim();
  if (!raw.startsWith('https://')) {
    return {
      episodeId: episode.id, title: episode.title, sourceUrl: raw,
      sourceHost: '', status: 'unknown_response', httpStatus: null,
      note: 'This is not an HTTPS external link, so the remote checker skipped it.'
    };
  }

  let parsedUrl;
  try {
    parsedUrl = parsePublicHttpsUrl(raw);
  } catch (error) {
    return {
      episodeId: episode.id, title: episode.title, sourceUrl: raw,
      sourceHost: '', status: 'unknown_response', httpStatus: null,
      note: 'URL safety check blocked this destination: ' + String(error.message || error).slice(0, 180)
    };
  }

  if (!provider || !provider.enabled || !provider.permission_confirmed ||
      !hostMatches(parsedUrl.hostname, provider.allowed_hosts)) {
    return {
      episodeId: episode.id, title: episode.title, sourceUrl: raw,
      sourceHost: parsedUrl.hostname, status: 'unknown_response', httpStatus: null,
      note: 'No enabled, permission-confirmed provider allowlist matches this host. No request was sent.'
    };
  }

  let safeUrl;
  try {
    safeUrl = await validatePublicHttpsUrl(parsedUrl.href, options.resolver);
  } catch (error) {
    return {
      episodeId: episode.id, title: episode.title, sourceUrl: raw,
      sourceHost: parsedUrl.hostname, status: 'unknown_response', httpStatus: null,
      note: 'DNS/public-network safety check blocked this destination: ' + String(error.message || error).slice(0, 180)
    };
  }

  const result = await probeUrl(safeUrl.href, options);
  return {
    episodeId: episode.id, title: episode.title, sourceUrl: raw,
    sourceHost: safeUrl.hostname, status: result.status,
    httpStatus: result.httpStatus, note: result.note
  };
}

async function checkBatch(db, {
  limit = 30,
  force = false,
  maxAgeMs = DEFAULT_CHECK_AGE_MS,
  fetchImpl = fetch,
  resolver
} = {}) {
  const batchLimit = Math.min(MAX_BATCH_SIZE, Math.max(1, Number(limit) || 30));
  const [{ data: providers, error: providerError }, { data: episodes, error: episodeError }] = await Promise.all([
    db.from('uploader_providers')
      .select('id,allowed_hosts,enabled,permission_confirmed')
      .eq('enabled', true).eq('permission_confirmed', true),
    db.from('episodes')
      .select('id,title,video_url,video_provider,video_mode,created_at')
      .eq('published', true).order('created_at', { ascending: false }).limit(1000)
  ]);
  if (providerError) throw providerError;
  if (episodeError) throw episodeError;
  const providerByEpisode = new Map();
  const externalEpisodes = (episodes || []).filter(row => {
    const matched = resolveProviderForEpisode(row, providers || []);
    if (!matched) return false;
    providerByEpisode.set(row.id, matched);
    return true;
  });
  if (!externalEpisodes.length) {
    return { checked: 0, summary: {}, items: [], skipped: (episodes || []).length };
  }

  const ids = externalEpisodes.map(row => row.id);
  const { data: checkRows, error: checkError } = await db.from('uploader_link_checks')
    .select('episode_id,check_status,checked_at,consecutive_failures').in('episode_id', ids);
  if (checkError) throw checkError;
  const previousById = new Map((checkRows || []).map(row => [row.episode_id, row]));
  const cutoff = Date.now() - maxAgeMs;
  const due = externalEpisodes.filter(row => {
    const previous = previousById.get(row.id);
    return force || !previous || !previous.checked_at || Date.parse(previous.checked_at) < cutoff;
  }).sort((a, b) => {
    const aTime = Date.parse(previousById.get(a.id)?.checked_at || '') || 0;
    const bTime = Date.parse(previousById.get(b.id)?.checked_at || '') || 0;
    return aTime - bTime;
  }).slice(0, batchLimit);

  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < due.length) {
      const episode = due[cursor++];
      const provider = providerByEpisode.get(episode.id);
      const result = await checkEpisode(episode, provider, { fetchImpl, resolver });
      const previous = previousById.get(episode.id);
      const failures = result.status === 'unavailable'
        ? Number(previous?.consecutive_failures || 0) + 1
        : result.status === 'reachable' ? 0 : Number(previous?.consecutive_failures || 0);
      results.push({
        episode_id: episode.id,
        source_host: result.sourceHost || '',
        check_status: result.status,
        http_status: result.httpStatus,
        checked_at: new Date().toISOString(),
        consecutive_failures: failures,
        note: result.note.slice(0, 500),
        updated_at: new Date().toISOString(),
        ...result
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, due.length) }, () => worker()));

  if (results.length) {
    const rows = results.map(row => ({
      episode_id: row.episode_id,
      source_host: row.source_host,
      check_status: row.check_status,
      http_status: row.http_status,
      checked_at: row.checked_at,
      consecutive_failures: row.consecutive_failures,
      note: row.note,
      updated_at: row.updated_at
    }));
    const { error } = await db.from('uploader_link_checks').upsert(rows, { onConflict: 'episode_id' });
    if (error) throw error;
  }

  const summary = {};
  for (const row of results) summary[row.status] = (summary[row.status] || 0) + 1;
  return {
    checked: results.length,
    availableForChecking: externalEpisodes.length,
    skipped: (episodes || []).length - externalEpisodes.length,
    summary,
    items: results.sort((a, b) => a.title.localeCompare(b.title))
  };
}

module.exports = {
  DEFAULT_CHECK_AGE_MS,
  classifyHttpStatus,
  hostMatches,
  resolveProviderForEpisode,
  probeUrl,
  checkEpisode,
  checkBatch
};
