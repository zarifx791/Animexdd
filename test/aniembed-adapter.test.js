'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { HOST, buildEmbedUrl, createCandidate } = require('../bot/providers/aniembed');

test('builds AniEmbed documented episode URL with language options', () => {
  const url = new URL(buildEmbedUrl({ anilistId: 151807, episode: 3, language: 'dub' }));
  assert.equal(url.hostname, HOST);
  assert.equal(url.pathname, '/e/151807/3');
  assert.equal(url.searchParams.get('lang'), 'dub');
  assert.equal(url.searchParams.get('autoplay'), '0');
});

test('supports fractional episode labels and start time', () => {
  const url = new URL(buildEmbedUrl({ anilistId: 21, episode: 12.5, startSeconds: 90 }));
  assert.equal(url.pathname, '/e/21/12.5');
  assert.equal(url.searchParams.get('t'), '90');
});

test('rejects invalid AniList IDs, episodes and languages', () => {
  assert.throws(() => buildEmbedUrl({ anilistId: 0, episode: 1 }));
  assert.throws(() => buildEmbedUrl({ anilistId: 21, episode: 0 }));
  assert.throws(() => buildEmbedUrl({ anilistId: 21, episode: 1, language: 'raw' }));
});

test('creates an embed candidate without claiming it is verified', () => {
  const candidate = createCandidate({ animeTitle: '  Example   Anime ', anilistId: 21, episode: 1 });
  assert.equal(candidate.animeTitle, 'Example Anime');
  assert.equal(candidate.providerId, 'aniembed');
  assert.equal(candidate.videoMode, 'embed');
  assert.equal(candidate.validationStatus, 'needs_review');
});

test('searches AniList metadata without adult titles', async () => {
  let request;
  const fakeFetch = async (url, options) => {
    request = { url, options };
    return {
      ok: true,
      json: async () => ({ data: { Page: { media: [{
        id: 21, title: { english: 'Example Anime', romaji: 'Example' },
        episodes: 12, seasonYear: 2024, format: 'TV', status: 'FINISHED'
      }] } } })
    };
  };
  const { searchAnime, ANILIST_API } = require('../bot/providers/aniembed');
  const results = await searchAnime('Example Anime', fakeFetch);
  assert.equal(request.url, ANILIST_API);
  assert.match(request.options.body, /isAdult: false/);
  assert.equal(results[0].anilistId, 21);
  assert.equal(results[0].episodeCount, 12);
});

test('builds episode candidates for batches and leaves them unverified', () => {
  const { buildEpisodeCandidates } = require('../bot/providers/aniembed');
  const items = buildEpisodeCandidates({ anilistId: 21, title: 'Example Anime', episodeCount: 205 });
  assert.equal(items.length, 205);
  assert.equal(items[0].episodeNumber, 1);
  assert.equal(items[204].episodeNumber, 205);
  assert.equal(items[0].validationStatus, 'needs_review');
});

test('requires a selected AniList match and bounded batch size', () => {
  const { buildEpisodeCandidates } = require('../bot/providers/aniembed');
  assert.throws(() => buildEpisodeCandidates({ anilistId: 21, title: 'Example', episodeCount: 600 }), /split the job/);
  assert.throws(() => buildEpisodeCandidates({ anilistId: 21, title: 'Example', episodeCount: null }), /confirmed episode count/);
});

test('configured registry exposes AniEmbed discovery adapter', async () => {
  const { createConfiguredProviderRegistry } = require('../bot/providers');
  const configured = createConfiguredProviderRegistry();
  assert.deepEqual(configured.list(), [
    { id: 'aniembed', allowedHosts: ['aniembed.se'] },
    { id: 'youtube-official', allowedHosts: ['youtube.com', 'youtu.be'] }
  ]);
  const provider = configured.get('aniembed');
  const result = await provider.discover({
    animeTitle: 'Example Anime',
    anilistId: 21,
    episodeCount: 2
  });
  assert.equal(result.status, 'candidates_ready_for_review');
  assert.equal(result.candidates.length, 2);
});
