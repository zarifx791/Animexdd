'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildExactRanking, normalizeTitle } = require('./trending-manager');

test('normalizes Unicode titles and punctuation consistently', () => {
  assert.equal(normalizeTitle('Frieren: Beyond Journey’s End'), 'frieren beyond journey s end');
});

test('ranks exact, unambiguous local catalogue matches only', () => {
  const series = [
    { id: 's1', title: 'Frieren: Beyond Journey’s End' },
    { id: 's2', title: 'Demon Slayer' },
    { id: 's3', title: 'Duplicate Title' },
    { id: 's4', title: 'Duplicate Title' }
  ];
  const media = [
    { id: 1, title: { english: 'Frieren: Beyond Journey’s End' }, trending: 99, popularity: 900 },
    { id: 2, title: { english: 'Demon Slayer' }, trending: 80, popularity: 800 },
    { id: 3, title: { english: 'Duplicate Title' }, trending: 70, popularity: 700 },
    { id: 4, title: { english: 'Not in catalogue' }, trending: 60, popularity: 600 }
  ];
  const result = buildExactRanking(series, media);
  assert.deepEqual(result.map(row => row.series_id), ['s1', 's2']);
  assert.deepEqual(result.map(row => row.rank), [1, 2]);
});
