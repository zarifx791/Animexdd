'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveAnimeRequest } = require('./anime-title');

test('removes season and dub qualifiers before AniList lookup', () => {
  const result = resolveAnimeRequest('Aot season 1 Hindi dubed');
  assert.equal(result.searchTitle, 'Attack on Titan');
  assert.equal(result.language, 'dub');
  assert.equal(result.requestedLanguage, 'Hindi dub');
});

test('keeps ordinary anime titles intact', () => {
  const result = resolveAnimeRequest('One Piece');
  assert.equal(result.searchTitle, 'One Piece');
  assert.equal(result.language, 'sub');
});

test('recognizes alternate Attack on Titan title', () => {
  assert.equal(resolveAnimeRequest('Shingeki no Kyojin Season 1').searchTitle, 'Attack on Titan');
});
