'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyHttpStatus, hostMatches, resolveProviderForEpisode, probeUrl, checkEpisode } = require('../bot/link-checker');

test('provider host matching accepts the exact host and subdomains only', () => {
  assert.equal(hostMatches('aniembed.se', ['aniembed.se']), true);
  assert.equal(hostMatches('www.aniembed.se', ['aniembed.se']), true);
  assert.equal(hostMatches('sub.aniembed.se', ['aniembed.se']), true);
  assert.equal(hostMatches('aniembed.se.example.net', ['aniembed.se']), false);
});

test('episode host maps to an approved provider even when its legacy provider field says other', () => {
  const provider = {
    id: 'aniembed', enabled: true, permission_confirmed: true,
    allowed_hosts: ['aniembed.se']
  };
  const matched = resolveProviderForEpisode({
    video_provider: 'other',
    video_url: 'https://aniembed.se/e/123/1'
  }, [provider]);
  assert.equal(matched?.id, 'aniembed');
});

test('HTTP classification keeps access challenges separate from broken links', () => {
  assert.equal(classifyHttpStatus(200).status, 'reachable');
  assert.equal(classifyHttpStatus(403).status, 'verification_required');
  assert.equal(classifyHttpStatus(429).status, 'rate_limited');
  assert.equal(classifyHttpStatus(404).status, 'unavailable');
  assert.equal(classifyHttpStatus(503).status, 'temporary_error');
});

test('HEAD 405 falls back to one-byte ranged GET', async () => {
  const methods = [];
  const result = await probeUrl('https://aniembed.se/e/1/1', {
    fetchImpl: async (_url, options) => {
      methods.push(options.method);
      return { status: options.method === 'HEAD' ? 405 : 206, body: null };
    }
  });
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(result.status, 'reachable');
  assert.equal(result.httpStatus, 206);
});

test('403 verification challenge is not treated as an unavailable link', async () => {
  const result = await probeUrl('https://aniembed.se/e/1/1', {
    fetchImpl: async () => ({ status: 403, body: null })
  });
  assert.equal(result.status, 'verification_required');
});

test('unapproved hosts are not probed', async () => {
  let requested = false;
  const result = await checkEpisode({
    id: 'episode1', title: 'Episode 1', video_url: 'https://example.net/watch/1'
  }, {
    id: 'aniembed', enabled: true, permission_confirmed: true,
    allowed_hosts: ['aniembed.se']
  }, {
    fetchImpl: async () => { requested = true; throw new Error('should not be called'); }
  });
  assert.equal(requested, false);
  assert.equal(result.status, 'unknown_response');
  assert.match(result.note, /No request was sent/);
});
