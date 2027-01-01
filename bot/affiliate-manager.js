'use strict';

const STOP_WORDS = new Set(['episode','ep','season','part','the','and','with','for','from','anime','movie','ova','special']);

function terms(value) {
  return String(value || '').toLowerCase()
    .replace(/[^a-z0-9\\u0980-\\u09ff]+/gi, ' ')
    .split(/\\s+/).filter(word => word.length > 2 && !STOP_WORDS.has(word));
}

function scoreProduct(product, context) {
  const contextTerms = new Set(terms(context));
  const keywords = [...new Set([
    ...terms(product.title),
    ...terms(product.category),
    ...(Array.isArray(product.keywords) ? product.keywords.flatMap(terms) : [])
  ])];
  if (!keywords.length || !contextTerms.size) return 0;
  const matches = keywords.filter(word => contextTerms.has(word));
  const exactTitle = terms(product.title).some(word => contextTerms.has(word));
  return matches.length + (exactTitle ? 2 : 0);
}

function matchProducts(products, context, limit = 3) {
  return (Array.isArray(products) ? products : [])
    .filter(item => item && item.active === true && item.approved === true && /^https:\\/\\//i.test(String(item.product_url || '')))
    .map(item => ({ ...item, match_score: scoreProduct(item, context) }))
    .filter(item => item.match_score > 0)
    .sort((a, b) => b.match_score - a.match_score || String(a.title).localeCompare(String(b.title)))
    .slice(0, Math.max(1, Math.min(5, Number(limit) || 3)));
}

function isSafeHttpsUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' && !url.username && !url.password &&
      !['localhost', '127.0.0.1', '::1'].includes(url.hostname.toLowerCase());
  } catch { return false; }
}

module.exports = { terms, scoreProduct, matchProducts, isSafeHttpsUrl };
