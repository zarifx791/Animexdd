'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const metadata = require('./anilist-metadata');

const fixture = {
  id: 21,
  title: { english: 'Example Anime', romaji: 'Rei Anime', native: '例アニメ' },
  episodes: 12,
  seasonYear: 2024,
  format: 'TV',
  status: 'FINISHED',
  description: 'A short story overview.',
  coverImage: { extraLarge: 'https://cdn.example.test/poster.jpg', large: null },
  genres: ['Action', 'Mystery'],
  studios: { nodes: [{ name: 'Example Studio' }] },
  staff: { edges: [{ role: 'Original Story', node: { name: { full: 'A. Writer' } } }] }
};

function mockFetch(payload, capture) {
  return async (url, options) => {
    capture.url = url;
    capture.body = JSON.parse(options.body);
    return { ok: true, json: async () => payload };
  };
}

test('maps AniList metadata into the existing anime_series shape', () => {
  const anime = metadata.mapAnime(fixture);
  assert.equal(anime.title, 'Example Anime');
  assert.equal(anime.episodeCount, 12);
  assert.equal(anime.poster, 'https://cdn.example.test/poster.jpg');
  assert.equal(anime.genre, 'Action, Mystery');
  assert.equal(anime.studio, 'Example Studio');
  assert.equal(anime.writer, 'A. Writer');
  const row = metadata.toAnimeSeriesRow(anime, 'anime_test');
  assert.equal(row.id, 'anime_test');
  assert.equal(row.poster, anime.poster);
  assert.deepEqual(row.screenshots, []);
});

test('searchAnime sends a bounded non-adult AniList search', async () => {
  const capture = {};
  const fetchImpl = mockFetch({ data: { Page: { media: [fixture] } } }, capture);
  const results = await metadata.searchAnime(' Example Anime ', fetchImpl);
  assert.equal(capture.url, metadata.ANILIST_API);
  assert.equal(capture.body.variables.search, 'Example Anime');
  assert.match(capture.body.query, /isAdult: false/);
  assert.equal(results.length, 1);
  assert.equal(results[0].anilistId, 21);
});

test('getAnimeDetails validates the ID and maps a single result', async () => {
  const capture = {};
  const fetchImpl = mockFetch({ data: { Media: fixture } }, capture);
  const anime = await metadata.getAnimeDetails('21', fetchImpl);
  assert.equal(capture.body.variables.id, 21);
  assert.equal(anime.title, 'Example Anime');
  await assert.rejects(() => metadata.getAnimeDetails('bad', fetchImpl), /valid AniList ID/);
});

test('rejects metadata without a usable poster when creating a series row', () => {
  assert.throws(() => metadata.toAnimeSeriesRow({ title: 'No Poster', poster: '' }, 'anime_test'), /title and poster/);
});
