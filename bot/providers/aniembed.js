'use strict';

const HOST = 'aniembed.se';
const ANILIST_API = 'https://graphql.anilist.co';
const MAX_BATCH_EPISODES = 500;

function buildEmbedUrl({ anilistId, episode, language = 'sub', autoplay = false, startSeconds = 0 } = {}) {
  const id = Number(anilistId);
  const ep = Number(episode);
  const start = Number(startSeconds);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('A valid AniList ID is required');
  if (!Number.isFinite(ep) || ep <= 0 || ep > 9999) throw new Error('A valid episode number is required');
  if (!['sub', 'dub'].includes(language)) throw new Error('Language must be sub or dub');
  if (!Number.isSafeInteger(start) || start < 0 || start > 604800) throw new Error('Invalid start time');

  const url = new URL('/e/' + id + '/' + encodeURIComponent(String(ep)), 'https://' + HOST);
  const params = new URLSearchParams({ lang: language, autoplay: autoplay ? '1' : '0' });
  if (start > 0) params.set('t', String(start));
  url.search = params.toString();
  return url.toString();
}

async function searchAnime(title, fetchImpl = fetch) {
  const search = String(title || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  if (!search) throw new Error('Anime title is required');
  const query = `query ($search: String) {
    Page(page: 1, perPage: 10) {
      media(search: $search, type: ANIME, isAdult: false, sort: SEARCH_MATCH) {
        id
        title { romaji english native }
        episodes
        seasonYear
        format
        status
      }
    }
  }`;
  const response = await fetchImpl(ANILIST_API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query, variables: { search } })
  });
  if (!response.ok) throw new Error('AniList search request failed with HTTP ' + response.status);
  const payload = await response.json();
  if (payload.errors?.length) throw new Error('AniList search returned an error');
  return (payload.data?.Page?.media || []).map(item => ({
    anilistId: item.id,
    title: item.title?.english || item.title?.romaji || item.title?.native || 'Untitled',
    alternateTitles: [item.title?.romaji, item.title?.english, item.title?.native].filter(Boolean),
    episodeCount: item.episodes,
    seasonYear: item.seasonYear,
    format: item.format,
    status: item.status
  }));
}

function createCandidate({ animeTitle, anilistId, episode, language = 'sub' } = {}) {
  const title = String(animeTitle || '').trim().replace(/\s+/g, ' ').slice(0, 160);
  if (!title) throw new Error('Anime title is required');
  const sourceUrl = buildEmbedUrl({ anilistId, episode, language });
  return {
    providerId: 'aniembed',
    animeTitle: title,
    episodeNumber: Number(episode),
    languageLabel: language === 'dub' ? 'Dub' : 'Sub',
    sourceUrl,
    sourceHost: HOST,
    videoMode: 'embed',
    validationStatus: 'needs_review'
  };
}

function buildEpisodeCandidates(anime, language = 'sub', maxEpisodes = MAX_BATCH_EPISODES) {
  if (!anime || !Number.isSafeInteger(Number(anime.anilistId)) || Number(anime.anilistId) < 1) {
    throw new Error('Select a valid AniList anime result first');
  }
  const count = Number(anime.episodeCount);
  if (!Number.isSafeInteger(count) || count < 1) {
    throw new Error('AniList does not provide a confirmed episode count for this title');
  }
  if (!Number.isSafeInteger(maxEpisodes) || maxEpisodes < 1 || maxEpisodes > MAX_BATCH_EPISODES) {
    throw new Error('Batch size must be between 1 and ' + MAX_BATCH_EPISODES);
  }
  if (count > maxEpisodes) {
    throw new Error('This title has ' + count + ' episodes; split the job into batches of at most ' + maxEpisodes);
  }
  const title = anime.title || anime.alternateTitles?.[0];
  return Array.from({ length: count }, (_, index) => createCandidate({
    animeTitle: title,
    anilistId: Number(anime.anilistId),
    episode: index + 1,
    language
  }));
}

module.exports = { HOST, ANILIST_API, MAX_BATCH_EPISODES, buildEmbedUrl, searchAnime, createCandidate, buildEpisodeCandidates };
