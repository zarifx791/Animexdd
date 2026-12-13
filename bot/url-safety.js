'use strict';

const dns = require('node:dns').promises;
const net = require('node:net');

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata.google.internal']);
const ALLOWED_PORTS = new Set(['', '443']);

function isBlockedIp(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || (a === 203 && b === 0);
  }
  if (version === 6) {
    const normalized = address.toLowerCase().split('%')[0];
    return normalized === '::' || normalized === '::1' ||
      normalized.startsWith('fc') || normalized.startsWith('fd') ||
      normalized.startsWith('fe8') || normalized.startsWith('fe9') ||
      normalized.startsWith('fea') || normalized.startsWith('feb') ||
      normalized.startsWith('ff') || normalized.startsWith('2001:db8:') ||
      normalized.startsWith('::ffff:');
  }
  return true;
}

function parsePublicHttpsUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { throw new Error('Invalid URL'); }
  if (url.protocol !== 'https:') throw new Error('HTTPS is required');
  if (url.username || url.password) throw new Error('URL credentials are not allowed');
  if (!ALLOWED_PORTS.has(url.port)) throw new Error('Only the default HTTPS port is allowed');
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.localhost')) {
    throw new Error('Local hostnames are not allowed');
  }
  if (net.isIP(hostname) && isBlockedIp(hostname)) throw new Error('Private or reserved IP addresses are not allowed');
  if (!net.isIP(hostname) && (!hostname.includes('.') || hostname.length > 253)) {
    throw new Error('A fully-qualified public hostname is required');
  }
  url.hash = '';
  return url;
}

async function validatePublicHttpsUrl(value, resolver = dns) {
  const url = parsePublicHttpsUrl(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) throw new Error('Private or reserved IP addresses are not allowed');
    return url;
  }
  let records;
  try {
    records = await resolver.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Hostname DNS lookup failed');
  }
  if (!records.length || records.some(record => isBlockedIp(record.address))) {
    throw new Error('Hostname resolves to a private or reserved address');
  }
  return url;
}

module.exports = { isBlockedIp, parsePublicHttpsUrl, validatePublicHttpsUrl };
