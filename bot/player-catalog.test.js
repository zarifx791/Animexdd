'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPlayers, formatPlayerStatus } = require('./player-catalog');

test('player catalogue keeps Evox pending until APK review', () => {
  const evox = listPlayers().find(player => player.id === 'evox');
  assert.ok(evox);
  assert.equal(evox.status, 'awaiting-apk-review');
});

test('player status lists main and backup web players', () => {
  const output = formatPlayerStatus();
  assert.match(output, /AnimeEmbed/);
  assert.match(output, /Mira Web Player/);
  assert.match(output, /Evox Player/);
  assert.match(output, /does not claim that Evox is installed or active/);
});
