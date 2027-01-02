'use strict';

const ANILIST_API = 'https://graphql.anilist.co';
const TRENDING_QUERY = 'query { Page(page: 1, perPage: 50) { media(type: ANIME, isAdult: false, sort: [TRENDING_DESC, POPULARITY_DESC]) { id title { english romaji native } trending popularity averageScore } } }';

function normalizeTitle(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function titleAliases(item) {
  return [item?.title?.english, item?.title?.romaji, item?.title?.native]
    .map(normalizeTitle).filter(Boolean);
}

function buildExactRanking(seriesRows, mediaRows, limit = 30) {
  const byTitle = new Map();
  for (const row of seriesRows || []) {
    const key = normalizeTitle(row.title);
    if (!key) continue;
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push(row);
  }
  const usedSeries = new Set();
  const ranked = [];
  for (const media of mediaRows || []) {
    const matches = new Map();
    for (const alias of titleAliases(media)) {
      for (const row of byTitle.get(alias) || []) matches.set(row.id, row);
    }
    // Exact title only; ambiguous matches are deliberately not auto-ranked.
    if (matches.size !== 1) continue;
    const row = [...matches.values()][0];
    if (usedSeries.has(row.id)) continue;
    usedSeries.add(row.id);
    ranked.push({
      series_id: row.id,
      anilist_id: Number(media.id),
      rank: ranked.length + 1,
      trending: Number.isFinite(Number(media.trending)) ? Number(media.trending) : 0,
      popularity: Number.isFinite(Number(media.popularity)) ? Number(media.popularity) : 0,
      average_score: media.averageScore == null ? null : (Number.isFinite(Number(media.averageScore)) ? Number(media.averageScore) : null),
      updated_at: new Date().toISOString()
    });
    if (ranked.length >= limit) break;
  }
  return ranked;
}

async function fetchTrending(fetchImpl = fetch) {
  const response = await fetchImpl(ANILIST_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query: TRENDING_QUERY })
  });
  if (!response.ok) throw new Error('AniList trending request failed with HTTP ' + response.status);
  const payload = await response.json();
  if (payload.errors?.length) throw new Error('AniList returned a trending GraphQL error');
  return payload.data?.Page?.media || [];
}

async function getSettings(db) {
  const { data, error } = await db.from('anime_home_settings')
    .select('auto_enabled,last_refreshed_at').eq('id', 'home').maybeSingle();
  if (error) throw error;
  return data || { auto_enabled: false, last_refreshed_at: null };
}

async function setEnabled(db, enabled) {
  const { error } = await db.from('anime_home_settings').upsert({
    id: 'home', auto_enabled: Boolean(enabled), updated_at: new Date().toISOString()
  }, { onConflict: 'id' });
  if (error) throw error;
  return getSettings(db);
}

async function refreshTrending(db, fetchImpl = fetch) {
  const media = await fetchTrending(fetchImpl);
  const { data: series, error: seriesError } = await db.from('anime_series').select('id,title');
  if (seriesError) throw seriesError;
  const ranking = buildExactRanking(series || [], media, 30);
  const { error: clearError } = await db.from('anime_home_ranking').delete().gte('rank', 1);
  if (clearError) throw clearError;
  if (ranking.length) {
    const { error } = await db.from('anime_home_ranking').insert(ranking);
    if (error) throw error;
  }
  const refreshedAt = new Date().toISOString();
  const { error: settingsError } = await db.from('anime_home_settings').upsert({
    id: 'home', last_refreshed_at: refreshedAt, updated_at: refreshedAt
  }, { onConflict: 'id' });
  if (settingsError) throw settingsError;
  return { fetched: media.length, matched: ranking.length, refreshedAt };
}

module.exports = {
  ANILIST_API, TRENDING_QUERY, normalizeTitle, buildExactRanking,
  fetchTrending, getSettings, setEnabled, refreshTrending
};
