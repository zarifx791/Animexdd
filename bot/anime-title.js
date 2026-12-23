'use strict';

const ALIASES = new Map([
  ['aot', 'Attack on Titan'],
  ['snk', 'Attack on Titan'],
  ['shingeki no kyojin', 'Attack on Titan']
]);

function normalizeTitle(value) {
  return String(value || '').toLocaleLowerCase().normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function resolveAnimeRequest(value) {
  const original = String(value || '').trim().replace(/\s+/g, ' ');
  const normalized = normalizeTitle(original);
  const isDub = /\b(dub|dubbed|dubed|dubbing|hindi|bangla|bengali|english)\b/i.test(original);
  const isSub = /\b(sub|subbed|subtitle|subtitles)\b/i.test(original);
  const cleaned = original
    .replace(/\bseason\s*\d+\b/ig, ' ')
    .replace(/\b(?:s|season)\s*\d+\b/ig, ' ')
    .replace(/\b(?:part|cour)\s*\d+\b/ig, ' ')
    .replace(/\b(?:dub|dubbed|dubed|dubbing|sub|subbed|subtitle|subtitles|hindi|bangla|bengali|english|japanese|audio|voice)\b/ig, ' ')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const cleanKey = normalizeTitle(cleaned);
  const searchTitle = ALIASES.get(cleanKey) || cleaned;
  return {
    searchTitle: searchTitle || original,
    language: isDub ? 'dub' : 'sub',
    requestedLanguage: isDub ? (/hindi/i.test(original) ? 'Hindi dub' : 'Dub') : (isSub ? 'Sub' : 'Sub'),
    originalTitle: original,
    normalized
  };
}

module.exports = { normalizeTitle, resolveAnimeRequest };
