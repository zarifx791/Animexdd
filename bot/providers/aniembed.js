'use strict';

const HOST = 'aniembed.se';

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

module.exports = { HOST, buildEmbedUrl, createCandidate };
