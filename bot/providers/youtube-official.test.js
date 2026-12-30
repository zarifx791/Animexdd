'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const youtube = require('./youtube-official');

const xml = `<?xml version="1.0"?>
<feed>
  <entry>
    <yt:videoId>abcdefghijk</yt:videoId>
    <title>Example Anime Episode 12 (English Sub)</title>
  </entry>
  <entry>
    <yt:videoId>lmnopqrstuv</yt:videoId>
    <title>Example Anime PV</title>
  </entry>
</feed>`;

test('contains only the configured official channel identities', () => {
  assert.deepEqual(youtube.CHANNELS.map(x => x.handle), [
    '@MuseIndiaChannel', '@Muse_HindiDub', '@MuseAsia', '@AniOneAsia', '@AniOneIN',
    '@MuseIndonesia', '@AniOneID'
  ]);
});

test('parses official feed entries and maps episode numbers', () => {
  const channel = youtube.CHANNELS[0];
  const items = youtube.parseFeed(xml, channel);
  assert.equal(items.length, 2);
  assert.equal(items[0].episodeNumber, 12);
  assert.equal(items[0].sourceUrl, 'https://www.youtube.com/embed/abcdefghijk');
  assert.equal(items[0].metadata.channelHandle, '@MuseIndiaChannel');
  assert.equal(items[1].episodeNumber, null);
});

test('parses supported YouTube URL forms without accepting other hosts', () => {
  assert.equal(youtube.parseVideoId('https://youtu.be/abcdefghijk'), 'abcdefghijk');
  assert.equal(youtube.parseVideoId('https://www.youtube.com/watch?v=abcdefghijk'), 'abcdefghijk');
  assert.equal(youtube.parseVideoId('https://www.youtube.com/embed/abcdefghijk'), 'abcdefghijk');
  assert.equal(youtube.parseVideoId('https://example.com/watch?v=abcdefghijk'), null);
});

test('discover searches only official channel RSS and returns title matches', async () => {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(url);
    return { ok: true, text: async () => xml };
  };
  const result = await youtube.discover({ animeTitle: 'Example Anime' }, fetchImpl);
  assert.equal(calls.length, youtube.CHANNELS.length);
  assert.equal(result.candidates.length, 1); // identical mock video IDs are deduplicated across channel feeds
  assert.ok(result.candidates.every(item => item.providerId === 'youtube-official'));
  assert.ok(result.notes.some(note => note.includes('latest public RSS uploads')));
});

test('official video validation only accepts IDs present in configured feeds', async () => {
  const fetchImpl = async () => ({ ok: true, text: async () => xml });
  assert.equal(await youtube.isOfficialVideo('abcdefghijk', fetchImpl), true);
  assert.equal(await youtube.isOfficialVideo('zzzzzzzzzzz', fetchImpl), false);
});

test('reports feed failures without claiming discovery succeeded', async () => {
  const failed = await youtube.discover({ animeTitle: 'Example Anime' }, async () => ({
    ok: false, status: 503, text: async () => ''
  }));
  assert.equal(failed.feedsSucceeded, 0);
  assert.equal(failed.candidates.length, 0);
  assert.equal(failed.notes.filter(note => note.includes('feed failed')).length, youtube.CHANNELS.length);
});

test('continues with successful official feeds when one channel is unavailable', async () => {
  let calls = 0;
  const partial = await youtube.discover({ animeTitle: 'Example Anime' }, async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 503, text: async () => '' };
    return { ok: true, text: async () => xml };
  });
  assert.equal(partial.feedsSucceeded, youtube.CHANNELS.length - 1);
  assert.equal(partial.candidates.length, 1);
});
