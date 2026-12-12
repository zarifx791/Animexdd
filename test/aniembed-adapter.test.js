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
