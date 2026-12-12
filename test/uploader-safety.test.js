'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePublicHttpsUrl, validatePublicHttpsUrl, isBlockedIp } = require('../bot/url-safety');
const { createProviderRegistry } = require('../bot/provider-registry');

test('accepts a public HTTPS URL without credentials or custom port', () => {
  const url = parsePublicHttpsUrl('https://embed.example.org/watch/123#fragment');
  assert.equal(url.hostname, 'embed.example.org');
  assert.equal(url.hash, '');
});

test('rejects non-HTTPS, credentials, custom ports, localhost and IP literals', () => {
  for (const value of [
    'http://embed.example.org/a',
    'https://user:pass@embed.example.org/a',
    'https://embed.example.org:8443/a',
    'https://localhost/a',
    'https://127.0.0.1/a',
    'https://10.0.0.2/a',
    'https://[::1]/a'
  ]) assert.throws(() => parsePublicHttpsUrl(value));
});

test('blocks private and reserved IP ranges', () => {
  for (const address of ['10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.1.1', '127.0.0.1', '224.0.0.1', '::1', 'fc00::1', 'fe80::1', 'ff02::1']) {
    assert.equal(isBlockedIp(address), true, address);
  }
});

test('rejects DNS answers containing a private address', async () => {
  const resolver = { lookup: async () => [{ address: '93.184.216.34' }, { address: '127.0.0.1' }] };
  await assert.rejects(validatePublicHttpsUrl('https://embed.example.org/a', resolver), /private or reserved/);
});

test('accepts a public DNS answer', async () => {
  const resolver = { lookup: async () => [{ address: '93.184.216.34' }] };
  const url = await validatePublicHttpsUrl('https://embed.example.org/a', resolver);
  assert.equal(url.hostname, 'embed.example.org');
});

test('provider registry starts empty and requires permission plus an adapter', () => {
  const registry = createProviderRegistry();
  assert.deepEqual(registry.list(), []);
  assert.throws(() => registry.register({ id: 'demo', allowedHosts: ['embed.example.org'], discover() {} }), /permission/);
  assert.throws(() => registry.register({ id: 'demo', permissionConfirmed: true, allowedHosts: ['embed.example.org'] }), /discover/);
  registry.register({ id: 'demo', permissionConfirmed: true, allowedHosts: ['embed.example.org'], discover: async () => [] });
  assert.equal(registry.get('demo').id, 'demo');
  assert.deepEqual(registry.list(), [{ id: 'demo', allowedHosts: ['embed.example.org'] }]);
});
