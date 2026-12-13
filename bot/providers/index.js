'use strict';

const { createProviderRegistry } = require('../provider-registry');
const aniembed = require('./aniembed');

function createConfiguredProviderRegistry() {
  const registry = createProviderRegistry();
  registry.register({
    id: 'aniembed',
    permissionConfirmed: true,
    allowedHosts: [aniembed.HOST],
    discover: async ({ animeTitle, anilistId, episodeCount, language = 'sub' } = {}) => {
      if (!anilistId) {
        return { status: 'selection_required', matches: await aniembed.searchAnime(animeTitle) };
      }
      const selected = {
        anilistId,
        title: animeTitle,
        episodeCount
      };
      return {
        status: 'candidates_ready_for_review',
        candidates: aniembed.buildEpisodeCandidates(selected, language)
      };
    }
  });
  return registry;
}

module.exports = { createConfiguredProviderRegistry };
