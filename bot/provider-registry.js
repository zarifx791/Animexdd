'use strict';

const PROVIDER_ID = /^[a-z0-9][a-z0-9_-]{1,63}$/;

function createProviderRegistry() {
  const providers = new Map();

  function register(provider) {
    if (!provider || !PROVIDER_ID.test(provider.id || '')) throw new Error('A valid provider id is required');
    if (providers.has(provider.id)) throw new Error('Provider is already registered');
    if (provider.permissionConfirmed !== true) throw new Error('Provider permission must be confirmed');
    if (!Array.isArray(provider.allowedHosts) || provider.allowedHosts.length === 0) {
      throw new Error('At least one explicitly approved hostname is required');
    }
    const allowedHosts = provider.allowedHosts.map(host => String(host).toLowerCase().trim());
    if (allowedHosts.some(host => !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) || host.includes('..'))) {
      throw new Error('Invalid provider hostname');
    }
    if (typeof provider.discover !== 'function') throw new Error('Provider must implement discover()');
    providers.set(provider.id, Object.freeze({
      id: provider.id,
      allowedHosts: Object.freeze([...new Set(allowedHosts)]),
      discover: provider.discover
    }));
  }

  function get(id) { return providers.get(id) || null; }
  function list() {
    return [...providers.values()].map(({ id, allowedHosts }) => ({ id, allowedHosts: [...allowedHosts] }));
  }
  function clear() { providers.clear(); }

  return Object.freeze({ register, get, list, clear });
}

const registry = createProviderRegistry();

module.exports = { createProviderRegistry, registry };
